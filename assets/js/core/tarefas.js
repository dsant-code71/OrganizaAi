// Criação de listas e tarefas do OrganizAI a partir dos outros módulos (ExplicAI e TreinAI).
// conta: null no modo visitante ou { cliente, usuarioId } com login.

// Mesmas chaves usadas por assets/js/todo/todolist.js e assets/js/todo/listas.js.
const CHAVE_TAREFAS = "organizaai.tarefas.visitante.v1";
const CHAVE_LISTAS = "organizaai.listas.visitante.v1";
const TAMANHO_NOME = 60;

export function gerarIdLocal() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

function nomeDeLista(titulo) {
  return titulo.slice(0, TAMANHO_NOME).trim();
}

function lerListasLocais() {
  try {
    const dados = JSON.parse(window.localStorage.getItem(CHAVE_LISTAS) || "[]");
    return Array.isArray(dados) ? dados : [];
  } catch {
    return [];
  }
}

// Cada conversa ou bloco de questões tem uma lista própria no OrganizAI, com o mesmo id.
// Devolve null quando o banco ainda não tem listas (migration 0005).
export async function garantirLista(id, titulo, conta) {
  const nome = nomeDeLista(titulo);

  if (!conta) {
    const listas = lerListasLocais();
    const existente = listas.find((lista) => lista?.id === id);

    if (existente) {
      return existente;
    }

    const nova = { id, nome };
    window.localStorage.setItem(CHAVE_LISTAS, JSON.stringify([...listas, nova]));
    return nova;
  }

  const { data, error } = await conta.cliente
    .from("task_lists")
    .select("id, nome")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    if (["42P01", "PGRST205"].includes(error.code)) {
      return null;
    }
    throw error;
  }

  if (data) {
    return data;
  }

  const { error: erroInsert } = await conta.cliente
    .from("task_lists")
    .insert({ id, user_id: conta.usuarioId, nome });

  if (erroInsert) {
    throw erroInsert;
  }

  return { id, nome };
}

// A lista acompanha o nome da conversa ou do bloco até o aluno dar outro nome a ela.
export async function renomearLista(id, tituloAnterior, titulo, conta) {
  const anterior = nomeDeLista(tituloAnterior);
  const nome = nomeDeLista(titulo);

  try {
    if (!conta) {
      const listas = lerListasLocais();
      const lista = listas.find((item) => item?.id === id && item.nome === anterior);

      if (lista) {
        lista.nome = nome;
        window.localStorage.setItem(CHAVE_LISTAS, JSON.stringify(listas));
      }
      return;
    }

    const { error } = await conta.cliente
      .from("task_lists")
      .update({ nome })
      .eq("id", id)
      .eq("nome", anterior);

    if (error && !["42P01", "PGRST205"].includes(error.code)) {
      throw error;
    }
  } catch (erro) {
    console.error("Não foi possível atualizar o nome da lista.", erro);
  }
}

export async function adicionarTarefas(itens, listaId, conta) {
  if (!itens.length) {
    return 0;
  }

  if (!conta) {
    let lista = [];

    try {
      const bruto = window.localStorage.getItem(CHAVE_TAREFAS);
      const dados = bruto ? JSON.parse(bruto) : [];

      if (Array.isArray(dados)) {
        lista = dados.filter((item) => item && typeof item === "object");
      }
    } catch {
      lista = [];
    }

    let ordem = lista.reduce((maior, item) => Math.max(maior, Number(item?.ordem) || 0), 0);
    const base = Date.now();

    for (const item of itens) {
      ordem += 1;
      lista.push({
        id: gerarIdLocal(),
        texto: item.titulo,
        concluida: false,
        prioridade: item.prioridade,
        ordem,
        criadoEm: base + ordem,
        listaId,
      });
    }

    window.localStorage.setItem(CHAVE_TAREFAS, JSON.stringify(lista));
    return itens.length;
  }

  const { data: topo, error: erroTopo } = await conta.cliente
    .from("tasks")
    .select("ordem")
    .order("ordem", { ascending: false })
    .limit(1);

  if (erroTopo) {
    throw erroTopo;
  }

  const maior = topo?.[0] ? Number(topo[0].ordem) : 0;
  const registros = itens.map((item, indice) => ({
    user_id: conta.usuarioId,
    texto: item.titulo,
    concluida: false,
    prioridade: item.prioridade === "média" ? "media" : item.prioridade,
    ordem: (isFinite(maior) ? maior : 0) + indice + 1,
    ...(listaId ? { list_id: listaId } : {}),
  }));

  const { error: erroInsert } = await conta.cliente.from("tasks").insert(registros);

  if (erroInsert) {
    throw erroInsert;
  }

  return registros.length;
}
