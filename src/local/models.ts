/**
 * The models the `local` provider can embed with.
 *
 * Two sources, on purpose:
 *
 *  - `bundled` ships inside a dependency (`mini-semantic-search` packs
 *    potion-base-8M to 128 dimensions at 4 bits, ~2 MB), so the English default
 *    works offline with no download and no setup.
 *  - `weights` downloads a Model2Vec model once from the Hugging Face Hub and
 *    caches it as int8 weights. The multilingual model is 512 MB on the Hub and
 *    128 MB once quantized, which is what makes it usable with no ONNX runtime
 *    and no service - the ONNX path measured ~870 MB of RSS for a 118 MB model.
 *    Blink is the newer generation: `blink-multilingual-64M` is half the size
 *    and stronger on multilingual retrieval than potion-multilingual, while
 *    `blink-code-16M` is a code-specific static model with the same 256d shape.
 *
 * Revisions are pinned to a commit: the download is the model, so a branch
 * moving under us would silently change every vector in the index.
 */
export type LocalModelSource =
  | { kind: "bundled" }
  | {
      kind: "weights"
      repo: string
      revision: string
      /** Tensor inside the safetensors file, `[vocab, dims]`, fp32. */
      weights: string
      tokenizer: string
      tokenizerConfig: string
      config: string
    }

export interface LocalModelSpec {
  dimension: number
  source: LocalModelSource
}

export const LOCAL_MODELS = {
  "potion-base-8M-128d": {
    dimension: 128,
    source: { kind: "bundled" },
  },
  "potion-multilingual-128M": {
    dimension: 256,
    source: {
      kind: "weights",
      repo: "minishlab/potion-multilingual-128M",
      revision: "73908c3438cf03b6a01bcb9611d62b23d0726f08",
      weights: "embeddings",
      tokenizer: "tokenizer.json",
      tokenizerConfig: "tokenizer_config.json",
      config: "config.json",
    },
  },
  // Newer multilingual static model, MIT, 64M parameters, 256d. It beats
  // potion-multilingual on MMTEB retrieval (47.52 vs 41.22) at half the size.
  "blink-multilingual-64M": {
    dimension: 256,
    source: {
      kind: "weights",
      repo: "minishlab/blink-multilingual-64M",
      revision: "be0565fc0d7792f1c12ebcb8f6a3dcf399b95a86",
      weights: "embeddings",
      tokenizer: "tokenizer.json",
      tokenizerConfig: "tokenizer_config.json",
      config: "config.json",
    },
  },
  // Code-specific static model, MIT, 16M parameters, 256d. It was trained on
  // English queries and six languages, but published benchmarks show it
  // generalizes to TypeScript and other unseen languages.
  "blink-code-16M": {
    dimension: 256,
    source: {
      kind: "weights",
      repo: "minishlab/blink-code-16M",
      revision: "7cdb353564dc53be1fb7e039f4bb9ad793cec015",
      weights: "embeddings",
      tokenizer: "tokenizer.json",
      tokenizerConfig: "tokenizer_config.json",
      config: "config.json",
    },
  },
} as const satisfies Record<string, LocalModelSpec>

export type LocalModelId = keyof typeof LOCAL_MODELS

export function localModelSpec(modelId: string): LocalModelSpec | undefined {
  return (LOCAL_MODELS as Record<string, LocalModelSpec>)[modelId]
}
