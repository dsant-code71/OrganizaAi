'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { CHAVES, iniciar, encerrar, abrir, dadosAntigos } = require('./apoio');

before(iniciar);
after(encerrar);

const textos = (p) => p.locator('.task-item:visible .task-text').allTextContents();
const tarefa = (p, texto) => p.locator('.task-item', { hasText: texto });

async function esperarQuantidade(p, seletor, quantidade) {
  await p.waitForFunction(
    ([s, n]) => document.querySelectorAll(s).length === n,
    [seletor, quantidade],
  );
}

for (const celular of [false, true]) {
  test(`adicionar, priorizar e concluir tarefa (${celular ? 'celular' : 'computador'})`, async () => {
    const t = await abrir('/organizai', { celular });
    const p = t.pagina;
    assert.equal(await p.locator('#addBtn').isDisabled(), true);
    await p.fill('#tarefaInput', 'Estudar química');
    await p.click('#addBtn');
    const item = tarefa(p, 'Estudar química');
    await item.waitFor();
    assert.equal(await p.inputValue('#tarefaInput'), '');

    await item.locator('.priority-select').selectOption('alta');
    await item.locator('.complete-btn').click();
    await p.locator('.task-item[data-concluida="true"]').waitFor();

    const [salva] = await t.ler(CHAVES.tarefas);
    assert.deepEqual(Object.keys(salva).sort(), ['concluida', 'criadoEm', 'id', 'ordem', 'prioridade', 'texto']);
    assert.deepEqual([salva.texto, salva.prioridade, salva.concluida], ['Estudar química', 'alta', true]);

    await p.reload();
    await p.locator('.task-item[data-concluida="true"]', { hasText: 'Estudar química' }).waitFor();
    assert.deepEqual(t.erros, []);
    await t.fechar();
  });
}

test('Enter adiciona a tarefa', async () => {
  const t = await abrir('/organizai');
  await t.pagina.fill('#tarefaInput', 'Ler');
  await t.pagina.press('#tarefaInput', 'Enter');
  await tarefa(t.pagina, 'Ler').waitFor();
  await t.fechar();
});

test('tarefas antigas, filtros e contador', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await esperarQuantidade(p, '.task-item', 3);
  assert.deepEqual((await textos(p)).sort(), ['Fazer simulado', 'Ler capítulo 3', 'Revisar biologia']);
  assert.match(await p.locator('#count').textContent(), /3/);

  await p.click('#btnConcluidas');
  assert.deepEqual(await textos(p), ['Ler capítulo 3']);
  await p.click('#btnNaoConcluidas');
  assert.deepEqual((await textos(p)).sort(), ['Fazer simulado', 'Revisar biologia']);
  await p.click('#btnTodas');
  assert.equal((await textos(p)).length, 3);
  await t.fechar();
});

test('remover e desfazer', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await esperarQuantidade(p, '.task-item', 3);
  const resumo = (lista) => lista.map((x) => [x.id, x.texto, x.prioridade, x.concluida]).sort();
  const antes = await t.ler(CHAVES.tarefas);
  await tarefa(p, 'Revisar biologia').locator('.remove-btn').click();
  await esperarQuantidade(p, '.task-item', 2);
  await p.click('.toast-acao');
  await esperarQuantidade(p, '.task-item', 3);
  assert.deepEqual(resumo(await t.ler(CHAVES.tarefas)), resumo(antes));
  await t.fechar();
});

test('concluir e desfazer', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await tarefa(p, 'Fazer simulado').locator('.complete-btn').click();
  await esperarQuantidade(p, '.task-item[data-concluida="true"]', 2);
  await p.click('.toast-acao');
  await esperarQuantidade(p, '.task-item[data-concluida="true"]', 1);
  assert.equal((await t.ler(CHAVES.tarefas)).find((x) => x.id === 't3').concluida, false);
  await t.fechar();
});

test('limpar lista e desfazer', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await p.click('#btnLimpar');
  await esperarQuantidade(p, '.task-item', 0);
  await p.click('.toast-acao');
  await esperarQuantidade(p, '.task-item', 3);
  assert.equal((await t.ler(CHAVES.tarefas)).length, 3);
  await t.fechar();
});

test('texto de tarefa não vira HTML', async () => {
  const t = await abrir('/organizai');
  await t.pagina.fill('#tarefaInput', '<img src=x onerror="window.invadiu=1">');
  await t.pagina.click('#addBtn');
  await t.pagina.locator('.task-item').waitFor();
  assert.equal(await t.pagina.locator('.task-item img').count(), 0);
  assert.equal(await t.pagina.evaluate(() => window.invadiu), undefined);
  await t.fechar();
});

test('lista vazia convida a organizar, com a palavra grifada', async () => {
  const t = await abrir('/organizai');
  const p = t.pagina;
  await p.locator('#tituloTarefas .marca-texto', { hasText: 'organizar' }).waitFor();
  assert.equal(await p.locator('#tituloTarefas').innerText(), 'Como vamos nos organizar hoje?');
  await p.fill('#tarefaInput', 'Ler');
  await p.press('#tarefaInput', 'Enter');
  await p.locator('#tituloTarefas', { hasText: 'Falta 1 tarefa' }).waitFor();
  await t.fechar();
});
