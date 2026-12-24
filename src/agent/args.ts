export type Mode = "once" | "ingest" | "digest" | "loop" | "status" | "help";
export type Parsed = { mode: Mode; dryRun: boolean; json?: true; limit?: number } | { error: string };

export const USAGE = `Uso: bun run src/index.ts [modo] [--dry-run] [--json] [--limit N]

Modos (um só):
  --once      coleta e envia o digest uma vez (padrão)
  --ingest    só coleta os feeds
  --digest    só monta e envia o digest
  --loop      agente contínuo (crons de ingestão e digest)
  --status    mostra a fila (pendentes, enviados, última coleta); não coleta nem envia
  --help, -h  mostra este texto

Flags:
  --dry-run   imprime o digest sem enviar e sem marcar itens (com --digest ou --once)
  --json      com --status, imprime a fila como uma linha JSON para monitoramento
  --limit N   limita o digest a N itens nesta execução, sem alterar DIGEST_MAX_ITEMS`;

const MODES: Record<string, Mode> = {
  "--once": "once",
  "--ingest": "ingest",
  "--digest": "digest",
  "--loop": "loop",
  "--status": "status",
  "--help": "help",
  "-h": "help",
};

/** Argumento errado vira erro, não um ciclo completo que envia digest por engano. */
export function parseArgs(argv: string[]): Parsed {
  const modes = new Set<Mode>();
  let dryRun = false;
  let json = false;
  let limit: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--json") json = true;
    else if (arg === "--limit" || arg.startsWith("--limit=")) {
      if (limit !== undefined) return { error: "--limit informado mais de uma vez" };
      const raw = arg === "--limit" ? argv[++i] : arg.slice("--limit=".length);
      if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
        return { error: `--limit inválido: "${raw ?? ""}" (use um inteiro >= 1)` };
      }
      const n = Number(raw);
      if (!Number.isSafeInteger(n)) return { error: `--limit inválido: "${raw}" (use um inteiro >= 1)` };
      limit = n;
    } else if (Object.hasOwn(MODES, arg)) modes.add(MODES[arg]!);
    else return { error: `Argumento desconhecido: ${arg}` };
  }
  if (modes.size > 1) return { error: "Use apenas um modo por execução" };
  const mode = [...modes][0] ?? "once";
  if (dryRun && mode !== "digest" && mode !== "once") {
    return { error: "--dry-run só vale com --digest ou --once" };
  }
  if (json && mode !== "status") return { error: "--json só vale com --status" };
  if (limit !== undefined && mode !== "digest" && mode !== "once") {
    return { error: "--limit só vale com --digest ou --once" };
  }
  const parsed: Parsed = { mode, dryRun };
  if (json) parsed.json = true;
  if (limit !== undefined) parsed.limit = limit;
  return parsed;
}
