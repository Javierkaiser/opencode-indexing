/**
 * Shared types for opencode-indexing.
 * All modules align with this file. Keep it dependency-free.
 */

export type EmbedderProvider =
  | "local"
  | "mistral"
  | "openai"
  | "ollama"
  | "openai-compatible"
  | "gemini"
  | "voyage"
  | "openrouter"

export interface EmbeddingProfile {
  provider: EmbedderProvider
  modelId: string
  dimension: number
}

export interface ModelProfile {
  dimension: number
  scoreThreshold?: number
  queryPrefix?: string
  /**
   * Largest input the model accepts, in tokens.
   *
   * Not the same for every model, and the spread is wide: `mxbai-embed-large`
   * takes 512 while `voyage-code-4` takes 32,000. Sizing every request by one
   * global constant silently truncates every chunk past the smallest model's
   * limit, and that truncated vector is stored as if it covered the whole
   * function.
   */
  maxInputTokens?: number
  /** Documented ceiling on items in one request, where the provider publishes one. */
  maxBatchItems?: number
  /** Documented ceiling on tokens in one request, where the provider publishes one. */
  maxBatchTokens?: number
  /**
   * Whether the provider documents its output as already L2-normalised.
   *
   * The provider's claim, not a measurement we rely on. Mistral documents its
   * embeddings as "norm 1" and a live call measured 0.9913, which is why every
   * comparison here uses cosine regardless: it is correct either way, and this
   * field exists only so a future fast path knows whether a bare dot product
   * would be equivalent.
   */
  normalized?: boolean
  /**
   * Marks a model we know about that Kilo's registry does not.
   *
   * The catalog is a mirror, so that query embeddings stay interchangeable with
   * a Kilo index. An entry with no Kilo counterpart is still useful, but it can
   * never be import-compatible, and the status report has to be able to say so.
   */
  kiloMirror?: boolean
}

export interface ProviderCredentials {
  mistralApiKey?: string
  openAiApiKey?: string
  ollamaBaseUrl?: string
  openAiCompatibleBaseUrl?: string
  openAiCompatibleApiKey?: string
  geminiApiKey?: string
  voyageApiKey?: string
  openRouterApiKey?: string
}

/** Fully resolved settings used at runtime. */
export interface IndexingSettings extends EmbeddingProfile {
  /** Backend for the plugin's OWN index. */
  vectorStore: "qdrant" | "lancedb"
  /**
   * Store Kilo keeps its own index in, when kilo.jsonc says so.
   *
   * Kept alongside `vectorStore` rather than folded into it: Kilo decides where
   * an import reads from, the own index decides where it writes, and the status
   * report needs both to know whether an unreachable Qdrant is a problem here or
   * simply not this user's business.
   */
  kiloVectorStore: "qdrant" | "lancedb" | null
  qdrantUrl: string
  qdrantApiKey?: string
  /** Base directory for the plugin's own LanceDB stores. */
  lancedbDirectory: string
  scoreThreshold: number
  queryPrefix?: string
  /** User-defined model metadata, keyed by provider and model id. */
  customProfiles?: Partial<Record<EmbedderProvider, Record<string, Partial<ModelProfile>>>>
  searchMinScore?: number
  searchMaxResults: number
  embeddingBatchSize: number
  maxFileSizeBytes: number
  fileExtensions: string[]
  autoRefresh: boolean
  /** Import vectors from Kilo Code's existing index instead of re-embedding. */
  importFromKilo: boolean
  /**
   * Search Kilo's index alongside the own one.
   *
   * Optional like `codegraph`: absent means on, which is what the resolver
   * writes and what every hand-built fixture gets without threading a new field
   * through ten files. Off is the escape hatch for a workspace whose Kilo
   * collection was built with a profile this machine cannot embed any more (an
   * expired cloud key, an exhausted budget): the own index stays searchable
   * without paying for the other half.
   */
  searchKilo?: boolean
  /** Master switch: when false nothing is written to nor refreshed in the own index. */
  enabled: boolean
  /**
   * Also launch the codegraph CLI when the workspace is indexed.
   *
   * Optional so that every fixture, every caller and every consumer that builds
   * settings by hand keeps compiling: a companion that must be threaded through
   * eight test doubles to exist is a dependency, not a companion. Callers read
   * it as `settings.codegraph !== false`, which treats absent as "try it" —
   * and "try it" is a no-op when the CLI is not installed.
   */
  codegraph?: boolean
  credentials: ProviderCredentials
  /** Warnings produced while resolving configuration. */
  warnings: string[]
}

export interface FileEntry {
  absPath: string
  /** Workspace-relative path with native separators (Windows: backslash). */
  relPath: string
  size: number
  mtimeMs: number
}

export interface ScanOptions {
  /** Extensions with dot, lowercase. Empty/undefined = all files. */
  extensions?: readonly string[]
  maxFileSizeBytes?: number
  /** Extra gitignore-style patterns. */
  ignoreGlobs?: readonly string[]
  maxFiles?: number
}

export interface ScanResult {
  files: FileEntry[]
  skippedTooLarge: number
  skippedIgnored: number
  truncated: boolean
}

export interface Chunk {
  /** Workspace-relative, native separators (same as FileEntry.relPath). */
  filePath: string
  content: string
  /** 1-based inclusive. */
  startLine: number
  endLine: number
  type: string
  segmentHash: string
  fileHash: string
}

export interface QdrantPoint {
  id: string
  vector: number[]
  payload: Record<string, unknown>
}

export interface QdrantFieldCondition {
  key: string
  match: { value: unknown }
}

export interface QdrantFilter {
  must?: QdrantFieldCondition[]
  must_not?: QdrantFieldCondition[]
  should?: Array<{ must: QdrantFieldCondition[] }>
}

export interface QueryOptions {
  vector: number[]
  filter?: QdrantFilter
  scoreThreshold?: number
  limit?: number
  include?: string[]
  hnswEf?: number
}

export interface QueryHit {
  id: string | number
  score: number
  payload: Record<string, unknown> | null
}

export interface SearchHit {
  filePath: string
  score: number
  startLine: number
  endLine: number
  codeChunk: string
  fileHash?: string
  source: "kilo" | "own"
  /** Original vector score, before the lexical rerank. */
  vectorScore?: number
  /** Lexical overlap signal, 0..1. Absent when the query had no usable terms. */
  lexicalScore?: number
  /** Query terms the result matched, useful when explaining a ranking. */
  matchedTerms?: string[]
}

export interface StoreInfo {
  name: string
  exists: boolean
  pointsCount?: number
  profile?: EmbeddingProfile
  schema?: number
  complete?: boolean
}

export interface Embedder {
  readonly provider: EmbedderProvider
  readonly modelId: string
  readonly dimension: number
  /**
   * Embed a list of texts. `asQuery` is informational: prefix behavior is
   * applied consistently with the provider/model catalog either way.
   */
  embed(texts: string[], options?: { asQuery?: boolean }): Promise<number[][]>
}

export interface KVStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
  scan(options: {
    prefix: string
    after?: string
    limit?: number
  }): Promise<{ entries: Array<{ key: string; value: unknown }>; next?: string }>
}

export interface ManifestFileRecord {
  hash: string
  size: number
  mtimeMs: number
  indexedAt: number
}

export interface Manifest {
  version: 1
  root: string
  collection: string
  profile: EmbeddingProfile
  /** relPath -> record */
  files: Record<string, ManifestFileRecord>
  lastRun?: number
  complete?: boolean
}

export interface IndexReport {
  mode: "refresh" | "build"
  scanned: number
  newFiles: number
  changedFiles: number
  deletedFiles: number
  unchangedFiles: number
  chunksUpserted: number
  batches: number
  durationMs: number
  /** Fatal issues: files that were left unindexed by this run. */
  errors: string[]
  /**
   * Non-fatal issues that did not leave files unindexed (e.g. stale-point
   * cleanup failed). Reported to the user but never poison completion.
   */
  warnings: string[]
  /** Non-fatal notes (e.g. truncated scans skipped deletion detection). */
  notes?: string[]
  /** Set when the build seeded from a Kilo Code index instead of embedding. */
  imported?: {
    source: string
    kind: "qdrant" | "lancedb"
    chunks: number
  }
  /**
   * Every Kilo source that seeded this build, in import order.
   *
   * A linked worktree imports two: the delta indexed from the worktree itself
   * and the baseline from the main checkout. `imported` keeps naming the
   * primary one so callers written before this field keep working.
   */
  importedSources?: Array<{
    source: string
    kind: "qdrant" | "lancedb"
    chunks: number
    role?: "baseline" | "delta"
  }>
}
