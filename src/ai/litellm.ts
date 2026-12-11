import type { ChatUsage } from "../types.ts";
import { extractJsonObject } from "../util/json.ts";
import { redact } from "../util/redact.ts";
import { isRateLimitError } from "../util/retry.ts";
import { ModelChainError, runModelChain } from "./chain.ts";

/**
 * Tudo o que um app precisa para falar com o LiteLLM do cluster. Só `baseUrl`
 * e `model` são obrigatórios (vêm de AI_BASE_URL e AI_MODEL quando omitidos).
 */
export interface LiteLLMOptions {
  /** URL do proxy, com ou sem `/v1` (ex.: http://litellm.litellm:4000). Padrão: AI_BASE_URL */
  baseUrl?: string;
  /** Chave virtual do app. Padrão: AI_API_KEY */
  apiKey?: string;
  /** Modelo ou grupo do LiteLLM (ex.: cloud/auto). Padrão: AI_MODEL */
  model?: string;
  /** Tentados em ordem quando o principal falha ou responde vazio. Padrão: AI_FALLBACK_MODELS */
  fallbackModels?: string[];
  /** Teto de saída. Os modelos de raciocínio do pool gastam parte dele antes da resposta. Padrão: 2048 */
  maxTokens?: number;
  /** Padrão: não enviado (o modelo decide) */
  temperature?: number;
  /** "low" segura o raciocínio; "" não envia o campo. Padrão: "low" */
  reasoningEffort?: string;
  /** 0 desliga. Padrão: 300000 (5 min) */
  timeoutMs?: number;
  /** Recebe os tokens de cada chamada que o LiteLLM informar. */
  onUsage?: (usage: ChatUsage) => void;
  /** Nome que vai em `ChatUsage.provider`. Padrão: "litellm" */
  provider?: string;
  /** Para testes. */
  fetch?: typeof fetch;
}

/** Ajustes de uma chamada; sobrepõem os do cliente. */
export interface LiteLLMCallOptions {
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: string;
  timeoutMs?: number;
  /** Tenta este modelo antes do principal. */
  model?: string;
  /** Pede `response_format: json_object` (o LiteLLM descarta onde o modelo não aceita). */
  json?: boolean;
}

export interface LiteLLM {
  /** Texto da resposta, sem espaços nas pontas. "" se todos os modelos responderam vazio. */
  chat(system: string, user: string, options?: LiteLLMCallOptions): Promise<string>;
  /** Pede JSON e devolve o objeto já parseado, ou null se nenhum objeto válido veio. */
  json<T = unknown>(system: string, user: string, options?: Omit<LiteLLMCallOptions, "json">): Promise<T | null>;
}

const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_TOKENS = 2048;
/** 429 é transitório: uma nova tentativa no mesmo modelo antes de passar ao próximo. */
const RATE_LIMIT_RETRY = { attempts: 2, baseMs: 2000, isRetryable: isRateLimitError };

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const tokens = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** `http://x:4000`, `http://x:4000/` e `http://x:4000/v1` viram o mesmo endpoint. */
function completionsUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/chat/completions`;
}

/**
 * Cliente único para o LiteLLM (API OpenAI): timeout, teto de tokens,
 * reasoning_effort, uma nova tentativa em 429, cadeia de modelos e uso de tokens.
 * Sem dependências: roda em Bun e Node >= 20.
 *
 * ```ts
 * const llm = createLiteLLM({ model: "cloud/auto" });
 * const texto = await llm.chat("Você resume notícias.", artigo, { maxTokens: 600 });
 * const dados = await llm.json<{ nota: number }>("Responda em JSON.", pergunta);
 * ```
 */
export function createLiteLLM(
  options: LiteLLMOptions = {},
  env: Record<string, string | undefined> = process.env,
): LiteLLM {
  const baseUrl = options.baseUrl ?? env.AI_BASE_URL ?? "";
  const apiKey = options.apiKey ?? env.AI_API_KEY ?? "";
  const model = options.model ?? env.AI_MODEL ?? "";
  const fallbackModels = options.fallbackModels ?? list(env.AI_FALLBACK_MODELS);
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  if (!baseUrl) throw new Error("createLiteLLM: baseUrl (ou AI_BASE_URL) é obrigatório");
  if (!model) throw new Error("createLiteLLM: model (ou AI_MODEL) é obrigatório");
  const url = completionsUrl(baseUrl);

  async function call(m: string, system: string, user: string, o: LiteLLMCallOptions): Promise<string> {
    const timeoutMs = o.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const temperature = o.temperature ?? options.temperature;
    const effort = o.reasoningEffort ?? options.reasoningEffort ?? "low";
    const res = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: m,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...(temperature !== undefined ? { temperature } : {}),
        // Sem teto, um modelo que se perde em raciocínio ou repetição cobra até o limite do contexto.
        max_tokens: o.maxTokens ?? options.maxTokens ?? DEFAULT_MAX_TOKENS,
        ...(effort ? { reasoning_effort: effort } : {}),
        ...(o.json ? { response_format: { type: "json_object" } } : {}),
      }),
      // Sem teto de espera, um provider que aceita a conexão e nunca responde segura o app.
      ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
    if (!res.ok) {
      const err = new Error(`AI ${res.status}: ${redact(await res.text())}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    const body = (await res.json()) as {
      choices?: { message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    if (body.usage)
      options.onUsage?.({
        provider: options.provider ?? "litellm",
        model: m,
        inputTokens: tokens(body.usage.prompt_tokens),
        outputTokens: tokens(body.usage.completion_tokens),
      });
    return body.choices?.[0]?.message?.content?.trim() ?? "";
  }

  async function chat(system: string, user: string, o: LiteLLMCallOptions = {}): Promise<string> {
    const models = [o.model ?? "", model, ...fallbackModels].filter(Boolean);
    try {
      return await runModelChain(models, (m) => call(m, system, user, o), {
        isEmpty: (text) => !text,
        retry: RATE_LIMIT_RETRY,
      });
    } catch (err) {
      // Todos responderam vazio: devolve "" e o chamador decide o que fazer.
      if (err instanceof ModelChainError && err.failures.every((f) => f.reason === "empty")) return "";
      throw err;
    }
  }

  async function json<T>(system: string, user: string, o: LiteLLMCallOptions = {}): Promise<T | null> {
    const text = await chat(system, user, { ...o, json: true });
    const raw = extractJsonObject(text);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  return { chat, json };
}
