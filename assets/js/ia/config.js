// Configuração pública do Supabase (segura para o navegador).
// A proteção real dos dados vem das políticas RLS no banco.
export const SUPABASE_URL = window.ORGANIZAAI_SUPABASE_URL;
export const SUPABASE_ANON_KEY = window.ORGANIZAAI_SUPABASE_KEY;
export const CHAT_FUNCTION = "chat";
// true = esta visita usa a conta (login ligado e sessão salva); false = modo visitante.
// Quem decide é assets/js/core/acesso.js, antes de a página montar.
export const AUTH_ENABLED = window.ORGANIZAAI_MODO_CONTA === true;
