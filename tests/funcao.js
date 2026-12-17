// Carrega a função chat (Deno) dentro do Node, com a IA e o banco simulados.

'use strict';

const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const ORIGEM = 'http://localhost:3000';
const pasta = path.join(__dirname, '..', 'supabase', 'functions', 'chat');
const importar = (arquivo) => import(pathToFileURL(path.join(pasta, arquivo)).href);
const fetchReal = globalThis.fetch;

// respostas: fila do que a IA devolve (texto, função que recebe o pedido, status de erro ou ReadableStream).
const ia = { pedidos: [], respostas: [], responder: null, liberado: true };

async function carregarFuncao() {
  globalThis.limiteLiberado = () => ia.liberado;
  registerHooks({
    resolve: (alvo, contexto, seguir) => (alvo.startsWith('https://esm.sh/')
      ? {
        url: 'data:text/javascript,export const createClient=()=>({'
          + 'rpc:async()=>({data:globalThis.limiteLiberado()}),auth:{getUser:async()=>({data:{user:null}})}})',
        shortCircuit: true,
      }
      : seguir(alvo, contexto)),
  });

  const ambiente = { GROQ_API_KEY: 'x', SUPABASE_URL: 'http://banco.test', SUPABASE_ANON_KEY: 'x' };
  globalThis.Deno = { env: { get: (nome) => ambiente[nome] }, serve: (fn) => { ia.responder = fn; } };
  globalThis.fetch = async (_, opcoes) => {
    const pedido = JSON.parse(opcoes.body);
    ia.pedidos.push(pedido);
    const proxima = ia.respostas.shift();
    const texto = typeof proxima === 'function' ? proxima(pedido) : proxima;
    if (texto instanceof ReadableStream) {
      return new Response(texto);
    }
    return typeof texto === 'number'
      ? new Response('falha', { status: texto })
      : new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: texto }, finish_reason: 'stop' }] })}\n\n`);
  };
  await importar('index.ts');
}

function descarregarFuncao() {
  globalThis.fetch = fetchReal;
  delete globalThis.Deno;
  delete globalThis.limiteLiberado;
}

module.exports = { ORIGEM, ia, importar, carregarFuncao, descarregarFuncao };
