// Interruptor global da autenticação.
// false = modo visitante local (sem login, dados no localStorage).
// true  = fluxo normal com Google OAuth e Supabase.
window.ORGANIZAAI_AUTH_ENABLED = false;
window.ORGANIZAAI_SUPABASE_URL = 'https://zuucmcmaexwvxypsgfks.supabase.co';
// Client ID do Google (público, como a publishable key). O segredo fica só no Supabase.
window.ORGANIZAAI_GOOGLE_CLIENT_ID = '116461329017-apsc687dt0g6m0gf2gkq07o1356n3l39.apps.googleusercontent.com';
window.ORGANIZAAI_SUPABASE_KEY = 'sb_publishable_XtSStg3PPKWmmr_nIqpZFQ_N-C1icfu';
window.ORGANIZAAI_BASE_PATH = '';
window.organizaaiBaseUrl = window.location.origin + window.ORGANIZAAI_BASE_PATH + '/';
