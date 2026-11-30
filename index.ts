/**
 * opencode-indexing — OpenCode plugin entry point (server side).
 *
 * Exposes:
 *   indexing_search, indexing_status, indexing_refresh, indexing_build, indexing_import
 *   RPC methods (settings/status/index) consumed by the TUI plugin.
 *   A skill teaching when to use semantic search vs grep/read.
 *
 * Only TYPE imports from @opencode/plugin are used: the plugin has no runtime
 * dependency beyond Node/Bun built-ins and optional packages (ignore, lancedb,
 * tree-sitter wasm).
 */
import type { Plugin } from "@opencode/plugin"

import { resolveSettings, VALID_PROVIDERS, type PluginOptionsInput } from "./src/config.ts"
import { maskSecret, settingsFilePath } from "./src/settings.ts"
import { createPluginStorage } from "./src/storage.ts"
import { createTools, invalidateAutoRefresh, type ToolDefinition } from "./src/tools.ts"
import { invalidateSearchCaches } from "./src/search.ts"
import { planKiloImport, runIndex, seedImportedManifest, type KiloImportPlan } from "./src/indexer.ts"
import { getStatus } from "./src/status.ts"
import { discoverKiloSources, importFromKilo, selectKiloSources } from "./src/import.ts"
import { readKiloConfig } from "./src/kilo-config.ts"
import { emptyManifest, loadManifest, saveManifest } from "./src/manifest.ts"
import { createKiloQdrant, createOwnStore, createSettingsQdrant } from "./src/store-factory.ts"
import { createEmbedder } from "./src/embedder.ts"
import { getOwnStoreInfo, OWN_COLLECTION_PREFIX, type OwnStoreInfo } from "./src/own-store.ts"
import { forgetWorkspace, readWorkspaces } from "./src/workspaces.ts"
import { pluginVersion } from "./src/plugin-version.ts"
import { SKILL_DESCRIPTION, SKILL_FILE, SKILL_ID, SKILL_NAME, readSkill } from "./src/skill.ts"
import { LANCEDB_VERSION } from "./src/lancedb-support.ts"
import { IndexingRpc } from "./src/rpc.ts"
import {
  COMMAND_USAGE,
  applyCredential,
  applySettingValue,
  applySettingsChange,
  describeSettingValue,
  parseIndexingCommand,
  settingReport,
} from "./src/settings-commands.ts"
import {
  getDefaultModelId,
  getModelDimension,
  getModelMaxInputTokens,
  getModelProfile,
  isKiloMirrored,
  isLiveTested,
  listModelIds,
  modelDimensionFor,
} from "./src/registry.ts"
import type { EmbeddingProfile, IndexingSettings, KVStore, ProviderCredentials } from "./src/types.ts"
import type { Qdrant } from "./src/qdrant.ts"
import { describeError } from "./src/errors.ts"

/** One row of `workspaces.list`; the contract lives in `src/rpc.ts`. */
interface WorkspaceListRow {
  store: string
  root: string | null
  points: number | null
  complete: boolean | null
  profile: string | null
  updatedAt: string | null
  source: "registry" | "collection"
}

/** Points and completion state of one own collection; null when unreadable. */
async function readOwnCollectionInfo(client: Qdrant, store: string): Promise<OwnStoreInfo | null> {
  try {
    return await getOwnStoreInfo(client, store)
  } catch {
    // Raced with a deletion, or the collection vanished mid-listing.
    return null
  }
}

function settingsView(settings: IndexingSettings, homeDir?: string): Record<string, unknown> {
  const custom = settings.customProfiles?.[settings.provider]?.[settings.modelId]
  return {
    vectorStore: settings.vectorStore,
    qdrantUrl: settings.qdrantUrl,
    qdrantApiKey: maskSecret(settings.qdrantApiKey) ?? "",
    lancedbDirectory: settings.lancedbDirectory,
    provider: settings.provider,
    model: settings.modelId,
    dimension: settings.dimension,
    queryPrefix: custom?.queryPrefix ?? settings.queryPrefix ?? "",
    maxInputTokens: custom?.maxInputTokens ?? getModelMaxInputTokens(settings.provider, settings.modelId),
    modelScoreThreshold: custom?.scoreThreshold ?? null,
    importFromKilo: settings.importFromKilo,
    searchKilo: settings.searchKilo !== false,
    autoRefresh: settings.autoRefresh,
    enabled: settings.enabled,
    codegraph: settings.codegraph !== false,
    searchMaxResults: settings.searchMaxResults,
    searchMinScore: settings.searchMinScore ?? null,
    embeddingBatchSize: settings.embeddingBatchSize,
    fileExtensions: settings.fileExtensions,
    kiloVectorStore: settings.kiloVectorStore,
    // Which providers actually have a credential, as a list rather than one
    // boolean per provider. The booleans only ever covered Mistral and OpenAI,
    // so a settings page with a Gemini key configured reported "none
    // configured" - and every provider added afterwards would have needed
    // another field threaded through the RPC, the schema and the page.
    configuredProviders: configuredProviders(settings.credentials),
    settingsFile: settingsFilePath(homeDir),
    warnings: settings.warnings,
  }
}

/**
 * Providers with a usable credential.
 *
 * A base URL counts for the two providers that authenticate with one, since a
 * configured Ollama or OpenAI-compatible server needs no key.
 */
function configuredProviders(credentials: ProviderCredentials): string[] {
  const configured: string[] = []
  if (credentials.mistralApiKey) configured.push("mistral")
  if (credentials.openAiApiKey) configured.push("openai")
  if (credentials.geminiApiKey) configured.push("gemini")
  if (credentials.voyageApiKey) configured.push("voyage")
  if (credentials.openRouterApiKey) configured.push("openrouter")
  if (credentials.ollamaBaseUrl) configured.push("ollama")
  if (credentials.openAiCompatibleBaseUrl) configured.push("openai-compatible")
  return configured
}

/**
 * The profile the settings describe.
 *
 * Only the identity of the model is needed to compare against a Kilo index;
 * the dimension is part of the comparison, so it has to come from somewhere.
 * `settings.dimension` is 0 for a model the catalog does not know, and a
 * comparison against a zero dimension would report every source as
 * incompatible, which is as wrong as reporting every one as compatible.
 */
function profileFor(settings: IndexingSettings): EmbeddingProfile | undefined {
  const dimension = settings.dimension || modelDimensionFor(settings, settings.provider, settings.modelId) || 0
  if (!dimension) return undefined
  return { provider: settings.provider, modelId: settings.modelId, dimension }
}

/**
 * The models this provider offers, and which of them can import from Kilo.
 *
 * The catalog was only ever used to look up a dimension, so it was invisible:
 * a model id had to be known in advance to be used. Which entries Kilo also
 * knows is the one thing that decides whether an import will be accepted, so
 * it is stated rather than left to be discovered by a refused build.
 */
function describeAvailableModels(settings: IndexingSettings): string[] {
  const custom = settings.customProfiles?.[settings.provider] ?? {}
  const models = [...new Set([...listModelIds(settings.provider), ...Object.keys(custom)])]
  const note = isLiveTested(settings.provider)
    ? []
    : [
        `- **Note:** the ${settings.provider} adapter has not been exercised against the real API; it is built from the provider's documentation. See "How far each provider has actually been tested" in the README.`,
      ]
  if (models.length === 0) {
    return [...note, `- **Models:** this provider has no catalog; set \`model\` to whatever your endpoint serves`]
  }
  const render = (modelId: string) => {
    const dimension = custom[modelId]?.dimension ?? getModelDimension(settings.provider, modelId)
    const own = custom[modelId] !== undefined && getModelProfile(settings.provider, modelId) === undefined
    const importer = own ? " — custom model" : isKiloMirrored(settings.provider, modelId) === false ? " — not importable from Kilo" : ""
    return `\`${modelId}\`${dimension ? ` (${dimension}d)` : ""}${importer}`
  }
  return [...note, `- **Models for ${settings.provider}:** ${models.map(render).join(" · ")}`]
}

function summarizeReport(report: {
  durationMs: number
  chunksUpserted: number
  batches: number
  imported?: { source: string; kind: string; chunks: number }
  importedSources?: Array<{ source: string; kind: string; chunks: number; role?: string }>
  errors: string[]
  warnings: string[]
}): string {
  const parts = [`Finished in ${(report.durationMs / 1000).toFixed(1)}s`]
  // `importedSources` is additive; a single source keeps the older wording so
  // existing callers read exactly what they used to.
  const sources: Array<{ source: string; kind: string; chunks: number; role?: string }> =
    report.importedSources ?? (report.imported ? [report.imported] : [])
  if (sources.length === 1) {
    const entry = sources[0]!
    const role = entry.role ? `${entry.role} ` : ""
    parts.push(`imported ${entry.chunks} chunks from ${role}${entry.kind} ${entry.source} (no embedding calls)`)
  } else if (sources.length > 1) {
    const total = sources.reduce((sum, entry) => sum + entry.chunks, 0)
    const detail = sources
      .map((entry) => `${entry.role ? `${entry.role} ` : ""}${entry.kind} ${entry.source} (${entry.chunks} chunks)`)
      .join(" · ")
    parts.push(`imported ${total} chunks from ${sources.length} Kilo sources: ${detail} (no embedding calls)`)
  }
  parts.push(`${report.chunksUpserted} chunks in ${report.batches} batch(es)`)
  if (report.errors.length > 0) parts.push(`errors: ${report.errors.slice(0, 3).join("; ")}`)
  if (report.warnings.length > 0) parts.push(`warnings: ${report.warnings.slice(0, 3).join("; ")}`)
  return parts.join(" · ")
}

/**
 * Drop the metadata caches and the auto-refresh throttle after a write.
 *
 * Both are keyed by workspace and cheap to rebuild; letting them sit out their
 * TTL would keep reporting the pre-write collection, points or profile, and
 * would skip the freshness check a just-written workspace needs.
 */
function invalidateCaches(root?: string): void {
  invalidateSearchCaches(root)
  invalidateAutoRefresh(root)
}

const plugin = {
  id: "javierkaiser.indexing",
  async setup(ctx: Plugin.Context): Promise<void> {
    const root = ctx.location.directory as string

    /**
     * Workspace a call is about.
     *
     * Callers that run somewhere else — the TUI opened in another folder — pass
     * their directory, and everything for that call (status, index, import) uses
     * it. Falls back to the instance's own directory.
     */
    const rootFor = (input: unknown): string => {
      const directory = (input as { directory?: string } | undefined)?.directory
      return typeof directory === "string" && directory.trim() !== "" ? directory : root
    }

    /**
     * Directory of the session a command was typed in.
     *
     * The plugin instance belongs to the directory the service runs in, which is
     * usually a different one entirely, so a command issued from a session has to
     * ask the host where that session is rather than assume its own.
     */
    const sessionDirectory = async (sessionID: string): Promise<string | undefined> =>
      ctx.session
        .get({ sessionID } as never)
        .then((info: { location?: { directory?: string } }) => info?.location?.directory)
        .catch(() => undefined)
    const options = (ctx.options ?? {}) as unknown as PluginOptionsInput
    const kv: KVStore = createPluginStorage(ctx.storage as never)
    const getSettings = (): Promise<IndexingSettings> => Promise.resolve(resolveSettings(options))

    // Log effective configuration (never secrets).
    const initial = await getSettings()
    for (const warning of initial.warnings) console.warn(`[opencode-indexing] ${warning}`)
    console.log(
      `[opencode-indexing] ready for ${root} (${initial.vectorStore} backend, ${initial.provider}/${initial.modelId}${initial.dimension ? `, ${initial.dimension}d` : ""}, importFromKilo=${initial.importFromKilo}, searchKilo=${initial.searchKilo !== false})`,
    )

    // ---- Tools ----
    const tools: ToolDefinition[] = createTools({ kv, root, getSettings })

    /**
     * Configuration has to be readable from every client.
     *
     * Slash commands are only dispatched by clients that choose to: the Desktop
     * app submits `/indexing-config` to the model instead of executing it, and
     * the server plugin has no UI surface (the SDK's toast lives in the TUI
     * context). A tool runs server-side, so it works everywhere.
     */
    const CONFIG_TOOL_DESCRIPTION = `Show the current semantic indexing configuration: the vector store, the embedding provider and model, which credentials are configured (always masked), search and behavior settings, the settings file path, and which Kilo Code index sources exist for this workspace.

Use this whenever the user asks to see, review or check the indexing configuration, or before suggesting a change to it. It is read-only and never writes settings. To change a value, use \`indexing_config_set\` (or \`/indexing-config set <key>=<value>\` in a client that dispatches commands). The terminal \`/indexing\` page and the Desktop settings page edit the same file directly.`

    tools.push({
      name: "config",
      description: CONFIG_TOOL_DESCRIPTION,
      input: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ output: await renderConfigReport() }),
    })

    /**
     * Writing configuration, for the clients that cannot dispatch a slash
     * command.
     *
     * Read and write are separate tools on purpose: the permission gate is what
     * makes a write safe to expose to a model, and a tool that both read and
     * wrote could not carry one without also gating the read.
     */
    const CONFIG_SET_TOOL_DESCRIPTION = `Change one semantic indexing setting and persist it to the settings file.

Use this when the user asks to change a setting: switching the vector store, changing the embedding provider or model, adjusting search limits, toggling import-from-Kilo, search-from-Kilo or auto-refresh, or pausing/resuming indexing. Run \`indexing_config\` first to see the current values and the exact key names.

Behavior:
- Validated with the same rules as \`/indexing-config set <key>=<value>\`, and persisted immediately.
- Credentials are refused: a tool call is recorded in the conversation. Set an API key from the terminal \`/indexing\` page or the Desktop settings page, or through the environment or plugin options in \`opencode.json\`.
- The host asks the user to confirm before this runs; nothing is written unless they approve.`

    tools.push({
      name: "config_set",
      description: CONFIG_SET_TOOL_DESCRIPTION,
      permission: "indexing_config_set",
      input: {
        type: "object",
        properties: {
          key: { type: "string", description: "Setting name, case-insensitive. Run indexing_config for the list." },
          value: {
            type: "string",
            description: "New value as a string: booleans as true/false, numbers as digits, extension lists comma-separated.",
          },
        },
        required: ["key", "value"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const key = String(input.key ?? "")
          .trim()
          .toLowerCase()
        const value = String(input.value ?? "")

        const applied = applySettingsChange(key, value, await getSettings())
        if (!applied.ok) return { output: applied.error }

        const { writeSettingsFile } = await import("./src/settings.ts")
        writeSettingsFile(applied.patch as never)
        // The new value can move the store or the embedding profile.
        invalidateCaches()

        // Read back rather than echoing what was asked for: the file may clamp
        // or normalise a value, and reporting the request would hide that.
        const settings = await getSettings()
        const current = describeSettingValue(key, settings)
        const warnings = settings.warnings.length > 0 ? `\n\nWarnings: ${settings.warnings.join("; ")}` : ""
        return {
          output: `Saved: ${key} = ${current ?? applied.display}${warnings}`,
          metadata: { key, value: current ?? applied.display },
        }
      },
    })

    try {
      await ctx.tool.transform((editor) => {
        editor.namespace({ name: "indexing", description: "Semantic code index tools" })
        for (const tool of tools) {
          editor.add({
            name: tool.name,
            description: tool.description,
            input: tool.input as never,
            options: { namespace: "indexing", ...(tool.permission ? { permission: tool.permission } : {}) },
            execute: async (input, context) => {
              // Do not read `context.signal` here. Since OpenCode 2.4.1 it is a
              // getter whose first read opts the call into cooperative stop; a
              // tool that does not observe it would then be asked to finish
              // instead of being interrupted. None of these tools observes it,
              // so leaving it unread keeps Stop's existing behaviour.
              const result = await tool.execute(input as Record<string, unknown>, {
                progress: context.progress as never,
              })
              return { content: result.output, metadata: result.metadata as never }
            },
          })
        }
      })
    } catch (error) {
      // Setup errors must never crash the OpenCode server process.
      console.error(`[opencode-indexing] tool registration failed: ${describeError(error)}`)
      return
    }

    // ---- Skill ----
    try {
      await ctx.skill.transform((editor) => {
        // The SDK brands these strings, but the host only checks that they are
        // strings at runtime. The cast stays at this one boundary.
        editor.add({
          id: SKILL_ID,
          name: SKILL_NAME,
          description: SKILL_DESCRIPTION,
          path: SKILL_FILE,
          content: readSkill(),
          autoinvoke: true,
        } as never)
      })
    } catch (error) {
      console.warn(`[opencode-indexing] skill registration failed: ${describeError(error)}`)
    }

    // ---- Server commands (work in every client, including Desktop/Web) ----

    /**
     * Connectivity check for one backend.
     *
     * Extracted so the `settings.test` RPC and the `/indexing-config test`
     * subcommand answer identically instead of drifting apart.
     */
    async function testTarget(target: string, workspace: string): Promise<{ ok: boolean; message: string }> {
      const settings = await getSettings()
      try {
        if (target === "qdrant") {
          const client = createSettingsQdrant(settings)
          const names = await client.listCollections()
          return { ok: true, message: `Qdrant reachable at ${settings.qdrantUrl} (${names.length} collections)` }
        }
        if (target === "lancedb") {
          const mod = await import("@lancedb/lancedb").catch(() => null)
          if (!mod) return { ok: false, message: `LanceDB module is not installed (npm install @lancedb/lancedb@${LANCEDB_VERSION})` }
          const fs = await import("node:fs")
          fs.mkdirSync(settings.lancedbDirectory, { recursive: true })
          await mod.connect(settings.lancedbDirectory)
          return { ok: true, message: `LanceDB available (${settings.lancedbDirectory})` }
        }
        if (target === "provider") {
          const embedder = createEmbedder(settings)
          const [vector] = await embedder.embed(["connection test"])
          return { ok: true, message: `${settings.provider}/${settings.modelId} OK (${vector?.length ?? 0} dimensions)` }
        }
        if (target === "kilo") {
          const problems: string[] = []
          const kiloConfig = readKiloConfig(workspace, options.homeDir).indexing
          const allSources = await discoverKiloSources(workspace, {
            qdrant: createKiloQdrant(settings, kiloConfig, createSettingsQdrant(settings)),
            homeDir: options.homeDir,
            kiloConfig,
            targetProfile: profileFor(settings),
            onProblem: (message) => problems.push(message),
          })
          const sources = selectKiloSources(allSources, kiloConfig?.vectorStore)
          const list = sources.map((s) => `${s.kind} ${s.name}${s.role ? ` [${s.role}]` : ""} (${s.pointsCount ?? "?"} pts, ${s.compatible ? "compatible" : "INCOMPATIBLE"})`)
          // A readable source does not make an unreadable one irrelevant: a
          // partial answer ("Qdrant works, LanceDB does not") is the one that
          // explains why an import picked the source it did.
          const found = sources.length > 0 ? list.join(" · ") : `No importable Kilo index for ${workspace}`
          return {
            ok: sources.length > 0,
            // With nothing found, a reason beats a bare "not found": the two
            // need completely different actions from the user.
            message: problems.length > 0 ? `${found}. ${problems.join(" · ")}` : found,
          }
        }
        return { ok: false, message: `Unknown test target: ${target}` }
      } catch (error) {
        return { ok: false, message: describeError(error) }
      }
    }

    /**
     * Runs one Kilo import, or the first compatible one when none is named.
     *
     * Shared with the `index.import` RPC so the command and the tools cannot
     * disagree about which source gets picked or what the summary says.
     */
    async function runImport(wantedDirectory?: string, wanted?: string): Promise<string> {
      const settings = await getSettings()
      const workspace = wantedDirectory ?? root
      if (settings.enabled === false) {
        throw new Error("Indexing is paused for this workspace. Re-enable it first: `set enabled=true`")
      }
      const store = createOwnStore(settings, workspace)
      const dimension = settings.dimension || (await store.info()).profile?.dimension || 0
      if (!dimension) throw new Error("Embedding dimension unknown")
      const targetProfile = { provider: settings.provider, modelId: settings.modelId, dimension }
      const problems: string[] = []
      const kiloConfig = readKiloConfig(workspace, options.homeDir).indexing
      const fallbackQdrant = createSettingsQdrant(settings)
      const kiloQdrant = createKiloQdrant(settings, kiloConfig, fallbackQdrant)
      const allSources = await discoverKiloSources(workspace, {
        qdrant: kiloQdrant,
        homeDir: options.homeDir,
        kiloConfig,
        targetProfile,
        onProblem: (message) => problems.push(message),
      })
      const selected = selectKiloSources(allSources, kiloConfig?.vectorStore)
      const plan: KiloImportPlan = wanted
        ? (() => {
            const source = allSources.find((item) => item.name === wanted)
            return source
              ? { steps: [{ source }], verifyAll: false, warnings: [], unavailable: undefined }
              : { steps: [], verifyAll: false, warnings: [], unavailable: `No Kilo source named "${wanted}" was found.` }
          })()
        : planKiloImport(selected, targetProfile)

      if (plan.unavailable) throw new Error(plan.unavailable)
      if (plan.steps.length === 0) {
        // Naming the cause turns "nothing here" into something actionable when
        // the index is present but unreadable.
        throw new Error(
          problems.length > 0
            ? `No Kilo source found for ${workspace}. ${problems.join(" · ")}`
            : "No Kilo source found for this workspace",
        )
      }

      await store.ensure(dimension, targetProfile)
      const filesByRole = new Map<string, Record<string, string>>()
      const imported: Array<Awaited<ReturnType<typeof importFromKilo>>> = []
      for (const step of plan.steps) {
        const skipped = step.skipRole ? filesByRole.get(step.skipRole) : undefined
        try {
          const report = await importFromKilo({
            root: workspace,
            source: step.source,
            target: store,
            targetProfile,
            qdrant: kiloQdrant,
            skipFiles: skipped ? new Set(Object.keys(skipped)) : undefined,
          })
          imported.push(report)
          if (step.source.role) {
            filesByRole.set(step.source.role, { ...filesByRole.get(step.source.role), ...report.files })
          }
        } catch (error) {
          const role = step.source.role ? ` (${step.source.role})` : ""
          throw new Error(`import failed${role}: ${describeError(error)}`)
        }
      }

      const files: Record<string, string> = {}
      for (const report of imported) if (report.source.role !== "delta") Object.assign(files, report.files)
      for (const report of imported) if (report.source.role === "delta") Object.assign(files, report.files)

      let manifest = await loadManifest(kv, workspace)
      const profileChanged =
        manifest !== undefined &&
        (manifest.profile.provider !== targetProfile.provider ||
          manifest.profile.modelId !== targetProfile.modelId ||
          manifest.profile.dimension !== targetProfile.dimension)
      if (!manifest || profileChanged || manifest.collection !== store.name) {
        manifest = emptyManifest(workspace, store.name, targetProfile)
      }
      await seedImportedManifest(manifest, workspace, files, { verifyAll: plan.verifyAll })
      manifest.collection = store.name
      await saveManifest(kv, manifest)

      const chunks = imported.reduce((sum, report) => sum + report.imported, 0)
      const batches = imported.reduce((sum, report) => sum + report.batches, 0)
      const detail =
        imported.length > 1
          ? ` from ${imported.length} Kilo sources (${imported
              .map((report) => `${report.source.role ?? report.source.kind} ${report.imported}`)
              .join(", ")})`
          : ` from ${imported[0]!.source.kind} ${imported[0]!.source.name}`
      invalidateCaches(workspace)
      const notes = plan.warnings.length > 0 ? `\n${plan.warnings.join("\n")}` : ""
      return `Imported ${chunks} chunks${detail} · ${batches} batches · 0 embedding calls${notes}`
    }

    /**
     * Every workspace the server has an own index for.
     *
     * Qdrant only knows the hashed collection name, so the registry written
     * after each run is what maps `oc-<hash16>` back to a directory. Collections
     * without a record are listed as well: they hold indexed points, so they
     * must stay visible and forgettable. An unreachable Qdrant costs the point
     * counts, never the list itself.
     */
    async function listWorkspaces(): Promise<{ workspaces: WorkspaceListRow[] }> {
      const settings = await getSettings()
      const client = createSettingsQdrant(settings)
      let collections: string[] = []
      try {
        collections = await client.listCollections()
      } catch {
        collections = []
      }
      const records = new Map(readWorkspaces().map((record) => [record.store, record]))

      const workspaces: WorkspaceListRow[] = []
      for (const store of collections.filter((name) => name.startsWith(OWN_COLLECTION_PREFIX)).sort()) {
        const record = records.get(store)
        const info = await readOwnCollectionInfo(client, store)
        workspaces.push({
          store,
          root: record?.root ?? null,
          points: info?.pointsCount ?? null,
          // A recorded workspace is described by its record; completeness is a
          // property of the collection alone, reported for unidentified rows.
          complete: record ? null : (info?.complete ?? null),
          profile: record?.profile ?? null,
          updatedAt: record?.updatedAt ?? null,
          source: record ? "registry" : "collection",
        })
      }

      // Named directories first (alphabetical), unidentified collections after.
      workspaces.sort((left, right) => {
        if (left.root !== null && right.root !== null) return left.root.localeCompare(right.root)
        if (left.root !== null) return -1
        if (right.root !== null) return 1
        return left.store.localeCompare(right.store)
      })
      return { workspaces }
    }

    /**
     * Drop one own collection and forget its registry entry.
     *
     * Only `oc-` names are accepted: those are the plugin's own, nothing else in
     * Qdrant may be deleted from here. A collection that is already gone is not
     * an error — the registry entry is stale bookkeeping worth removing anyway.
     */
    async function forgetOwnWorkspace(
      store: string,
    ): Promise<{ ok: boolean; summary: string; pointsDeleted: number | null }> {
      const name = store.trim()
      if (!name.startsWith(OWN_COLLECTION_PREFIX) || name.length === OWN_COLLECTION_PREFIX.length) {
        throw new ForgetRefusedError(
          `Only the plugin's own collections (${OWN_COLLECTION_PREFIX}…) can be forgotten, not "${store}"`,
        )
      }
      const settings = await getSettings()
      const client = createSettingsQdrant(settings)
      const record = readWorkspaces().find((entry) => entry.store === name)
      const label = record ? `${record.root} (${name})` : name

      const info = await readOwnCollectionInfo(client, name)
      if (info) await client.deleteCollection(name)
      const forgotten = forgetWorkspace(name)
      // The collection may be gone; a cached "exists, N points" would make the
      // next search query it and fail instead of reporting an unbuilt index.
      if (record?.root) invalidateCaches(record.root)

      if (!info && !forgotten) {
        return { ok: true, summary: `Nothing to forget for ${label}: no such collection and no registry entry.`, pointsDeleted: null }
      }
      const parts = [info ? `${info.pointsCount} points deleted` : "collection did not exist"]
      if (forgotten) parts.push("registry entry removed")
      return { ok: true, summary: `Forgot ${label}: ${parts.join(", ")}.`, pointsDeleted: info?.pointsCount ?? null }
    }

    /**
 * Thrown when a caller asks to forget something that is not ours.
 *
 * Kept as its own type so the RPC handler can tell a policy refusal apart from
 * an infrastructure failure: only the refusal becomes `ok: false`.
 */
class ForgetRefusedError extends Error {}

    /**
     * Renders the configuration report.
     *
     * Shared by `show`, the bare command form and the `indexing_config` tool so
     * all three always agree.
     */
    async function renderConfigReport(): Promise<string> {
      const settings = await getSettings()
      const lines: string[] = [
        "## Indexing configuration",
        "",
        `- **Vector store (own index):** ${settings.vectorStore}${settings.vectorStore === "qdrant" ? ` — ${settings.qdrantUrl}` : ` — ${settings.lancedbDirectory}`}`,
        `- **Embedding model:** ${settings.provider}/${settings.modelId}${settings.dimension ? ` (${settings.dimension}d)` : ""}`,
        ...describeAvailableModels(settings),
        `- **Import from Kilo:** ${settings.importFromKilo ? "ON (build imports existing Kilo indexes without embedding cost)" : "OFF (always index from scratch)"}`,
        `- **Auto-refresh on search:** ${settings.autoRefresh ? "ON" : "OFF"}`,
        `- **Indexing:** ${settings.enabled === false ? `PAUSED (nothing is written or refreshed; search reads ${settings.searchKilo !== false ? "Kilo's index and the own one" : "the own index only"})` : "ON"}`,
        `- **Settings file:** \`${settingsFilePath()}\``,
      ]

      // Every settable key, so a value can be verified from the same command
      // that set it. Derived from the catalogue: a key cannot be hidden by
      // being left out of a hand-written list.
      lines.push("", "### All settings", "")
      for (const group of settingReport(settings)) {
        lines.push(`**${group.title}**`)
        for (const entry of group.entries) {
          lines.push(`- \`${entry.key}\` = \`${entry.value}\` — ${entry.description}`)
        }
        lines.push("")
      }
      const problems: string[] = []
      const sources = await discoverKiloSources(root, {
        qdrant: createSettingsQdrant(settings),
        homeDir: undefined,
        // Without this every source reported "compatible", including ones whose
        // profile differs: the check returns true when it has no target to
        // compare against, so the report claimed an import would work when it
        // would be refused a moment later.
        targetProfile: profileFor(settings),
        onProblem: (message) => problems.push(message),
      }).catch(() => [])
      lines.push(
        "",
        sources.length > 0
          ? `**Kilo sources detected:** ${sources.map((source) => `${source.kind} ${source.name} (${source.pointsCount ?? "?"} pts, ${source.compatible ? "compatible" : "INCOMPATIBLE"})`).join("; ")}`
          : "**Kilo sources detected:** none for this workspace",
      )
      // "None" and "none I could read" are different answers, and only one of
      // them is fixed by indexing from scratch.
      if (problems.length > 0) lines.push("", `**Kilo sources unreadable:** ${problems.join(" · ")}`)
      lines.push(
        "",
        "To change settings:",
        "- `/indexing-config help` lists every subcommand and key, or",
        "- Edit `~/.config/opencode/indexing.json` (backend, Qdrant URL/key, provider/model, API keys), or",
        "- Terminal TUI: `/indexing` opens the settings page, and `e` there opens the editor.",
      )
      return lines.join("\n")
    }

    try {
      await ctx.command.transform((editor) => {
        editor.add({
          name: "indexing-config",
          description: "Show the semantic indexing configuration (backend, models, import toggle, index state)",
          execute: async (invocation: { sessionID: string; prompt?: { text?: string } }) => {
            const sessionID = invocation.sessionID
            const parsed = parseIndexingCommand(invocation.prompt?.text ?? "")
            const reply = async (text: string): Promise<void> => {
              await ctx.session.synthetic({ sessionID, text } as never)
            }

            try {
              switch (parsed.action) {
                case "help": {
                  await reply(COMMAND_USAGE)
                  return
                }
                case "error": {
                  await reply(`${parsed.message}\n\n${COMMAND_USAGE}`)
                  return
                }
                case "show": {
                  await reply(await renderConfigReport())
                  return
                }
                case "set": {
                  if (!parsed.hasValue) {
                    // `set <key>` with no value reports the current one.
                    const settings = await getSettings()
                    const current = describeSettingValue(parsed.key, settings)
                    await reply(
                      current === undefined
                        ? `Unknown setting \`${parsed.key}\`.\n\n${COMMAND_USAGE}`
                        : `${parsed.key} = ${current}`,
                    )
                    return
                  }
                  const applied = applySettingValue(parsed.key, parsed.rawValue, await getSettings())
                  if (!applied.ok) {
                    await reply(`${applied.error}\n\n${COMMAND_USAGE}`)
                    return
                  }
                  const { writeSettingsFile } = await import("./src/settings.ts")
                  writeSettingsFile(applied.patch as never)
                  invalidateCaches()
                  await reply(`${parsed.key} = ${applied.display}\n\nSaved to ${settingsFilePath()}`)
                  return
                }
                case "test": {
                  // Like `import` below, this has to name the session's directory:
                  // `test kilo` asks whether an index exists *for a workspace*, and
                  // answering about the service's own directory is always wrong.
                  const targets =
                    parsed.target === "all" ? ["qdrant", "lancedb", "provider", "kilo"] : [parsed.target]
                  const workspace = (await sessionDirectory(sessionID)) ?? root
                  const results: string[] = []
                  for (const target of targets) {
                    const result = await testTarget(target, workspace)
                    results.push(`${target}: ${result.ok ? "OK" : "FAIL"} — ${result.message}`)
                  }
                  await reply(results.join("\n"))
                  return
                }
                case "import": {
                  // The session knows which workspace the user is in; the plugin
                  // instance directory is the one the service runs in, which is
                  // usually a different directory entirely.
                  await reply(await runImport(await sessionDirectory(sessionID), parsed.source))
                  return
                }
              }
            } catch (error) {
              await reply(`Failed: ${describeError(error)}`)
            }
          },
        } as never)

        editor.add({
          name: "indexing-search",
          description: "Search the semantic code index (own + Kilo) with a natural-language query",
          execute: async (invocation: { sessionID: string; prompt?: { text?: string } }) => {
            const sessionID = invocation.sessionID
            const query = (invocation.prompt?.text ?? "").trim()
            const reply = async (text: string): Promise<void> => {
              await ctx.session.synthetic({ sessionID, text } as never)
            }
            if (!query) {
              await reply("Usage: `/indexing-search <what the code does>` — describe the behavior, not an exact symbol.")
              return
            }
            const workspace = (await sessionDirectory(sessionID)) ?? root
            const search = tools.find((tool) => tool.name === "search")
            try {
              if (!search) throw new Error("the semantic search tool is not registered")
              // Reuse the tool, not a copy: command and tool must share the
              // same auto-refresh, rerank, stats and output contract.
              const result = await search.execute({ query }, { directory: workspace } as never)
              await reply(result.output)
            } catch (error) {
              await reply(`Search failed: ${describeError(error)}`)
            }
          },
        } as never)

        editor.add({
          name: "indexing-stats",
          description: "Show local usage, zero-result and latency counters for semantic search",
          execute: async (invocation: { sessionID: string }) => {
            const sessionID = invocation.sessionID
            const workspace = (await sessionDirectory(sessionID)) ?? root
            const stats = tools.find((tool) => tool.name === "stats")
            const reply = async (text: string): Promise<void> => {
              await ctx.session.synthetic({ sessionID, text } as never)
            }
            try {
              if (!stats) throw new Error("the stats tool is not registered")
              const result = await stats.execute({}, { directory: workspace } as never)
              await reply(result.output)
            } catch (error) {
              await reply(`Stats failed: ${describeError(error)}`)
            }
          },
        } as never)
      })

      // Reading the registry already sees the command; this is for clients.
      // They keep their own copy of the command list, and a client that
      // snapshotted it before this plugin loaded never shows the command at
      // all. Reloading marks the registry changed so the `command.updated`
      // event reaches them.
      await ctx.command.reload()
    } catch (error) {
      console.warn(`[opencode-indexing] command registration failed: ${describeError(error)}`)
    }

    // ---- RPC (for the TUI settings view and external clients) ----
    try {
      await ctx.rpc.register(IndexingRpc, {
        "settings.get": async () => {
          const settings = await getSettings()
          // `version` travels with the settings so a client can show which
          // release it is talking to without a second round trip.
          return { settings: settingsView(settings), version: pluginVersion() }
        },

        "settings.set": async (input: unknown) => {
          const { writeSettingsFile } = await import("./src/settings.ts")
          const patch = (input as { patch?: Record<string, unknown> }).patch ?? {}
          writeSettingsFile(patch as never)
          invalidateCaches()
          const settings = await getSettings()
          return { settings: settingsView(settings), version: pluginVersion() }
        },

        "settings.apply": async (input: unknown) => {
          const { key, value } = input as { key?: string; value?: string }
          const applied = applySettingsChange(String(key ?? ""), String(value ?? ""), await getSettings())
          if (!applied.ok) return { ok: false, error: applied.error }
          const { writeSettingsFile } = await import("./src/settings.ts")
          writeSettingsFile(applied.patch as never)
          invalidateCaches()
          const settings = await getSettings()
          return {
            ok: true,
            display: applied.display,
            settings: settingsView(settings),
            version: pluginVersion(),
          }
        },

        "settings.credential": async (input: unknown) => {
          const { provider, value } = input as { provider?: string; value?: string }
          const applied = applyCredential(String(provider ?? ""), String(value ?? ""))
          if (!applied.ok) return { ok: false, error: applied.error }
          const { writeSettingsFile } = await import("./src/settings.ts")
          writeSettingsFile(applied.patch as never)
          // A credential decides whether a stored profile is reachable at all.
          invalidateCaches()
          const settings = await getSettings()
          return {
            ok: true,
            display: applied.display,
            settings: settingsView(settings),
            version: pluginVersion(),
          }
        },

        "catalog.get": async () => {
          const settings = await getSettings()
          return {
            providers: VALID_PROVIDERS.map((provider) => {
              const custom = settings.customProfiles?.[provider] ?? {}
              const models = [...new Set([...listModelIds(provider), ...Object.keys(custom)])]
              return {
                id: provider,
                defaultModel: getDefaultModelId(provider),
                liveTested: isLiveTested(provider),
                models: models.map((modelId) => ({
                  id: modelId,
                  dimension: custom[modelId]?.dimension ?? getModelDimension(provider, modelId) ?? null,
                  kiloMirrored: isKiloMirrored(provider, modelId) === true,
                })),
              }
            }),
          }
        },

        "settings.test": async (input: unknown) => {
          return testTarget((input as { target: string }).target, rootFor(input))
        },

        "kilo.discover": async (input: unknown) => {
          const settings = await getSettings()
          const targetProfile =
            settings.dimension > 0 ? { provider: settings.provider, modelId: settings.modelId, dimension: settings.dimension } : undefined
          const problems: string[] = []
          const workspace = rootFor(input)
          const kiloConfig = readKiloConfig(workspace, options.homeDir).indexing
          const sources = await discoverKiloSources(workspace, {
            qdrant: createKiloQdrant(settings, kiloConfig, createSettingsQdrant(settings)),
            homeDir: options.homeDir,
            kiloConfig,
            targetProfile,
            onProblem: (message) => problems.push(message),
          })
          return {
            sources: sources.map((source) => ({
              kind: source.kind,
              name: source.name,
              pointsCount: source.pointsCount,
              complete: source.complete,
              profile: source.profile
                ? `${source.profile.provider}:${source.profile.modelId}:${source.profile.dimension}`
                : null,
              compatible: source.compatible,
              // Why a source is refused, and which checkout it belongs to: the
              // same collection can be compatible as a baseline and not here.
              ...(source.reason ? { reason: source.reason } : {}),
              ...(source.role ? { role: source.role } : {}),
            })),
            problems,
          }
        },

        "status.get": async (input: unknown) => {
          const settings = await getSettings()
          const workspace = rootFor(input)
          const kiloConfig = readKiloConfig(workspace, options.homeDir).indexing
          const status = await getStatus(
            {
              qdrant: createSettingsQdrant(settings),
              kv,
              root: workspace,
              settings,
              kiloConfig,
              homeDir: options.homeDir,
            },
            { checkFreshness: (input as { checkFreshness?: boolean }).checkFreshness === true },
          )
          const summary = [
            `Own index (${status.own.kind}): ${status.own.exists ? `${status.own.points} points, ${status.own.complete ? "complete" : "incomplete"}` : "not built"}`,
            status.kilo.collection ? `Kilo: ${status.kilo.collection} (${status.kilo.points} points)` : "Kilo: none",
            status.freshness.checked
              ? `Freshness: ${status.freshness.added} new / ${status.freshness.maybeStale} changed / ${status.freshness.deleted} deleted`
              : "Freshness: not checked",
          ].join(" · ")
          return {
            summary,
            ownKind: status.own.kind,
            ownStore: status.own.store,
            ownPoints: status.own.points,
            ownComplete: status.own.complete,
            kiloCollection: status.kilo.collection,
            recommendation: status.recommendation,
            workspace: rootFor(input),
            // A stopped Qdrant and an empty index both yield null points, and
            // without this the footer could not tell them apart.
            ownStoreReachable: status.own.kind === "lancedb" ? true : status.qdrant.reachable,
          }
        },

        "index.build": async (input: unknown) => {
          try {
            const settings = await getSettings()
            const report = await runIndex(
              { kv, root: rootFor(input), settings, qdrant: createSettingsQdrant(settings) },
              {
                mode: "build",
                rebuild: (input as { rebuild?: boolean }).rebuild === true,
                skipImport: (input as { skipImport?: boolean }).skipImport === true,
              },
            )
            invalidateCaches(rootFor(input))
            return { summary: summarizeReport(report) }
          } catch (error) {
            // Returning the failure as data keeps the message readable. Letting
            // it escape turns a perfectly good Error into an opaque RPC 500,
            // which is what reached the user as "[object Object]".
            return { summary: "Indexing failed", error: describeError(error) }
          }
        },

        "index.refresh": async (input: unknown) => {
          try {
            const settings = await getSettings()
            const report = await runIndex(
              { kv, root: rootFor(input), settings, qdrant: createSettingsQdrant(settings) },
              { mode: "refresh", maxFiles: (input as { maxFiles?: number }).maxFiles },
            )
            invalidateCaches(rootFor(input))
            return { summary: summarizeReport(report) }
          } catch (error) {
            return { summary: "Refresh failed", error: describeError(error) }
          }
        },

        "index.import": async (input: unknown) => {
          try {
            return { summary: await runImport((input as { directory?: string }).directory, (input as { source?: string }).source) }
          } catch (error) {
            return { summary: "Import failed", error: describeError(error) }
          }
        },

        "workspaces.list": async () => {
          return listWorkspaces()
        },

        "workspace.forget": async (input: unknown) => {
          try {
            return await forgetOwnWorkspace((input as { store?: string }).store ?? "")
          } catch (error) {
            // Returning the failure as data keeps the message readable instead
            // of collapsing it into an opaque internal RPC error, and `reason`
            // lets a caller tell a refusal from an infrastructure failure.
            return {
              ok: false,
              reason: error instanceof ForgetRefusedError ? "refused" : "failed",
              summary: describeError(error),
              pointsDeleted: null,
            }
          }
        },
      } as never)
    } catch (error) {
      console.warn(`[opencode-indexing] RPC registration failed: ${describeError(error)}`)
    }
  },
} satisfies Plugin.Plugin

export default plugin
