// Conversas do EstudAI na barra lateral do OrganizAI (somente leitura).
// Cada item abre /ia/#conversa=<id>; criar, editar e excluir continuam no EstudAI.
(function () {
    'use strict';

    var LIMITE = 30;

    function lerLista(chave) {
        try {
            var dados = JSON.parse(window.localStorage.getItem(chave) || '[]');
            return Array.isArray(dados) ? dados : [];
        } catch (erro) {
            return [];
        }
    }

    async function buscar() {
        if (window.ORGANIZAAI_AUTH_ENABLED !== true) {
            return lerLista('organizaai.estudai.visitante.v1');
        }

        var resposta = await window.organizaaiClient
            .from('conversations')
            .select('id, title, updated_at')
            .order('updated_at', { ascending: false })
            .limit(LIMITE);

        if (resposta.error) {
            throw resposta.error;
        }

        return resposta.data || [];
    }

    function criarGrupo(lista, titulo, conversas, icone) {
        if (!conversas.length) {
            return;
        }

        var rotulo = document.createElement('div');
        rotulo.className = 'conversation-group-label';
        rotulo.textContent = titulo;
        lista.appendChild(rotulo);

        conversas.forEach(function (conversa) {
            var linha = document.createElement('div');
            linha.className = 'conversation-row';

            var item = document.createElement('a');
            item.className = 'conversation-item';
            item.href = '/ia/#conversa=' + encodeURIComponent(conversa.id);
            item.title = conversa.title || 'Conversa';

            if (icone && window.OrganizaIcons) {
                item.appendChild(window.OrganizaIcons.criar(icone));
            }

            var texto = document.createElement('span');
            texto.className = 'conversation-title';
            texto.textContent = conversa.title || 'Conversa';
            item.appendChild(texto);

            linha.appendChild(item);
            lista.appendChild(linha);
        });
    }

    async function montar() {
        var lista = document.getElementById('conversationsList');

        if (!lista) {
            return;
        }

        var conversas;

        try {
            conversas = await buscar();
        } catch (erro) {
            console.warn('Não foi possível carregar as conversas.', erro);
            return;
        }

        var fixadas = lerLista('organizaai.estudai.fixadas.v1');

        conversas = conversas
            .filter(function (conversa) {
                return conversa && typeof conversa.id === 'string';
            })
            .sort(function (a, b) {
                return (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0);
            });

        var estaFixada = function (conversa) {
            return fixadas.indexOf(conversa.id) !== -1;
        };

        lista.replaceChildren();
        criarGrupo(lista, 'Fixadas', conversas.filter(estaFixada), 'pin');
        criarGrupo(lista, 'Recentes', conversas.filter(function (conversa) {
            return !estaFixada(conversa);
        }).slice(0, LIMITE));
    }

    window.OrganizaConversas = { montar: montar };
})();
