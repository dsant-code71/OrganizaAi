# EstudAI

Plataforma web de estudos, estática, com três módulos:

- **ExplicAI**: chat que explica conteúdos com IA — entrada principal.
- **TreinAI**: blocos de questões geradas por IA, para responder, corrigir e refazer.
- **OrganizAI**: lista de tarefas local no modo visitante ou por usuário no Supabase.

O repositório, o projeto no Supabase e as chaves do `localStorage` mantêm os nomes
antigos (`organizaai`, `estudai`): trocar as chaves apagaria os dados de quem já usa.

A URL raiz (`/`) abre a tela de login (`login.html`); com o login desligado, ela
segue direto para o ExplicAI. O OrganizAI continua disponível em
`/index.html` e no alias `/organizai`; o TreinAI fica em `/treinai`. A barra
lateral (computador) e a barra inferior (celular) alternam entre os módulos.

O login com **Google** (Supabase Auth) está ligado e é opcional: quem entra
guarda conversas e tarefas na conta; quem escolhe "Continuar sem conta" usa o
modo visitante, que salva tudo no `localStorage` do navegador. O projeto não possui mais
checklist, gestão de usuários, papéis, CPF ou auditoria.

## Modo visitante (sem conta)

Vale para quem escolhe "Continuar sem conta" e para o site inteiro quando o
interruptor `window.ORGANIZAAI_AUTH_ENABLED`, em `assets/js/app-config.js`, está
em `false`:

- Os módulos abrem sem pedir conta.
- Tarefas ficam em `organizaai.tarefas.visitante.v1` no `localStorage`.
- As listas criadas ficam em `organizaai.listas.visitante.v1`; a lista aberta, em
  `organizaai.lista-atual.v1`.
- ExplicAI abre direto e as conversas ficam em
  `organizaai.estudai.visitante.v1` no `localStorage`.
- TreinAI abre direto e os blocos ficam em `organizaai.treinai.visitante.v1`.
- A cor dos detalhes é escolhida no círculo colorido ao lado do botão de tema
  (paleta ou cor livre) e fica em `organizaai-cor-destaque` no `localStorage`, junto do tema.
- O chat chama a Edge Function com `guest: true`, sem gravar no Postgres.
- `login.html`, `assets/js/auth/auth.js`, `assets/js/auth/login.js` e as migrations continuam intactos.

### Atalhos e organização

- ExplicAI: busque conversas por título (e por conteúdo no modo visitante), fixe
  conversas no topo e navegue pelo menu de opções com as setas do teclado.
- ExplicAI: a IA dá título à conversa pelo assunto da primeira mensagem, sem
  copiá-la. Um título escrito por você nunca é trocado.
- ExplicAI: cada resposta tem copiar/regenerar; mensagens enviadas podem ser
  editadas e reenviadas. Durante a geração, o botão de enviar vira parar. Em telas
  de toque, `Enter` quebra linha e só o botão envia.
- TreinAI: escolha assunto, quantidade e nível. As últimas conversas
  de estudo do chat aparecem como sugestão; assunto que não é de estudo é recusado. Dá para parar no meio e continuar depois.
- TreinAI: no resultado, refaça só as erradas, crie tarefas de revisão (em uma
  lista com o nome do bloco), peça explicação no ExplicAI ou tire da nota uma
  questão com problema.
- OrganizAI: crie listas em **Nova lista** e alterne entre elas na barra lateral
  (no celular, em **Listas**). Todas podem ser renomeadas e excluídas. Cada conversa cujo plano
  é importado ganha uma lista com o título dela.
- OrganizAI: `Ctrl + Enter` adiciona a tarefa; remover, concluir ou limpar a
  lista mostra um aviso com **Desfazer**. O título mostra quantas faltam, e as
  concluídas descem para o fim da lista (só na tela; a ordem salva não muda).
- Conversas fixadas ficam em `organizaai.estudai.fixadas.v1` no `localStorage`
  (preferência local, inclusive no modo autenticado).

Para reativar a autenticação, configure o Google no Supabase e mude a flag para
`true`.

## Arquitetura

```
Navegador (index.html, login.html, ia/, treinai/)
   │  supabase-js via CDN (publishable key pública)
   ├─ Modo visitante       localStorage + chat guest
   ├─ Supabase Auth        Google OAuth (quando reativado)
   ├─ Postgres             profiles / tasks / conversations / messages
   └─ Edge Function chat   Deno + IA multi-provedor
              └─ secrets GROQ_API_KEY / GEMINI_API_KEY
```

## Estrutura

```
index.html                         OrganizAI — lista de tarefas
login.html                         Entrada com Google
privacidade.html                   Política de privacidade (/privacidade)
assets/
  img/favicon.svg                  Ícone SVG
  img/favicon-32.png               Ícone PNG 32x32
  img/apple-touch-icon.png         Ícone iOS
  fonts/                           Instrument Sans (licença OFL), hospedada no projeto
  css/base.css                     Base, variáveis e tema
  css/app.css                      Barra lateral, barra inferior e peças comuns
  css/auth.css                     Tela de entrada (login.html)
  css/todolist.css                 Lista de tarefas
  css/ia.css                       Estilos do chat
  css/treinai.css                  Blocos de questões
  js/app-config.js                 Flag de auth, Supabase e base URL
  js/core/supabase-config.js       Cria o cliente Supabase
  js/core/icons.js                 Ícones Lucide
  js/core/theme.js                 Tema claro/escuro e cor dos detalhes
  js/core/tarefas.js               Cria listas e tarefas a partir do ExplicAI e do TreinAI
  js/auth/auth.js                  Sessão, perfil, conta e logout
  js/auth/login.js                 Fluxo OAuth e redirecionamento
  js/todo/todolist.js              CRUD de tarefas (local ou Supabase)
  js/todo/listas.js                Listas de tarefas (criar, abrir, renomear, excluir)
  js/ia/ia.js                      Conversas, mensagens, sidebar e eventos do ExplicAI
  js/ia/estado.js                  Elementos da página e estado compartilhado
  js/ia/envio.js                   Envio à função chat e leitura do streaming
  js/ia/markdown.js                Markdown limpo antes de virar HTML
  js/ia/plano-e-perguntas.js       Leitura dos blocos plano e perguntas
  js/ia/cartoes.js                 Cartões de plano (vira tarefas) e de perguntas
  js/ia/config.js                  Adaptador público da configuração
  js/treino/treinai.js             Telas do TreinAI
  js/treino/blocos.js              Formato, nota e gravação dos blocos
ia/
  index.html                       ExplicAI — login + chat
treinai/
  index.html                       TreinAI — blocos de questões
tests/                             Testes de ponta a ponta no Chrome
.github/workflows/testes.yml       Roda npm test em cada push na main e em cada PR
supabase/
  config.toml
  migrations/0001_init.sql         Schema histórico (perfis/tarefas)
  migrations/0002_ai_chat.sql      Conversas/mensagens + trigger de perfil
  migrations/0003_remove_legacy.sql Limpeza de checklist/admin/CPF/papéis
  migrations/0004_chat_rate_limit.sql Limite de uso da função chat
  migrations/0005_task_lists.sql   Listas de tarefas por usuário
  migrations/0006_chat_rate_limit_servidor.sql Só a função mexe no limite
  functions/chat/index.ts          Atende o pedido: chat, questões e assuntos
  functions/chat/config.ts         Origens, limites e chaves (variáveis de ambiente)
  functions/chat/http.ts           CORS, JSON e eventos do streaming
  functions/chat/limite.ts         Limite de pedidos por hora
  functions/chat/pedidos.ts        Instrução do ExplicAI e corpo de cada pedido
  functions/chat/leitura.ts        Leitura do streaming, tokens e falhas
  functions/chat/segmentos.ts      Onde cortar respostas longas
  functions/chat/titulo.ts         Instrução e limpeza do título das conversas
  functions/chat/provedores.ts     Cadeia de modelos gratuitos e fila por limite de uso
  functions/chat/contexto.ts       O que cada provedor recebe da conversa
  functions/chat/questoes.ts       Instrução e conferência das questões do TreinAI
docs/
  DOCUMENTACAO.md                  Documentação técnica atual
vercel.json                        Headers de segurança (CSP, nosniff, Referrer-Policy)
```

## Autenticação Google (configuração)

Já feita em produção. Repita ao trocar de projeto Supabase ou de domínio.

1. No Google Cloud, o cliente OAuth "EstudAI (site)" precisa destes URIs de
   redirecionamento autorizados (o Google devolve o login direto para o site, e
   por isso mostra "Prosseguir para plataforma-estudai.vercel.app"):
   - `https://plataforma-estudai.vercel.app/login.html`
   - `http://localhost:3000/login.html` (para testar no computador)
2. Ative o provider **Google** em Authentication → Providers, com o mesmo Client
   ID (que também fica em `window.ORGANIZAAI_GOOGLE_CLIENT_ID`) e o Client Secret.
   O Supabase confere se a confirmação do Google foi emitida para esse Client ID.
3. Configure Authentication → URL Configuration:
   - Site URL de produção: `https://plataforma-estudai.vercel.app`
   - Redirect URLs:
     - `https://plataforma-estudai.vercel.app/**`
     - `http://localhost:3000/**`
4. Aplique as migrations. Em produção já estão aplicadas até a
   `0006`. Sem a `0005_task_lists.sql`, o OrganizAI logado fica só com a lista
   "Minhas tarefas".

```bash
npx supabase db push
```

5. Publique a função de chat e configure o secret:

```bash
npx supabase functions deploy chat --project-ref zuucmcmaexwvxypsgfks --use-api
npx supabase secrets set GROQ_API_KEY=... GEMINI_API_KEY=... --project-ref zuucmcmaexwvxypsgfks
```

6. Para exigir login também na IA, recuse os pedidos de visitante na função:

```bash
npx supabase secrets set CHAT_GUEST_ENABLED=false --project-ref zuucmcmaexwvxypsgfks
```

   Sem essa variável, a função continua atendendo visitantes, mesmo com o login
   ligado no site.
   Com o login opcional ("Continuar sem conta"), não use: quem segue sem conta
   ficaria sem IA.
7. Mude `window.ORGANIZAAI_AUTH_ENABLED` para `true` em `assets/js/app-config.js`.
   O login fica opcional: quem abre o site sem sessão vê `login.html` uma vez e
   escolhe entre entrar com Google ou continuar sem conta.

Sem o provider Google habilitado, o botão de entrada retorna erro de provider.
No modo visitante, a autenticação não é chamada.

## Testes

```bash
npm install
npm test
```

Os testes abrem o Chrome instalado na máquina, com a função de IA simulada: não
gastam cota nem tocam no banco. O GitHub roda os mesmos testes em cada pull
request. Cobrem conversa, edição, regeneração, plano,
perguntas, blocos de questões, tarefas, desfazer, tema, contraste, navegação e telas de 320 a
1280 px. É preciso internet, pois as bibliotecas vêm da CDN. Para usar outro
navegador Chromium, defina `CHROME_PATH`.

## Desenvolvimento local

```bash
npm run dev
```

O comando inicia um servidor Node sem dependências em `http://localhost:3000`
que lê o `vercel.json` e replica as regras de produção:

- `/` responde `307` com `Location: /login.html` (a tela de login segue para o
  ExplicAI, a entrada principal);
- `/organizai` é reescrito para `/index.html`;
- os headers de segurança do `vercel.json` também são aplicados.

Abra `http://localhost:3000` — você será levado ao ExplicAI. Para abrir o
OrganizAI diretamente, use `http://localhost:3000/organizai`. A URL usada no
login precisa estar nas Redirect URLs do Supabase somente quando a
autenticação estiver ativa.

Para executar a função localmente:

```bash
npx supabase functions serve chat --env-file ./supabase/.env.local
```

## Deploy do frontend

O site é estático e publicado pela Vercel a partir do GitHub
`dsant-code71/OrganizaAi`. A Vercel publica `index.html`, `login.html`,
`assets/`, `ia/` e `treinai/`.

## Modelo da IA

- Cadeia padrão (free tier): Groq `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`,
  `openai/gpt-oss-20b`, depois Gemini `gemini-3.8-flash` e
  `gemini-3.5-flash-lite`, e por fim OpenRouter `:free`.
- O consumo é reduzido com limite de histórico (`AI_HISTORY_MAX_CHARS`,
  padrão `6000`), saída máxima por segmento (`AI_SEGMENT_MAX_TOKENS`,
  padrão `1024`) e
  `GEMINI_THINKING_LEVEL=low`.
- No Groq, `openai/gpt-oss-*` usa `reasoning_effort=low` e `qwen/*` desativa o
  raciocínio por padrão para poupar tokens. Ajuste com
  `GROQ_REASONING_EFFORT`.
- Troca automática: limite esgotado, erro ou resposta vazia passam para o próximo
  modelo da cadeia, com a mesma conversa. Se o provedor cair no meio, o próximo
  continua do último trecho completo. Quem ficou sem cota vai para o fim da fila
  pelo tempo que o provedor indicar (até uma hora).
- Só modelos gratuitos: no OpenRouter, apenas `openrouter/free` e os terminados em
  `:free`. No Groq e no Gemini, o uso é gratuito enquanto a conta não tiver
  cobrança ativada; isso se controla no painel de cada um.
- Respostas longas são divididas em segmentos e continuadas automaticamente:
  a função detecta o marcador `[[CONTINUE]]` escrito pela IA, cortes por limite
  de tokens (`finish_reason=length`) e o limite suave por segmento (~80%),
  pausa em uma fronteira segura (fim de frase, parágrafo, item de lista, linha
  de tabela ou bloco de código fechado) e abre um novo segmento preservando a
  cauda pendente. Limites de segurança: `AI_TOTAL_OUTPUT_TOKENS` (padrão
  `8192`), `AI_MAX_SEGMENTS` (padrão `8`) e `AI_CONTINUATION_DEADLINE_MS`
  (padrão `120000`). Ao atingi-los, o aviso `truncated` é enviado ao frontend.
- Cada segmento é salvo como uma mensagem `assistant` separada (banco no modo
  autenticado; `localStorage` no modo visitante).
- Quando o aluno pede um guia, plano, cronograma ou roteiro de estudos, a IA
  escreve o guia em Markdown e anexa ao final um bloco ```plano com JSON
  (`{"versao":1,"tarefas":[{"titulo","prioridade"}]}`). O ExplicAI renderiza
  esse bloco como um card interativo (tópicos, prioridades e seleção) que
  cria as tarefas na lista do OrganizAI — direto no `tasks` via Supabase no
  modo autenticado, ou na mesma chave de `localStorage` do modo visitante.
- Quando o aluno pede perguntas, exercícios ou um quiz, a IA anexa um bloco
  ```perguntas com JSON
  (`{"versao":1,"perguntas":[{"enunciado","alternativas","corretas","multipla"}]}`),
  com alternativas em quantidade flexível e `corretas` obrigatório (índices
  válidos, sempre com ao menos uma alternativa correta). O ExplicAI renderiza
  checkboxes por alternativa, corrige localmente usando os índices de
  `corretas` após o envio e manda as respostas para a IA explicar acertos e
  erros. O gabarito nunca aparece fora do bloco JSON.
- Com `mode: "questoes"`, a função devolve o bloco do TreinAI em JSON, sem
  streaming. Ela pede até cinco questões por vez, recusa as incompletas ou
  repetidas e embaralha as alternativas. Depois, uma segunda consulta resolve as
  questões sem ver o gabarito: só passam aquelas em que a resposta coincide. O que
  faltar é pedido de novo. Um bloco de 5 usa ao menos três consultas à IA, e um de
  10, cinco, mas cada bloco conta como uma requisição no limite de uso.
- Antes de gerar, a função confere se o assunto é de estudo e recusa os demais. Com
  `mode: "assuntos"`, ela diz quais títulos do chat podem virar sugestão.
- A cadeia é configurável:

```bash
npx supabase secrets set AI_CHAIN="groq:openai/gpt-oss-120b,gemini:gemini-3.8-flash" --project-ref zuucmcmaexwvxypsgfks
```

- Chaves: `GROQ_API_KEY`, `GEMINI_API_KEY` e, opcionalmente,
  `OPENROUTER_API_KEY`.
- No OpenRouter, `OPENROUTER_SITE_URL` e `OPENROUTER_APP_NAME` (opcionais)
  identificam o site no painel deles.
- Parar a resposta encerra as consultas à IA na hora: a função não continua
  gerando em segundo plano.
- Logs: `ai_usage` (chat) e `ai_questions` (TreinAI) trazem o total de tokens
  e o número de consultas do pedido; `ai_skip` diz por que um modelo foi pulado.

## Segurança

- A `publishable key` é pública por design; a proteção vem do RLS.
- As chaves `GROQ_API_KEY`, `GEMINI_API_KEY` e `OPENROUTER_API_KEY` ficam
  apenas nos secrets do Supabase.
- No modo visitante, a função `chat` aceita chamadas sem JWT (`guest: true`),
  mas exige `Origin` permitido, aplica limite de uso por IP e não aceita
  `retry`. `needsTitle` acrescenta um pedido curto à IA na mesma requisição. Risco residual: o endpoint continua anônimo.
- A função responde apenas a origens listadas em `ALLOWED_ORIGINS` (separadas
  por vírgula; padrão: produção + localhost). Configure com:

```bash
npx supabase secrets set ALLOWED_ORIGINS="https://plataforma-estudai.vercel.app,http://localhost:3000" --project-ref zuucmcmaexwvxypsgfks
```

- O limite padrão é 20 requisições por hora por IP; em produção, 60 (`CHAT_RATE_LIMIT_MAX` e
  `CHAT_RATE_LIMIT_WINDOW_SECONDS`). Só a função registra pedidos, com a chave
  de serviço (`SUPABASE_SERVICE_ROLE_KEY`, que o Supabase já fornece); a
  migration 0006 tira essa permissão do navegador. Aplique as migrations antes
  de publicar a função:

```bash
npx supabase db push
npx supabase functions deploy chat --project-ref zuucmcmaexwvxypsgfks --use-api
```

- `vercel.json` adiciona CSP, `X-Content-Type-Options`, `Referrer-Policy` e
  `X-Frame-Options`. CDNs são fixados com SRI; `marked` e `DOMPurify` vêm de
  `esm.sh` com versão fixa.
- Rotacione tokens e chaves que tenham sido compartilhados.
- Perfis inativos são bloqueados no frontend e pelas policies do banco.

## Solução de problemas

- **provider is not enabled**: habilite o Google no Supabase.
- **redirect_uri_mismatch**: revise as Redirect URLs e a URL de callback.
- **Sessão expirada / 401**: entre novamente com Google.
- **IA indisponível no modo visitante**: publique a função `chat` atualizada.
- **TreinAI só mostra erro ao gerar**: publique a função `chat` atualizada; a
  versão antiga não conhece `mode: "questoes"`.
- **Tarefas/conversas somem**: o modo visitante salva por navegador e origem;
  outro navegador ou domínio terá outro `localStorage`.
- **Erro 502 na função**: confira as chaves configuradas e a cota dos provedores.
- **Perfil não encontrado**: verifique o trigger `on_auth_user_created` e a
  migration `0002_ai_chat.sql`.
