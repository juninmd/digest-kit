/** Lista separada por vírgula, sem espaços nem entradas vazias. */
export const splitList = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** `VAR=` (vazio no .env ou no manifesto) conta como não definido, igual a não existir. */
export const readText = (value: string | undefined, fallback = ""): string => value?.trim() || fallback;
