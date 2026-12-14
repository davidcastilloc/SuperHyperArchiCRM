import type { LlmToolCall } from '@shac/mod-ai-agents';

const TAGGED_FENCE_RE = /```(?:js|javascript|ts|typescript)\s*\r?\n([\s\S]*?)```/i;
const GENERIC_FENCE_RE = /```\s*\r?\n([\s\S]*?)```/;
const EXEC_EXPR_RE = /^(?:async\s+)?(?:\([^)]*\)\s*=>|[a-zA-Z_$][\w$]*\s*=>|function\b)/;
const BARE_CODEMODE_STMT_RE = /^(?:return\s+)?(?:await\s+)?codemode\.[a-zA-Z0-9_]+\s*\(/;
const COMMENT_PREFIX_RE = /^(?:\s*(?:\/\/[^\r\n]*|\/\*[\s\S]*?\*\/))*\s*/;

export const PURE_GREETING_RE =
  /^(?:¡?\s*)?(?:hola|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches|buenas|hey|hi|hello|saludos|qu[eé]\s+tal|good\s+(?:morning|afternoon|evening))[\s!.,¿?]*$/i;

const EN_HINT_RE = /\b(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|what|how|show|list|create|update|open|go\s+to|find|search|top|best|sales|customers|orders|products|inventory)\b/i;
const ES_HINT_RE = /[áéíóúñ¿¡]|\b(?:hola|cuales|cuáles|donde|dónde|llévame|llevame|ir\s+a|abre|abrir|crea|crear|muestra|lista|productos|ventas|clientes|ordenes|órdenes|mas\s+vendidos|más\s+vendidos|correo|cotizacion|cotización)\b/i;

/** Returns true only for pure small-talk greetings (never operational queries or writes). */
export function isPureGreeting(prompt: string): boolean {
  return PURE_GREETING_RE.test(prompt.trim());
}

/** Deterministic localized greeting for pure small-talk turns (zero LLM calls). */
export function buildPureGreetingReply(prompt: string, displayName: string, routePath: string): string {
  const safeName = displayName.trim() || 'Clippy Operativo';
  if (detectStaffPromptLang(prompt) === 'en') {
    return `Hi! I'm ${safeName} (at ${routePath}). How can I help you today with customers, catalog, sales, or navigation?`;
  }
  return `¡Hola! Soy ${safeName} (en ${routePath}). ¿En qué te ayudo hoy con tus clientes, catálogo, ventas o navegación?`;
}

/** Infers Spanish vs English from the staff user prompt for non-LLM operational fallbacks. */
export function detectStaffPromptLang(prompt: string): 'es' | 'en' {
  if (ES_HINT_RE.test(prompt)) return 'es';
  if (EN_HINT_RE.test(prompt)) return 'en';
  return 'es';
}

/** Normalizes a fenced or inline codemode expression into an executable async arrow function. */
export function normalizeCodemodeCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const codeStart = trimmed.replace(COMMENT_PREFIX_RE, '');
  if (EXEC_EXPR_RE.test(codeStart)) return trimmed;
  if (!BARE_CODEMODE_STMT_RE.test(codeStart)) return null;
  const body = codeStart.replace(/;+\s*$/, '');
  return body.startsWith('return ') ? `async () => { ${body}; }` : `async () => await ${body.replace(/^await\s+/, '')}`;
}

function buildDirectToolSnippet(call: LlmToolCall, exposedToolNames?: readonly string[]): string | null {
  const sanitized = call.name.trim().replace(/[^a-zA-Z0-9_]/g, '_');
  const candidate = sanitized === 'navigate' ? 'ui_navigate' : sanitized;
  if (exposedToolNames && !exposedToolNames.includes(candidate)) return null;
  let argsLiteral = '{}';
  const rawArgs = call.argumentsJson.trim();
  if (rawArgs) {
    try {
      argsLiteral = JSON.stringify(JSON.parse(rawArgs) ?? {});
    } catch {
      return null;
    }
  }
  return `async () => await codemode.${candidate}(${argsLiteral})`;
}

/** Extracts an executable async arrow function from `codemode`, direct tool calls, or fenced JS/TS blocks. */
export function extractCodemodeSnippet(
  llmText: string,
  toolCalls?: readonly LlmToolCall[],
  exposedToolNames?: readonly string[],
): string | null {
  for (const call of toolCalls ?? []) {
    if (call.name === 'codemode') {
      try {
        const parsed = JSON.parse(call.argumentsJson) as unknown;
        if (typeof parsed === 'string' && parsed.trim()) return normalizeCodemodeCode(parsed) ?? parsed.trim();
        if (typeof parsed === 'object' && parsed !== null) {
          const raw = (parsed as Record<string, unknown>).code ?? (parsed as Record<string, unknown>).script;
          if (typeof raw === 'string' && raw.trim()) return normalizeCodemodeCode(raw) ?? raw.trim();
        }
      } catch {
        if (call.argumentsJson.trim()) return normalizeCodemodeCode(call.argumentsJson) ?? call.argumentsJson.trim();
      }
      continue;
    }
    const direct = buildDirectToolSnippet(call, exposedToolNames);
    if (direct) return direct;
  }
  const fenced = (llmText.match(TAGGED_FENCE_RE)?.[1] ?? llmText.match(GENERIC_FENCE_RE)?.[1])?.trim();
  return fenced ? normalizeCodemodeCode(fenced) : null;
}

/** Deterministic summary fallback when sandbox returns data but synthesis LLM returns empty text. */
export function summarizeSandboxResultFallback(result: unknown, lang: 'es' | 'en'): string {
  const compact = (() => {
    try {
      return JSON.stringify(result);
    } catch {
      return String(result);
    }
  })();
  const preview = (compact ?? 'ok').slice(0, 360);
  return lang === 'en'
    ? `Operation completed in CRM. Summary: ${preview}`
    : `Consulta ejecutada en el CRM. Resultado: ${preview}`;
}

/** Operational retry message when LLM repeatedly returns empty output on a non-greeting prompt. */
export function buildEmptyTurnRetryReply(prompt: string): string {
  return detectStaffPromptLang(prompt) === 'en'
    ? 'I could not complete that operational request on this attempt. Please rephrase or retry the command.'
    : 'No pude procesar tu solicitud operativa en este intento (respuesta vacía del modelo). Por favor, intenta de nuevo indicando la acción o entidad exacta.';
}
