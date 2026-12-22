// Estado compartilhado do ExplicAI: elementos da página, conversas e avisos para leitores de tela.

export const supabase = window.organizaaiClient;

export const el = {
  chatApp: document.getElementById("chatApp"),
  sidebar: document.getElementById("sidebar"),
  sidebarToggle: document.getElementById("sidebarToggle"),
  navEstudar: document.getElementById("navEstudar"),
  headerThemeSlot: document.getElementById("headerThemeSlot"),
  newConversationTop: document.getElementById("newConversationTop"),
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
  entrarLink: document.getElementById("entrarLink"),
};

export const state = {
  session: null,
  // Motivo mostrado no login quando a sessão cai no meio do uso (ex.: "sessao").
  motivoSaida: "",
  conversations: [],
  currentId: null,
  sending: false,
  abortController: null,
  filtroConversa: "",
  fixadas: new Set(),
};

// Mesmo ponto em que app.css troca a barra lateral pela barra inferior.
export const TELA_COMPACTA = "(max-width: 820px), (max-height: 520px) and (orientation: landscape)";

export const CHAVE_CONVERSAS_VISITANTE = "organizaai.estudai.visitante.v1";
export const CHAVE_FIXADAS_VISITANTE = "organizaai.estudai.fixadas.v1";
// Pergunta deixada pelo TreinAI em "Entender no ExplicAI" (assets/js/treino/treinai.js).
export const CHAVE_PERGUNTA_PENDENTE = "organizaai.estudai.pergunta.v1";

export function criarIcone(nome) {
  return window.OrganizaIcons ? window.OrganizaIcons.criar(nome) : null;
}

let anuncioTimer = null;

export function anunciar(texto) {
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
