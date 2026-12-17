import { marked } from "https://esm.sh/marked@12.0.2";
import DOMPurify from "https://esm.sh/dompurify@3.1.6";
import { SUPABASE_URL, SUPABASE_ANON_KEY, CHAT_FUNCTION, AUTH_ENABLED } from "./config.js";

const supabase = window.organizaaiClient;

marked.setOptions({ gfm: true, breaks: true });

const el = {
  loginScreen: document.getElementById("loginScreen"),
  chatApp: document.getElementById("chatApp"),
  googleBtn: document.getElementById("googleBtn"),
  googleBtnLabel: document.getElementById("googleBtnLabel"),
  loginMessage: document.getElementById("loginMessage"),
  loginThemeSlot: document.getElementById("loginThemeSlot"),
  loginAccentSlot: document.getElementById("loginAccentSlot"),
  sidebar: document.getElementById("sidebar"),
  sidebarToggle: document.getElementById("sidebarToggle"),
  navEstudar: document.getElementById("navEstudar"),
  headerThemeSlot: document.getElementById("headerThemeSlot"),
  newConversationTop: document.getElementById("newConversationTop"),
  editTitleBtn: document.getElementById("editTitleBtn"),
  conversationsList: document.getElementById("conversationsList"),
  newConversationBtn: document.getElementById("newConversationBtn"),
  conversationSearch: document.getElementById("conversationSearch"),
  appAnnouncer: document.getElementById("appAnnouncer"),
  guestHint: document.getElementById("guestHint"),
  messages: document.getElementById("messages"),
  emptyState: document.getElementById("emptyState"),
  composer: document.getElementById("composer"),
  messageInput: document.getElementById("messageInput"),
  sendBtn: document.getElementById("sendBtn"),
  chatTitle: document.getElementById("chatTitle"),
  themeSlot: document.getElementById("themeSlot"),
  accentSlot: document.getElementById("accentSlot"),
  userAvatar: document.getElementById("userAvatar"),
  userName: document.getElementById("userName"),
  userEmail: document.getElementById("userEmail"),
  logoutBtn: document.getElementById("logoutBtn"),
};

const state = {
  session: null,
  conversations: [],
  currentId: null,
  sending: false,
  abortController: null,
  filtroConversa: "",
  fixadas: new Set(),
};

// Mesmo ponto em que app.css troca a barra lateral pela barra inferior.
const TELA_COMPACTA = "(max-width: 820px), (max-height: 520px) and (orientation: landscape)";

const CHAVE_CONVERSAS_VISITANTE = "organizaai.estudai.visitante.v1";
const CHAVE_FIXADAS_VISITANTE = "organizaai.estudai.fixadas.v1";

function criarIcone(nome) {
  return window.OrganizaIcons ? window.OrganizaIcons.criar(nome) : null;
}

let anuncioTimer = null;

function anunciar(texto) {
  if (!el.appAnnouncer || !texto) {
    return;
  }

  el.appAnnouncer.textContent = "";
  window.clearTimeout(anuncioTimer);
  window.requestAnimationFrame(() => {
    el.appAnnouncer.textContent = texto;
    anuncioTimer = window.setTimeout(() => {
      el.appAnnouncer.textContent = "";
    }, 5000);
  });
}

function normalizarBusca(texto) {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function lerFixadas() {
  try {
    const bruto = window.localStorage.getItem(CHAVE_FIXADAS_VISITANTE);
    const dados = bruto ? JSON.parse(bruto) : [];
    return new Set(Array.isArray(dados) ? dados.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function salvarFixadas() {
  try {
    window.localStorage.setItem(CHAVE_FIXADAS_VISITANTE, JSON.stringify([...state.fixadas]));
  } catch (erro) {
    console.warn("Não foi possível salvar conversas fixadas.", erro);
  }
}

function gerarIdLocal() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

function iniciaisConta(email) {
  const nome = String(email || "EA").split("@")[0].replace(/[._-]+/g, " ").trim();
  const partes = nome.split(/\s+/).filter(Boolean);

  if (!partes.length) {
    return "EA";
  }

  if (partes.length === 1) {
    return partes[0].slice(0, 2).toUpperCase();
  }

  return (partes[0].charAt(0) + partes[partes.length - 1].charAt(0)).toUpperCase();
}

function lerConversasLocais() {
  try {
    const bruto = window.localStorage.getItem(CHAVE_CONVERSAS_VISITANTE);
    if (!bruto) {
      return [];
    }

    const dados = JSON.parse(bruto);
    if (!Array.isArray(dados)) {
      return [];
    }

    return dados
      .filter((conversa) => conversa && typeof conversa.id === "string")
      .map((conversa) => ({
        id: conversa.id,
        title: typeof conversa.title === "string" && conversa.title ? conversa.title : "Nova conversa",
        updated_at: typeof conversa.updated_at === "string"
          ? conversa.updated_at
          : new Date().toISOString(),
        messages: Array.isArray(conversa.messages)
          ? conversa.messages
            .filter((mensagem) => mensagem
              && (mensagem.role === "user" || mensagem.role === "assistant")
              && typeof mensagem.content === "string")
            .map((mensagem) => ({
              role: mensagem.role,
              content: mensagem.content,
              created_at: typeof mensagem.created_at === "string"
                ? mensagem.created_at
                : new Date().toISOString(),
            }))
          : [],
      }));
  } catch (erro) {
    console.error("Não foi possível ler as conversas locais.", erro);
    return [];
  }
}

function salvarConversasLocais() {
  try {
    window.localStorage.setItem(CHAVE_CONVERSAS_VISITANTE, JSON.stringify(state.conversations));
  } catch (erro) {
    console.error("Não foi possível salvar as conversas locais.", erro);
  }
}

function salvarMensagemLocal(conversationId, role, content) {
  const conversa = state.conversations.find((item) => item.id === conversationId);
  if (!conversa) {
    return;
  }

  const agora = new Date().toISOString();
  conversa.messages.push({ role, content, created_at: agora });
  conversa.updated_at = agora;
  salvarConversasLocais();
}

function renderMarkdown(text) {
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

const PADROES_ERRO_CRU = [
  /cannot read (?:the )?["']?clipboard/i,
  /clipboard is not defined/i,
  /does not support image input/i,
  /image input is not supported/i,
  /this model does not support image/i,
];

function normalizarErroVisivel(texto) {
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

/* ---------------- Plano de estudos → tarefas OrganizAI ---------------- */

// Mesma chave usada por assets/js/todo/todolist.js (organizaai.tarefas.visitante.v1).
// Alterou aqui? Altere lá também.
const CHAVE_TAREFAS_VISITANTE = "organizaai.tarefas.visitante.v1";
// Mesma chave e mesmo limite de nome usados por assets/js/todo/listas.js.
const CHAVE_LISTAS_VISITANTE = "organizaai.listas.visitante.v1";
const TAMANHO_NOME_LISTA = 60;

function normalizarPrioridadePlano(valor) {
  const bruto = String(valor ?? "").trim().toLowerCase();

  if (bruto === "alta" || bruto === "baixa") {
    return bruto;
  }

  if (bruto === "media" || bruto === "média") {
    return "média";
  }

  return "nenhuma";
}

function normalizarItensPlano(lista) {
  return (Array.isArray(lista) ? lista : [])
    .filter((item) => item && typeof item.titulo === "string" && item.titulo.trim())
    .map((item) => ({
      titulo: item.titulo.trim().slice(0, 300),
      prioridade: normalizarPrioridadePlano(item.prioridade),
    }));
}

function tentarExtrairTarefas(bruto) {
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

function desescaparTextoJson(valor) {
  try {
    return JSON.parse(`"${valor}"`);
  } catch {
    return valor;
  }
}

function normalizarIndicesCorretas(valor, total) {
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

function normalizarPerguntas(lista) {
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

function tentarExtrairPerguntas(bruto) {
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

function extrairBlocos(texto, finalizado = false) {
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

function obterEstadoPlano(estados, indice, plano) {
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

function assinaturaPerguntas(perguntas) {
  return perguntas.map((pergunta) => pergunta.enunciado).join("\u0001");
}

function obterEstadoPerguntas(estados, indice, bloco) {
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

function corrigirPerguntas(perguntas, selecionadas) {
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

function montarMensagemRespostas(perguntas, selecionadas) {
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

function nomeDeLista(titulo) {
  return titulo.slice(0, TAMANHO_NOME_LISTA).trim();
}

function lerListasLocais() {
  try {
    const dados = JSON.parse(window.localStorage.getItem(CHAVE_LISTAS_VISITANTE) || "[]");
    return Array.isArray(dados) ? dados : [];
  } catch {
    return [];
  }
}

// Cada conversa tem uma lista própria no OrganizAI, com o mesmo id da conversa.
// Devolve null quando o banco ainda não tem listas (migration 0005).
async function garantirListaDaConversa(conversa) {
  const nome = nomeDeLista(conversa.title);

  if (!AUTH_ENABLED) {
    const listas = lerListasLocais();
    const existente = listas.find((lista) => lista?.id === conversa.id);

    if (existente) {
      return existente;
    }

    const nova = { id: conversa.id, nome };
    window.localStorage.setItem(CHAVE_LISTAS_VISITANTE, JSON.stringify([...listas, nova]));
    return nova;
  }

  const { data, error } = await supabase
    .from("task_lists")
    .select("id, nome")
    .eq("id", conversa.id)
    .maybeSingle();

  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) {
      return null;
    }
    throw error;
  }

  if (data) {
    return data;
  }

  const { error: erroInsert } = await supabase
    .from("task_lists")
    .insert({ id: conversa.id, user_id: state.session.user.id, nome });

  if (erroInsert) {
    throw erroInsert;
  }

  return { id: conversa.id, nome };
}

// A lista acompanha o título da conversa até o aluno dar outro nome a ela.
async function renomearListaDaConversa(id, tituloAnterior, titulo) {
  const anterior = nomeDeLista(tituloAnterior);
  const nome = nomeDeLista(titulo);

  try {
    if (!AUTH_ENABLED) {
      const listas = lerListasLocais();
      const lista = listas.find((item) => item?.id === id && item.nome === anterior);

      if (lista) {
        lista.nome = nome;
        window.localStorage.setItem(CHAVE_LISTAS_VISITANTE, JSON.stringify(listas));
      }
      return;
    }

    const { error } = await supabase
      .from("task_lists")
      .update({ nome })
      .eq("id", id)
      .eq("nome", anterior);

    if (error && !["42P01", "PGRST205"].includes(error.code)) {
      throw error;
    }
  } catch (erro) {
    console.error("Não foi possível atualizar o nome da lista.", erro);
  }
}

async function adicionarTarefasDoPlano(itens, listaId) {
  if (!itens.length) {
    return 0;
  }

  if (!AUTH_ENABLED) {
    let lista = [];

    try {
      const bruto = window.localStorage.getItem(CHAVE_TAREFAS_VISITANTE);
      const dados = bruto ? JSON.parse(bruto) : [];

      if (Array.isArray(dados)) {
        lista = dados.filter((item) => item && typeof item === "object");
      }
    } catch {
      lista = [];
    }

    let ordem = lista.reduce((maior, item) => Math.max(maior, Number(item?.ordem) || 0), 0);
    const base = Date.now();

    for (const item of itens) {
      ordem += 1;
      lista.push({
        id: gerarIdLocal(),
        texto: item.titulo,
        concluida: false,
        prioridade: item.prioridade,
        ordem,
        criadoEm: base + ordem,
        listaId,
      });
    }

    window.localStorage.setItem(CHAVE_TAREFAS_VISITANTE, JSON.stringify(lista));
    return itens.length;
  }

  const { data: topo, error: erroTopo } = await supabase
    .from("tasks")
    .select("ordem")
    .order("ordem", { ascending: false })
    .limit(1);

  if (erroTopo) {
    throw erroTopo;
  }

  const maior = topo?.[0] ? Number(topo[0].ordem) : 0;
  const registros = itens.map((item, indice) => ({
    user_id: state.session.user.id,
    texto: item.titulo,
    concluida: false,
    prioridade: item.prioridade === "média" ? "media" : item.prioridade,
    ordem: (isFinite(maior) ? maior : 0) + indice + 1,
    ...(listaId ? { list_id: listaId } : {}),
  }));

  const { error: erroInsert } = await supabase.from("tasks").insert(registros);

  if (erroInsert) {
    throw erroInsert;
  }

  return registros.length;
}

function montarCardPlano(plano, estado) {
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
      const destino = await garantirListaDaConversa(conversa);
      const quantidade = await adicionarTarefasDoPlano(itens, destino?.id);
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

function montarCardPerguntas(bloco, estado) {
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

    await aguardarEnvioLivre();

    try {
      enviado = await enviarMensagem(mensagem, { recarregar: false });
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

function renderizarConteudoAssistant(
  bubble,
  texto,
  estadosPlano = null,
  estadosPerguntas = null,
  finalizado = false,
) {
  const { corpo, planos, perguntas, placeholderTipo } = extrairBlocos(texto, finalizado);
  bubble.innerHTML = renderMarkdown(corpo);

  if (placeholderTipo) {
    const aviso = document.createElement("div");
    aviso.className = "plano-loading";
    aviso.textContent = placeholderTipo === "perguntas"
      ? "Montando perguntas…"
      : "Montando plano de estudos…";
    bubble.appendChild(aviso);
  }

  planos.forEach((plano, indice) => {
    bubble.appendChild(montarCardPlano(plano, obterEstadoPlano(estadosPlano, indice, plano)));
  });

  perguntas.forEach((bloco, indice) => {
    bubble.appendChild(montarCardPerguntas(bloco, obterEstadoPerguntas(estadosPerguntas, indice, bloco)));
  });
}

function scrollToBottom(force = false) {
  const wrap = el.messages.parentElement;
  if (!wrap) {
    return;
  }
  const nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 120;
  if (force || nearBottom) {
    wrap.scrollTop = wrap.scrollHeight;
  }
}

function autoGrow() {
  el.messageInput.style.height = "auto";
  el.messageInput.style.height = Math.min(el.messageInput.scrollHeight, 160) + "px";
}

function atualizarBotaoEnviar() {
  if (state.sending) {
    el.sendBtn.disabled = false;
    return;
  }
  el.sendBtn.disabled = el.messageInput.value.trim() === "";
}

function setSending(sending) {
  state.sending = sending;
  el.sendBtn.classList.toggle("is-sending", sending);
  el.sendBtn.classList.toggle("is-stop", sending);
  el.sendBtn.disabled = false;
  el.sendBtn.setAttribute("aria-label", sending ? "Parar geração" : "Enviar mensagem");
  el.sendBtn.title = sending ? "Parar geração" : "Enviar mensagem";

  el.sendBtn.replaceChildren();
  const icon = criarIcone(sending ? "square" : "arrow-up");
  if (icon) {
    el.sendBtn.appendChild(icon);
  }

  el.messages.setAttribute("aria-busy", sending ? "true" : "false");
  atualizarBotaoEnviar();
}

/* ---------------- Autenticação ---------------- */

async function registrarAcesso() {
  try {
    await supabase.rpc("registrar_acesso");
  } catch (erro) {
    console.warn("Não foi possível registrar o acesso.", erro);
  }
}

async function perfilAtivo(userId) {
  const { data, error } = await supabase
    .from("profiles")
    .select("ativo")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("Erro ao carregar o perfil:", error.message);
    return false;
  }

  return data?.ativo === true;
}

async function applyGuestState() {
  closeSidebar();
  el.loginScreen.hidden = true;
  el.chatApp.hidden = false;
  el.userAvatar.textContent = "VI";
  el.userName.textContent = "Visitante";
  el.userEmail.textContent = "Salvo neste navegador";
  el.logoutBtn.hidden = true;
  await loadConversations();

  if (window.matchMedia("(min-width: 821px)").matches) {
    el.messageInput.focus();
  }
}

async function initAuth() {
  if (!AUTH_ENABLED) {
    await applyGuestState();
    return;
  }

  const { data } = await supabase.auth.getSession();
  state.session = data.session ?? null;
  await applyAuthState();

  supabase.auth.onAuthStateChange((event, session) => {
    state.session = session ?? null;
    if (event === "TOKEN_REFRESHED") {
      return;
    }
    void applyAuthState();
  });
}

async function applyAuthState() {
  if (state.session) {
    if (!(await perfilAtivo(state.session.user.id))) {
      await supabase.auth.signOut();
      el.chatApp.hidden = true;
      el.loginScreen.hidden = false;
      el.loginMessage.textContent = "Seu usuário está desativado.";
      return;
    }

    await registrarAcesso();
    const email = state.session.user.email ?? "";
    el.loginScreen.hidden = true;
    el.chatApp.hidden = false;
    el.userAvatar.textContent = iniciaisConta(email);
    el.userName.textContent = email || "Conta";
    el.userEmail.textContent = "Sessão ativa";
    el.logoutBtn.hidden = false;
    loadConversations().then(() => {
      if (window.matchMedia("(min-width: 821px)").matches) {
        el.messageInput.focus();
      }
    });
  } else {
    closeSidebar();
    el.chatApp.hidden = true;
    el.loginScreen.hidden = false;
    state.conversations = [];
    state.currentId = null;
  }
}

async function signInWithGoogle() {
  el.loginMessage.textContent = "";
  el.googleBtn.disabled = true;

  if (el.googleBtnLabel) {
    el.googleBtnLabel.textContent = "Redirecionando...";
  }

  const redirectTo = new URL("./", window.location.href).href;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo },
  });

  if (error) {
    el.loginMessage.textContent = "Não foi possível entrar: " + error.message;
    el.googleBtn.disabled = false;

    if (el.googleBtnLabel) {
      el.googleBtnLabel.textContent = "Entrar com Google";
    }
  }
}

function showLoginErrorFromUrl() {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const busca = new URLSearchParams(window.location.search);
  const error = hash.get("error_description")
    || hash.get("error")
    || busca.get("error_description")
    || busca.get("error");

  if (!error) {
    return;
  }

  try {
    el.loginMessage.textContent = decodeURIComponent(error.replace(/\+/g, " "));
  } catch (erro) {
    el.loginMessage.textContent = error;
  }
}

/* ---------------- Conversas ---------------- */

async function loadConversations() {
  if (!AUTH_ENABLED) {
    state.conversations = lerConversasLocais();
    renderConversations();

    if (state.currentId && !state.conversations.some((c) => c.id === state.currentId)) {
      state.currentId = null;
    }

    if (!state.currentId && state.conversations.length > 0) {
      await selectConversation(state.conversations[0].id);
    } else if (!state.conversations.length) {
      state.currentId = null;
      el.chatTitle.textContent = "EstudAI";
      showEmptyState();
    }
    return;
  }

  const { data, error } = await supabase
    .from("conversations")
    .select("id, title, updated_at")
    .order("updated_at", { ascending: false });

  if (error) {
    console.error("Erro ao carregar conversas:", error.message);
    return;
  }

  state.conversations = data ?? [];
  renderConversations();

  if (state.currentId && !state.conversations.some((c) => c.id === state.currentId)) {
    state.currentId = null;
  }

  if (!state.currentId && state.conversations.length > 0) {
    await selectConversation(state.conversations[0].id);
  } else if (!state.conversations.length) {
    state.currentId = null;
    el.chatTitle.textContent = "EstudAI";
    showEmptyState();
  }
}

let menuConversaAberto = null;

function fecharMenuConversa(devolverFoco = false) {
  if (!menuConversaAberto) {
    return false;
  }

  const { menu, button } = menuConversaAberto;
  menu.hidden = true;
  menu.classList.remove("is-upward");
  button.setAttribute("aria-expanded", "false");
  menuConversaAberto = null;

  if (devolverFoco && document.contains(button)) {
    button.focus();
  }

  return true;
}

function alternarFixacao(id) {
  if (state.fixadas.has(id)) {
    state.fixadas.delete(id);
    anunciar("Conversa desafixada.");
  } else {
    state.fixadas.add(id);
    anunciar("Conversa fixada no topo da lista.");
  }

  salvarFixadas();
  fecharMenuConversa();
  renderConversations();
}

function montarMenuConversa(menu, item, conversation) {
  const fixada = state.fixadas.has(conversation.id);
  const fixar = criarItemMenu(fixada ? "Desafixar conversa" : "Fixar conversa", "pin");
  fixar.addEventListener("click", () => alternarFixacao(conversation.id));

  const editar = criarItemMenu("Editar título", "pencil");
  editar.addEventListener("click", () => {
    fecharMenuConversa();
    iniciarEdicaoTitulo(item, conversation);
  });

  const excluir = criarItemMenu("Excluir", "trash-2", "is-danger");
  excluir.addEventListener("click", (event) => {
    event.stopPropagation();
    mostrarConfirmacaoExclusao(menu, conversation);
  });

  menu.replaceChildren(fixar, editar, excluir);
}

function abrirMenuPorBotao(button) {
  const row = button?.closest(".conversation-row");
  if (!row) {
    return;
  }

  const menu = row.querySelector(".conversation-menu");
  const item = row.querySelector(".conversation-item");
  const conversation = state.conversations.find((candidate) => candidate.id === row.dataset.conversationId);

  if (menu && item && conversation) {
    abrirMenuConversa(row, button, menu, item, conversation);
  }
}

function abrirMenuConversa(row, button, menu, item, conversation) {
  fecharMenuConversa();
  montarMenuConversa(menu, item, conversation);
  menu.hidden = false;
  button.setAttribute("aria-expanded", "true");
  menuConversaAberto = { row, button, menu };

  const lista = el.conversationsList.getBoundingClientRect();
  const retangulo = row.getBoundingClientRect();
  const faltaAbaixo = retangulo.bottom + menu.offsetHeight + 8 > lista.bottom;
  const cabeAcima = retangulo.top - menu.offsetHeight >= lista.top;
  menu.classList.toggle("is-upward", faltaAbaixo && cabeAcima);
  menu.scrollIntoView({ block: "nearest" });

  const destino = menu.querySelector(".conversation-menu-item, .conversation-menu-btn");
  if (destino) {
    destino.focus();
  }
}

function criarItemMenu(texto, nomeIcone, classe = "") {
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "conversation-menu-item" + (classe ? " " + classe : "");
  botao.setAttribute("role", "menuitem");

  const icone = criarIcone(nomeIcone);
  if (icone) {
    botao.appendChild(icone);
  }

  const rotulo = document.createElement("span");
  rotulo.textContent = texto;
  botao.appendChild(rotulo);

  return botao;
}

function mostrarAvisoConversa(texto) {
  const aviso = document.createElement("div");
  aviso.className = "notice error conversation-aviso";
  aviso.setAttribute("role", "status");
  aviso.textContent = texto;
  el.conversationsList.prepend(aviso);
  anunciar(texto);
  window.setTimeout(() => aviso.remove(), 4000);
}

function mostrarConfirmacaoExclusao(menu, conversation) {
  menu.replaceChildren();

  const aviso = document.createElement("p");
  aviso.className = "conversation-menu-confirm";
  aviso.textContent = "Excluir esta conversa?";

  const acoes = document.createElement("div");
  acoes.className = "conversation-menu-actions";

  const cancelar = document.createElement("button");
  cancelar.type = "button";
  cancelar.className = "conversation-menu-btn";
  cancelar.textContent = "Cancelar";
  cancelar.addEventListener("click", () => fecharMenuConversa(true));

  const excluir = document.createElement("button");
  excluir.type = "button";
  excluir.className = "conversation-menu-btn is-danger";
  excluir.textContent = "Excluir";
  excluir.addEventListener("click", async () => {
    fecharMenuConversa();
    await excluirConversa(conversation.id);
  });

  acoes.append(cancelar, excluir);
  menu.append(aviso, acoes);
  excluir.focus();
}

function iniciarEdicaoTitulo(alvo, conversation, aoTerminar = null) {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "conversation-edit-input";
  input.value = conversation.title || "";
  input.maxLength = 120;
  input.setAttribute("aria-label", "Editar título da conversa");

  let finalizado = false;

  const finalizar = async (salvar) => {
    if (finalizado) {
      return;
    }
    finalizado = true;
    aoTerminar?.(input);

    if (salvar) {
      const novo = input.value.trim();
      if (novo && novo !== conversation.title) {
        await aplicarTitulo(conversation.id, novo);
        return;
      }
    }

    renderConversations();
  };

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finalizar(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finalizar(false);
    }
  });
  input.addEventListener("blur", () => finalizar(true));

  alvo.replaceWith(input);
  input.focus();
  input.select();
}

function grupoDaConversa(conversation) {
  if (state.fixadas.has(conversation.id)) {
    return "Fixadas";
  }

  const data = new Date(conversation.updated_at).getTime();
  if (Number.isNaN(data)) {
    return "Mais antigas";
  }

  const agora = new Date();
  const inicioHoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()).getTime();

  if (data >= inicioHoje) {
    return "Hoje";
  }

  if (data >= inicioHoje - 6 * 24 * 60 * 60 * 1000) {
    return "Últimos 7 dias";
  }

  return "Mais antigas";
}

function renderConversations() {
  fecharMenuConversa();
  el.editTitleBtn.hidden = !state.currentId;
  el.conversationsList.replaceChildren();

  const termo = normalizarBusca(state.filtroConversa);
  const visiveis = state.conversations
    .filter((conversation) => {
      if (!termo) {
        return true;
      }

      if (normalizarBusca(conversation.title).includes(termo)) {
        return true;
      }

      return !AUTH_ENABLED && (conversation.messages ?? []).some((message) => (
        normalizarBusca(message.content).includes(termo)
      ));
    })
    .sort((a, b) => {
      const fixacao = Number(state.fixadas.has(b.id)) - Number(state.fixadas.has(a.id));
      if (fixacao) {
        return fixacao;
      }

      return (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0);
    });

  if (!visiveis.length) {
    const vazio = document.createElement("p");
    vazio.className = "conversation-empty";
    vazio.textContent = termo
      ? "Nenhuma conversa encontrada."
      : "Nenhuma conversa ainda. Crie uma para começar.";
    el.conversationsList.appendChild(vazio);
    return;
  }

  let grupoAtual = null;

  visiveis.forEach((conversation) => {
    const grupo = grupoDaConversa(conversation);

    if (grupo !== grupoAtual) {
      grupoAtual = grupo;
      const rotulo = document.createElement("div");
      rotulo.className = "conversation-group-label";
      rotulo.textContent = grupo;
      el.conversationsList.appendChild(rotulo);
    }

    const row = document.createElement("div");
    row.className = "conversation-row";
    row.dataset.conversationId = conversation.id;

    const item = document.createElement("button");
    item.type = "button";
    const active = conversation.id === state.currentId;
    item.className = "conversation-item" + (active ? " is-active" : "");
    item.setAttribute("aria-current", active ? "true" : "false");

    const icon = state.fixadas.has(conversation.id) ? criarIcone("pin") : null;
    if (icon) {
      item.appendChild(icon);
    }

    const title = document.createElement("span");
    title.className = "conversation-title";
    title.textContent = conversation.title || "Conversa";
    item.appendChild(title);
    item.title = conversation.title || "Conversa";
    item.addEventListener("click", () => {
      const wasOpen = el.sidebar.classList.contains("is-open");
      selectConversation(conversation.id);
      if (wasOpen) {
        closeSidebar(telaDeToque());
        focarCampoMensagem();
      }
    });

    const options = document.createElement("button");
    options.type = "button";
    options.className = "conversation-options";
    options.setAttribute("aria-label", `Opções da conversa: ${conversation.title || "Conversa"}`);
    options.setAttribute("aria-haspopup", "menu");
    options.setAttribute("aria-expanded", "false");

    const dots = criarIcone("more-horizontal");
    if (dots) {
      options.appendChild(dots);
    } else {
      options.textContent = "⋯";
    }

    const menu = document.createElement("div");
    menu.className = "conversation-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;

    options.addEventListener("click", () => {
      if (menuConversaAberto && menuConversaAberto.menu === menu) {
        fecharMenuConversa(true);
      } else {
        abrirMenuConversa(row, options, menu, item, conversation);
      }
    });

    row.append(item, options, menu);
    el.conversationsList.appendChild(row);
  });
}

async function excluirConversa(id) {
  const conversa = state.conversations.find((item) => item.id === id);
  if (!conversa) {
    return;
  }

  const eraAtual = id === state.currentId;

  if (AUTH_ENABLED) {
    const { error } = await supabase.from("conversations").delete().eq("id", id);
    if (error) {
      mostrarAvisoConversa("Não foi possível excluir esta conversa.");
      return;
    }
  }

  state.conversations = state.conversations.filter((item) => item.id !== id);
  state.fixadas.delete(id);
  salvarFixadas();
  anunciar("Conversa excluída.");

  if (!AUTH_ENABLED) {
    salvarConversasLocais();
  }

  if (state.conversations.length === 0) {
    state.currentId = null;
    renderConversations();
    await createConversation();
    return;
  }

  if (eraAtual) {
    state.currentId = state.conversations[0].id;
    el.chatTitle.textContent = state.conversations[0].title || "Conversa";
    await selectConversation(state.currentId);
    return;
  }

  renderConversations();
}

async function createConversation() {
  if (!AUTH_ENABLED) {
    const conversa = {
      id: gerarIdLocal(),
      title: "Nova conversa",
      updated_at: new Date().toISOString(),
      messages: [],
    };

    state.conversations.unshift(conversa);
    state.currentId = conversa.id;
    el.chatTitle.textContent = conversa.title;
    salvarConversasLocais();
    anunciar("Nova conversa criada.");
    renderConversations();
    showEmptyState();
    return conversa.id;
  }

  if (!state.session) {
    return null;
  }

  const { data, error } = await supabase
    .from("conversations")
    .insert({ user_id: state.session.user.id, title: "Nova conversa" })
    .select("id, title, updated_at")
    .single();

  if (error) {
    console.error("Erro ao criar conversa:", error.message);
    return null;
  }

  state.conversations.unshift(data);
  state.currentId = data.id;
  el.chatTitle.textContent = data.title;
  renderConversations();
  anunciar("Nova conversa criada.");
  showEmptyState();
  return data.id;
}

async function selectConversation(id) {
  state.currentId = id;
  const conversation = state.conversations.find((c) => c.id === id);
  el.chatTitle.textContent = conversation?.title ?? "Conversa";
  renderConversations();

  if (!AUTH_ENABLED) {
    renderMessages(conversation?.messages ?? []);
    return;
  }

  const { data, error } = await supabase
    .from("messages")
    .select("id, role, content, created_at")
    .eq("conversation_id", id)
    .order("created_at", { ascending: true });

  if (state.currentId !== id) {
    return;
  }

  if (error) {
    console.error("Erro ao carregar mensagens:", error.message);
    return;
  }

  renderMessages(data ?? []);
}

function semTitulo(conversationId) {
  return state.conversations.find((c) => c.id === conversationId)?.title === "Nova conversa";
}

async function aplicarTitulo(conversationId, title) {
  const conversation = state.conversations.find((c) => c.id === conversationId);
  if (!conversation || !title.trim()) {
    return;
  }

  const tituloAnterior = conversation.title;
  conversation.title = title.trim();

  if (state.currentId === conversationId) {
    el.chatTitle.textContent = conversation.title;
  }

  anunciar("Título da conversa atualizado.");

  if (!AUTH_ENABLED) {
    conversation.updated_at = new Date().toISOString();
    salvarConversasLocais();
    renderConversations();
    await renomearListaDaConversa(conversationId, tituloAnterior, conversation.title);
    return;
  }

  const { error } = await supabase
    .from("conversations")
    .update({ title: conversation.title })
    .eq("id", conversationId);

  if (!error) {
    renderConversations();
    await renomearListaDaConversa(conversationId, tituloAnterior, conversation.title);
  }
}

/* ---------------- Mensagens ---------------- */

function showEmptyState() {
  el.messages.replaceChildren();
  el.emptyState.hidden = false;
}

function renderMessages(messages) {
  el.messages.replaceChildren();

  if (!messages.length) {
    el.emptyState.hidden = false;
    return;
  }

  el.emptyState.hidden = true;
  messages.forEach((message, indice) => {
    appendMessage(message.role, message.content, AUTH_ENABLED ? message.id : indice);
  });
  scrollToBottom(true);
}

function criarBotaoAcao(acao, texto, nomeIcone, aoClicar) {
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "message-action";
  botao.dataset.acao = acao;
  botao.setAttribute("aria-label", texto);
  botao.title = texto;

  const icone = criarIcone(nomeIcone);
  if (icone) {
    botao.appendChild(icone);
  }

  const rotulo = document.createElement("span");
  rotulo.textContent = texto;
  botao.appendChild(rotulo);

  botao.addEventListener("click", aoClicar);
  return botao;
}

function atualizarAcoesMensagens() {
  const assistentes = [...el.messages.querySelectorAll(".msg-assistant")];
  const ultimo = assistentes[assistentes.length - 1];

  el.messages.querySelectorAll(".message-action[data-acao='regenerar']").forEach((botao) => {
    botao.hidden = !ultimo || botao.closest(".msg") !== ultimo;
  });
}

function criarAcoesMensagem(row, role) {
  const acoes = document.createElement("div");
  acoes.className = "message-actions";

  const copiar = criarBotaoAcao("copiar", "Copiar", "copy", () => {
    const bruto = row.dataset.conteudo ?? "";
    const conteudo = role === "assistant" ? extrairBlocos(bruto, true).corpo.trim() : bruto;
    void copiarTexto(conteudo, copiar);
  });
  acoes.appendChild(copiar);

  if (role === "user") {
    acoes.appendChild(criarBotaoAcao("editar", "Editar mensagem", "pencil", () => {
      iniciarEdicaoMensagem(row);
    }));
  }

  if (role === "assistant") {
    acoes.appendChild(criarBotaoAcao("regenerar", "Regenerar resposta", "rotate-ccw", () => {
      void regenerarResposta(row);
    }));
  }

  return acoes;
}

async function copiarTexto(texto, botao) {
  if (!texto) {
    return;
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto);
    } else {
      const temporario = document.createElement("textarea");
      temporario.value = texto;
      temporario.style.position = "fixed";
      temporario.style.opacity = "0";
      document.body.appendChild(temporario);
      temporario.select();
      document.execCommand("copy");
      temporario.remove();
    }

    const rotulo = botao.querySelector("span");
    const original = rotulo?.textContent;
    if (rotulo) {
      rotulo.textContent = "Copiado!";
    }
    botao.classList.add("is-done");
    anunciar("Texto copiado.");

    window.setTimeout(() => {
      if (rotulo && original) {
        rotulo.textContent = original;
      }
      botao.classList.remove("is-done");
    }, 1800);
  } catch {
    anunciar("Não foi possível copiar o texto.");
  }
}

function iniciarEdicaoMensagem(row) {
  if (state.sending || !row) {
    return;
  }

  const identificador = row.dataset.messageId || "";
  const textoOriginal = row.dataset.conteudo ?? "";

  if (!identificador || !textoOriginal) {
    anunciar("Não foi possível editar esta mensagem.");
    return;
  }

  const bubble = row.querySelector(".bubble");
  const acoes = row.querySelector(".message-actions");

  if (!bubble || !acoes) {
    return;
  }

  const area = document.createElement("textarea");
  area.className = "message-edit";
  area.value = textoOriginal;
  area.maxLength = 4000;
  area.setAttribute("aria-label", "Editar mensagem enviada");

  const barra = document.createElement("div");
  barra.className = "message-edit-actions";

  const restaurar = () => {
    row.replaceChildren(bubble, acoes);
    const botaoEditar = acoes.querySelector("[data-acao='editar']");
    if (botaoEditar) {
      botaoEditar.focus();
    }
  };

  const salvar = () => {
    const novo = area.value.trim();
    if (!novo || novo === textoOriginal) {
      restaurar();
      return;
    }
    void editarMensagemUsuario(state.currentId, identificador, novo);
  };

  const cancelar = criarBotaoAcao("cancelar", "Cancelar", "x", restaurar);
  const confirmar = criarBotaoAcao("confirmar", "Salvar e reenviar", "check", salvar);

  area.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      restaurar();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      salvar();
    }
  });

  barra.append(cancelar, confirmar);
  row.replaceChildren(area, barra);
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
}

async function editarMensagemUsuario(conversationId, identificador, novoTexto) {
  if (state.sending || !conversationId) {
    return;
  }

  if (AUTH_ENABLED) {
    const { data, error } = await supabase
      .from("messages")
      .select("id, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });

    if (error || !data) {
      anunciar("Não foi possível carregar a mensagem.");
      return;
    }

    const indice = data.findIndex((message) => message.id === identificador);
    if (indice === -1) {
      anunciar("Não foi possível editar a mensagem.");
      return;
    }

    const removidas = await supabase
      .from("messages")
      .delete()
      .in("id", data.slice(indice).map((message) => message.id));

    if (removidas.error) {
      anunciar("Não foi possível editar a mensagem.");
      return;
    }

    const salvou = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "user",
      content: novoTexto,
      created_at: data[indice].created_at,
    });

    if (salvou.error) {
      anunciar("Não foi possível salvar a mensagem editada.");
      return;
    }

    await selectConversation(conversationId);
  } else {
    const conversa = state.conversations.find((item) => item.id === conversationId);
    const indice = Number(identificador);

    if (!conversa || !Number.isInteger(indice) || !conversa.messages[indice]) {
      anunciar("Não foi possível editar a mensagem.");
      return;
    }

    const criadoEm = conversa.messages[indice].created_at;
    conversa.messages.splice(indice);
    conversa.messages.push({
      role: "user",
      content: novoTexto,
      created_at: criadoEm ?? new Date().toISOString(),
    });
    conversa.updated_at = new Date().toISOString();
    salvarConversasLocais();
    renderMessages(conversa.messages);
    renderConversations();
  }

  anunciar("Mensagem editada. Gerando nova resposta.");
  await gerarResposta(conversationId, novoTexto, true);
}

async function regenerarResposta(row) {
  if (state.sending || !row) {
    return;
  }

  let textoUsuario = "";
  let anterior = row.previousElementSibling;

  while (anterior) {
    if (anterior.classList.contains("msg-user")) {
      textoUsuario = anterior.dataset.conteudo ?? "";
      break;
    }
    anterior = anterior.previousElementSibling;
  }

  if (!textoUsuario.trim()) {
    anunciar("Não encontrei a pergunta desta resposta.");
    return;
  }

  if (AUTH_ENABLED) {
    const { data, error } = await supabase
      .from("messages")
      .select("id, role")
      .eq("conversation_id", state.currentId)
      .order("created_at", { ascending: true });

    if (error || !data) {
      anunciar("Não foi possível regenerar a resposta.");
      return;
    }

    const respostas = data.filter((message) => message.role === "assistant");
    if (respostas.length) {
      const removida = await supabase
        .from("messages")
        .delete()
        .eq("id", respostas[respostas.length - 1].id);

      if (removida.error) {
        anunciar("Não foi possível regenerar a resposta.");
        return;
      }
    }
  } else {
    const conversa = state.conversations.find((item) => item.id === state.currentId);
    if (conversa) {
      const indice = conversa.messages.map((message) => message.role).lastIndexOf("assistant");
      if (indice !== -1) {
        conversa.messages.splice(indice, 1);
      }
      salvarConversasLocais();
      renderMessages(conversa.messages);
    }
  }

  row.remove();
  atualizarAcoesMensagens();
  anunciar("Gerando nova resposta...");
  await gerarResposta(state.currentId, textoUsuario.trim(), true);
}

async function gerarResposta(conversationId, texto, isRetry = false) {
  state.abortController = new AbortController();
  setSending(true);

  try {
    await runAssistantReply(conversationId, texto, isRetry);
  } finally {
    state.abortController = null;
    setSending(false);
    if (!AUTH_ENABLED) {
      salvarConversasLocais();
    }
    renderConversations();
  }
}

function appendMessage(role, text, identificador = null) {
  el.emptyState.hidden = true;

  const conteudo = role === "assistant" ? normalizarErroVisivel(text) : String(text ?? "");
  const row = document.createElement("div");
  row.className = "msg msg-" + role;
  row.dataset.messageId = identificador === null || identificador === undefined ? "" : String(identificador);
  row.dataset.conteudo = conteudo;

  const bubble = document.createElement("div");
  bubble.className = "bubble";

  if (role === "assistant") {
    renderizarConteudoAssistant(bubble, conteudo, null, null, true);
  } else {
    bubble.textContent = conteudo;
  }

  row.appendChild(bubble);
  row.appendChild(criarAcoesMensagem(row, role));
  el.messages.appendChild(row);
  atualizarAcoesMensagens();
  scrollToBottom(true);
  return bubble;
}

function appendTyping() {
  el.emptyState.hidden = true;

  const row = document.createElement("div");
  row.className = "msg msg-assistant msg-typing";
  row.setAttribute("aria-label", "EstudAI está digitando");

  const bubble = document.createElement("div");
  bubble.className = "bubble typing";
  bubble.innerHTML =
    '<span class="dot"></span><span class="dot"></span><span class="dot"></span>';

  row.appendChild(bubble);
  el.messages.appendChild(row);
  scrollToBottom(true);
  return row;
}

function appendError(text, onRetry) {
  el.emptyState.hidden = true;

  const row = document.createElement("div");
  row.className = "msg msg-assistant msg-error";

  const bubble = document.createElement("div");
  bubble.className = "bubble";

  const message = document.createElement("p");
  message.textContent = text;
  bubble.appendChild(message);

  if (onRetry) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "retry-btn";

    const retryIcon = criarIcone("rotate-ccw");
    if (retryIcon) {
      retry.appendChild(retryIcon);
    }

    const retryLabel = document.createElement("span");
    retryLabel.textContent = "Tentar novamente";
    retry.appendChild(retryLabel);
    retry.addEventListener("click", onRetry);
    bubble.appendChild(retry);
  }

  row.appendChild(bubble);
  el.messages.appendChild(row);
  scrollToBottom(true);
  return row;
}

async function runAssistantReply(conversationId, text, isRetry = false) {
  let typingRow = appendTyping();
  let assistantBubble = null;
  let accumulated = "";
  let hasContent = false;
  let truncationReason = "";
  let estadosPlano = new Map();
  let estadosPerguntas = new Map();

  const removeTyping = () => {
    if (typingRow && typingRow.isConnected) {
      typingRow.remove();
    }
    typingRow = null;
  };

  const showTyping = () => {
    removeTyping();
    typingRow = appendTyping();
  };

  const createBubble = (prefix = "") => {
    removeTyping();
    assistantBubble = appendMessage("assistant", "");
    accumulated = prefix;
    estadosPlano = new Map();
    estadosPerguntas = new Map();

    if (prefix) {
      renderizarConteudoAssistant(assistantBubble, accumulated, estadosPlano, estadosPerguntas);
    }
  };

  const finalizeSegment = () => {
    if (!assistantBubble) {
      return;
    }

    const conteudoFinal = normalizarErroVisivel(accumulated);
    const linha = assistantBubble.closest(".msg");
    if (linha) {
      linha.dataset.conteudo = conteudoFinal;
    }
    renderizarConteudoAssistant(assistantBubble, conteudoFinal, estadosPlano, estadosPerguntas, true);
    atualizarAcoesMensagens();

    const content = conteudoFinal.trim();

    if (content) {
      hasContent = true;

      if (!AUTH_ENABLED) {
        salvarMensagemLocal(conversationId, "assistant", content);
      }
    } else {
      assistantBubble.closest(".msg")?.remove();
    }

    assistantBubble = null;
    accumulated = "";
  };

  try {
    await streamReply(conversationId, text, {
      onSegmentStart: (prefix) => {
        finalizeSegment();

        if (prefix) {
          createBubble(prefix);
        } else if (!typingRow) {
          showTyping();
        }
      },
      onDelta: (delta) => {
        if (!assistantBubble) {
          createBubble();
        }

        accumulated += delta;
        renderizarConteudoAssistant(assistantBubble, accumulated, estadosPlano, estadosPerguntas);
        scrollToBottom();
      },
      onSegmentEnd: ({ continue: willContinue }) => {
        finalizeSegment();

        if (willContinue) {
          showTyping();
        }
      },
      onTruncated: (reason) => {
        truncationReason = reason;
      },
      onTitle: (titulo) => {
        // Um título escrito pelo aluno durante a resposta tem preferência.
        if (semTitulo(conversationId)) {
          aplicarTitulo(conversationId, titulo);
        }
      },
    }, isRetry);

    finalizeSegment();
    removeTyping();

    if (truncationReason) {
      appendError(
        "A resposta atingiu o limite de continuação. Envie \"continue\" para seguir de onde parei.",
        null,
      );
    }

    if (!hasContent) {
      const errorRow = appendError("Não obtive resposta. Tente novamente.", () => {
        errorRow.remove();
        runAssistantReply(conversationId, text, true);
      });
      return;
    }
  } catch (error) {
    finalizeSegment();
    removeTyping();

    if (error && error.name === "AbortError") {
      return;
    }

    console.error(error);

    if (error && error.status === 401) {
      if (!AUTH_ENABLED) {
        appendError("IA indisponível no modo visitante. Publique a função chat.", null);
        return;
      }

      await handleSessionExpired();
      return;
    }

    if (error && error.status === 429) {
      appendError("Limite diário da IA atingido. Tente novamente mais tarde.", null);
      return;
    }

    const errorRow = appendError(
      "Erro ao responder. Verifique sua conexão e tente novamente.",
      () => {
        errorRow.remove();
        runAssistantReply(conversationId, text, true);
      },
    );
  }
}

async function handleSessionExpired() {
  el.loginMessage.textContent = "Sua sessão expirou. Entre novamente.";
  await supabase.auth.signOut();
}

async function onSubmit(event) {
  event.preventDefault();

  if (state.sending) {
    if (state.abortController) {
      state.abortController.abort();
    }
    return;
  }

  if (AUTH_ENABLED && !state.session) {
    return;
  }

  const text = el.messageInput.value.trim();
  if (!text) {
    return;
  }

  el.messageInput.value = "";
  autoGrow();
  atualizarBotaoEnviar();

  await enviarMensagem(text);
}

async function aguardarEnvioLivre() {
  const inicio = Date.now();

  while (state.sending && Date.now() - inicio < 120000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function enviarMensagem(texto, { recarregar = true } = {}) {
  const text = String(texto ?? "").trim();

  if (!text || state.sending || (AUTH_ENABLED && !state.session)) {
    return false;
  }

  let conversationId = state.currentId;
  if (!conversationId) {
    conversationId = await createConversation();
    if (!conversationId) {
      return false;
    }
  }

  let indiceUsuario = null;

  if (!AUTH_ENABLED) {
    salvarMensagemLocal(conversationId, "user", text);
    const conversaLocal = state.conversations.find((item) => item.id === conversationId);
    indiceUsuario = Math.max((conversaLocal?.messages.length ?? 1) - 1, 0);
  }

  state.abortController = new AbortController();
  setSending(true);
  appendMessage("user", text, AUTH_ENABLED ? null : indiceUsuario);

  try {
    await runAssistantReply(conversationId, text);
  } finally {
    state.abortController = null;
    setSending(false);

    if (recarregar) {
      focarCampoMensagem();
      await loadConversations();
      if (AUTH_ENABLED && state.currentId === conversationId) {
        await selectConversation(conversationId);
      }
    } else {
      if (!AUTH_ENABLED) {
        state.conversations.sort(
          (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
        );
      }
      renderConversations();
    }
  }

  return true;
}

// Limites do histórico de visitante, alinhados à função chat
// (MAX_HISTORY_MESSAGES, MAX_INPUT_CHARS e MAX_BODY_BYTES, com folga no corpo).
const MAX_MENSAGENS_HISTORICO = 20;
const MAX_CARACTERES_MENSAGEM = 4000;
const MAX_CARACTERES_CORPO = 30 * 1024;

// Mantém as mensagens mais recentes que cabem no orçamento do corpo em JSON.
function limitarHistorico(historico, orcamento) {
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

async function streamReply(conversationId, content, handlers = {}, isRetry = false) {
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
    try {
      const payload = await response.json();
      if (payload?.error) {
        message = payload.error;
      }
    } catch {
      /* resposta sem JSON */
    }
    const error = new Error(message);
    error.status = response.status;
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

/* ---------------- Sidebar mobile ---------------- */

function telaDeToque() {
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

// Em telas de toque, focar o campo abriria o teclado sem o usuário pedir.
function focarCampoMensagem() {
  if (!telaDeToque()) {
    el.messageInput.focus();
  }
}

// Com as conversas abertas, o conteúdo de trás sai da navegação por teclado e leitor de tela.
function definirFundoInerte(inerte) {
  document.querySelector(".chat-main").inert = inerte;
}

function openSidebar() {
  el.sidebar.classList.add("is-open");
  definirFundoInerte(true);
  el.sidebarToggle.setAttribute("aria-expanded", "true");
  const firstItem = el.conversationsList.querySelector("button")
    || el.sidebar.querySelector(".btn-new");
  if (firstItem) {
    firstItem.focus();
  }
}

function closeSidebar(returnFocus = false) {
  fecharMenuConversa();
  el.sidebar.classList.remove("is-open");
  definirFundoInerte(false);
  el.sidebarToggle.setAttribute("aria-expanded", "false");
  if (returnFocus) {
    el.sidebarToggle.focus();
  }
}

/* ---------------- Eventos ---------------- */

function bindEvents() {
  state.fixadas = lerFixadas();

  if (el.guestHint) {
    el.guestHint.hidden = AUTH_ENABLED;
  }

  if (window.OrganizaTema) {
    window.OrganizaTema.montarBotao(el.loginThemeSlot);
    window.OrganizaTema.montarBotao(el.themeSlot);
    window.OrganizaTema.montarBotao(el.headerThemeSlot);

    if (typeof window.OrganizaTema.montarCor === "function") {
      window.OrganizaTema.montarCor(el.loginAccentSlot);
      window.OrganizaTema.montarCor(el.accentSlot);
    }
  }

  el.googleBtn.addEventListener("click", signInWithGoogle);
  el.logoutBtn.addEventListener("click", () => supabase.auth.signOut());

  const abrirNovaConversa = async () => {
    await createConversation();
    closeSidebar();
    el.messageInput.focus();
  };
  el.newConversationBtn.addEventListener("click", abrirNovaConversa);
  el.newConversationTop.addEventListener("click", abrirNovaConversa);

  el.editTitleBtn.addEventListener("click", () => {
    const conversation = state.conversations.find((item) => item.id === state.currentId);
    if (!conversation) {
      return;
    }
    el.editTitleBtn.hidden = true;
    iniciarEdicaoTitulo(el.chatTitle, conversation, (input) => {
      input.replaceWith(el.chatTitle);
      el.editTitleBtn.hidden = false;
    });
  });

  el.conversationSearch?.addEventListener("input", () => {
    state.filtroConversa = el.conversationSearch.value;
    renderConversations();
  });

  el.conversationSearch?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !el.conversationSearch.value) {
      return;
    }

    event.preventDefault();
    el.conversationSearch.value = "";
    state.filtroConversa = "";
    renderConversations();
  });

  el.composer.addEventListener("submit", onSubmit);

  el.messageInput.addEventListener("input", () => {
    autoGrow();
    atualizarBotaoEnviar();
  });
  el.messageInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) {
      return;
    }

    // No teclado virtual não há Shift+Enter: Enter quebra linha e o botão envia.
    if (!telaDeToque() || event.ctrlKey || event.metaKey) {
      event.preventDefault();
      el.composer.requestSubmit();
    }
  });

  el.emptyState.querySelectorAll(".suggestion").forEach((button) => {
    button.addEventListener("click", () => {
      el.messageInput.value = button.dataset.prompt ?? "";
      autoGrow();
      atualizarBotaoEnviar();
      el.composer.requestSubmit();
    });
  });

  el.sidebarToggle.addEventListener("click", () => {
    if (el.sidebar.classList.contains("is-open")) {
      closeSidebar();
    } else {
      openSidebar();
    }
  });
  el.navEstudar.addEventListener("click", (event) => {
    event.preventDefault();
    closeSidebar();
  });
  window.matchMedia(TELA_COMPACTA)
    .addEventListener("change", (event) => {
      if (!event.matches && el.sidebar.classList.contains("is-open")) {
        closeSidebar();
      }
    });

  el.conversationsList.addEventListener("keydown", (event) => {
    const teclas = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!teclas.includes(event.key)) {
      return;
    }

    const alvo = event.target;

    if (alvo instanceof Element && alvo.classList.contains("conversation-options")) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        abrirMenuPorBotao(alvo);
      }
      return;
    }

    if (!menuConversaAberto || !(alvo instanceof Node)
      || !menuConversaAberto.menu.contains(alvo)) {
      return;
    }

    const itens = [...menuConversaAberto.menu.querySelectorAll(
      ".conversation-menu-item, .conversation-menu-btn",
    )].filter((botao) => !botao.disabled);

    if (!itens.length) {
      return;
    }

    event.preventDefault();
    const atual = itens.indexOf(document.activeElement);
    let proximo;

    if (event.key === "Home") {
      proximo = 0;
    } else if (event.key === "End") {
      proximo = itens.length - 1;
    } else if (event.key === "ArrowDown") {
      proximo = atual < 0 ? 0 : (atual + 1) % itens.length;
    } else {
      proximo = atual <= 0 ? itens.length - 1 : atual - 1;
    }

    itens[proximo].focus();
  });

  document.addEventListener("click", (event) => {
    if (!menuConversaAberto) {
      return;
    }

    const alvo = event.target;
    const caminho = typeof event.composedPath === "function" ? event.composedPath() : [];
    const dentroMenu = caminho.includes(menuConversaAberto.menu)
      || (alvo instanceof Node && menuConversaAberto.menu.contains(alvo));
    const dentroBotao = caminho.includes(menuConversaAberto.button)
      || (alvo instanceof Node && menuConversaAberto.button.contains(alvo));

    if (dentroBotao) {
      return;
    }

    if (dentroMenu) {
      const interativo = alvo instanceof Element
        ? alvo.closest(".conversation-menu-item, .conversation-menu-btn, .conversation-edit-input")
        : null;
      if (!interativo) {
        fecharMenuConversa();
      }
      return;
    }

    fecharMenuConversa();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    if (fecharMenuConversa(true)) {
      return;
    }

    if (el.sidebar.classList.contains("is-open")) {
      closeSidebar(true);
    }
  });
}

/* ---------------- Início ---------------- */

showLoginErrorFromUrl();
bindEvents();
initAuth();
