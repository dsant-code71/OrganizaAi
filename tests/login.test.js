// Modo com login (Google), com sessão, banco e IA simulados. Nenhum teste fala com o Google ou o Supabase de verdade.

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { BASE, USUARIO, iniciar, encerrar, abrir, questao } = require('./apoio');

before(iniciar);
after(encerrar);

// Guarda o cabeçalho de autorização e o corpo de cada pedido à função de IA.
function vigiarIA(pagina) {
  const vistos = [];
  pagina.on('request', (pedido) => {
    if (pedido.url().includes('/functions/v1/') && pedido.method() === 'POST') {
      vistos.push({ autorizacao: pedido.headers().authorization ?? '', corpo: pedido.postDataJSON() });
    }
  });
  return vistos;
}

test('ExplicAI logado: conversa fica no banco e a IA recebe a sessão, sem modo visitante', async () => {
  const t = await abrir('/ia/', { conta: true, respostas: ['Mitose divide a célula.'] });
  const p = t.pagina;
  const ia = vigiarIA(p);
  await p.locator('#userName', { hasText: USUARIO.email }).waitFor();
  assert.equal(await p.locator('#logoutBtn').isVisible(), true);

  await p.fill('#messageInput', 'O que é mitose?');
  await p.press('#messageInput', 'Enter');
  await p.locator('.msg', { hasText: 'Mitose divide a célula.' }).waitFor();

  const conversa = t.banco.banco.conversations[0];
  assert.equal(conversa.user_id, USUARIO.id);
  const pedido = ia.find((item) => item.corpo.conversationId);
  assert.match(pedido.autorizacao, /^Bearer ey/);
  assert.equal(pedido.corpo.guest, undefined);
  assert.equal(pedido.corpo.conversationId, conversa.id);
  assert.equal(pedido.corpo.history, undefined, 'com login, o histórico vem do banco, não do navegador');
  assert.equal(await p.evaluate(() => localStorage.getItem('organizaai.estudai.visitante.v1')), null);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('ExplicAI abre carregando perfil e conversas uma vez só', async () => {
  const t = await abrir('/ia/', { conta: true });
  await t.pagina.locator('#userName', { hasText: USUARIO.email }).waitFor();
  await t.pagina.waitForTimeout(500);
  const contar = (nome) => t.banco.pedidos.filter((item) => item.nome === nome).length;
  assert.equal(contar('profiles'), 1);
  assert.equal(contar('rpc/registrar_acesso'), 1);
  assert.equal(contar('conversations'), 1);
  await t.fechar();
});

test('sem sessão, o ExplicAI vai para a tela de login e o Google devolve para o próprio site', async () => {
  const t = await abrir('/ia/', { conta: { logado: false } });
  const p = t.pagina;
  await p.waitForURL(/login\.html/);
  assert.equal(new URL(p.url()).searchParams.get('next'), '/ia/');
  await p.locator('#loginTitulo', { hasText: 'Como você quer estudar hoje?' }).waitFor();
  const ida = p.waitForRequest((pedido) => pedido.url().startsWith('https://accounts.google.com/'));
  await p.click('#googleBtn');
  const url = new URL((await ida).url());
  assert.equal(url.searchParams.get('client_id'), '116461329017-apsc687dt0g6m0gf2gkq07o1356n3l39.apps.googleusercontent.com');
  // O Google mostra este endereço em "Prosseguir para": tem de ser o do site, não o do Supabase.
  assert.equal(url.searchParams.get('redirect_uri'), `${BASE}/login.html`);
  assert.equal(url.searchParams.get('response_type'), 'id_token');
  assert.match(url.searchParams.get('nonce'), /^[0-9a-f]{64}$/);
  assert.ok(url.searchParams.get('state'));
  await t.fechar();
});

test('na volta do Google, o login vira sessão e segue para a página pedida', async () => {
  const t = await abrir('/login.html', { conta: { logado: false } });
  const p = t.pagina;
  await p.locator('#googleBtn').waitFor();
  await p.evaluate(() => sessionStorage.setItem('organizaai.loginGoogle.v1', JSON.stringify({ nonce: 'nonce-teste', estado: 'estado-teste', destino: '/treinai' })));
  await p.goto(`${BASE}/login.html?teste=volta#id_token=token-do-google&state=estado-teste`);
  await p.waitForURL(/\/treinai$/);
  const { provider, id_token: token, nonce } = t.banco.pedidosToken[0];
  assert.deepEqual({ provider, token, nonce }, { provider: 'google', token: 'token-do-google', nonce: 'nonce-teste' });
  await t.fechar();
});

test('volta do Google sem o pedido certo não entra e avisa', async () => {
  const t = await abrir('/login.html', { conta: { logado: false } });
  const p = t.pagina;
  await p.locator('#googleBtn').waitFor();
  await p.evaluate(() => sessionStorage.setItem('organizaai.loginGoogle.v1', JSON.stringify({ nonce: 'n', estado: 'outro', destino: '' })));
  await p.goto(`${BASE}/login.html?teste=volta#id_token=token-falso&state=estado-teste`);
  await p.locator('#mensagemLogin', { hasText: 'Não foi possível confirmar o login' }).waitFor();
  assert.equal(t.banco.pedidosToken.length, 0);
  assert.equal(new URL(p.url()).hash, '', 'o token sai do endereço');
  await t.fechar();
});

test('"Continuar sem conta" volta ao módulo como visitante e lembra da escolha', async () => {
  const t = await abrir('/organizai', { conta: { logado: false } });
  const p = t.pagina;
  await p.waitForURL(/login\.html/);
  await p.click('#visitanteBtn');
  await p.waitForURL(/\/organizai$/);
  await p.locator('#userMenu', { hasText: 'Visitante' }).waitFor();
  const entrar = p.locator('#userMenu .btn-entrar');
  assert.equal(await entrar.isVisible(), true);
  assert.match(await entrar.getAttribute('href'), /login\.html\?next=%2Forganizai$/);

  // A escolha vale para os outros módulos e para as próximas visitas.
  await p.goto(`${BASE}/ia/`);
  await p.locator('#userName', { hasText: 'Visitante' }).waitFor();
  assert.equal(await p.locator('#entrarLink').isVisible(), true);
  assert.equal(p.url(), `${BASE}/ia/`);

  await t.fechar();
});

test('quem entra com Google deixa de ser visitante', async () => {
  const t = await abrir('/login.html?next=%2Ftreinai', { conta: true, dados: { 'organizaai.acesso.v1': 'visitante' } });
  const p = t.pagina;
  await p.waitForURL(/\/treinai$/);
  assert.equal(await p.evaluate(() => localStorage.getItem('organizaai.acesso.v1')), null);
  await t.fechar();
});

test('perfil desativado não entra no ExplicAI nem no OrganizAI', async () => {
  const t = await abrir('/ia/', { conta: { ativo: false } });
  await t.pagina.waitForURL(/login\.html\?.*motivo=inativo/);
  await t.pagina.locator('#avisoLogin', { hasText: 'desativado' }).waitFor();
  await t.fechar();

  const o = await abrir('/organizai', { conta: { ativo: false } });
  await o.pagina.waitForURL(/login\.html\?.*motivo=inativo/);
  await o.fechar();
});

test('OrganizAI sem sessão manda para o login e lembra de onde veio', async () => {
  const t = await abrir('/organizai', { conta: { logado: false } });
  await t.pagina.waitForURL(/login\.html/);
  const url = new URL(t.pagina.url());
  assert.equal(url.searchParams.get('next'), '/organizai');
  assert.equal(await t.pagina.locator('#googleBtn').isVisible(), true);
  await t.fechar();
});

test('OrganizAI logado: tarefas e listas vão para o banco com o dono certo', async () => {
  const t = await abrir('/organizai', { conta: true });
  const p = t.pagina;
  await p.locator('#tituloTarefas', { hasText: 'Como vamos nos organizar hoje?' }).waitFor();
  await p.fill('#tarefaInput', 'Revisar biologia');
  await p.press('#tarefaInput', 'Enter');
  await p.locator('#tituloTarefas', { hasText: 'Falta 1 tarefa' }).waitFor();
  const [tarefa] = t.banco.banco.tasks;
  assert.equal(tarefa.texto, 'Revisar biologia');
  assert.equal(tarefa.user_id, USUARIO.id);

  await p.click('#novaListaBtn');
  await p.fill('.conversation-edit-input', 'Provas');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#nomeLista', { hasText: 'Provas' }).waitFor();
  const lista = t.banco.banco.task_lists.find((item) => item.nome === 'Provas');
  assert.equal(lista?.user_id, USUARIO.id);
  assert.equal(await p.evaluate(() => localStorage.getItem('organizaai.tarefas.visitante.v1')), null);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('OrganizAI logado sem a tabela de listas segue com "Minhas tarefas"', async () => {
  const t = await abrir('/organizai', { conta: { semListas: true } });
  const p = t.pagina;
  await p.locator('#tituloTarefas', { hasText: 'Como vamos nos organizar hoje?' }).waitFor();
  assert.equal(await p.locator('#novaListaBtn').isVisible(), false);
  await p.fill('#tarefaInput', 'Ler capítulo 2');
  await p.press('#tarefaInput', 'Enter');
  await p.locator('#tituloTarefas', { hasText: 'Falta 1 tarefa' }).waitFor();
  assert.equal(t.banco.banco.tasks.length, 1);
  assert.equal('list_id' in t.banco.banco.tasks[0], false);
  await t.fechar();
});

test('sair encerra a sessão e não volta logado ao recarregar', async () => {
  const t = await abrir('/organizai', { conta: true });
  const p = t.pagina;
  await p.locator('.btn-logout').click();
  await p.waitForURL(/login\.html/);
  await p.locator('#visitanteBtn').waitFor();
  assert.equal(await p.evaluate(() => localStorage.getItem('sb-zuucmcmaexwvxypsgfks-auth-token')), null);
  await p.goto(`${BASE}/organizai`);
  await p.waitForURL(/login\.html/);
  await t.fechar();
});

test('TreinAI logado: o bloco é pedido com a sessão, não como visitante', async () => {
  const cinco = { questoes: [1, 2, 3, 4, 5].map((n) => questao(n)) };
  const t = await abrir('/treinai', { conta: true, respostas: [cinco] });
  const p = t.pagina;
  const ia = vigiarIA(p);
  await p.locator('.user-info', { hasText: USUARIO.email }).waitFor();
  await p.fill('#assunto', 'Guerra Fria');
  await p.click('#gerar');
  await p.locator('h1', { hasText: 'Pergunta 1?' }).waitFor();
  const pedido = ia.find((item) => item.corpo.mode === 'questoes');
  assert.match(pedido.autorizacao, /^Bearer ey/);
  assert.equal(pedido.corpo.guest, false);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('com o login desligado, a tela de login leva direto ao site', async () => {
  const t = await abrir('/login.html?next=%2Forganizai');
  await t.pagina.waitForURL(/\/organizai$/);
  await t.pagina.locator('#userMenu', { hasText: 'Visitante' }).waitFor();
  assert.equal(await t.pagina.locator('#userMenu .btn-entrar').count(), 0, 'sem login ligado não há botão de entrar');
  await t.fechar();
});

test('tela de login cabe no celular, com as duas opções empilhadas', async () => {
  const t = await abrir('/login.html', { conta: { logado: false }, celular: true });
  const p = t.pagina;
  await p.locator('#visitanteBtn').waitFor();
  const medidas = await p.evaluate(() => ({
    sobra: document.documentElement.scrollWidth - window.innerWidth,
    google: document.querySelector('#googleBtn').getBoundingClientRect(),
    visitante: document.querySelector('#visitanteBtn').getBoundingClientRect(),
  }));
  assert.equal(medidas.sobra, 0);
  assert.ok(medidas.visitante.top > medidas.google.bottom, 'os cartões ficam um embaixo do outro');
  assert.ok(medidas.google.height >= 44 && medidas.visitante.height >= 44);
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('o link da plataforma abre a tela de login, mesmo para quem já escolheu "sem conta"', async () => {
  const t = await abrir('/', { conta: { logado: false }, dados: { 'organizaai.acesso.v1': 'visitante' } });
  const p = t.pagina;
  await p.waitForURL(`${BASE}/login.html`);
  await p.locator('#visitanteBtn').waitFor();
  await p.click('#visitanteBtn');
  await p.waitForURL(`${BASE}/ia/`);
  await p.locator('#messageInput').waitFor();
  await t.fechar();
});

test('com sessão, o link da plataforma passa pelo login e cai no ExplicAI', async () => {
  const t = await abrir('/', { conta: true });
  await t.pagina.waitForURL(`${BASE}/ia/`);
  await t.pagina.locator('#userName', { hasText: USUARIO.email }).waitFor();
  await t.fechar();
});

test('política de privacidade abre sem sessão e sem escolha, a partir da tela de login', async () => {
  const t = await abrir('/login.html', { conta: { logado: false } });
  const p = t.pagina;
  await p.getByRole('link', { name: 'Política de privacidade' }).click();
  await p.getByRole('heading', { level: 1, name: 'Política de privacidade' }).waitFor();
  await p.waitForTimeout(500);
  assert.equal(new URL(p.url()).pathname, '/privacidade');
  assert.deepEqual(t.erros, []);
  await t.fechar();
});
