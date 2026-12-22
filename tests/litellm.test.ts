import { describe, expect, test } from "bun:test";
import { createLiteLLM } from "../src/ai/litellm.ts";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** fetch injetado: nada de rede, e cada chamada fica registrada. */
function fakeFetch(reply: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const call = {
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    };
    calls.push(call);
    return reply(call);
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const ok = (content: string, usage?: object) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], ...(usage ? { usage } : {}) }));

describe("createLiteLLM", () => {
  test("só baseUrl e model: manda teto de tokens e reasoning_effort low", async () => {
    const { calls, fetch } = fakeFetch(() => ok("  oi  "));
    const llm = createLiteLLM({ baseUrl: "http://litellm:4000/", apiKey: "k", model: "cloud/auto", fetch }, {});
    expect(await llm.chat("sys", "user")).toBe("oi");
    expect(calls[0]?.url).toBe("http://litellm:4000/chat/completions");
    expect(calls[0]?.headers.authorization).toBe("Bearer k");
    expect(calls[0]?.body).toEqual({
      model: "cloud/auto",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "user" },
      ],
      max_tokens: 2048,
      reasoning_effort: "low",
    });
  });

  test("lê AI_BASE_URL, AI_API_KEY, AI_MODEL e AI_FALLBACK_MODELS do ambiente", async () => {
    const { calls, fetch } = fakeFetch((c) => (c.body.model === "a" ? new Response("x", { status: 500 }) : ok("b")));
    const llm = createLiteLLM(
      { fetch },
      { AI_BASE_URL: "http://l/v1", AI_API_KEY: "env-key", AI_MODEL: "a", AI_FALLBACK_MODELS: "b, c" },
    );
    expect(await llm.chat("s", "u")).toBe("b");
    expect(calls.map((c) => c.body.model)).toEqual(["a", "b"]);
    expect(calls[0]?.url).toBe("http://l/v1/chat/completions");
    expect(calls[0]?.headers.authorization).toBe("Bearer env-key");
  });

  test("opções por chamada sobrepõem as do cliente", async () => {
    const { calls, fetch } = fakeFetch(() => ok("x"));
    const llm = createLiteLLM({ baseUrl: "http://l", model: "m", maxTokens: 900, fetch }, {});
    await llm.chat("s", "u", { maxTokens: 600, temperature: 0.2, reasoningEffort: "", model: "forte" });
    expect(calls[0]?.body.max_tokens).toBe(600);
    expect(calls[0]?.body.temperature).toBe(0.2);
    expect(calls[0]?.body.model).toBe("forte");
    expect("reasoning_effort" in (calls[0]?.body ?? {})).toBe(false);
  });

  test("json(): pede json_object e devolve o objeto mesmo com texto em volta", async () => {
    const { calls, fetch } = fakeFetch(() => ok('Claro! ```json\n{"nota": 7}\n```'));
    const llm = createLiteLLM({ baseUrl: "http://l", model: "m", fetch }, {});
    expect(await llm.json<{ nota: number }>("s", "u")).toEqual({ nota: 7 });
    expect(calls[0]?.body.response_format).toEqual({ type: "json_object" });
  });

  test("json(): resposta sem objeto vira null", async () => {
    const { fetch } = fakeFetch(() => ok("não sei"));
    expect(await createLiteLLM({ baseUrl: "http://l", model: "m", fetch }, {}).json("s", "u")).toBeNull();
  });

  test("todos vazios devolvem string vazia; uso de tokens é informado", async () => {
    const usage: unknown[] = [];
    const { fetch } = fakeFetch(() => ok("", { prompt_tokens: 5, completion_tokens: 0 }));
    const llm = createLiteLLM({ baseUrl: "http://l", model: "m", fetch, onUsage: (u) => usage.push(u) }, {});
    expect(await llm.chat("s", "u")).toBe("");
    expect(usage).toEqual([{ provider: "litellm", model: "m", inputTokens: 5, outputTokens: 0 }]);
  });

  test("erro sai com status e sem a chave", async () => {
    const { fetch } = fakeFetch(() => new Response('{"error":"bad key sk-abcdefghijkl"}', { status: 401 }));
    const llm = createLiteLLM({ baseUrl: "http://l", model: "m", apiKey: "sk-abcdefghijkl", fetch }, {});
    const error = await llm.chat("s", "u").catch((e) => e);
    expect(String(error)).toContain("AI 401");
    expect(String(error)).not.toContain("abcdefghijkl");
  });

  test("sem baseUrl ou model falha na criação, não na primeira chamada", () => {
    expect(() => createLiteLLM({ model: "m" }, {})).toThrow("baseUrl");
    expect(() => createLiteLLM({ baseUrl: "http://l" }, {})).toThrow("model");
  });
});

test("raciocínio em <think> não chega ao leitor", async () => {
  const { fetch } = fakeFetch(() => ok("<think>\nvou resumir\n</think>\n\nResumo"));
  expect(await createLiteLLM({ baseUrl: "http://l", model: "m", fetch }, {}).chat("s", "u")).toBe("Resumo");
});
