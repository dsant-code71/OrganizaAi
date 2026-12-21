// Blocos ```plano e ```perguntas das respostas: leitura do JSON, correção e estado de cada cartão.
// Sem acesso à página nem ao banco.

/* ---------------- Plano de estudos → tarefas OrganizAI ---------------- */

export function normalizarPrioridadePlano(valor) {
  const bruto = String(valor ?? "").trim().toLowerCase();

  if (bruto === "alta" || bruto === "baixa") {
    return bruto;
  }

  if (bruto === "media" || bruto === "média") {
    return "média";
  }

  return "nenhuma";
}

export function normalizarItensPlano(lista) {
  return (Array.isArray(lista) ? lista : [])
    .filter((item) => item && typeof item.titulo === "string" && item.titulo.trim())
    .map((item) => ({
      titulo: item.titulo.trim().slice(0, 300),
      prioridade: normalizarPrioridadePlano(item.prioridade),
    }));
}

export function tentarExtrairTarefas(bruto) {
  const texto = String(bruto ?? "").trim();
  const candidatos = [
    texto,
    texto.replace(/,\s*([}\]])/g, "$1"),
  ];

  for (const candidato of candidatos) {
    try {
      const dados = JSON.parse(candidato || "null");
      const itens = normalizarItensPlano(dados?.tarefas);

      if (itens.length > 0) {
        return itens;
      }
    } catch {
      // tenta o próximo candidato
    }
  }

  const tolerante = [...texto.matchAll(
    /"titulo"\s*:\s*"([^"]+)"(?:[^{}]*?"prioridade"\s*:\s*"([^"]+)")?/g,
  )]
    .map((correspondencia) => ({
      titulo: correspondencia[1].trim().slice(0, 300),
      prioridade: normalizarPrioridadePlano(correspondencia[2]),
    }))
    .filter((item) => item.titulo);

  return tolerante.length > 0 ? tolerante : null;
}

export function desescaparTextoJson(valor) {
  try {
    return JSON.parse(`"${valor}"`);
  } catch {
    return valor;
  }
}

export function normalizarIndicesCorretas(valor, total) {
  const lista = Array.isArray(valor) ? valor : [valor];
  const indices = [];

  for (const item of lista) {
    const indice = Number(item);

    if (Number.isInteger(indice) && indice >= 0 && indice < total && !indices.includes(indice)) {
      indices.push(indice);
    }
  }

  return indices;
}

export function normalizarPerguntas(lista) {
  return (Array.isArray(lista) ? lista : [])
    .filter((item) => item && typeof item.enunciado === "string" && item.enunciado.trim())
    .map((item) => {
      const alternativas = (Array.isArray(item.alternativas) ? item.alternativas : [])
        .filter((alternativa) => typeof alternativa === "string" && alternativa.trim())
        .map((alternativa) => alternativa.trim().slice(0, 300))
        .slice(0, 6);
      let corretas = normalizarIndicesCorretas(item.corretas ?? item.correta, alternativas.length);
      let multipla = item.multipla === true || corretas.length > 1;

      if (!multipla && corretas.length > 1) {
        corretas = [corretas[0]];
      }

      if (multipla && corretas.length === 1) {
        multipla = item.multipla === true;
      }

      return {
        enunciado: item.enunciado.trim().slice(0, 500),
        alternativas,
        corretas,
        multipla,
      };
    })
    .filter((pergunta) => pergunta.alternativas.length >= 2 && pergunta.corretas.length >= 1)
    .slice(0, 10);
}

export function tentarExtrairPerguntas(bruto) {
  const texto = String(bruto ?? "").trim();
  const candidatos = [
    texto,
    texto.replace(/,\s*([}\]])/g, "$1"),
  ];

  for (const candidato of candidatos) {
    try {
      const dados = JSON.parse(candidato || "null");
      const perguntas = normalizarPerguntas(dados?.perguntas);

      if (perguntas.length > 0) {
        return perguntas;
      }
    } catch {
      // tenta o próximo candidato
    }
  }

  const trechos = texto.split(/"enunciado"\s*:\s*"/).slice(1);
  const perguntas = [];

  for (const trecho of trechos) {
    const enunciado = trecho.match(/^((?:\\.|[^"\\])*)"/);

    if (!enunciado) {
      continue;
    }

    const resto = trecho.slice(enunciado[0].length);
    const fim = resto.search(/"enunciado"\s*:\s*"/);
    const bloco = fim >= 0 ? resto.slice(0, fim) : resto;
    const alternativasBrutas = bloco.match(/"alternativas"\s*:\s*\[([\s\S]*?)\]/);
    const corretasBrutas = bloco.match(/"corretas"\s*:\s*\[([\s\S]*?)\]/);
    const corretaBruta = bloco.match(/"correta"\s*:\s*(-?\d+)/);
    const multiplaBruta = bloco.match(/"multipla"\s*:\s*(true|false)/);
    const alternativas = alternativasBrutas
      ? [...alternativasBrutas[1].matchAll(/"((?:\\.|[^"\\])*)"/g)]
        .map((item) => desescaparTextoJson(item[1]))
      : [];
    const corretas = corretasBrutas
      ? [...corretasBrutas[1].matchAll(/-?\d+/g)].map((item) => Number(item[0]))
      : corretaBruta
        ? [Number(corretaBruta[1])]
        : [];

    perguntas.push({
      enunciado: desescaparTextoJson(enunciado[1]),
      alternativas,
      corretas,
      multipla: multiplaBruta ? multiplaBruta[1] === "true" : false,
    });
  }

  const normalizadas = normalizarPerguntas(perguntas);
  return normalizadas.length > 0 ? normalizadas : null;
}

export function extrairBlocos(texto, finalizado = false) {
  const linhas = String(texto ?? "").split("\n");
  const corpoLinhas = [];
  const planos = [];
  const perguntas = [];
  let emCodigo = false;
  let bloco = null;
  let placeholderTipo = null;

  const registrar = (tipo, bruto) => {
    if (tipo === "plano") {
      const itens = tentarExtrairTarefas(bruto);

      if (itens && itens.length > 0) {
        planos.push({ tarefas: itens });
      }
      return;
    }

    const itens = tentarExtrairPerguntas(bruto);

    if (itens && itens.length > 0) {
      perguntas.push({ perguntas: itens });
    }
  };

  for (const linha of linhas) {
    const trimmed = linha.trim();
    const eCerca = trimmed.startsWith("```");

    if (bloco) {
      if (eCerca) {
        registrar(bloco.tipo, bloco.linhas.join("\n"));
        bloco = null;
      } else {
        bloco.linhas.push(linha);
      }
    } else if (emCodigo) {
      corpoLinhas.push(linha);
      if (eCerca && trimmed === "```") {
        emCodigo = false;
      }
    } else if (eCerca) {
      const linguagem = trimmed.slice(3).trim().toLowerCase();

      if (linguagem === "plano" || linguagem === "perguntas") {
        bloco = { tipo: linguagem, linhas: [] };
      } else {
        emCodigo = true;
        corpoLinhas.push(linha);
      }
    } else {
      corpoLinhas.push(linha);
    }
  }

  if (bloco) {
    if (finalizado) {
      registrar(bloco.tipo, bloco.linhas.join("\n"));
    } else {
      placeholderTipo = bloco.tipo;
    }
  }

  return { corpo: corpoLinhas.join("\n"), planos, perguntas, placeholderTipo };
}

export function obterEstadoPlano(estados, indice, plano) {
  if (estados) {
    const existente = estados.get(indice);

    if (existente && existente.tarefas === plano.tarefas.length) {
      return existente;
    }
  }

  const novo = {
    tarefas: plano.tarefas.length,
    marcados: new Set(plano.tarefas.map((_, indiceTarefa) => indiceTarefa)),
    prioridades: plano.tarefas.map((tarefa) => tarefa.prioridade),
    resultado: null,
    enviando: false,
  };

  if (estados) {
    estados.set(indice, novo);
  }

  return novo;
}

export function assinaturaPerguntas(perguntas) {
  return perguntas.map((pergunta) => pergunta.enunciado).join("\u0001");
}

export function obterEstadoPerguntas(estados, indice, bloco) {
  const assinatura = assinaturaPerguntas(bloco.perguntas);

  if (estados) {
    const existente = estados.get(indice);

    if (existente && existente.assinatura === assinatura) {
      return existente;
    }
  }

  const novo = {
    assinatura,
    selecionadas: bloco.perguntas.map(() => new Set()),
    resultado: null,
    enviado: false,
    enviando: false,
  };

  if (estados) {
    estados.set(indice, novo);
  }

  return novo;
}

export function corrigirPerguntas(perguntas, selecionadas) {
  let acertos = 0;
  const itens = perguntas.map((pergunta, indice) => {
    const marcadas = [...(selecionadas[indice] ?? [])].sort((a, b) => a - b);
    const corretas = [...pergunta.corretas].sort((a, b) => a - b);
    const acertou = marcadas.length === corretas.length
      && marcadas.every((valor, posicao) => valor === corretas[posicao]);

    if (acertou) {
      acertos += 1;
    }

    return { marcadas, corretas, acertou };
  });

  return { itens, acertos, total: perguntas.length };
}

export function montarMensagemRespostas(perguntas, selecionadas) {
  const linhas = ["Respondi às perguntas:", ""];

  perguntas.forEach((pergunta, indice) => {
    linhas.push(`${indice + 1}. ${pergunta.enunciado}`);
    linhas.push("Alternativas marcadas:");
    const marcadas = [...(selecionadas[indice] ?? [])]
      .sort((a, b) => a - b)
      .map((alternativaIndice) => pergunta.alternativas[alternativaIndice])
      .filter(Boolean);

    if (marcadas.length > 0) {
      for (const alternativa of marcadas) {
        linhas.push(`- ${alternativa}`);
      }
    } else {
      linhas.push("- Sem resposta");
    }

    linhas.push("");
  });

  linhas.push("Corrija minhas respostas, diga quais estão certas ou erradas e explique o porquê.");
  return linhas.join("\n");
}
