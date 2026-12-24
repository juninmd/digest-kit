import { describe, expect, test } from "bun:test";
import { parseArgs } from "../src/agent/args.ts";

describe("parseArgs", () => {
  test("sem argumento é um ciclo único", () => {
    expect(parseArgs([])).toEqual({ mode: "once", dryRun: false });
  });

  test("reconhece cada modo", () => {
    expect(parseArgs(["--ingest"])).toEqual({ mode: "ingest", dryRun: false });
    expect(parseArgs(["--digest"])).toEqual({ mode: "digest", dryRun: false });
    expect(parseArgs(["--loop"])).toEqual({ mode: "loop", dryRun: false });
    expect(parseArgs(["--status"])).toEqual({ mode: "status", dryRun: false });
    expect(parseArgs(["-h"])).toEqual({ mode: "help", dryRun: false });
  });

  test("--dry-run vale com --digest e com o ciclo único", () => {
    expect(parseArgs(["--digest", "--dry-run"])).toEqual({ mode: "digest", dryRun: true });
    expect(parseArgs(["--dry-run"])).toEqual({ mode: "once", dryRun: true });
  });

  test("recusa argumento desconhecido em vez de rodar um ciclo", () => {
    expect(parseArgs(["--digets"])).toEqual({ error: "Argumento desconhecido: --digets" });
  });

  test("nomes herdados de Object.prototype não viram modo", () => {
    expect(parseArgs(["constructor"])).toEqual({ error: "Argumento desconhecido: constructor" });
    expect(parseArgs(["toString"])).toEqual({ error: "Argumento desconhecido: toString" });
  });

  test("recusa dois modos ao mesmo tempo", () => {
    expect("error" in parseArgs(["--ingest", "--digest"])).toBe(true);
  });

  test("recusa --dry-run onde não há envio", () => {
    expect("error" in parseArgs(["--ingest", "--dry-run"])).toBe(true);
    expect("error" in parseArgs(["--loop", "--dry-run"])).toBe(true);
    expect("error" in parseArgs(["--status", "--dry-run"])).toBe(true);
  });

  test("--json só vale com --status", () => {
    expect(parseArgs(["--status", "--json"])).toEqual({ mode: "status", dryRun: false, json: true });
    expect(parseArgs(["--json"])).toEqual({ error: "--json só vale com --status" });
    expect(parseArgs(["--ingest", "--json"])).toEqual({ error: "--json só vale com --status" });
    expect("error" in parseArgs(["--status", "--json", "--dry-run"])).toBe(true);
  });
});
