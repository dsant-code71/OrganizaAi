'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { CHAVES, PLANO, iniciar, encerrar, abrir, dadosAntigos } = require('./apoio');

before(iniciar);
after(encerrar);

const textos = (p) => p.locator('.task-item:visible .task-text').allTextContents();
const lista = (p, nome) => p.locator('.conversation-item', { hasText: nome });

async function criarLista(p, nome) {
  await p.click('#novaListaBtn');
  await p.fill('.conversation-edit-input', nome);
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#nomeLista', { hasText: nome }).waitFor();
}

async function renomearAberta(p, nome, tecla = 'Enter') {
  await p.locator('.conversation-item.is-active').locator('..').locator('.conversation-options').click();
  await p.getByRole('button', { name: 'Renomear', exact: true }).click();
  await p.fill('.conversation-edit-input', nome);
  await p.press('.conversation-edit-input', tecla);
}

async function adicionar(p, texto) {
  await p.fill('#tarefaInput', texto);
  await p.press('#tarefaInput', 'Enter');
  await p.locator('.task-item', { hasText: texto }).waitFor();
}

for (const celular of [false, true]) {
  test(`criar lista e separar as tarefas (${celular ? 'celular' : 'computador'})`, async () => {
    const dados = dadosAntigos();
    const t = await abrir('/organizai', { celular, dados });
    const p = t.pagina;
    const abrirListas = () => (celular ? p.click('#listasToggle') : null);
    await p.locator('.task-item').first().waitFor();
    assert.equal(await p.locator('#nomeLista').innerText(), 'Minhas tarefas');

    await abrirListas();
    await criarLista(p, 'Faculdade');
    assert.deepEqual(await textos(p), []);
    await adicionar(p, 'Entregar trabalho');

    // As tarefas antigas continuam gravadas exatamente como estavam.
    const gravadas = await t.ler(CHAVES.tarefas);
    assert.deepEqual(gravadas.slice(0, 3), dados[CHAVES.tarefas]);
    const [nova] = await t.ler(CHAVES.listas);
    assert.equal(nova.nome, 'Faculdade');
    assert.equal(gravadas[3].listaId, nova.id);

    // A lista aberta é lembrada ao recarregar.
    await p.reload();
    await p.locator('.task-item', { hasText: 'Entregar trabalho' }).waitFor();
    assert.equal(await p.locator('#nomeLista').innerText(), 'Faculdade');

    await abrirListas();
    await lista(p, 'Minhas tarefas').click();
    await p.locator('.task-item', { hasText: 'Revisar biologia' }).waitFor();
    assert.equal((await textos(p)).length, 3);
    assert.equal(await lista(p, 'Minhas tarefas').locator('.lista-quantidade').textContent(), '2');
    assert.deepEqual(t.erros, []);
    await t.fechar();
  });
}

test('renomear e excluir lista', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await criarLista(p, 'Casa');
  await adicionar(p, 'Lavar louça');

  await p.getByRole('button', { name: 'Opções da lista Casa' }).click();
  await p.getByRole('button', { name: 'Renomear', exact: true }).click();
  await p.fill('.conversation-edit-input', 'Apartamento');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#nomeLista', { hasText: 'Apartamento' }).waitFor();

  await p.getByRole('button', { name: 'Opções da lista Apartamento' }).click();
  await p.getByRole('button', { name: 'Excluir' }).click();
  await p.locator('.conversation-menu-confirm', { hasText: 'Excluir a lista e 1 tarefa?' }).waitFor();
  await p.getByRole('button', { name: 'Excluir' }).click();
  await p.locator('#nomeLista', { hasText: 'Minhas tarefas' }).waitFor();

  assert.deepEqual(await t.ler(CHAVES.listas), []);
  assert.deepEqual(await t.ler(CHAVES.tarefas), dadosAntigos()[CHAVES.tarefas]);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('menu renomeia a lista aberta', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await criarLista(p, 'Casa');
  await renomearAberta(p, 'Nada', 'Escape');
  assert.equal(await p.locator('#nomeLista').innerText(), 'Casa');
  await renomearAberta(p, 'Apartamento');
  await p.locator('#nomeLista', { hasText: 'Apartamento' }).waitFor();
  assert.deepEqual((await t.ler(CHAVES.listas)).map((x) => x.nome), ['Apartamento']);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('Minhas tarefas pode ser renomeada e excluída', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  const excluir = async (nome) => {
    await p.getByRole('button', { name: `Opções da lista ${nome}` }).click();
    await p.getByRole('button', { name: 'Excluir' }).click();
    await p.locator('.conversation-menu-confirm').waitFor();
    await p.getByRole('button', { name: 'Excluir' }).click();
  };
  await renomearAberta(p, 'Estudos');
  await p.locator('#nomeLista', { hasText: 'Estudos' }).waitFor();
  await p.reload();
  await p.locator('#nomeLista', { hasText: 'Estudos' }).waitFor();
  assert.equal((await textos(p)).length, 3);

  await criarLista(p, 'Casa');
  await adicionar(p, 'Lavar louça');
  await excluir('Estudos');
  await lista(p, 'Estudos').waitFor({ state: 'detached' });
  await p.reload();
  await p.locator('.task-item', { hasText: 'Lavar louça' }).waitFor();
  assert.deepEqual(await p.locator('.conversation-title').allTextContents(), ['Casa']);
  assert.deepEqual((await t.ler(CHAVES.tarefas)).map((x) => x.texto), ['Lavar louça']);

  // Sem nenhuma lista, sobra uma padrão vazia.
  await excluir('Casa');
  await p.locator('#nomeLista', { hasText: 'Minhas tarefas' }).waitFor();
  await adicionar(p, 'Recomeçar');
  await excluir('Minhas tarefas');
  await p.locator('.task-item').waitFor({ state: 'detached' });
  assert.deepEqual(await p.locator('.conversation-title').allTextContents(), ['Minhas tarefas']);
  assert.deepEqual(await t.ler(CHAVES.tarefas), []);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('cancelar a criação e o nome vazio não criam lista', async () => {
  const t = await abrir('/organizai');
  const p = t.pagina;
  await p.click('#novaListaBtn');
  await p.fill('.conversation-edit-input', 'Rascunho');
  await p.press('.conversation-edit-input', 'Escape');
  await p.click('#novaListaBtn');
  await p.press('.conversation-edit-input', 'Enter');
  assert.equal(await p.locator('.conversation-item').count(), 1);
  assert.equal(await t.ler(CHAVES.listas), null);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('limpar e desfazer mexem só na lista aberta', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await criarLista(p, 'Casa');
  await adicionar(p, 'Lavar louça');
  await p.click('#btnLimpar');
  await p.locator('.toast').waitFor();
  assert.equal((await t.ler(CHAVES.tarefas)).length, 3);
  await p.click('.toast-acao');
  await p.locator('.task-item', { hasText: 'Lavar louça' }).waitFor();
  assert.equal((await t.ler(CHAVES.tarefas)).length, 4);
  await t.fechar();
});

test('desfazer conclusão depois de trocar de lista', async () => {
  const t = await abrir('/organizai', { dados: dadosAntigos() });
  const p = t.pagina;
  await p.locator('.task-item', { hasText: 'Revisar biologia' }).locator('.complete-btn').click();
  await p.locator('.toast').waitFor();
  await criarLista(p, 'Casa');
  await lista(p, 'Minhas tarefas').click();
  await p.click('.toast-acao');
  await p.waitForFunction(() => document.querySelector('[data-id="t1"]')?.dataset.concluida === 'false');
  assert.equal((await t.ler(CHAVES.tarefas)).find((x) => x.id === 't1').concluida, false);
  await t.fechar();
});

test('tarefa de lista inexistente aparece em Minhas tarefas', async () => {
  const dados = dadosAntigos();
  dados[CHAVES.tarefas][0].listaId = 'sumiu';
  const t = await abrir('/organizai', { dados });
  await t.pagina.locator('.task-item', { hasText: 'Revisar biologia' }).waitFor();
  assert.equal((await textos(t.pagina)).length, 3);
  await t.fechar();
});

test('plano do ExplicAI vira uma lista com o título da conversa', async () => {
  const comTitulo = (titulo) => [{ title: titulo }, { segment_start: 0 }, { delta: PLANO }, { segment_end: 0, continue: false }];
  const t = await abrir('/organizai', { dados: dadosAntigos(), respostas: [PLANO, comTitulo('Plano de Matemática'), PLANO] });
  const p = t.pagina;
  const irPara = (nome) => p.locator('.troca').getByRole('link', { name: nome }).click();
  const pedir = async (texto, cards) => {
    await p.fill('#messageInput', texto);
    await p.press('#messageInput', 'Enter');
    await p.locator('.plano-botao').nth(cards - 1).waitFor();
    await p.locator('#sendBtn[title="Enviar mensagem"]').waitFor();
  };
  const renomearConversa = async (nome) => {
    await p.locator('.conversation-item.is-active').locator('..').locator('.conversation-options').click();
    await p.locator('.conversation-menu-item:visible', { hasText: 'Editar título' }).click();
    await p.locator('.conversation-edit-input').fill(nome);
    await p.locator('.conversation-edit-input').press('Enter');
    await p.locator('#chatTitle', { hasText: nome }).waitFor();
  };
  await criarLista(p, 'Casa');
  await irPara('ExplicAI');

  // Importada antes de a conversa ter título: o nome chega depois.
  await p.click('#newConversationBtn');
  await pedir('Monte um plano', 1);
  await p.locator('.plano-botao').click();
  await p.locator('.plano-resultado.ok').waitFor();
  await pedir('Monte outro', 2);
  await p.locator('#chatTitle', { hasText: 'Plano de Matemática' }).waitFor();
  assert.deepEqual((await t.ler(CHAVES.listas)).map((x) => x.nome), ['Casa', 'Plano de Matemática']);

  // Outro plano da mesma conversa entra na mesma lista.
  await p.locator('.plano-botao').nth(1).click();
  await p.locator('.plano-resultado.ok', { hasText: 'em Plano de Matemática' }).waitFor();
  const longo = 'Matemática '.repeat(8).trim();
  await renomearConversa(longo);
  await renomearConversa('Frações');
  await p.locator('.plano-resultado a').last().click();
  await p.locator('.task-item', { hasText: 'Estudar frações' }).first().waitFor();
  assert.equal(await p.locator('#nomeLista').innerText(), 'Frações');
  assert.equal((await textos(p)).length, 6);

  // Nome escrito pelo aluno na lista não é trocado.
  await lista(p, 'Frações').locator('..').locator('.conversation-options').click();
  await p.getByRole('button', { name: 'Renomear', exact: true }).click();
  await p.fill('.conversation-edit-input', 'Minha lista');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#nomeLista', { hasText: 'Minha lista' }).waitFor();
  await irPara('ExplicAI');
  await p.locator('.conversation-item', { hasText: 'Frações' }).click();
  await renomearConversa('Outro título');
  assert.deepEqual((await t.ler(CHAVES.listas)).map((x) => x.nome), ['Casa', 'Minha lista']);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('nome de lista não vira HTML', async () => {
  const t = await abrir('/organizai');
  const p = t.pagina;
  await criarLista(p, '<img src=x onerror=alert(1)>');
  assert.equal(await p.locator('#sidebar img, .todo-topo img').count(), 0);
  await t.fechar();
});
