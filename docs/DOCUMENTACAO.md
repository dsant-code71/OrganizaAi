# EstudAI — Documentação Técnica

## 1. Visão geral

O EstudAI é uma plataforma web de estudos, estática, com três módulos:

- **ExplicAI**: chat de estudos com histórico de conversas e respostas em streaming — entrada principal.
- **TreinAI**: blocos de questões geradas por IA, com correção e novas tentativas.
- **OrganizAI**: lista de tarefas local no modo visitante ou privada por usuário no Supabase.

Repositório, projeto no Supabase e chaves do `localStorage` mantêm os nomes antigos
(`organizaai`, `estudai`); trocar as chaves apagaria os dados de quem já usa.

A URL raiz (`/`) abre a tela de login (`login.html`) via `vercel.json`; com o
login desligado, ela segue direto para o ExplicAI. O OrganizAI
continua em `/index.html`, com o alias `/organizai`, e o TreinAI fica em
`/treinai`. No computador, a barra lateral alterna entre os módulos; no celular,
a barra inferior tem Estudar, Treinar, Tarefas e, primeiro, Conversas (no
ExplicAI), Blocos (no TreinAI) ou Listas (no OrganizAI). O item atual leva
`aria-current="page"`. A estrutura das duas
fica em `assets/css/app.css`, e a troca ocorre em `max-width: 820px` ou com o
celular deitado (mesmo valor de `TELA_COMPACTA` em `ia.js`, `listas.js` e `treinai.js`).

O fluxo de autenticação Google continua no projeto, mas está desativado por
padrão. No modo atual (visitante), tarefas, conversas e blocos ficam no
`localStorage` do navegador. O projeto não utiliza mais checklist, gestão de usuários, papéis,
CPF ou auditoria. O login por e-mail/senha foi removido.

### Logo

O E é um livro inclinado e o "AI" fica em um grifo no mesmo ângulo. O desenho está no HTML das páginas e o estilo na classe `.logo`, em `assets/css/app.css`.

- O grifo e as folhas seguem a cor dos detalhes escolhida pela pessoa; os ícones em `assets/img/` ficam sempre azuis.
- As folhas aparecem só em tamanho grande: tela de entrada e ícone do celular. Na barra lateral e no ícone da aba, a haste fica lisa.

## 2. Stack

| Camada | Tecnologia |
|---|---|
| Frontend | HTML5, CSS3, JavaScript sem build |
| Modo atual | Visitante local (`localStorage`) |
| Autenticação | Supabase Auth com Google OAuth (desativada por flag) |
| Banco | PostgreSQL no Supabase (modo autenticado) |
| Backend de IA | Edge Function `chat` em Deno |
| Modelo | IA multi-provedor (Groq, Gemini e OpenRouter) |
| Deploy | Vercel (estático) |

## 3. Estrutura

```
index.html
login.html
assets/
  img/favicon.svg
  img/favicon-32.png
  img/apple-touch-icon.png
  fonts/
  css/base.css
  css/app.css
  css/auth.css
  css/todolist.css
  css/ia.css
  css/treinai.css
  js/app-config.js
  js/core/supabase-config.js
  js/core/icons.js
  js/core/theme.js
  js/core/tarefas.js
  js/auth/auth.js
  js/auth/login.js
  js/todo/todolist.js
  js/todo/listas.js
  js/ia/ia.js
  js/ia/estado.js
  js/ia/envio.js
  js/ia/markdown.js
  js/ia/plano-e-perguntas.js
  js/ia/cartoes.js
  js/ia/config.js
  js/treino/treinai.js
  js/treino/blocos.js
ia/
  index.html
treinai/
  index.html
supabase/
  config.toml
  migrations/0001_init.sql
  migrations/0002_ai_chat.sql
  migrations/0003_remove_legacy.sql
  migrations/0004_chat_rate_limit.sql
  migrations/0005_task_lists.sql
  migrations/0006_chat_rate_limit_servidor.sql
  functions/chat/index.ts
  functions/chat/config.ts
  functions/chat/http.ts
  functions/chat/limite.ts
  functions/chat/pedidos.ts
  functions/chat/leitura.ts
  functions/chat/segmentos.ts
  functions/chat/titulo.ts
  functions/chat/questoes.ts
  functions/chat/provedores.ts
  functions/chat/contexto.ts
docs/
  DOCUMENTACAO.md
vercel.json
```

A documentação operacional atual é este arquivo.

## 4. Autenticação

### 4.0 Estado atual

A flag fica em `assets/js/app-config.js`. Em produção está ligada (login
opcional):

```js
window.ORGANIZAAI_AUTH_ENABLED = true;
```

- `false`: modo visitante local. Não há login; tarefas e conversas usam
  `localStorage`; o chat chama a Edge Function com `guest: true`.
- `true`: login disponível, mas opcional. Quem tem sessão usa a conta; quem
  escolhe "Continuar sem conta" usa o modo visitante, como hoje.

`assets/js/core/acesso.js` roda antes de cada módulo e decide o modo da visita:

| Situação | Modo |
| --- | --- |
| Login desligado | Visitante |
| Login ligado e sessão salva no navegador | Conta (`ORGANIZAAI_MODO_CONTA = true`) |
| Login ligado, sem sessão, já escolheu "sem conta" | Visitante, com botão de entrar no menu da conta |
| Login ligado, sem sessão e sem escolha | Vai para `login.html?next=<página>` |

A escolha fica em `organizaai.acesso.v1` (`"visitante"`) e é apagada quando a
pessoa entra com Google.

### 4.1 Fluxo

1. Quem abre o link da plataforma (`/`) sempre cai em `login.html`: com sessão,
   segue direto para o ExplicAI; sem sessão, escolhe entre conta e visitante,
   mesmo que já tenha escolhido "sem conta" antes. Quem abre um módulo direto
   só vê a tela se estiver sem sessão e sem ter escolhido "sem conta".
2. Nesse caso, `acesso.js` manda para `login.html`, a tela única dos três módulos, que
   oferece "Com conta" (Google) ou "Sem conta".
3. O botão Google leva direto ao Google (`response_type=id_token`), com volta
   para `login.html` no próprio site. Por isso a tela do Google mostra
   "Prosseguir para plataforma-estudai.vercel.app", e não o domínio do Supabase.
   O pedido leva um `state` e o resumo SHA-256 de um `nonce`; os dois, e a página
   de destino, ficam em `sessionStorage` (`organizaai.loginGoogle.v1`).
4. Na volta, `login.html` confere o `state`, tira o token do endereço e chama
   `supabase.auth.signInWithIdToken` com o `nonce` original. O Supabase confere o
   token do Google, cria a sessão, e a tela leva de volta à página de origem.
5. O trigger `on_auth_user_created` cria o registro em `profiles`.
6. O frontend carrega o perfil, verifica `ativo` e registra o acesso.

### 4.2 Regras

- Somente contas Google são aceitas.
- `profiles.ativo = false` bloqueia o acesso.
- O redirecionamento pós-login usa apenas caminhos internos.
- O logout encerra a sessão Supabase e volta para `login.html`.
- A flag do site não protege a IA sozinha: com `CHAT_GUEST_ENABLED=false`, a
  função `chat` recusa pedidos com `guest: true` (401, `motivo:
  "login-necessario"`). Sem a variável, visitantes continuam aceitos.
- Os blocos do TreinAI continuam no `localStorage`, separados por usuário; não
  passam entre aparelhos. O que o visitante guardou não migra para a conta.

### 4.3 Arquivos

- `assets/js/app-config.js`: flag de autenticação, URL/key do Supabase e base URL.
- `privacidade.html` (`/privacidade`): política de privacidade, aberta a todos (sem
  `acesso.js`). Atualize ao mudar os dados guardados, os provedores de IA ou o contato.
- `login.html` e `assets/js/auth/login.js`: entrada Google e retorno do OAuth.
- `assets/js/auth/auth.js`: sessão, perfil, conta e logout.
- `assets/js/core/acesso.js`: decide entre conta, visitante ou tela de login.
- `ia/index.html` e `assets/js/ia/ia.js`: sessão ou modo visitante do ExplicAI; sem
  sessão válida, volta para `login.html`.

## 5. Modelo de dados

No modo visitante, as tabelas abaixo não são usadas; os dados ficam no
`localStorage`. Elas continuam necessárias para o modo autenticado.

### 5.1 `profiles`

| Campo | Tipo | Observação |
|---|---|---|
| `id` | uuid | Igual a `auth.users.id` |
| `nome_completo` | text | Nome recebido do Google |
| `username` | text | Gerado a partir do e-mail |
| `email` | text | Único |
| `ativo` | boolean | Bloqueia acesso quando falso |
| `created_at` | timestamptz | Criação |
| `updated_at` | timestamptz | Atualização automática |
| `last_login_at` | timestamptz | Atualizado por `registrar_acesso()` |

### 5.2 `tasks`

| Campo | Tipo |
|---|---|
| `id` | uuid |
| `user_id` | uuid |
| `texto` | text |
| `concluida` | boolean |
| `prioridade` | enum `task_priority` |
| `ordem` | integer |
| `created_at` | timestamptz |
| `updated_at` | timestamptz |

### 5.3 `conversations`

| Campo | Tipo |
|---|---|
| `id` | uuid |
| `user_id` | uuid |
| `title` | text |
| `created_at` | timestamptz |
| `updated_at` | timestamptz |

### 5.4 `messages`

| Campo | Tipo |
|---|---|
| `id` | uuid |
| `conversation_id` | uuid |
| `role` | `user` ou `assistant` |
| `content` | text |
| `created_at` | timestamptz |

## 6. Funções do banco

| Função | Uso |
|---|---|
| `handle_new_user()` | Cria o perfil no primeiro login Google |
| `is_ativo()` | Verifica se o usuário autenticado está ativo |
| `registrar_acesso()` | Atualiza `last_login_at` |
| `set_updated_at()` | Atualiza `updated_at` em alterações |
| `bump_conversation_updated_at()` | Atualiza a conversa ao inserir mensagem |

## 7. RLS

- `profiles`: o usuário lê apenas o próprio perfil, inclusive quando inativo.
- `tasks`: leitura e escrita apenas para o próprio `user_id` e usuário ativo.
- `conversations`: leitura e escrita apenas para o próprio `user_id` e usuário ativo.
- `messages`: acesso apenas dentro de conversas do próprio usuário e usuário ativo.

A `publishable key` é pública. O isolamento depende das policies de RLS.

## 8. Migrations

### `0001_init.sql`

Schema histórico com perfis, tarefas, checklist, máquinas, auditoria e papéis.
É mantido para preservar a ordem de aplicação em bancos existentes.

### `0002_ai_chat.sql`

- Cria `conversations` e `messages`.
- Cria policies e triggers de atualização.
- Define `handle_new_user` para criar apenas `id`, `nome_completo`,
  `username`, `email` e `ativo`.

### `0003_remove_legacy.sql`

- Remove tabelas de checklist, máquinas e auditoria.
- Remove funções de papéis, auditoria e troca de senha.
- Remove `cpf`, `role`, `must_change_password` e `created_by` de `profiles`.
- Remove o tipo `app_role`.
- Recria `profiles_select` para leitura do próprio perfil.

### `0004_chat_rate_limit.sql`

- Cria `chat_rate_limits`, com RLS habilitado e sem policies diretas.
- Cria `registrar_chat_request(chave, limite, janela_segundos)` como
  `security definer`, com `search_path = public` e contagem atômica por janela.
- Revoga `execute` de `public` e concede a `anon` e `authenticated` (trocado pela
  0006).

### `0005_task_lists.sql`

- Cria `task_lists`, com RLS por usuário.
- Adiciona `tasks.list_id`. Nulo significa a lista padrão, "Minhas tarefas". A chave
  composta com `user_id` impede usar a lista de outra pessoa, e excluir a lista
  apaga as tarefas dela.
- Só é necessária no modo autenticado. Sem ela, o OrganizAI funciona com uma
  lista só e esconde **Nova lista**. Ainda não foi aplicada em produção.

### `0006_chat_rate_limit_servidor.sql`

- `registrar_chat_request` passa a ser executada só por `service_role`: a função
  `chat` chama o contador com a chave de serviço, e o navegador não consegue
  mais mexer no limite de outra pessoa.
- Em produção, foi aplicada à mão, fora do histórico de migrations, porque a 0005
  fica para quando o login for ligado. Nesse dia, `npx supabase db push` aplica
  a 0005 e repete a 0006, o que não muda nada.

Em bancos novos, o schema legado é criado por `0001` e removido por `0003`.
Em bancos existentes, `0003` aplica a limpeza.

## 9. Frontend

### 9.1 OrganizAI

- `index.html`: estrutura da lista.
- `assets/js/todo/todolist.js`: carrega, cria, atualiza, remove, filtra e reordena
  tarefas. Usa `localStorage` no modo visitante ou Supabase no modo autenticado.
  `Ctrl + Enter` adiciona a tarefa; remover, concluir ou limpar a lista abre um
  aviso com **Desfazer** (reinsere a tarefa/lista no modo correspondente). O
  título mostra quantas faltam e a barra, as concluídas, que descem para o fim
  da lista só na exibição (`ordem` não muda).
- `assets/js/todo/listas.js`: cria, abre, renomeia e exclui listas. No modo
  visitante, elas ficam em `organizaai.listas.visitante.v1` e a tarefa guarda
  `listaId`; sem esse campo (ou com uma lista que não existe mais), ela aparece
  em "Minhas tarefas". `/organizai#lista=<id>` abre uma lista. Um plano importado vai
  para a lista da conversa, que tem o mesmo `id` dela e acompanha o título até o
  aluno renomear a lista. Sem a migration 0005, ele vai para "Minhas tarefas".
  Essa lista padrão também pode ser renomeada e excluída: isso fica em
  `organizaai.lista-padrao.v1`, neste navegador, nos dois modos. Excluída, ela
  volta se for a única ou se sobrar tarefa sem lista.
- `assets/js/auth/auth.js`: valida a sessão e monta conta e preferências.
- `assets/js/core/theme.js`: tema claro/escuro e cor dos detalhes persistidos em
  `localStorage` (`organizaai-tema` e `organizaai-cor-destaque`). A cor de
  destaque aceita paleta de presets ou seletor livre e é a mesma no claro e no
  escuro. Só o texto e o contorno de foco (`--accent-text`) mudam de tom, para
  manter o contraste mínimo de 4,5 com o fundo.
  A paleta fica em variáveis no início de `assets/css/base.css`.

### 9.2 ExplicAI

- `ia/index.html`: login (modo auth) ou interface direta (modo visitante).
- `assets/js/ia/ia.js`: conversas locais ou Supabase, mensagens, sidebar e eventos.
  `envio.js` fala com a função e lê o streaming, `markdown.js` limpa o Markdown,
  `plano-e-perguntas.js` lê os blocos e `cartoes.js` monta os cartões. A sidebar filtra por título (e por conteúdo no modo visitante),
  agrupa por "Hoje"/"Últimos 7 dias"/"Mais antigas" e mantém conversas fixadas
  em `organizaai.estudai.fixadas.v1`. Cada mensagem oferece copiar; respostas
  podem ser regeneradas e mensagens enviadas podem ser editadas e reenviadas.
  No modo autenticado, editar apaga o sufixo da mensagem e a reinsere (`messages`
  não tem política de UPDATE); regenerar apaga a última resposta e pede
  `retry: true`. Enviar durante o streaming aborta a requisição via
  `AbortController`, e a função para de consultar a IA na mesma hora.
- `supabase/functions/chat/index.ts` (com `config.ts`, `http.ts`, `limite.ts`,
  `pedidos.ts`, `leitura.ts` e `segmentos.ts`): valida a sessão no modo autenticado ou
  aceita `guest: true` sem banco; percorre a cadeia de IA (Groq, Gemini e
  OpenRouter), tenta o próximo provedor em `429`/`5xx`/timeout e devolve
  streaming. O histórico é limitado por caracteres e a saída por
  `AI_SEGMENT_MAX_TOKENS` para conter o consumo de tokens. No modo visitante,
  o frontend envia apenas as mensagens mais recentes (até 20) que cabem no
  limite de corpo da função (32 KB).
- Troca de provedor (`provedores.ts`): `429`, `402`, `5xx`, chave recusada, erro
  dentro do streaming ou resposta vazia passam ao próximo modelo. O que ficou sem
  cota vai para o fim da fila pelo tempo de `Retry-After` (ou 60 s; no máximo uma
  hora). A fila fica na memória da instância da função. Só entram modelos
  gratuitos do OpenRouter (`openrouter/free` ou `:free`).
- Contexto (`contexto.ts`): todos os provedores recebem as mesmas mensagens. A que
  não cabe em `AI_HISTORY_MAX_CHARS` é encurtada, em vez de sumir. Se um provedor
  cair no meio, a frase cortada é descartada, e o próximo recebe o histórico, a
  pergunta e o trecho já escrito.
- Título da conversa: enquanto ela se chama "Nova conversa", a página envia
  `needsTitle`, e a função pede um título à IA junto com a resposta, a partir da
  primeira mensagem e com instrução própria (`titulo.ts`). Se o título copiar a
  mensagem, há uma segunda tentativa. Se falhar, a resposta segue normal e o
  título é pedido de novo na próxima mensagem. Título editado não é trocado.
- Respostas longas são divididas em segmentos com continuação automática: a
  função detecta o marcador `[[CONTINUE]]`, cortes por limite de tokens e o
  limite suave por segmento, pausa em fronteira segura (fim de frase,
  parágrafo, item de lista, linha de tabela ou bloco de código fechado) e
  abre um novo segmento preservando a cauda pendente como prefixo. Os
  eventos SSE `segment_start`, `delta`, `segment_end` (`continue`),
  `truncated` e `[DONE]` guiam o frontend; cada segmento vira uma mensagem
  `assistant` separada. Limites de segurança: `AI_TOTAL_OUTPUT_TOKENS`
  (padrão `8192`), `AI_MAX_SEGMENTS` (padrão `8`) e
  `AI_CONTINUATION_DEADLINE_MS` (padrão `120000`).
- Integração ExplicAI → OrganizAI: pedidos de guia/plano/cronograma de
  estudos fazem a IA anexar um bloco ```plano com JSON de tópicos. O
  `assets/js/ia/plano-e-perguntas.js` extrai o bloco (`extrairBlocos`), e `cartoes.js` renderiza um card interativo
  (checkbox por tópico, prioridade alta/média/baixa/nenhuma) e cria as
  tarefas na lista do OrganizAI: insert na tabela `tasks` (modo
  autenticado) ou escrita na chave `organizaai.tarefas.visitante.v1` do
  `localStorage` (modo visitante — a mesma chave usada por
  `assets/js/todo/todolist.js`). O JSON do bloco nunca é exibido no chat: JSON
  válido vira card; inválido/truncado passa por recuperação tolerante
  (extração dos itens completos, inclusive vírgulas penduradas) e, se não
  houver itens recuperáveis, o bloco é descartado silenciosamente. Fence
  ainda aberta durante o streaming mostra
  "Montando plano de estudos…".
- Perguntas de estudo: pedidos de perguntas, exercícios ou quiz fazem a IA
  anexar um bloco ```perguntas com JSON
  (`{"versao":1,"perguntas":[{"enunciado","alternativas","corretas","multipla"}]}`).
  Cada pergunta traz alternativas em quantidade flexível e `corretas`
  obrigatório com índice(s) válido(s) (1 índice quando `multipla:false`, 1+
  quando `multipla:true`), garantindo sempre ao menos uma alternativa correta.
  O mesmo parser de `plano` extrai o bloco, e `cartoes.js` renderiza um card
  com checkboxes por alternativa e, ao enviar, corrige localmente comparando
  as marcações com os índices de `corretas`: alternativas corretas ficam em
  verde, erradas em vermelho e o card mostra o resumo de acertos. Em seguida,
  as respostas marcadas são enviadas como mensagem de usuário para a IA
  explicar cada acerto/erro usando o bloco presente no histórico. Com
  `multipla: false`, o card permite apenas uma marcação por pergunta. O JSON
  nunca é exibido no chat; perguntas sem alternativa correta válida e blocos
  inválidos/truncados são descartados ou recuperados de forma tolerante, e
  uma fence aberta durante o streaming mostra "Montando perguntas…".

### 9.3 TreinAI

- `treinai/index.html`: estrutura da página. Com login ativado, usa o mesmo
  `requireAuth()` do OrganizAI.
- `assets/js/treino/treinai.js`: telas de gerar, responder e corrigir. O HTML é
  refeito a cada mudança, e todo texto da IA ou do aluno passa por `esc()`.
  `/treinai#bloco=<id>` abre um bloco.
- `assets/js/treino/blocos.js`: formato do bloco, nota e gravação. Os blocos
  ficam só no navegador, em `organizaai.treinai.visitante.v1` (com login, a
  chave ganha `:<id do usuário>`). Antes de gravar, a lista é relida para não
  desfazer o que outra aba mudou. Blocos em formato inválido são ignorados.
- Geração: a página envia à função `chat` `mode: "questoes"`, `content` (o
  assunto, até 120 caracteres), `quantidade` (5 ou 10), `nivel` (`facil`,
  `medio`, `dificil` ou `enem`) e `instrucoes` (até 300). A resposta é
  `{"questoes":[{"enunciado","alternativas","correta","explicacao","tema"}]}`.
- `supabase/functions/chat/questoes.ts`: instrução própria e conferência. A IA
  escreve a explicação antes da resposta e devolve a alternativa certa como texto;
  a função embaralha e calcula o índice, para o gabarito não depender da contagem
  da IA. São recusadas questões incompletas, repetidas, com LaTeX, com
  "todas as anteriores" ou com explicação que cite a letra. A função pede até
  cinco por vez, com duas voltas extras para repor as recusadas, e pode entregar
  menos do que o pedido (a página avisa). Status: `422` para assunto que não
  rende questões, `429` para limite (com `motivo: "limite-por-hora"` quando é o limite do próprio sistema) e `502` para falha dos provedores.
- Revisão do conteúdo: cada lote passa por uma segunda consulta, que confere o
  enunciado e resolve as questões sem ver gabarito nem explicação. Só ficam as sem
  defeito e com a mesma resposta. Se a revisão falhar, o lote é descartado. O log
  `ai_questions` traz pedidas, entregues, recusadas na revisão, se o pedido foi
  cancelado e o total de tokens e consultas. `ai_usage` faz o mesmo para o chat.
- Quando um modelo é pulado, o log `ai_skip` traz provedor, modelo, motivo
  (`sem-cota`, `erro`, `demorou`, `sem-conexao`, `vazio` ou `queda`), status e a
  mensagem do provedor, sem a chave.
- A revisão reduz os erros, mas não os elimina. Por isso há "Questão com
  problema", que tira a questão da nota.
- A correção é local. Refazer as erradas cria uma tentativa só com elas.
- Só assunto de estudo vira bloco: antes de gerar, uma consulta curta classifica o
  assunto. Se não for de estudo, a resposta é `422` com `motivo: "fora-de-estudo"`;
  sem uma classificação legível, nada é gerado (`502`). Cronogramas e dicas de
  como estudar também são recusados, por não terem conteúdo a cobrar.
- Sugestões do chat: a página envia `mode: "assuntos"` com até dez títulos em
  `content`, um por linha, e recebe `{"estudo":[true,false,null]}`. O resultado fica
  em `organizaai.treinai.assuntos.v1`, e só títulos novos são consultados. Se a
  consulta falhar, o título não é sugerido.
- Ligações: os três últimos títulos de estudo do chat viram sugestão de assunto; "Entender
  no ExplicAI" deixa a pergunta em `sessionStorage`
  (`organizaai.estudai.pergunta.v1`), e o ExplicAI a envia em uma conversa nova;
  "Criar tarefas de revisão" usa `assets/js/core/tarefas.js` e cria uma lista com
  o `id` e o nome do bloco.

## 10. Execução local

```bash
npm run dev
```

O servidor de desenvolvimento é um script Node sem dependências
(`scripts/dev-server.js`) que lê o `vercel.json` como fonte da verdade e aplica
as mesmas regras da Vercel:

- `redirects`: `/` → `307 Location: /login.html`;
- `rewrites`: `/organizai` → `/index.html` e `/treinai` → `/treinai/index.html`;
- `headers`: CSP e headers de segurança idênticos aos de produção.

Abra `http://localhost:3000` — o redirecionamento passa pela tela de login e,
com o login desligado, chega ao ExplicAI. O OrganizAI
fica disponível em `http://localhost:3000/organizai`. No modo visitante não é
necessário configurar Redirect URLs. Para usar outra porta no modo autenticado,
inclua a URL nas Redirect URLs do Supabase.

Função de chat local:

```bash
npx supabase functions serve chat --env-file ./supabase/.env.local
```

### Testes

`npm test` roda os testes de `tests/` no Chrome instalado, com o servidor local e
a função `chat` simulada (`tests/apoio.js`). `tests/funcao.js` carrega a função
real com a IA e o banco simulados. `tests/login.test.js` cobre o modo com
login, com sessão falsa e banco simulado na memória (`abrir(rota, { conta })`),
incluindo a tela de login e a escolha de seguir sem conta.
Rode antes de publicar. O workflow
`.github/workflows/testes.yml` roda os mesmos testes em cada pull request.

## 11. Deploy

No modo visitante, basta publicar o frontend e a função `chat` atualizada:

1. Publique a função com `npm run functions:deploy` (usa `--use-api`, sem Docker).
2. Configure `GROQ_API_KEY` e `GEMINI_API_KEY` nos secrets (e
   `OPENROUTER_API_KEY` se usar o fallback).
3. Faça push para o GitHub; a Vercel publica os arquivos estáticos.

Ao reativar a autenticação, aplique também as migrations com
`npx supabase db push`, configure o provider Google e defina
`CHAT_GUEST_ENABLED=false` (veja "Autenticação Google (configuração)" no README).

## 12. Segurança

- Não coloque `GROQ_API_KEY`, `GEMINI_API_KEY` nem `OPENROUTER_API_KEY` no
  frontend.
- Mantenha RLS habilitado em todas as tabelas.
- No modo visitante, a função `chat` aceita chamadas sem JWT, mas valida
  `Origin`, limita o corpo da requisição, aplica cota por IP e ignora `retry`.
  `needsTitle` acrescenta até dois pedidos curtos à IA na mesma requisição, e
  `mode: "questoes"` faz até nove (a conferência do assunto e quatro voltas de geração e revisão). Risco residual: o endpoint continua anônimo.
- `ALLOWED_ORIGINS` define as origens aceitas; sem ele, valem produção e
  localhost. `CHAT_RATE_LIMIT_MAX` (20 no código, 60 em produção) e `CHAT_RATE_LIMIT_WINDOW_SECONDS`
  (3600) controlam a cota via `0004_chat_rate_limit.sql`; pela 0006, só a função
  (`service_role`) registra pedidos.
- `vercel.json` aplica CSP, `nosniff`, `Referrer-Policy` e `X-Frame-Options`.
- Rotacione tokens e chaves expostos.
- Revise as Redirect URLs ao trocar de domínio.
- Não desative `is_ativo()` nas policies de dados.

## 13. Solução de problemas

| Sintoma | Causa provável | Ação |
|---|---|---|
| `provider is not enabled` | Google desativado no Supabase | Ativar provider |
| `redirect_uri_mismatch` | URL não permitida | Revisar Redirect URLs |
| Perfil não encontrado | Trigger ausente ou falhou | Conferir `0002_ai_chat.sql` |
| Usuário desativado | `profiles.ativo = false` | Reativar no banco |
| 401 no chat visitante | Função antiga sem `guest` | Publicar `chat` atualizada |
| Tarefas/conversas somem | Outro navegador/origem | Usar o mesmo `localStorage` |
| 401 no chat autenticado | Sessão expirada | Entrar novamente |
| 502 no chat | Chaves/cota dos provedores | Revisar secrets e cotas |
| TreinAI só mostra erro ao gerar | Função antiga, sem `mode: "questoes"` | Publicar `chat` atualizada |

## 14. Checklist de validação

Modo visitante (sem conta):

- [ ] Depois de "Continuar sem conta", o OrganizAI abre direto, sem tela de login.
- [ ] Tarefas persistem no `localStorage` após recarregar.
- [ ] Criar, trocar, renomear e excluir listas funciona.
- [ ] `npm test` passa.
- [ ] Barra lateral (computador) e barra inferior (celular) alternam os módulos.
- [ ] Tema claro/escuro funciona nas telas.
- [ ] Cor dos detalhes muda por preset ou seletor livre e persiste ao recarregar.
- [ ] ExplicAI abre direto e lista conversas locais.
- [ ] Chat responde via função `chat` com `guest: true`.
- [ ] Conversas locais persistem no `localStorage`.
- [ ] TreinAI gera um bloco, corrige, refaz as erradas e mantém as respostas ao recarregar.
- [ ] "Entender no ExplicAI" e "Criar tarefas de revisão" funcionam.

Modo autenticado:

- [ ] Sem sessão, os módulos levam a `login.html`, com "Com conta" e "Sem conta".
- [ ] "Continuar sem conta" volta ao módulo no modo visitante e não pergunta de novo.
- [ ] Login Google cria/recupera o perfil.
- [ ] Usuário inativo é bloqueado.
- [ ] OrganizAI carrega e persiste tarefas do usuário no Supabase.
- [ ] ExplicAI lista conversas e envia mensagens autenticadas.
- [ ] Logout encerra a sessão.
- [ ] RLS impede acesso a dados de outro usuário.
