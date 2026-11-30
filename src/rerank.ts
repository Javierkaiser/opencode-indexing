/**
 * Lexical reranking for the semantic search results.
 *
 * Pure vector similarity is good at meaning and bad at identifiers. Queries like
 * "parseUnifiedDiff" or "where is the invoice endpoint" often contain a literal
 * token that a small embedding model does not preserve. This module adds a
 * bounded term-overlap signal over the candidates the vector search already
 * returned; it never widens the corpus, so recall still comes from the index.
 */

export interface RerankTarget {
  filePath: string
  codeChunk: string
  /** Vector score from the store, 0..1 cosine similarity. */
  vectorScore: number
}

export interface RerankResult {
  score: number
  vectorScore: number
  lexicalScore: number
  matchedTerms: string[]
}

/**
 * How far a full lexical match moves a hit toward 1.
 *
 * This is a bounded boost, not a weighted average: a hit with no usable terms
 * keeps its vector score exactly, and a hit that matches every term can lift a
 * strong vector hit over a slightly higher but semantically generic one.
 */
const LEXICAL_BOOST = 0.75

const STOPWORDS = new Set([
  // English
  "the", "a", "an", "of", "to", "and", "or", "for", "in", "on", "with", "how", "where", "what",
  "which", "is", "are", "do", "does", "we", "it", "that", "this", "from", "into", "used", "use",
  "when", "by", "be", "before", "them", "they", "their", "its", "can", "could", "should", "would",
  "find", "show", "give", "need", "want", "code", "file", "files", "function", "class",
  // Spanish
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "en", "con", "para", "por",
  "que", "qué", "donde", "dónde", "como", "cómo", "cuando", "cuándo", "cual", "cuál", "se", "su", "sus", "es", "son", "esta", "está", "este", "estos",
  "buscar", "busca", "mostrar", "muestra", "dame", "quiero", "necesito", "codigo", "archivo",
])

/** Lowercase code-ish terms, splitting camelCase, snake_case, kebab-case and dots. */
export function queryTerms(query: string): string[] {
  const splitCase = query
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
  const words = splitCase.match(/[\p{L}\p{N}]+/gu) ?? []
  const terms: string[] = []
  const seen = new Set<string>()
  for (const word of words) {
    const term = word.trim()
    if (term.length < 2 || STOPWORDS.has(term) || seen.has(term)) continue
    seen.add(term)
    terms.push(term)
    if (terms.length >= 16) break
  }
  return terms
}

function occurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    count++
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

function saturation(count: number): number {
  return count > 0 ? Math.log1p(count) / Math.log1p(20) : 0
}

/** A 0..1 lexical score for a candidate, plus the terms it matched. */
export function lexicalScore(
  query: string,
  target: Pick<RerankTarget, "filePath" | "codeChunk">,
): { score: number; matchedTerms: string[] } {
  const terms = queryTerms(query)
  if (terms.length === 0) return { score: 0, matchedTerms: [] }

  const path = target.filePath.toLowerCase()
  const chunk = target.codeChunk.toLowerCase()
  const matched: string[] = []
  let pathHits = 0
  let chunkHits = 0
  for (const term of terms) {
    const inPath = occurrences(path, term)
    const inChunk = occurrences(chunk, term)
    if (inPath === 0 && inChunk === 0) continue
    matched.push(term)
    if (inPath > 0) pathHits += 1 + Math.min(inPath - 1, 3) * 0.25
    if (inChunk > 0) chunkHits += saturation(inChunk)
  }

  if (matched.length === 0) return { score: 0, matchedTerms: [] }

  const coverage = matched.length / terms.length
  const pathSignal = pathHits > 0 ? Math.min(1, pathHits / Math.max(1, terms.length * 0.75)) : 0
  const chunkSignal = chunkHits > 0 ? Math.min(1, chunkHits / Math.max(1, terms.length * 0.75)) : 0
  const score = Math.min(1, 0.5 * coverage + 0.3 * pathSignal + 0.2 * chunkSignal)
  return { score, matchedTerms: matched }
}

/**
 * Combine the vector score with lexical overlap. A query with no usable terms
 * keeps the vector order exactly; otherwise the lexical signal is bounded so a
 * single coincidental token cannot bury a semantically better hit.
 */
export function rerankScore(query: string, target: RerankTarget): RerankResult {
  const lexical = lexicalScore(query, target)
  if (lexical.score === 0) {
    return { score: target.vectorScore, vectorScore: target.vectorScore, lexicalScore: 0, matchedTerms: [] }
  }
  const score = Math.max(
    0,
    Math.min(1, target.vectorScore * (1 - LEXICAL_BOOST * lexical.score) + LEXICAL_BOOST * lexical.score),
  )
  return {
    score,
    vectorScore: target.vectorScore,
    lexicalScore: lexical.score,
    matchedTerms: lexical.matchedTerms,
  }
}
