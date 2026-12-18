// Cadeia de provedores de IA: quais modelos usar e qual vem primeiro quando um limite acaba.
// Sem dependências do Deno, para ser testado com `npm test`.

export type Provider = "gemini" | "groq" | "openrouter";
export type Candidate = { provider: Provider; model: string };

const VALID_PROVIDERS = new Set<string>(["gemini", "groq", "openrouter"]);

// No Groq e no Gemini, o uso é gratuito enquanto a conta não tiver cobrança ativada.
export const DEFAULT_CHAIN: Candidate[] = [
  { provider: "groq", model: "openai/gpt-oss-120b" },
  { provider: "groq", model: "qwen/qwen3.8-27b" },
  { provider: "groq", model: "openai/gpt-oss-20b" },
  { provider: "gemini", model: "gemini-3.8-flash" },
  { provider: "gemini", model: "gemini-3.5-flash-lite" },
  { provider: "openrouter", model: "openrouter/free" },
];

// O OpenRouter também vende modelos pagos: só passam os marcados como gratuitos.
function gratuito({ provider, model }: Candidate): boolean {
  return provider !== "openrouter" || model === "openrouter/free" || model.endsWith(":free");
}

export function parseChain(raw: string): Candidate[] {
  return raw.split(",").flatMap((part) => {
    const separator = part.indexOf(":");
    const candidate = {
      provider: part.slice(0, Math.max(separator, 0)).trim().toLowerCase() as Provider,
      model: part.slice(separator + 1).trim(),
    };

    return VALID_PROVIDERS.has(candidate.provider) && candidate.model && gratuito(candidate) ? [candidate] : [];
  });
}

export class ErroProvedor extends Error {
  status: number;

  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

// Erro que chega dentro do streaming, depois de um status 200.
export function erroDoStream(erro: unknown): ErroProvedor {
  const { code, status, message } = (typeof erro === "object" && erro !== null ? erro : { message: erro }) as
    Record<string, unknown>;
  const texto = `${code ?? ""} ${status ?? ""} ${message ?? ""}`.trim();
  const numero = Number(code);

  return new ErroProvedor(
    numero >= 400 ? numero : /rate.?limit|quota|exhausted/i.test(texto) ? 429 : 500,
    texto.slice(0, 300),
  );
}

export const semCota = (status: number): boolean => status === 429 || status === 402;

// Só a mensagem do provedor: o corpo inteiro do erro pode trazer trechos da conversa.
export function resumoDoErro(detalhe: string): string {
  try {
    const lido = JSON.parse(detalhe);
    const { error } = Array.isArray(lido) ? lido[0] : lido;
    return String(error?.message ?? error?.status ?? error?.code ?? "");
  } catch {
    return detalhe;
  }
}

// Até quando cada modelo fica no fim da fila. Vale enquanto esta instância da função viver.
export const descansos = new Map<string, number>();

const chaveDe = ({ provider, model }: Candidate): string => `${provider}:${model}`;
const MAX_DESCANSO = 3600;

export function descansar(candidate: Candidate, status: number, headers?: Headers, detalhe = ""): void {
  let segundos = 30;

  if (semCota(status)) {
    const reset = Number(headers?.get("x-ratelimit-reset"));
    segundos = Number(headers?.get("retry-after"))
      || Number(/"retryDelay"\s*:\s*"([\d.]+)s"/.exec(detalhe)?.[1])
      || (reset > Date.now() ? (reset - Date.now()) / 1000 : 60);
  } else if (status === 400 || status === 413) {
    // O problema é deste pedido, não do modelo.
    return;
  } else if (status === 401 || status === 403 || status === 404) {
    segundos = 600;
  }

  descansos.set(chaveDe(candidate), Date.now() + Math.min(Math.max(segundos, 1), MAX_DESCANSO) * 1000);
}

// Quem está sem cota vai para o fim, mas não sai: pode ser o único que resta.
export function ordenar(chain: Candidate[]): Candidate[] {
  const agora = Date.now();
  const descansando = (candidate: Candidate) => (descansos.get(chaveDe(candidate)) ?? 0) > agora;

  return [
    ...chain.filter((candidate) => !descansando(candidate)),
    ...chain.filter(descansando),
  ];
}
