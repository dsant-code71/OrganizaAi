// Markdown das respostas, limpo antes de virar HTML, e erros técnicos trocados por texto simples.

import DOMPurify from "https://esm.sh/dompurify@3.1.6";
import { marked } from "https://esm.sh/marked@12.0.2";

marked.setOptions({ gfm: true, breaks: true });

export function renderMarkdown(text) {
  const html = DOMPurify.sanitize(marked.parse(text ?? ""));
  const template = document.createElement("template");
  template.innerHTML = html;

  template.content.querySelectorAll("table").forEach((table) => {
    const wrapper = document.createElement("div");
    wrapper.className = "table-wrap";
    table.replaceWith(wrapper);
    wrapper.appendChild(table);
  });

  return template.innerHTML;
}

export const PADROES_ERRO_CRU = [
  /cannot read (?:the )?["']?clipboard/i,
  /clipboard is not defined/i,
  /does not support image input/i,
  /image input is not supported/i,
  /this model does not support image/i,
];

export function normalizarErroVisivel(texto) {
  const conteudo = String(texto ?? "");
  const linhas = conteudo.split("\n");
  let alterado = false;
  const resultado = linhas.map((linha) => {
    if (PADROES_ERRO_CRU.some((padrao) => padrao.test(linha))) {
      alterado = true;
      return "Não consigo visualizar imagens neste modelo. Descreva ou cole o conteúdo em texto.";
    }

    return linha;
  });

  return alterado ? resultado.join("\n") : conteudo;
}
