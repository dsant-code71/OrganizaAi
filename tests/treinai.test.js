// TreinAI: geração na função chat (IA simulada) e o módulo no navegador.

'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { CHAVES, iniciar, encerrar, abrir, dadosAntigos, questao, blocosDeTeste } = require('./apoio');
const { ORIGEM, ia, importar, carregarFuncao, descarregarFuncao } = require('./funcao');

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
  ia.liberado = true;
});

/* ---------------- Função ---------------- */

const daIA = (n, mais = {}) => ({
  enunciado: `Pergunta ${n}?`,
  explicacao: `Porque ${n} é assim.`,
  correta: `certa ${n}`,
  erradas: ['w', 'x', 'y', 'z'],
  tema: `tema ${n}.`,
  ...mais,
});
const lote = (...questoes) => JSON.stringify({ questoes });
const varias = (de, ate) => Array.from({ length: ate - de + 1 }, (_, i) => daIA(de + i));

// Responde como a revisão: acha a alternativa "certa n" de cada questão. `mudar` altera uma revisão.
const revisar = (mudar = () => ({})) => (pedido) => JSON.stringify({
  revisoes: pedido.messages[1].content.split('\n\n').map((bloco, i) => ({
    numero: i + 1, resolucao: 'ok', defeito: 'nenhum', resposta: /([A-E])\) certa/.exec(bloco)[1], ...mudar(i + 1),
  })),
});

const classificacao = (...estudo) => JSON.stringify({ assuntos: estudo.map((valor, i) => ({ numero: i + 1, estudo: valor })) });

// Gera um bloco de assunto já aceito: a conferência do assunto sai de ia.pedidos para ia.conferencia.
async function pedir(corpo = {}, cabecalhos = {}) {
  ia.pedidos = [];
  ia.respostas.unshift(classificacao(true));
  const resultado = await chamar(corpo, cabecalhos);
  ia.conferencia = ia.pedidos.shift();
  return resultado;
}

async function chamar(corpo = {}, cabecalhos = {}) {
  const resposta = await ia.responder(new Request('http://funcao.test', {
    method: 'POST',
    headers: { Origin: ORIGEM, ...cabecalhos },
    body: JSON.stringify({ mode: 'questoes', guest: true, content: 'Guerra Fria', quantidade: 5, nivel: 'facil', ...corpo }),
  }));
  return { status: resposta.status, ...await resposta.json() };
}

test('gabarito acompanha a alternativa certa depois de embaralhar', async () => {
  const { lerQuestoes } = await importar('questoes.ts');
  const posicoes = new Set();
  for (let i = 0; i < 60; i += 1) {
    const [q] = lerQuestoes(lote(daIA(1)));
    assert.equal(q.alternativas[q.correta], 'certa 1');
    assert.deepEqual([...q.alternativas].sort(), ['certa 1', 'w', 'x', 'y', 'z']);
    assert.equal(q.tema, 'tema 1');
    posicoes.add(q.correta);
  }
  assert.ok(posicoes.size > 2, 'a certa não pode ficar sempre na mesma letra');
});

test('recusa questão com defeito e aproveita as boas', async () => {
  const { lerQuestoes } = await importar('questoes.ts');
  const contar = (bruto, prontas) => lerQuestoes(bruto, prontas).length;

  for (const defeito of [
    { correta: 'W.' },
    { erradas: ['x', 'y', 'z'] },
    { erradas: ['x', 'y', 'z', 'Todas as anteriores'] },
    { explicacao: 'A alternativa B é a correta.' },
    { explicacao: '' },
    { enunciado: 'Calcule \\sqrt{4}' },
    { enunciado: 'Calcule \frac{1}{2}' },
    { tema: 5 },
  ]) {
    assert.equal(contar(lote(daIA(1, defeito), daIA(2))), 1, JSON.stringify(defeito));
  }

  assert.equal(contar(lote(daIA(1), daIA(1))), 1, 'repetida no mesmo lote');
  assert.equal(contar(lote(daIA(1)), [questao(1)]), 0, 'repetida de um lote anterior');
  assert.equal(contar(lote(daIA(1), daIA(2)).slice(0, -30)), 1, 'resposta cortada');
  assert.equal(contar(`<think>{"questoes":[{}]}</think>\n\`\`\`json\n${lote(daIA(1))}\n\`\`\``), 1, 'texto em volta');
  assert.equal(contar(lote(daIA(1, { enunciado: 'Custa R$ 5 {ou} "R$ 10"]?' }))), 1, 'símbolos no texto');
  for (const vazio of ['', 'não sei', '{"questoes":[]}', '[null, 3]', '{"questoes":{}}']) {
    assert.equal(contar(vazio), 0, vazio);
  }
});

test('função devolve as questões pedidas e usa assunto, nível e instruções', async () => {
  ia.respostas = [lote(...varias(1, 6)), revisar()];
  const { status, questoes } = await pedir({ instrucoes: 'foque em datas' });
  assert.equal(status, 200);
  assert.equal(questoes.length, 5);
  assert.equal(ia.pedidos.length, 2);
  const [sistema, usuario] = ia.pedidos[0].messages.map((m) => m.content);
  assert.match(sistema, /múltipla escolha/);
  assert.match(usuario, /Crie 5 questões[\s\S]*Guerra Fria[\s\S]*Nível fácil[\s\S]*foque em datas/);
});

test('bloco de 10 sai em duas voltas, sem repetir', async () => {
  ia.respostas = [lote(...varias(1, 5)), revisar(), lote(...varias(6, 10)), revisar()];
  const { questoes } = await pedir({ quantidade: 10 });
  assert.equal(new Set(questoes.map((q) => q.enunciado)).size, 10);
  assert.match(ia.pedidos[2].messages[1].content, /Não repita[\s\S]*Pergunta 5\?/);
});

test('questão recusada é reposta, e a falha no meio não perde as prontas', async () => {
  ia.respostas = [lote(...varias(1, 4)), revisar(), lote(daIA(5)), revisar()];
  assert.equal((await pedir()).questoes.length, 5);
  assert.match(ia.pedidos[2].messages[1].content, /Crie 1 questão\./);

  ia.respostas = [lote(...varias(1, 5)), revisar(), 500, 500, 500, 429, 429, 429];
  assert.equal((await pedir({ quantidade: 10 })).questoes.length, 5);
});

test('questão reprovada na revisão não chega ao aluno', async () => {
  ia.respostas = [
    lote(...varias(1, 5)),
    revisar((n) => ({ 1: { defeito: 'premissa falsa' }, 2: { resposta: 'nenhuma' }, 3: { numero: 9 } }[n])),
    lote(...varias(6, 8)),
    revisar(),
  ];
  const { questoes } = await pedir();
  assert.deepEqual(questoes.map((q) => q.enunciado), [4, 5, 6, 7, 8].map((n) => `Pergunta ${n}?`));
  const revisao = ia.pedidos[1];
  assert.match(revisao.messages[0].content, /Você revisa questões/);
  assert.ok(!/Porque|tema/.test(revisao.messages[1].content), 'a revisão não pode ver a explicação');
  assert.equal(revisao.reasoning_effort, 'medium');

  ia.respostas = [lote(...varias(1, 5)), 429, 429, 429];
  assert.equal((await pedir()).status, 429, 'sem revisão, o lote não é entregue');
  ia.respostas = [lote(...varias(1, 5)), 'ilegível', lote(), lote()];
  assert.equal((await pedir()).status, 422);
});

test('erros da geração têm status próprio', async () => {
  ia.respostas = [429, 429, 429];
  assert.equal((await pedir()).status, 429);
  ia.respostas = Array(9).fill(500);
  assert.equal((await pedir()).status, 502);
  ia.respostas = [lote(), lote(), lote()];
  assert.equal((await pedir()).status, 422);
  assert.equal((await pedir({ content: '  ' })).status, 400);
  ia.liberado = false;
  assert.equal((await pedir()).status, 429);
});

test('assunto que não é de estudo não vira bloco', async () => {
  ia.respostas = [classificacao(false), lote(...varias(1, 5)), revisar()];
  const recusa = await chamar({ content: 'Receita de Bolo' });
  assert.equal(recusa.status, 422);
  assert.equal(recusa.motivo, 'fora-de-estudo');
  assert.equal(ia.pedidos.length, 1, 'nenhuma questão é pedida');
  assert.match(ia.pedidos[0].messages[1].content, /Receita de Bolo/);

  ia.respostas = ['não sei', lote(...varias(1, 5)), revisar()];
  assert.equal((await chamar()).status, 502, 'sem confirmação, não gera');
  ia.respostas = [429, 429, 429];
  assert.equal((await chamar()).status, 429);
});

test('função separa os títulos de estudo', async () => {
  ia.respostas = [JSON.stringify({ assuntos: [{ numero: 3, estudo: false }, { numero: 1, estudo: true }, { numero: 2, estudo: 'sim' }] })];
  const { status, estudo } = await chamar({ mode: 'assuntos', content: 'Fotossíntese\n\nRoma\nPresente de Natal' });
  assert.equal(status, 200);
  assert.deepEqual(estudo, [true, null, false]);
  assert.match(ia.pedidos[0].messages[1].content, /1\. """Fotossíntese"""\n2\. """Roma"""\n3\. """Presente de Natal"""/);
  ia.respostas = Array(9).fill(500);
  assert.equal((await chamar({ mode: 'assuntos' })).status, 502);
  assert.equal((await chamar({ mode: 'assuntos', guest: false })).status, 401);
});

test('quem não é visitante precisa de sessão para gerar', async () => {
  assert.equal((await pedir({ guest: false })).status, 401);
  assert.equal((await pedir({ guest: false }, { Authorization: 'Bearer falso' })).status, 401);
  assert.equal(ia.pedidos.length, 0);
});

/* ---------------- Navegador ---------------- */

const cinco = { questoes: [1, 2, 3, 4, 5].map((n) => questao(n)) };

test('só conversas de estudo viram sugestão, e a IA é consultada uma vez', async () => {
  const dados = dadosAntigos();
  dados[CHAVES.conversas].push({ ...dados[CHAVES.conversas][1], id: 'c-bolo', title: 'Receita de Bolo' });
  dados[CHAVES.assuntos] = { Fotossíntese: true };
  const t = await abrir('/treinai', { dados, respostas: [{ estudo: [true, false] }] });
  const p = t.pagina;
  await p.locator('[data-assunto="Roma antiga"]').waitFor();
  assert.deepEqual(await p.locator('[data-assunto]').allInnerTexts(), ['Fotossíntese', 'Roma antiga']);
  assert.deepEqual(t.pedidos, [{ mode: 'assuntos', guest: true, content: 'Roma antiga\nReceita de Bolo' }]);
  await p.reload();
  await p.locator('[data-assunto="Roma antiga"]').waitFor();
  assert.equal(t.pedidos.length, 1);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('sem resposta da IA, nenhum título novo é sugerido e a página funciona', async () => {
  const dados = { ...dadosAntigos(), [CHAVES.assuntos]: '{quebrado' };
  const t = await abrir('/treinai', { dados, respostas: [502, cinco] });
  const p = t.pagina;
  await p.fill('#assunto', 'Guerra Fria');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('[data-assunto]').count(), 0);
  assert.equal(await p.inputValue('#assunto'), 'Guerra Fria');
  await p.click('#gerar');
  await p.locator('h1', { hasText: 'Pergunta 1?' }).waitFor();
  await t.fechar();
});

test('recusa de assunto fora de estudo explica o motivo', async () => {
  const t = await abrir('/treinai');
  const p = t.pagina;
  await p.route('**/functions/v1/**', (rota) => rota.fulfill({
    status: 422, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
    json: { error: 'x', motivo: 'fora-de-estudo' },
  }));
  await p.fill('#assunto', 'Receita de Bolo');
  await p.click('#gerar');
  await p.getByText('só cria blocos sobre conteúdos de estudo').waitFor();
  assert.equal(await p.inputValue('#assunto'), 'Receita de Bolo');
  assert.equal(await t.ler(CHAVES.blocos), null);
  await t.fechar();
});

const marcar = (p, i) => p.locator('.alternativa').nth(i).click();

test('gerar, responder, corrigir e refazer as erradas', async () => {
  const t = await abrir('/treinai', { dados: dadosAntigos(), respostas: [cinco] });
  const p = t.pagina;
  await p.getByRole('button', { name: 'Fotossíntese' }).click();
  await p.getByText('Difícil').click();
  await p.fill('#instrucoes', 'sem cálculo');
  await p.click('#gerar');
  await p.locator('h1', { hasText: 'Pergunta 1?' }).waitFor();
  assert.deepEqual(t.pedidos, [{
    mode: 'questoes', guest: true, content: 'Fotossíntese', quantidade: 5, nivel: 'dificil', instrucoes: 'sem cálculo',
  }]);

  for (const i of [0, 1, 0]) {
    await marcar(p, i);
    await p.getByRole('button', { name: 'Próxima' }).click();
  }
  await p.getByRole('button', { name: 'Pular' }).click();
  await p.getByRole('button', { name: 'Corrigir' }).click();
  await p.getByText('Faltam 2 questões.').waitFor();
  await p.getByRole('button', { name: 'Voltar' }).click();
  await p.locator('h1', { hasText: 'Pergunta 4?' }).waitFor();
  await marcar(p, 0);
  await p.getByRole('button', { name: 'Questão 5' }).click();
  await marcar(p, 4);
  await p.getByRole('button', { name: 'Corrigir' }).click();
  await p.locator('h1', { hasText: 'Você acertou 3 de 5' }).waitFor();
  assert.match(await p.locator('.correcao[open]').innerText(), /B\. Dois[\s\S]*A\. Um[\s\S]*Explicação 2/);

  await p.getByRole('button', { name: 'Erradas', exact: true }).click();
  assert.equal(await p.locator('.correcao').count(), 2);
  await p.getByRole('button', { name: 'Refazer as 2 erradas' }).click();
  assert.equal(await p.locator('.passos button').count(), 2);
  await marcar(p, 0);
  await p.getByRole('button', { name: 'Próxima' }).click();
  await marcar(p, 0);
  await p.getByRole('button', { name: 'Corrigir' }).click();
  await p.locator('h1', { hasText: 'Você acertou 2 de 2' }).waitFor();
  assert.equal(await p.locator('.tentativa').count(), 2);
  await p.getByRole('button', { name: 'Refazer o bloco' }).click();
  assert.equal(await p.locator('.passos button').count(), 5);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('recarregar mantém o bloco, a questão e as respostas', async () => {
  const t = await abrir('/treinai', { dados: { [CHAVES.blocos]: blocosDeTeste() } });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Em andamento' }).click();
  await p.locator('h1', { hasText: 'Pergunta 2?' }).waitFor();
  await marcar(p, 3);
  await p.reload();
  await p.locator('h1', { hasText: 'Pergunta 2?' }).waitFor();
  assert.equal(await p.locator('[name=alternativa]:checked').getAttribute('value'), '3');
  assert.match(await p.locator('.conversation-item.is-active').innerText(), /2 de 3/);
  await t.fechar();
});

test('erro na geração mantém o que foi preenchido e permite tentar de novo', async () => {
  const t = await abrir('/treinai', { respostas: [429, 422, 'resposta da função antiga', { questoes: [{}] }, cinco] });
  const p = t.pagina;
  await p.fill('#assunto', 'Guerra Fria');
  await p.click('#gerar');
  await p.getByText('O limite de uso da IA foi atingido').waitFor();
  assert.equal(await p.inputValue('#assunto'), 'Guerra Fria');
  await p.getByRole('button', { name: 'Tentar de novo' }).click();
  await p.getByText('Tente descrever de outro jeito').waitFor();
  for (let i = 0; i < 2; i += 1) {
    await p.getByRole('button', { name: 'Tentar de novo' }).click();
    await p.getByText('Tente de novo em instantes').waitFor();
  }
  assert.equal(await t.ler(CHAVES.blocos), null);
  await p.getByRole('button', { name: 'Tentar de novo' }).click();
  await p.locator('h1', { hasText: 'Pergunta 1?' }).waitFor();
  await t.fechar();
});

test('cancelar a geração não cria bloco', async () => {
  let liberar;
  const t = await abrir('/treinai', { respostas: [cinco], aguardarIA: new Promise((r) => { liberar = r; }) });
  const p = t.pagina;
  await p.fill('#assunto', 'Guerra Fria');
  await p.click('#gerar');
  await p.getByRole('button', { name: 'Cancelar' }).click();
  await p.locator('.gerar').waitFor();
  liberar();
  await p.waitForTimeout(300);
  assert.equal(await p.inputValue('#assunto'), 'Guerra Fria');
  assert.equal(await t.ler(CHAVES.blocos), null);
  await t.fechar();
});

test('menos questões do que o pedido avisa o aluno', async () => {
  const t = await abrir('/treinai', { respostas: [{ questoes: cinco.questoes.slice(0, 4) }] });
  await t.pagina.fill('#assunto', 'Guerra Fria');
  await t.pagina.click('#gerar');
  await t.pagina.getByText('A IA entregou 4 das 5 questões.').waitFor();
  await t.fechar();
});

test('renomear e excluir blocos', async () => {
  const t = await abrir('/treinai', { dados: { [CHAVES.blocos]: blocosDeTeste() } });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Em andamento' }).click();
  await p.click('#lapis');
  await p.fill('.conversation-edit-input', 'Pelo topo');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#nome', { hasText: 'Pelo topo' }).waitFor();

  for (const [de, para] of [['Terminado', 'Outro'], ['Pelo topo', 'Pela lista']]) {
    await p.getByRole('button', { name: `Opções do bloco ${de}` }).click();
    await p.getByRole('button', { name: 'Renomear', exact: true }).click();
    await p.fill('#campoNome', para);
    await p.press('#campoNome', 'Enter');
    await p.locator('.conversation-title', { hasText: para }).waitFor();
  }
  assert.equal(await p.locator('#nome').innerText(), 'Pela lista');
  assert.deepEqual((await t.ler(CHAVES.blocos)).map((b) => b.nome), ['Pela lista', 'Outro']);

  await p.getByRole('button', { name: 'Opções do bloco Pela lista' }).click();
  await p.getByRole('button', { name: 'Excluir' }).click();
  await p.keyboard.press('Escape');
  assert.equal((await t.ler(CHAVES.blocos)).length, 2);
  await p.getByRole('button', { name: 'Opções do bloco Pela lista' }).click();
  await p.getByRole('button', { name: 'Excluir' }).click();
  await p.getByRole('button', { name: 'Excluir' }).click();
  await p.locator('.gerar').waitFor();
  assert.deepEqual((await t.ler(CHAVES.blocos)).map((b) => b.nome), ['Outro']);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('tarefas de revisão vão para uma lista com o nome do bloco', async () => {
  const t = await abrir('/treinai', { dados: { [CHAVES.blocos]: blocosDeTeste() } });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Terminado' }).click();
  await p.getByRole('button', { name: 'Criar tarefas de revisão' }).click();
  await p.getByRole('link', { name: 'Ver tarefas' }).waitFor();
  await p.click('#lapis');
  await p.fill('.conversation-edit-input', 'Guerra Fria');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#nome', { hasText: 'Guerra Fria' }).waitFor();
  await p.getByRole('link', { name: 'Ver tarefas' }).click();
  await p.locator('#nomeLista', { hasText: 'Guerra Fria' }).waitFor();
  assert.deepEqual((await t.ler(CHAVES.tarefas)).map((x) => x.texto), ['Rever tema 2', 'Rever tema 3']);
  assert.equal(await p.locator('.task-item').count(), 2);
  await t.fechar();
});

test('explicar abre uma conversa nova no EstudAI com a questão', async () => {
  const t = await abrir('/treinai', {
    dados: { ...dadosAntigos(), [CHAVES.blocos]: blocosDeTeste() }, respostas: ['Veja a explicação.'],
  });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Terminado' }).click();
  await p.locator('.correcao[open]').getByRole('button', { name: 'Explicar no EstudAI' }).click();
  await p.locator('.bubble', { hasText: 'Veja a explicação.' }).waitFor();
  const { content } = t.pedidos[0];
  assert.match(content, /Pergunta 2\?[\s\S]*C\) Três[\s\S]*Resposta certa: A\) Um\nErrei: marquei C\) Três/);
  assert.equal((await t.ler(CHAVES.conversas)).length, 3);
  await p.reload();
  await p.locator('.bubble', { hasText: 'Veja a explicação.' }).waitFor();
  assert.equal(t.pedidos.length, 1, 'recarregar não pergunta de novo');
  await p.goBack();
  await p.locator('h1', { hasText: 'Você acertou 1 de 3' }).waitFor();
  await t.fechar();
});

test('questão com problema sai da nota, menos a última', async () => {
  const t = await abrir('/treinai', { dados: { [CHAVES.blocos]: blocosDeTeste() } });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Terminado' }).click();
  await p.locator('[data-problema="1"]').click();
  await p.locator('h1', { hasText: 'Você acertou 1 de 2' }).waitFor();
  await p.locator('.correcao[data-questao="2"] summary').click();
  await p.locator('[data-problema="2"]').click();
  await p.locator('h1', { hasText: 'Você acertou 1 de 1' }).waitFor();
  await p.locator('.correcao[data-questao="0"] summary').click();
  await p.locator('[data-problema="0"]').click();
  await p.getByText('pelo menos uma questão na nota').waitFor();
  await p.locator('[data-problema="1"]').click();
  await p.locator('h1', { hasText: 'Você acertou 1 de 2' }).waitFor();
  assert.deepEqual((await t.ler(CHAVES.blocos))[1].tentativas.at(-1), { acertos: 1, total: 2 });
  await t.fechar();
});

test('texto da IA nunca vira HTML, e dado estragado é ignorado', async () => {
  const ataque = '<img src=x onerror="window.invadido=1">';
  const [bom] = blocosDeTeste();
  bom.nome = ataque;
  bom.questoes = bom.questoes.map(() => ({
    enunciado: ataque, alternativas: [ataque, 'b'], correta: 0, explicacao: ataque, tema: ataque,
  }));
  const ruins = [null, {}, { ...bom, id: 'x', posicao: 9 }, { ...bom, id: 'y', questoes: [{}] }];
  const t = await abrir('/treinai', { dados: { [CHAVES.blocos]: [...ruins, bom] } });
  const p = t.pagina;
  assert.equal(await p.locator('.conversation-item').count(), 1);
  await p.locator('.conversation-item').click();
  await p.locator('[data-ir="2"]').click();
  await p.locator('[data-corrigir]').click();
  await p.locator('[data-corrigir="1"]').click();
  await p.locator('.correcao').first().waitFor();
  assert.equal(await p.locator('img').count(), 0);
  assert.equal(await p.evaluate(() => window.invadido), undefined);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('duas abas abertas não perdem blocos uma da outra', async () => {
  const t = await abrir('/treinai', { dados: { [CHAVES.blocos]: blocosDeTeste() }, respostas: [cinco] });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Em andamento' }).click();
  const outra = await p.context().newPage();
  await outra.goto(p.url().split('#')[0]);
  await outra.locator('.conversation-options').last().click();
  await outra.locator('[data-confirmar]').click();
  await outra.locator('[data-excluir]').click();
  await p.waitForFunction(() => document.querySelectorAll('.conversation-item').length === 1);
  await marcar(p, 0);
  assert.deepEqual((await t.ler(CHAVES.blocos)).map((b) => b.nome), ['Em andamento']);
  await t.fechar();
});
