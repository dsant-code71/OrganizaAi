// Listas de tarefas do OrganizAI: criar, abrir, renomear e excluir.
// A lista padrão ("Minhas tarefas") reúne as tarefas sem lista, inclusive as criadas antes das listas.
// Ela não existe no banco: o nome e a exclusão ficam neste navegador.
(function () {
    'use strict';

    var CHAVE_LISTAS = 'organizaai.listas.visitante.v1';
    var CHAVE_PADRAO = 'organizaai.lista-padrao.v1';
    var CHAVE_ATUAL = 'organizaai.lista-atual.v1';
    var TELA_COMPACTA = '(max-width: 820px), (max-height: 520px) and (orientation: landscape)';
    var PADRAO = { id: 'padrao', nome: 'Minhas tarefas' };
    var TAMANHO_NOME = 60;

    var cfg = null;
    var el = {};
    var listas = [PADRAO];
    var idAtual = PADRAO.id;
    var temListas = true;
    var padraoExcluida = false;
    var menuAberto = null;

    function ler(chave) {
        try {
            return window.localStorage.getItem(chave);
        } catch (erro) {
            return null;
        }
    }

    function guardarAtual() {
        try {
            window.localStorage.setItem(CHAVE_ATUAL, idAtual);
        } catch (erro) {
            console.warn('Não foi possível lembrar a lista aberta.', erro);
        }
    }

    function conhecida(id) {
        return listas.some(function (lista) {
            return lista.id === id;
        });
    }

    // Tarefa sem lista, ou de uma lista que não existe mais, aparece em "Minhas tarefas".
    function daTarefa(tarefa) {
        return tarefa.listaId && conhecida(tarefa.listaId) ? tarefa.listaId : PADRAO.id;
    }

    function lerPadrao() {
        try {
            var dados = JSON.parse(ler(CHAVE_PADRAO) || '{}') || {};
            var nome = typeof dados.nome === 'string' ? dados.nome.trim() : '';

            padraoExcluida = dados.excluida === true;
            return { id: PADRAO.id, nome: nome || PADRAO.nome };
        } catch (erro) {
            console.error('Não foi possível ler a lista padrão.', erro);
            return PADRAO;
        }
    }

    function salvarPadrao(nome, excluida) {
        window.localStorage.setItem(CHAVE_PADRAO, JSON.stringify({ nome: nome, excluida: excluida }));
        padraoExcluida = excluida;
    }

    // A lista padrão excluída volta se for a única ou se sobrar tarefa sem lista.
    function visiveis() {
        var mostrarPadrao = !padraoExcluida || listas.length === 1 || cfg.contar(PADRAO.id).total > 0;

        return mostrarPadrao ? listas : listas.slice(1);
    }

    function aberta() {
        return listas.find(function (lista) {
            return lista.id === idAtual;
        });
    }

    function garantirAberta() {
        var opcoes = visiveis();

        if (opcoes.indexOf(aberta()) === -1) {
            idAtual = opcoes[0].id;
            guardarAtual();
        }
    }

    function salvarLocais(novas) {
        try {
            window.localStorage.setItem(CHAVE_LISTAS, JSON.stringify(novas.slice(1)));
            return true;
        } catch (erro) {
            console.error('Não foi possível salvar as listas.', erro);
            return false;
        }
    }

    function lerLocais() {
        try {
            var dados = JSON.parse(ler(CHAVE_LISTAS) || '[]');

            return Array.isArray(dados) ? dados.filter(function (lista) {
                return lista && typeof lista.id === 'string' && lista.id !== PADRAO.id &&
                    typeof lista.nome === 'string';
            }) : [];
        } catch (erro) {
            console.error('Não foi possível ler as listas.', erro);
            return [];
        }
    }

    async function carregar() {
        if (!cfg.cliente) {
            listas = [lerPadrao()].concat(lerLocais());
        } else {
            var resposta = await cfg.cliente
                .from('task_lists')
                .select('id, nome')
                .order('created_at', { ascending: true });

            // Banco sem a migration 0005: segue só com a lista padrão.
            if (resposta.error && ['42P01', 'PGRST205'].indexOf(resposta.error.code) !== -1) {
                temListas = false;
            } else if (resposta.error) {
                throw resposta.error;
            }

            listas = [temListas ? lerPadrao() : PADRAO].concat(resposta.data || []);
        }

        var pedida = /^#lista=(.+)$/.exec(window.location.hash);
        var salva = pedida ? decodeURIComponent(pedida[1]) : ler(CHAVE_ATUAL);

        idAtual = conhecida(salva) ? salva : PADRAO.id;

        if (pedida) {
            window.history.replaceState(null, '', window.location.pathname);
            guardarAtual();
        }

        el.nova.hidden = !temListas;
        el.editar.hidden = !temListas;
        garantirAberta();
        desenhar();
    }

    /* Gravação */

    async function criar(nome) {
        var nova = { id: cfg.gerarId(), nome: nome };

        if (cfg.cliente) {
            var resposta = await cfg.cliente
                .from('task_lists')
                .insert({ id: nova.id, user_id: cfg.usuario.id, nome: nome });

            if (resposta.error) {
                throw resposta.error;
            }
        } else if (!salvarLocais(listas.concat(nova))) {
            throw new Error('Armazenamento indisponível.');
        }

        listas = listas.concat(nova);
        abrir(nova.id);
        document.getElementById('tarefaInput').focus();
    }

    async function renomear(id, nome) {
        var novas = listas.map(function (lista) {
            return lista.id === id ? Object.assign({}, lista, { nome: nome }) : lista;
        });

        if (id === PADRAO.id) {
            salvarPadrao(nome, padraoExcluida);
        } else if (cfg.cliente) {
            var resposta = await cfg.cliente.from('task_lists').update({ nome: nome }).eq('id', id);

            if (resposta.error) {
                throw resposta.error;
            }
        } else if (!salvarLocais(novas)) {
            throw new Error('Armazenamento indisponível.');
        }

        listas = novas;
        desenhar();
    }

    async function excluir(id) {
        var novas = listas.filter(function (lista) {
            return lista.id !== id;
        });

        if (id === PADRAO.id) {
            if (cfg.cliente) {
                var limpeza = await cfg.cliente
                    .from('tasks')
                    .delete()
                    .eq('user_id', cfg.usuario.id)
                    .is('list_id', null);

                if (limpeza.error) {
                    throw limpeza.error;
                }
            }

            // Sem outra lista, fica uma padrão vazia, como nos chats.
            salvarPadrao('', listas.length > 1);
            novas = [PADRAO].concat(listas.slice(1));
        // No banco, as tarefas da lista saem junto (on delete cascade).
        } else if (cfg.cliente) {
            var resposta = await cfg.cliente.from('task_lists').delete().eq('id', id);

            if (resposta.error) {
                throw resposta.error;
            }
        } else if (!salvarLocais(novas)) {
            throw new Error('Armazenamento indisponível.');
        }

        cfg.aoExcluir(id);
        listas = novas;
        garantirAberta();
        cfg.aoTrocar();
        desenhar();
        el.lista.querySelector('.is-active').focus();
    }

    function avisarErro(texto, erro) {
        console.error(texto, erro);
        desenhar();

        var aviso = document.createElement('p');
        aviso.className = 'form-message error conversation-aviso';
        aviso.setAttribute('role', 'alert');
        aviso.textContent = texto;
        el.lista.prepend(aviso);
    }

    /* Tela */

    function abrir(id) {
        idAtual = id;
        guardarAtual();
        desenhar();
        fecharTela();
        cfg.aoTrocar();
    }

    function botaoDeMenu(texto, icone, classe) {
        var botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'conversation-menu-item' + (classe ? ' ' + classe : '');
        botao.appendChild(window.OrganizaIcons.criar(icone));
        botao.appendChild(document.createTextNode(texto));
        return botao;
    }

    function fecharMenu(devolverFoco) {
        if (!menuAberto) {
            return false;
        }

        menuAberto.menu.remove();
        menuAberto.botao.setAttribute('aria-expanded', 'false');

        if (devolverFoco) {
            menuAberto.botao.focus();
        }

        menuAberto = null;
        return true;
    }

    function posicionarMenu(linha, menu) {
        var area = el.lista.getBoundingClientRect();
        var posicao = linha.getBoundingClientRect();

        menu.classList.toggle('is-upward',
            posicao.bottom + menu.offsetHeight + 8 > area.bottom &&
            posicao.top - menu.offsetHeight >= area.top);
        menu.scrollIntoView({ block: 'nearest' });
        menu.querySelector('button').focus();
    }

    function confirmarExclusao(lista, linha, menu) {
        var quantidade = cfg.contar(lista.id).total;
        var pergunta = document.createElement('p');
        pergunta.className = 'conversation-menu-confirm';
        pergunta.textContent = quantidade === 0
            ? 'Excluir esta lista?'
            : 'Excluir a lista e ' + (quantidade === 1 ? '1 tarefa?' : quantidade + ' tarefas?');

        var acoes = document.createElement('div');
        acoes.className = 'conversation-menu-actions';

        var cancelar = document.createElement('button');
        cancelar.type = 'button';
        cancelar.className = 'conversation-menu-btn';
        cancelar.textContent = 'Cancelar';
        cancelar.addEventListener('click', function () {
            fecharMenu(true);
        });

        var confirmar = document.createElement('button');
        confirmar.type = 'button';
        confirmar.className = 'conversation-menu-btn is-danger';
        confirmar.textContent = 'Excluir';
        confirmar.addEventListener('click', function () {
            confirmar.disabled = true;
            excluir(lista.id).catch(function (erro) {
                avisarErro('Não foi possível excluir a lista.', erro);
            });
        });

        acoes.append(cancelar, confirmar);
        menu.replaceChildren(pergunta, acoes);
        posicionarMenu(linha, menu);
    }

    function abrirMenu(lista, linha, botao) {
        fecharMenu();

        var menu = document.createElement('div');
        menu.className = 'conversation-menu';

        var editar = botaoDeMenu('Renomear', 'pencil');
        editar.addEventListener('click', function () {
            fecharMenu();
            pedirNome(linha, lista.nome, function (nome) {
                return renomear(lista.id, nome);
            }, 'Não foi possível renomear a lista.');
        });

        var apagar = botaoDeMenu('Excluir', 'trash-2', 'is-danger');
        apagar.addEventListener('click', function () {
            confirmarExclusao(lista, linha, menu);
        });

        menu.append(editar, apagar);
        linha.appendChild(menu);
        botao.setAttribute('aria-expanded', 'true');
        menuAberto = { menu: menu, botao: botao };
        posicionarMenu(linha, menu);
    }

    // Troca o conteúdo da linha por um campo. Enter ou sair do campo salva; Esc cancela.
    function pedirNome(linha, valor, salvar, textoErro) {
        var campo = document.createElement('input');
        var encerrado = false;

        campo.type = 'text';
        campo.className = 'conversation-edit-input';
        campo.value = valor;
        campo.maxLength = TAMANHO_NOME;
        campo.placeholder = 'Nome da lista';
        campo.setAttribute('aria-label', 'Nome da lista');
        campo.setAttribute('enterkeyhint', 'done');
        campo.autocomplete = 'off';

        function encerrar(confirmar) {
            if (encerrado) {
                return;
            }

            encerrado = true;
            var nome = campo.value.trim();

            if (!confirmar || !nome || nome === valor) {
                desenhar();
                return;
            }

            salvar(nome).catch(function (erro) {
                avisarErro(textoErro, erro);
            });
        }

        campo.addEventListener('keydown', function (evento) {
            if (evento.key === 'Enter') {
                evento.preventDefault();
                evento.stopPropagation();
                encerrar(true);
            } else if (evento.key === 'Escape') {
                evento.stopPropagation();
                encerrar(false);
                (linha === el.titulo ? el.editar : el.nova).focus();
            }
        });
        campo.addEventListener('blur', function () {
            encerrar(true);
        });

        linha.replaceChildren(campo);
        campo.focus();
        campo.select();
    }

    function criarLinha(lista) {
        var linha = document.createElement('div');
        linha.className = 'conversation-row';

        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'conversation-item';
        item.title = lista.nome;
        item.dataset.listaId = lista.id;

        if (lista.id === idAtual) {
            item.classList.add('is-active');
            item.setAttribute('aria-current', 'true');
        }

        var nome = document.createElement('span');
        nome.className = 'conversation-title';
        nome.textContent = lista.nome;

        var quantidade = document.createElement('span');
        quantidade.className = 'lista-quantidade';

        item.append(nome, quantidade);
        item.addEventListener('click', function () {
            abrir(lista.id);
        });
        linha.appendChild(item);

        if (temListas) {
            var opcoes = document.createElement('button');
            opcoes.type = 'button';
            opcoes.className = 'conversation-options';
            opcoes.setAttribute('aria-label', 'Opções da lista ' + lista.nome);
            opcoes.setAttribute('aria-expanded', 'false');
            opcoes.appendChild(window.OrganizaIcons.criar('ellipsis'));
            opcoes.addEventListener('click', function () {
                if (menuAberto && menuAberto.botao === opcoes) {
                    fecharMenu();
                } else {
                    abrirMenu(lista, linha, opcoes);
                }
            });
            linha.appendChild(opcoes);
        }

        return linha;
    }

    function desenhar() {
        menuAberto = null;
        el.lista.replaceChildren.apply(el.lista, visiveis().map(criarLinha));
        el.nome.textContent = aberta().nome;
        el.titulo.replaceChildren(el.nome, el.editar);
        atualizarContagens();
    }

    function atualizarContagens() {
        // As tarefas podem chegar depois das listas e trazer a lista padrão de volta.
        if (visiveis().length > el.lista.querySelectorAll('.conversation-item').length) {
            desenhar();
            return;
        }

        el.lista.querySelectorAll('.conversation-item').forEach(function (item) {
            var pendentes = cfg.contar(item.dataset.listaId).pendentes;

            item.querySelector('.lista-quantidade').textContent = pendentes || '';
            item.setAttribute('aria-label', item.title + (pendentes ? ', ' + pendentes + ' a fazer' : ''));
        });
    }

    /* No celular, as listas ocupam a tela acima da barra inferior */

    function telaAberta() {
        return el.sidebar.classList.contains('is-open');
    }

    function abrirTela() {
        el.sidebar.classList.add('is-open');
        el.principal.inert = true;
        el.alternar.setAttribute('aria-expanded', 'true');
        el.lista.querySelector('.is-active').focus();
    }

    function fecharTela(devolverFoco) {
        fecharMenu();
        el.sidebar.classList.remove('is-open');
        el.principal.inert = false;
        el.alternar.setAttribute('aria-expanded', 'false');

        if (devolverFoco) {
            el.alternar.focus();
        }
    }

    function iniciar(opcoes) {
        cfg = opcoes;
        el = {
            sidebar: document.getElementById('sidebar'),
            principal: document.querySelector('.todo-main'),
            lista: document.getElementById('listasTarefas'),
            titulo: document.getElementById('tituloLista'),
            nome: document.getElementById('nomeLista'),
            editar: document.getElementById('editarListaBtn'),
            nova: document.getElementById('novaListaBtn'),
            alternar: document.getElementById('listasToggle')
        };

        el.nova.addEventListener('click', function () {
            desenhar();

            var linha = document.createElement('div');
            linha.className = 'conversation-row';
            el.lista.prepend(linha);
            el.lista.scrollTop = 0;
            pedirNome(linha, '', criar, 'Não foi possível criar a lista.');
        });

        el.editar.addEventListener('click', function () {
            var lista = aberta();

            pedirNome(el.titulo, lista.nome, function (nome) {
                return renomear(lista.id, nome);
            }, 'Não foi possível renomear a lista.');
        });

        el.alternar.addEventListener('click', function () {
            if (telaAberta()) {
                fecharTela();
            } else {
                abrirTela();
            }
        });

        document.getElementById('navTarefas').addEventListener('click', function (evento) {
            evento.preventDefault();
            fecharTela();
        });

        window.matchMedia(TELA_COMPACTA).addEventListener('change', function (evento) {
            if (!evento.matches && telaAberta()) {
                fecharTela();
            }
        });

        document.addEventListener('click', function (evento) {
            var caminho = evento.composedPath();

            if (menuAberto && caminho.indexOf(menuAberto.menu) === -1 && caminho.indexOf(menuAberto.botao) === -1) {
                fecharMenu();
            }
        });

        el.lista.addEventListener('keydown', function (evento) {
            var passo = { ArrowDown: 1, ArrowUp: -1 }[evento.key];

            if (!passo || !menuAberto || !menuAberto.menu.contains(evento.target)) {
                return;
            }

            evento.preventDefault();
            var botoes = Array.from(menuAberto.menu.querySelectorAll('button'));
            var proximo = botoes.indexOf(evento.target) + passo;
            botoes[(proximo + botoes.length) % botoes.length].focus();
        });

        document.addEventListener('keydown', function (evento) {
            if (evento.key === 'Escape' && !fecharMenu(true) && telaAberta()) {
                fecharTela(true);
            }
        });
    }

    window.OrganizaListas = {
        iniciar: iniciar,
        carregar: carregar,
        daTarefa: daTarefa,
        atualizarContagens: atualizarContagens,
        atual: function () {
            return idAtual;
        },
        // Valor gravado na tarefa: a lista padrão fica sem marcação.
        paraGravar: function () {
            return idAtual === PADRAO.id ? undefined : idAtual;
        },
        disponivel: function () {
            return temListas;
        }
    };
})();
