import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";
import {
  copiaMensagem,
  INSTRUCAO_TITULO,
  limparTitulo,
  pedidoDeTitulo,
  TITULO_PADRAO,
} from "./titulo.ts";
import {
  aprovadas,
  INSTRUCAO_ASSUNTOS,
  INSTRUCAO_QUESTOES,
  INSTRUCAO_REVISAO,
  lerAssuntos,
  lerClassificacao,
  lerPedido,
  lerQuestoes,
  pedidoDeAssuntos,
  pedidoDeQuestoes,
  pedidoDeRevisao,
  type Questao,
  QUESTOES_POR_VEZ,
} from "./questoes.ts";
import { type ChatMessage, mensagensDeContinuacao, trimMessages } from "./contexto.ts";
import {
  type Candidate,
  DEFAULT_CHAIN,
  descansar,
  ErroProvedor,
  erroDoStream,
  ordenar,
  parseChain,
  type Provider,
  resumoDoErro,
  semCota,
} from "./provedores.ts";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://organizai-dsant.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:8765",
];

function allowedOrigins(): string[] {
  const raw = Deno.env.get("ALLOWED_ORIGINS");

  if (!raw) {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  return raw.split(",").map((origin) => origin.trim()).filter(Boolean);
}

function corsHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
  const origin = req.headers.get("Origin") ?? "";

  if (origin && allowedOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

type Usage = {
  promptTokens?: number;
  completionTokens?: number;
  thoughtTokens?: number;
  totalTokens?: number;
};
// effort: força o nível de raciocínio, quando o padrão (baixo) não basta.
type PromptOptions = { system?: string; temperature?: number; effort?: "medium" };
type StreamState = { finishReason?: string };
type Boundary = { index: number; fenceOpen: boolean };
type OpenUpstreamResult =
  | { ok: true; texto: AsyncGenerator<string>; state: StreamState; candidate: Candidate }
  | { ok: false; quotaExceeded: boolean; detail: string };

const MAX_INPUT_CHARS = 4000;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_HISTORY_MESSAGES = 20;
const FETCH_TIMEOUT_MS = 30000;
const STREAM_IDLE_TIMEOUT_MS = 45000;
const MAX_TOTAL_MS = 60000;

const SYSTEM_INSTRUCTION = [
  "Você é o EstudAI, o assistente de estudos do OrganizAI, feito para estudantes.",
  "Explique conceitos de forma clara, didática e em português do Brasil.",
  "Calibre sempre o nível da resposta conforme o nível da pergunta: se for uma dúvida de matéria universitária, responda como um professor universitário, com rigor conceitual, terminologia adequada à disciplina, clareza e coesão; para perguntas mais introdutórias (ensino fundamental ou médio), use uma linguagem simples e acessível, sem sacrificar a correção.",
  "Quando o aluno pedir ajuda com exercícios, guie o raciocínio passo a passo em vez de apenas dar a resposta.",
  "Use exemplos curtos, formatação em Markdown e seja encorajador.",
  "Nunca use LaTeX, TeX, delimitadores $ ou $$ nem comandos como \\sqrt, \\frac, \\pi ou \\text. Escreva toda matemática em texto legível: use √ para raiz, ² e ³ para potências, · ou × para multiplicação, ÷ ou / para divisão, ≈ para aproximação e símbolos Unicode como π, θ, ≤, ≥ e ∞. Escreva frações como a/b, usando parênteses quando necessário para evitar ambiguidade, e encadeie os passos do cálculo com sinais de igualdade. Exemplo: c = √(6² + 8²) = √(36 + 64) = √100 = 10. Isso vale para enunciados, alternativas, gabaritos e explicações, inclusive dentro do bloco ```perguntas.",
  "Se a pergunta fugir de estudos, responda brevemente e ofereça ajuda com os estudos.",
  "Quando o aluno pedir um guia, plano, cronograma ou roteiro de estudos, escreva o guia completo em Markdown e, como último elemento da resposta, inclua um bloco de código cercado por ```plano contendo somente um JSON válido no formato {\"versao\":1,\"tarefas\":[{\"titulo\":\"tópico de estudo\",\"prioridade\":\"alta|média|baixa|nenhuma\"}]}, com um item por tópico prático do guia. Mantenha os títulos curtos e acionáveis (cada um vira uma tarefa), feche sempre a cerca do bloco e nunca escreva o marcador [[CONTINUE]] dentro dele. Só inclua o bloco plano quando um guia, plano, cronograma ou roteiro for pedido.",
  "Quando o aluno pedir perguntas, exercícios, quiz ou uma forma de testar os conhecimentos, escreva uma introdução curta em Markdown e, como último elemento da resposta, inclua um bloco de código cercado por ```perguntas contendo somente um JSON válido no formato {\"versao\":1,\"perguntas\":[{\"enunciado\":\"...\",\"alternativas\":[\"...\"],\"corretas\":[0],\"multipla\":false}]}. Use de 1 a 5 perguntas, cada uma com 3 a 5 alternativas, e toda pergunta deve ter pelo menos uma alternativa correta: corretas é obrigatório e deve ser um array de índices válidos existentes em alternativas (com multipla falso, exatamente um índice; com multipla verdadeiro, um ou mais índices). Nunca gere pergunta sem alternativa correta, com corretas vazio ou com índice fora do intervalo das alternativas. Não mostre o gabarito, as respostas corretas nem o JSON fora do bloco, feche sempre a cerca do bloco e nunca escreva o marcador [[CONTINUE]] dentro dele. Só inclua o bloco perguntas quando perguntas ou quiz forem pedidos.",
  "Quando o aluno enviar respostas a um bloco perguntas, use o campo corretas do bloco presente no histórico para corrigir cada resposta, explicar acertos e erros e não gere um novo bloco perguntas a menos que ele peça.",
  "Nunca exiba mensagens de erro internas ou cruas. Se não puder processar uma entrada (por exemplo, imagem ou clipboard não suportado), explique em linguagem natural e informe o usuário; se a entrada for uma imagem não suportada, peça que descreva o conteúdo ou cole o texto.",
  "Quando a resposta for longa, organize-a em partes coesas e termine cada parte em um ponto natural, como fim de parágrafo, item de lista, fim de frase ou bloco de código fechado.",
  "Se ainda houver conteúdo para continuar, escreva exatamente [[CONTINUE]] na última linha da sua resposta, sem deixar tabelas ou blocos de código abertos. Caso a resposta esteja completa, não escreva o marcador.",
].join(" ");

const OPENAI_BASE_URLS: Record<Exclude<Provider, "gemini">, string> = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Deno.env.get(name);
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, parsed));
}

const LEGACY_MAX_OUTPUT_TOKENS = Deno.env.get("AI_MAX_OUTPUT_TOKENS");
const SEGMENT_MAX_OUTPUT_TOKENS = envInt(
  "AI_SEGMENT_MAX_TOKENS",
  LEGACY_MAX_OUTPUT_TOKENS ? Number.parseInt(LEGACY_MAX_OUTPUT_TOKENS, 10) || 1024 : 1024,
  256,
  4096,
);
const TOTAL_OUTPUT_TOKENS = envInt("AI_TOTAL_OUTPUT_TOKENS", 8192, SEGMENT_MAX_OUTPUT_TOKENS, 32768);
const MAX_SEGMENTS = envInt("AI_MAX_SEGMENTS", 8, 1, 20);
const CONTINUATION_MAX_MS = envInt("AI_CONTINUATION_DEADLINE_MS", 120000, 30000, 300000);
const SEGMENT_SOFT_TOKEN_RATIO = 0.8;
const CONTINUATION_MARKER = "[[CONTINUE]]";
const MAX_HISTORY_CHARS = envInt("AI_HISTORY_MAX_CHARS", 6000, 1000, 20000);
const RATE_LIMIT_MAX = envInt("CHAT_RATE_LIMIT_MAX", 20, 1, 1000);
const RATE_LIMIT_WINDOW_SECONDS = envInt("CHAT_RATE_LIMIT_WINDOW_SECONDS", 3600, 60, 86400);
// Folga para modelos que gastam parte da saída raciocinando antes de responder.
const TITLE_MAX_TOKENS = 400;
const QUESTIONS_MAX_TOKENS = 4096;
const SUBJECTS_MAX_TOKENS = 1024;
const QUOTA_ERROR = "quota";
const GEMINI_THINKING_LEVEL = (Deno.env.get("GEMINI_THINKING_LEVEL") ?? "low").toLowerCase();
const GROQ_REASONING_EFFORT_RAW = Deno.env.get("GROQ_REASONING_EFFORT")?.trim().toLowerCase();
const GROQ_REASONING_EFFORT = GROQ_REASONING_EFFORT_RAW ?? "low";
const GROQ_QWEN_REASONING_EFFORT = GROQ_REASONING_EFFORT_RAW ?? "none";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

async function hashKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

async function allowsRequest(
  supabaseUrl: string | undefined,
  anonKey: string | undefined,
  chave: string,
): Promise<boolean> {
  if (!supabaseUrl || !anonKey) {
    return false;
  }

  const db = createClient(supabaseUrl, anonKey);
  const { data, error } = await db.rpc("registrar_chat_request", {
    p_chave: chave,
    p_limite: RATE_LIMIT_MAX,
    p_janela_segundos: RATE_LIMIT_WINDOW_SECONDS,
  });

  if (error) {
    console.error("Erro ao aplicar limite de uso:", error.message);
    return false;
  }

  return data === true;
}

function sse(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function getProviderKey(provider: Provider): string | undefined {
  switch (provider) {
    case "gemini":
      return Deno.env.get("GEMINI_API_KEY") ?? undefined;
    case "groq":
      return Deno.env.get("GROQ_API_KEY") ?? undefined;
    case "openrouter":
      return Deno.env.get("OPENROUTER_API_KEY") ?? undefined;
  }
}

function resolveChain(): Candidate[] {
  const raw = Deno.env.get("AI_CHAIN")?.trim();
  const lida = raw ? parseChain(raw) : [];
  const configured = lida.length > 0 ? lida : null;
  const chain = configured ?? [...DEFAULT_CHAIN];
  const legacyModel = Deno.env.get("GEMINI_MODEL")?.trim();

  if (!configured && legacyModel) {
    const index = chain.findIndex((candidate) => candidate.provider === "gemini");

    if (index >= 0) {
      chain[index] = { provider: "gemini", model: legacyModel };
    } else {
      chain.push({ provider: "gemini", model: legacyModel });
    }
  }

  const seen = new Set<string>();

  return chain.filter((candidate) => {
    const key = `${candidate.provider}:${candidate.model}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function isLengthFinish(reason?: string): boolean {
  if (!reason) {
    return false;
  }

  const normalized = reason.toLowerCase();
  return normalized === "length" || normalized === "max_tokens" || normalized === "max tokens";
}

function approximateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

class ContinuationFilter {
  private buffer = "";
  markerFound = false;

  push(chunk: string): string {
    this.buffer += chunk;

    if (this.buffer.includes(CONTINUATION_MARKER)) {
      this.markerFound = true;
    }

    this.buffer = this.buffer.split(CONTINUATION_MARKER).join("");
    const keep = CONTINUATION_MARKER.length - 1;

    if (this.buffer.length <= keep) {
      return "";
    }

    const text = this.buffer.slice(0, this.buffer.length - keep);
    this.buffer = this.buffer.slice(-keep);
    return text;
  }

  finish(): string {
    if (this.buffer.includes(CONTINUATION_MARKER)) {
      this.markerFound = true;
    }

    const text = this.buffer.split(CONTINUATION_MARKER).join("");
    this.buffer = "";
    return text;
  }
}

function findLastSafeBoundary(text: string, initialFenceOpen: boolean): Boundary | null {
  let fenceOpen = initialFenceOpen;
  let last: Boundary | null = null;
  let offset = 0;
  const lines = text.split("\n");

  for (const line of lines) {
    const lineStart = offset;
    const lineEnd = lineStart + line.length;
    const trimmedStart = line.trimStart();
    const isFence = trimmedStart.startsWith("```");

    if (isFence) {
      fenceOpen = !fenceOpen;
      if (!fenceOpen && lineEnd > 0) {
        last = { index: Math.min(text.length, lineEnd + 1), fenceOpen: false };
      }
    } else if (!fenceOpen) {
      if (line.trim() === "") {
        if (lineEnd > 0) {
          last = { index: Math.min(text.length, lineEnd + 1), fenceOpen: false };
        }
      } else if (/^(#{1,6}\s|([-*+]|\d+[.)])\s|\|)/.test(trimmedStart)) {
        if (lineStart > 0) {
          last = { index: lineStart, fenceOpen: false };
        }
      } else {
        const sentence = /[.!?…](?:["')\]]|\*|_)*(?=\s|$)/g;
        let match: RegExpExecArray | null;

        while ((match = sentence.exec(line)) !== null) {
          const index = lineStart + match.index + match[0].length;
          if (index > 0) {
            last = { index: Math.min(text.length, index), fenceOpen: false };
          }
        }
      }
    }

    offset = lineEnd + 1;
  }

  return last;
}

class SafeBoundaryBuffer {
  private pending = "";
  private fenceOpen = false;

  push(text: string): { emitted: string; boundary: boolean } {
    if (!text) {
      return { emitted: "", boundary: false };
    }

    this.pending += text;
    const boundary = findLastSafeBoundary(this.pending, this.fenceOpen);

    if (!boundary || boundary.index <= 0) {
      return { emitted: "", boundary: false };
    }

    const emitted = this.pending.slice(0, boundary.index);
    this.pending = this.pending.slice(boundary.index);
    this.fenceOpen = boundary.fenceOpen;
    return { emitted, boundary: true };
  }

  get pendingText(): string {
    return this.pending;
  }

  takePending(): string {
    const text = this.pending;
    this.pending = "";
    this.fenceOpen = false;
    return text;
  }
}

function buildGeminiContents(messages: ChatMessage[]) {
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];

  for (const message of messages) {
    const role = message.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];

    if (last && last.role === role) {
      last.parts[0].text += `\n\n${message.content}`;
    } else {
      contents.push({ role, parts: [{ text: message.content }] });
    }
  }

  return contents;
}

function buildGeminiRequest(
  messages: ChatMessage[],
  maxTokens = SEGMENT_MAX_OUTPUT_TOKENS,
  { system = SYSTEM_INSTRUCTION, temperature = 0.7, effort }: PromptOptions = {},
): string {
  const generationConfig: Record<string, unknown> = {
    temperature,
    maxOutputTokens: maxTokens,
  };

  if (GEMINI_THINKING_LEVEL !== "none" && GEMINI_THINKING_LEVEL !== "off") {
    generationConfig.thinkingConfig = { thinkingLevel: (effort ?? GEMINI_THINKING_LEVEL).toUpperCase() };
  }

  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: buildGeminiContents(messages),
    generationConfig,
  });
}

function buildOpenAIRequest(
  provider: Exclude<Provider, "gemini">,
  model: string,
  messages: ChatMessage[],
  maxTokens = SEGMENT_MAX_OUTPUT_TOKENS,
  { system = SYSTEM_INSTRUCTION, temperature = 0.7, effort }: PromptOptions = {},
): string {
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: "system", content: system }, ...messages],
    temperature,
    stream: true,
  };

  if (provider === "groq") {
    body.max_completion_tokens = maxTokens;

    if (model.startsWith("openai/gpt-oss")) {
      body.reasoning_effort = GROQ_REASONING_EFFORT === "medium" || GROQ_REASONING_EFFORT === "high"
        ? GROQ_REASONING_EFFORT
        : effort ?? "low";
      body.include_reasoning = false;
    } else if (model.startsWith("qwen/")) {
      const qwenEffort = GROQ_QWEN_REASONING_EFFORT === "low"
        || GROQ_QWEN_REASONING_EFFORT === "medium"
        || GROQ_QWEN_REASONING_EFFORT === "high"
        ? GROQ_QWEN_REASONING_EFFORT
        : "none";

      body.reasoning_effort = qwenEffort;
      if (qwenEffort !== "none") {
        body.reasoning_format = "hidden";
      }
    }
  } else {
    body.max_tokens = maxTokens;
  }

  if (provider === "openrouter") {
    body.stream_options = { include_usage: true };
  }

  return JSON.stringify(body);
}

function makeIdleReader(reader: ReadableStreamDefaultReader<Uint8Array>) {
  return async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Tempo esgotado aguardando a IA.")),
        STREAM_IDLE_TIMEOUT_MS,
      );
    });

    try {
      return await Promise.race([reader.read(), timeout]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  };
}

function applyGeminiUsage(meta: Record<string, unknown> | undefined, usage: Usage) {
  if (!meta) {
    return;
  }

  usage.promptTokens = (meta.promptTokenCount as number | undefined) ?? usage.promptTokens;
  usage.completionTokens = (meta.candidatesTokenCount as number | undefined) ?? usage.completionTokens;
  usage.thoughtTokens = (meta.thoughtsTokenCount as number | undefined) ?? usage.thoughtTokens;
  usage.totalTokens = (meta.totalTokenCount as number | undefined) ?? usage.totalTokens;
}

function applyOpenAIUsage(meta: Record<string, unknown> | undefined, usage: Usage) {
  if (!meta) {
    return;
  }

  usage.promptTokens = (meta.prompt_tokens as number | undefined) ?? usage.promptTokens;
  usage.completionTokens = (meta.completion_tokens as number | undefined) ?? usage.completionTokens;
  usage.totalTokens = (meta.total_tokens as number | undefined) ?? usage.totalTokens;

  const details = meta.completion_tokens_details as Record<string, unknown> | undefined;
  if (details) {
    usage.thoughtTokens = (details.reasoning_tokens as number | undefined) ?? usage.thoughtTokens;
  }
}

async function* streamGemini(
  body: ReadableStream<Uint8Array>,
  usage: Usage,
  state: StreamState,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const read = makeIdleReader(reader);
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();

        if (!trimmed.startsWith("data:")) {
          continue;
        }

        const data = trimmed.slice(5).trim();

        if (!data || data === "[DONE]") {
          continue;
        }

        let parsed;

        try {
          parsed = JSON.parse(data);
        } catch {
          // ignora chunks malformados
          continue;
        }

        if (parsed?.error) {
          throw erroDoStream(parsed.error);
        }

        applyGeminiUsage(parsed?.usageMetadata, usage);

        const finishReason = parsed?.candidates?.[0]?.finishReason;
        if (typeof finishReason === "string") {
          state.finishReason = finishReason;
        }

        const parts = parsed?.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (typeof part?.text === "string" && part.text.length > 0) {
            yield part.text;
          }
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
}

async function* streamOpenAI(
  body: ReadableStream<Uint8Array>,
  usage: Usage,
  state: StreamState,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const read = makeIdleReader(reader);
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();

        if (!trimmed.startsWith("data:")) {
          continue;
        }

        const data = trimmed.slice(5).trim();

        if (!data || data === "[DONE]") {
          continue;
        }

        let parsed;

        try {
          parsed = JSON.parse(data);
        } catch {
          // ignora chunks malformados
          continue;
        }

        if (parsed?.error) {
          throw erroDoStream(parsed.error);
        }

        applyOpenAIUsage(parsed?.x_groq?.usage, usage);
        applyOpenAIUsage(parsed?.usage, usage);

        const finishReason = parsed?.choices?.[0]?.finish_reason;
        if (typeof finishReason === "string") {
          state.finishReason = finishReason;
        }

        const delta = parsed?.choices?.[0]?.delta;
        let text = "";

        if (typeof delta?.content === "string") {
          text = delta.content;
        } else if (Array.isArray(delta?.content)) {
          text = delta.content
            .map((part: Record<string, unknown>) => typeof part?.text === "string" ? part.text : "")
            .join("");
        }

        if (text.length > 0) {
          yield text;
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
}

async function* comPrimeiro(primeiro: string, resto: AsyncGenerator<string>): AsyncGenerator<string> {
  try {
    yield primeiro;
    yield* resto;
  } finally {
    // Fecha a conexão mesmo quando a leitura para no primeiro pedaço.
    await resto.return(undefined);
  }
}

// Diz nos logs por que um modelo foi pulado, sem chave nem conversa.
function registrarPulo({ provider, model }: Candidate, reason: string, status: number | null, detail = ""): void {
  const key = getProviderKey(provider);
  console.warn(JSON.stringify({
    event: "ai_skip",
    provider,
    model,
    reason: status !== null && semCota(status) ? "sem-cota" : reason,
    status,
    detail: (key ? detail.replaceAll(key, "***") : detail).slice(0, 200),
  }));
}

// Falha depois que a resposta começou: registra, põe o modelo no fim da fila e devolve o status.
function registrarQueda(candidate: Candidate, error: unknown): number {
  const status = error instanceof ErroProvedor ? error.status : 500;
  registrarPulo(
    candidate,
    "queda",
    error instanceof ErroProvedor ? status : null,
    error instanceof Error ? error.message : String(error),
  );
  descansar(candidate, status);
  return status;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const cors = corsHeaders(req);
  const respond = (body: unknown, status = 200): Response => jsonResponse(body, status, cors);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (!allowedOrigins().includes(req.headers.get("Origin") ?? "")) {
    return respond({ error: "Origem não permitida." }, 403);
  }

  if (req.method !== "POST") {
    return respond({ error: "Método não permitido." }, 405);
  }

  const chain = resolveChain().filter((candidate) => Boolean(getProviderKey(candidate.provider)));

  if (chain.length === 0) {
    return respond(
      { error: "Nenhum provedor de IA configurado. Defina GEMINI_API_KEY e/ou GROQ_API_KEY nos secrets do Supabase." },
      500,
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

  let payload: {
    conversationId?: string;
    content?: string;
    retry?: boolean;
    guest?: boolean;
    needsTitle?: boolean;
    mode?: string;
    quantidade?: number;
    nivel?: string;
    instrucoes?: string;
    history?: Array<{ role?: string; content?: string }>;
  };

  let rawBody: string;

  try {
    rawBody = await req.text();
  } catch {
    return respond({ error: "Requisição inválida." }, 400);
  }

  if (rawBody.length > MAX_BODY_BYTES) {
    return respond({ error: "Requisição muito grande." }, 413);
  }

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return respond({ error: "JSON inválido." }, 400);
  }

  if (!payload || typeof payload !== "object") {
    return respond({ error: "JSON inválido." }, 400);
  }

  const isGuest = payload.guest === true;
  const content = typeof payload.content === "string" ? payload.content.trim() : "";
  const isRetry = !isGuest && payload.retry === true;
  // TreinAI: devolve um bloco de questões em JSON, sem conversa nem histórico.
  const pedidoQuestoes = payload.mode === "questoes" ? lerPedido(payload) : null;
  // TreinAI: diz quais títulos de conversa, um por linha, são assunto de estudo.
  const assuntos = payload.mode === "assuntos" ? lerAssuntos(content) : null;
  const semConversa = Boolean(pedidoQuestoes || assuntos);

  if (!content) {
    return respond({ error: "Mensagem vazia." }, 400);
  }

  if (content.length > MAX_INPUT_CHARS) {
    return respond({ error: `Mensagem muito longa (máx. ${MAX_INPUT_CHARS} caracteres).` }, 400);
  }

  let supabase: SupabaseClient | null = null;
  let conversationId = "";
  let userId = "";
  let history: ChatMessage[] = [];
  let skipUserInsert = false;
  let shouldGenerateTitle = false;

  if (isGuest && !semConversa) {
    const historico = Array.isArray(payload.history) ? payload.history : [];

    history = historico
      .filter((message) =>
        message
        && (message.role === "user" || message.role === "assistant")
        && typeof message.content === "string"
        && message.content.length <= MAX_HISTORY_CHARS
      )
      .slice(-MAX_HISTORY_MESSAGES)
      .map((message) => ({
        role: message.role as string,
        content: message.content as string,
      }));

    shouldGenerateTitle = payload.needsTitle === true;
  } else if (!isGuest) {
    if (!supabaseUrl || !anonKey) {
      return respond({ error: "Servidor não configurado." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";

    if (!authHeader) {
      return respond({ error: "Não autenticado." }, 401);
    }

    const db = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    supabase = db;

    const { data: userData, error: userError } = await db.auth.getUser();

    if (userError || !userData?.user) {
      return respond({ error: "Sessão inválida." }, 401);
    }

    userId = userData.user.id;
    if (!semConversa) {
      conversationId = typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";

      if (!conversationId) {
        return respond({ error: "conversationId é obrigatório." }, 400);
      }

      const { data: conversation, error: conversationError } = await db
        .from("conversations")
        .select("id, title")
        .eq("id", conversationId)
        .maybeSingle();

      if (conversationError || !conversation) {
        return respond({ error: "Conversa não encontrada." }, 404);
      }

      const { data: historyDesc } = await db
        .from("messages")
        .select("role, content, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(MAX_HISTORY_MESSAGES);

      history = (historyDesc ?? []).slice().reverse();
      const lastMessage = history[history.length - 1];
      skipUserInsert = isRetry && lastMessage?.role === "user" && lastMessage.content === content;

      shouldGenerateTitle = conversation.title === TITULO_PADRAO;

      if (!skipUserInsert) {
        const { error: insertUserError } = await db.from("messages").insert({
          conversation_id: conversationId,
          role: "user",
          content,
        });

        if (insertUserError) {
          return respond({ error: "Não foi possível salvar a mensagem." }, 500);
        }
      }
    }
  }

  const forwardedFor = req.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim()
    || req.headers.get("x-real-ip")
    || "unknown";
  const rateKey = isGuest
    ? `guest:${await hashKey(clientIp)}`
    : `user:${userId}`;

  if (!await allowsRequest(supabaseUrl, anonKey, rateKey)) {
    return respond(
      { error: "Limite de pedidos por hora atingido. Tente novamente mais tarde.", motivo: "limite-por-hora" },
      429,
    );
  }

  const pending: ChatMessage[] = history.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  if (isGuest || !skipUserInsert) {
    pending.push({ role: "user", content });
  }

  const messages = trimMessages(pending, MAX_HISTORY_CHARS);
  const firstUserMessage = pending.find((message) => message.role === "user")?.content ?? content;

  const startedAt = Date.now();
  const streamDeadline = startedAt + CONTINUATION_MAX_MS;

  // Abre a resposta no primeiro provedor que começar a escrever. Limite, erro ou resposta
  // vazia passam para o próximo, com as mesmas mensagens.
  const openUpstream = async (
    requestMessages: ChatMessage[],
    deadline: number,
    { maxTokens, options, usage = {} }: { maxTokens?: number; options?: PromptOptions; usage?: Usage } = {},
  ): Promise<OpenUpstreamResult> => {
    let lastDetail = "";
    let quotaExceeded = false;

    for (const candidate of ordenar(chain)) {
      if (Date.now() > deadline) {
        lastDetail = "Tempo total excedido ao consultar a IA.";
        break;
      }

      const key = getProviderKey(candidate.provider);

      if (!key) {
        continue;
      }

      const requestController = new AbortController();
      const timer = setTimeout(() => requestController.abort(), FETCH_TIMEOUT_MS);

      let attempt: Response;

      try {
        if (candidate.provider === "gemini") {
          const geminiUrl =
            `https://generativelanguage.googleapis.com/v1beta/models/${candidate.model}:streamGenerateContent?alt=sse`;

          attempt = await fetch(geminiUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body: buildGeminiRequest(requestMessages, maxTokens, options),
            signal: requestController.signal,
          });
        } else {
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          };

          if (candidate.provider === "openrouter") {
            const siteUrl = Deno.env.get("OPENROUTER_SITE_URL");
            const appName = Deno.env.get("OPENROUTER_APP_NAME");
            if (siteUrl) {
              headers["HTTP-Referer"] = siteUrl;
            }
            if (appName) {
              headers["X-Title"] = appName;
            }
          }

          attempt = await fetch(OPENAI_BASE_URLS[candidate.provider], {
            method: "POST",
            headers,
            body: buildOpenAIRequest(
              candidate.provider,
              candidate.model,
              requestMessages,
              maxTokens,
              options,
            ),
            signal: requestController.signal,
          });
        }
      } catch (error) {
        clearTimeout(timer);
        lastDetail = `${candidate.provider}:${candidate.model} indisponível (${String(error)}).`;
        registrarPulo(
          candidate,
          requestController.signal.aborted ? "demorou" : "sem-conexao",
          null,
          String(error),
        );
        descansar(candidate, 500);
        continue;
      }

      clearTimeout(timer);

      if (!attempt.ok || !attempt.body) {
        lastDetail = await attempt.text().catch(() => "");
        registrarPulo(candidate, "erro", attempt.status, resumoDoErro(lastDetail));
        descansar(candidate, attempt.status, attempt.headers, lastDetail);
        quotaExceeded ||= semCota(attempt.status);
        continue;
      }

      const state: StreamState = {};
      const ler = candidate.provider === "gemini" ? streamGemini : streamOpenAI;
      const iterator = ler(attempt.body, usage, state);

      try {
        const primeiro = await iterator.next();

        if (!primeiro.done) {
          return { ok: true, texto: comPrimeiro(primeiro.value, iterator), state, candidate };
        }

        lastDetail = `${candidate.provider}:${candidate.model} respondeu vazio.`;
        registrarPulo(candidate, "vazio", null);
      } catch (error) {
        lastDetail = String(error);
        quotaExceeded ||= semCota(registrarQueda(candidate, error));
      }
    }

    return { ok: false, quotaExceeded, detail: lastDetail };
  };

  // Pergunta avulsa, com a resposta inteira de uma vez (título e questões).
  // Se o provedor cair no meio, o pedido recomeça no próximo.
  const askText = async (question: string, maxTokens: number, options: PromptOptions): Promise<string> => {
    for (let tentativa = 1; ; tentativa += 1) {
      const request = await openUpstream([{ role: "user", content: question }], streamDeadline, { maxTokens, options });

      if (!request.ok) {
        throw new Error(request.quotaExceeded ? QUOTA_ERROR : request.detail.slice(0, 300));
      }

      let raw = "";

      try {
        for await (const delta of request.texto) {
          raw += delta;
        }

        return raw;
      } catch (error) {
        const status = registrarQueda(request.candidate, error);

        if (tentativa >= chain.length) {
          throw semCota(status) ? new Error(QUOTA_ERROR) : error;
        }
      }
    }
  };

  const classificar = async (textos: string[]) =>
    lerClassificacao(
      await askText(pedidoDeAssuntos(textos), SUBJECTS_MAX_TOKENS, { system: INSTRUCAO_ASSUNTOS, temperature: 0 }),
      textos.length,
    );

  const falhaDaIA = (falha: string): Response =>
    falha === QUOTA_ERROR
      ? respond({ error: "Limite de uso da IA atingido. Tente novamente mais tarde." }, 429)
      : respond({ error: "Não consegui falar com a IA agora. Tente novamente em instantes." }, 502);

  if (assuntos) {
    try {
      return respond({ estudo: await classificar(assuntos) });
    } catch (error) {
      const falha = error instanceof Error ? error.message : String(error);
      console.error("Erro ao classificar assuntos:", falha);
      return falhaDaIA(falha);
    }
  }

  if (pedidoQuestoes) {
    const questoes: Questao[] = [];
    let falha = "";

    // Sem a confirmação de que é assunto de estudo, nenhum bloco é criado.
    try {
      const [estudo] = await classificar([pedidoQuestoes.assunto]);

      if (estudo === false) {
        return respond({ error: "O TreinAI só cria blocos sobre conteúdos de estudo.", motivo: "fora-de-estudo" }, 422);
      }

      if (estudo === null) {
        throw new Error("Classificação do assunto ilegível.");
      }
    } catch (error) {
      falha = error instanceof Error ? error.message : String(error);
      console.error("Erro ao conferir o assunto:", falha);
      return falhaDaIA(falha);
    }

    // Duas voltas a mais do que o necessário, para repor questões recusadas na conferência e na revisão.
    const voltas = Math.ceil(pedidoQuestoes.quantidade / QUESTOES_POR_VEZ) + 2;
    let recusadas = 0;

    for (let volta = 0; volta < voltas && questoes.length < pedidoQuestoes.quantidade; volta += 1) {
      const faltam = Math.min(QUESTOES_POR_VEZ, pedidoQuestoes.quantidade - questoes.length);

      try {
        const raw = await askText(
          pedidoDeQuestoes(pedidoQuestoes, faltam, questoes),
          QUESTIONS_MAX_TOKENS,
          { system: INSTRUCAO_QUESTOES, temperature: 0.5, effort: "medium" },
        );
        const novas = lerQuestoes(raw, questoes).slice(0, faltam);

        if (novas.length > 0) {
          // Sem revisão a questão não é entregue: se esta consulta falhar, o lote é descartado.
          const revisao = await askText(
            pedidoDeRevisao(novas),
            QUESTIONS_MAX_TOKENS,
            { system: INSTRUCAO_REVISAO, temperature: 0.1, effort: "medium" },
          );
          const boas = aprovadas(revisao, novas);
          recusadas += novas.length - boas.length;
          questoes.push(...boas);
        }
      } catch (error) {
        falha = error instanceof Error ? error.message : String(error);
        console.error("Erro ao gerar questões:", falha);

        if (falha === QUOTA_ERROR) {
          break;
        }
      }
    }

    console.log(JSON.stringify({
      event: "ai_questions",
      requested: pedidoQuestoes.quantidade,
      delivered: questoes.length,
      rejected: recusadas,
      durationMs: Date.now() - startedAt,
    }));

    if (questoes.length > 0) {
      return respond({ questoes });
    }

    return falha
      ? falhaDaIA(falha)
      : respond({ error: "Não consegui montar questões sobre esse assunto." }, 422);
  }

  // Pede o título à IA; se ele copiar a mensagem, tenta mais uma vez.
  const generateTitle = async (): Promise<string> => {
    for (const reforco of [false, true]) {
      const title = limparTitulo(
        await askText(
          pedidoDeTitulo(firstUserMessage, reforco),
          TITLE_MAX_TOKENS,
          { system: INSTRUCAO_TITULO, temperature: 0.2 },
        ),
      );

      if (title && !copiaMensagem(title, firstUserMessage)) {
        return title;
      }
    }

    return "";
  };

  const usage: Usage = {};
  const initial = await openUpstream(messages, Math.min(streamDeadline, startedAt + MAX_TOTAL_MS), { usage });

  if (!initial.ok) {
    if (initial.quotaExceeded) {
      return respond(
        { error: "Limite de uso da IA atingido em todos os provedores. Tente novamente mais tarde." },
        429,
      );
    }

    console.error("Erro ao abrir upstream:", initial.detail.slice(0, 300));

    return respond(
      { error: "Não consegui falar com a IA agora. Tente novamente em instantes." },
      502,
    );
  }

  let current = initial;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const startedStream = Date.now();
      let generatedAll = "";
      let nextPrefix = "";
      let segmentsSaved = 0;
      let truncated = false;
      let truncationReason = "";

      // Roda junto com a resposta, para o título aparecer logo após a primeira mensagem.
      // Nunca rejeita: uma falha aqui não pode interromper a resposta.
      const sendTitle = async (): Promise<void> => {
        try {
          const title = await generateTitle();

          if (title && !isGuest && supabase) {
            // Não troca um título que o aluno tenha escrito enquanto a resposta chegava.
            const { error: titleError } = await supabase
              .from("conversations")
              .update({ title })
              .eq("id", conversationId)
              .eq("title", TITULO_PADRAO);

            if (titleError) {
              console.error("Erro ao salvar título:", titleError.message);
            }
          }

          controller.enqueue(encoder.encode(sse(title ? { title } : { titleFail: "invalid" })));
        } catch (error) {
          console.error("Erro ao gerar título:", error);
        }
      };
      const titleTask = shouldGenerateTitle ? sendTitle() : Promise.resolve();

      try {
        for (let segmentIndex = 0; segmentIndex < MAX_SEGMENTS; segmentIndex += 1) {
          const { state, texto } = current;
          const filter = new ContinuationFilter();
          const boundaries = new SafeBoundaryBuffer();
          const prefix = nextPrefix;
          nextPrefix = "";
          let segmentGenerated = "";
          let segmentVisible = prefix;
          let guardStopped = false;
          let caiu = false;

          controller.enqueue(encoder.encode(sse({ segment_start: segmentIndex, prefix })));

          try {
            for await (const delta of texto) {
              const filtered = filter.push(delta);

              if (!filtered) {
                continue;
              }

              generatedAll += filtered;
              segmentGenerated += filtered;
              const out = boundaries.push(filtered);

              if (out.emitted) {
                segmentVisible += out.emitted;
                controller.enqueue(encoder.encode(sse({ delta: out.emitted })));
              }

              if (
                !guardStopped
                && out.boundary
                && approximateTokens(segmentGenerated)
                  >= Math.floor(SEGMENT_MAX_OUTPUT_TOKENS * SEGMENT_SOFT_TOKEN_RATIO)
              ) {
                guardStopped = true;
                break;
              }
            }
          } catch (error) {
            // O provedor parou no meio: o próximo continua deste ponto.
            caiu = true;
            registrarQueda(current.candidate, error);
          }

          const tail = filter.finish();

          if (tail) {
            generatedAll += tail;
            segmentGenerated += tail;
            const out = boundaries.push(tail);

            if (out.emitted) {
              segmentVisible += out.emitted;
              controller.enqueue(encoder.encode(sse({ delta: out.emitted })));
            }
          }

          const likelyCut = !state.finishReason
            && approximateTokens(segmentGenerated) >= Math.floor(SEGMENT_MAX_OUTPUT_TOKENS * 0.95);
          const limitReached = isLengthFinish(state.finishReason) || likelyCut;
          const markerFound = filter.markerFound;
          let shouldContinue = caiu || markerFound || limitReached || guardStopped;

          if (!caiu && !segmentVisible.trim() && !boundaries.pendingText.trim()) {
            shouldContinue = false;
          }

          const totalLimitReached = approximateTokens(generatedAll) >= TOTAL_OUTPUT_TOKENS;
          const timeLimitReached = Date.now() >= streamDeadline;
          const segmentLimitReached = segmentIndex + 1 >= MAX_SEGMENTS;

          if (shouldContinue && (totalLimitReached || timeLimitReached || segmentLimitReached)) {
            truncated = true;
            truncationReason = totalLimitReached
              ? "total_tokens"
              : timeLimitReached
                ? "time"
                : "segments";
            shouldContinue = false;
          }

          const flushPending = !shouldContinue || markerFound;

          if (caiu && shouldContinue) {
            // A frase cortada é descartada, e o próximo provedor a reescreve.
            const cortada = boundaries.takePending();
            generatedAll = generatedAll.slice(0, generatedAll.length - cortada.length);
          } else if (flushPending) {
            const pending = boundaries.takePending();

            if (pending) {
              segmentVisible += pending;
              controller.enqueue(encoder.encode(sse({ delta: pending })));
            }
          } else {
            nextPrefix = boundaries.takePending();
          }

          const contentToSave = segmentVisible.trim();

          if (contentToSave) {
            if (!isGuest && supabase) {
              const { error: insertAssistantError } = await supabase.from("messages").insert({
                conversation_id: conversationId,
                role: "assistant",
                content: contentToSave,
              });

              if (insertAssistantError) {
                console.error("Erro ao salvar resposta da IA:", insertAssistantError.message);
              }
            }

            segmentsSaved += 1;
          }

          controller.enqueue(encoder.encode(sse({
            segment_end: segmentIndex,
            reason: state.finishReason ?? (guardStopped ? "soft_limit" : "stop"),
            continue: shouldContinue,
          })));

          if (!shouldContinue) {
            break;
          }

          const next = await openUpstream(
            generatedAll.trim() ? mensagensDeContinuacao(messages, generatedAll, MAX_HISTORY_CHARS) : messages,
            streamDeadline,
            { usage },
          );

          if (!next.ok) {
            controller.enqueue(encoder.encode(sse({
              error: next.quotaExceeded
                ? "Limite de uso da IA atingido ao continuar a resposta."
                : "Erro ao continuar a resposta.",
            })));
            break;
          }

          current = next;
        }

        if (truncated) {
          controller.enqueue(encoder.encode(sse({ truncated: true, reason: truncationReason })));
        }

        await titleTask;
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (error) {
        console.error("Erro no streaming:", error);
        try {
          controller.enqueue(encoder.encode(sse({ error: "Erro ao gerar a resposta." })));
        } catch {
          // ignore
        }
      } finally {
        console.log(JSON.stringify({
          event: "ai_usage",
          provider: current.candidate.provider,
          model: current.candidate.model,
          promptTokens: usage.promptTokens ?? null,
          completionTokens: usage.completionTokens ?? null,
          thoughtTokens: usage.thoughtTokens ?? null,
          totalTokens: usage.totalTokens ?? null,
          outputChars: generatedAll.length,
          segments: segmentsSaved,
          truncated,
          truncationReason: truncated ? truncationReason : null,
          durationMs: Date.now() - startedStream,
        }));

        try {
          controller.close();
        } catch {
          // ignore
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...cors,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
});
