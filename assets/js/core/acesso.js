// Decide, antes de a página montar, se ela abre com conta ou como visitante.
// Com o login ligado, quem não tem sessão e ainda não escolheu "sem conta" vai para login.html.
(function () {
    'use strict';

    // Mantém o prefixo organizaai.* das outras chaves do localStorage.
    var CHAVE_ESCOLHA = 'organizaai.acesso.v1';
    var loginDisponivel = window.ORGANIZAAI_AUTH_ENABLED === true;
    var projeto = (/^https:\/\/([^.]+)\./.exec(window.ORGANIZAAI_SUPABASE_URL || '') || [])[1] || '';
    var base = window.organizaaiBaseUrl || (window.location.origin + '/');

    function ler(chave) {
        try {
            return window.localStorage.getItem(chave);
        } catch (erro) {
            return null;
        }
    }

    function gravar(chave, valor) {
        try {
            if (valor === null) {
                window.localStorage.removeItem(chave);
            } else {
                window.localStorage.setItem(chave, valor);
            }
        } catch (erro) {
            // Sem localStorage a escolha vale só nesta visita.
        }
    }

    function urlLogin(destino) {
        var url = new URL('login.html', base);

        if (destino) {
            url.searchParams.set('next', destino);
        }

        return url.href;
    }

    var temSessao = !!ler('sb-' + projeto + '-auth-token');
    var escolheuVisitante = ler(CHAVE_ESCOLHA) === 'visitante';
    var modoConta = loginDisponivel && temSessao;

    window.ORGANIZAAI_MODO_CONTA = modoConta;
    window.OrganizaAcesso = {
        loginDisponivel: loginDisponivel,
        modoConta: modoConta,
        urlLogin: urlLogin,
        paginaAtual: function () {
            return window.location.pathname + window.location.search + window.location.hash;
        },
        escolherVisitante: function () {
            gravar(CHAVE_ESCOLHA, 'visitante');
        },
        esquecerEscolha: function () {
            gravar(CHAVE_ESCOLHA, null);
        }
    };

    var naTelaDeLogin = /\/login(\.html)?$/i.test(window.location.pathname);

    if (loginDisponivel && !modoConta && !escolheuVisitante && !naTelaDeLogin) {
        // Esconde a página enquanto o navegador troca de endereço, para ela não piscar.
        document.documentElement.style.visibility = 'hidden';
        window.location.replace(urlLogin(window.OrganizaAcesso.paginaAtual()));
    }
})();
