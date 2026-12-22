'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  BASE, CHAVES, PLANO, PERGUNTAS, iniciar, encerrar, abrir, dadosAntigos, blocosDeTeste,
} = require('./apoio');

before(iniciar);
after(encerrar);

const tema = (p) => p.evaluate(() => document.documentElement.dataset.theme);
const destaque = (p) => p.evaluate(
  () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
);

test('navegar entre os módulos no celular', async () => {
  const t = await abrir('/ia/', { celular: true, dados: dadosAntigos() });
  const p = t.pagina;
  const barra = p.locator('.barra-nav');
  await p.locator('.msg').first().waitFor();

  await barra.getByRole('button', { name: 'Conversas' }).click();
  await p.locator('.conversation-item', { hasText: 'Roma antiga' }).click();
  await p.locator('.bubble', { hasText: 'Um general romano.' }).waitFor();
  await p.locator('#sidebar').waitFor({ state: 'hidden' });

  await barra.getByRole('link', { name: 'Tarefas' }).click();
  await p.locator('.task-item').first().waitFor();
  assert.ok(p.url().endsWith('/organizai'));

  await barra.getByRole('button', { name: 'Listas' }).click();
  await p.locator('.conversation-item', { hasText: 'Minhas tarefas' }).waitFor();
  assert.equal(await p.locator('.todo-main').evaluate((el) => el.inert), true);
  await barra.getByRole('link', { name: 'Tarefas' }).click();
  await p.locator('#sidebar').waitFor({ state: 'hidden' });
  assert.equal(await p.locator('.todo-main').evaluate((el) => el.inert), false);
  await barra.getByRole('link', { name: 'Treinar' }).click();
  await p.locator('.gerar').waitFor();
  assert.ok(p.url().endsWith('/treinai'));
  await barra.getByRole('link', { name: 'Estudar' }).click();
  await p.locator('.chat-main').waitFor();
  assert.deepEqual(t.erros, []);
  await t.fechar();
});

test('menu da conversa aparece inteiro em tela baixa', async () => {
  const t = await abrir('/ia/', {
    celular: true, dados: dadosAntigos(), contexto: { viewport: { width: 740, height: 360 } },
  });
  const p = t.pagina;
  await p.click('#sidebarToggle');
  for (const indice of [0, 1]) {
    await p.locator('.conversation-options').nth(indice).click();
    const folga = await p.evaluate(() => {
      const lista = document.getElementById('conversationsList').getBoundingClientRect();
      const menu = document.querySelector('.conversation-menu:not([hidden])').getBoundingClientRect();
      return [menu.top - lista.top, lista.bottom - menu.bottom];
    });
    assert.ok(folga.every((valor) => valor >= -1), `menu cortado: ${folga}`);
    await p.keyboard.press('Escape');
  }
  await t.fechar();
});

test('renomear a conversa pela barra lateral', async () => {
  const t = await abrir('/ia/', { dados: dadosAntigos() });
  const p = t.pagina;
  await p.locator('.conversation-item', { hasText: 'Fotossíntese' }).click();
  await p.locator('.conversation-item.is-active').locator('..').locator('.conversation-options').click();
  await p.locator('.conversation-menu-item:visible', { hasText: 'Editar título' }).click();
  await p.fill('.conversation-edit-input', 'Plantas');
  await p.press('.conversation-edit-input', 'Enter');
  await p.locator('#chatTitle', { hasText: 'Plantas' }).waitFor();
  assert.equal((await t.ler(CHAVES.conversas)).find((c) => c.id === 'c-fotos').title, 'Plantas');
  await t.fechar();
});

for (const rota of ['/ia/', '/organizai', '/treinai']) {
  test(`o nome do que está aberto não aparece no topo em ${rota}`, async () => {
    for (const celular of [false, true]) {
      const t = await abrir(rota, { celular, dados: dadosAntigos() });
      const nome = await t.pagina.locator('#chatTitle, #nomeLista, #nome').boundingBox();
      assert.ok(nome.width <= 1 && nome.height <= 1);
      await t.fechar();
    }
  });
}

// A primeira linha de cada tela, vazia ou com conteúdo, começa na mesma altura.
for (const [aparelho, viewport, alturaEsperada] of [
  ['computador', { width: 1280, height: 800 }, 52],
  ['monitor grande', { width: 1920, height: 1080 }, 52],
  ['celular', { width: 390, height: 844 }, 68],
]) {
  test(`módulos começam na mesma altura (${aparelho})`, async () => {
    const dados = { ...dadosAntigos(), [CHAVES.blocos]: blocosDeTeste() };
    const celular = aparelho === 'celular';
    const medir = async (rota, seletor, conteudo, nome) => {
      const t = await abrir(rota, { celular, contexto: { viewport }, ...(conteudo && { dados }) });
      const p = t.pagina;
      if (nome) {
        if (celular) await p.locator('.barra-nav button').first().click();
        await p.locator('.conversation-item', { hasText: nome }).click();
        await p.locator('.conversation-item.is-active', { hasText: nome }).waitFor({ state: 'attached' });
      }
      const alvo = p.locator(seletor).first();
      await alvo.waitFor();
      const medida = await alvo.evaluate((el) => [Math.round(el.getBoundingClientRect().top), getComputedStyle(el).fontSize]);
      await t.fechar();
      return medida;
    };
    const vazias = [await medir('/ia/', '#emptyState h2'), await medir('/organizai', '#tituloTarefas'), await medir('/treinai', '.gerar h1')];
    assert.deepEqual(vazias, vazias.map(() => [alturaEsperada, celular ? '36px' : '40px']));
    const cheias = [await medir('/ia/', '.msg', true, 'Roma antiga'), await medir('/organizai', '#tituloTarefas', true),
      await medir('/treinai', '.coluna:not(.gerar) > *', true, 'Em andamento'), await medir('/treinai', '.coluna:not(.gerar) h1', true, 'Terminado')];
    assert.deepEqual(cheias.map(([topo]) => topo), cheias.map(() => alturaEsperada));
  });
}

test('cores de destaque mantêm contraste nos dois temas', async () => {
  const t = await abrir('/ia/');
  const baixos = await t.pagina.evaluate(() => {
    const lum = (hex) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const razao = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const cores = [...document.querySelectorAll('#accentSlot [data-accent-value]')].map((b) => b.dataset.accentValue);
    const falhas = [];
    for (const tema of ['light', 'dark']) {
      window.OrganizaTema.aplicar(tema);
      for (const cor of [...cores, '#4f46e5', '#ffff00', '#000000', '#808080']) {
        window.OrganizaTema.aplicarCor(cor || null);
        const v = (nome) => getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
        const pares = [['--accent', '--accent-contrast'], ['--accent-strong', '--accent-contrast'],
          ['--accent-text', '--bg'], ['--accent-text', '--surface-2'], ['--text-muted', '--surface-2']];
        for (const [a, b] of pares) {
          const r = razao(v(a), v(b));
          if (r < 4.5) {
            falhas.push(`${tema} ${cor || 'padrão'} ${a}/${b} ${r.toFixed(2)}`);
          }
        }
      }
    }
    return falhas;
  });
  assert.deepEqual(baixos, []);
  await t.fechar();
});

test('a cor dos detalhes é a mesma no tema claro e no escuro', async () => {
  const t = await abrir('/ia/');
  for (const cor of [null, '#0369a1', '#16a34a', '#ffff00']) {
    const [claro, escuro] = await t.pagina.evaluate((c) => ['light', 'dark'].map((tema) => {
      window.OrganizaTema.aplicar(tema);
      window.OrganizaTema.aplicarCor(c);
      const estilo = getComputedStyle(document.documentElement);
      return ['--accent', '--accent-strong', '--accent-contrast'].map((nome) => estilo.getPropertyValue(nome).trim());
    }), cor);
    assert.deepEqual(escuro, claro);
  }
  await t.fechar();
});

test('marca-texto e módulo atual seguem a cor dos detalhes', async () => {
  const t = await abrir('/ia/');
  for (const cor of [null, '#c2255c']) {
    const [esperada, modulo, marca] = await t.pagina.evaluate((c) => {
      window.OrganizaTema.aplicarCor(c);
      const amostra = document.body.appendChild(document.createElement('i'));
      amostra.style.background = 'var(--accent)';
      return [getComputedStyle(amostra).backgroundColor,
        getComputedStyle(document.querySelector('.troca [aria-current]')).backgroundColor,
        getComputedStyle(document.querySelector('.marca-texto')).backgroundImage];
    }, cor);
    assert.equal(modulo, esperada);
    assert.ok(marca.includes(esperada), marca);
  }
  await t.fechar();
});

test('raiz passa pela tela de login e, com o login desligado, segue para o ExplicAI', async () => {
  const t = await abrir('/');
  await t.pagina.waitForURL(`${BASE}/ia/`);
  assert.equal(t.pagina.url(), `${BASE}/ia/`);
  await t.fechar();
});

for (const rota of ['/ia/', '/organizai', '/treinai']) {
  test(`trocar e lembrar o tema em ${rota}`, async () => {
    const t = await abrir(rota, { contexto: { colorScheme: 'light' } });
    const inicial = await tema(t.pagina);
    await t.pagina.locator('.theme-toggle:visible').first().click();
    const trocado = await tema(t.pagina);
    assert.notEqual(trocado, inicial);
    await t.pagina.reload();
    assert.equal(await tema(t.pagina), trocado);
    await t.pagina.goto(BASE + (rota === '/ia/' ? '/organizai' : '/ia/'));
    assert.equal(await tema(t.pagina), trocado, 'o tema vale para todos os módulos');
    await t.fechar();
  });

  test(`cor salva e restaurada em ${rota}`, async () => {
    const t = await abrir(rota, { dados: { [CHAVES.cor]: '#7c3aed', [CHAVES.tema]: 'light' } });
    const personalizada = await destaque(t.pagina);
    await t.pagina.locator('.accent-toggle:visible').first().click();
    await t.pagina.locator('.accent-reset:visible').first().click();
    assert.notEqual(await destaque(t.pagina), personalizada);
    await t.pagina.locator('.accent-swatch:visible').nth(3).click();
    const escolhida = await destaque(t.pagina);
    await t.pagina.reload();
    assert.equal(await destaque(t.pagina), escolhida);
    await t.fechar();
  });
}

// Nada pode estourar a largura; alvos de toque precisam de 44px e campos de 16px.
function conferirTela(pagina, toque) {
  return pagina.evaluate((alvoDeToque) => {
    const problemas = new Set();
    const largura = document.documentElement.clientWidth;

    if (document.documentElement.scrollWidth > largura) {
      problemas.add(`rolagem lateral: ${document.documentElement.scrollWidth} > ${largura}`);
    }

    if (alvoDeToque) {
      const alvos = 'button, a[href], select, textarea, summary, input:not([type="checkbox"])';
      document.querySelectorAll(alvos).forEach((el) => {
        const r = el.getBoundingClientRect();
        const visivel = el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          && r.width > 1 && r.right > 0 && r.left < largura && !el.closest('[inert]');
        if (!visivel) {
          return;
        }
        const nome = el.id || el.className;
        if (r.height < 43.5 || r.width < 43.5) {
          problemas.add(`alvo pequeno: ${nome} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        if (el.matches('input, textarea, select') && parseFloat(getComputedStyle(el).fontSize) < 16) {
          problemas.add(`fonte menor que 16px: ${nome}`);
        }
      });
    }

    return [...problemas];
  }, toque);
}

const telas = [
  { width: 320, height: 568 },
  { width: 375, height: 812 },
  { width: 740, height: 360 },
  { width: 820, height: 1180 },
  { width: 1280, height: 800 },
];

for (const tela of telas) {
  test(`telas cabem em ${tela.width}x${tela.height}`, async () => {
    const toque = tela.width < 1000;
    const contexto = { viewport: tela };
    const agora = new Date().toISOString();
    const dados = dadosAntigos();
    const [conversaLonga] = dados[CHAVES.conversas];
    dados[CHAVES.tarefas][0].texto = 'Palavra'.repeat(25);
    dados[CHAVES.fixadas] = [conversaLonga.id];
    conversaLonga.messages.push(
      { role: 'user', content: 'x'.repeat(300), created_at: agora },
      {
        role: 'assistant',
        content: `${PLANO}\n\n| A | B | C | D |\n|---|---|---|---|\n| coluna longa | coluna longa | coluna longa | coluna longa |\n`,
        created_at: agora,
      },
      { role: 'assistant', content: PERGUNTAS, created_at: agora },
    );

    const problemas = {};

    const tarefas = await abrir('/organizai', { celular: toque, contexto, dados });
    await tarefas.pagina.locator('.task-item').nth(2).waitFor();
    problemas.tarefas = await conferirTela(tarefas.pagina, toque);
    await tarefas.fechar();

    const conversa = await abrir('/ia/', { celular: toque, contexto, dados });
    await conversa.pagina.locator('.quiz-card').waitFor();
    problemas.conversa = await conferirTela(conversa.pagina, toque);
    await conversa.fechar();

    const vazia = await abrir('/ia/', { celular: toque, contexto });
    await vazia.pagina.locator('#emptyState').waitFor();
    problemas.vazia = await conferirTela(vazia.pagina, toque);
    await vazia.fechar();

    const treino = await abrir('/treinai', {
      celular: toque, contexto, dados: { ...dados, [CHAVES.blocos]: blocosDeTeste() }, respostas: [429],
    });
    const p = treino.pagina;
    await p.locator('.recentes').waitFor();
    problemas.gerar = await conferirTela(p, toque);
    await p.fill('#assunto', 'Guerra Fria');
    await p.click('#gerar');
    await p.locator('.notice.error').waitFor();
    problemas.erro = await conferirTela(p, toque);
    const barraDeBlocos = p.locator('#abrirBlocos');
    for (const [nome, espera] of [['Em andamento', '.alternativa'], ['Terminado', '.correcao[open]']]) {
      if (await barraDeBlocos.isVisible()) {
        await barraDeBlocos.click();
      }
      await p.locator('.conversation-item', { hasText: nome }).click();
      await p.locator(espera).first().waitFor();
      problemas[nome] = await conferirTela(p, toque);
    }
    if (await barraDeBlocos.isVisible()) {
      await barraDeBlocos.click();
      problemas.blocos = await conferirTela(p, toque);
    }
    await treino.fechar();

    for (const [onde, lista] of Object.entries(problemas)) {
      assert.deepEqual(lista, [], onde);
    }
  });
}
