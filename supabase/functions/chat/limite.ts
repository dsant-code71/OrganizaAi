// Limite de pedidos por hora, por visitante (IP com hash) ou por usuário.

import { RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_SECONDS } from "./config.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";

export async function hashKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

export async function allowsRequest(
  supabaseUrl: string,
  serviceKey: string,
  chave: string,
): Promise<boolean> {
  // Só a função registra pedidos: o contador não aceita chamadas vindas do navegador.
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("registrar_chat_request", {
    p_chave: chave,
    p_limite: RATE_LIMIT_MAX,
    p_janela_segundos: RATE_LIMIT_WINDOW_SECONDS,
  });

  if (error) {
    console.error("Erro ao aplicar limite de uso:", error.message);
    return false;
  }

  return data === true;
}
