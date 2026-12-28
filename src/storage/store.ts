import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Item, NewItem, SqliteStore, StoreStats } from "../types.ts";
import { titleKey } from "../util/text.ts";

/**
 * O índice é parcial: só as linhas pendentes entram nele. Itens já enviados
 * nunca mais são consultados por data, então indexá-los só fazia o arquivo
 * crescer e cada `markDigested` mover uma entrada em vez de apagar uma.
 * `idx_items_digested` é o índice cheio das versões até a 0.4.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS items (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    link        TEXT NOT NULL,
    source      TEXT NOT NULL,
    summary     TEXT,
    published   TEXT,
    fetched_at  TEXT NOT NULL,
    digested    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_items_pending ON items(fetched_at) WHERE digested = 0;
  DROP INDEX IF EXISTS idx_items_digested;
  CREATE TABLE IF NOT EXISTS sent_titles (
    title_key TEXT PRIMARY KEY,
    sent_at   TEXT
  );
`;

/**
 * SQLite via bun:sqlite. `:memory:` é aceito (é o que os testes usam).
 * A deduplicação é o PRIMARY KEY: reprocessar o mesmo feed não gera item repetido.
 */
export function createStore(dbPath: string): SqliteStore {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });

  const db = new Database(dbPath, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  // --ingest e --digest em processos separados disputam o mesmo arquivo: espera o lock.
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  // A 0.7 gravava a manchete sem data. Sem ela não há prazo: o que já existe conta como de agora.
  // Transação imediata: --ingest e --digest podem abrir a mesma base antiga ao mesmo tempo.
  db.transaction(() => {
    const titleColumns = db.query<{ name: string }, []>("PRAGMA table_info(sent_titles)").all();
    if (!titleColumns.some((c) => c.name === "sent_at")) db.exec("ALTER TABLE sent_titles ADD COLUMN sent_at TEXT");
    // Fora do `if`: a 0.7 rodando de novo sobre a base já migrada grava linhas sem data.
    db.run("UPDATE sent_titles SET sent_at = ? WHERE sent_at IS NULL", [new Date().toISOString()]);
  }).immediate();

  const insert = db.prepare<unknown, [string, string, string, string, string | null, string | null, string]>(`
    INSERT OR IGNORE INTO items (id, title, link, source, summary, published, fetched_at, digested)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  `);
  const insertRow = (row: NewItem): boolean =>
    insert.run(row.id, row.title, row.link, row.source, row.summary, row.published, row.fetched_at)
      .changes > 0;
  // Fora de transação cada INSERT é um commit (e um fsync em disco): o lote paga um só.
  const insertBatch = db.transaction((rows: NewItem[]): number => {
    let added = 0;
    for (const row of rows) if (insertRow(row)) added++;
    return added;
  });

  // Um ingest grava todos os feeds com o mesmo fetched_at: sem desempate, o LIMIT corta
  // o lote ao acaso. published ISO ordena como texto; pubDate cru ou nulo vai para o fim.
  const pending = db.prepare<Item, [number]>(`
    SELECT * FROM items WHERE digested = 0
    ORDER BY fetched_at DESC,
             CASE WHEN published GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN published END DESC
    LIMIT ?
  `);
  // Um statement para a lista toda: json_each expande os ids dentro do SQLite.
  const markAll = db.prepare<unknown, [string]>(
    "UPDATE items SET digested = 1 WHERE id IN (SELECT value FROM json_each(?))",
  );
  // digested = 2: saiu da fila por idade, sem envio. Continua fora de `pending`.
  const expire = db.prepare<unknown, [string]>(
    "UPDATE items SET digested = 2 WHERE digested = 0 AND fetched_at < ?",
  );
  const known = db.prepare<{ id: string }, [string]>(
    "SELECT id FROM items WHERE id IN (SELECT value FROM json_each(?))",
  );
  const compact = db.prepare<unknown, [string]>(
    "UPDATE items SET summary = NULL WHERE digested != 0 AND summary IS NOT NULL AND fetched_at < ?",
  );
  const sentTitles = db.prepare<{ title_key: string }, [string, string]>(
    "SELECT title_key FROM sent_titles WHERE title_key IN (SELECT value FROM json_each(?)) AND sent_at >= ?",
  );
  const insertTitle = db.prepare<unknown, [string, string]>(
    "INSERT OR IGNORE INTO sent_titles (title_key, sent_at) VALUES (?, ?)",
  );
  const renewTitle = db.prepare<unknown, [string, string]>(
    `INSERT INTO sent_titles (title_key, sent_at) VALUES (?, ?)
     ON CONFLICT(title_key) DO UPDATE SET sent_at = excluded.sent_at`,
  );
  const titlesOf = db.prepare<{ title: string }, [string]>(
    "SELECT title FROM items WHERE id IN (SELECT value FROM json_each(?))",
  );
  // Bases antigas têm `items` enviados sem a tabela nova: reconstrói as manchetes uma vez.
  const sentCount = db.prepare<{ n: number }, []>("SELECT COUNT(*) AS n FROM sent_titles").get()?.n ?? 0;
  if (sentCount === 0) {
    const oldTitles = db.prepare<{ title: string; fetched_at: string }, []>(
      "SELECT title, fetched_at FROM items WHERE digested = 1 ORDER BY fetched_at",
    );
    const backfill = db.transaction(() => {
      for (const row of oldTitles.iterate()) {
        const key = titleKey(row.title);
        if (key) renewTitle.run(key, row.fetched_at);
      }
    });
    backfill();
  }
  const queueStats = db.prepare<StoreStats, []>(`
    SELECT COUNT(*) AS total,
           COUNT(*) FILTER (WHERE digested = 1) AS digested,
           COUNT(*) FILTER (WHERE digested = 2) AS expired,
           (SELECT COUNT(*) FROM items WHERE digested = 0) AS pending,
           MAX(fetched_at) AS lastFetchedAt
    FROM items
  `);

  const markWithTitles = db.transaction((ids: string[], sentAt?: string): void => {
    const json = JSON.stringify(ids);
    const at = sentAt ?? new Date().toISOString();
    markAll.run(json);
    for (const row of titlesOf.all(json)) {
      const key = titleKey(row.title);
      if (key) (sentAt === undefined ? insertTitle : renewTitle).run(key, at);
    }
  });

  return {
    insertItem: insertRow,

    insertItems(rows: NewItem[]): number {
      return rows.length ? insertBatch(rows) : 0;
    },

    pendingItems(limit: number): Item[] {
      return pending.all(limit);
    },

    markDigested(ids: string[], sentAt?: string): void {
      if (ids.length) markWithTitles(ids, sentAt);
    },

    knownIds(ids: string[]): Set<string> {
      return new Set(ids.length ? known.all(JSON.stringify(ids)).map((r) => r.id) : []);
    },

    sentTitleKeys(keys: string[], since = ""): Set<string> {
      const wanted = [...new Set(keys.filter(Boolean))];
      return new Set(wanted.length ? sentTitles.all(JSON.stringify(wanted), since).map((r) => r.title_key) : []);
    },

    expirePending(before: string): number {
      return expire.run(before).changes;
    },

    compactDigested(before: string): number {
      return compact.run(before).changes;
    },

    stats(): StoreStats {
      return queueStats.get() ?? { total: 0, pending: 0, digested: 0, expired: 0, lastFetchedAt: null };
    },

    close(): void {
      db.close();
    },
  };
}
