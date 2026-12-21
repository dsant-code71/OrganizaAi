import { gerarIdLocal, renomearLista } from "../core/tarefas.js";
import { contaDasTarefas, ligarEnvio, montarCardPerguntas, montarCardPlano } from "./cartoes.js";
import { AUTH_ENABLED } from "./config.js";
import { semTitulo, streamReply } from "./envio.js";
import {
  anunciar,
  CHAVE_CONVERSAS_VISITANTE,
  CHAVE_FIXADAS_VISITANTE,
  CHAVE_PERGUNTA_PENDENTE,
  criarIcone,
  el,
  state,
  supabase,
  TELA_COMPACTA,
} from "./estado.js";
import { normalizarErroVisivel, renderMarkdown } from "./markdown.js";
import { extrairBlocos, obterEstadoPerguntas, obterEstadoPlano } from "./plano-e-perguntas.js";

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

  await atenderPerguntaPendente();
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
      return atenderPerguntaPendente();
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
      el.chatTitle.textContent = "ExplicAI";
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
    el.chatTitle.textContent = "ExplicAI";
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
    await renomearLista(conversationId, tituloAnterior, conversation.title, contaDasTarefas());
    return;
  }

  const { error } = await supabase
    .from("conversations")
    .update({ title: conversation.title })
    .eq("id", conversationId);

  if (!error) {
    renderConversations();
    await renomearLista(conversationId, tituloAnterior, conversation.title, contaDasTarefas());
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
  row.setAttribute("aria-label", "ExplicAI está digitando");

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
      appendError(
        error.motivo === "limite-por-hora"
          ? "Você atingiu o limite de pedidos por hora. Tente de novo em até uma hora."
          : "O limite gratuito da IA acabou em todos os provedores. Tente de novo mais tarde.",
        null,
      );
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

// Pergunta que veio do TreinAI: abre uma conversa nova e já pede a explicação.
async function atenderPerguntaPendente() {
  let pergunta = null;

  try {
    pergunta = window.sessionStorage.getItem(CHAVE_PERGUNTA_PENDENTE);
    window.sessionStorage.removeItem(CHAVE_PERGUNTA_PENDENTE);
  } catch (erro) {
    console.error("Não foi possível ler a pergunta do TreinAI.", erro);
  }

  if (pergunta && await createConversation()) {
    await enviarMensagem(pergunta);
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

ligarEnvio({ aguardarEnvioLivre, enviarMensagem });
showLoginErrorFromUrl();
bindEvents();
initAuth();
