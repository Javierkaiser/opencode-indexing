import { workspaceHash } from "./registry.ts"
import type { KVStore } from "./types.ts"

/**
 * Local, privacy-preserving usage counters for the semantic search tool.
 *
 * The point is to answer "is this tool useful here?" without storing queries or
 * code. One record per workspace, written best-effort: stats must never make a
 * search fail.
 */

const KEY_PREFIX = "searchStats/"
const MAX_DURATIONS = 100

export interface SearchStats {
  version: 1
  /** Total search tool invocations, including empty results and errors. */
  calls: number
  zeroResults: number
  errors: number
  /** Searches whose preflight said the index may be stale. */
  stale: number
  /** Sum of successful call durations, for an average. */
  totalMs: number
  /** Recent successful durations, capped at 100. */
  durations: number[]
  lastAt: string | null
}

export interface SearchObservation {
  durationMs: number
  results: number
  error?: boolean
  stale?: boolean
}

function emptyStats(): SearchStats {
  return {
    version: 1,
    calls: 0,
    zeroResults: 0,
    errors: 0,
    stale: 0,
    totalMs: 0,
    durations: [],
    lastAt: null,
  }
}

function statsKey(root: string): string {
  return KEY_PREFIX + workspaceHash(root).slice(0, 16)
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

function parse(raw: unknown): SearchStats {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyStats()
  const value = raw as Record<string, unknown>
  return {
    version: 1,
    calls: finite(value.calls) ?? 0,
    zeroResults: finite(value.zeroResults) ?? 0,
    errors: finite(value.errors) ?? 0,
    stale: finite(value.stale) ?? 0,
    totalMs: finite(value.totalMs) ?? 0,
    durations: Array.isArray(value.durations)
      ? value.durations.map(finite).filter((item): item is number => item !== undefined).slice(-MAX_DURATIONS)
      : [],
    lastAt: typeof value.lastAt === "string" ? value.lastAt : null,
  }
}

/** Best-effort: a KV failure never fails the search that produced the count. */
export async function recordSearch(kv: KVStore, root: string, observation: SearchObservation): Promise<void> {
  try {
    const current = parse(await kv.get(statsKey(root)))
    const duration = finite(observation.durationMs) ?? 0
    const next: SearchStats = {
      ...current,
      calls: current.calls + 1,
      zeroResults: current.zeroResults + (observation.error !== true && observation.results === 0 ? 1 : 0),
      errors: current.errors + (observation.error === true ? 1 : 0),
      stale: current.stale + (observation.stale === true ? 1 : 0),
      totalMs: current.totalMs + (observation.error === true ? 0 : duration),
      durations: observation.error === true ? current.durations : [...current.durations, duration].slice(-MAX_DURATIONS),
      lastAt: new Date().toISOString(),
    }
    await kv.set(statsKey(root), next)
  } catch {
    // Statistics are diagnostic, never part of the search contract.
  }
}

export async function readSearchStats(kv: KVStore, root: string): Promise<SearchStats> {
  try {
    return parse(await kv.get(statsKey(root)))
  } catch {
    return emptyStats()
  }
}

/** Nearest-rank percentile on a sorted copy. Returns 0 for an empty list. */
function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))
  return sorted[index]!
}

export interface SearchStatsSummary {
  calls: number
  zeroResults: number
  errors: number
  stale: number
  averageMs: number
  p50Ms: number
  p95Ms: number
  lastAt: string | null
}

export function summarizeSearchStats(stats: SearchStats): SearchStatsSummary {
  const successful = stats.calls - stats.errors
  return {
    calls: stats.calls,
    zeroResults: stats.zeroResults,
    errors: stats.errors,
    stale: stats.stale,
    averageMs: successful > 0 ? stats.totalMs / successful : 0,
    p50Ms: percentile(stats.durations, 0.5),
    p95Ms: percentile(stats.durations, 0.95),
    lastAt: stats.lastAt,
  }
}

export function formatSearchStats(root: string, stats: SearchStats): string {
  const summary = summarizeSearchStats(stats)
  if (summary.calls === 0) {
    return [
      `No semantic searches recorded for ${root} yet.`,
      "The counters start with the first indexing_search call and live in the plugin's local KV store.",
      "Use indexing_search for a concept you cannot name exactly, then run indexing_stats again.",
    ].join("\n")
  }
  const percent = (value: number): string => `${Math.round((value / summary.calls) * 100)}%`
  return [
    `Semantic search usage for ${root}`,
    `Calls: ${summary.calls} · zero results: ${summary.zeroResults} (${percent(summary.zeroResults)}) · errors: ${summary.errors} (${percent(summary.errors)}) · stale-index calls: ${summary.stale} (${percent(summary.stale)})`,
    `Latency: p50 ${summary.p50Ms.toFixed(0)} ms · p95 ${summary.p95Ms.toFixed(0)} ms · average ${summary.averageMs.toFixed(0)} ms`,
    `Last call: ${summary.lastAt ?? "never"}`,
    "Counters are local to this workspace; queries and code are not stored.",
  ].join("\n")
}
