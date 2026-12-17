// Blocos de questões do TreinAI: formato, nota e gravação neste navegador.
//
// bloco: { id, nome, questoes, ordem, respostas, posicao, fim, fora, tentativas }
//   ordem: índices das questões em jogo (todas, ou só as erradas ao refazer)
//   respostas: { [índice da questão]: índice da alternativa marcada }
//   fora: { [índice da questão]: true } para as questões que não contam na nota
//   tentativas: [{ acertos, total, tarefas }]

import { gerarIdLocal } from "../core/tarefas.js";

const CHAVE_BLOCOS = "organizaai.treinai.visitante.v1";
export const TAMANHO_NOME = 60;

const textoValido = (valor) => typeof valor === "string" && valor.trim() !== "";
const objetoValido = (valor) => Boolean(valor) && typeof valor === "object" && !Array.isArray(valor);

export function questaoValida(questao) {
  return objetoValido(questao)
    && textoValido(questao.enunciado)
    && textoValido(questao.explicacao)
    && textoValido(questao.tema)
    && Array.isArray(questao.alternativas)
    && questao.alternativas.length >= 2
    && questao.alternativas.length <= 5
    && questao.alternativas.every(textoValido)
    && Number.isInteger(questao.correta)
    && questao.correta >= 0
    && questao.correta < questao.alternativas.length;
}

function blocoValido(bloco) {
  return objetoValido(bloco)
    && textoValido(bloco.id)
    && textoValido(bloco.nome)
    && Array.isArray(bloco.questoes)
    && bloco.questoes.length > 0
    && bloco.questoes.every(questaoValida)
    && Array.isArray(bloco.ordem)
    && bloco.ordem.length > 0
    && bloco.ordem.every((indice) => Object.hasOwn(bloco.questoes, indice))
    && Object.hasOwn(bloco.ordem, bloco.posicao)
    && Array.isArray(bloco.tentativas)
    && bloco.tentativas.every(objetoValido)
    && (!bloco.fim || bloco.tentativas.length > 0)
    && objetoValido(bloco.respostas)
    && objetoValido(bloco.fora);
}

export function novoBloco(nome, questoes) {
  return {
    id: gerarIdLocal(),
    nome: nome.slice(0, TAMANHO_NOME).trim(),
    questoes,
    ordem: questoes.map((_, indice) => indice),
    respostas: {},
    posicao: 0,
    fim: false,
    fora: {},
    tentativas: [],
  };
}

/* Nota */

const validas = (bloco) => bloco.ordem.filter((indice) => !bloco.fora[indice]);

export const erradas = (bloco) => validas(bloco)
  .filter((indice) => bloco.respostas[indice] !== bloco.questoes[indice].correta);

export const respondidas = (bloco) => bloco.ordem.filter((indice) => bloco.respostas[indice] != null).length;

export function nota(bloco) {
  const total = validas(bloco).length;
  return { acertos: total - erradas(bloco).length, total };
}

export function situacao(bloco) {
  if (bloco.fim) {
    const { acertos, total } = nota(bloco);
    return `${acertos}/${total}`;
  }

  const feitas = respondidas(bloco);
  return feitas ? `${feitas} de ${bloco.ordem.length}` : "Novo";
}

/* Respostas */

export function corrigir(bloco) {
  bloco.fim = true;
  bloco.tentativas.push(nota(bloco));
}

export function refazer(bloco, soErradas) {
  const todas = bloco.questoes.map((_, indice) => indice).filter((indice) => !bloco.fora[indice]);
  bloco.ordem = soErradas ? erradas(bloco) : todas;
  bloco.respostas = {};
  bloco.posicao = 0;
  bloco.fim = false;
}

// Tira a questão da nota ou devolve. A última questão da nota não pode sair.
export function alternarProblema(bloco, indice) {
  if (bloco.fora[indice]) {
    delete bloco.fora[indice];
  } else if (validas(bloco).length > 1) {
    bloco.fora[indice] = true;
  } else {
    return false;
  }

  Object.assign(bloco.tentativas.at(-1), nota(bloco));
  return true;
}

/* Gravação. Com login, cada conta vê só os próprios blocos neste navegador. */

export function criarArquivo(usuarioId) {
  const chave = usuarioId ? `${CHAVE_BLOCOS}:${usuarioId}` : CHAVE_BLOCOS;

  const ler = () => {
    try {
      const dados = JSON.parse(window.localStorage.getItem(chave) || "[]");
      return Array.isArray(dados) ? dados.filter(blocoValido) : [];
    } catch (erro) {
      console.error("Não foi possível ler os blocos.", erro);
      return [];
    }
  };

  // Relê antes de gravar, para não desfazer o que outra aba mudou nos demais blocos.
  const trocar = (mudar) => {
    const blocos = mudar(ler());

    try {
      window.localStorage.setItem(chave, JSON.stringify(blocos));
      return { blocos, salvo: true };
    } catch (erro) {
      console.error("Não foi possível salvar os blocos.", erro);
      return { blocos, salvo: false };
    }
  };

  return {
    chave,
    ler,
    salvar: (bloco) => trocar((blocos) => (blocos.some((item) => item.id === bloco.id)
      ? blocos.map((item) => (item.id === bloco.id ? bloco : item))
      : [bloco, ...blocos])),
    excluir: (id) => trocar((blocos) => blocos.filter((item) => item.id !== id)),
  };
}
