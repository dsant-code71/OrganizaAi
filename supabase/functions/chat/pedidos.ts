// O que é enviado a cada provedor: instrução do ExplicAI e corpo do pedido.

import {
  GEMINI_THINKING_LEVEL,
  GROQ_QWEN_REASONING_EFFORT,
  GROQ_REASONING_EFFORT,
  SEGMENT_MAX_OUTPUT_TOKENS,
} from "./config.ts";
import { type ChatMessage } from "./contexto.ts";
import { type Provider } from "./provedores.ts";

// effort: força o nível de raciocínio, quando o padrão (baixo) não basta.
export type PromptOptions = { system?: string; temperature?: number; effort?: "medium" };

export const SYSTEM_INSTRUCTION = [
  "Você é o ExplicAI, o assistente de estudos da plataforma EstudAI, feito para estudantes.",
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

export function buildGeminiContents(messages: ChatMessage[]) {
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

export function buildGeminiRequest(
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

export function buildOpenAIRequest(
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
