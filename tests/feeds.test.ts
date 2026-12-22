import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/agent/config.ts";
import { createFetchFeed } from "../src/sources/feeds.ts";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
<item><title>Um</title><link>https://a/1</link></item></channel></rss>`;

describe("createFetchFeed", () => {
  test("reenvia ETag/Last-Modified e trata 304 como nada novo", async () => {
    const seen: Record<string, string>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      seen.push(headers);
      if (headers["If-None-Match"] === '"v1"') return new Response(null, { status: 304 });
      return new Response(RSS, { headers: { etag: '"v1"', "last-modified": "Tue, 17 Nov 2026 10:00:00 GMT" } });
    }) as unknown as typeof fetch;
    const fetchFeed = createFetchFeed(loadConfig({}, {}), fetchImpl);
    const feed = { name: "f", url: "https://a/rss" };
    expect((await fetchFeed(feed)).map((i) => i.title)).toEqual(["Um"]);
    expect(await fetchFeed(feed)).toEqual([]);
    expect(seen[1]?.["If-Modified-Since"]).toBe("Tue, 17 Nov 2026 10:00:00 GMT");
  });

  test("status de erro lança para o agente registrar o feed como falho", async () => {
    const fetchImpl = (async () => new Response("x", { status: 503 })) as unknown as typeof fetch;
    await expect(createFetchFeed(loadConfig({}, {}), fetchImpl)({ name: "f", url: "https://a" })).rejects.toThrow("503");
  });
});

describe("createFetchFeed: formatos de feed", () => {
  const read = (body: string | Uint8Array, headers: Record<string, string> = {}) => {
    const fetchImpl = (async () => new Response(body, { headers })) as unknown as typeof fetch;
    return createFetchFeed(loadConfig({}, {}), fetchImpl)({ name: "f", url: "https://a/rss" });
  };
  const latin1 = (encoding: string) =>
    new Uint8Array(
      Buffer.from(
        `<?xml version="1.0"${encoding}?><rss version="2.0"><channel><item><title>Inflação e câmbio</title><link>https://a/1</link></item></channel></rss>`,
        "latin1",
      ),
    );

  test("ISO-8859-1 pela declaração XML ou pelo Content-Type mantém os acentos", async () => {
    expect((await read(latin1(' encoding="ISO-8859-1"')))[0]?.title).toBe("Inflação e câmbio");
    expect((await read(latin1(""), { "content-type": "text/xml; charset=iso-8859-1" }))[0]?.title).toBe("Inflação e câmbio");
  });

  test("charset desconhecido cai para UTF-8", async () => {
    expect((await read(RSS, { "content-type": "text/xml; charset=nao-existe" }))[0]?.title).toBe("Um");
  });

  test("Atom só com <summary> tem resumo", async () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Paper</title><link href="https://a/1"/><summary>Só aqui</summary></entry></feed>`;
    expect((await read(atom))[0]?.contentSnippet).toBe("Só aqui");
  });

  test("RSS só com <content:encoded> tem resumo", async () => {
    const rss = `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>Post</title><link>https://a/1</link><content:encoded><![CDATA[<p>Corpo</p>]]></content:encoded></item></channel></rss>`;
    expect((await read(rss))[0]?.contentSnippet).toBe("Corpo");
  });
});
