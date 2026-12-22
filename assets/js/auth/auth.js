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

    async function signInWithGoogle(redirectTo) {
        if (!client) {
            throw new Error('Cliente Supabase não inicializado.');
        }

        return client.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: redirectTo || loginUrl
            }
        });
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
        renderUserMenu: renderUserMenu
    };
})();
