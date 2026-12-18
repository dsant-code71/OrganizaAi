// Configuração da função: origens aceitas, limites e chaves, lidos das variáveis de ambiente.

import { type Candidate, DEFAULT_CHAIN, parseChain, type Provider } from "./provedores.ts";

export const DEFAULT_ALLOWED_ORIGINS = [
  "https://organizai-dsant.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:8765",
];

export function allowedOrigins(): string[] {
  const raw = Deno.env.get("ALLOWED_ORIGINS");

  if (!raw) {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  return raw.split(",").map((origin) => origin.trim()).filter(Boolean);
}

export const MAX_INPUT_CHARS = 4000;
export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_HISTORY_MESSAGES = 20;
export const FETCH_TIMEOUT_MS = 30000;
export const STREAM_IDLE_TIMEOUT_MS = 45000;
export const MAX_TOTAL_MS = 60000;

export const OPENAI_BASE_URLS: Record<Exclude<Provider, "gemini">, string> = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

export function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Deno.env.get(name);
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, parsed));
}

export const LEGACY_MAX_OUTPUT_TOKENS = Deno.env.get("AI_MAX_OUTPUT_TOKENS");
export const SEGMENT_MAX_OUTPUT_TOKENS = envInt(
  "AI_SEGMENT_MAX_TOKENS",
  LEGACY_MAX_OUTPUT_TOKENS ? Number.parseInt(LEGACY_MAX_OUTPUT_TOKENS, 10) || 1024 : 1024,
  256,
  4096,
);
export const TOTAL_OUTPUT_TOKENS = envInt("AI_TOTAL_OUTPUT_TOKENS", 8192, SEGMENT_MAX_OUTPUT_TOKENS, 32768);
export const MAX_SEGMENTS = envInt("AI_MAX_SEGMENTS", 8, 1, 20);
export const CONTINUATION_MAX_MS = envInt("AI_CONTINUATION_DEADLINE_MS", 120000, 30000, 300000);
export const SEGMENT_SOFT_TOKEN_RATIO = 0.8;
export const MAX_HISTORY_CHARS = envInt("AI_HISTORY_MAX_CHARS", 6000, 1000, 20000);
export const RATE_LIMIT_MAX = envInt("CHAT_RATE_LIMIT_MAX", 20, 1, 1000);
export const RATE_LIMIT_WINDOW_SECONDS = envInt("CHAT_RATE_LIMIT_WINDOW_SECONDS", 3600, 60, 86400);
// Folga para modelos que gastam parte da saída raciocinando antes de responder.
export const TITLE_MAX_TOKENS = 400;
export const QUESTIONS_MAX_TOKENS = 4096;
export const SUBJECTS_MAX_TOKENS = 1024;
export const QUOTA_ERROR = "quota";
export const GEMINI_THINKING_LEVEL = (Deno.env.get("GEMINI_THINKING_LEVEL") ?? "low").toLowerCase();
export const GROQ_REASONING_EFFORT_RAW = Deno.env.get("GROQ_REASONING_EFFORT")?.trim().toLowerCase();
export const GROQ_REASONING_EFFORT = GROQ_REASONING_EFFORT_RAW ?? "low";
export const GROQ_QWEN_REASONING_EFFORT = GROQ_REASONING_EFFORT_RAW ?? "none";

export function getProviderKey(provider: Provider): string | undefined {
  switch (provider) {
    case "gemini":
      return Deno.env.get("GEMINI_API_KEY") ?? undefined;
    case "groq":
      return Deno.env.get("GROQ_API_KEY") ?? undefined;
    case "openrouter":
      return Deno.env.get("OPENROUTER_API_KEY") ?? undefined;
  }
}

export function resolveChain(): Candidate[] {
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
