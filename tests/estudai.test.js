'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { CHAVES, PLANO, PERGUNTAS, iniciar, encerrar, abrir, dadosAntigos } = require('./apoio');

before(iniciar);
after(encerrar);

async function enviar(pagina, texto) {
  await pagina.fill('#messageInput', texto);
  await pagina.click('#sendBtn');
}

async function esperarResposta(pagina, texto) {
  await pagina.locator('.msg-assistant:not(.msg-typing)', { hasText: texto }).last().waitFor();
  await pagina.waitForFunction(() => document.getElementById('messages').getAttribute('aria-busy') !== 'true');
}

for (const celular of [false, true]) {
  test(`conversar, guardar e reabrir (${celular ? 'celular' : 'computador'})`, async () => {
    const t = await abrir('/ia/', { celular, respostas: ['Olá, vamos **estudar**!'] });
    await enviar(t.pagina, 'Oi');
    await esperarResposta(t.pagina, 'vamos estudar');
    assert.equal(await t.pagina.locator('.msg-user .bubble').innerText(), 'Oi');
    assert.equal(await t.pagina.locator('.msg-assistant .bubble strong').innerText(), 'estudar');
    assert.equal(await t.pagina.locator('#emptyState').isVisible(), false);

    const [conversa] = await t.ler(CHAVES.conversas);
    assert.deepEqual(Object.keys(conversa).sort(), ['id', 'messages', 'title', 'updated_at']);
    assert.deepEqual(conversa.messages.map((m) => [m.role, m.content]), [
      ['user', 'Oi'],
      ['assistant', 'Olá, vamos **estudar**!'],
    ]);

    await t.pagina.reload();
    await esperarResposta(t.pagina, 'vamos estudar');
    assert.deepEqual(t.erros, []);
    await t.fechar();
  });
}

test('sugestão da tela inicial preenche ou envia a pergunta', async () => {
  const t = await abrir('/ia/');
  const sugestao = t.pagina.locator('.suggestion').first();
  const texto = await sugestao.getAttribute('data-prompt');
  await sugestao.click();
  const campo = await t.pagina.inputValue('#messageInput');
  const enviadas = await t.pagina.locator('.msg-user .bubble').allInnerTexts();
  assert.ok([campo, ...enviadas].some((valor) => valor.trim() === texto.trim()));
  await t.fechar();
});

test('título sugerido pela IA é aplicado', async () => {
  const t = await abrir('/ia/', {
    respostas: [[
      { segment_start: 0 },
      { delta: 'Certo.' },
      { segment_end: 0, continue: false },
      { title: 'Estudo de frações' },
    ]],
  });
  await enviar(t.pagina, 'Me ajude com frações');
  await esperarResposta(t.pagina, 'Certo.');
  await t.pagina.locator('#chatTitle', { hasText: 'Estudo de frações' }).waitFor();
  assert.equal((await t.ler(CHAVES.conversas))[0].title, 'Estudo de frações');
  await t.fechar();
});

test('editar mensagem refaz a resposta e descarta o resto', async () => {
  const t = await abrir('/ia/', { respostas: ['Primeira.', 'Segunda.'] });
  await enviar(t.pagina, 'Pergunta A');
  await esperarResposta(t.pagina, 'Primeira.');
  await t.pagina.hover('.msg-user');
  await t.pagina.click('.msg-user [data-acao="editar"]');
  await t.pagina.fill('.message-edit', 'Pergunta B');
  await t.pagina.click('[data-acao="confirmar"]');
  await esperarResposta(t.pagina, 'Segunda.');
  const [conversa] = await t.ler(CHAVES.conversas);
  assert.deepEqual(conversa.messages.map((m) => m.content), ['Pergunta B', 'Segunda.']);
  await t.fechar();
});

test('cancelar a edição preserva a mensagem', async () => {
  const t = await abrir('/ia/', { dados: dadosAntigos() });
  await t.pagina.locator('.conversation-item', { hasText: 'Fotossíntese' }).click();
  await esperarResposta(t.pagina, 'glicose');
  await t.pagina.hover('.msg-user');
  await t.pagina.click('.msg-user [data-acao="editar"]');
  await t.pagina.fill('.message-edit', 'outra coisa');
  await t.pagina.click('[data-acao="cancelar"]');
  assert.equal(await t.pagina.locator('.msg-user .bubble').innerText(), 'O que é fotossíntese?');
  assert.equal(t.pedidos.length, 0);
  await t.fechar();
});

test('regenerar troca só a última resposta', async () => {
  const t = await abrir('/ia/', { respostas: ['Versão um.', 'Versão dois.'] });
  await enviar(t.pagina, 'Explique');
  await esperarResposta(t.pagina, 'Versão um.');
  await t.pagina.hover('.msg-assistant');
  await t.pagina.click('.msg-assistant [data-acao="regenerar"]');
  await esperarResposta(t.pagina, 'Versão dois.');
  const [conversa] = await t.ler(CHAVES.conversas);
  assert.deepEqual(conversa.messages.map((m) => m.content), ['Explique', 'Versão dois.']);
  await t.fechar();
});

test('plano vira tarefas no OrganizAI', async () => {
  const t = await abrir('/ia/', { respostas: [PLANO] });
  const p = t.pagina;
  await enviar(p, 'Monte um guia');
  await esperarResposta(p, 'Segue o guia');
  await p.locator('.plano-item').nth(2).waitFor();
  await p.locator('.plano-item input[type="checkbox"]').nth(2).uncheck();
  await p.locator('.plano-prioridade').nth(1).selectOption('baixa');
  await p.click('.plano-botao');
  await p.locator('.plano-resultado.ok', { hasText: '2 tarefas adicionadas' }).waitFor();
  const tarefas = await t.ler(CHAVES.tarefas);
  assert.deepEqual(tarefas.map((x) => [x.texto, x.prioridade, x.concluida]).sort(), [
    ['Estudar frações', 'alta', false],
    ['Resolver exercícios', 'baixa', false],
  ]);
  await p.click('.plano-resultado a');
  await p.locator('.task-item', { hasText: 'Estudar frações' }).waitFor();
  await t.fechar();
});

test('perguntas são corrigidas e enviadas para explicação', async () => {
  const t = await abrir('/ia/', { respostas: [PERGUNTAS, 'Explicação final.'] });
  const p = t.pagina;
  await enviar(p, 'Faça perguntas');
  await esperarResposta(p, 'Vamos treinar');
  await p.locator('.quiz-pergunta').nth(1).waitFor();
  assert.equal(await p.locator('.quiz-botao').isDisabled(), true);

  const simples = p.locator('.quiz-pergunta').nth(0).locator('input');
  await simples.nth(0).check();
  await simples.nth(1).check();
  assert.equal(await simples.nth(0).isChecked(), false, 'pergunta simples aceita uma alternativa');
  const multipla = p.locator('.quiz-pergunta').nth(1).locator('input');
  await multipla.nth(0).check();
  await multipla.nth(1).check();
  await p.click('.quiz-botao');

  await p.locator('.quiz-resultado', { hasText: 'Você acertou 1 de 2' }).waitFor();
  assert.equal(await p.locator('.quiz-feedback.ok').count(), 1);
  assert.equal(await p.locator('.quiz-feedback.erro').count(), 1);
  assert.equal(await p.locator('.quiz-alternativa.is-errada').count(), 1);
  await esperarResposta(p, 'Explicação final.');
  assert.equal(t.pedidos.length, 2);
  await t.fechar();
});

test('erro da IA permite tentar novamente', async () => {
  const t = await abrir('/ia/', { respostas: [500, 'Agora foi.'] });
  await enviar(t.pagina, 'Oi');
  await t.pagina.click('.retry-btn');
  await esperarResposta(t.pagina, 'Agora foi.');
  assert.equal(await t.pagina.locator('.msg-error').count(), 0);
  await t.fechar();
});

test('limite diário mostra aviso', async () => {
  const t = await abrir('/ia/', { respostas: [429] });
  await enviar(t.pagina, 'Oi');
  await t.pagina.locator('.msg-error', { hasText: 'limite gratuito da IA acabou' }).waitFor();
  await t.fechar();
});

test('parar a geração libera o envio', async () => {
  const t = await abrir('/ia/', { aguardarIA: new Promise(() => {}) });
  await enviar(t.pagina, 'Texto longo');
  await t.pagina.locator('#sendBtn.is-stop').waitFor();
  await t.pagina.click('#sendBtn');
  await t.pagina.waitForFunction(() => !document.querySelector('#sendBtn').classList.contains('is-stop'));
  assert.equal(await t.pagina.locator('.msg-typing').count(), 0);
  await t.fechar();
});

test('Enter envia no computador e quebra linha no celular', async () => {
  const pc = await abrir('/ia/', { respostas: ['Ok.'] });
  await pc.pagina.fill('#messageInput', 'Oi');
  await pc.pagina.press('#messageInput', 'Enter');
  await esperarResposta(pc.pagina, 'Ok.');
  await pc.fechar();

  const cel = await abrir('/ia/', { celular: true });
  await cel.pagina.fill('#messageInput', 'Oi');
  await cel.pagina.press('#messageInput', 'Enter');
  assert.equal(await cel.pagina.inputValue('#messageInput'), 'Oi\n');
  assert.equal(cel.pedidos.length, 0);
  await cel.fechar();
});

test('conversas antigas abrem, fixam, renomeiam, buscam e excluem', async () => {
  const t = await abrir('/ia/', { dados: dadosAntigos() });
  const p = t.pagina;
  await p.locator('.conversation-item').nth(1).waitFor();
  assert.deepEqual(await p.locator('.conversation-title').allTextContents(), ['Roma antiga', 'Fotossíntese']);
  assert.deepEqual(await p.locator('.conversation-group-label').allTextContents(), ['Fixadas', 'Hoje']);

  await p.locator('.conversation-item', { hasText: 'Roma antiga' }).click();
  await esperarResposta(p, 'Um general romano.');

  await p.fill('#conversationSearch', 'glicose');
  assert.deepEqual(await p.locator('.conversation-title').allTextContents(), ['Fotossíntese']);
  await p.fill('#conversationSearch', '');

  const roma = p.locator('[data-conversation-id="c-roma"]');
  await roma.locator('.conversation-options').click();
  await roma.getByRole('menuitem', { name: 'Desafixar conversa' }).click();
  assert.deepEqual(await t.ler(CHAVES.fixadas), []);

  await roma.locator('.conversation-options').click();
  await roma.getByRole('menuitem', { name: 'Editar título' }).click();
  await p.fill('.conversation-edit-input', 'Império Romano');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('.conversation-title', { hasText: 'Império Romano' }).waitFor();

  const fotos = p.locator('[data-conversation-id="c-fotos"]');
  await fotos.locator('.conversation-options').click();
  await fotos.getByRole('menuitem', { name: 'Excluir' }).click();
  await fotos.locator('.conversation-menu-btn.is-danger').click();
  await p.waitForFunction(() => document.querySelectorAll('.conversation-row').length === 1);
  const restantes = await t.ler(CHAVES.conversas);
  assert.deepEqual(restantes.map((c) => [c.id, c.title, c.messages.length]), [['c-roma', 'Império Romano', 2]]);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('nova conversa mostra a tela inicial', async () => {
  const t = await abrir('/ia/', { dados: dadosAntigos() });
  await t.pagina.locator('.msg').first().waitFor();
  await t.pagina.click('#newConversationBtn');
  await t.pagina.locator('#emptyState').waitFor();
  assert.equal((await t.ler(CHAVES.conversas)).length, 3);
  await t.fechar();
});

test('conteúdo perigoso da IA é higienizado', async () => {
  const t = await abrir('/ia/', {
    respostas: ['Veja <img src=x onerror="window.invadiu=1"><script>window.invadiu=1</script> fim'],
  });
  await enviar(t.pagina, 'Oi');
  await esperarResposta(t.pagina, 'fim');
  assert.equal(await t.pagina.evaluate(() => window.invadiu), undefined);
  assert.equal(await t.pagina.locator('.bubble script, .bubble [onerror]').count(), 0);
  await t.fechar();
});
