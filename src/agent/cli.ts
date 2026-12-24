import type { Agent, AgentDeps, DigestOptions, Topic } from "../types.ts";
import { createAgent } from "./agent.ts";
import { parseArgs, USAGE } from "./args.ts";

/** `--status`: só lê o banco. Não toca em feed, IA nem Telegram. */
function printStatus(agent: Agent, log: (msg: string) => void, json = false): void {
  const stats = agent.status();
  if (json) {
    // Chaves fixas também sem stats(): quem monitora não precisa tratar formato diferente.
    const report = stats
      ? {
          topic: agent.topic.name,
          pending: stats.pending,
          digested: stats.digested,
          expired: stats.expired ?? 0,
          total: stats.total,
          lastFetchedAt: stats.lastFetchedAt,
        }
      : { topic: agent.topic.name, pending: null, digested: null, expired: null, total: null, lastFetchedAt: null };
    log(JSON.stringify(report));
    return;
  }
  if (!stats) {
    log(`[status] ${agent.topic.name}: o store injetado não implementa stats()`);
    return;
  }
  log(
    `[status] ${agent.topic.name}: ${stats.pending} pendentes, ${stats.digested} enviados, ${stats.expired ? `${stats.expired} expirados, ` : ""}${stats.total} no total`,
  );
  log(`[status] última coleta: ${stats.lastFetchedAt ?? "nunca"}`);
}

/**
 * SIGTERM é como o Kubernetes encerra o pod: para os crons, espera o ciclo em
 * andamento (matar no meio do envio duplica o digest) e fecha o banco. Um
 * segundo sinal encerra na hora, porque os handlers já saíram.
 */
function closeOnSignal(stop: () => Promise<void>, agent: Agent, log: (msg: string) => void): void {
  const signals = ["SIGINT", "SIGTERM"] as const;
  const shutdown = async (signal: NodeJS.Signals) => {
    for (const s of signals) process.off(s, shutdown);
    log(`[${agent.topic.name}] ${signal}: encerrando`);
    await stop();
    agent.close();
  };
  for (const s of signals) process.on(s, shutdown);
}

/**
 * CLI padrão dos agentes: `--ingest`, `--digest`, `--loop`, `--status`, ou um ciclo único.
 * É o corpo inteiro do `src/index.ts` de um agente consumidor.
 */
export async function runAgent(
  topic: Topic,
  deps: AgentDeps = {},
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    console.error(`${parsed.error}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const { mode, dryRun, json, limit } = parsed;
  if (mode === "help") {
    console.log(USAGE);
    return;
  }

  // Criado só depois de validar os argumentos: abre o banco e lê o ambiente.
  const agent = createAgent(topic, deps);
  const log = deps.log ?? ((msg: string) => console.log(msg));
  const digestOptions: DigestOptions = limit === undefined ? { dryRun } : { dryRun, limit };
  let keepOpen = false;
  try {
    if (mode === "ingest") {
      await agent.ingest();
    } else if (mode === "digest") {
      await agent.digest(digestOptions);
    } else if (mode === "status") {
      printStatus(agent, log, json === true);
    } else if (mode === "loop") {
      await agent.ingest();
      closeOnSignal(agent.startLoop(), agent, log);
      keepOpen = true; // fica de pé; os crons ainda usam o store
    } else {
      await agent.runOnce(digestOptions);
    }
  } finally {
    // Antes um erro no ciclo (ex.: Telegram fora do ar) pulava o close().
    if (!keepOpen) agent.close();
  }
}
