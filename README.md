# 📬 @juninmd/digest-kit

<div align="center">

**Núcleo reutilizável para criação de agentes de digest autônomos.**  
*RSS → SQLite → IA → Telegram*

[![npm version](https://img.shields.io/npm/v/@juninmd/digest-kit.svg?style=flat-square&color=CB3837)](https://www.npmjs.com/package/@juninmd/digest-kit)
[![CI](https://img.shields.io/github/actions/workflow/status/juninmd/digest-kit/validate.yml?branch=main&style=flat-square&label=CI)](https://github.com/juninmd/digest-kit/actions)
[![Bun](https://img.shields.io/badge/Bun-%3E%3D1.1.0-black?style=flat-square&logo=bun)](https://bun.sh)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)

</div>

---

O `@juninmd/digest-kit` é uma biblioteca para quem mantém agentes de resumo diário (digest) e não quer reescrever a mesma infraestrutura a cada tópico. Ele resolve o ciclo completo: coleta feeds RSS/Atom, deduplica em SQLite, resume com um LLM e publica no Telegram. O agente consumidor escreve apenas o arquivo de tópico (nome, prompt de sistema e feeds).

<p align="center">
  <img src="docs/demo.png" alt="Saída da demonstração: coleta com filtro e um feed fora do ar, digest com dois itens e um link desconhecido removido, e um segundo ciclo sem nada repetido" width="820">
  <br>
  <sub>Saída real de <code>bun run demo</code>: um ciclo inteiro, com notícias inventadas.</sub>
</p>

Para ver isso na sua máquina, sem token, IA ou internet depois de instalar:

```bash
git clone https://github.com/juninmd/digest-kit.git
cd digest-kit
bun install --frozen-lockfile
bun run demo
```

A demonstração ([`examples/demo.ts`](examples/demo.ts)) mostra o que o pacote resolve por você: um item cortado pelo filtro, um feed que cai sem derrubar os outros, a mesma notícia em dois feeds saindo uma vez só, um link que o modelo inventou sendo removido e um segundo ciclo sem repetição.

## Índice

- [Funcionalidades](#-funcionalidades)
- [Arquitetura](#-arquitetura)
- [Instalação](#-instalação)
- [Uso rápido](#-uso-rápido)
- [Configuração](#-configuração-variáveis-de-ambiente)
- [Garantias e resiliência](#-garantias-e-resiliência)
- [Subpath core](#-juninmddigest-kitcore-nodejs--bun)
- [Busca vetorial](#-busca-vetorial-sqlite-vec)
- [Desempenho](#-desempenho)
- [Operação](#-operação)
- [Limitações conhecidas](#-limitações-conhecidas)
- [Desenvolvimento e gates de CI](#-desenvolvimento)

## ✨ Funcionalidades

- `defineTopic` / `runAgent` / `createAgent`: definição do tópico e CLI padrão do agente (`--ingest`, `--digest`, `--loop`, `--status`, `--dry-run`, `--limit N`, `--help`).
- Ingestão de feeds RSS/Atom com falha isolada por feed, limite de itens (`MAX_ITEMS_PER_FEED`) e de leituras simultâneas (`FEED_CONCURRENCY`).
- Filtros de ingestão por tópico (`topic.filters`): `include` exige ao menos uma palavra/frase no título ou resumo e `exclude` descarta o item (sem acento e sem caixa), cortando ruído antes de ocupar o banco e as vagas do digest.
- Feeds como eles vêm: ISO-8859-1, Atom só com `<summary>`, link relativo, título com HTML e changelog de uma página só (`#ancora` por entrada).
- Persistência e deduplicação em SQLite (`bun:sqlite`), com id derivado do hash do link; cada feed é gravado em uma transação.
- Deduplicação de manchete também entre ciclos: a mesma notícia publicada depois por outro feed (outro link, título equivalente) não volta nos digests dos 5 dias seguintes. Passado esse prazo, título igual é tratado como nova edição, e título que é só número de versão (`v1.4.0`) nunca conta como repetido.
- `--status` / `agent.status()` / `store.stats()`: pendentes, enviados, expirados e última coleta, sem tocar em feed, IA ou Telegram; `--status --json` imprime um objeto JSON de uma linha para monitoramento.
- Chat com LLM só via LiteLLM (`AI_PROVIDER=litellm`, API OpenAI); `ollama` fica para rodar local.
- Entrega no Telegram com quebra de mensagem longa; o Markdown comum do modelo (`**negrito**`, `## título`, `* item`, `snake_case`) é convertido para o dialeto do Telegram; Markdown recusado (400) é reenviado como texto simples; se nenhum chat recebe, os itens continuam pendentes. Sem token, imprime no console.
- Hook `onDigest` (em `createAgent`/`runAgent`) para arquivar cada digest enviado em outro destino.
- Busca vetorial e deduplicação semântica local via `sqlite-vec` (`createVectorStore` / `loadSqliteVec` com tabelas virtuais `vec0`), com métrica `l2`, `cosine` ou `l1` e gravação em lote (`upsertMany`).
- Agendamento por cron (`node-cron`) para ingestão e digest.
- Primitivas puras em `@juninmd/digest-kit/core`, sem `bun:*`: `createLiteLLM` (cliente LiteLLM para qualquer app), `extractArticleFromHtml`, `extractJsonObject`, `isSafeExternalUrl` / `isSafeExternalUrlResolved` (com allowlist de portas via `allowedPorts`, padrão `[443]`), `withRetry`, `runModelChain`, `mapSettled`, filtros de prosa e `redact`.

## 🏗️ Arquitetura

```mermaid
flowchart LR
  T["topic.ts (defineTopic)"] --> A["agent/ (createAgent / runAgent)"]
  A --> F["sources/feeds.ts (RSS/Atom)"]
  F --> S[("storage/store.ts (SQLite)")]
  S --> A
  A --> AI["ai/chat.ts (createChat)"]
  AI --> A
  A --> TG["delivery/telegram.ts (createSend)"]
  A -. cron .-> C["node-cron"]
```

O `src/` segue as etapas do pipeline:

```text
src/
├── index.ts        entrada Bun: tudo
├── core.ts         entrada ./core: só o que roda em Node
├── types.ts        contratos (Topic, Config, Store, Agent...)
├── agent/          orquestração: agent.ts, cli.ts, args.ts, config.ts
├── sources/        entrada de conteúdo: feeds.ts, extract.ts
├── storage/        bun:sqlite: store.ts, vector.ts
├── ai/             litellm.ts (cliente), chat.ts (Config → cliente), chain.ts, prose.ts
├── delivery/       telegram.ts, markdown.ts (Markdown comum → Telegram)
└── util/           text, markdown, json, net, retry, redact, concurrency, env
```

`storage/` é o único diretório que importa `bun:sqlite`, e nada alcançável a partir de `src/core.ts` pode importar `bun:*` nem `storage/`. `tests/architecture.test.ts` percorre o grafo de imports e falha se isso for quebrado; o mesmo teste congela a lista de exports da 0.4.0, que só pode crescer.

---

## 🚀 Instalação

**Requisitos:** Bun `>=1.1.0` (pacote raiz, usa `bun:sqlite`) ou Node `>=20` (apenas o subpath `./core`).

Disponível no registro público do **npm**:

```bash
# Para agentes em Bun (recomendado):
bun add @juninmd/digest-kit
```

```bash
# Para projetos Node.js utilizando as primitivas agnósticas (./core):
npm install @juninmd/digest-kit
```

---

## ⚡ Uso Rápido

Um agente inteiro cabe em apenas dois arquivos:

### 1. Defina o tópico (`src/topic.ts`)

```ts
import { defineTopic } from "@juninmd/digest-kit";

export const topic = defineTopic({
  name: "tech-radar",
  title: "Tech Radar",
  emoji: "⚡",
  subject: "tecnologia e desenvolvimento de software",
  systemPrompt: `Você é um curador técnico. Resuma as novidades de tecnologia para desenvolvedores:
- Sempre em português do Brasil.
- Formato: lista limpa em Markdown com bullet points.
- Para cada item: título em negrito, 1 frase de síntese e link.
- Descarte conteúdo promocional ou duplicado.`,
  feeds: [
    { name: "Hacker News", url: "https://hnrss.org/frontpage" },
    { name: "GitHub Blog", url: "https://github.blog/feed/" },
  ],
  // Opcional: tira ruído já na ingestão. Termos comparados sem acento e sem caixa,
  // como palavra/frase inteira; `exclude` vence `include`.
  filters: {
    include: ["open source", "segurança"],
    exclude: ["promoção", "cupom"],
  },
});
```

`filters.include` vazio aceita qualquer item; com termos, basta um aparecer no título ou no resumo (`filters.exclude` sempre descarta). Os itens cortados não são gravados no SQLite nem aparecem no log como novos — o resumo de ingestão mostra quantos ficaram fora do filtro.

### 2. Execute o agente (`src/index.ts`)

```ts
import { runAgent } from "@juninmd/digest-kit";
import { topic } from "./topic.ts";

await runAgent(topic);
```

Para arquivar cada digest enviado (ex.: num second brain), passe `onDigest`. Ele roda só depois de um envio bem-sucedido e uma falha nele vira log, sem desfazer o envio:

```ts
await runAgent(topic, {
  onDigest: async ({ topic, message, items }) => {
    await fetch(process.env.ARCHIVE_URL!, { method: "POST", body: JSON.stringify({ topic: topic.name, message, items }) });
  },
});
```

### 🛠️ CLI Integrada

Seu agente já conta com comandos prontos:

| Comando | Descrição |
|---|---|
| `bun run src/index.ts` | Ciclo único completo: ingestão de feeds + geração do digest |
| `bun run src/index.ts --ingest` | Apenas coleta novos itens dos feeds e grava no banco |
| `bun run src/index.ts --digest` | Apenas resume itens pendentes e transmite a mensagem |
| `bun run src/index.ts --loop` | Fica ativo em segundo plano executando os agendamentos cron; um disparo é ignorado se a execução anterior ainda não terminou. `SIGTERM`/`SIGINT` espera o ciclo em andamento e fecha o banco |
| `bun run src/index.ts --status` | Mostra a fila (pendentes, enviados, expirados, total, última coleta). Não busca feeds, não chama a IA e não envia nada |
| `bun run src/index.ts --status --json` | Mesma consulta em uma linha JSON (`topic`, `pending`, `digested`, `expired`, `total`, `lastFetchedAt`) para probes, scripts e alertas; sem `stats()` no store, os contadores saem `null` |
| `bun run src/index.ts --digest --dry-run` | Monta o digest e imprime, sem enviar e sem marcar itens (vale também sem modo) |
| `bun run src/index.ts --digest --limit 3` | Limita o digest a 3 itens nesta execução (aceita `--limit=N` e vale com `--digest` ou `--once`), sem alterar `DIGEST_MAX_ITEMS`; o resto fica pendente |
| `bun run src/index.ts --help` | Mostra o uso; argumento desconhecido sai com código 2 sem rodar nada |

> Veja um agente completo e funcional na pasta [`examples/meu-agente`](examples/meu-agente).

### 📟 Exemplos de execução

Saídas reais do exemplo, sem credenciais (`DB_PATH=:memory:`, sem `TELEGRAM_BOT_TOKEN`), registradas em [`docs/terminal.txt`](docs/terminal.txt):

```bash
DB_PATH=:memory: bun run example -- --ingest
```

```text
  + 10 de GitHub Blog
[ingest] 10 itens novos
```

Um feed indisponível vira aviso e não derruba o ciclo (nesse ambiente o Hacker News recusou a conexão):

```text
  ! feed "Hacker News" falhou: Error: ECONNREFUSED
```

```bash
DB_PATH=:memory: bun run example -- --digest
```

```text
[digest] nada novo para resumir
```

Com o banco em arquivo, depois de um `--ingest` em outro processo:

```bash
DB_PATH=./data/store.db bun run example -- --status
```

```text
[status] meu-agente: 30 pendentes, 0 enviados, 30 no total
[status] última coleta: 2026-11-10T03:24:56.108Z
```

- Sem `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_IDS`, o digest é impresso no console com o prefixo `[telegram] não configurado — imprimindo no console` (comportamento de `src/delivery/telegram.ts`).
- O ciclo completo (`bun run example`, sem flag) precisa de um provedor de IA no ar. Para ver o ciclo sem um, use `bun run demo`.

---

## ⚙️ Configuração (Variáveis de Ambiente)

O Bun carrega arquivos `.env` automaticamente. Todas as variáveis possuem padrões seguros, e uma variável vazia (`DB_PATH=`) vale o padrão. Contagens (`MAX_ITEMS_PER_FEED`, `DIGEST_MAX_ITEMS`, `FEED_CONCURRENCY`) precisam ser inteiros >= 1; valor inválido volta ao padrão. Um `AI_PROVIDER` desconhecido é recusado com erro em vez de cair no Ollama.

| Variável | Padrão | Descrição |
|---|---|---|
| `AI_PROVIDER` | `ollama` | `litellm` (ou o sinônimo `compatible`) em produção; `ollama` para rodar local. Provedores diretos (`openai`, `anthropic`, `google`) foram removidos na 0.6.0 |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | — | URL, chave virtual e modelo do LiteLLM (`AI_PROVIDER=litellm`) |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | `http://localhost:11434/v1` / `llama3.2` | Endpoint e modelo usados com `AI_PROVIDER=ollama` (execução local) |
| `AI_TEMPERATURE` | `0.4` | Temperatura do modelo de IA |
| `AI_TIMEOUT_MS` | `300000` | Tempo máximo de espera pela resposta do provedor; `0` desliga. Estourou, o digest sai com a lista bruta |
| `TELEGRAM_BOT_TOKEN` | — | Token do bot. Se omitido, o digest é impresso no console |
| `TELEGRAM_CHAT_IDS` | — | IDs de chats/canais separados por vírgula (`TELEGRAM_CHAT_ID` também é aceito) |
| `CRON_INGESTION` | `*/30 * * * *` | Expressão cron para ingestão dos feeds |
| `CRON_DIGEST` | `0 11 * * *` | Expressão cron para envio do digest |
| `CRON_TZ` | valor de `TZ_DISPLAY` | Fuso das expressões cron. Até a 0.6.0 o cron rodava no fuso do contêiner (UTC no cluster): `0 11` saía às 8h de Brasília |
| `DB_PATH` | `./data/store.db` | Caminho do SQLite (`:memory:` aceito) |
| `MAX_ITEMS_PER_FEED` | `20` | Limite de itens coletados por feed por execução |
| `DIGEST_MAX_ITEMS` | `12` | Quantidade máxima de itens resumidos por ciclo |
| `FEED_TIMEOUT_MS` | `12000` | Timeout de rede para requisições de feeds RSS |
| `FEED_CONCURRENCY` | `8` | Quantos feeds são lidos ao mesmo tempo |
| `AI_FALLBACK_MODELS` | — | Modelos tentados em ordem se o principal falhar ou vier vazio separados por vírgula |
| `AI_MAX_TOKENS` | `2048` | Teto de saída, agora aplicado a todos os provedores |
| `AI_REASONING_EFFORT` | `low` | `reasoning_effort` enviado ao LiteLLM: modelos de raciocínio do pool gastavam o `max_tokens` pensando e devolviam vazio. `none` não envia o campo. Ignorado com `ollama` |
| `PENDING_TTL_HOURS` | `48` | Pendente mais velho que isso sai da fila sem ser enviado; `0` desliga |
| `MAX_ITEMS_PER_SOURCE` | `4` | Teto de itens de uma mesma fonte por digest; vaga que sobrar é preenchida |
| `DIGEST_LINK_REFS` | `true` | O modelo cita `[n]` e o link entra depois: menos tokens e link sempre exato |
| `RETENTION_DAYS` | `30` | Itens enviados há mais tempo perdem o resumo (o id fica para a deduplicação); `0` desliga |
| `TZ_DISPLAY` / `LOCALE` | `America/Sao_Paulo` / `pt-BR` | Fuso horário e formatação de datas no cabeçalho |

---

## 🛡️ Garantias e Resiliência

- **Deduplicação garantida:** Chave primária baseada em hash SHA-1 do link evita repetições.
- **Isolamento de falhas:** Feeds fora do ar geram avisos em log sem interromper os demais (`mapSettled`, com no máximo `FEED_CONCURRENCY` leituras simultâneas).
- **Gravação em lote:** Os itens de cada feed entram em uma transação: um commit por feed, não um por item.
- **Fila sem acúmulo e sem repetição:** pendentes expiram (`PENDING_TTL_HOURS`), o link é normalizado antes do hash (sem `utm_*`, `www.`, barra final) e a mesma manchete sai uma vez só: dentro do digest e também entre ciclos (títulos enviados ficam em `sent_titles`; se a cópia chegar em até 5 dias, é ignorada na coleta ou descartada no próximo digest).
- **Feeds condicionais:** ETag/Last-Modified são reenviados; feed sem mudança responde 304 sem corpo.
- **Sem espera infinita:** Chamadas ao provedor de IA (`AI_TIMEOUT_MS`) e ao Telegram (30 s) têm limite de tempo.
- **Sem digest em dobro no `--loop`:** Um disparo do cron é ignorado enquanto a execução anterior daquele ciclo ainda roda.
- **Reserva sem IA:** Se a IA falhar ou retornar em branco, o agente entrega a lista bruta formatada para não perder o dia.
- **Entrega por chat, não atômica:** o digest só marca os itens como digeridos se ao menos um chat recebeu a mensagem completa. Se um chat falhar depois de outro ter recebido, ele fica sem o digest; se um chat recebeu parte dos pedaços e falhou no meio, o próximo ciclo pode reenviar pedaços já entregues.
- **Quebra de mensagens:** Textos que ultrapassam o limite do Telegram são fatiados em quebras de linha naturais.
- **Links só dos itens:** título e resumo de feed vão ao modelo marcados como dados, e um link que não é de um item do ciclo é removido da resposta (`stripUnknownLinks`). `allowExtraLinks: true` no tópico desliga a remoção.
- **Proteção de credenciais:** Erros retornados por APIs externas passam por `redact()` para evitar vazamento acidental de tokens e chaves em logs.

---

## 🧩 `@juninmd/digest-kit/core` (Node.js & Bun)

### 🤖 Cliente LiteLLM (`createLiteLLM`)

Um cliente só, sem dependências, para todo app que fala com o LiteLLM do cluster. Já vem com timeout, teto de tokens, `reasoning_effort: "low"`, nova tentativa em 429, cadeia de modelos e uso de tokens. Sem argumentos, lê `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` e `AI_FALLBACK_MODELS`.

```ts
import { createLiteLLM } from "@juninmd/digest-kit/core";

const llm = createLiteLLM({
  baseUrl: "http://litellm.litellm:4000",
  apiKey: process.env.LITELLM_KEY,
  model: "cloud/auto",
  onUsage: (u) => console.log(`[ai] ${u.model}: ${u.inputTokens}+${u.outputTokens} tokens`),
});

const resumo = await llm.chat("Você resume notícias em pt-BR.", artigo, { maxTokens: 600 });
const nota = await llm.json<{ nota: number }>("Responda só em JSON.", pergunta); // null se não veio JSON
```

Opções por chamada (`maxTokens`, `temperature`, `reasoningEffort`, `timeoutMs`, `model`, `json`) sobrepõem as do cliente. `createChat` do agente usa este mesmo cliente.


Para microsserviços ou aplicações Node.js que precisam de primitivas puras sem dependências de `bun:*`:

```ts
import {
  extractArticleFromHtml,
  extractJsonObject,
  isSafeExternalUrl,
  isSafeExternalUrlResolved,
  isPollutedProse,
  mapSettled,
  runModelChain,
  withRetry,
  redact,
} from "@juninmd/digest-kit/core";

// Extrai corpo limpo (Fit Markdown) e metadados de página HTML sem ruído/boilerplate
const article = extractArticleFromHtml(rawHtml);
if (article) {
  console.log(article.title, article.contentMarkdown);
}

// Extrai JSON válido gerado por LLMs envolvido em prosa/cercas markdown
const data = extractJsonObject(llmResponse);

// Validação contra SSRF (bloqueia credenciais, 127.0.0.1, 169.254.169.254, ranges privados,
// documentação, Teredo/6to4, *.internal e portas fora de `allowedPorts`, padrão 443)
if (isSafeExternalUrl(url)) {
  /* ... */
}

// Mesma checagem resolvendo o DNS: recusa nomes do cluster (litellm.litellm,
// redis.apps) e DNS curinga como 127.0.0.1.nip.io
if (await isSafeExternalUrlResolved(url)) {
  /* ... */
}

// Execução resiliente com retry exponencial
const result = await withRetry(() => fetchData(), { attempts: 3, baseMs: 1000 });

// Cadeia de fallback entre modelos com retry para rate limit
const text = await runModelChain(
  ["cloud/auto", "cloud/gemma3"],
  async (model) => callModel(model, prompt),
);

// Promise.allSettled com limite de chamadas simultâneas (aqui, 4 por vez)
const pages = await mapSettled(urls, (url) => fetch(url).then((r) => r.text()), 4);
```

---

## 🧭 Busca vetorial (`sqlite-vec`)

```ts
import { Database } from "bun:sqlite";
import { createVectorStore } from "@juninmd/digest-kit";

const db = new Database("./data/vectors.db");
const vectors = createVectorStore(db, {
  dimensions: 384,
  distanceMetric: "cosine", // "l2" (padrão), "cosine" ou "l1"
});

// Lote inteiro em uma transação: ou entra tudo, ou nada
vectors.upsertMany([
  { id: "item-1", embedding: embeddingA },
  { id: "item-2", embedding: embeddingB },
]);

vectors.search(queryEmbedding, 5); // [{ id, distance }, ...] do mais próximo ao mais distante
vectors.hasSimilar(queryEmbedding, 0.1); // já existe algo a até 0.1 de distância?
```

A métrica é fixada na criação da tabela. Abrir uma tabela existente pedindo outra métrica lança erro, em vez de devolver distâncias numa escala diferente da esperada.

---

## 🚄 Desempenho

`bun run bench` roda um benchmark reprodutível (entradas determinísticas, sem rede) dos caminhos quentes. O antes/depois da 0.5.0, com método, máquina e ressalvas, está em [`docs/BENCHMARK.md`](docs/BENCHMARK.md). Alguns números de lá (mediana de três execuções por lado, VM compartilhada):

| Caso | 0.4.0 | 0.5.0 |
|---|---:|---:|
| Ingestão de 20 feeds x 50 itens novos, banco em arquivo | 214,72 ms | 22,52 ms |
| Mesma ingestão, itens já gravados | 13,62 ms | 4,88 ms |
| `clean` de um resumo de 64 KB | 248,73 µs | 0,57 µs |
| Gravar 200 embeddings de 384 dimensões, banco em arquivo | 70,06 ms | 7,16 ms |
| Chamadas `fsync` na ingestão acima | 1009 | 20 |

---

## 🧪 Desenvolvimento

```bash
bun install --frozen-lockfile
bun test          # suíte de testes, sem rede externa; tests/e2e.test.ts roda a CLI real contra um servidor local
bun run build     # Compila dist/core.js e dist/core.d.ts para Node.js
bun run typecheck # Checagem estrita de tipos TypeScript
bun run demo      # Um ciclo inteiro contra um servidor local, com dados de exemplo
bun run bench     # Benchmark dos caminhos quentes (ver docs/BENCHMARK.md)
```

O repositório não define script de lint próprio. Para rodar o exemplo localmente: `bun run example`.

### Gates de CI

| Workflow | Gatilho | O que checa |
|---|---|---|
| `.github/workflows/validate.yml` | PR e push em `main` | Reusable `juninmd/base-actions` (`reusable-validate.yml`): validação do PR, auditoria de dependências (severidade `high`, em modo aviso) e varredura de segredos no intervalo do PR |
| `.github/workflows/sast.yml` | push em `main`, manual | Reusable `reusable-sast.yml` (Semgrep em modo não bloqueante até o triage) |
| `.github/workflows/security.yml` | push em `main`, semanal (domingo 00:00 UTC), manual | Reusable `reusable-security-scan.yml` (Gitleaks) |
| `.github/workflows/comments-scan.yml` | eventos de issues, PRs, reviews e comentários, semanal (segunda 04:17 UTC), manual | Reusable `reusable-comments-scan.yml` (Gitleaks + TruffleHog em issues, PRs e comentários) |
| `.github/workflows/publish.yml` | tag `v*`, manual | Exige tag igual à `version` do `package.json`; roda `typecheck`, `test`, `build` e `npm publish --access public --provenance` via npm Trusted Publishing (OIDC) |

---

## 🛰️ Operação

Em Kubernetes, rode ingestão e digest como CronJobs separados apontando para o mesmo volume SQLite (`DB_PATH`); o `busy_timeout` de 5 s cobre a disputa pelo arquivo. Ajuste `CRON_*`/`CRON_TZ` ou agende no cluster chamando um comando por vez:

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: meu-agente-ingest
spec:
  schedule: "*/30 * * * *"
  timeZone: America/Sao_Paulo
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: agente
              image: ghcr.io/juninmd/meu-agente:latest
              args: ["bun", "run", "src/index.ts", "--ingest"]
              envFrom:
                - secretRef:
                    name: meu-agente-env
              volumeMounts:
                - name: data
                  mountPath: /app/data
          volumes:
            - name: data
              persistentVolumeClaim:
                claimName: meu-agente-data
---
# Repita o CronJob com args ["bun", "run", "src/index.ts", "--digest"]
# e schedule "0 11 * * *" para o envio diário.
```

`CronJob.spec.timeZone` exige Kubernetes >= 1.27; sem ele o agendamento roda em UTC. O `DB_PATH` do agente precisa apontar para o volume montado (por exemplo `/app/data/store.db`).

## ⚠️ Limitações conhecidas

- No encerramento do `--loop`, o ciclo em andamento precisa terminar dentro do `terminationGracePeriodSeconds` do pod (30 s por padrão); se a IA demorar mais que isso, o Kubernetes mata o processo e os itens ficam para o próximo digest.
- A entrega no Telegram não é transacional entre chats ou pedaços (ver [Garantias e Resiliência](#-garantias-e-resiliência)); só há uma nova tentativa automática para HTTP 429.
- `isSafeExternalUrl`/`isSafeExternalUrlResolved` não impedem DNS rebinding entre a checagem e o fetch; use egress filtering como controle complementar.
- Se a IA falhar, o digest entrega a lista bruta; não há nova tentativa da chamada de IA no mesmo ciclo.
- `stripUnknownLinks` não vê domínio escrito sem `https://` nem `www.` (`exemplo.com/x`), que o Telegram pode transformar em link.
- `PENDING_TTL_HOURS` (48) descarta pendentes antes de um digest semanal: aumente junto com o intervalo do `CRON_DIGEST`.

---

## 📄 Licença

Distribuído sob a licença [MIT](LICENSE).
