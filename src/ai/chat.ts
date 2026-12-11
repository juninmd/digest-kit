import type { ChatFn, ChatUsage, Config } from "../types.ts";
import { createLiteLLM } from "./litellm.ts";

export interface CreateChatOptions {
  /** Recebe os tokens de cada chamada que o provider informar. */
  onUsage?: (usage: ChatUsage) => void;
}

/**
 * Chat do agente a partir do `Config`: só monta o `createLiteLLM` com as
 * variáveis AI_* (ou OLLAMA_* para rodar local). Quem não usa o agente pode
 * chamar `createLiteLLM` direto, sem o `Config` inteiro.
 */
export function createChat(config: Config, { onUsage }: CreateChatOptions = {}): ChatFn {
  const client = (baseUrl: string, apiKey: string, model: string, local: boolean) =>
    createLiteLLM(
      {
        baseUrl,
        apiKey,
        model,
        fallbackModels: config.aiFallbackModels ?? [],
        temperature: config.aiTemperature,
        maxTokens: config.aiMaxTokens,
        // O Ollama local não precisa (e versões antigas recusam campos desconhecidos).
        reasoningEffort: local ? "" : (config.aiReasoningEffort ?? ""),
        timeoutMs: config.aiTimeoutMs ?? 300_000,
        provider: config.aiProvider,
        onUsage,
      },
      {},
    );

  return async (system, user) => {
    switch (config.aiProvider) {
      case "litellm":
      case "compatible": {
        if (!config.aiBaseUrl) throw new Error(`AI_BASE_URL é obrigatório com AI_PROVIDER=${config.aiProvider}`);
        if (!config.aiModel) throw new Error(`AI_MODEL é obrigatório com AI_PROVIDER=${config.aiProvider}`);
        return client(config.aiBaseUrl, config.aiKey, config.aiModel, false).chat(system, user);
      }
      case "ollama":
        return client(config.ollamaBaseUrl, "ollama", config.ollamaModel, true).chat(system, user);
      default:
        // Provedores diretos (openai, anthropic, google) saíram: tudo passa pelo LiteLLM.
        // Antes um nome digitado errado caía em silêncio no Ollama local.
        throw new Error(
          `AI_PROVIDER desconhecido: "${config.aiProvider}" (use litellm, ou ollama para rodar local)`,
        );
    }
  };
}
