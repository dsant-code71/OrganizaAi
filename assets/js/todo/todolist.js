'use strict';

var PRIORIDADES_VALIDAS = ['nenhuma', 'alta', 'média', 'baixa'];
var PRIORIDADE_PESO = { alta: 0, 'média': 1, baixa: 2, nenhuma: 3 };
var filtroAtual = 'todas';
var animacoesReordenacao = new WeakMap();

var cliente = null;
var usuarioAtual = null;
var tarefas = [];
var statusTimer = null;
var toastAtual = null;
var toastTimer = null;
// Modo conta decidido por assets/js/core/acesso.js (login ligado e sessão salva).
var autenticacaoAtiva = window.ORGANIZAAI_MODO_CONTA === true;
var CHAVE_TAREFAS_VISITANTE = 'organizaai.tarefas.visitante.v1';

function criarIcone(nome) {
    return window.OrganizaIcons ? window.OrganizaIcons.criar(nome) : null;
}

function gerarId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function prioridadeDoBanco(valor) {
    if (valor === 'media') {
        return 'média';
    }

    return PRIORIDADES_VALIDAS.indexOf(valor) !== -1 ? valor : 'nenhuma';
}

function prioridadeParaBanco(valor) {
    return valor === 'média' ? 'media' : valor;
}

function normalizarTarefa(bruto) {
    return {
        id: typeof bruto.id === 'string' && bruto.id !== '' ? bruto.id : gerarId(),
        texto: bruto.texto,
        concluida: bruto.concluida === true,
        prioridade: prioridadeDoBanco(bruto.prioridade),
        ordem: typeof bruto.ordem === 'number' ? bruto.ordem : 0,
        listaId: bruto.listaId || bruto.list_id || undefined,
        criadoEm: bruto.created_at
            ? Date.parse(bruto.created_at)
            : (typeof bruto.criadoEm === 'number' ? bruto.criadoEm : Date.now())
    };
}

function mostrarStatus(texto, tipo) {
    var elemento = document.getElementById('statusTarefas');

    if (!elemento) {
        return;
    }

    elemento.textContent = texto || '';
    elemento.className = 'form-message' + (tipo ? ' ' + tipo : '');

    if (statusTimer) {
        window.clearTimeout(statusTimer);
        statusTimer = null;
    }

    if (texto && tipo !== 'error') {
        statusTimer = window.setTimeout(function () {
            elemento.textContent = '';
            elemento.className = 'form-message';
        }, 4000);
    }
}

function fecharToast() {
    if (toastTimer) {
        window.clearTimeout(toastTimer);
        toastTimer = null;
    }

    if (toastAtual) {
        toastAtual.remove();
        toastAtual = null;
    }
}

function mostrarToast(texto, acao) {
    fecharToast();

    var toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');

    var mensagem = document.createElement('span');
    mensagem.className = 'toast-mensagem';
    mensagem.textContent = texto;
    toast.appendChild(mensagem);

    if (acao && typeof acao.executar === 'function') {
        var botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'toast-acao';
        botao.textContent = acao.rotulo || 'Desfazer';
        botao.addEventListener('click', function () {
            var executar = acao.executar;
            fecharToast();
            executar();
        });
        toast.appendChild(botao);
    }

    document.getElementById('adicionarTarefa').appendChild(toast);
    toastAtual = toast;
    toastTimer = window.setTimeout(fecharToast, 6500);
}

function lerTarefasLocais() {
    try {
        var bruto = window.localStorage.getItem(CHAVE_TAREFAS_VISITANTE);

        if (!bruto) {
            return [];
        }

        var dados = JSON.parse(bruto);

        return Array.isArray(dados) ? dados.map(normalizarTarefa) : [];
    } catch (erro) {
        console.error('Não foi possível ler as tarefas locais.', erro);
        return [];
    }
}

function salvarTarefasLocais() {
    try {
        window.localStorage.setItem(CHAVE_TAREFAS_VISITANTE, JSON.stringify(tarefas));
        return true;
    } catch (erro) {
        console.error('Não foi possível salvar as tarefas locais.', erro);
        mostrarStatus('Não foi possível salvar as tarefas neste navegador.', 'error');
        return false;
    }
}

function tarefasDaLista(id) {
    return tarefas.filter(function (tarefa) {
        return window.OrganizaListas.daTarefa(tarefa) === id;
    });
}

function tarefasAbertas() {
    return tarefasDaLista(window.OrganizaListas.atual());
}

function contarTarefas(id) {
    var daLista = tarefasDaLista(id);

    return {
        total: daLista.length,
        pendentes: daLista.filter(function (tarefa) {
            return !tarefa.concluida;
        }).length
    };
}

function colunasTarefa() {
    return 'id, texto, concluida, prioridade, ordem, created_at' +
        (window.OrganizaListas.disponivel() ? ', list_id' : '');
}

function atualizarContador() {
    var abertas = tarefasAbertas();
    var total = abertas.length;
    var concluidas = abertas.filter(function (tarefa) {
        return tarefa.concluida;
    }).length;
    var pendentes = total - concluidas;
    var titulo = 'Faltam ' + pendentes + ' tarefas';

    if (pendentes === 0) {
        titulo = 'Tudo feito';
    } else if (pendentes === 1) {
        titulo = 'Falta 1 tarefa';
    }

    var cabecalho = document.getElementById('tituloTarefas');

    if (total === 0) {
        var grifo = document.createElement('span');
        grifo.className = 'marca-texto';
        grifo.textContent = 'organizar';
        cabecalho.replaceChildren('Como vamos nos ', grifo, ' hoje?');
    } else {
        cabecalho.textContent = titulo;
    }

    document.getElementById('count').textContent = total === 0
        ? ''
        : concluidas + ' de ' + total + ' concluídas';
    document.getElementById('progressoTarefas').style.setProperty('--feito', total ? concluidas / total : 0);
    document.querySelector('.todo-container').classList.toggle('is-vazia', total === 0);
    window.OrganizaListas.atualizarContagens();

    var aviso = '';

    if (total === 0) {
        aviso = 'Escreva a primeira tarefa no campo "Adicionar tarefa".';
    } else if (filtroAtual === 'concluidas' && concluidas === 0) {
        aviso = 'Nenhuma tarefa concluída por enquanto.';
    } else if (filtroAtual === 'naoConcluidas' && pendentes === 0) {
        aviso = 'Nada a fazer por aqui.';
    }

    var lista = document.getElementById('listaTarefas');

    if (aviso) {
        lista.dataset.vazio = aviso;
    } else {
        delete lista.dataset.vazio;
    }
}

function aplicarEstiloPrioridade(tarefa, prioridade) {
    tarefa.dataset.prioridade = PRIORIDADES_VALIDAS.indexOf(prioridade) !== -1 ? prioridade : 'nenhuma';
}

function obterPesoPrioridade(prioridade) {
    return Object.prototype.hasOwnProperty.call(PRIORIDADE_PESO, prioridade)
        ? PRIORIDADE_PESO[prioridade]
        : PRIORIDADE_PESO.nenhuma;
}

function ordenarPorPrioridade(lista) {
    return lista
        .map(function (tarefa, indice) {
            return { tarefa: tarefa, indice: indice };
        })
        .sort(function (a, b) {
            var diferenca = obterPesoPrioridade(a.tarefa.prioridade) - obterPesoPrioridade(b.tarefa.prioridade);

            if (diferenca !== 0) {
                return diferenca;
            }

            var ordem = (a.tarefa.ordem || 0) - (b.tarefa.ordem || 0);

            if (ordem !== 0) {
                return ordem;
            }

            return (a.tarefa.criadoEm || 0) - (b.tarefa.criadoEm || 0);
        })
        .map(function (item) {
            return item.tarefa;
        });
}

function reordenarTarefas(opcoes) {
    var lista = document.getElementById('listaTarefas');
    var animar = !!(opcoes && opcoes.animar);
    var destaque = (opcoes && opcoes.destaque) || null;
    var prefereMenosMovimento = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    animar = animar && !prefereMenosMovimento;

    Array.prototype.forEach.call(lista.children, function (tarefa) {
        if (animacoesReordenacao.has(tarefa)) {
            animacoesReordenacao.get(tarefa).cancel();
            animacoesReordenacao.delete(tarefa);
        }
        if (tarefa._removerDestaque) {
            window.clearTimeout(tarefa._removerDestaque);
            tarefa._removerDestaque = null;
        }
        tarefa.classList.remove('reordering');
    });

    var itens = Array.prototype.map.call(lista.children, function (tarefa, indice) {
        return {
            elemento: tarefa,
            indice: indice,
            topoAnterior: animar ? tarefa.getBoundingClientRect().top : 0
        };
    });

    // Na tela, as concluídas descem para o fim; a ordem salva não muda.
    itens.sort(function (a, b) {
        var situacao = (a.elemento.dataset.concluida === 'true') - (b.elemento.dataset.concluida === 'true');

        if (situacao !== 0) {
            return situacao;
        }

        var diferenca = obterPesoPrioridade(a.elemento.dataset.prioridade) - obterPesoPrioridade(b.elemento.dataset.prioridade);
        return diferenca !== 0 ? diferenca : a.indice - b.indice;
    });

    itens.forEach(function (item) {
        lista.appendChild(item.elemento);
    });

    if (destaque && destaque.isConnected) {
        destaque.scrollIntoView({
            block: 'nearest',
            behavior: prefereMenosMovimento ? 'auto' : 'smooth'
        });
    }

    if (!animar) {
        return;
    }

    var duracao = 420;
    var movimentos = [];

    itens.forEach(function (item) {
        var topoAtual = item.elemento.getBoundingClientRect().top;
        var deslocamento = item.topoAnterior - topoAtual;

        if (Math.abs(deslocamento) >= 1) {
            movimentos.push({ elemento: item.elemento, deslocamento: deslocamento });
        }
    });

    var destaqueMoveu = movimentos.some(function (movimento) {
        return movimento.elemento === destaque;
    });

    if (destaque && destaqueMoveu) {
        destaque.classList.add('reordering');
        destaque._removerDestaque = window.setTimeout(function () {
            destaque.classList.remove('reordering');
            destaque._removerDestaque = null;
        }, duracao + 60);
    }

    movimentos.forEach(function (movimento) {
        var animacao = movimento.elemento.animate(
            [
                { transform: 'translateY(' + movimento.deslocamento + 'px)' },
                { transform: 'translateY(0)' }
            ],
            {
                duration: duracao,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
            }
        );

        animacoesReordenacao.set(movimento.elemento, animacao);
    });
}

function adicionarTarefaExistente(tarefa) {
    var novaTarefa = document.createElement('li');
    novaTarefa.className = tarefa.concluida ? 'task-item completed' : 'task-item';
    novaTarefa.style.opacity = '0';
    novaTarefa.dataset.id = tarefa.id;
    novaTarefa.dataset.concluida = tarefa.concluida ? 'true' : 'false';

    var textoTarefa = document.createElement('span');
    textoTarefa.className = 'task-text';
    textoTarefa.innerText = tarefa.texto;

    window.setTimeout(function () {
        novaTarefa.style.opacity = '1';
    }, 1);

    var botaoRemover = document.createElement('button');
    botaoRemover.className = 'remove-btn';
    botaoRemover.setAttribute('aria-label', 'Remover tarefa');
    botaoRemover.setAttribute('title', 'Remover tarefa');

    var iconeRemover = criarIcone('trash-2');
    if (iconeRemover) {
        botaoRemover.appendChild(iconeRemover);
    }

    botaoRemover.addEventListener('click', async function () {
        botaoRemover.disabled = true;

        var indice = tarefas.findIndex(function (item) {
            return item.id === tarefa.id;
        });
        var removeu = await removerTarefa(tarefa.id);

        if (!removeu) {
            botaoRemover.disabled = false;
            return;
        }

        novaTarefa.style.opacity = '0';
        window.setTimeout(function () {
            novaTarefa.remove();
            atualizarContador();
        }, 350);

        mostrarToast('Tarefa removida.', {
            executar: async function () {
                await restaurarTarefa(tarefa, indice);
            }
        });
    });

    var botaoConcluir = document.createElement('button');
    botaoConcluir.className = 'complete-btn';
    botaoConcluir.setAttribute('aria-label', tarefa.concluida ? 'Marcar como pendente' : 'Marcar como concluída');
    botaoConcluir.setAttribute('aria-pressed', tarefa.concluida ? 'true' : 'false');
    botaoConcluir.setAttribute('title', tarefa.concluida ? 'Marcar como pendente' : 'Marcar como concluída');

    botaoConcluir.addEventListener('click', async function () {
        var anterior = tarefa.concluida;
        var novo = !anterior;

        tarefa.concluida = novo;
        novaTarefa.classList.toggle('completed', novo);
        novaTarefa.dataset.concluida = novo ? 'true' : 'false';
        botaoConcluir.setAttribute('aria-label', novo ? 'Marcar como pendente' : 'Marcar como concluída');
        botaoConcluir.setAttribute('aria-pressed', novo ? 'true' : 'false');
        botaoConcluir.setAttribute('title', novo ? 'Marcar como pendente' : 'Marcar como concluída');

        var atualizou = await atualizarTarefa(tarefa.id, novo, tarefa.prioridade);

        if (!atualizou) {
            tarefa.concluida = anterior;
            novaTarefa.classList.toggle('completed', anterior);
            novaTarefa.dataset.concluida = anterior ? 'true' : 'false';
            botaoConcluir.setAttribute('aria-label', anterior ? 'Marcar como pendente' : 'Marcar como concluída');
            botaoConcluir.setAttribute('aria-pressed', anterior ? 'true' : 'false');
            botaoConcluir.setAttribute('title', anterior ? 'Marcar como pendente' : 'Marcar como concluída');
        } else {
            mostrarToast(novo ? 'Tarefa concluída.' : 'Tarefa marcada como pendente.', {
                executar: async function () {
                    var voltou = await atualizarTarefa(tarefa.id, anterior, tarefa.prioridade);

                    if (!voltou) {
                        mostrarStatus('Não foi possível desfazer.', 'error');
                        return;
                    }

                    tarefa.concluida = anterior;
                    novaTarefa.classList.toggle('completed', anterior);
                    novaTarefa.dataset.concluida = anterior ? 'true' : 'false';
                    botaoConcluir.setAttribute('aria-label', anterior ? 'Marcar como pendente' : 'Marcar como concluída');
                    botaoConcluir.setAttribute('aria-pressed', anterior ? 'true' : 'false');
                    botaoConcluir.setAttribute('title', anterior ? 'Marcar como pendente' : 'Marcar como concluída');

                    // A lista pode ter sido trocada e redesenhada enquanto o aviso estava aberto.
                    if (!novaTarefa.isConnected) {
                        renderizarTarefas();
                    }

                    filtrarTarefas(filtroAtual);
                    reordenarTarefas({ animar: true });
                    mostrarStatus('Ação desfeita.', 'success');
                }
            });
            reordenarTarefas({ animar: true });
        }

        filtrarTarefas(filtroAtual);
    });

    var dropdownPrioridade = document.createElement('select');
    dropdownPrioridade.className = 'priority-select';
    dropdownPrioridade.setAttribute('aria-label', 'Prioridade da tarefa');
    var opcoes = [
        ['nenhuma', 'Sem prioridade'],
        ['alta', 'Alta'],
        ['média', 'Média'],
        ['baixa', 'Baixa']
    ];

    opcoes.forEach(function (prioridadeOp) {
        var opcao = document.createElement('option');
        opcao.value = prioridadeOp[0];
        opcao.textContent = prioridadeOp[1];
        dropdownPrioridade.appendChild(opcao);
    });

    dropdownPrioridade.value = tarefa.prioridade;
    aplicarEstiloPrioridade(novaTarefa, tarefa.prioridade);

    dropdownPrioridade.addEventListener('change', async function () {
        var anterior = tarefa.prioridade;
        var nova = dropdownPrioridade.value;

        tarefa.prioridade = nova;
        aplicarEstiloPrioridade(novaTarefa, nova);

        var subiuPrioridade = obterPesoPrioridade(nova) < obterPesoPrioridade(anterior);

        reordenarTarefas({
            animar: true,
            destaque: subiuPrioridade ? novaTarefa : null
        });

        var atualizou = await atualizarTarefa(tarefa.id, tarefa.concluida, nova);

        if (!atualizou) {
            tarefa.prioridade = anterior;
            dropdownPrioridade.value = anterior;
            aplicarEstiloPrioridade(novaTarefa, anterior);
            reordenarTarefas({ animar: true });
            return;
        }

        filtrarTarefas(filtroAtual);
    });

    novaTarefa.appendChild(botaoConcluir);
    novaTarefa.appendChild(textoTarefa);
    novaTarefa.appendChild(dropdownPrioridade);
    novaTarefa.appendChild(botaoRemover);
    document.getElementById('listaTarefas').appendChild(novaTarefa);
}

function renderizarTarefas() {
    document.getElementById('listaTarefas').innerHTML = '';

    ordenarPorPrioridade(tarefasAbertas()).forEach(function (tarefa) {
        adicionarTarefaExistente(tarefa);
    });

    reordenarTarefas();
    atualizarContador();
    filtrarTarefas(filtroAtual);
}

async function obterProximaOrdem() {
    if (!autenticacaoAtiva) {
        return tarefas.reduce(function (maior, tarefa) {
            return Math.max(maior, Number(tarefa.ordem) || 0);
        }, 0) + 1;
    }

    var resposta = await cliente
        .from('tasks')
        .select('ordem')
        .order('ordem', { ascending: false })
        .limit(1);

    if (resposta.error) {
        throw resposta.error;
    }

    var maior = resposta.data && resposta.data[0] ? Number(resposta.data[0].ordem) : 0;

    return (isFinite(maior) ? maior : 0) + 1;
}

async function carregarTarefas() {
    mostrarStatus('Carregando tarefas...', 'info');

    if (!autenticacaoAtiva) {
        tarefas = lerTarefasLocais();
        await window.OrganizaListas.carregar();
        renderizarTarefas();
        mostrarStatus('', '');
        return;
    }

    try {
        await window.OrganizaListas.carregar();

        var resposta = await cliente
            .from('tasks')
            .select(colunasTarefa())
            .order('ordem', { ascending: true })
            .order('created_at', { ascending: true });

        if (resposta.error) {
            throw resposta.error;
        }

        tarefas = (resposta.data || []).map(normalizarTarefa);
        renderizarTarefas();
        mostrarStatus('', '');
    } catch (erro) {
        console.error('Não foi possível carregar as tarefas.', erro);
        mostrarStatus('Não foi possível carregar as tarefas. Recarregue a página.', 'error');
    }
}

async function adicionarTarefa() {
    var tarefaInput = document.getElementById('tarefaInput');
    var botaoAdicionar = document.getElementById('addBtn');
    var tarefaTexto = tarefaInput.value.trim();
    var listaId = window.OrganizaListas.paraGravar();

    if (tarefaTexto === '') {
        mostrarStatus('Por favor, insira uma tarefa.', 'error');
        return;
    }

    botaoAdicionar.disabled = true;
    mostrarStatus('Salvando tarefa...', 'info');

    try {
        var ordem = await obterProximaOrdem();

        if (!autenticacaoAtiva) {
            var novaTarefa = normalizarTarefa({
                id: gerarId(),
                texto: tarefaTexto,
                concluida: false,
                prioridade: 'nenhuma',
                ordem: ordem,
                listaId: listaId,
                criadoEm: Date.now()
            });

            tarefas.push(novaTarefa);

            if (!salvarTarefasLocais()) {
                tarefas.pop();
                return;
            }

            tarefaInput.value = '';
            tarefaInput.focus();
            renderizarTarefas();
            rolarAteTarefa(novaTarefa.id);
            mostrarStatus('Tarefa adicionada.', 'success');
            return;
        }

        var resposta = await cliente
            .from('tasks')
            .insert({
                user_id: usuarioAtual.id,
                texto: tarefaTexto,
                concluida: false,
                prioridade: 'nenhuma',
                ordem: ordem,
                // undefined fica fora do envio
                list_id: listaId
            })
            .select(colunasTarefa())
            .single();

        if (resposta.error) {
            throw resposta.error;
        }

        tarefas.push(normalizarTarefa(resposta.data));
        tarefaInput.value = '';
        tarefaInput.focus();
        renderizarTarefas();
        rolarAteTarefa(resposta.data.id);
        mostrarStatus('Tarefa adicionada.', 'success');
    } catch (erro) {
        console.error('Não foi possível adicionar a tarefa.', erro);
        mostrarStatus('Não foi possível adicionar a tarefa. Tente novamente.', 'error');
    } finally {
        botaoAdicionar.disabled = tarefaInput.value.trim() === '';
    }
}

function rolarAteTarefa(id) {
    if (!id) {
        return;
    }

    var elemento = document.querySelector('#listaTarefas li[data-id="' + id + '"]');

    if (elemento) {
        elemento.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
}

async function atualizarTarefa(id, concluida, prioridade) {
    try {
        if (!autenticacaoAtiva) {
            var tarefa = tarefas.find(function (item) {
                return item.id === id;
            });

            if (!tarefa) {
                return false;
            }

            tarefa.concluida = concluida === true;
            tarefa.prioridade = prioridade;

            return salvarTarefasLocais();
        }

        var resposta = await cliente
            .from('tasks')
            .update({
                concluida: concluida === true,
                prioridade: prioridadeParaBanco(prioridade)
            })
            .eq('id', id);

        if (resposta.error) {
            throw resposta.error;
        }

        return true;
    } catch (erro) {
        console.error('Não foi possível atualizar a tarefa.', erro);
        mostrarStatus('Não foi possível atualizar a tarefa.', 'error');
        return false;
    }
}

async function removerTarefa(id) {
    try {
        if (!autenticacaoAtiva) {
            var indice = tarefas.findIndex(function (tarefa) {
                return tarefa.id === id;
            });

            if (indice === -1) {
                return false;
            }

            var removida = tarefas.splice(indice, 1)[0];

            if (!salvarTarefasLocais()) {
                tarefas.splice(indice, 0, removida);
                return false;
            }

            return true;
        }

        var resposta = await cliente.from('tasks').delete().eq('id', id);

        if (resposta.error) {
            throw resposta.error;
        }

        tarefas = tarefas.filter(function (tarefa) {
            return tarefa.id !== id;
        });

        return true;
    } catch (erro) {
        console.error('Não foi possível remover a tarefa.', erro);
        mostrarStatus('Não foi possível remover a tarefa.', 'error');
        return false;
    }
}

function linhaParaBanco(tarefa) {
    return {
        id: tarefa.id,
        user_id: usuarioAtual.id,
        texto: tarefa.texto,
        concluida: tarefa.concluida === true,
        prioridade: prioridadeParaBanco(tarefa.prioridade),
        ordem: tarefa.ordem,
        list_id: tarefa.listaId
    };
}

async function restaurarTarefa(tarefa, indice) {
    if (!autenticacaoAtiva) {
        var copia = normalizarTarefa(tarefa);
        tarefas.splice(Math.min(Math.max(indice, 0), tarefas.length), 0, copia);

        if (!salvarTarefasLocais()) {
            var restaurada = tarefas.indexOf(copia);
            if (restaurada !== -1) {
                tarefas.splice(restaurada, 1);
            }
            mostrarStatus('Não foi possível desfazer.', 'error');
            return;
        }
    } else {
        var resposta = await cliente.from('tasks').insert(linhaParaBanco(tarefa));

        if (resposta.error) {
            console.error('Não foi possível restaurar a tarefa.', resposta.error);
            mostrarStatus('Não foi possível desfazer.', 'error');
            return;
        }

        tarefas.push(normalizarTarefa(tarefa));
    }

    renderizarTarefas();
    mostrarStatus('Tarefa restaurada.', 'success');
}

async function restaurarLista(anteriores) {
    if (!autenticacaoAtiva) {
        var restantes = tarefas;
        tarefas = restantes.concat(anteriores.map(normalizarTarefa));

        if (!salvarTarefasLocais()) {
            tarefas = restantes;
            mostrarStatus('Não foi possível desfazer.', 'error');
            return;
        }
    } else {
        var resposta = await cliente.from('tasks').insert(anteriores.map(linhaParaBanco));

        if (resposta.error) {
            console.error('Não foi possível restaurar a lista.', resposta.error);
            mostrarStatus('Não foi possível desfazer.', 'error');
            return;
        }

        tarefas = tarefas.concat(anteriores.map(normalizarTarefa));
    }

    renderizarTarefas();
    mostrarStatus('Lista restaurada.', 'success');
}

async function limparTarefas() {
    var todas = tarefas;
    var anteriores = tarefasAbertas();
    var restantes = todas.filter(function (tarefa) {
        return anteriores.indexOf(tarefa) === -1;
    });

    if (!autenticacaoAtiva) {
        tarefas = restantes;

        if (!salvarTarefasLocais()) {
            tarefas = todas;
            return;
        }

        renderizarTarefas();
        mostrarStatus('');
        mostrarToast('Lista limpa.', {
            executar: function () {
                void restaurarLista(anteriores);
            }
        });
        return;
    }

    if (!usuarioAtual) {
        return;
    }

    mostrarStatus('Limpando lista...', 'info');

    try {
        var listaId = window.OrganizaListas.paraGravar();
        var pedido = cliente.from('tasks').delete().eq('user_id', usuarioAtual.id);

        if (window.OrganizaListas.disponivel()) {
            pedido = listaId ? pedido.eq('list_id', listaId) : pedido.is('list_id', null);
        }

        var resposta = await pedido;

        if (resposta.error) {
            throw resposta.error;
        }

        tarefas = restantes;
        renderizarTarefas();
        mostrarStatus('');
        mostrarToast('Lista limpa.', {
            executar: function () {
                void restaurarLista(anteriores);
            }
        });
    } catch (erro) {
        console.error('Não foi possível limpar as tarefas.', erro);
        mostrarStatus('Não foi possível limpar a lista.', 'error');
    }
}

function filtrarTarefas(filtro) {
    filtroAtual = filtro;

    document.querySelectorAll('#divFiltros button').forEach(function (botao) {
        botao.classList.toggle('active', botao.dataset.filtro === filtro);
        botao.setAttribute('aria-pressed', botao.dataset.filtro === filtro ? 'true' : 'false');
    });

    var itens = document.querySelectorAll('#listaTarefas li');

    itens.forEach(function (tarefa) {
        switch (filtro) {
            case 'todas':
                tarefa.style.display = '';
                break;
            case 'concluidas':
                tarefa.style.display = tarefa.dataset.concluida === 'true' ? '' : 'none';
                break;
            case 'naoConcluidas':
                tarefa.style.display = tarefa.dataset.concluida !== 'true' ? '' : 'none';
                break;
        }
    });

    atualizarContador();
}

function montarControles() {
    var divLimpar = document.getElementById('divLimpar');
    var btnLimpar = document.createElement('button');
    btnLimpar.id = 'btnLimpar';
    btnLimpar.type = 'button';

    var iconeLimpar = criarIcone('trash-2');
    if (iconeLimpar) {
        btnLimpar.appendChild(iconeLimpar);
    }

    var rotuloLimpar = document.createElement('span');
    rotuloLimpar.textContent = 'Limpar lista';
    btnLimpar.appendChild(rotuloLimpar);
    btnLimpar.addEventListener('click', limparTarefas);
    divLimpar.replaceChildren(btnLimpar);

    var divFiltros = document.getElementById('divFiltros');
    var filtros = [
        { id: 'btnTodas', filtro: 'todas', texto: 'Todas' },
        { id: 'btnNaoConcluidas', filtro: 'naoConcluidas', texto: 'A fazer' },
        { id: 'btnConcluidas', filtro: 'concluidas', texto: 'Concluídas' }
    ];

    divFiltros.replaceChildren();

    filtros.forEach(function (item) {
        var botao = document.createElement('button');
        botao.id = item.id;
        botao.type = 'button';
        botao.className = 'filter-chip' + (item.filtro === filtroAtual ? ' active' : '');
        botao.dataset.filtro = item.filtro;
        botao.textContent = item.texto;
        botao.addEventListener('click', function () {
            filtrarTarefas(item.filtro);
        });
        divFiltros.appendChild(botao);
    });
}

function ligarEventos() {
    var botaoAdicionar = document.getElementById('addBtn');
    var tarefaInput = document.getElementById('tarefaInput');

    botaoAdicionar.disabled = true;

    botaoAdicionar.addEventListener('click', function () {
        void adicionarTarefa();
    });

    tarefaInput.addEventListener('input', function () {
        botaoAdicionar.disabled = tarefaInput.value.trim() === '';
    });

    tarefaInput.addEventListener('keydown', function (evento) {
        if (evento.key === 'Enter' && !evento.ctrlKey && !evento.metaKey) {
            evento.preventDefault();
            void adicionarTarefa();
        }
    });

    document.addEventListener('keydown', function (evento) {
        if (evento.key !== 'Enter' || !(evento.ctrlKey || evento.metaKey)) {
            return;
        }

        evento.preventDefault();
        void adicionarTarefa();
    });
}

async function iniciarTarefas() {
    var loading = document.getElementById('authLoading');

    cliente = window.organizaaiClient;

    if (!window.OrganizaAuth || (autenticacaoAtiva && !cliente)) {
        loading.textContent = 'Não foi possível conectar ao serviço. Recarregue a página.';
        return;
    }

    var contexto = null;

    if (autenticacaoAtiva) {
        try {
            contexto = await window.OrganizaAuth.requireAuth();
        } catch (erro) {
            console.error('Falha ao validar a sessão.', erro);
            loading.textContent = 'Não foi possível validar sua sessão. Recarregue a página.';
            return;
        }

        if (!contexto) {
            return;
        }

        usuarioAtual = contexto.user;
        window.OrganizaAuth.renderUserMenu(contexto.profile);
    } else {
        usuarioAtual = null;
        window.OrganizaAuth.renderUserMenu(
            { nome_completo: 'Visitante', email: 'Salvo neste navegador' },
            { visitante: true }
        );
    }

    document.querySelector('main.todo-container').hidden = false;
    document.getElementById('userMenu').hidden = false;
    loading.hidden = true;

    montarControles();
    ligarEventos();
    window.OrganizaListas.iniciar({
        cliente: autenticacaoAtiva ? cliente : null,
        usuario: usuarioAtual,
        gerarId: gerarId,
        contar: contarTarefas,
        aoTrocar: function () {
            filtroAtual = 'todas';
            mostrarStatus('');
            renderizarTarefas();
        },
        aoExcluir: function (id) {
            fecharToast();
            tarefas = tarefas.filter(function (tarefa) {
                return window.OrganizaListas.daTarefa(tarefa) !== id;
            });

            // Em modo autenticado, o banco já apagou as tarefas junto com a lista.
            if (!autenticacaoAtiva) {
                salvarTarefasLocais();
            }
        }
    });

    await carregarTarefas();
}

document.addEventListener('DOMContentLoaded', function () {
    void iniciarTarefas();
});
