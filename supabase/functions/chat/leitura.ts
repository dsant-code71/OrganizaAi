// Leitura do streaming de cada provedor, contagem de tokens e registro de falhas.

import { getProviderKey, STREAM_IDLE_TIMEOUT_MS } from "./config.ts";
import { type Candidate, descansar, erroDoStream, ErroProvedor, semCota } from "./provedores.ts";

export type Usage = {
  promptTokens?: number;
  completionTokens?: number;
  thoughtTokens?: number;
  totalTokens?: number;
};

export type StreamState = { finishReason?: string };

export function makeIdleReader(reader: ReadableStreamDefaultReader<Uint8Array>) {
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

export function applyGeminiUsage(meta: Record<string, unknown> | undefined, usage: Usage) {
  if (!meta) {
    return;
  }

  usage.promptTokens = (meta.promptTokenCount as number | undefined) ?? usage.promptTokens;
  usage.completionTokens = (meta.candidatesTokenCount as number | undefined) ?? usage.completionTokens;
  usage.thoughtTokens = (meta.thoughtsTokenCount as number | undefined) ?? usage.thoughtTokens;
  usage.totalTokens = (meta.totalTokenCount as number | undefined) ?? usage.totalTokens;
}

export function applyOpenAIUsage(meta: Record<string, unknown> | undefined, usage: Usage) {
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

export async function* streamGemini(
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

export async function* streamOpenAI(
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

export async function* comPrimeiro(primeiro: string, resto: AsyncGenerator<string>): AsyncGenerator<string> {
  try {
    yield primeiro;
    yield* resto;
  } finally {
    // Fecha a conexão mesmo quando a leitura para no primeiro pedaço.
    await resto.return(undefined);
  }
}

// Diz nos logs por que um modelo foi pulado, sem chave nem conversa.
export function registrarPulo({ provider, model }: Candidate, reason: string, status: number | null, detail = ""): void {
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
export function registrarQueda(candidate: Candidate, error: unknown): number {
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
