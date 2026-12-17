// Título automático das conversas: instrução para a IA e limpeza do que ela devolve.
// Sem dependências do Deno, para ser testado com `npm test`.

export const TITULO_PADRAO = "Nova conversa";

const MAX_PALAVRAS = 8;
const MAX_CARACTERES = 60;
const MAX_CARACTERES_MENSAGEM = 1500;

export const INSTRUCAO_TITULO = [
  "Você dá nome a conversas de um aplicativo de estudos. Você não conversa e não responde à mensagem recebida.",
  "Leia a mensagem do aluno e escreva um título em português do Brasil que diga o assunto da conversa, como o nome de um capítulo ou de uma pasta.",
  "Use de 2 a 6 palavras. Comece pelo tipo de material pedido (cronograma, resumo, exercícios) ou pelo próprio tema.",
  "Escreva uma expressão natural, ligando as palavras com preposições quando preciso (Resumo de, Exercícios de, Causas da). Não faça uma lista de palavras-chave nem use Explicação ou Dúvida no título.",
  "Guarde o que identifica a conversa: matéria, tema, prova, ano. Deixe de fora cumprimentos, pedidos e detalhes pessoais.",
  "Não copie nem encurte a frase do aluno, não use primeira pessoa e não invente informação que não esteja na mensagem.",
  "Escreva as palavras principais com inicial maiúscula e mantenha siglas em maiúsculas.",
  "Responda somente com o título, em uma linha, sem aspas, sem emoji e sem ponto final.",
  "Exemplos:",
  "Mensagem: Preciso de um cronograma de estudos para me preparar para o enem de 2027. Tenho como objetivo cursar sistemas de informação na ufba.",
  "Título: Cronograma de Estudos ENEM 2027",
  "Mensagem: oi, não tô entendendo direito por que a célula se divide de dois jeitos diferentes",
  "Título: Diferenças entre Mitose e Meiose",
  "Mensagem: me faz 5 perguntas pra eu treinar equação do segundo grau",
  "Título: Exercícios de Equação do 2º Grau",
  "Mensagem: me explica fácil como funciona a inflação, tenho prova de economia semana que vem",
  "Título: Funcionamento da Inflação",
].join("\n");

export function pedidoDeTitulo(mensagem: string, reforco = false): string {
  const pedido = `Mensagem do aluno:\n"""\n${mensagem.slice(0, MAX_CARACTERES_MENSAGEM)}\n"""\n\nTítulo:`;

  return reforco
    ? `O título anterior copiava a mensagem. Resuma o assunto com outras palavras, começando por um substantivo.\n\n${pedido}`
    : pedido;
}

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const PEDIDO = /^(eu|me|preciso|quero|queria|gostaria|poderia|pode|voce|ajude|explique|monte|faca|crie|oi|ola)\b/;

// Cópia: repete o começo da mensagem ou mantém a forma de pedido do aluno.
export function copiaMensagem(titulo: string, mensagem: string): boolean {
  const curto = normalizar(titulo);

  return PEDIDO.test(curto)
    || (curto.split(" ").length >= 4 && `${normalizar(mensagem)} `.startsWith(`${curto} `));
}

export function limparTitulo(bruto: string): string {
  const linha = bruto
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, "")
    .split("\n")
    .map((parte) => parte.trim())
    .find(Boolean) ?? "";

  const palavras = linha
    .replace(/[*_#`"“”«»]+/g, "")
    .replace(/^t[íi]tulo\s*:\s*/i, "")
    .replace(/\s*[:;!?…]+\s*/g, " ")
    .replace(/[.,]+(?=\s|$)/g, "")
    .trim()
    .split(/\s+/)
    .slice(0, MAX_PALAVRAS);

  while (palavras.length > 1 && palavras.join(" ").length > MAX_CARACTERES) {
    palavras.pop();
  }

  // Um corte não pode terminar em palavra de ligação: "Resumo da Guerra do".
  while (palavras.length > 1 && /^(a|o|as|os|e|de|da|do|das|dos|em|na|no|nas|nos|para|por|com|-|–|—)$/i.test(palavras[palavras.length - 1])) {
    palavras.pop();
  }

  const titulo = palavras.join(" ").slice(0, MAX_CARACTERES).trim();
  return titulo.length >= 2 ? titulo : "";
}
