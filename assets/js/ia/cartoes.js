// Cartões que aparecem nas respostas: plano de estudos (vira tarefas) e perguntas (vira quiz).

import { adicionarTarefas, garantirLista } from "../core/tarefas.js";
import { AUTH_ENABLED } from "./config.js";
import { criarIcone, state, supabase } from "./estado.js";
import { corrigirPerguntas, montarMensagemRespostas } from "./plano-e-perguntas.js";

// O envio fica em ia.js, que o entrega aqui ao iniciar: assim os dois arquivos não importam um ao outro.
let envio = { aguardarEnvioLivre: async () => {}, enviarMensagem: async () => false };

export function ligarEnvio(funcoes) {
  envio = funcoes;
}

// Sem conta, listas e tarefas ficam neste navegador.
export function contaDasTarefas() {
  return AUTH_ENABLED ? { cliente: supabase, usuarioId: state.session.user.id } : null;
}

export function montarCardPlano(plano, estado) {
  const card = document.createElement("div");
  card.className = "plano-card";

  const cabecalho = document.createElement("div");
  cabecalho.className = "plano-cabecalho";

  const icone = criarIcone("list-checks");
  if (icone) {
    cabecalho.appendChild(icone);
  }

  const titulo = document.createElement("span");
  titulo.textContent = "Guia de estudos";
  cabecalho.appendChild(titulo);

  const contador = document.createElement("span");
  contador.className = "plano-contador";
  cabecalho.appendChild(contador);
  card.appendChild(cabecalho);

  const lista = document.createElement("div");
  lista.className = "plano-lista";

  const opcoesPrioridade = [
    ["nenhuma", "Sem prioridade"],
    ["alta", "Alta"],
    ["média", "Média"],
    ["baixa", "Baixa"],
  ];

  const atualizarContador = () => {
    contador.textContent = `${estado.marcados.size}/${plano.tarefas.length} tópicos`;
  };

  plano.tarefas.forEach((tarefa, indice) => {
    const linha = document.createElement("label");
    linha.className = "plano-item";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = estado.marcados.has(indice);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        estado.marcados.add(indice);
      } else {
        estado.marcados.delete(indice);
      }
      atualizarContador();
      atualizarBotao();
    });

    const rotulo = document.createElement("span");
    rotulo.className = "plano-item-titulo";
    rotulo.textContent = tarefa.titulo;

    const select = document.createElement("select");
    select.className = "plano-prioridade";
    select.setAttribute("aria-label", "Prioridade");

    for (const [valor, texto] of opcoesPrioridade) {
      const opcao = document.createElement("option");
      opcao.value = valor;
      opcao.textContent = texto;
      select.appendChild(opcao);
    }

    select.value = estado.prioridades[indice];
    select.addEventListener("change", () => {
      estado.prioridades[indice] = select.value;
    });

    linha.append(checkbox, rotulo, select);
    lista.appendChild(linha);
  });

  card.appendChild(lista);
  atualizarContador();

  const rodape = document.createElement("div");
  rodape.className = "plano-rodape";

  const resultado = document.createElement("div");
  resultado.className = "plano-resultado";

  const renderizarResultado = () => {
    resultado.replaceChildren();
    resultado.className = "plano-resultado" + (estado.resultado ? " " + estado.resultado.tipo : "");

    if (!estado.resultado) {
      return;
    }

    const texto = document.createElement("span");
    texto.textContent = estado.resultado.texto;
    resultado.appendChild(texto);

    if (estado.resultado.tipo === "ok") {
      const link = document.createElement("a");
      link.href = `/organizai#lista=${encodeURIComponent(estado.resultado.listaId)}`;
      link.textContent = "Ver tarefas";
      resultado.appendChild(link);
    }
  };

  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "plano-botao";

  const iconeBotao = criarIcone("plus");
  if (iconeBotao) {
    botao.appendChild(iconeBotao);
  }

  const textoBotao = document.createElement("span");
  botao.appendChild(textoBotao);

  const atualizarBotao = () => {
    const quantidade = estado.marcados.size;
    textoBotao.textContent = quantidade > 0
      ? `Adicionar ${quantidade} ${quantidade > 1 ? "tarefas" : "tarefa"}`
      : "Selecione tópicos";
    botao.disabled = quantidade === 0 || estado.enviando;
  };
  atualizarBotao();

  botao.addEventListener("click", async () => {
    const conversa = state.conversations.find((item) => item.id === state.currentId);

    estado.enviando = true;
    atualizarBotao();

    const itens = plano.tarefas
      .map((tarefa, indice) => ({ titulo: tarefa.titulo, prioridade: estado.prioridades[indice] }))
      .filter((_, indice) => estado.marcados.has(indice));

    try {
      const destino = await garantirLista(conversa.id, conversa.title, contaDasTarefas());
      const quantidade = await adicionarTarefas(itens, destino?.id, contaDasTarefas());
      estado.resultado = {
        tipo: "ok",
        texto: `${quantidade} ${quantidade > 1 ? "tarefas adicionadas" : "tarefa adicionada"} em ${destino?.nome ?? "Minhas tarefas"}.`,
        listaId: destino?.id ?? "padrao",
      };
    } catch (erro) {
      console.error("Não foi possível adicionar as tarefas do plano.", erro);
      estado.resultado = {
        tipo: "erro",
        texto: "Não foi possível adicionar as tarefas. Tente novamente.",
      };
    }

    estado.enviando = false;
    renderizarResultado();
    atualizarBotao();
  });

  renderizarResultado();
  rodape.append(resultado, botao);
  card.appendChild(rodape);
  return card;
}

export function montarCardPerguntas(bloco, estado) {
  const card = document.createElement("div");
  card.className = "quiz-card";

  const cabecalho = document.createElement("div");
  cabecalho.className = "quiz-cabecalho";

  const icone = criarIcone("circle-help");
  if (icone) {
    cabecalho.appendChild(icone);
  }

  const titulo = document.createElement("span");
  titulo.textContent = "Perguntas de estudo";
  cabecalho.appendChild(titulo);

  const contador = document.createElement("span");
  contador.className = "quiz-contador";
  cabecalho.appendChild(contador);
  card.appendChild(cabecalho);

  const lista = document.createElement("div");
  lista.className = "quiz-lista";

  const labels = [];
  const feedbacks = [];
  const todosCheckboxes = [];

  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "quiz-botao";

  const iconeBotao = criarIcone("send");
  if (iconeBotao) {
    botao.appendChild(iconeBotao);
  }

  const textoBotao = document.createElement("span");
  botao.appendChild(textoBotao);

  const resultado = document.createElement("div");
  resultado.className = "quiz-resultado";

  const atualizarContador = () => {
    const respondidas = estado.selecionadas.reduce(
      (total, selecionadas) => total + (selecionadas.size > 0 ? 1 : 0),
      0,
    );
    contador.textContent = `${respondidas}/${bloco.perguntas.length} respondidas`;
  };

  const atualizarBotao = () => {
    const respondidas = estado.selecionadas.reduce(
      (total, selecionadas) => total + (selecionadas.size > 0 ? 1 : 0),
      0,
    );

    if (estado.enviado) {
      textoBotao.textContent = "Respostas enviadas";
    } else if (estado.enviando) {
      textoBotao.textContent = "Enviando...";
    } else {
      textoBotao.textContent = "Enviar respostas";
    }

    const bloqueado = estado.enviado || estado.enviando;
    botao.disabled = bloqueado || respondidas === 0;

    for (const checkbox of todosCheckboxes) {
      checkbox.disabled = bloqueado;
    }
  };

  bloco.perguntas.forEach((pergunta, indice) => {
    const item = document.createElement("div");
    item.className = "quiz-pergunta";

    const enunciado = document.createElement("div");
    enunciado.className = "quiz-enunciado";
    enunciado.textContent = `${indice + 1}. ${pergunta.enunciado}`;
    item.appendChild(enunciado);

    const alternativas = document.createElement("div");
    alternativas.className = "quiz-alternativas";
    const labelsPergunta = [];
    const checks = [];

    pergunta.alternativas.forEach((textoAlternativa, alternativaIndice) => {
      const label = document.createElement("label");
      label.className = "quiz-alternativa";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = estado.selecionadas[indice].has(alternativaIndice);
      checkbox.disabled = estado.enviado || estado.enviando;
      checkbox.addEventListener("change", () => {
        if (estado.enviado || estado.enviando) {
          return;
        }

        if (checkbox.checked) {
          if (!pergunta.multipla) {
            estado.selecionadas[indice].clear();
            checks.forEach((outro) => {
              if (outro !== checkbox) {
                outro.checked = false;
              }
            });
          }

          estado.selecionadas[indice].add(alternativaIndice);
        } else {
          estado.selecionadas[indice].delete(alternativaIndice);
        }

        atualizarContador();
        atualizarBotao();
      });

      const texto = document.createElement("span");
      texto.className = "quiz-alternativa-texto";
      texto.textContent = textoAlternativa;

      label.append(checkbox, texto);
      alternativas.appendChild(label);
      labelsPergunta.push(label);
      checks.push(checkbox);
      todosCheckboxes.push(checkbox);
    });

    const feedback = document.createElement("div");
    feedback.className = "quiz-feedback";
    feedback.hidden = true;

    item.append(alternativas, feedback);
    lista.appendChild(item);
    labels.push(labelsPergunta);
    feedbacks.push(feedback);
  });

  card.appendChild(lista);

  const renderizarResultado = () => {
    resultado.replaceChildren();
    resultado.className = "quiz-resultado";

    bloco.perguntas.forEach((pergunta, indice) => {
      const item = estado.resultado?.itens?.[indice];
      const feedback = feedbacks[indice];

      labels[indice].forEach((label, alternativaIndice) => {
        label.classList.remove("is-correta", "is-errada");

        if (!item) {
          return;
        }

        if (item.corretas.includes(alternativaIndice)) {
          label.classList.add("is-correta");
        } else if (item.marcadas.includes(alternativaIndice)) {
          label.classList.add("is-errada");
        }
      });

      if (!item) {
        feedback.hidden = true;
        feedback.textContent = "";
        feedback.className = "quiz-feedback";
        return;
      }

      feedback.hidden = false;
      feedback.className = "quiz-feedback " + (item.acertou ? "ok" : "erro");

      if (item.acertou) {
        feedback.textContent = "Correta.";
      } else {
        const corretas = item.corretas
          .map((alternativaIndice) => pergunta.alternativas[alternativaIndice])
          .filter(Boolean);
        feedback.textContent = corretas.length > 0
          ? `Incorreta. ${corretas.length > 1 ? "Respostas corretas" : "Resposta correta"}: ${corretas.join("; ")}`
          : "Incorreta.";
      }
    });

    if (!estado.resultado) {
      return;
    }

    const resumo = document.createElement("span");
    resumo.className = estado.resultado.acertos === estado.resultado.total ? "ok" : "erro";
    resumo.textContent = `Você acertou ${estado.resultado.acertos} de ${estado.resultado.total}.`;
    resultado.appendChild(resumo);
  };

  botao.addEventListener("click", async () => {
    if (estado.enviado || estado.enviando) {
      return;
    }

    estado.enviando = true;
    atualizarBotao();
    estado.resultado = corrigirPerguntas(bloco.perguntas, estado.selecionadas);
    estado.enviado = true;
    estado.enviando = false;
    renderizarResultado();
    atualizarContador();
    atualizarBotao();

    const mensagem = montarMensagemRespostas(bloco.perguntas, estado.selecionadas);
    let enviado = false;

    await envio.aguardarEnvioLivre();

    try {
      enviado = await envio.enviarMensagem(mensagem, { recarregar: false });
    } catch (erro) {
      console.error("Não foi possível enviar as respostas para a IA.", erro);
    }

    if (!enviado) {
      const aviso = document.createElement("div");
      aviso.className = "quiz-resultado-erro";
      aviso.textContent = "Respostas corrigidas localmente, mas não foi possível enviar a explicação para a IA.";
      card.appendChild(aviso);
    }
  });

  const rodape = document.createElement("div");
  rodape.className = "quiz-rodape";
  rodape.append(resultado, botao);
  card.appendChild(rodape);

  atualizarContador();
  atualizarBotao();
  renderizarResultado();

  return card;
}
