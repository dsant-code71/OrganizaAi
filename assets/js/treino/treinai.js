// TreinAI: telas de gerar, responder e corrigir blocos de questões.
// Todo texto da IA ou do aluno passa por esc() antes de entrar no HTML.

import { SUPABASE_URL, SUPABASE_ANON_KEY, CHAT_FUNCTION, AUTH_ENABLED } from "../ia/config.js";
import { adicionarTarefas, garantirLista, renomearLista } from "../core/tarefas.js";
import {
  alternarProblema,
  corrigir,
  criarArquivo,
  erradas,
  nota,
  novoBloco,
  questaoValida,
  refazer,
  respondidas,
  situacao,
  TAMANHO_NOME,
} from "./blocos.js";

const CHAVE_CONVERSAS = "organizaai.estudai.visitante.v1";
// Lida por assets/js/ia/ia.js ao abrir o ExplicAI.
const CHAVE_PERGUNTA_PENDENTE = "organizaai.estudai.pergunta.v1";
const TITULO_PADRAO = "Nova conversa";
// Guarda quais títulos do chat são de estudo, para não perguntar à IA a cada visita.
const CHAVE_ASSUNTOS = "organizaai.treinai.assuntos.v1";
const TELA_COMPACTA = "(max-width: 820px), (max-height: 520px) and (orientation: landscape)";
const LETRAS = "ABCDE";
const QUANTIDADES = [["5", "5"], ["10", "10"]];
const NIVEIS = [["facil", "Fácil"], ["medio", "Médio"], ["dificil", "Difícil"], ["enem", "Estilo ENEM"]];

const $ = (seletor) => document.querySelector(seletor);
const esc = (texto) => String(texto).replace(/[&<>"']/g, (letra) => `&#${letra.charCodeAt(0)};`);
const icone = (nome, classe = "") => `<i data-icon="${nome}" class="${classe}" aria-hidden="true"></i>`;

const pedido = { assunto: "", quantidade: "5", nivel: "medio", instrucoes: "" };

let sessao = null;
let arquivo = null;
let blocos = [];
let assuntosDoChat = [];
let atual = null;
let filtro = "todas";
let menu = null;
let editando = null;
let confirmar = false;
let geracao = null;
let erroGeracao = "";
let tempoAviso = 0;

function avisar(texto) {
  $("#aviso").textContent = texto;
  clearTimeout(tempoAviso);
  tempoAviso = setTimeout(() => { $("#aviso").textContent = ""; }, 4500);
}

function aplicar({ blocos: novos, salvo }) {
  blocos = novos;
  // A lista foi relida: o bloco aberto precisa ser o mesmo objeto que está nela.
  atual = blocos.find((bloco) => bloco.id === atual?.id) ?? null;
  if (!salvo) {
    avisar("Não foi possível salvar neste navegador.");
  }
}

const salvar = (bloco) => aplicar(arquivo.salvar(bloco));
const contaDasTarefas = () => (sessao ? { cliente: window.organizaaiClient, usuarioId: sessao.user.id } : null);

/* ---------------- Lista de blocos ---------------- */

// Enter ou sair do campo salva; Esc cancela.
function ligarCampo(campo, aoFim) {
  let aberto = true;
  const encerrar = (salvarNome) => {
    if (aberto) {
      aberto = false;
      aoFim(salvarNome ? campo.value.trim() : "");
    }
  };

  campo.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter" || evento.key === "Escape") {
      evento.preventDefault();
      evento.stopPropagation();
      encerrar(evento.key === "Enter");
    }
  });
  campo.addEventListener("blur", () => encerrar(true));
  campo.focus();
  campo.select();
}

async function renomear(bloco, nome) {
  if (!nome || nome === bloco.nome) {
    return;
  }

  const anterior = bloco.nome;
  bloco.nome = nome;
  salvar(bloco);
  await renomearLista(bloco.id, anterior, nome, contaDasTarefas());
}

function htmlMenu(bloco) {
  return menu.excluir
    ? `<p class="conversation-menu-confirm">Excluir este bloco e as tentativas?</p>
      <div class="conversation-menu-actions">
        <button type="button" class="conversation-menu-btn" data-fechar>Cancelar</button>
        <button type="button" class="conversation-menu-btn is-danger" data-excluir="${esc(bloco.id)}">Excluir</button>
      </div>`
    : `<button type="button" class="conversation-menu-item" data-renomear="${esc(bloco.id)}">${icone("pencil")}Renomear</button>
      <button type="button" class="conversation-menu-item is-danger" data-confirmar="${esc(bloco.id)}">${icone("trash-2")}Excluir</button>`;
}

function htmlLinha(bloco) {
  if (editando === bloco.id) {
    return `<div class="conversation-row">
      <input id="campoNome" class="conversation-edit-input" maxlength="${TAMANHO_NOME}" aria-label="Nome do bloco" autocomplete="off" enterkeyhint="done" value="${esc(bloco.nome)}">
    </div>`;
  }

  const ativo = atual?.id === bloco.id;
  const aberto = menu?.id === bloco.id;
  return `<div class="conversation-row">
    <button type="button" class="conversation-item${ativo ? " is-active" : ""}" data-abrir="${esc(bloco.id)}" title="${esc(bloco.nome)}"${ativo ? ' aria-current="true"' : ""}>
      <span class="conversation-title">${esc(bloco.nome)}</span><span class="situacao">${situacao(bloco)}</span>
    </button>
    <button type="button" class="conversation-options" data-menu="${esc(bloco.id)}" aria-label="Opções do bloco ${esc(bloco.nome)}" aria-expanded="${aberto}">${icone("ellipsis")}</button>
    ${aberto ? `<div class="conversation-menu">${htmlMenu(bloco)}</div>` : ""}
  </div>`;
}

function desenharBlocos() {
  const lista = $("#blocos");
  const posicao = lista.scrollTop;
  lista.innerHTML = blocos.map(htmlLinha).join("") || '<p class="conversation-empty">Nenhum bloco ainda.</p>';
  lista.scrollTop = posicao;

  if (editando) {
    const bloco = blocos.find((item) => item.id === editando);
    ligarCampo($("#campoNome"), (nome) => {
      editando = null;
      void renomear(bloco, nome);
      desenhar();
    });
  }

  const caixa = lista.querySelector(".conversation-menu");
  if (caixa) {
    const area = lista.getBoundingClientRect();
    const linha = caixa.parentElement.getBoundingClientRect();
    caixa.classList.toggle("is-upward", linha.bottom + caixa.offsetHeight + 8 > area.bottom
      && linha.top - caixa.offsetHeight >= area.top);
    caixa.scrollIntoView({ block: "nearest" });
    caixa.querySelector("button").focus();
  }
}

function fecharMenu() {
  if (!menu) {
    return false;
  }

  const { id } = menu;
  menu = null;
  desenharBlocos();
  document.querySelector(`[data-menu="${CSS.escape(id)}"]`)?.focus();
  return true;
}

/* ---------------- Telas ---------------- */

const opcoes = (nome, lista) => `<div class="opcoes">${lista.map(([valor, texto]) => `<label>
  <input type="radio" name="${nome}" value="${valor}"${valor === pedido[nome] ? " checked" : ""}>${texto}</label>`).join("")}</div>`;

function htmlAssuntos() {
  return assuntosDoChat.length ? `<div class="recentes"><span class="suave">Do chat:</span>${
    assuntosDoChat.map((assunto) => `<button type="button" data-assunto="${esc(assunto)}">${esc(assunto)}</button>`).join("")
  }</div>` : "";
}

function telaGerar() {
  return `<form class="coluna gerar">
    <h1 tabindex="-1">O que vamos <span class="marca-texto">treinar</span> hoje?</h1>
    <div>
      <label class="rotulo" for="assunto">Assunto</label>
      <input id="assunto" name="assunto" class="campo" maxlength="120" autocomplete="off" placeholder="Ex.: ciclos biogeoquímicos" value="${esc(pedido.assunto)}">
      <div id="doChat">${htmlAssuntos()}</div>
    </div>
    <div class="grade">
      <fieldset><legend>Questões</legend>${opcoes("quantidade", QUANTIDADES)}</fieldset>
      <fieldset><legend>Nível</legend>${opcoes("nivel", NIVEIS)}</fieldset>
    </div>
    <div>
      <label class="rotulo" for="instrucoes">Instruções <span class="suave">(opcional)</span></label>
      <input id="instrucoes" name="instrucoes" class="campo" maxlength="300" autocomplete="off" placeholder="Ex.: foque nos conceitos, sem cálculo" value="${esc(pedido.instrucoes)}">
    </div>
    ${erroGeracao ? `<p class="notice error" role="alert">${esc(erroGeracao)}</p>` : ""}
    <button id="gerar" class="botao"${pedido.assunto.trim() ? "" : " disabled"}>${icone("sparkles")}${erroGeracao ? "Tentar de novo" : "Gerar questões"}</button>
  </form>`;
}

function telaGerando() {
  const nivel = NIVEIS.find(([valor]) => valor === pedido.nivel)[1];
  return `<div class="coluna gerando" role="status">
    <h1 tabindex="-1">Montando suas questões…</h1>
    <p class="suave">${pedido.quantidade} questões sobre ${esc(pedido.assunto.trim())}, ${pedido.nivel === "enem" ? "no estilo ENEM" : `nível ${nivel.toLowerCase()}`}. Cada questão é revisada antes de aparecer, e isso pode levar ${pedido.quantidade === "10" ? "cerca de um minuto" : "uns 20 segundos"}.</p>
    <div class="trilho" aria-hidden="true"><span></span></div>
    <button type="button" class="botao leve" data-cancelar>Cancelar</button>
  </div>`;
}

function telaResponder(bloco) {
  const indice = bloco.ordem[bloco.posicao];
  const questao = bloco.questoes[indice];
  const feitas = respondidas(bloco);
  const total = bloco.ordem.length;

  return `<div class="coluna">
    <div class="progresso">
      <div class="trilho" aria-hidden="true"><span style="--feito:${feitas / total}"></span></div>
      <span>${feitas} de ${total} respondidas</span>
    </div>
    <div class="passos" role="group" aria-label="Ir para a questão">${bloco.ordem.map((item, posicao) => {
    const feita = bloco.respostas[item] != null;
    return `<button type="button" data-ir="${posicao}" class="${feita ? "feita" : ""}"${posicao === bloco.posicao ? ' aria-current="step"' : ""} aria-label="Questão ${posicao + 1}${feita ? ", respondida" : ""}">${posicao + 1}</button>`;
  }).join("")}</div>
    <h1 class="enunciado" id="enunciado" tabindex="-1">${esc(questao.enunciado)}</h1>
    <div class="alternativas" role="radiogroup" aria-labelledby="enunciado">${questao.alternativas.map((texto, i) => `<label class="alternativa">
      <input type="radio" name="alternativa" value="${i}"${bloco.respostas[indice] === i ? " checked" : ""}>
      <span class="letra" aria-hidden="true">${LETRAS[i]}</span><span>${esc(texto)}</span>
    </label>`).join("")}</div>
  </div>`;
}

function rodapeResponder(bloco) {
  const faltam = bloco.ordem.length - respondidas(bloco);
  const respondida = bloco.respostas[bloco.ordem[bloco.posicao]] != null;

  if (confirmar) {
    return `<div>
      <p role="alert">${faltam === 1 ? "Falta 1 questão." : `Faltam ${faltam} questões.`}</p>
      <button type="button" class="botao leve" data-voltar>Voltar</button>
      <button type="button" class="botao" data-corrigir="1">Corrigir assim</button>
    </div>`;
  }

  const ultima = bloco.posicao === bloco.ordem.length - 1;
  return `<div>
    <button type="button" class="botao leve" data-passo="-1"${bloco.posicao ? "" : " disabled"}>Anterior</button>
    ${ultima || !faltam
    ? `<button type="button" class="botao fim" data-corrigir>${icone("check")}Corrigir</button>`
    : `<button type="button" class="botao fim${respondida ? "" : " leve"}" data-passo="1">${respondida ? "Próxima" : "Pular"}</button>`}
  </div>`;
}

function htmlCorrecao(bloco, indice, aberta) {
  const questao = bloco.questoes[indice];
  const marcada = bloco.respostas[indice];
  const certa = marcada === questao.correta;
  const fora = Boolean(bloco.fora[indice]);
  const alternativa = (i) => `${LETRAS[i]}. ${esc(questao.alternativas[i])}`;
  const simbolo = fora ? icone("flag") : certa ? icone("check", "certa") : icone("x", "errada");

  return `<details class="correcao${fora ? " fora" : ""}" data-questao="${indice}"${aberta ? " open" : ""}>
    <summary>${simbolo}<span><span class="sr-only">${fora ? "Fora da nota" : certa ? "Certa" : "Errada"}: </span>${esc(questao.enunciado)}</span>${icone("chevron-down", "seta")}</summary>
    <div>
      <dl>
        ${certa ? "" : `<dt>Você marcou</dt><dd class="errada">${marcada == null ? "Em branco" : alternativa(marcada)}</dd>`}
        <dt>Resposta</dt><dd class="certa">${alternativa(questao.correta)}</dd>
      </dl>
      <p class="explicacao">${esc(questao.explicacao)}</p>
      <div class="links">
        <button type="button" class="ligacao" data-explicar="${indice}">${icone("message-square")}Entender no ExplicAI</button>
        <button type="button" class="ligacao neutra" data-problema="${indice}">${icone("flag")}${fora ? "Voltar a contar na nota" : "Questão com problema"}</button>
      </div>
    </div>
  </details>`;
}

function htmlTentativas(bloco) {
  if (bloco.tentativas.length < 2) {
    return "";
  }

  const ultimas = bloco.tentativas.slice(-6);
  const antes = bloco.tentativas.length - ultimas.length;
  return `<div>
    <p class="rotulo">Tentativas</p>
    <div class="tentativas">${ultimas.map(({ acertos, total }, i) => `<div class="tentativa">
      <b>${Number(acertos)}/${Number(total)}</b><i style="--nota:${total ? (acertos / total) * 100 : 0}%"></i>${antes + i + 1}ª
    </div>`).join("")}</div>
  </div>`;
}

function telaResultado(bloco, abertas) {
  const { acertos, total } = nota(bloco);
  const rever = erradas(bloco);
  const lista = filtro === "todas" ? bloco.ordem : rever;
  const resumo = rever.length > 1 ? `${rever.length} questões para rever.` : rever.length ? "Uma questão para rever." : "Tudo certo neste bloco.";
  const tarefas = bloco.tentativas.at(-1).tarefas
    ? `<a class="botao leve" href="/organizai#lista=${encodeURIComponent(bloco.id)}">${icone("list-todo")}Ver tarefas</a>`
    : `<button type="button" class="botao leve" data-tarefas>${icone("list-todo")}Criar tarefas de revisão</button>`;

  return `<div class="coluna">
    <div>
      <h1 tabindex="-1">Você acertou ${acertos} de ${total}</h1>
      <p class="suave resumo">${resumo}</p>
    </div>
    <div class="acoes">
      ${rever.length ? `<button type="button" class="botao" data-refazer="erradas">${icone("rotate-ccw")}Refazer ${rever.length === 1 ? "a errada" : `as ${rever.length} erradas`}</button>` : ""}
      <button type="button" class="botao${rever.length ? " leve" : ""}" data-refazer="todas">Refazer o bloco</button>
      ${rever.length ? tarefas : ""}
    </div>
    ${htmlTentativas(bloco)}
    <div>
      <div class="cabecalho-lista">
        <h2>Correção</h2>
        <div class="filtros" role="group" aria-label="Filtrar questões">${[["todas", "Todas"], ["erradas", "Erradas"]].map(([valor, texto]) => `<button type="button" data-filtro="${valor}" aria-pressed="${filtro === valor}">${texto}</button>`).join("")}</div>
      </div>
      ${lista.map((indice) => htmlCorrecao(bloco, indice, abertas ? abertas.includes(String(indice)) : indice === rever[0])).join("")
    || '<p class="suave">Nenhuma questão errada.</p>'}
    </div>
  </div>`;
}

// O HTML é refeito a cada mudança: guarda o botão focado para devolver o foco ao equivalente.
function seletorFocado() {
  const foco = document.activeElement;
  const dado = foco?.closest("#rolagem, #rodape, #blocos")
    && [...foco.attributes].find(({ name }) => name.startsWith("data-"));
  return dado ? `[${dado.name}="${CSS.escape(dado.value)}"]` : null;
}

function htmlTela(abertas) {
  if (geracao) {
    return telaGerando();
  }
  if (!atual) {
    return telaGerar();
  }
  return atual.fim ? telaResultado(atual, abertas) : telaResponder(atual);
}

function desenhar(trocouTela = false) {
  const focado = seletorFocado();
  const rolagem = $("#rolagem");
  const rodape = $("#rodape");
  const posicao = rolagem.scrollTop;
  const correcoes = [...rolagem.querySelectorAll(".correcao")];
  const abertas = trocouTela || !correcoes.length
    ? null
    : correcoes.filter((item) => item.open).map((item) => item.dataset.questao);

  desenharBlocos();
  $("#nome").textContent = atual ? atual.nome : "Novo bloco";
  $("#lapis").hidden = !atual;
  rolagem.innerHTML = htmlTela(abertas);
  rodape.hidden = !atual || atual.fim || Boolean(geracao);
  rodape.innerHTML = rodape.hidden ? "" : rodapeResponder(atual);
  // Recarregar a página ou voltar do ExplicAI reabre o mesmo bloco.
  window.history.replaceState(null, "", window.location.pathname + (atual ? `#bloco=${encodeURIComponent(atual.id)}` : ""));

  if (trocouTela) {
    rolagem.scrollTop = 0;
    rolagem.querySelector("h1").focus({ preventScroll: true });
    return;
  }

  rolagem.scrollTop = posicao;
  if (focado && !menu && !editando) {
    document.querySelector(focado)?.focus({ preventScroll: true });
  }
}

/* ---------------- No celular, os blocos ocupam a tela acima da barra ---------------- */

const telaBlocosAberta = () => $("#sidebar").classList.contains("is-open");

function mostrarBlocos(abrir) {
  $("#sidebar").classList.toggle("is-open", abrir);
  $(".principal").inert = abrir;
  $("#abrirBlocos").setAttribute("aria-expanded", String(abrir));

  if (abrir) {
    ($("#blocos .is-active") || $("#blocos button") || $("#novo")).focus();
  }
}

/* ---------------- Geração ---------------- */

function mensagemDeErro({ status, motivo }) {
  if (motivo === "fora-de-estudo") {
    return "O TreinAI só cria blocos sobre conteúdos de estudo. Digite uma matéria ou um tema, como “ciclo da água”.";
  }

  if (motivo === "limite-por-hora") {
    return "Você atingiu o limite de pedidos por hora. Tente de novo em até uma hora; o que você preencheu continua aqui.";
  }

  return {
    401: "Sua sessão expirou. Entre novamente para gerar questões.",
    422: "Não consegui montar questões sobre esse assunto. Tente descrever de outro jeito.",
    429: "O limite gratuito da IA acabou em todos os provedores. Tente de novo mais tarde; o que você preencheu continua aqui.",
  }[status] || "Não foi possível gerar as questões agora. Tente de novo em instantes.";
}

async function chamarFuncao(corpo, sinal) {
  const cabecalhos = { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY };

  if (sessao) {
    const { data } = await window.organizaaiClient.auth.getSession();
    cabecalhos.Authorization = `Bearer ${data.session?.access_token}`;
  }

  const resposta = await fetch(`${SUPABASE_URL}/functions/v1/${CHAT_FUNCTION}`, {
    method: "POST",
    headers: cabecalhos,
    signal: sinal,
    body: JSON.stringify({ guest: !sessao, ...corpo }),
  });

  if (!resposta.ok) {
    const { motivo } = await resposta.json().catch(() => ({}));
    throw Object.assign(new Error(`Erro ${resposta.status}`), { status: resposta.status, motivo });
  }

  return resposta.json();
}

async function pedirQuestoes(sinal) {
  const { questoes } = await chamarFuncao({
    mode: "questoes",
    content: pedido.assunto.trim(),
    quantidade: Number(pedido.quantidade),
    nivel: pedido.nivel,
    instrucoes: pedido.instrucoes.trim(),
  }, sinal);
  const validas = Array.isArray(questoes) ? questoes.filter(questaoValida) : [];

  if (!validas.length) {
    throw new Error("A IA não devolveu questões válidas.");
  }

  return validas;
}

function cancelarGeracao() {
  geracao?.abort();
  geracao = null;
}

async function gerar() {
  const controle = new AbortController();
  const assunto = pedido.assunto.trim();
  const quantidade = Number(pedido.quantidade);
  geracao = controle;
  erroGeracao = "";
  desenhar(true);

  try {
    const questoes = await pedirQuestoes(controle.signal);

    if (geracao !== controle) {
      return;
    }

    atual = novoBloco(assunto[0].toUpperCase() + assunto.slice(1), questoes);
    filtro = "todas";
    pedido.assunto = "";
    pedido.instrucoes = "";
    salvar(atual);

    if (questoes.length < quantidade) {
      avisar(`A IA entregou ${questoes.length} das ${quantidade} questões.`);
    }
  } catch (erro) {
    if (geracao !== controle) {
      return;
    }

    console.warn("Falha ao gerar questões.", erro);
    erroGeracao = erro instanceof TypeError
      ? "Sem conexão com a IA. Verifique sua internet e tente de novo."
      : mensagemDeErro(erro);
  }

  geracao = null;
  desenhar(true);
  // Em tela baixa, o aviso empurra o botão para fora da vista.
  $("#gerar")?.scrollIntoView({ block: "nearest" });
}

/* ---------------- Ligações com ExplicAI e OrganizAI ---------------- */

async function carregarAssuntosDoChat() {
  let titulos = [];

  try {
    if (sessao) {
      const { data } = await window.organizaaiClient
        .from("conversations")
        .select("title")
        .order("updated_at", { ascending: false })
        .limit(10);
      titulos = (data ?? []).map((conversa) => conversa.title);
    } else {
      titulos = JSON.parse(window.localStorage.getItem(CHAVE_CONVERSAS) || "[]")
        .sort((a, b) => String(b?.updated_at).localeCompare(String(a?.updated_at)))
        .map((conversa) => conversa?.title);
    }
  } catch (erro) {
    console.warn("Não foi possível ler os assuntos do chat.", erro);
  }

  const recentes = [...new Set(titulos)]
    .filter((titulo) => typeof titulo === "string" && titulo.trim() && titulo !== TITULO_PADRAO)
    .slice(0, 10);
  const deEstudo = await separarAssuntos(recentes);
  assuntosDoChat = recentes.filter((titulo) => deEstudo.get(titulo) === true).slice(0, 3);

  if ($("#doChat")) {
    $("#doChat").innerHTML = htmlAssuntos();
  }
}

// Só conversas de estudo viram sugestão. Na dúvida (IA fora do ar), o título não aparece.
async function separarAssuntos(titulos) {
  let guardados = [];

  try {
    guardados = Object.entries(JSON.parse(window.localStorage.getItem(CHAVE_ASSUNTOS) || "{}"));
  } catch (erro) {
    console.warn("Não foi possível ler os assuntos guardados.", erro);
  }

  const conhecidos = new Map(guardados.filter(([titulo]) => titulos.includes(titulo)));
  const novos = titulos.filter((titulo) => !conhecidos.has(titulo));

  if (!novos.length) {
    return conhecidos;
  }

  try {
    const { estudo } = await chamarFuncao({
      mode: "assuntos",
      content: novos.map((titulo) => titulo.replace(/\s+/g, " ").trim()).join("\n"),
    });
    novos.forEach((titulo, i) => {
      if (typeof estudo?.[i] === "boolean") {
        conhecidos.set(titulo, estudo[i]);
      }
    });
    window.localStorage.setItem(CHAVE_ASSUNTOS, JSON.stringify(Object.fromEntries(conhecidos)));
  } catch (erro) {
    console.warn("Não foi possível separar os assuntos de estudo.", erro);
  }

  return conhecidos;
}

function explicarNoExplicAI(bloco, indice) {
  const questao = bloco.questoes[indice];
  const marcada = bloco.respostas[indice];
  const citar = (i) => `${LETRAS[i]}) ${questao.alternativas[i]}`;
  const linhas = [
    "Explique passo a passo esta questão e por que as outras alternativas estão erradas.",
    "",
    questao.enunciado,
    ...questao.alternativas.map((texto, i) => `${LETRAS[i]}) ${texto}`),
    "",
    `Resposta certa: ${citar(questao.correta)}`,
    // Dito com todas as letras: só com o gabarito, a IA às vezes dá parabéns por um erro.
    marcada == null ? "Deixei em branco." : marcada === questao.correta ? "Acertei." : `Errei: marquei ${citar(marcada)}`,
  ];

  try {
    window.sessionStorage.setItem(CHAVE_PERGUNTA_PENDENTE, linhas.join("\n").slice(0, 4000));
    window.location.href = "/ia/";
  } catch (erro) {
    console.error("Não foi possível levar a questão ao ExplicAI.", erro);
    avisar("Não foi possível abrir a questão no ExplicAI.");
  }
}

async function criarTarefas(bloco, botao) {
  const temas = [...new Set(erradas(bloco).map((indice) => bloco.questoes[indice].tema))];
  botao.disabled = true;

  try {
    const lista = await garantirLista(bloco.id, bloco.nome, contaDasTarefas());
    const total = await adicionarTarefas(
      temas.map((tema) => ({ titulo: `Rever ${tema}`, prioridade: "nenhuma" })),
      lista?.id,
      contaDasTarefas(),
    );
    const salvo = blocos.find((item) => item.id === bloco.id) ?? bloco;
    salvo.tentativas.at(-1).tarefas = true;
    salvar(salvo);
    desenhar();
    avisar(`${total === 1 ? "1 tarefa criada" : `${total} tarefas criadas`} na lista “${lista?.nome ?? "Minhas tarefas"}”.`);
  } catch (erro) {
    console.error("Não foi possível criar as tarefas.", erro);
    botao.disabled = false;
    avisar("Não foi possível criar as tarefas. Tente de novo.");
  }
}

/* ---------------- Eventos ---------------- */

function abrir(id) {
  cancelarGeracao();
  menu = null;
  confirmar = false;
  erroGeracao = "";
  filtro = "todas";
  atual = blocos.find((bloco) => bloco.id === id) ?? null;
  mostrarBlocos(false);
  desenhar(true);
}

function irPara(posicao) {
  confirmar = false;
  atual.posicao = posicao;
  salvar(atual);
  desenhar(true);
}

// Cada ação responde ao atributo data-* de mesmo nome.
const ACOES = {
  abrir,
  menu: (id) => {
    if (menu?.id === id) {
      fecharMenu();
    } else {
      menu = { id };
      desenharBlocos();
    }
  },
  fechar: fecharMenu,
  confirmar: (id) => {
    menu = { id, excluir: true };
    desenharBlocos();
  },
  renomear: (id) => {
    menu = null;
    editando = id;
    desenharBlocos();
  },
  excluir: (id) => {
    menu = null;
    aplicar(arquivo.excluir(id));
    desenhar();
    ($("#blocos button") || $("#novo")).focus();
    avisar("Bloco excluído.");
  },
  assunto: (texto) => {
    pedido.assunto = texto;
    $("#assunto").value = texto;
    $("#gerar").disabled = false;
  },
  cancelar: () => {
    cancelarGeracao();
    desenhar(true);
  },
  ir: (posicao) => irPara(Number(posicao)),
  passo: (passo) => irPara(atual.posicao + Number(passo)),
  voltar: () => irPara(atual.ordem.findIndex((indice) => atual.respostas[indice] == null)),
  corrigir: (mesmoAssim) => {
    if (!mesmoAssim && respondidas(atual) < atual.ordem.length) {
      confirmar = true;
      desenhar();
      $("[data-voltar]").focus();
      return;
    }
    confirmar = false;
    filtro = "todas";
    corrigir(atual);
    salvar(atual);
    desenhar(true);
  },
  filtro: (valor) => {
    filtro = valor;
    desenhar();
  },
  refazer: (quais) => {
    refazer(atual, quais === "erradas");
    salvar(atual);
    desenhar(true);
  },
  tarefas: (_, botao) => void criarTarefas(atual, botao),
  explicar: (indice) => explicarNoExplicAI(atual, Number(indice)),
  problema: (indice) => {
    if (!alternarProblema(atual, Number(indice))) {
      avisar("O bloco precisa de pelo menos uma questão na nota.");
      return;
    }
    salvar(atual);
    desenhar();
    avisar(atual.fora[indice] ? "A questão saiu da nota." : "A questão voltou para a nota.");
  },
};

function renomearPeloTopo() {
  const nome = $("#nome");
  const bloco = atual;
  const campo = document.createElement("input");
  campo.className = "conversation-edit-input";
  campo.maxLength = TAMANHO_NOME;
  campo.value = bloco.nome;
  campo.autocomplete = "off";
  campo.setAttribute("aria-label", "Nome do bloco");
  nome.replaceWith(campo);
  $("#lapis").hidden = true;
  ligarCampo(campo, (novo) => {
    void renomear(bloco, novo);
    campo.replaceWith(nome);
    desenhar();
  });
}

function aoDigitar({ target: campo }) {
  if (campo.name === "alternativa") {
    confirmar = false;
    atual.respostas[atual.ordem[atual.posicao]] = Number(campo.value);
    salvar(atual);
    desenhar();
    $("[name=alternativa]:checked").focus({ preventScroll: true });
  } else if (Object.hasOwn(pedido, campo.name)) {
    pedido[campo.name] = campo.value;
    $("#gerar").disabled = !pedido.assunto.trim();
  }
}

function ligarEventos() {
  document.addEventListener("click", (evento) => {
    const botao = evento.target.closest("button");
    const acao = botao && Object.keys(ACOES).find((nome) => nome in botao.dataset);

    if (acao) {
      ACOES[acao](botao.dataset[acao], botao);
    } else if (menu && !evento.target.closest(".conversation-menu")) {
      menu = null;
      desenharBlocos();
    }
  });

  $("#novo").addEventListener("click", () => {
    abrir(null);
    $("#assunto").focus();
  });
  $("#lapis").addEventListener("click", renomearPeloTopo);
  $("#abrirBlocos").addEventListener("click", () => mostrarBlocos(!telaBlocosAberta()));
  $("#navTreinar").addEventListener("click", (evento) => {
    evento.preventDefault();
    mostrarBlocos(false);
  });
  $("#rolagem").addEventListener("input", aoDigitar);
  $("#rolagem").addEventListener("submit", (evento) => {
    evento.preventDefault();
    if (pedido.assunto.trim() && !geracao) {
      void gerar();
    }
  });

  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape" && !fecharMenu() && telaBlocosAberta()) {
      mostrarBlocos(false);
      $("#abrirBlocos").focus();
    }
  });

  window.matchMedia(TELA_COMPACTA).addEventListener("change", (evento) => {
    if (!evento.matches && telaBlocosAberta()) {
      mostrarBlocos(false);
    }
  });

  // Outra aba mudou os blocos: acompanha, sem atrapalhar uma edição de nome.
  window.addEventListener("storage", (evento) => {
    if (evento.key !== arquivo.chave || document.activeElement?.matches(".conversation-edit-input")) {
      return;
    }
    blocos = arquivo.ler();
    atual = blocos.find((bloco) => bloco.id === atual?.id) ?? null;
    menu = null;
    desenhar();
  });
}

async function iniciar() {
  const carregando = $("#authLoading");
  const auth = window.OrganizaAuth;

  if (AUTH_ENABLED) {
    try {
      sessao = await auth.requireAuth();
    } catch (erro) {
      console.error("Falha ao validar a sessão.", erro);
      carregando.textContent = "Não foi possível validar sua sessão. Recarregue a página.";
      return;
    }

    if (!sessao) {
      return;
    }
    auth.renderUserMenu(sessao.profile);
  } else {
    auth.renderUserMenu({ nome_completo: "Visitante", email: "Salvo neste navegador" }, { visitante: true });
  }

  arquivo = criarArquivo(sessao?.user.id);
  blocos = arquivo.ler();
  const pedida = /^#bloco=(.+)$/.exec(window.location.hash);
  atual = pedida ? blocos.find((bloco) => encodeURIComponent(bloco.id) === pedida[1]) ?? null : null;
  ligarEventos();
  desenhar();
  carregando.hidden = true;
  // Depende da IA: a página não espera por isso.
  void carregarAssuntosDoChat();
}

void iniciar();
