// Apoio dos testes: sobe o servidor local, abre o Chrome instalado e finge a função de IA.
// Nenhum teste chama a IA real nem o banco de dados.

'use strict';

const { spawn } = require('child_process');
const path = require('path');
const { chromium, devices } = require('playwright-core');

const PORTA = Number(process.env.TEST_PORT) || 3987;
const BASE = `http://localhost:${PORTA}`;

const CHAVES = {
  conversas: 'organizaai.estudai.visitante.v1',
  fixadas: 'organizaai.estudai.fixadas.v1',
  tarefas: 'organizaai.tarefas.visitante.v1',
  listas: 'organizaai.listas.visitante.v1',
  blocos: 'organizaai.treinai.visitante.v1',
  assuntos: 'organizaai.treinai.assuntos.v1',
  tema: 'organizaai-tema',
  cor: 'organizaai-cor-destaque',
};

// Conta de teste do modo com login. A sessão é falsa e só existe no navegador do teste.
const USUARIO = { id: '00000000-0000-4000-8000-000000000001', email: 'aluno@teste.local' };

function tokenFalso() {
  const parte = (objeto) => Buffer.from(JSON.stringify(objeto)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
  return `${parte({ alg: 'HS256', typ: 'JWT' })}.${parte({ sub: USUARIO.id, email: USUARIO.email, exp, role: 'authenticated' })}.assinatura`;
}

function sessaoFalsa() {
  const token = tokenFalso();
  return {
    access_token: token,
    refresh_token: 'renovacao-teste',
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    user: { id: USUARIO.id, email: USUARIO.email, aud: 'authenticated', role: 'authenticated', app_metadata: { provider: 'google' }, user_metadata: {} },
  };
}

// Banco simulado na memória, no formato das respostas do Supabase (PostgREST).
// Entende os filtros usados pelo site: eq, is.null, in, order e limit.
function criarBanco({ ativo = true, semListas = false, tabelas = {} } = {}) {
  const banco = {
    profiles: [{ id: USUARIO.id, nome_completo: 'Aluno Teste', username: 'aluno', email: USUARIO.email, ativo, last_login_at: null }],
    conversations: [], messages: [], tasks: [], task_lists: [],
    ...tabelas,
  };
  if (semListas) {
    delete banco.task_lists;
  }
  const pedidos = [];
  let sequencia = 0;

  const valor = (texto) => (texto === 'null' ? null : texto === 'true' ? true : texto === 'false' ? false : texto);
  const passa = (linha, coluna, regra) => {
    const [op, ...resto] = regra.split('.');
    const alvo = resto.join('.');
    if (op === 'eq') return String(linha[coluna]) === alvo;
    if (op === 'neq') return String(linha[coluna]) !== alvo;
    if (op === 'is') return (linha[coluna] ?? null) === valor(alvo);
    if (op === 'in') return alvo.replace(/^\(|\)$/g, '').split(',').map((v) => v.replace(/^"|"$/g, '')).includes(String(linha[coluna]));
    return true;
  };
  const filtrar = (linhas, busca) => linhas.filter((linha) => [...busca].every(([chave, regra]) => (
    ['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(chave) || passa(linha, chave, regra)
  )));
  const ordenar = (linhas, ordem) => {
    if (!ordem) return linhas;
    const criterios = ordem.split(',').map((item) => item.split('.'));
    return [...linhas].sort((a, b) => {
      for (const [coluna, sentido] of criterios) {
        if (a[coluna] === b[coluna]) continue;
        const menor = (a[coluna] ?? '') < (b[coluna] ?? '') ? -1 : 1;
        return sentido === 'desc' ? -menor : menor;
      }
      return 0;
    });
  };

  async function atender(rotaRede) {
    const pedido = rotaRede.request();
    const url = new URL(pedido.url());
    const metodo = pedido.method();
    const cabecalhos = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': '*',
      'Access-Control-Expose-Headers': '*',
    };
    if (metodo === 'OPTIONS') {
      await rotaRede.fulfill({ status: 204, headers: cabecalhos });
      return;
    }
    const nome = url.pathname.replace(/^\/rest\/v1\//, '');
    const corpo = pedido.postData() ? pedido.postDataJSON() : null;
    const autorizacao = pedido.headers().authorization ?? '';
    pedidos.push({ metodo, nome, corpo, autorizacao, busca: url.search });
    const responder = (status, dados) => rotaRede.fulfill({
      status,
      headers: { ...cabecalhos, 'Content-Type': 'application/json' },
      body: dados === undefined ? '' : JSON.stringify(dados),
    });

    if (nome.startsWith('rpc/')) {
      await responder(200, null);
      return;
    }
    if (!banco[nome]) {
      await responder(404, { code: 'PGRST205', message: `Could not find the table 'public.${nome}'` });
      return;
    }

    const busca = url.searchParams;
    const objeto = (pedido.headers().accept ?? '').includes('vnd.pgrst.object');
    const devolver = (pedido.headers().prefer ?? '').includes('return=representation');
    const entregar = async (status, linhas) => {
      if (objeto) {
        if (linhas.length !== 1) {
          await responder(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' });
          return;
        }
        await responder(status, linhas[0]);
        return;
      }
      await responder(status, linhas);
    };

    if (metodo === 'GET' || metodo === 'HEAD') {
      let linhas = ordenar(filtrar(banco[nome], busca), busca.get('order'));
      if (busca.get('limit')) {
        linhas = linhas.slice(0, Number(busca.get('limit')));
      }
      await entregar(200, linhas);
      return;
    }
    if (metodo === 'POST') {
      const agora = () => new Date(Date.now() + (sequencia++)).toISOString();
      const novas = (Array.isArray(corpo) ? corpo : [corpo]).map((linha) => {
        const momento = agora();
        return { id: crypto.randomUUID(), created_at: momento, updated_at: momento, ...linha };
      });
      banco[nome].push(...novas);
      await (devolver ? entregar(201, novas) : responder(201));
      return;
    }
    if (metodo === 'PATCH') {
      const alvo = filtrar(banco[nome], busca);
      alvo.forEach((linha) => Object.assign(linha, corpo, { updated_at: new Date().toISOString() }));
      await (devolver ? entregar(200, alvo) : responder(204));
      return;
    }
    if (metodo === 'DELETE') {
      const alvo = new Set(filtrar(banco[nome], busca));
      banco[nome] = banco[nome].filter((linha) => !alvo.has(linha));
      await (devolver ? entregar(200, [...alvo]) : responder(204));
      return;
    }
    await responder(405, { message: 'Método não simulado.' });
  }

  return { banco, pedidos, atender };
}

let servidor = null;
let navegador = null;

async function iniciar() {
  servidor = spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'dev-server.js')], {
    env: { ...process.env, PORT: String(PORTA), HOST: 'localhost' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  await new Promise((resolve, reject) => {
    servidor.stdout.once('data', resolve);
    servidor.once('exit', () => reject(new Error('O servidor de testes não iniciou.')));
  });

  const opcoes = process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: 'chrome' };
  navegador = await chromium.launch({ headless: true, ...opcoes });
}

async function encerrar() {
  await navegador?.close();
  servidor?.kill();
}

function sse(eventos) {
  return eventos.map((evento) => `data: ${JSON.stringify(evento)}\n\n`).join('') + 'data: [DONE]\n\n';
}

// Abre uma página isolada. `dados` são gravados no localStorage só na primeira carga,
// `respostas` é a fila de textos, objetos JSON ou status de erro devolvidos pela IA falsa.
// `conta` liga o modo com login: true, ou { ativo, semListas, tabelas, logado }.
async function abrir(rota, { celular = false, dados = {}, respostas = [], contexto = {}, aguardarIA = null, conta = null } = {}) {
  const perfil = celular
    ? { ...devices['Pixel 5'], viewport: { width: 375, height: 812 } }
    : { viewport: { width: 1280, height: 800 } };
  const ctx = await navegador.newContext({ ...perfil, locale: 'pt-BR', ...contexto });
  const pagina = await ctx.newPage();
  pagina.setDefaultTimeout(10000);

  const erros = [];
  pagina.on('pageerror', (erro) => erros.push(erro.message));
  pagina.on('console', (mensagem) => {
    if (mensagem.type() === 'error') {
      erros.push(mensagem.text());
    }
  });

  await pagina.addInitScript((itens) => {
    if (window.name === 'semeado') {
      return;
    }
    window.name = 'semeado';
    for (const [chave, valor] of Object.entries(itens)) {
      localStorage.setItem(chave, typeof valor === 'string' ? valor : JSON.stringify(valor));
    }
  }, dados);

  // Sem `conta`, o teste roda com o login desligado (só visitante), seja qual for o
  // valor em app-config.js; com `conta`, com o login ligado. Vale para todas as abas.
  await ctx.route('**/assets/js/app-config.js', async (rotaRede) => {
    const original = await rotaRede.fetch();
    const texto = (await original.text()).replace(/ORGANIZAAI_AUTH_ENABLED = (true|false)/, `ORGANIZAAI_AUTH_ENABLED = ${conta ? 'true' : 'false'}`);
    await rotaRede.fulfill({ response: original, body: texto });
  });

  let banco = null;
  if (conta) {
    const opcoes = conta === true ? {} : conta;
    banco = criarBanco(opcoes);
    if (opcoes.logado !== false) {
      // Só na primeira carga: depois de sair, a sessão não volta sozinha.
      await pagina.addInitScript(([chave, sessao]) => {
        if (!sessionStorage.getItem('sessao-semeada')) {
          sessionStorage.setItem('sessao-semeada', '1');
          localStorage.setItem(chave, JSON.stringify(sessao));
        }
      }, ['sb-zuucmcmaexwvxypsgfks-auth-token', sessaoFalsa()]);
    }
    banco.pedidosToken = [];
    await pagina.route('https://accounts.google.com/**', (rotaRede) => (
      rotaRede.fulfill({ status: 200, contentType: 'text/html', body: '<p>Google simulado</p>' })
    ));
    await pagina.route('**/auth/v1/**', (rotaRede) => {
      const caminho = new URL(rotaRede.request().url()).pathname;
      if (caminho.endsWith('/logout')) {
        return rotaRede.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      if (caminho.endsWith('/token')) {
        // signInWithIdToken: guarda o pedido e devolve a sessão.
        banco.pedidosToken.push(rotaRede.request().postDataJSON());
        return rotaRede.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: sessaoFalsa() });
      }
      return rotaRede.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: sessaoFalsa().user });
    });
  }

  const pedidos = [];
  const fila = [...respostas];

  await pagina.route('**/functions/v1/**', async (rotaRede) => {
    const pedido = rotaRede.request();
    const cabecalhos = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': '*',
    };

    if (pedido.method() === 'OPTIONS') {
      await rotaRede.fulfill({ status: 204, headers: cabecalhos });
      return;
    }

    pedidos.push(pedido.postDataJSON());

    if (aguardarIA) {
      await aguardarIA;
    }

    const proxima = fila.length ? fila.shift() : 'Resposta de teste.';
    if (typeof proxima === 'number') {
      await rotaRede.fulfill({ status: proxima, headers: cabecalhos, body: '{"error":"falha"}' });
      return;
    }

    if (typeof proxima === 'object' && !Array.isArray(proxima)) {
      await rotaRede.fulfill({ status: 200, headers: cabecalhos, json: proxima });
      return;
    }

    // Com login, quem grava a pergunta e a resposta no banco é a função do chat.
    const corpo = pedido.postDataJSON();
    if (banco && corpo?.conversationId && typeof proxima === 'string') {
      const agora = Date.now();
      banco.banco.messages.push(
        { id: crypto.randomUUID(), conversation_id: corpo.conversationId, role: 'user', content: corpo.content, created_at: new Date(agora).toISOString() },
        { id: crypto.randomUUID(), conversation_id: corpo.conversationId, role: 'assistant', content: proxima, created_at: new Date(agora + 1).toISOString() },
      );
    }

    const eventos = Array.isArray(proxima)
      ? proxima
      : [{ segment_start: 0 }, { delta: proxima }, { segment_end: 0, reason: 'stop', continue: false }];
    await rotaRede.fulfill({
      status: 200,
      headers: { ...cabecalhos, 'Content-Type': 'text/event-stream' },
      body: sse(eventos),
    });
  });
  await pagina.route('**/rest/v1/**', (rotaRede) => (banco ? banco.atender(rotaRede) : rotaRede.abort()));

  await pagina.goto(BASE + rota);

  return {
    pagina,
    pedidos,
    erros,
    banco,
    ler: (chave) => pagina.evaluate((c) => JSON.parse(localStorage.getItem(c) || 'null'), chave),
    fechar: () => ctx.close(),
  };
}

// Dados no formato gravado pela versão anterior ao novo visual (dezembro de 2026).
function dadosAntigos() {
  const criadoEm = Date.parse('2026-11-02T12:00:00Z');
  const hoje = new Date().toISOString();
  const antiga = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();

  return {
    [CHAVES.conversas]: [
      {
        id: 'c-fotos',
        title: 'Fotossíntese',
        updated_at: hoje,
        messages: [
          { role: 'user', content: 'O que é fotossíntese?', created_at: hoje },
          { role: 'assistant', content: 'É a produção de **glicose** com luz.', created_at: hoje },
        ],
      },
      {
        id: 'c-roma',
        title: 'Roma antiga',
        updated_at: antiga,
        messages: [
          { role: 'user', content: 'Quem foi César?', created_at: antiga },
          { role: 'assistant', content: 'Um general romano.', created_at: antiga },
        ],
      },
    ],
    [CHAVES.fixadas]: ['c-roma'],
    [CHAVES.assuntos]: { Fotossíntese: true, 'Roma antiga': true },
    [CHAVES.tarefas]: [
      { id: 't1', texto: 'Revisar biologia', concluida: false, prioridade: 'alta', ordem: 1, criadoEm },
      { id: 't2', texto: 'Ler capítulo 3', concluida: true, prioridade: 'baixa', ordem: 2, criadoEm },
      { id: 't3', texto: 'Fazer simulado', concluida: false, prioridade: 'nenhuma', ordem: 3, criadoEm },
    ],
  };
}

const PLANO = 'Segue o guia.\n\n```plano\n' + JSON.stringify({
  versao: 1,
  tarefas: [
    { titulo: 'Estudar frações', prioridade: 'alta' },
    { titulo: 'Resolver exercícios', prioridade: 'média' },
    { titulo: 'Revisar resumo', prioridade: 'nenhuma' },
  ],
}) + '\n```';

const PERGUNTAS = 'Vamos treinar.\n\n```perguntas\n' + JSON.stringify({
  versao: 1,
  perguntas: [
    { enunciado: 'Quanto é 2 + 2?', alternativas: ['3', '4', '5'], corretas: [1], multipla: false },
    { enunciado: 'Quais são pares?', alternativas: ['2', '3', '4'], corretas: [0, 2], multipla: true },
  ],
}) + '\n```';

const questao = (n, correta = 0) => ({
  enunciado: `Pergunta ${n}?`,
  alternativas: ['Um', 'Dois', 'Três', 'Quatro', 'Cinco'],
  correta,
  explicacao: `Explicação ${n}.`,
  tema: `tema ${n}`,
});

// Um bloco de cada situação; "Terminado" tem 1 acerto em 3 e duas tentativas.
function blocosDeTeste() {
  const bloco = (id, nome, mais) => ({
    id, nome, questoes: [1, 2, 3].map((n) => questao(n)), ordem: [0, 1, 2],
    respostas: {}, posicao: 0, fim: false, fora: {}, tentativas: [], ...mais,
  });
  return [
    bloco('b-andamento', 'Em andamento', { respostas: { 0: 1 }, posicao: 1 }),
    bloco('b-terminado', 'Terminado', {
      respostas: { 0: 0, 1: 2 }, fim: true, tentativas: [{ acertos: 0, total: 3 }, { acertos: 1, total: 3 }],
    }),
  ];
}

module.exports = {
  BASE, CHAVES, USUARIO, PLANO, PERGUNTAS, iniciar, encerrar, abrir, dadosAntigos, questao, blocosDeTeste,
};
