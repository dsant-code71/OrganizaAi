(function () {
    'use strict';

    var baseUrl = window.organizaaiBaseUrl || (window.location.origin + '/');
    var loginUrl = new URL('login.html', baseUrl).href;
    var indexUrl = new URL('index.html', baseUrl).href;
    var iaUrl = new URL('ia/index.html', baseUrl).href;
    var client = window.organizaaiClient;

    function getPathAtual() {
        return window.location.pathname + window.location.search;
    }

    function redirecionarParaLogin(motivo) {
        var url = new URL(loginUrl);
        var destino = getPathAtual();

        if (destino && !/\/login\.html$/i.test(window.location.pathname)) {
            url.searchParams.set('next', destino);
        }

        if (motivo) {
            url.searchParams.set('motivo', motivo);
        }

        window.location.replace(url.href);
    }

    async function getProfile(userId) {
        var resposta = await client
            .from('profiles')
            .select('id, nome_completo, username, email, ativo, last_login_at')
            .eq('id', userId)
            .maybeSingle();

        if (resposta.error) {
            throw resposta.error;
        }

        return resposta.data;
    }

    async function requireAuth() {
        if (!client) {
            throw new Error('Cliente Supabase não inicializado.');
        }

        var sessao = await client.auth.getSession();
        var session = sessao.data ? sessao.data.session : null;

        if (!session) {
            redirecionarParaLogin('sessao');
            return null;
        }

        var profile = null;

        try {
            profile = await getProfile(session.user.id);
        } catch (erro) {
            console.error('Não foi possível carregar o perfil.', erro);
        }

        if (!profile) {
            await client.auth.signOut();
            redirecionarParaLogin('semperfil');
            return null;
        }

        if (profile.ativo !== true) {
            await client.auth.signOut();
            redirecionarParaLogin('inativo');
            return null;
        }

        return {
            session: session,
            user: session.user,
            profile: profile
        };
    }

    async function signOut() {
        try {
            await client.auth.signOut();
        } finally {
            window.location.replace(loginUrl);
        }
    }

    // O Google devolve a confirmação (id_token) direto para login.html, no endereço do
    // próprio site. Assim a tela do Google mostra "Prosseguir para" o domínio do EstudAI,
    // e não o do Supabase. A sessão é criada depois com signInWithIdToken.
    var CHAVE_LOGIN_GOOGLE = 'organizaai.loginGoogle.v1';

    function hex(bytes) {
        return Array.prototype.map.call(bytes, function (byte) {
            return byte.toString(16).padStart(2, '0');
        }).join('');
    }

    function aleatorio() {
        var bytes = new Uint8Array(32);
        window.crypto.getRandomValues(bytes);
        return hex(bytes);
    }

    async function sha256(texto) {
        var resumo = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
        return hex(new Uint8Array(resumo));
    }

    // destino: para onde ir depois de entrar (o "next" da tela de login).
    async function signInWithGoogle(destino) {
        var clientId = window.ORGANIZAAI_GOOGLE_CLIENT_ID;

        if (!client || !clientId) {
            throw new Error('Login com Google não configurado.');
        }

        // O nonce vai resumido para o Google e inteiro para o Supabase, que confere os dois.
        // O state confirma que a volta é deste pedido.
        var nonce = aleatorio();
        var estado = aleatorio();
        window.sessionStorage.setItem(CHAVE_LOGIN_GOOGLE, JSON.stringify({
            nonce: nonce,
            estado: estado,
            destino: destino || ''
        }));

        var url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.searchParams.set('client_id', clientId);
        url.searchParams.set('redirect_uri', loginUrl);
        url.searchParams.set('response_type', 'id_token');
        url.searchParams.set('scope', 'openid email profile');
        url.searchParams.set('nonce', await sha256(nonce));
        url.searchParams.set('state', estado);
        url.searchParams.set('prompt', 'select_account');
        window.location.assign(url.href);
        return { error: null };
    }

    // Na volta do Google (#id_token=...&state=...), troca a confirmação pela sessão do Supabase.
    // Devolve null quando a página não veio do Google; senão { erro, destino }.
    async function concluirLoginGoogle() {
        var hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        var token = hash.get('id_token');
        var erroGoogle = hash.get('error');

        if (!token && !erroGoogle) {
            return null;
        }

        var pedido = null;

        try {
            pedido = JSON.parse(window.sessionStorage.getItem(CHAVE_LOGIN_GOOGLE) || 'null');
        } catch (erro) {
            pedido = null;
        }

        window.sessionStorage.removeItem(CHAVE_LOGIN_GOOGLE);
        // Tira o token do endereço: ele não deve ficar no histórico nem ser copiado.
        window.history.replaceState(null, '', window.location.pathname + window.location.search);

        var destino = pedido ? pedido.destino : '';

        if (erroGoogle) {
            return { erro: erroGoogle, destino: destino };
        }

        if (!pedido || pedido.estado !== hash.get('state')) {
            return { erro: 'login-nao-confirmado', destino: destino };
        }

        var resposta = await client.auth.signInWithIdToken({
            provider: 'google',
            token: token,
            nonce: pedido.nonce
        });

        return { erro: resposta.error ? resposta.error.message : '', destino: destino };
    }

    function criarIcone(nome) {
        return window.OrganizaIcons ? window.OrganizaIcons.criar(nome) : null;
    }

    function iniciais(nome) {
        var partes = String(nome || '').trim().split(/\s+/).filter(Boolean);

        if (partes.length === 0) {
            return 'OA';
        }

        if (partes.length === 1) {
            return partes[0].slice(0, 2).toUpperCase();
        }

        return (partes[0].charAt(0) + partes[partes.length - 1].charAt(0)).toUpperCase();
    }

    function renderPreferencias() {
        if (!window.OrganizaTema) {
            return;
        }

        window.OrganizaTema.montarBotao(document.getElementById('themeSlot'));
        window.OrganizaTema.montarBotao(document.getElementById('headerThemeSlot'));
        window.OrganizaTema.montarCor(document.getElementById('accentSlot'));
    }

    function renderUserMenu(profile, opcoes) {
        renderPreferencias();

        var visitante = !!(opcoes && opcoes.visitante);
        var container = document.getElementById('userMenu');

        if (!container) {
            return;
        }

        container.replaceChildren();

        var chip = document.createElement('span');
        chip.className = 'user-chip';

        var avatar = document.createElement('span');
        avatar.className = 'user-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = iniciais(profile.nome_completo || profile.username || profile.email);

        var info = document.createElement('span');
        info.className = 'user-info';

        var nome = document.createElement('strong');
        nome.textContent = profile.nome_completo || profile.username || profile.email;

        var email = document.createElement('small');
        email.textContent = profile.email || '';

        info.appendChild(nome);
        info.appendChild(email);
        chip.appendChild(avatar);
        chip.appendChild(info);
        container.appendChild(chip);

        if (!visitante) {
            var sair = document.createElement('button');
            sair.type = 'button';
            sair.className = 'btn-logout';
            sair.setAttribute('aria-label', 'Sair da conta');
            sair.title = 'Sair da conta';

            var iconeSair = criarIcone('log-out');
            if (iconeSair) {
                sair.appendChild(iconeSair);
            }

            sair.addEventListener('click', function () {
                sair.disabled = true;
                void signOut();
            });
            container.appendChild(sair);
        } else if (window.OrganizaAcesso && window.OrganizaAcesso.loginDisponivel) {
            // Com o login ligado, o visitante pode entrar a qualquer momento.
            var entrar = document.createElement('a');
            entrar.className = 'btn-logout btn-entrar';
            entrar.href = window.OrganizaAcesso.urlLogin(window.OrganizaAcesso.paginaAtual());
            entrar.setAttribute('aria-label', 'Entrar com sua conta');
            entrar.title = 'Entrar com sua conta';

            var iconeEntrar = criarIcone('log-in');
            if (iconeEntrar) {
                entrar.appendChild(iconeEntrar);
            }

            container.appendChild(entrar);
        }
    }

    window.OrganizaAuth = {
        client: client,
        baseUrl: baseUrl,
        loginUrl: loginUrl,
        indexUrl: indexUrl,
        iaUrl: iaUrl,
        requireAuth: requireAuth,
        getProfile: getProfile,
        signOut: signOut,
        signInWithGoogle: signInWithGoogle,
        concluirLoginGoogle: concluirLoginGoogle,
        renderUserMenu: renderUserMenu
    };
})();
