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
// enderecos: para onde foi cada pedido. lembrarLimites: mantém a fila de provedores entre os pedidos.
// clientes: chave usada em cada cliente do banco criado pela função.
const ia = {
  pedidos: [], enderecos: [], respostas: [], clientes: [], responder: null, liberado: true, lembrarLimites: false,
  ambiente: { GROQ_API_KEY: 'x', SUPABASE_URL: 'http://banco.test', SUPABASE_ANON_KEY: 'x', SUPABASE_SERVICE_ROLE_KEY: 'servico' },
};

// Como o fetch real: abortar o pedido também derruba a leitura da resposta.
function comSinal(resposta, sinal) {
  if (!sinal || !resposta.body) {
    return resposta;
  }
  const leitor = resposta.body.getReader();
  const abortado = new Promise((_, rejeitar) => {
    const falhar = () => rejeitar(new DOMException('Pedido cancelado.', 'AbortError'));
    if (sinal.aborted) {
      falhar();
    }
    sinal.addEventListener('abort', falhar, { once: true });
  });
  abortado.catch(() => {});
  return new Response(new ReadableStream({
    async pull(controle) {
      try {
        const { done, value } = await Promise.race([leitor.read(), abortado]);
        if (done) {
          controle.close();
        } else {
          controle.enqueue(value);
        }
      } catch (erro) {
        leitor.cancel(erro).catch(() => {});
        controle.error(erro);
      }
    },
    cancel: (motivo) => leitor.cancel(motivo),
  }), { status: resposta.status, headers: resposta.headers });
}

async function carregarFuncao() {
  globalThis.limiteLiberado = () => ia.liberado;
  globalThis.clienteCriado = (chave) => ia.clientes.push(chave);
  registerHooks({
    resolve: (alvo, contexto, seguir) => (alvo.startsWith('https://esm.sh/')
      ? {
        url: 'data:text/javascript,export const createClient=(url,chave)=>(globalThis.clienteCriado(chave),{'
          + 'rpc:async()=>({data:globalThis.limiteLiberado()}),auth:{getUser:async()=>({data:{user:null}})}})',
        shortCircuit: true,
      }
      : seguir(alvo, contexto)),
  });

  const { descansos } = await importar('provedores.ts');
  globalThis.Deno = {
    env: { get: (nome) => ia.ambiente[nome] },
    serve: (fn) => {
      ia.responder = (pedido) => {
        if (!ia.lembrarLimites) {
          descansos.clear();
        }
        return fn(pedido);
      };
    },
  };
  globalThis.fetch = async (endereco, opcoes) => {
    ia.enderecos.push(String(endereco));
    const pedido = JSON.parse(opcoes.body);
    ia.pedidos.push(pedido);
    const proxima = ia.respostas.shift();
    const texto = typeof proxima === 'function' ? proxima(pedido) : proxima;
    if (texto instanceof Response) {
      return comSinal(texto, opcoes.signal);
    }
    if (texto instanceof ReadableStream) {
      return comSinal(new Response(texto), opcoes.signal);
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
  delete globalThis.clienteCriado;
}

module.exports = { ORIGEM, ia, importar, carregarFuncao, descarregarFuncao };
