# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.15.2] - 2026-11-30

### Added

- **Build, refresh, import and status are native TUI slash commands.**
  `/indexing-build` (alias `/indexing_build`) accepts `--rebuild` and
  `--skip-import`; `/indexing-refresh` accepts `--max-files`; `/indexing-import`
  accepts a source name; `/indexing-status` reports state and freshness. They
  execute through the server RPC instead of being submitted to the model.

## [0.15.1] - 2026-11-30

### Fixed

- **`/indexing-config` now runs inside the TUI.** It was a server command only,
  so the TUI submitted it to the model instead of dispatching it. The TUI now
  registers its own slash command with arguments and executes `show`, `set`,
  `test` and `import` through the server RPC, including the local toast.
- **Changing the embedding provider clears the dimension too.** Leaving the old
  dimension in `indexing.json` could pair the new provider's default model with
  the previous model's vector size (for example, the bundled 128d local model
  with a stale 256d setting). The next build now resolves the new provider's
  default dimension unless one is set explicitly.

## [0.15.0] - 2026-11-30

### Added

- **Two Blink static models for the `local` provider.** `blink-multilingual-64M`
  is 256d, MIT, covers 100+ languages and is both smaller and stronger than
  `potion-multilingual-128M` (MMTEB retrieval 47.52 vs 41.22; download 256 MB
  instead of 512 MB). `blink-code-16M` is the code-specific option: 16M
  parameters, 256d, MIT, with published gains on TypeScript and other unseen
  languages. Both use the existing downloaded-weights path, so there is no
  Ollama, ONNX runtime or server.

### Changed

- **The local benchmark no longer scores the label file as a hit.** The runner
  excludes `bench/` from the grep corpus, parses result blocks instead of every
  path-like line, and reports a clean local-model comparison. In the 30-query
  development check, `blink-multilingual-64M` leads (`Hit@10` 63.3%, MRR 0.246,
  nDCG@10 0.334) over `blink-code-16M` (56.7%, 0.239, 0.315), grep (56.7%,
  0.213, 0.298) and `potion-multilingual-128M` (53.3%, 0.189, 0.263).

## [0.14.0] - 2026-11-30

### Changed

- **Search results are reranked by meaning plus term overlap.** The vector
  candidates keep their recall, then identifiers, file names and error-ish terms
  lift the hits that would otherwise be buried by a slightly higher but generic
  vector score. Queries with only stopwords keep the original vector order. On
  the repository's 30-query benchmark, MRR moved from 0.489 to 0.500 and nDCG@10
  from 0.624 to 0.633 against the same index.
- **A search says when its index may be stale.** The inline refresh now reports
  whether it refreshed, skipped because too many files changed, or could not
  check; the line travels with both empty and non-empty results.
- **Usage counters are local and query-free.** `indexing_stats` reports calls,
  zero results, errors, stale-index calls and p50/p95 latency per workspace.
  `indexing_status` carries a one-line summary once searches exist.

### Added

- **`/indexing-search <query>` and `/indexing-stats` server commands** reuse the
  search tool, so the user can search without relying on the model to choose it.
- **`indexing_stats` is part of the installer's read-only permission set**, and
  the README/skill document the counters and the command shortcuts.

## [0.13.0] - 2026-11-24

### Changed

- **Live search reads Kilo's current store, including LanceDB.** Kilo defaults to
  LanceDB now; `indexing_search` used to look only at Qdrant, so a healthy Kilo
  LanceDB answered as if Kilo had no index. Both stores are searched read-only,
  the project's `indexing.vectorStore` decides which one is active, and a stale
  index left behind by a store switch is not mixed into the results.
- **Kilo's project config is read with Kilo's own precedence.** Workspace and
  ancestor `kilo.jsonc`/`kilo.json`, `.kilo`/`.kilocode` directories, `KILO_CONFIG`,
  `KILO_CONFIG_DIR` and `KILO_CONFIG_CONTENT` can change the store, the LanceDB
  directory, the Qdrant URL and the embedding profile used to read Kilo. The own
  index keeps its own configuration and is not redirected by project scope.
- **A linked worktree is searched as baseline + delta, not just imported that
  way.** Delta hits win; a baseline hit is returned only when the file in this
  checkout still hashes to the value Kilo indexed in the main checkout. The
  lookup expands the limit when the hash filter removes too many hits, like
  Kilo's overlay.
- **`indexing_import` imports the same worktree pair as a build.** It uses the
  delta-first/baseline-skip plan, seeds the manifest so the next refresh does not
  re-embed what it copied, and reports the precise provider/schema/profile
  refusal instead of a generic incompatible-profile error.
- **Embedding models can be described without a code change.** `indexing.json`
  gained a `models` map (`dimension`, `queryPrefix`, `maxInputTokens`,
  `maxBatchItems`, `maxBatchTokens`, `scoreThreshold`) and the settings commands
  gained `dimension`, `queryprefix`, `maxinputtokens` and `modelscorethreshold`.
  A custom entry that changes a mirrored Kilo model warns that its index may no
  longer be importable.

### Added

- **Custom model metadata is editable from the Desktop settings page** through
  the native dimensions row, and the server's catalog now lists custom entries.
- **A weekly Kilo drift check.** `npm run check:kilo-mirror` compares the mirrored
  model registry and constants against Kilo upstream; the `kilo-drift` workflow
  runs it on a schedule and opens or closes one issue. It is not part of normal
  PR CI and never blocks on the network.
- **The README and bundled skill document live LanceDB search, project config,
  worktree search, custom models and the drift monitor.**

### Dependencies

- `@lancedb/lancedb` 0.41.0 (still reads databases written by Kilo 0.26.2) and
  OpenTUI 0.9.7. `mini-semantic-search` stays on 0.1.0 because 0.2 bundles a
  different 256d model, and OpenTUI pins Solid 1.x and web-tree-sitter 0.25.10.

## [0.12.0] - 2026-11-24

### Changed

- **An import says why a Kilo source is incompatible.** The profile comparison
  still decides it, but the report now names the reason — a provider this plugin
  has no adapter for (`kilo`, `bedrock`, `vercel-ai-gateway`), a
  provider/model/dimension mismatch, or a metadata schema it does not read —
  instead of leaving a bare `compatible: false` to be interpreted.
- **Kilo's LanceDB is read from every candidate directory.** Kilo 7.8.32
  defaults to LanceDB under its state directory, so the import looks for
  `<basename>-<hash16>` databases under `~/.local/state/kilo/indexing/lancedb`,
  the `XDG_STATE_HOME` and Windows equivalents, and the `opencode`-named
  directory older builds used; `KILO_INDEX_KILO_LANCEDB_DIR` still names the
  base explicitly. A missing candidate is not an error, and an unreadable one
  keeps its reason.
- **A linked worktree imports its baseline and its delta.** Kilo keeps the main
  worktree's database plus a delta for the linked one and merges them at search
  time; the import reads both and says which side is missing when only one
  exists, instead of reporting that there is no Kilo index. A workspace opened
  in a subdirectory of the worktree is mirrored into the main checkout the way
  Kilo mirrors it. Baseline files are re-hashed by the scan that follows, so a
  local change Kilo had not indexed yet is not mistaken for the main checkout's
  content.

### Added

- **The README documents Kilo's two source shapes, the importable providers and
  the worktree model**, and distinguishes Kilo's `semantic_search` from
  `indexing_search`. The bundled skill carries the same distinction, and a
  catalog test pins `kilo`, `bedrock` and `vercel-ai-gateway` as deliberately
  unsupported.

## [0.11.0] - 2026-11-24

### Changed
- **Index runs overlap network work and stop rewriting the manifest per batch.**
  Embedding and upsert batches now run concurrently (three in flight for hosted
  providers, one for the local model, overridable with
  `KILO_INDEX_EMBEDDING_CONCURRENCY`), manifest saves are coalesced, and path
  deletes are sent to the store in bounded batches. LanceDB reuses one
  connection per database through a per-database queue, search caches its
  metadata and auto-refresh checks, query embeddings run in parallel, and an
  imported manifest seeds file size and mtime with a bounded parallel `stat`
  pass.

### Added
- **`npm run perf` measures indexing throughput on synthetic data.** It indexes
  generated TypeScript files with fake embeddings and an in-memory store, so it
  reports batching and bookkeeping without a provider account or network calls.

## [0.10.3] - 2026-11-24

### Changed
- **The dev toolchain moves to OpenCode 2.4.1.** `@opencode/plugin` and
  `@opencode/theme` are pinned to exactly 2.4.1 in devDependencies, and
  `@opentui/core` and `@opentui/solid` to exactly 0.9.4. The OpenTUI pin is not
  cosmetic: `@opencode/theme` 2.4.1 pins its `@opentui/core` peer to exactly
  0.9.4, so the caret this repository used before would resolve a newer OpenTUI
  and leave npm reporting an invalid peer. The consumer peers do not change:
  `@opencode/plugin >=2.2.7` and `solid-js >=1.9.0`. The Desktop page still uses
  the settings components added in 2.2.6, so the floor stays 2.2.7; the
  devDependencies follow the current host (CLI 2.4.1) so the typecheck sees the
  SDK it ships.
- **The tool wrapper no longer reads `context.signal`.** OpenCode 2.4.1 turned
  it into a getter whose first read opts a call into cooperative stop; a tool
  that never observes it would then be asked to finish instead of being
  interrupted. None of this plugin's tools observes the signal, so leaving it
  unread preserves the previous Stop behaviour. The dependency test now also
  checks the theme's exact `@opentui/core` peer, and the README documents that
  `@latest` plugins update themselves since 2.4.0.

## [0.10.2] - 2026-11-10

### Fixed
- **The re-run guard no longer tells an installed user to delete
  `indexing.json`.** With the plugin installed, the other half of the guard
  would still skip, so that instruction went in circles. The message now points
  at Settings → Indexing, and the README distinguishes an installed plugin from
  a settings file without one: only the latter can be removed and re-run to
  apply the profile.

## [0.10.1] - 2026-11-10

### Changed
- **Re-running `--aio` no longer replaces an existing provider, model or store.**
  It re-applied the all-in-one profile and re-ran the model prefetch on every
  run, so a machine already set up with another provider, model or vector store
  was moved back to the local profile by a command that reads as an update. When
  the plugin is already installed — a `plugins` entry in `opencode.json`, the
  copy at `<config>/opencode/plugins/opencode-indexing`, the package in
  `opencode plugin list` — or `indexing.json` already exists, the installer now
  reports what it found, leaves the file untouched, and skips the model
  prefetch. The idempotent steps still run: plugin add/update, codegraph
  registration, the permission rules and the service restart. To apply the
  profile deliberately, back up and remove `indexing.json` and run `--aio`
  again.

## [0.10.0] - 2026-11-10

### Added
- **`--aio` / `--all-in-one` is the install for a machine that never ran Kilo.**
  It implies `--package` and `--with-codegraph`, so one command installs the
  published plugin and the codegraph companion, and then writes a local-only
  profile to `~/.config/opencode/indexing.json`: embedded LanceDB, the
  multilingual static model at 256 dimensions, no Kilo search, no import from
  Kilo and no auto-refresh. `dimension` is written out because `kilo.jsonc` is
  consulted before the model registry, so a dimension left behind by Kilo would
  otherwise override the model's 256; `autoRefresh: false` because the installer
  does not build the index - that stays a decision the user makes from Settings,
  `/indexing` or `indexing_build`. The model is downloaded and validated at
  install time (~512 MB fp32, ~123 MB after quantization) by running the
  plugin's own `settings.test` for `lancedb` and `provider`, which also confirms
  the 256 dimensions; `--no-restart` skips that. Existing keys and credentials in
  `indexing.json` are preserved, a file that is not valid JSON is left untouched
  with a warning, and a plugin option that sets one of the profile keys still
  wins over the file. `--aio` cannot be combined with `--local`, and both
  wrappers forward it (`-Aio` in PowerShell).

## [0.9.0] - 2026-11-10

### Changed
- **The Desktop composer pill shows the index state, not the point count.**
  "2.2k points" answered how big the index was, not whether it could be used,
  and the number is one click away in Settings. The pill now reads `indexed`,
  `index stale`, `not indexed`, `paused`, `indexing…`, `reading…`, `no index`
  or `index error` - the same vocabulary as the terminal footer and the chat
  line, so the same state never reads differently in two places.
- **The bundled skill moved to `skills/opencode-indexing/SKILL.md`.** It used
  to be a string inside `index.ts`, registered with an
  `opencode-indexing://skill/indexing` path that is not a file: the host could
  not give it a real base directory or list supporting files. The server
  registers the real file now, and `files` ships it. The content also documents
  the `path` argument, that the limit comes from `searchMaxResults`, that
  search keeps working while indexing is paused, what `searchKilo: false`
  changes, and that `.ps1` is outside the default extension allowlist.

## [0.8.0] - 2026-11-10

### Added
- **`ownStoreReachable` is part of the `status.get` output contract.** The
  server has computed it since the footer needed to tell an unreachable store
  from an index that simply does not exist yet, and the TUI and the GUI already
  read it, but the declared schema never listed it: it survived only because the
  schema allows additional properties, so a consumer validating against the
  definition could not see it. It is declared now.

### Changed
- **The dev toolchain moves to OpenCode 2.2.7.** `@opencode/plugin` and
  `@opencode/theme` are pinned to exactly 2.2.7 in devDependencies, and the
  consumer peers are `@opencode/plugin >=2.2.7` and `solid-js >=1.9.0`, both
  still optional. The floor comes from the Desktop page: it is built from the
  settings components OpenCode 2.2.6 added, so an older host cannot render it.
  The pins are exact because the SDK the typecheck sees has to be the one the
  page's components come from.
- **`@opencode/theme` and `@opentui/*` are no longer consumer peers.** The TUI
  is JSX-free and imports the host runtime through virtual module ids, so
  OpenTUI is needed only to typecheck those declarations — a devDependency, not
  something a consumer installs. The theme is provided by the host and pinned by
  the SDK. Peers that the package never loads itself only ask users to resolve
  dependencies it does not use.
- **The Desktop settings page is rebuilt on the host's own components.**
  `SettingsLayout`, `SettingsSection`, `SettingsRow` and `Select` replace the
  hand-rolled layout that copied the host's measurements and coloured itself
  from `--v2-*`. A copied number is a snapshot of one release and drifts
  silently; the components cannot drift from the host they come from, so the
  page follows its theme and layout by construction.

### Fixed
- **`searchKilo: false` is no longer reported as a missing Kilo index.**
  `indexing_status` now says that Kilo search is disabled instead of reusing the
  "no Kilo index" text, `indexing_search` says only the own index was searched
  when it finds nothing, and the paused line in `indexing_config` says search
  reads the own index only. The two states need different actions — a switch
  versus a build — and the old wording sent readers to the wrong one. The "Set
  up locally" preset also stopped writing `searchKilo: true`, so it no longer
  overrides a choice the user made.
- **The LanceDB install hint no longer names 0.26.2.** The package has shipped
  `@lancedb/lancedb` 0.40.0 since 0.3.2, but the message shown when the module
  is missing still told people to install 0.26.2 — a downgrade of the native
  binary the code is written against. It names 0.40.0 now.
- **The `index.import` RPC no longer declares a `rebuild` input that nothing
  reads.** The schema offered it and the handler ignored it, so a caller who
  passed it believed the index had been dropped and rebuilt. It is gone. The
  `indexing_build` and `indexing_import` tools keep their own `rebuild`, which
  is honored.

## [0.7.3] - 2026-11-03

### Fixed
- **The Desktop settings page was missing the `searchKilo` switch** added in
  0.7.2. The TUI page and the dialog editor had it; the GUI — which is where a
  Desktop user looks — still offered only "Import from Kilo", so the setting was
  unreachable from there.

## [0.7.2] - 2026-11-03

### Added
- **`searchKilo`, so a local index stays searchable next to an unusable Kilo
  one.** Search reads both indexes and refuses to answer when one of them holds
  points built with a profile this machine cannot embed — an expired cloud key or
  an exhausted budget. That refusal is right (a half answer looks complete), but
  it left the own index unreachable too. With `searchKilo: false`
  (`KILO_INDEX_SEARCH_KILO=false`, or the new switch in the settings page and the
  dialog menu) the search uses the own index only, without querying Qdrant for
  Kilo's collection at all.

  Wired through the whole surface: settings file, plugin options, environment,
  `indexing_config`, the TUI page, the dialog editor and the RPC view.

### Documentation
- The README explains when turning Kilo's index off is the right move.

## [0.7.1] - 2026-11-02

### Fixed
- The `indexing_config_set` description and the bundled skill still said the
  settings file never stores keys in plain text, and pointed only at the
  environment or plugin options. Keys can be typed in the TUI and the Desktop
  page; both messages now say so, and still refuse credentials on a tool call.
- The `indexing_config` description now points at `indexing_config_set` and the
  settings surfaces, instead of only the slash command and the file.
- The README's surface list said “all three terminal surfaces”; it now lists the
  four, including the Desktop page, and the duplicated “model is chosen from a
  catalog” sentence is gone.

## [0.7.0] - 2026-11-02

### Added
- **The Desktop settings page configures everything.** It was a read-only report
  with three switches. It now edits the embedding provider and model from the
  server's catalog, the vector store and its locations, the API keys, the search
  limits and the indexing switches, all through the host's own controls and
  dialogs.
- **A one-click local setup.** “Set up locally” checks LanceDB, selects the
  bundled local model and embedded LanceDB, turns on import-from-Kilo and
  auto-refresh, and runs the first build. No key, no server, one reindex.
- `catalog.get`, `settings.apply` and `settings.credential` RPC methods. The
  catalog is served rather than imported because `src/registry.ts` imports
  `node:crypto` and the GUI runs in the renderer, with no Node built-ins.
- `settings.get` now reports `codegraph`, `searchMinScore`,
  `embeddingBatchSize`, `fileExtensions`, `kiloVectorStore` and `warnings`, so
  the page can show and edit them.

### Changed
- **Credentials are editable from the settings surfaces.** The TUI already wrote
  keys to `indexing.json`; the Desktop page now does too, through a native
  secret prompt and its own `settings.credential` method. The chat tool still
  refuses them, because a tool call is recorded in the conversation.
- The README said API keys were never written to `indexing.json` in plain text.
  That was false: the TUI has always written them. It now states what happens,
  and recommends the environment or plugin options for anyone who does not want
  them in that file.

### Fixed
- The credential-refusal message repeated the same false claim. It now points to
  the surfaces where a key can be typed.

## [0.6.3] - 2026-11-02

### Fixed
- **The Desktop page did not match the host's measurements.** The previous
  version invented a header inside the card and sized its rows by eye, which is
  why it still read as a neighbouring app rather than the same one. The values
  now come from the app's own settings CSS: a 720px column, 48px above the page
  title, lists with a layer-01 background and a half-pixel inset border, rows
  with 20px of vertical padding and a half-pixel separator, a 15px/640 page
  title and 13px/530 row titles. The section title moved above its list, where
  the host puts it, instead of living inside it.
- **Colours come from the app's theme variables** (`--v2-*`) rather than a grey
  mixed from `currentColor`. The variables are the ones the host itself uses, so
  light and dark follow exactly instead of approximately.
- The three switch rows carry the host's title-plus-description layout, which is
  also what gives them the height the other settings rows have.

## [0.6.2] - 2026-11-02

### Changed
- **The Desktop settings page looks like the rest of the app.** It was drawing
  its own buttons, borders and typography, which is why it read as a different
  application next to Pairing or Projects. The page now has a title and
  subtitle, cards with a section header and separated rows, and uses the host's
  own controls: `ctx.ui.Button`, `IconButton`, `Tooltip`, `Loader`, `Icon` and
  `Switch`. The SDK exposes no theme tokens, so the layout stays ours and every
  border is mixed from `currentColor`, which follows the host's light and dark
  themes instead of hardcoding a grey.

- **Indexing enabled, Import from Kilo and Auto refresh are now editable from
  Desktop.** They are the three booleans, so they use the host's switch rather
  than a checkbox that only exists here. Each write goes through
  `settings.set`, and the page adopts the settings the server returns rather
  than the value it asked for: a clamped or rejected change cannot look accepted
  until the next reload. A failed write shows a toast and leaves the switch on
  the stored value.

### Added
- Two tests pin the presentation: the page uses the host's components and
  contains no raw `<button>`, and the three booleans are wired to `settings.set`
  with the server's answer adopted through `mutate`.

## [0.6.1] - 2026-11-02

### Fixed
- **The Desktop settings page rendered blank.** It asked `status.get` for a
  freshness check. A settings page has no session, so the request carried no
  directory and the server scanned its own — on a service started from a home
  directory, that is the whole machine. The scan outlived the RPC transport
  timeout, the promise rejected, and the page had nothing left to render. The
  read is now the cheap one: freshness belongs to the index actions, not to
  opening a page.

- **A failed read shows its reason instead of producing a blank page.** The
  resource resolves with `{ error }` rather than rejecting, and the page renders
  that reason with a Reload button. A rejected resource has nothing to render,
  which is how the bug above stayed invisible long enough to ship.

- **The page takes the setup context as a prop.** It called `usePlugin`, which
  throws outside the host's provider; the SDK documents that provider for
  routes, dialogs and slots, not for settings pages. Whether the host wraps this
  page was an assumption, and it did not need to be one.

### Added
- Three tests pin those three properties by reading the source, because each is
  invisible to the typecheck and only fails at runtime inside the app.

## [0.6.0] - 2026-11-02

### Added
- **An OpenCode Desktop GUI part.** The package now exports
  `./gui-experimental` as one prebuilt CommonJS file,
  `dist/gui-experimental.cjs`, built with Vite from `src/gui.tsx` and the
  `@opencode/plugin/gui` SDK. Desktop loads it beside the server and TUI parts
  and gets three surfaces: a settings page that reports the plugin's
  configuration read-only, with Build and Refresh actions, palette commands for
  those two index actions, and a composer pill for index state. The TUI footer
  stays terminal-only; the composer pill is how the same state reaches Desktop.

  This is also the package's fourth V2 part. The same npm package now exports
  `.` (server), `./tui`, `./gui-experimental` and `./rpc`, and the host loads
  the parts a given client needs. The build tools are `devDependencies`: the
  published package ships the bundle, not Vite, vite-plugin-solid or SolidJS.

### Changed
- **The plugin id is `javierkaiser.indexing`, not `opencode.indexing`.** OpenCode
  reserves the `opencode` namespace for its own plugin ids, and a plugin id in
  that namespace prevents OpenCode Desktop from loading the plugin's GUI at all:
  keeping the old id would have kept the new Desktop part from appearing, no
  matter what the package exported. The package name, tool namespace and
  settings file are unchanged.

  The id is also the host storage namespace, so the file manifest written under
  `opencode.indexing` is not visible under `javierkaiser.indexing`. On first use
  after upgrading, the own index is reindexed once: the workspace is rescanned
  and every indexed file is embedded again. No vectors are deleted, and Kilo's
  index is untouched. With the bundled local model the pass makes no API calls;
  with a cloud provider it is one full embedding run.

  The TUI command ids still begin with `opencode.indexing` (`settings`,
  `dialogs`, `toggle` and the page keys). They are a keybinding contract
  independent of the plugin id, and renaming them would break existing
  `cli.json` bindings. The new Desktop commands are published as
  `javierkaiser.indexing.build` and `.refresh`; they had no earlier id to
  preserve.

- **Development dependencies move to the host's current SDK.** `@opencode/plugin`
  and `@opencode/theme` go to 2.2.5 and `@opentui/*` to 0.8.1, which is what
  OpenCode 2.2.5 ships. The peer ranges stay at `>=0.5.17` because the TUI's
  virtual modules resolve against whatever runtime the host provides; only the
  typecheck needs a concrete version. This also removes a fresh-install
  conflict: `^2.2.0` resolved to 2.2.5, whose OpenTUI peer is `>=0.8.0`, against
  a 0.7 development dependency.

- **The peer dependency policy was re-examined and kept.** `@opencode/plugin`,
  `@opencode/theme`, `@opentui/core`, `@opentui/solid` and `solid-js` remain
  optional peers rather than installable dependencies. The ranges document the
  host runtime version the plugin targets; the repository's devDependencies pin
  the versions its typecheck and tests run against. Requiring them would install
  a second copy of a runtime the host already provides, the failure 0.3.5 fixed.

## [0.5.0] - 2026-10-29

### Added
- **A multilingual local model.** `provider: "local"` now also accepts
  `potion-multilingual-128M` (256 dimensions, 101 languages, MIT). It uses the
  same static scheme as the English default — no ONNX, no service, ~0.35 ms per
  chunk — and downloads its weights once (512 MB fp32, cached as 123 MB int8
  plus its tokenizer).

  Weights are quantized per token row. A single scale for the whole table was
  dominated by its largest value (5.7 against a mean of 0.25), so small rows
  rounded to zero: those rows ended up with a cosine of 0 against their fp32
  originals. Per-row scales keep every row above 0.9998 for 2 MB of extra
  scales.

  Measured with `bench/run.mjs`: English recall stays at 100% and MRR is 0.404
  against 0.490 for the English model and 0.518 for Mistral codestral; on five
  Spanish queries it is 0.433 against 0.500. The model does align the languages
  (cosine 0.69–0.77 between a Spanish question and its English translation,
  0.25 for unrelated text), but on this repository's English code the English
  model still ranks better. It is opt-in by model id because it holds ~500 MB
  while loaded; the process drops it after five idle minutes.

### Changed
- The benchmark set grows from 25 to 30 queries with five Spanish ones.

## [0.4.0] - 2026-10-29

### Added
- **Bundled local embeddings: no API key and no network required.**
  `provider: "local"` embeds with a ~2 MB static model (potion-base-8M packed to
  128 dimensions at 4 bits) that runs in plain TypeScript in the same process —
  no native addon, no ONNX runtime, no background service — at about 0.2 ms per
  chunk. It becomes the default when no cloud credential is configured, so a
  fresh install indexes without any setup.

  Measured on this repository with `bench/run.mjs` (25 labelled queries):
  recall@10 stays at 100% and MRR moves from 0.518 (Mistral `codestral-embed`,
  1536 dimensions) to 0.490, while a full rebuild drops from ~2 minutes to
  ~6 seconds. The model is English-only: Spanish queries retrieve noticeably
  worse, and the cloud and Ollama providers remain for that case.

### Changed
- An unknown `provider` falls back by the same rule as the default: the bundled
  local model when there are no credentials, Mistral when there are.

## [0.3.6] - 2026-10-27

### Changed
- **Verified against OpenCode 2.2 and OpenTUI 0.7.** OpenTUI 0.7 moves custom
  renderables onto construction-time hooks and replaces
  `defineNativeIntegration()`; this plugin uses neither, and its only OpenTUI
  surface — the JSX runtime (`jsx`/`jsxs`/`Fragment`) and
  `createTextAttributes` — is unchanged. The virtual module scheme the TUI
  relies on is unchanged in 2.2 as well, so there is no runtime change here:
  the development dependencies move to `@opentui/* 0.7` and the 2.2 SDK so the
  typecheck matches the host, and the optional peer ranges stay at `>=0.5.17`
  because both 0.6 and 0.7 work. Because `@opentui/*` are optional peers rather
  than dependencies, the new install-time requirement — plugins that pin
  OpenTUI 0.6 fail to install — does not apply.

## [0.3.5] - 2026-10-20

### Changed
- **The TUI consumes the host's runtime instead of installing its own.** The
  terminal code imports the host singletons by virtual module id
  (`opentui:runtime-module:…`) and uses no JSX, and `solid-js`, `@opentui/core`
  and `@opentui/solid` are no longer installable dependencies (they remain dev
  dependencies and optional peers). A plugin installed from an npm spec used to
  load its own copies from `node_modules`, and the host never bridged the Solid
  runtime: the settings page and the footer indicator painted once and never
  updated — upstream
  [anomalyco/opencode#33884](https://github.com/anomalyco/opencode/issues/33884).

### Added
- The settings page and the dialog menu show the plugin version, so a report
  about either names the build it came from.

### Fixed
- **Escape from the settings page returns to the session it was opened from**,
  instead of navigating to the home screen and losing the user's place.

### Documentation
- The README's *Requirements* no longer says the plugin installs ~14 MB of
  SolidJS/OpenTUI runtime; it states that the host provides those modules and
  the TUI consumes them by virtual module id.
- `THIRD_PARTY_NOTICES.md` moves `solid-js`, `@opentui/core` and
  `@opentui/solid` out of the distributed runtime dependencies: installing the
  package no longer brings copies of them.

## [0.3.4] - 2026-10-19

### Changed
- `@opentui/core` and `@opentui/solid` move to 0.6.6, and `@opencode/plugin`
  to 2.0.31 alongside them. That bump had been stuck: 0.6 was uninstallable
  on Node 22 while the JSX runtime was optional, because npm skips an
  optional dependency whose engine does not match. Declaring it as a real
  dependency is what let the install through, and the group now passes on
  all three platforms.

## [0.3.3] - 2026-10-19

### Changed
- `@opentui/core`, `@opentui/solid` and `solid-js` move from
  `optionalDependencies` to `dependencies`. They declare
  `engines.node >= 26.4.0`, and npm **skips** an optional dependency whose engine
  does not match the running Node instead of warning about it. On Node 22 — which
  this package supports — that meant an install from the registry came out
  without the three of them, no error, and a TUI that rendered nothing:
  verified by installing the published 0.3.2 under the CI's exact Node
  (v22.23.3), which produced 115 packages and none of the three. As regular
  dependencies they warn about the engine and install anyway — 477 packages,
  all three present — so the failure is loud instead of invisible. A platform
  where they genuinely cannot install now fails the install rather than shipping
  a TUI that renders nothing.

## [0.3.2] - 2026-10-19

### Fixed
- **A Kilo index written before `fileHash` existed could not be read at all.** The
  LanceDB read asked for a fixed column list, and LanceDB fails the whole query
  when one of those columns is missing — so a single absent field made an entire
  database unreadable, even though every chunk in it was still usable. Discovery
  reported the index and the import died on the first page. Reads now select the
  intersection with the table's real schema, and a chunk without a hash imports
  like any other; it only costs the manifest seed, which falls back to re-reading
  the file on the next refresh.
- The bug surfaced while checking that the `@lancedb/lancedb` 0.26.2 → 0.40.0
  bump was safe for the Kilo compatibility the old pin existed for. It is: 26
  real Kilo databases and a store written by the previous version all read
  unchanged, vectors included. The same read fails identically on 0.26.2, so this
  was never a version problem.

### Changed
- `@lancedb/lancedb` 0.26.2 → 0.40.0. The old pin existed to match the copy
  Kilo Code uses, so it was checked against real data before moving: 26 Kilo
  databases on a working machine and a store written by the previous version
  all read unchanged, vectors included. The pin is no longer load-bearing.
- `@types/node` follows the oldest supported runtime (`^22`) instead of
  running ahead of it. Types newer than `engines.node` let an API that does
  not exist in Node 22 typecheck cleanly, which is a trap rather than a
  feature. TypeScript moves to 7 alongside it.

### CI
- Dependabot no longer proposes the `@opentui` major: 0.6 declares
  `engines.node >= 26.4.0`, npm marks it optional in the lock, and an
  optional dependency whose engine does not match is skipped rather than
  warned about — on the Node 22 the CI runs, the TUI deps vanish and the
  typecheck fails on missing modules. Verified with the CI's exact Node.

## [0.3.1] - 2026-10-16

### Documentation
- The README's code-graph section is no longer a roadmap. It said the plugin
  "deliberately stays on the semantic side" and offered `indexing_graph_*` tools
  as a future major version — both untrue once codegraph became a companion.
  Rewritten around the two indexes: what each costs to keep fresh, what the
  benchmark does and does not measure, how to move from one to the other, and an
  explicit note that the graph tools are withdrawn rather than pending. The
  install-time detail moved to *Install*, where `--with-codegraph` already
  lives, instead of being restated here.

### Fixed
- **The installer named the wrong package.** `install.mjs` and the skip message
  in `src/codegraph.ts` both said `codegraph`, which on npm is an unrelated 2024
  library by a different author with no binary at all. `npm install -g codegraph`
  exits 0, puts nothing on `PATH`, and the step then reports success — the worst
  shape of failure for an installer. The real package is
  `@colbymchenry/codegraph`, which is what the CLI already on this machine came
  from. Both call sites now use the scoped name, and a test reads `install.mjs`
  and asserts the unscoped install never appears.
- **The PowerShell wrapper could not pass `--with-codegraph`.** `install.mjs`
  implemented the flag and `install.sh` forwards every argument, but
  `install.ps1` declared only five switches, so on Windows the recommended
  install was impossible through the wrapper. The switch exists now, and both
  wrappers record the preferred `npx` form.
- The prompt-footer skill now tells the model that codegraph exists. It listed
  `Grep` as the answer for exact symbols and never mentioned the graph tools at
  all, so an assistant had no way to know the structural half was available —
  the same class of problem as an indicator that renders nothing: the capability
  was there and invisible. The guidance is conditional on the MCP server being
  present, because it is optional.
- `THIRD_PARTY_NOTICES.md` was missing four packages it distributes:
  `solid-js`, `@opentui/core`, `@opentui/solid` (shipped since 0.2.4) and
  `apache-arrow`, which had never been listed. Licenses read from the installed
  manifests, not from memory. CodeGraph gets its own section: not bundled, MIT
  per its manifest, and the license text is linked rather than reproduced
  because the package ships no `LICENSE` file and declares no author, so there
  is no copyright line this project can verify.
- *How it works* and *Where each index lives* now show codegraph. The diagram
  had one index and the table had two; there are three.
- `indexing_search` and `indexing_status` descriptions mention the companion.

### CI
- The release workflow now creates the GitHub Release itself, attaching the
  tarball that was actually published and taking its notes from this file. It
  also stopped hiding its own failures: the download ran under `--silent`
  inside a `pipefail` pipeline, so a registry hiccup failed the step with no
  output at all to explain it — which is how three versions shipped without a
  release page.
- Dependabot groups only what can move together. The old type-based groups
  paired dependencies that contradict each other (`apache-arrow` against
  `@lancedb/lancedb`'s peer ceiling, `@opencode/plugin` against the pinned
  `@opentui` packages), and `npm ci` failed with ERESOLVE before any test ran.

## [0.3.0] - 2026-10-16

### Added
- **`indexing_build` and `indexing_import` now also start codegraph** for the
  workspace, so the semantic index and the code graph are built by the same
  action instead of one silently going stale. `init` the first time a folder is
  seen, `sync` afterwards — the second is what covers the case where codegraph's
  daemon has already shut down, which it does after five minutes without
  clients.

  **codegraph is a companion, not a dependency.** Nothing about this plugin
  requires it: with the CLI absent, `available()` returns false, nothing is
  spawned, no build fails, and no line is added to the output. That path is
  covered by a test that hides codegraph from `PATH` and runs the real spawner,
  not a fake — an injected runner would have proved the logic while leaving the
  wiring unchecked.

- `codegraph` setting, on by default (`/indexing-config set codegraph=false` to
  turn it off). Read as `!== false`, because the key is in no config file anyone
  has and a default that required it to be present would never apply.

- One line in `indexing_status` saying whether codegraph is indexed for the
  folder. Read from the filesystem, so it costs no process — status runs on
  every search through the footer.

### Changed
- The build summary reports the codegraph command it started, and always in the
  past tense of a *launch*, never of a success: the process is detached, so at
  the moment the tool answers, codegraph has only begun. Anything that goes
  wrong afterwards lands in `.codegraph/daemon.log`, which is where the message
  points.

### Notes for review
- A dangerous workspace root — the home directory or a drive root — is refused
  rather than indexed. codegraph has `-f` for exactly that case, and passing it
  because a tool call said so would index the whole machine.
- Launches are rate-limited per workspace to one per 15 seconds, because
  codegraph runs its own daemon with a file watcher and two `sync` invocations
  seconds apart contend for the same SQLite database.
- `.codegraph/` was already excluded from the scanner (every dot-directory that
  is not explicitly allowed is skipped), and there is now a test pinning it:
  codegraph writes a multi-megabyte SQLite database plus a WAL there, and
  letting the scanner walk it would embed another indexer's storage into this
  one, for money, forever.

## [0.2.4] - 2026-10-16

### Fixed
- **The prompt-footer indicator stopped rendering after OpenCode 2.0.30.** The
  footer view imports `createSignal` from `solid-js` as a value, and `solid-js`,
  `@opentui/core` and `@opentui/solid` were declared as *optional
  peerDependencies* — which means npm never installs them, on the assumption that
  the host already provides them. 2.0.30 stopped providing them, the plugin's own
  `import()` of the footer view failed, the `catch` swallowed it, and the slot
  rendered nothing. Everything else kept working, because nothing else needs
  JSX: the command palette comes from `tui.ts` itself, which is what made it look
  like a cosmetic regression rather than a missing dependency.

  The three packages are now `optionalDependencies`. That still tolerates a
  failed install, but unlike an optional peer it actually puts them on disk, so
  the indicator no longer depends on what the host happens to supply.

- **A package listed in both `optionalDependencies` and `devDependencies` is not
  installed at all.** npm 12 lets the dev list win, so `--omit=dev` skips the
  package and the optionalDependency never reaches disk — and `package.json`
  still reads as though it is declared. This is why moving the three packages
  was not by itself enough; they had to leave `devDependencies` as well.

- `tsconfig.json` is published. `jsx: react-jsx` with
  `jsxImportSource: "@opentui/solid"` is what makes a `.tsx` file load at all, and
  it was not in `files`.

### Added
- `test/package-deps.test.ts` guards the manifest against all three of the
  above, and asserts that every value import in the published sources resolves
  to something the manifest installs — so the next third-party import fails a
  test instead of becoming another silent missing module at load time.

## [0.2.3] - 2026-10-16

### Added
- `install.mjs` accepts `--with-codegraph`. It is **off by default** and only
  has effect in `--package` mode, as consent comes from passing the flag. When
  active it detects an existing `codegraph` CLI, installs it globally (`npm install
  -g codegraph`) if it is missing, and registers its MCP with OpenCode via
  `codegraph install --target opencode`. A failure in either step is reported and
  does not cancel this plugin's own install.
- The README now names `npx` (not `opencode plugin add`) as the recommended
  install method, and shows the companion install in the recommended command:
  `npx @javierkaiser/opencode-indexing --with-codegraph`.

## [0.2.1] - 2026-10-15

### Added

- **`opencode plugin add @javierkaiser/opencode-indexing` is now the documented
  install.** It was already possible — the package was published and exported
  `./tui` — but the README told people to run `npm install` and edit
  `opencode.json` by hand, which puts the package in whatever directory they were
  standing in and never tells OpenCode about it. The CLI command installs into
  OpenCode's own cache, records the entry, and brings the update and removal path
  (`plugin check`, `plugin update`, `plugin remove`) with it.
- **The installer has a package mode**, and picks between the two from where it
  runs: a checkout installs the working tree, an installed copy installs the
  published package. `npx @javierkaiser/opencode-indexing` therefore does the
  right thing with no flags, including the permission rules and the restart that
  `plugin add` alone does not do.
- `bin` in `package.json`, so `npx` has something to run.
- The plugin options and `ignoreKiloConfig` are documented in the README. The
  option existed in the code and had tests, but appeared in no documentation.

### Fixed

- **"No Kilo index found" for a workspace that has one.** The server plugin is
  instantiated for the directory the service runs in, so every RPC that omitted a
  `directory` described *that* project. `kilo.discover` took no directory at all,
  which is why opening the palette in one project and importing reported nothing
  while the footer, using the same client and passing the directory, looked
  correct. `kilo.discover` and `settings.test` now accept a directory, and the
  palette, the settings page and the index actions all send the caller's. The
  directory is injected once by `bindWorkspace` rather than passed at each call
  site, so a new workspace-scoped RPC is correct by default instead of correct by
  remembering.
- **The tools read and indexed the service's directory.** All seven were pinned to
  the plugin instance's root, so `indexing_search` in a session answered from
  another codebase — results from the wrong project read as plausible — and
  `indexing_import` refused an index that was sitting right there. They now use
  `context.directory`, with the instance root as the fallback for hosts that do
  not report one.
- **`@lancedb/lancedb` could never load, so no Kilo index was ever importable
  from LanceDB.** `apache-arrow` is that package's *peerDependency*, and the
  installer runs `npm install --omit=peer`, which drops peers from the tree: the
  native binary loaded and then threw `Cannot find module 'apache-arrow'` on first
  use. It is now declared explicitly. This also broke `vectorStore: lancedb`
  outright.
- **An unreadable index was reported as a missing one.** Discovery swallowed
  backend failures, so "Kilo is not running here" and "Kilo is not installed here"
  both surfaced as *No Kilo index found*. It now names the path it found and the
  reason it could not be read, in `indexing_status`, `indexing_build`,
  `indexing_config`, `settings test kilo`, the import tool and the empty-state
  toast. `indexing_build` is the one that matters most: with nothing reported, a
  build in a workspace whose Kilo index could not be read re-embedded everything
  without saying why.
- **`apache-arrow` is declared in `package.json`, not only in the installer.**
  It is a *peer* of `@lancedb/lancedb`, and the two install paths disagreed about
  peers: `install.mjs` runs `npm install --omit=peer`, which drops them, while
  the npm-based install OpenCode performs keeps them. Declaring it makes the
  dependency true for both instead of true for whichever path happened to be
  tested.
- The installer no longer keeps its own copy of the dependency list; it derives
  the installed `package.json` from the published one. That duplication is how
  `apache-arrow` came to be declared for one install path and missing from the
  other.
- `--package` deletes a previously copied plugin. Both sources define
  `id: "opencode.indexing"` and the config directory is scanned automatically, so
  leaving both would load the plugin twice.

## [0.2.0] - 2026-10-14

### Added

- **`gemini`, `voyage` and `openrouter` are implemented.** They were selectable in
  the provider list, passed every validation gate, and then threw
  `Unsupported embedder provider` once indexing had already started and been billed
  for a probe. A test asserted that they were unimplemented, which pinned the gap in
  place.
- **The model catalog is visible.** The TUI model field is now a chooser built from
  the catalog, with a *Custom* entry for anything not listed and for providers with
  no catalog at all. `indexing_config` lists every model with its dimension and
  whether Kilo also knows it — which is the whole answer to whether a free import
  will work.
- **Per-model input ceilings and per-provider batch limits.** The ceilings differ by
  more than an order of magnitude (`mxbai-embed-large` takes 512 tokens,
  `voyage-code-4` takes 32,000), and one global constant truncated every chunk past
  the smallest model's limit. Batch limits are now per provider: OpenAI caps a
  request at 300,000 tokens whatever the item count, Gemini accepts a fixed number of
  items, Voyage has both.
- `voyage-code-4`, `voyage-4`, `voyage-4-large`, `voyage-4-lite`,
  `gemini-embedding-2` and Ollama's `bge-m3` in the catalog, each marked as not
  present in Kilo's registry so it is clear they cannot be imported.
- `indexing_status` warns before a model change re-embeds the workspace, with the
  point count, rather than after the embeddings have been paid for.

### Changed

- **A search that cannot read part of the corpus now fails instead of shrinking.**
  An embedding failure per profile was pushed onto a list rendered as "Warnings", and
  the results that came back looked exactly like a complete set whose missing half
  ranked lower. An index holding points whose profile cannot be embedded is now an
  error naming the profile. An index with no points is not an error, so the common
  case is unaffected.
- Changing provider clears the model, because model ids are namespaced per provider.
  The previous code claimed to do this and did not, so switching to Voyage produced
  `voyage` + `codestral-embed-2505`, which outranks the provider default.
- The stored dimension of a previous index is no longer inherited across a provider
  change. A 1536-wide Mistral index made any new model look 1536-dimensional, and the
  inherited number was then persisted as though it had been measured, making the
  mismatch self-consistent and invisible on every later run.
- The `apiKeys` merge is derived from the incoming keys instead of a hand-written list
  of provider names, which silently dropped any credential added to the shape but not
  to the list.
- The settings page reports which providers have credentials instead of deriving it
  from two booleans, which reported "none configured" for a Gemini, Voyage,
  OpenRouter, Ollama or OpenAI-compatible setup.
- `indexing_config` and `settings test kilo` pass a target profile to the Kilo source
  scan. Without it every source was reported as compatible, including ones that would
  be refused a moment later.
- Ollama and Voyage are sent `truncate` / `truncation: false`, so an over-long chunk
  fails instead of being silently shortened into a valid-looking wrong vector.
- Embedding results are placed by `data[].index` where the provider supplies it.
  OpenAI documents the field rather than promising response order, and its own samples
  fetch by it; a repeated or out-of-range index is now an error.
- The catalog's `openrouter` Gemini entry names `google/gemini-embedding-2-preview`,
  which is what Kilo writes. It said `google/gemini-embedding-001`, and since the
  profile comparison is exact string equality the drift was invisible and made every
  such index un-importable.

### Fixed

- The model field is cleared on a provider change in the TUI as well as the chat
  command; both paths had the same stale-model bug.
- `searchCode` and `getStatus` had no unit tests — only the e2e and cli scripts
  exercised them, and those assert nothing. Both have tests now.

### Documentation

- The README states how far each provider has actually been tested. `mistral` has
  touched its real API; `openrouter` reached the API and authenticated but was
  refused by the key's own spend limit; `openai`, `gemini`, `voyage`,
  `openai-compatible` and `ollama` have never contacted a real endpoint and are
  covered only by fixtures written alongside their adapters. The same fact is
  surfaced in the model chooser and in `indexing_config`, and a test pins the list so
  the claim cannot quietly widen.

## [0.1.1] - 2026-10-14

### Added

- `src/lancedb-support.ts` reports up front that LanceDB ships one native binary per
  platform and that there is no `lancedb-darwin-x64` build (there is no WASM
  fallback), so the embedded store is unavailable on macOS on Intel — instead of
  failing later with a module-not-found error.

### Changed

- **The own index now defaults to embedded LanceDB** instead of inheriting Kilo's
  `vectorStore`. Kilo's setting is read as `kiloVectorStore`: it still decides where
  an *import* reads from, and it is still reported, but it no longer decides where
  the own index writes to. Dropping that inheritance is reported as a warning rather
  than applied silently, so an existing Qdrant own index is not discovered to be
  empty.
- npm releases are now automated: pushing a `v*` tag triggers a GitHub Actions
  workflow that publishes through npm trusted publishing (OIDC), with no
  long-lived token.

## [0.1.0] - 2026-10-09

First public release.

### Added

- `indexing_search`, `indexing_status`, `indexing_refresh`, `indexing_build` and
  `indexing_import` tools.
- Read-only reuse of Kilo Code indexes (Qdrant `ws-*` collections and Kilo's
  local LanceDB database).
- Import of Kilo vectors and chunks at zero embedding cost, with an incremental
  delta after the import.
- Own index (Qdrant `oc-*` collections or embedded LanceDB) with a
  manifest-based incremental indexer keyed on per-file SHA-256.
- Results from Kilo and the own index merged, with fresher own hits winning on
  overlap and ghost hits filtered out.
- `/indexing-config` server command (works in terminal, Desktop and web) and the
  `/indexing` terminal settings page.
- Prompt-footer index status indicator.
- Cross-platform installer (`install.mjs`, plus `install.sh` / `install.ps1`
  wrappers).

[Unreleased]: https://github.com/Javierkaiser/opencode-indexing/compare/v0.15.2...HEAD
[0.15.2]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.15.2
[0.15.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.15.1
[0.15.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.15.0
[0.14.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.14.0
[0.13.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.13.0
[0.12.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.12.0
[0.11.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.11.0
[0.10.3]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.10.3
[0.10.2]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.10.2
[0.10.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.10.1
[0.10.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.10.0
[0.9.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.9.0
[0.8.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.8.0
[0.7.3]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.7.3
[0.7.2]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.7.2
[0.7.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.7.1
[0.7.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.7.0
[0.6.3]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.6.3
[0.6.2]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.6.2
[0.6.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.6.1
[0.6.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.6.0
[0.5.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.5.0
[0.4.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.4.0
[0.3.6]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.6
[0.3.5]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.5
[0.3.4]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.4
[0.3.3]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.3
[0.3.2]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.2
[0.3.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.1
[0.3.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.3.0
[0.2.4]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.2.4
[0.2.3]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.2.3
[0.2.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.2.1
[0.2.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.2.0
[0.1.1]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.1.1
[0.1.0]: https://github.com/Javierkaiser/opencode-indexing/releases/tag/v0.1.0
