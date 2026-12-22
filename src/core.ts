// Runtime-agnostic entry: no bun:* imports, safe to load from Node.
// tests/architecture.test.ts walks this import graph and fails on any bun:* or storage/ import.
export { ModelChainError, type ModelChainOptions, runModelChain } from "./ai/chain.ts";
export { createChat } from "./ai/chat.ts";
export {
  createLiteLLM,
  type LiteLLM,
  type LiteLLMCallOptions,
  type LiteLLMOptions,
} from "./ai/litellm.ts";
export {
  hasEnglishSentence,
  hasModelArtifacts,
  hasPromptLeak,
  isPollutedProse,
  looksGarbled,
  stripUnknownLinks,
} from "./ai/prose.ts";
export {
  type ExtractArticleOptions,
  type ExtractedArticle,
  extractArticleFromHtml,
} from "./sources/extract.ts";
export type { AiProvider, ChatFn, ChatUsage, Config } from "./types.ts";
export type { CreateChatOptions } from "./ai/chat.ts";
export type { SafeExternalUrlOptions } from "./util/net.ts";
export type { FormatItemsOptions } from "./util/text.ts";
export { mapSettled } from "./util/concurrency.ts";
export { extractJsonObject } from "./util/json.ts";
export { isSafeExternalUrl, isSafeExternalUrlResolved } from "./util/net.ts";
export { redact, safeError } from "./util/redact.ts";
export { backoffDelay, isRateLimitError, type RetryOptions, withRetry } from "./util/retry.ts";
export { clean, formatItems, idFor, linkRefs, normalizeLink, splitMessage, titleKey } from "./util/text.ts";
