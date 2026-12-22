import {
  allowedOrigins,
  CONTINUATION_MAX_MS,
  FETCH_TIMEOUT_MS,
  guestAllowed,
  getProviderKey,
  MAX_BODY_BYTES,
  MAX_HISTORY_CHARS,
  MAX_HISTORY_MESSAGES,
  MAX_INPUT_CHARS,
  MAX_SEGMENTS,
  MAX_TOTAL_MS,
  OPENAI_BASE_URLS,
  QUESTIONS_MAX_TOKENS,
  QUOTA_ERROR,
  resolveChain,
  SEGMENT_MAX_OUTPUT_TOKENS,
  SEGMENT_SOFT_TOKEN_RATIO,
  SUBJECTS_MAX_TOKENS,
  TITLE_MAX_TOKENS,
  TOTAL_OUTPUT_TOKENS,
} from "./config.ts";
import { type ChatMessage, mensagensDeContinuacao, trimMessages } from "./contexto.ts";
import { corsHeaders, jsonResponse, sse } from "./http.ts";
import {
  comPrimeiro,
  registrarPulo,
  registrarQueda,
  somarUso,
  streamGemini,
  streamOpenAI,
  type StreamState,
  type Usage,
} from "./leitura.ts";
import { allowsRequest, hashKey } from "./limite.ts";
import { buildGeminiRequest, buildOpenAIRequest, type PromptOptions } from "./pedidos.ts";
import { type Candidate, descansar, ordenar, resumoDoErro, semCota } from "./provedores.ts";
import {
  aprovadas,
  INSTRUCAO_ASSUNTOS,
  INSTRUCAO_QUESTOES,
  INSTRUCAO_REVISAO,
  lerAssuntos,
  lerClassificacao,
  lerPedido,
  lerQuestoes,
  pedidoDeAssuntos,
  pedidoDeQuestoes,
  pedidoDeRevisao,
  type Questao,
  QUESTOES_POR_VEZ,
} from "./questoes.ts";
import {
  approximateTokens,
  ContinuationFilter,
  isLengthFinish,
  SafeBoundaryBuffer,
} from "./segmentos.ts";
import {
  copiaMensagem,
  INSTRUCAO_TITULO,
  limparTitulo,
  pedidoDeTitulo,
  TITULO_PADRAO,
} from "./titulo.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";

type OpenUpstreamResult =
  | { ok: true; texto: AsyncGenerator<string>; state: StreamState; candidate: Candidate }
  | { ok: false; quotaExceeded: boolean; detail: string };

Deno.serve(async (req: Request): Promise<Response> => {
  const cors = corsHeaders(req);
  const respond = (body: unknown, status = 200): Response => jsonResponse(body, status, cors);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (!allowedOrigins().includes(req.headers.get("Origin") ?? "")) {
    return respond({ error: "Origem não permitida." }, 403);
  }

  if (req.method !== "POST") {
    return respond({ error: "Método não permitido." }, 405);
  }

  const chain = resolveChain().filter((candidate) => Boolean(getProviderKey(candidate.provider)));

  if (chain.length === 0) {
    return respond(
      { error: "Nenhum provedor de IA configurado. Defina GROQ_API_KEY, GEMINI_API_KEY ou OPENROUTER_API_KEY nos secrets do Supabase." },
      500,
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  let payload: {
    conversationId?: string;
    content?: string;
    retry?: boolean;
    guest?: boolean;
    needsTitle?: boolean;
    mode?: string;
    quantidade?: number;
    nivel?: string;
    instrucoes?: string;
    history?: Array<{ role?: string; content?: string }>;
  };

  let rawBody: string;

  try {
    rawBody = await req.text();
  } catch {
    return respond({ error: "Requisição inválida." }, 400);
  }

  if (rawBody.length > MAX_BODY_BYTES) {
    return respond({ error: "Requisição muito grande." }, 413);
  }

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return respond({ error: "JSON inválido." }, 400);
  }

  if (!payload || typeof payload !== "object") {
    return respond({ error: "JSON inválido." }, 400);
  }

  const isGuest = payload.guest === true;

  if (isGuest && !guestAllowed()) {
    return respond({ error: "Entre com sua conta para usar a IA.", motivo: "login-necessario" }, 401);
  }

  const content = typeof payload.content === "string" ? payload.content.trim() : "";
  const isRetry = !isGuest && payload.retry === true;
  // TreinAI: devolve um bloco de questões em JSON, sem conversa nem histórico.
  const pedidoQuestoes = payload.mode === "questoes" ? lerPedido(payload) : null;
  // TreinAI: diz quais títulos de conversa, um por linha, são assunto de estudo.
  const assuntos = payload.mode === "assuntos" ? lerAssuntos(content) : null;
  const semConversa = Boolean(pedidoQuestoes || assuntos);

  if (!content) {
    return respond({ error: "Mensagem vazia." }, 400);
  }

  if (content.length > MAX_INPUT_CHARS) {
    return respond({ error: `Mensagem muito longa (máx. ${MAX_INPUT_CHARS} caracteres).` }, 400);
  }

  let supabase: SupabaseClient | null = null;
  let conversationId = "";
  let userId = "";
  let history: ChatMessage[] = [];
  let skipUserInsert = false;
  let shouldGenerateTitle = false;

  if (isGuest && !semConversa) {
    const historico = Array.isArray(payload.history) ? payload.history : [];

    history = historico
      .filter((message) =>
        message
        && (message.role === "user" || message.role === "assistant")
        && typeof message.content === "string"
        && message.content.length <= MAX_HISTORY_CHARS
      )
      .slice(-MAX_HISTORY_MESSAGES)
      .map((message) => ({
        role: message.role as string,
        content: message.content as string,
      }));

    shouldGenerateTitle = payload.needsTitle === true;
  } else if (!isGuest) {
    if (!supabaseUrl || !anonKey) {
      return respond({ error: "Servidor não configurado." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";

    if (!authHeader) {
      return respond({ error: "Não autenticado." }, 401);
    }

    const db = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    supabase = db;

    const { data: userData, error: userError } = await db.auth.getUser();

    if (userError || !userData?.user) {
      return respond({ error: "Sessão inválida." }, 401);
    }

    userId = userData.user.id;
    if (!semConversa) {
      conversationId = typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";

      if (!conversationId) {
        return respond({ error: "conversationId é obrigatório." }, 400);
      }

      const { data: conversation, error: conversationError } = await db
        .from("conversations")
        .select("id, title")
        .eq("id", conversationId)
        .maybeSingle();

      if (conversationError || !conversation) {
        return respond({ error: "Conversa não encontrada." }, 404);
      }

      const { data: historyDesc } = await db
        .from("messages")
        .select("role, content, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(MAX_HISTORY_MESSAGES);

      history = (historyDesc ?? []).slice().reverse();
      const lastMessage = history[history.length - 1];
      skipUserInsert = isRetry && lastMessage?.role === "user" && lastMessage.content === content;

      shouldGenerateTitle = conversation.title === TITULO_PADRAO;

      if (!skipUserInsert) {
        const { error: insertUserError } = await db.from("messages").insert({
          conversation_id: conversationId,
          role: "user",
          content,
        });

        if (insertUserError) {
          return respond({ error: "Não foi possível salvar a mensagem." }, 500);
        }
      }
    }
  }

  const forwardedFor = req.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim()
    || req.headers.get("x-real-ip")
    || "unknown";
  const rateKey = isGuest
    ? `guest:${await hashKey(clientIp)}`
    : `user:${userId}`;

  if (!supabaseUrl || !serviceKey) {
    return respond({ error: "Servidor não configurado." }, 500);
  }

  if (!await allowsRequest(supabaseUrl, serviceKey, rateKey)) {
    return respond(
      { error: "Limite de pedidos por hora atingido. Tente novamente mais tarde.", motivo: "limite-por-hora" },
      429,
    );
  }

  const pending: ChatMessage[] = history.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  if (isGuest || !skipUserInsert) {
    pending.push({ role: "user", content });
  }

  const messages = trimMessages(pending, MAX_HISTORY_CHARS);
  const firstUserMessage = pending.find((message) => message.role === "user")?.content ?? content;

  const startedAt = Date.now();
  const streamDeadline = startedAt + CONTINUATION_MAX_MS;

  // Para as consultas à IA quando o aluno para a resposta ou sai da página.
  // No chat, quem avisa é o cancel() do streaming; no TreinAI, o fim da conexão.
  const encerrar = new AbortController();
  const cancelado = () => encerrar.signal.aborted;

  if (semConversa) {
    req.signal?.addEventListener("abort", () => encerrar.abort(), { once: true });
  }

  // Tokens de cada consulta que começou a responder, para os logs do pedido.
  const usos: Usage[] = [];
  const resumoDoUso = () => {
    const total = usos.reduce(somarUso, {});

    return {
      calls: usos.length,
      promptTokens: total.promptTokens ?? null,
      completionTokens: total.completionTokens ?? null,
      thoughtTokens: total.thoughtTokens ?? null,
      totalTokens: total.totalTokens ?? null,
    };
  };

  // Abre a resposta no primeiro provedor que começar a escrever. Limite, erro ou resposta
  // vazia passam para o próximo, com as mesmas mensagens.
  const openUpstream = async (
    requestMessages: ChatMessage[],
    deadline: number,
    { maxTokens, options }: { maxTokens?: number; options?: PromptOptions } = {},
  ): Promise<OpenUpstreamResult> => {
    let lastDetail = "";
    let quotaExceeded = false;

    for (const candidate of ordenar(chain)) {
      if (cancelado()) {
        lastDetail = "Pedido cancelado.";
        break;
      }

      if (Date.now() > deadline) {
        lastDetail = "Tempo total excedido ao consultar a IA.";
        break;
      }

      const key = getProviderKey(candidate.provider);

      if (!key) {
        continue;
      }

      const requestController = new AbortController();
      const timer = setTimeout(() => requestController.abort(), FETCH_TIMEOUT_MS);

      let attempt: Response;

      try {
        if (candidate.provider === "gemini") {
          const geminiUrl =
            `https://generativelanguage.googleapis.com/v1beta/models/${candidate.model}:streamGenerateContent?alt=sse`;

          attempt = await fetch(geminiUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body: buildGeminiRequest(requestMessages, maxTokens, options),
            signal: AbortSignal.any([requestController.signal, encerrar.signal]),
          });
        } else {
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          };

          if (candidate.provider === "openrouter") {
            const siteUrl = Deno.env.get("OPENROUTER_SITE_URL");
            const appName = Deno.env.get("OPENROUTER_APP_NAME");
            if (siteUrl) {
              headers["HTTP-Referer"] = siteUrl;
            }
            if (appName) {
              headers["X-Title"] = appName;
            }
          }

          attempt = await fetch(OPENAI_BASE_URLS[candidate.provider], {
            method: "POST",
            headers,
            body: buildOpenAIRequest(
              candidate.provider,
              candidate.model,
              requestMessages,
              maxTokens,
              options,
            ),
            signal: AbortSignal.any([requestController.signal, encerrar.signal]),
          });
        }
      } catch (error) {
        clearTimeout(timer);

        if (cancelado()) {
          lastDetail = "Pedido cancelado.";
          break;
        }

        lastDetail = `${candidate.provider}:${candidate.model} indisponível (${String(error)}).`;
        registrarPulo(
          candidate,
          requestController.signal.aborted ? "demorou" : "sem-conexao",
          null,
          String(error),
        );
        descansar(candidate, 500);
        continue;
      }

      clearTimeout(timer);

      if (!attempt.ok || !attempt.body) {
        lastDetail = await attempt.text().catch(() => "");
        registrarPulo(candidate, "erro", attempt.status, resumoDoErro(lastDetail));
        descansar(candidate, attempt.status, attempt.headers, lastDetail);
        quotaExceeded ||= semCota(attempt.status);
        continue;
      }

      const state: StreamState = {};
      const usage: Usage = {};
      const ler = candidate.provider === "gemini" ? streamGemini : streamOpenAI;
      const iterator = ler(attempt.body, usage, state);

      try {
        const primeiro = await iterator.next();

        if (!primeiro.done) {
          usos.push(usage);
          return { ok: true, texto: comPrimeiro(primeiro.value, iterator), state, candidate };
        }

        lastDetail = `${candidate.provider}:${candidate.model} respondeu vazio.`;
        registrarPulo(candidate, "vazio", null);
      } catch (error) {
        lastDetail = String(error);

        if (cancelado()) {
          break;
        }

        quotaExceeded ||= semCota(registrarQueda(candidate, error));
      }
    }

    return { ok: false, quotaExceeded, detail: lastDetail };
  };

  // Pergunta avulsa, com a resposta inteira de uma vez (título e questões).
  // Se o provedor cair no meio, o pedido recomeça no próximo.
  const askText = async (question: string, maxTokens: number, options: PromptOptions): Promise<string> => {
    for (let tentativa = 1; ; tentativa += 1) {
      const request = await openUpstream([{ role: "user", content: question }], streamDeadline, { maxTokens, options });

      if (!request.ok) {
        throw new Error(request.quotaExceeded ? QUOTA_ERROR : request.detail.slice(0, 300));
      }

      let raw = "";

      try {
        for await (const delta of request.texto) {
          raw += delta;
        }

        return raw;
      } catch (error) {
        if (cancelado()) {
          throw error;
        }

        const status = registrarQueda(request.candidate, error);

        if (tentativa >= chain.length) {
          throw semCota(status) ? new Error(QUOTA_ERROR) : error;
        }
      }
    }
  };

  const classificar = async (textos: string[]) =>
    lerClassificacao(
      await askText(pedidoDeAssuntos(textos), SUBJECTS_MAX_TOKENS, { system: INSTRUCAO_ASSUNTOS, temperature: 0 }),
      textos.length,
    );

  const falhaDaIA = (falha: string): Response =>
    falha === QUOTA_ERROR
      ? respond({ error: "Limite de uso da IA atingido. Tente novamente mais tarde." }, 429)
      : respond({ error: "Não consegui falar com a IA agora. Tente novamente em instantes." }, 502);

  if (assuntos) {
    try {
      return respond({ estudo: await classificar(assuntos) });
    } catch (error) {
      const falha = error instanceof Error ? error.message : String(error);
      console.error("Erro ao classificar assuntos:", falha);
      return falhaDaIA(falha);
    }
  }

  if (pedidoQuestoes) {
    const questoes: Questao[] = [];
    let falha = "";

    // Sem a confirmação de que é assunto de estudo, nenhum bloco é criado.
    try {
      const [estudo] = await classificar([pedidoQuestoes.assunto]);

      if (estudo === false) {
        return respond({ error: "O TreinAI só cria blocos sobre conteúdos de estudo.", motivo: "fora-de-estudo" }, 422);
      }

      if (estudo === null) {
        throw new Error("Classificação do assunto ilegível.");
      }
    } catch (error) {
      falha = error instanceof Error ? error.message : String(error);
      console.error("Erro ao conferir o assunto:", falha);
      return falhaDaIA(falha);
    }

    // Duas voltas a mais do que o necessário, para repor questões recusadas na conferência e na revisão.
    const voltas = Math.ceil(pedidoQuestoes.quantidade / QUESTOES_POR_VEZ) + 2;
    let recusadas = 0;

    for (
      let volta = 0;
      volta < voltas && questoes.length < pedidoQuestoes.quantidade && !cancelado();
      volta += 1
    ) {
      const faltam = Math.min(QUESTOES_POR_VEZ, pedidoQuestoes.quantidade - questoes.length);

      try {
        const raw = await askText(
          pedidoDeQuestoes(pedidoQuestoes, faltam, questoes),
          QUESTIONS_MAX_TOKENS,
          { system: INSTRUCAO_QUESTOES, temperature: 0.5, effort: "medium" },
        );
        const novas = lerQuestoes(raw, questoes).slice(0, faltam);

        if (novas.length > 0) {
          // Sem revisão a questão não é entregue: se esta consulta falhar, o lote é descartado.
          const revisao = await askText(
            pedidoDeRevisao(novas),
            QUESTIONS_MAX_TOKENS,
            { system: INSTRUCAO_REVISAO, temperature: 0.1, effort: "medium" },
          );
          const boas = aprovadas(revisao, novas);
          recusadas += novas.length - boas.length;
          questoes.push(...boas);
        }
      } catch (error) {
        falha = error instanceof Error ? error.message : String(error);
        console.error("Erro ao gerar questões:", falha);

        if (falha === QUOTA_ERROR) {
          break;
        }
      }
    }

    console.log(JSON.stringify({
      event: "ai_questions",
      requested: pedidoQuestoes.quantidade,
      delivered: questoes.length,
      rejected: recusadas,
      cancelled: cancelado(),
      ...resumoDoUso(),
      durationMs: Date.now() - startedAt,
    }));

    if (questoes.length > 0) {
      return respond({ questoes });
    }

    return falha
      ? falhaDaIA(falha)
      : respond({ error: "Não consegui montar questões sobre esse assunto." }, 422);
  }

  // Pede o título à IA; se ele copiar a mensagem, tenta mais uma vez.
  const generateTitle = async (): Promise<string> => {
    for (const reforco of [false, true]) {
      const title = limparTitulo(
        await askText(
          pedidoDeTitulo(firstUserMessage, reforco),
          TITLE_MAX_TOKENS,
          { system: INSTRUCAO_TITULO, temperature: 0.2 },
        ),
      );

      if (title && !copiaMensagem(title, firstUserMessage)) {
        return title;
      }
    }

    return "";
  };

  const initial = await openUpstream(messages, Math.min(streamDeadline, startedAt + MAX_TOTAL_MS));

  if (!initial.ok) {
    if (initial.quotaExceeded) {
      return respond(
        { error: "Limite de uso da IA atingido em todos os provedores. Tente novamente mais tarde." },
        429,
      );
    }

    console.error("Erro ao abrir upstream:", initial.detail.slice(0, 300));

    return respond(
      { error: "Não consegui falar com a IA agora. Tente novamente em instantes." },
      502,
    );
  }

  let current = initial;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const startedStream = Date.now();
      // Depois que o aluno para, nada mais é enviado.
      const enviar = (bytes: Uint8Array) => {
        if (!cancelado()) {
          controller.enqueue(bytes);
        }
      };
      let generatedAll = "";
      let nextPrefix = "";
      let segmentsSaved = 0;
      let truncated = false;
      let truncationReason = "";

      // Roda junto com a resposta, para o título aparecer logo após a primeira mensagem.
      // Nunca rejeita: uma falha aqui não pode interromper a resposta.
      const sendTitle = async (): Promise<void> => {
        try {
          const title = await generateTitle();

          if (title && !isGuest && supabase) {
            // Não troca um título que o aluno tenha escrito enquanto a resposta chegava.
            const { error: titleError } = await supabase
              .from("conversations")
              .update({ title })
              .eq("id", conversationId)
              .eq("title", TITULO_PADRAO);

            if (titleError) {
              console.error("Erro ao salvar título:", titleError.message);
            }
          }

          enviar(encoder.encode(sse(title ? { title } : { titleFail: "invalid" })));
        } catch (error) {
          console.error("Erro ao gerar título:", error);
        }
      };
      const titleTask = shouldGenerateTitle ? sendTitle() : Promise.resolve();

      try {
        for (let segmentIndex = 0; segmentIndex < MAX_SEGMENTS; segmentIndex += 1) {
          const { state, texto } = current;
          const filter = new ContinuationFilter();
          const boundaries = new SafeBoundaryBuffer();
          const prefix = nextPrefix;
          nextPrefix = "";
          let segmentGenerated = "";
          let segmentVisible = prefix;
          let guardStopped = false;
          let caiu = false;

          enviar(encoder.encode(sse({ segment_start: segmentIndex, prefix })));

          try {
            for await (const delta of texto) {
              const filtered = filter.push(delta);

              if (!filtered) {
                continue;
              }

              generatedAll += filtered;
              segmentGenerated += filtered;
              const out = boundaries.push(filtered);

              if (out.emitted) {
                segmentVisible += out.emitted;
                enviar(encoder.encode(sse({ delta: out.emitted })));
              }

              if (
                !guardStopped
                && out.boundary
                && approximateTokens(segmentGenerated)
                  >= Math.floor(SEGMENT_MAX_OUTPUT_TOKENS * SEGMENT_SOFT_TOKEN_RATIO)
              ) {
                guardStopped = true;
                break;
              }
            }
          } catch (error) {
            if (!cancelado()) {
              // O provedor parou no meio: o próximo continua deste ponto.
              caiu = true;
              registrarQueda(current.candidate, error);
            }
          }

          const tail = filter.finish();

          if (tail) {
            generatedAll += tail;
            segmentGenerated += tail;
            const out = boundaries.push(tail);

            if (out.emitted) {
              segmentVisible += out.emitted;
              enviar(encoder.encode(sse({ delta: out.emitted })));
            }
          }

          const likelyCut = !state.finishReason
            && approximateTokens(segmentGenerated) >= Math.floor(SEGMENT_MAX_OUTPUT_TOKENS * 0.95);
          const limitReached = isLengthFinish(state.finishReason) || likelyCut;
          const markerFound = filter.markerFound;
          let shouldContinue = !cancelado() && (caiu || markerFound || limitReached || guardStopped);

          if (!caiu && !segmentVisible.trim() && !boundaries.pendingText.trim()) {
            shouldContinue = false;
          }

          const totalLimitReached = approximateTokens(generatedAll) >= TOTAL_OUTPUT_TOKENS;
          const timeLimitReached = Date.now() >= streamDeadline;
          const segmentLimitReached = segmentIndex + 1 >= MAX_SEGMENTS;

          if (shouldContinue && (totalLimitReached || timeLimitReached || segmentLimitReached)) {
            truncated = true;
            truncationReason = totalLimitReached
              ? "total_tokens"
              : timeLimitReached
                ? "time"
                : "segments";
            shouldContinue = false;
          }

          const flushPending = !shouldContinue || markerFound;

          if (caiu && shouldContinue) {
            // A frase cortada é descartada, e o próximo provedor a reescreve.
            const cortada = boundaries.takePending();
            generatedAll = generatedAll.slice(0, generatedAll.length - cortada.length);
          } else if (flushPending) {
            const pending = boundaries.takePending();

            if (pending) {
              segmentVisible += pending;
              enviar(encoder.encode(sse({ delta: pending })));
            }
          } else {
            nextPrefix = boundaries.takePending();
          }

          const contentToSave = segmentVisible.trim();

          if (contentToSave) {
            if (!isGuest && supabase) {
              const { error: insertAssistantError } = await supabase.from("messages").insert({
                conversation_id: conversationId,
                role: "assistant",
                content: contentToSave,
              });

              if (insertAssistantError) {
                console.error("Erro ao salvar resposta da IA:", insertAssistantError.message);
              }
            }

            segmentsSaved += 1;
          }

          enviar(encoder.encode(sse({
            segment_end: segmentIndex,
            reason: state.finishReason ?? (guardStopped ? "soft_limit" : "stop"),
            continue: shouldContinue,
          })));

          if (!shouldContinue) {
            break;
          }

          const next = await openUpstream(
            generatedAll.trim() ? mensagensDeContinuacao(messages, generatedAll, MAX_HISTORY_CHARS) : messages,
            streamDeadline,
          );

          if (!next.ok) {
            enviar(encoder.encode(sse({
              error: next.quotaExceeded
                ? "Limite de uso da IA atingido ao continuar a resposta."
                : "Erro ao continuar a resposta.",
            })));
            break;
          }

          current = next;
        }

        if (truncated) {
          enviar(encoder.encode(sse({ truncated: true, reason: truncationReason })));
        }

        await titleTask;
        enviar(encoder.encode("data: [DONE]\n\n"));
      } catch (error) {
        console.error("Erro no streaming:", error);
        try {
          enviar(encoder.encode(sse({ error: "Erro ao gerar a resposta." })));
        } catch {
          // ignore
        }
      } finally {
        console.log(JSON.stringify({
          event: "ai_usage",
          provider: current.candidate.provider,
          model: current.candidate.model,
          ...resumoDoUso(),
          outputChars: generatedAll.length,
          segments: segmentsSaved,
          truncated,
          truncationReason: truncated ? truncationReason : null,
          cancelled: cancelado(),
          durationMs: Date.now() - startedStream,
        }));

        try {
          controller.close();
        } catch {
          // ignore
        }
      }
    },
    // O aluno parou a resposta ou fechou a página: as consultas à IA param junto.
    cancel() {
      encerrar.abort();
    },
  });

  return new Response(stream, {
    headers: {
      ...cors,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
});
