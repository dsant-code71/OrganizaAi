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
async function abrir(rota, { celular = false, dados = {}, respostas = [], contexto = {}, aguardarIA = null } = {}) {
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

    const eventos = Array.isArray(proxima)
      ? proxima
      : [{ segment_start: 0 }, { delta: proxima }, { segment_end: 0, reason: 'stop', continue: false }];
    await rotaRede.fulfill({
      status: 200,
      headers: { ...cabecalhos, 'Content-Type': 'text/event-stream' },
      body: sse(eventos),
    });
  });
  await pagina.route('**/rest/v1/**', (rotaRede) => rotaRede.abort());

  await pagina.goto(BASE + rota);

  return {
    pagina,
    pedidos,
    erros,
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
  BASE, CHAVES, PLANO, PERGUNTAS, iniciar, encerrar, abrir, dadosAntigos, questao, blocosDeTeste,
};
