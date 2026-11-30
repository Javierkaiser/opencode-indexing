import * as assert from "node:assert/strict"
import { describe, test } from "node:test"

import { lexicalScore, queryTerms, rerankScore } from "../src/rerank.ts"

/**
 * Vector search finds meaning; the lexical signal keeps identifiers, file names
 * and error-ish tokens from being buried by a small embedding model.
 */

describe("queryTerms", () => {
  test("splits camelCase, snake_case and kebab-case", () => {
    assert.deepEqual(queryTerms("parseUnifiedDiff"), ["parse", "unified", "diff"])
    assert.deepEqual(queryTerms("parse_unified-diff"), ["parse", "unified", "diff"])
  })

  test("drops stopwords in English and Spanish but keeps code terms", () => {
    assert.deepEqual(queryTerms("where is the invoice generation"), ["invoice", "generation"])
    assert.deepEqual(queryTerms("dónde se genera la factura"), ["genera", "factura"])
  })

  test("deduplicates and caps the term list", () => {
    const terms = queryTerms("retry retry timeout " + Array.from({ length: 30 }, (_, i) => `term${i}`).join(" "))
    assert.equal(new Set(terms).size, terms.length)
    assert.ok(terms.length <= 16)
  })
})

describe("lexicalScore", () => {
  test("matches an identifier and its file path", () => {
    const result = lexicalScore("parseUnifiedDiff", {
      filePath: "src/git/parse-unified-diff.ts",
      codeChunk: "export function parseUnifiedDiff(input: string) { ... }",
    })
    assert.ok(result.score > 0)
    assert.deepEqual(result.matchedTerms, ["parse", "unified", "diff"])
  })

  test("returns zero when nothing overlaps", () => {
    const result = lexicalScore("invoice generation", {
      filePath: "src/auth/login.ts",
      codeChunk: "export function login() { ... }",
    })
    assert.equal(result.score, 0)
  })
})

describe("rerankScore", () => {
  test("promotes a lexically matching hit over a slightly better vector hit", () => {
    const exact = rerankScore("parseUnifiedDiff", {
      filePath: "src/git/diff.ts",
      codeChunk: "export function parseUnifiedDiff() {}",
      vectorScore: 0.7,
    })
    const unrelated = rerankScore("parseUnifiedDiff", {
      filePath: "src/auth/login.ts",
      codeChunk: "export function login() {}",
      vectorScore: 0.8,
    })
    assert.ok(exact.score > unrelated.score)
    assert.ok(exact.lexicalScore > 0)
  })

  test("leaves a query with only stopwords to the vector order", () => {
    const result = rerankScore("where is it", {
      filePath: "src/a.ts",
      codeChunk: "export function a() {}",
      vectorScore: 0.42,
    })
    assert.equal(result.score, 0.42)
    assert.equal(result.lexicalScore, 0)
  })
})
