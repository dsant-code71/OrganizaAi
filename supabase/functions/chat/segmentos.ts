// Respostas longas em partes: onde cortar sem quebrar frase, lista ou bloco de código.
// Sem dependências do Deno, para ser testado com `npm test`.

export const CONTINUATION_MARKER = "[[CONTINUE]]";

export type Boundary = { index: number; fenceOpen: boolean };

export function isLengthFinish(reason?: string): boolean {
  if (!reason) {
    return false;
  }

  const normalized = reason.toLowerCase();
  return normalized === "length" || normalized === "max_tokens" || normalized === "max tokens";
}

export function approximateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export class ContinuationFilter {
  private buffer = "";
  markerFound = false;

  push(chunk: string): string {
    this.buffer += chunk;

    if (this.buffer.includes(CONTINUATION_MARKER)) {
      this.markerFound = true;
    }

    this.buffer = this.buffer.split(CONTINUATION_MARKER).join("");
    const keep = CONTINUATION_MARKER.length - 1;

    if (this.buffer.length <= keep) {
      return "";
    }

    const text = this.buffer.slice(0, this.buffer.length - keep);
    this.buffer = this.buffer.slice(-keep);
    return text;
  }

  finish(): string {
    if (this.buffer.includes(CONTINUATION_MARKER)) {
      this.markerFound = true;
    }

    const text = this.buffer.split(CONTINUATION_MARKER).join("");
    this.buffer = "";
    return text;
  }
}

export function findLastSafeBoundary(text: string, initialFenceOpen: boolean): Boundary | null {
  let fenceOpen = initialFenceOpen;
  let last: Boundary | null = null;
  let offset = 0;
  const lines = text.split("\n");

  for (const line of lines) {
    const lineStart = offset;
    const lineEnd = lineStart + line.length;
    const trimmedStart = line.trimStart();
    const isFence = trimmedStart.startsWith("```");

    if (isFence) {
      fenceOpen = !fenceOpen;
      if (!fenceOpen && lineEnd > 0) {
        last = { index: Math.min(text.length, lineEnd + 1), fenceOpen: false };
      }
    } else if (!fenceOpen) {
      if (line.trim() === "") {
        if (lineEnd > 0) {
          last = { index: Math.min(text.length, lineEnd + 1), fenceOpen: false };
        }
      } else if (/^(#{1,6}\s|([-*+]|\d+[.)])\s|\|)/.test(trimmedStart)) {
        if (lineStart > 0) {
          last = { index: lineStart, fenceOpen: false };
        }
      } else {
        const sentence = /[.!?…](?:["')\]]|\*|_)*(?=\s|$)/g;
        let match: RegExpExecArray | null;

        while ((match = sentence.exec(line)) !== null) {
          const index = lineStart + match.index + match[0].length;
          if (index > 0) {
            last = { index: Math.min(text.length, index), fenceOpen: false };
          }
        }
      }
    }

    offset = lineEnd + 1;
  }

  return last;
}

export class SafeBoundaryBuffer {
  private pending = "";
  private fenceOpen = false;

  push(text: string): { emitted: string; boundary: boolean } {
    if (!text) {
      return { emitted: "", boundary: false };
    }

    this.pending += text;
    const boundary = findLastSafeBoundary(this.pending, this.fenceOpen);

    if (!boundary || boundary.index <= 0) {
      return { emitted: "", boundary: false };
    }

    const emitted = this.pending.slice(0, boundary.index);
    this.pending = this.pending.slice(boundary.index);
    this.fenceOpen = boundary.fenceOpen;
    return { emitted, boundary: true };
  }

  get pendingText(): string {
    return this.pending;
  }

  takePending(): string {
    const text = this.pending;
    this.pending = "";
    this.fenceOpen = false;
    return text;
  }
}
