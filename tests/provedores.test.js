// Troca entre Groq, Gemini e OpenRouter: quando acontece e o que o próximo provedor recebe.

'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ORIGEM, ia, importar, carregarFuncao, descarregarFuncao } = require('./funcao');

const original = { ...ia.ambiente };
const CADEIA = 'groq:g1,gemini:m1,openrouter:o1:free';

before(carregarFuncao);
after(descarregarFuncao);

beforeEach(async () => {
  Object.assign(ia, { pedidos: [], enderecos: [], respostas: [], clientes: [], liberado: true, lembrarLimites: false });
  ia.ambiente = { ...original, GEMINI_API_KEY: 'x', OPENROUTER_API_KEY: 'x', AI_CHAIN: CADEIA };
  (await importar('provedores.ts')).descansos.clear();
});

const codificar = (texto) => new TextEncoder().encode(texto);
const dado = (evento) => `data: ${JSON.stringify(evento)}\n\n`;
const pedaco = (content) => dado({ choices: [{ delta: { content } }] });
const doGemini = (texto) => new Response(dado({ candidates: [{ content: { parts: [{ text: texto }] }, finishReason: 'STOP' }] }));
const fluxo = (...partes) => new Response(partes.join(''));
// Escreve as partes e derruba a conexão.
const cai = (...partes) => new Response(new ReadableStream({
  pull(controle) {
    if (partes.length) {
      controle.enqueue(codificar(partes.shift()));
    } else {
      controle.error(new Error('conexão perdida'));
    }
  },
}));
const provedores = () => ia.enderecos.map((e) => (/groq|google|openrouter/.exec(e)[0]));

async function conversar(content = 'E o passo 2?', history = []) {
  const resposta = await ia.responder(new Request('http://funcao.test', {
    method: 'POST',
    headers: { Origin: ORIGEM },
    body: JSON.stringify({ guest: true, history, content }),
  }));
  const bruto = await resposta.text();
  if (resposta.status !== 200) {
    return { status: resposta.status, ...JSON.parse(bruto) };
  }
  const eventos = bruto.split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
  return {
    status: 200,
    texto: eventos.map((e) => (e.prefix ?? '') + (e.delta ?? '')).join(''),
    erro: eventos.find((e) => e.error)?.error,
  };
}

const HISTORICO = [
  { role: 'user', content: 'Explique a fotossíntese em 3 passos.' },
  { role: 'assistant', content: 'Passo 1: luz. Passo 2: água. Passo 3: glicose.' },
];

test('limite esgotado passa ao próximo provedor com a mesma conversa', async () => {
  ia.respostas = [429, 429, 'A água é quebrada.'];
  const { texto } = await conversar('E o passo 2?', HISTORICO);
  assert.equal(texto, 'A água é quebrada.');
  assert.deepEqual(provedores(), ['groq', 'google', 'openrouter']);

  const [groq, gemini, openrouter] = ia.pedidos;
  assert.deepEqual(openrouter.messages, groq.messages);
  assert.deepEqual(groq.messages.slice(1), [...HISTORICO, { role: 'user', content: 'E o passo 2?' }]);
  assert.deepEqual(gemini.contents.map((c) => c.parts[0].text), groq.messages.slice(1).map((m) => m.content));
  assert.equal(gemini.systemInstruction.parts[0].text, groq.messages[0].content);
});

test('quem está sem cota fica no fim da fila e volta depois', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  ia.lembrarLimites = true;
  ia.respostas = [new Response('', { status: 429, headers: { 'retry-after': '120' } }), doGemini('Um.'), doGemini('Dois.'), 'Três.'];
  assert.equal((await conversar()).texto, 'Um.');
  assert.equal((await conversar()).texto, 'Dois.');
  t.mock.timers.tick(121000);
  assert.equal((await conversar()).texto, 'Três.');
  assert.deepEqual(provedores(), ['groq', 'google', 'google', 'groq']);
});

test('resposta vazia ou erro no começo também troca de provedor', async () => {
  ia.respostas = [
    fluxo(dado({ choices: [{ delta: {}, finish_reason: 'stop' }] })),
    new Response(dado({ error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } })),
    'Certo.',
  ];
  assert.equal((await conversar()).texto, 'Certo.');
});

test('cada modelo pulado deixa o motivo nos logs, sem chave nem conversa', async (t) => {
  const avisos = t.mock.method(console, 'warn', () => {});
  Object.assign(ia.ambiente, { GROQ_API_KEY: 'chave-secreta', GEMINI_API_KEY: 'outra-chave' });
  ia.respostas = [
    Response.json({ error: { message: 'Chave chave-secreta inválida', failed_generation: 'texto do aluno' } }, { status: 401 }),
    Response.json([{ error: { code: 429, message: 'You exceeded your quota' } }], { status: 429 }),
    fluxo(dado({ choices: [{ delta: {}, finish_reason: 'stop' }] })),
  ];
  await conversar();
  ia.respostas = [cai(), () => { throw new Error('rede'); }, 'Certo.'];
  (await importar('provedores.ts')).descansos.clear();
  assert.equal((await conversar()).texto, 'Certo.');

  const registros = avisos.mock.calls.map((c) => JSON.parse(c.arguments[0]));
  assert.ok(registros.every((r) => r.event === 'ai_skip'));
  assert.deepEqual(registros.map((r) => [r.provider, r.model, r.reason, r.status]), [
    ['groq', 'g1', 'erro', 401],
    ['gemini', 'm1', 'sem-cota', 429],
    ['openrouter', 'o1:free', 'vazio', null],
    ['groq', 'g1', 'queda', null],
    ['gemini', 'm1', 'sem-conexao', null],
  ]);
  assert.equal(registros[0].detail, 'Chave *** inválida');
  assert.equal(registros[1].detail, 'You exceeded your quota');
});

test('parar a resposta encerra a consulta à IA, sem castigar o provedor', async (t) => {
  const avisos = t.mock.method(console, 'warn', () => {});
  let encerrada = false;
  ia.respostas = [new Response(new ReadableStream({
    start(controle) {
      controle.enqueue(codificar(pedaco('Primeira frase. Segunda frase, que segue sem terminar')));
    },
    cancel() {
      encerrada = true;
    },
  }))];

  const resposta = await ia.responder(new Request('http://funcao.test', {
    method: 'POST',
    headers: { Origin: ORIGEM },
    body: JSON.stringify({ guest: true, history: [], content: 'Explique.' }),
  }));
  const leitor = resposta.body.getReader();
  let recebido = '';
  while (!recebido.includes('Primeira frase.')) {
    recebido += new TextDecoder().decode((await leitor.read()).value);
  }
  await leitor.cancel();
  await new Promise((pronto) => setTimeout(pronto, 50));

  assert.ok(encerrada, 'a conexão com a IA ficou aberta');
  assert.equal(ia.enderecos.length, 1);
  assert.equal((await importar('provedores.ts')).descansos.size, 0);
  assert.equal(avisos.mock.callCount(), 0);
});

test('o limite por hora usa a chave de serviço, que o navegador não tem', async () => {
  ia.respostas = ['Certo.'];
  assert.equal((await conversar()).texto, 'Certo.');
  assert.deepEqual(ia.clientes, ['servico']);

  delete ia.ambiente.SUPABASE_SERVICE_ROLE_KEY;
  assert.equal((await conversar()).status, 500);
  assert.deepEqual(ia.enderecos.length, 1);
});

test('o log soma os tokens de todas as partes da resposta', async (t) => {
  const registros = t.mock.method(console, 'log', () => {});
  const comUso = (texto, prompt, saida) => fluxo(dado({
    choices: [{ delta: { content: texto }, finish_reason: 'stop' }],
    usage: { prompt_tokens: prompt, completion_tokens: saida, total_tokens: prompt + saida },
  }));
  ia.respostas = [comUso('Parte um.\n\n[[CONTINUE]]', 10, 5), comUso('Parte dois.', 20, 7)];

  assert.equal((await conversar()).texto, 'Parte um.\n\nParte dois.');
  const uso = registros.mock.calls.map((c) => JSON.parse(c.arguments[0])).find((r) => r.event === 'ai_usage');
  assert.deepEqual([uso.calls, uso.promptTokens, uso.completionTokens, uso.totalTokens], [2, 30, 12, 42]);
});

test('queda no meio: o próximo continua sem repetir nem perder a pergunta', async () => {
  for (const queda of [
    cai(pedaco('Primeira frase. '), pedaco('Segunda fra')),
    fluxo(pedaco('Primeira frase. '), pedaco('Segunda fra'), dado({ error: { code: 'rate_limit_exceeded', message: 'x' } })),
  ]) {
    ia.pedidos = [];
    ia.respostas = [queda, doGemini(' Segunda frase completa.')];
    const { texto, erro } = await conversar('Explique tudo', HISTORICO);
    assert.equal(erro, undefined);
    assert.equal(texto.replace(/\s+/g, ' '), 'Primeira frase. Segunda frase completa.');
    const enviadas = ia.pedidos[1].contents.map((c) => c.parts[0].text);
    assert.deepEqual(enviadas.slice(0, 4).map((m) => m.trim()), [...HISTORICO.map((m) => m.content), 'Explique tudo', 'Primeira frase.']);
    assert.match(enviadas[4], /Continue exatamente/);
  }
});

test('queda antes de qualquer frase recomeça a resposta', async () => {
  ia.respostas = [cai(pedaco('Prim')), doGemini('Resposta inteira.')];
  assert.equal((await conversar()).texto, 'Resposta inteira.');
  assert.equal(ia.pedidos[1].contents.at(-1).parts[0].text, 'E o passo 2?');
});

test('todos sem cota: avisa, e o limite por hora tem motivo próprio', async () => {
  ia.respostas = [429, 429, 429];
  const esgotado = await conversar();
  assert.equal(esgotado.status, 429);
  assert.equal(esgotado.motivo, undefined);
  ia.liberado = false;
  assert.equal((await conversar()).motivo, 'limite-por-hora');
  assert.equal(ia.pedidos.length, 3);
});

test('só entram modelos gratuitos do OpenRouter, e cadeia inválida usa a padrão', async () => {
  const { parseChain, DEFAULT_CHAIN } = await importar('provedores.ts');
  assert.deepEqual(
    parseChain('groq:a, openrouter:openai/gpt-5, openrouter:x/y:free, openrouter:openrouter/free, deepseek:z, lixo, gemini:').map((c) => c.model),
    ['a', 'x/y:free', 'openrouter/free'],
  );
  assert.deepEqual([...new Set(DEFAULT_CHAIN.map((c) => c.provider))], ['groq', 'gemini', 'openrouter']);
  ia.ambiente.AI_CHAIN = 'openrouter:openai/gpt-5';
  ia.respostas = ['Ok.'];
  await conversar();
  assert.equal(ia.pedidos[0].model, DEFAULT_CHAIN[0].model);
});

test('mensagem longa é encurtada, sem derrubar a conversa', async () => {
  const { trimMessages, mensagensDeContinuacao } = await importar('contexto.ts');
  const longa = [
    { role: 'user', content: 'Assunto: vulcões' },
    { role: 'assistant', content: 'a'.repeat(9000) },
    { role: 'user', content: 'E o item 2?' },
  ];
  const cortadas = trimMessages(longa, 6000);
  assert.deepEqual(cortadas.map((m) => m.content.length), [16, 4000, 11]);
  const apertadas = trimMessages(longa, 2000);
  assert.deepEqual(apertadas.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.ok(apertadas.reduce((s, m) => s + m.content.length, 0) < 2100);

  const seguir = mensagensDeContinuacao(longa, `${'b'.repeat(30000)}FIM`, 6000);
  assert.deepEqual(seguir.slice(-3).map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(seguir.at(-3).content, 'E o item 2?');
  assert.ok(seguir.at(-2).content.endsWith('FIM'));
});

test('com CHAT_GUEST_ENABLED=false, a função recusa visitante sem chamar a IA', async () => {
  ia.respostas = ['oi'];
  assert.equal((await conversar('Oi')).status, 200, 'sem a variável, visitante continua aceito');

  for (const valor of ['false', ' FALSE ']) {
    ia.ambiente.CHAT_GUEST_ENABLED = valor;
    ia.enderecos = [];
    const recusa = await conversar('Oi');
    assert.equal(recusa.status, 401);
    assert.equal(recusa.motivo, 'login-necessario');
    assert.deepEqual(ia.enderecos, []);
  }

  // Pedido de conta não cai nessa regra: segue para a checagem da sessão.
  const resposta = await ia.responder(new Request('http://funcao.test', {
    method: 'POST',
    headers: { Origin: ORIGEM },
    body: JSON.stringify({ conversationId: 'c1', content: 'Oi' }),
  }));
  assert.equal(resposta.status, 401);
  assert.equal((await resposta.json()).error, 'Não autenticado.');
});
