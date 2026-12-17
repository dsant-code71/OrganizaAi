// O que cada provedor recebe da conversa. É igual para todos, para a troca não perder o assunto.
// Sem dependências do Deno, para ser testado com `npm test`.

export type ChatMessage = { role: string; content: string };

const MAX_POR_MENSAGEM = 4000;
// Um pedaço menor que isto não ajuda a entender a conversa.
const MIN_PEDACO = 200;
const OMITIDO = "(O começo da conversa foi omitido.)";

export const CONTINUE_INSTRUCTION =
  "Continue exatamente de onde a resposta anterior parou, sem repetir o conteúdo já escrito. Mantenha a mesma formatação em Markdown. Não escreva o marcador [[CONTINUE]] se a resposta estiver completa.";

// Mantém as mensagens mais recentes. A que não cabe inteira é encurtada, em vez de sumir.
export function trimMessages(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let resta = maxChars;

  for (let index = messages.length - 1; index >= 0 && resta >= MIN_PEDACO; index -= 1) {
    const { role, content } = messages[index];
    const limite = Math.min(MAX_POR_MENSAGEM, resta);
    const cabe = content.length <= limite ? content : `${content.slice(0, limite - 1)}…`;

    kept.unshift({ role, content: cabe });
    resta -= cabe.length;
  }

  // A conversa precisa começar pelo aluno.
  if (kept[0]?.role === "assistant") {
    kept.unshift({ role: "user", content: OMITIDO });
  }

  return kept;
}

// Para seguir uma resposta: a pergunta e o fim do que já foi escrito sempre vão.
export function mensagensDeContinuacao(messages: ChatMessage[], gerado: string, maxChars: number): ChatMessage[] {
  const pergunta = messages[messages.length - 1].content.slice(0, Math.floor(maxChars / 3));
  const parcial = gerado.slice(-Math.floor(maxChars / 2));

  return [
    ...trimMessages(messages.slice(0, -1), maxChars - pergunta.length - parcial.length),
    { role: "user", content: pergunta },
    { role: "assistant", content: parcial },
    { role: "user", content: CONTINUE_INSTRUCTION },
  ];
}
