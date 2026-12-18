// Envio da mensagem à função chat e leitura da resposta em streaming.

import { AUTH_ENABLED, CHAT_FUNCTION, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js";
import { state } from "./estado.js";

export function semTitulo(conversationId) {
  return state.conversations.find((c) => c.id === conversationId)?.title === "Nova conversa";
}

// Limites do histórico de visitante, alinhados à função chat
// (MAX_HISTORY_MESSAGES, MAX_INPUT_CHARS e MAX_BODY_BYTES, com folga no corpo).
export const MAX_MENSAGENS_HISTORICO = 20;
export const MAX_CARACTERES_MENSAGEM = 4000;
export const MAX_CARACTERES_CORPO = 30 * 1024;

// Mantém as mensagens mais recentes que cabem no orçamento do corpo em JSON.
export function limitarHistorico(historico, orcamento) {
  const recentes = [];
  let total = 0;

  for (const mensagem of historico.slice(-MAX_MENSAGENS_HISTORICO).reverse()) {
    const item = {
      role: mensagem.role,
      content: mensagem.content.slice(0, MAX_CARACTERES_MENSAGEM),
    };
    const tamanho = JSON.stringify(item).length + 1;

    if (total + tamanho > orcamento) {
      break;
    }

    recentes.unshift(item);
    total += tamanho;
  }

  return recentes;
}

export async function streamReply(conversationId, content, handlers = {}, isRetry = false) {
  const { onDelta, onSegmentStart, onSegmentEnd, onTruncated, onTitle } = handlers;
  const headers = {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
  };
  const body = { conversationId, content, retry: isRetry, needsTitle: semTitulo(conversationId) };

  if (AUTH_ENABLED) {
    headers.Authorization = `Bearer ${state.session.access_token}`;
  } else {
    const conversa = state.conversations.find((item) => item.id === conversationId);
    const historico = (conversa?.messages ?? []).map((mensagem) => ({
      role: mensagem.role,
      content: mensagem.content,
    }));
    const ultima = historico[historico.length - 1];

    if (ultima && ultima.role === "user" && ultima.content === content) {
      historico.pop();
    }

    body.guest = true;
    body.history = [];
    body.history = limitarHistorico(
      historico,
      MAX_CARACTERES_CORPO - JSON.stringify(body).length,
    );
  }

  const response = await fetch(`${SUPABASE_URL}/functions/v1/${CHAT_FUNCTION}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: state.abortController?.signal,
  });

  if (!response.ok) {
    let message = "Erro " + response.status;
    let motivo;
    try {
      const payload = await response.json();
      if (payload?.error) {
        message = payload.error;
        motivo = payload.motivo;
      }
    } catch {
      /* resposta sem JSON */
    }
    const error = new Error(message);
    error.status = response.status;
    error.motivo = motivo;
    throw error;
  }

  if (!response.body) {
    throw new Error("Resposta sem corpo.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";

    for (const event of events) {
      const line = event.trim();
      if (!line.startsWith("data:")) {
        continue;
      }

      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") {
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }

      if (parsed.error) {
        throw new Error(parsed.error);
      }

      if (typeof parsed.segment_start === "number") {
        if (onSegmentStart) {
          onSegmentStart(typeof parsed.prefix === "string" ? parsed.prefix : "");
        }
        continue;
      }

      if (typeof parsed.segment_end === "number") {
        if (onSegmentEnd) {
          onSegmentEnd({
            index: parsed.segment_end,
            reason: parsed.reason,
            continue: parsed.continue === true,
          });
        }
        continue;
      }

      if (parsed.truncated === true) {
        if (onTruncated) {
          onTruncated(typeof parsed.reason === "string" ? parsed.reason : "unknown");
        }
        continue;
      }

      if (typeof parsed.title === "string" && parsed.title) {
        if (onTitle) {
          onTitle(parsed.title);
        }
        continue;
      }

      if (typeof parsed.delta === "string") {
        if (onDelta) {
          onDelta(parsed.delta);
        }
      }
    }
  }
}
