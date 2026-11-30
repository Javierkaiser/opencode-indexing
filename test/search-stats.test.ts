import * as assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  formatSearchStats,
  readSearchStats,
  recordSearch,
  summarizeSearchStats,
} from "../src/search-stats.ts"
import type { KVStore } from "../src/types.ts"

function memoryKv(initial: Record<string, unknown> = {}): KVStore {
  const data = new Map(Object.entries(initial))
  return {
    async get(key: string) {
      return data.get(key)
    },
    async set(key: string, value: unknown) {
      data.set(key, value)
    },
    async remove(key: string) {
      data.delete(key)
    },
  } as unknown as KVStore
}

describe("search stats", () => {
  test("counts calls, zero results, errors and stale searches", async () => {
    const kv = memoryKv()
    const root = "D:/Projects/stats"
    await recordSearch(kv, root, { durationMs: 100, results: 2 })
    await recordSearch(kv, root, { durationMs: 50, results: 0 })
    await recordSearch(kv, root, { durationMs: 20, results: 0, error: true })
    await recordSearch(kv, root, { durationMs: 30, results: 1, stale: true })

    const stats = await readSearchStats(kv, root)
    assert.equal(stats.calls, 4)
    assert.equal(stats.zeroResults, 1, "the error is not also a zero-result search")
    assert.equal(stats.errors, 1)
    assert.equal(stats.stale, 1)
    assert.deepEqual(stats.durations, [100, 50, 30], "the errored call has no latency sample")
  })

  test("workspaces have independent counters", async () => {
    const kv = memoryKv()
    await recordSearch(kv, "D:/a", { durationMs: 10, results: 1 })
    assert.equal((await readSearchStats(kv, "D:/b")).calls, 0)
  })

  test("summarizes percentiles and averages over successful calls", async () => {
    const kv = memoryKv()
    for (const durationMs of [10, 20, 30, 40]) await recordSearch(kv, "D:/p", { durationMs, results: 1 })
    const summary = summarizeSearchStats(await readSearchStats(kv, "D:/p"))
    assert.equal(summary.calls, 4)
    assert.equal(summary.averageMs, 25)
    assert.equal(summary.p50Ms, 20)
    assert.equal(summary.p95Ms, 40)
  })

  test("a malformed record reads as empty instead of throwing", async () => {
    const kv = memoryKv()
    const stats = await readSearchStats(kv, "D:/bad")
    assert.equal(stats.calls, 0)
    assert.match(formatSearchStats("D:/bad", stats), /No semantic searches/)
  })

  test("the formatted report names the counters and says queries are not stored", async () => {
    const kv = memoryKv()
    await recordSearch(kv, "D:/report", { durationMs: 12, results: 3 })
    const text = formatSearchStats("D:/report", await readSearchStats(kv, "D:/report"))
    assert.match(text, /Calls: 1/)
    assert.match(text, /p50 12 ms/)
    assert.match(text, /queries and code are not stored/)
  })
})
