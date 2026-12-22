import cron from "node-cron";
import type { AiProvider, Config } from "../types.ts";
import { readText, splitList } from "../util/env.ts";

function assertTimeZone(value: string, label: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
  } catch {
    throw new Error(`${label} inválido: "${value}"`);
  }
}

function assertLocale(value: string, label: string): void {
  try {
    Intl.getCanonicalLocales(value);
  } catch {
    throw new Error(`${label} inválido: "${value}"`);
  }
}

function assertCron(expression: string, label: string): void {
  if (!cron.validate(expression)) throw new Error(`${label} inválido: "${expression}"`);
}

const readNumber = (value: string | undefined, fallback: number): number => {
  const n = value === undefined || value === "" ? Number.NaN : Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Contagens e limites: inteiro >= 1. Zero, negativo ou lixo voltam ao padrão —
 * `DIGEST_MAX_ITEMS=-1` virava `LIMIT -1` no SQLite, que significa "sem limite".
 */
const readCount = (value: string | undefined, fallback: number): number => {
  const n = Math.floor(readNumber(value, fallback));
  return n >= 1 ? n : fallback;
};

/** Duração em ms: 0 é válido (desliga o limite); negativo volta ao padrão. */
const readDuration = (value: string | undefined, fallback: number): number => {
  const n = readNumber(value, fallback);
  return n >= 0 ? n : fallback;
};

/** `{ dbPath: undefined }` é o mesmo que não passar `dbPath`: não pode apagar o padrão. */
const defined = (overrides: Partial<Config>): Partial<Config> =>
  Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined));

/**
 * Resolve a configuração a partir do ambiente (Bun carrega .env sozinho).
 * Os nomes de variável são os mesmos dos agentes antigos — migração é drop-in.
 */
export function loadConfig(
  overrides: Partial<Config> = {},
  env: Record<string, string | undefined> = process.env,
): Required<Config> {
  const base: Omit<Required<Config>, "cronTimezone"> = {
    // Vazio (`AI_PROVIDER=` no .env) conta como não definido; um nome errado é
    // mantido como veio para o createChat recusar com uma mensagem clara.
    aiProvider: readText(env.AI_PROVIDER, "ollama").toLowerCase() as AiProvider,
    aiBaseUrl: readText(env.AI_BASE_URL),
    aiKey: readText(env.AI_API_KEY),
    aiModel: readText(env.AI_MODEL),
    aiTemperature: readNumber(env.AI_TEMPERATURE, 0.4),
    aiMaxTokens: readCount(env.AI_MAX_TOKENS, 2048),
    aiTimeoutMs: readDuration(env.AI_TIMEOUT_MS, 300_000),
    aiFallbackModels: splitList(env.AI_FALLBACK_MODELS),
    // "none"/"off" desligam para provedores que recusam o campo.
    aiReasoningEffort: readText(env.AI_REASONING_EFFORT, "low").replace(/^(none|off|false|0)$/i, ""),

    ollamaBaseUrl: readText(env.OLLAMA_BASE_URL, "http://localhost:11434/v1"),
    ollamaModel: readText(env.OLLAMA_MODEL, "llama3.2"),

    telegramToken: readText(env.TELEGRAM_BOT_TOKEN),
    telegramChatIds: splitList(readText(env.TELEGRAM_CHAT_IDS, env.TELEGRAM_CHAT_ID)),

    cronIngestion: readText(env.CRON_INGESTION, "*/30 * * * *"),
    cronDigest: readText(env.CRON_DIGEST, "0 11 * * *"),

    dbPath: readText(env.DB_PATH, "./data/store.db"),
    maxItemsPerFeed: readCount(env.MAX_ITEMS_PER_FEED, 20),
    digestMaxItems: readCount(env.DIGEST_MAX_ITEMS, 12),
    feedTimeoutMs: readDuration(env.FEED_TIMEOUT_MS, 12000),
    feedConcurrency: readCount(env.FEED_CONCURRENCY, 8),
    timezone: readText(env.TZ_DISPLAY, "America/Sao_Paulo"),
    locale: readText(env.LOCALE, "pt-BR"),
    pendingTtlHours: readDuration(env.PENDING_TTL_HOURS, 48),
    maxItemsPerSource: readCount(env.MAX_ITEMS_PER_SOURCE, 4),
    digestLinkRefs: !/^(0|false|no|off)$/i.test(readText(env.DIGEST_LINK_REFS)),
    retentionDays: readDuration(env.RETENTION_DAYS, 30),
  };
  const config = { ...base, ...defined(overrides) } as typeof base;
  assertTimeZone(config.timezone, overrides.timezone !== undefined ? "timezone" : "TZ_DISPLAY");
  assertLocale(config.locale, overrides.locale !== undefined ? "locale" : "LOCALE");
  assertCron(config.cronIngestion, overrides.cronIngestion !== undefined ? "cronIngestion" : "CRON_INGESTION");
  assertCron(config.cronDigest, overrides.cronDigest !== undefined ? "cronDigest" : "CRON_DIGEST");
  // Sem fuso, "0 11 * * *" disparava às 11h UTC do contêiner (8h em Brasília),
  // enquanto o cabeçalho do digest usa TZ_DISPLAY.
  const cronTimezone = overrides.cronTimezone ?? readText(env.CRON_TZ, config.timezone);
  assertTimeZone(
    cronTimezone,
    overrides.cronTimezone !== undefined ? "cronTimezone" : readText(env.CRON_TZ) ? "CRON_TZ" : "TZ_DISPLAY",
  );
  return { ...config, cronTimezone };
}
