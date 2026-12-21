// Título automático: limpeza, recusa de cópia e a função chat inteira com a IA simulada.

'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { CHAVES, iniciar, encerrar, abrir } = require('./apoio');
const { ORIGEM, ia, importar, carregarFuncao, descarregarFuncao } = require('./funcao');

const ENEM = 'Preciso de um cronograma de estudos para me preparar para o enem de 2027. '
  + 'Tenho como objetivo cursar sistemas de informação na ufba.';

before(async () => {
  await iniciar();
  await carregarFuncao();
});

after(async () => {
  descarregarFuncao();
  await encerrar();
});

beforeEach(() => {
  ia.pedidos = [];
  ia.respostas = [];
});

async function perguntar(corpo) {
  const resposta = await ia.responder(new Request('http://funcao.test', {
    method: 'POST',
    headers: { Origin: ORIGEM },
    body: JSON.stringify({ guest: true, needsTitle: true, history: [], ...corpo }),
  }));
  const texto = await resposta.text();
  const eventos = texto.split('\n\n').filter((linha) => linha.startsWith('data: {'))
    .map((linha) => JSON.parse(linha.slice(6)));
  return { eventos, titulo: eventos.find((evento) => evento.title)?.title };
}

test('limpa o que a IA devolve', async () => {
  const { limparTitulo } = await importar('titulo.ts');
  const casos = {
    'Cronograma de Estudos ENEM 2027': 'Cronograma de Estudos ENEM 2027',
    '"Título: Funções do 1º Grau."': 'Funções do 1º Grau',
    '**Pré-Cálculo: Limites**\nOutra linha': 'Pré-Cálculo Limites',
    '<think>vou pensar</think>\n\nRevolução Francesa': 'Revolução Francesa',
    '<think>pensamento cortado': '',
    'Um Dois Três Quatro Cinco Seis Sete de Oito': 'Um Dois Três Quatro Cinco Seis Sete',
    'Node 2.0': 'Node 2.0',
    '': '',
  };
  for (const [bruto, esperado] of Object.entries(casos)) {
    assert.equal(limparTitulo(bruto), esperado);
  }
});

test('reconhece título copiado da mensagem', async () => {
  const { copiaMensagem } = await importar('titulo.ts');
  assert.equal(copiaMensagem('Preciso de um Cronograma de Estudos', ENEM), true);
  assert.equal(copiaMensagem('Qual a diferença entre mitose', 'Qual a diferença entre mitose e meiose?'), true);
  assert.equal(copiaMensagem('Cronograma de Estudos ENEM 2027', ENEM), false);
  assert.equal(copiaMensagem('Fotossíntese', 'fotossíntese'), false);
});

test('visitante recebe título, e a resposta usa a instrução de estudos', async () => {
  ia.respostas = ['Aqui está o plano.', 'Cronograma de Estudos ENEM 2027'];
  const { titulo } = await perguntar({ content: ENEM });
  assert.equal(titulo, 'Cronograma de Estudos ENEM 2027');
  assert.match(ia.pedidos[0].messages[0].content, /ExplicAI/);
  assert.match(ia.pedidos[1].messages[0].content, /dá nome a conversas/);
  assert.ok(ia.pedidos[1].messages[1].content.includes(ENEM));
});

test('título chega antes de a resposta terminar', async () => {
  let resposta;
  const dado = (texto) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: texto } }] })}\n\n`);
  ia.respostas = [new ReadableStream({ start: (controle) => { resposta = controle; controle.enqueue(dado('Aqui está ')); } }), 'Cronograma ENEM 2027'];

  const { body } = await ia.responder(new Request('http://funcao.test', {
    method: 'POST',
    headers: { Origin: ORIGEM },
    body: JSON.stringify({ guest: true, needsTitle: true, history: [], content: ENEM }),
  }));
  const leitor = body.getReader();
  let texto = '';
  while (!texto.includes('"title"')) {
    texto += new TextDecoder().decode((await leitor.read()).value);
  }
  assert.ok(!texto.includes('segment_end'));

  resposta.enqueue(dado('o plano.'));
  resposta.close();
  for (let parte = await leitor.read(); !parte.done; parte = await leitor.read()) {
    texto += new TextDecoder().decode(parte.value);
  }
  assert.ok(texto.includes('Aqui está o plano.') && texto.trimEnd().endsWith('[DONE]'));
});

test('título copiado é pedido de novo', async () => {
  ia.respostas = ['Plano.', 'Preciso de um cronograma de estudos', 'Cronograma ENEM 2027'];
  assert.equal((await perguntar({ content: ENEM })).titulo, 'Cronograma ENEM 2027');
  assert.equal(ia.pedidos.length, 3);
});

test('falha no título não atrapalha a resposta', async () => {
  ia.respostas = ['Plano.', 500, 500, 500];
  const { eventos, titulo } = await perguntar({ content: ENEM });
  assert.equal(titulo, undefined);
  assert.ok(eventos.some((evento) => evento.delta === 'Plano.'));
  assert.equal(eventos.some((evento) => evento.error), false);
});

test('conversa que já tem título não gasta outro pedido', async () => {
  ia.respostas = ['Certo.'];
  await perguntar({ content: 'continue', needsTitle: false });
  assert.equal(ia.pedidos.length, 1);
});

test('conversa sem título usa a primeira mensagem', async () => {
  ia.respostas = ['Certo.', 'Cronograma ENEM 2027'];
  await perguntar({
    content: 'e as redações?',
    history: [{ role: 'user', content: ENEM }, { role: 'assistant', content: 'Plano.' }],
  });
  assert.ok(ia.pedidos[1].messages[1].content.includes(ENEM));
});

test('título que chega antes da resposta aparece no topo e na lista', async () => {
  const t = await abrir('/ia/', {
    respostas: [[{ title: 'Cronograma ENEM 2027' }, { segment_start: 0 }, { delta: 'Plano.' }, { segment_end: 0, continue: false }]],
  });
  const p = t.pagina;
  await p.fill('#messageInput', ENEM);
  await p.press('#messageInput', 'Enter');
  await p.locator('.bubble', { hasText: 'Plano.' }).waitFor();
  await p.locator('#chatTitle', { hasText: 'Cronograma ENEM 2027' }).waitFor();
  assert.deepEqual(await p.locator('.conversation-title').allTextContents(), ['Cronograma ENEM 2027']);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('página pede título até receber um e depois para', async () => {
  const comTitulo = [{ segment_start: 0 }, { delta: 'Certo.' }, { segment_end: 0, continue: false }, { title: 'ENEM 2027' }];
  const t = await abrir('/ia/', { respostas: ['Sem título.', comTitulo, 'Fim.'] });
  const p = t.pagina;
  for (const [indice, texto] of [ENEM, 'e redação?', 'obrigado'].entries()) {
    await p.fill('#messageInput', texto);
    await p.press('#messageInput', 'Enter');
    await p.waitForFunction((n) => document.querySelectorAll('.msg-assistant .bubble').length === n
      && document.querySelector('#sendBtn').getAttribute('aria-label') === 'Enviar mensagem', indice + 1);
  }
  assert.deepEqual(t.pedidos.map((pedido) => pedido.needsTitle), [true, true, false]);
  assert.equal((await t.ler(CHAVES.conversas))[0].title, 'ENEM 2027');
  await t.fechar();
});
