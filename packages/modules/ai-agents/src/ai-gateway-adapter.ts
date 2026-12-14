import { AppError } from '@shac/kernel';
import { redactSecretsFromText } from './byok-crypto.js';
import type {
  AgentKind, LlmProviderAdapter, LlmProviderId, LlmToolCall, LlmTurnRequest, LlmTurnResponse,
} from './ports.js';

export const DEFAULT_STAFF_MODEL_ID = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export type AiGatewayMetadata = {
  readonly tenantId: string;
  readonly orgId: string;
  readonly agentKind: AgentKind;
  readonly planTier: string;
};

export interface WorkersAiLike {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: { readonly gateway?: { readonly id: string; readonly metadata?: AiGatewayMetadata | Record<string, number | string | boolean | null | bigint> } },
  ): Promise<unknown>;
}

export interface AiGatewayBindingConfig {
  readonly aiBinding?: WorkersAiLike;
  readonly gatewayId: string;
  readonly accountId?: string;
  readonly gatewayToken?: string;
  readonly gatewayBaseUrl?: string;
  readonly metadata: AiGatewayMetadata;
  readonly providerId: LlmProviderId;
  readonly fetchImpl?: typeof fetch;
  readonly storedByokKeyAlias?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const toInt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);
const hasErrorEnvelope = (p: Record<string, unknown>): boolean =>
  p.success === false || (p.error !== undefined && p.error !== null) || (Array.isArray(p.errors) && p.errors.length > 0);

function collectCodes(value: unknown, codes: Set<string>, depth = 0): void {
  if (depth > 4 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collectCodes(item, codes, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  if (typeof value.code === 'number' || typeof value.code === 'string') codes.add(String(value.code).trim());
  for (const key of ['error', 'errors', 'cause'] as const) {
    if (value[key] !== undefined) collectCodes(value[key], codes, depth + 1);
  }
}

const hasCode = (codes: ReadonlySet<string>, text: string, target: string): boolean =>
  codes.has(target) || new RegExp(`(?:^|\\D)${target}(?:\\D|$)`).test(text);

/** Maps AI Gateway / Workers AI errors and Guardrails codes 2016/2017/2018 with secret redaction. */
export function mapGatewayError(
  errOrStatus: unknown,
  rawBody: string | undefined,
  knownSecrets: readonly (string | null | undefined)[],
): AppError {
  const codes = new Set<string>();
  let status: number | undefined = typeof errOrStatus === 'number' ? errOrStatus : undefined;
  const parts: string[] = [];

  if (typeof errOrStatus === 'string') parts.push(errOrStatus);
  else if (isRecord(errOrStatus) || errOrStatus instanceof Error) {
    const rec = errOrStatus as unknown as Record<string, unknown>;
    if (typeof rec.status === 'number') status = rec.status;
    if (typeof rec.message === 'string') parts.push(rec.message);
    if (errOrStatus instanceof Error && errOrStatus.cause instanceof Error) parts.push(errOrStatus.cause.message);
    collectCodes(rec, codes);
    if (parts.length === 0) parts.push(JSON.stringify(errOrStatus));
  }
  if (rawBody?.trim()) {
    parts.push(rawBody);
    try { collectCodes(JSON.parse(rawBody), codes); } catch { /* plain text upstream error */ }
  }
  const sanitized = redactSecretsFromText(parts.join(' | ').trim(), knownSecrets);
  const details = { upstreamStatus: status, upstreamBody: sanitized.slice(0, 300) };
  if (hasCode(codes, sanitized, '2016')) return new AppError('AI_GUARDRAIL_PROMPT_BLOCKED', 422, sanitized || 'Prompt blocked by guardrail (2016)', details);
  if (hasCode(codes, sanitized, '2017')) return new AppError('AI_GUARDRAIL_RESPONSE_BLOCKED', 422, sanitized || 'Response blocked by guardrail (2017)', details);
  if (hasCode(codes, sanitized, '2018') || status === 429) return new AppError('AI_GATEWAY_RATE_LIMITED', 429, sanitized || 'AI Gateway rate limit exceeded (2018)', details);
  const fallbackStatus = status !== undefined && status >= 400 && status < 600 ? status : 502;
  return new AppError('AI_GATEWAY_UPSTREAM_ERROR', fallbackStatus, sanitized || 'AI Gateway upstream error', details);
}

function buildTurnInputs(request: LlmTurnRequest): Record<string, unknown> {
  const messages = request.messages.map((m) => ({
    role: m.role,
    content: m.content,
    ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
    ...(m.toolCalls?.length
      ? { tool_calls: m.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.argumentsJson } })) }
      : {}),
  }));
  const tools = request.tools?.length
    ? request.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parametersSchema } }))
    : undefined;
  return {
    messages,
    ...(request.maxOutputTokens !== undefined ? { max_tokens: request.maxOutputTokens } : {}),
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    ...(tools ? { tools } : {}),
  };
}

function normalizeArgsJson(rawArgs: unknown): string {
  let obj: unknown = rawArgs ?? {};
  if (typeof rawArgs === 'string') {
    try { obj = JSON.parse(rawArgs) as unknown; } catch { return rawArgs; }
  }
  if (!isRecord(obj)) return JSON.stringify(obj ?? {});
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && (v.trim().startsWith('[') || v.trim().startsWith('{'))) {
      try { out[k] = JSON.parse(v) as unknown; continue; } catch { /* keep string */ }
    }
    out[k] = v;
  }
  return JSON.stringify(out);
}

function parseToolCalls(rawToolCalls: unknown): LlmToolCall[] {
  if (!Array.isArray(rawToolCalls)) return [];
  return rawToolCalls.flatMap((entry, index) => {
    if (!isRecord(entry)) return [];
    const fn = isRecord(entry.function) ? entry.function : undefined;
    const name = typeof entry.name === 'string' ? entry.name : typeof fn?.name === 'string' ? fn.name : '';
    if (!name) return [];
    const rawArgs = entry.arguments ?? entry.parameters ?? fn?.arguments ?? fn?.parameters;
    return [{ id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : `call_${index + 1}`, name, argumentsJson: normalizeArgsJson(rawArgs) }];
  });
}

const FN_TAG_RE = /<function=([a-zA-Z0-9_.-]+)>\s*([\s\S]*?)\s*<\/function>/g;
const JSON_FENCE_RE = /```(?:json)?\s*\r?\n([\s\S]*?)```/gi;

/** Removes fenced code blocks from natural-language staff replies before rendering or persisting. */
export function stripCodeFences(raw: string): string {
  return raw.replace(/```[\s\S]*?```/g, '').replace(/```[\s\S]*$/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function parseInlineJsonArray(rawJson: string): LlmToolCall[] {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const items = (Array.isArray(parsed) ? parsed : [parsed]).filter((e): e is Record<string, unknown> =>
      isRecord(e) && typeof e.name === 'string' && e.name.trim().length > 0 && (e.type === 'function' || 'parameters' in e || 'arguments' in e),
    );
    return items.length > 0 ? parseToolCalls(items) : [];
  } catch { return []; }
}

function extractInlineToolCalls(rawContent: string): { content: string; toolCalls: LlmToolCall[] } {
  const tagCalls: Array<{ name: string; arguments: string }> = [];
  const withoutTags = rawContent.replace(FN_TAG_RE, (_m, name: string, rawArgs: string) => {
    tagCalls.push({ name, arguments: rawArgs.trim() || '{}' });
    return '';
  }).trim();
  if (tagCalls.length > 0) return { content: withoutTags, toolCalls: parseToolCalls(tagCalls) };

  const fencedCalls: LlmToolCall[] = [];
  const withoutFencedCalls = rawContent.replace(JSON_FENCE_RE, (fullMatch, inner: string) => {
    const found = parseInlineJsonArray(inner.trim());
    if (found.length === 0) return fullMatch;
    fencedCalls.push(...found);
    return '';
  }).trim();
  if (fencedCalls.length > 0) return { content: withoutFencedCalls, toolCalls: fencedCalls };

  const trimmed = rawContent.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return { content: rawContent, toolCalls: [] };
  const direct = parseInlineJsonArray(trimmed);
  return direct.length > 0 ? { content: '', toolCalls: direct } : { content: rawContent, toolCalls: [] };
}

function parseTurnResponse(payload: Record<string, unknown>, fallbackModelId: string): LlmTurnResponse {
  const choice = Array.isArray(payload.choices) && isRecord(payload.choices[0]) ? payload.choices[0] : undefined;
  const choiceMsg = choice && isRecord(choice.message) ? choice.message : undefined;
  const rawContent = typeof payload.response === 'string' ? payload.response : typeof choiceMsg?.content === 'string' ? choiceMsg.content : '';
  const structured = parseToolCalls(payload.tool_calls ?? choiceMsg?.tool_calls);
  const resolved = structured.length > 0 ? { content: rawContent, toolCalls: structured } : extractInlineToolCalls(rawContent);
  const { content, toolCalls } = resolved;
  const usage = isRecord(payload.usage) ? payload.usage : undefined;
  const rawFinish = typeof choice?.finish_reason === 'string' ? choice.finish_reason : '';
  const finishReason: LlmTurnResponse['finishReason'] =
    toolCalls.length > 0 || rawFinish === 'tool_calls' ? 'tool_calls' : rawFinish === 'length' ? 'length' : 'stop';
  const modelId = typeof payload.model === 'string' && payload.model.trim() ? payload.model : fallbackModelId;
  return {
    content,
    toolCalls,
    modelId,
    inputTokens: toInt(usage?.prompt_tokens ?? usage?.input_tokens),
    outputTokens: toInt(usage?.completion_tokens ?? usage?.output_tokens),
    estimatedCostMinor: 0,
    finishReason,
  };
}

function buildCompatEndpointUrl(config: AiGatewayBindingConfig): string {
  const gatewayId = config.gatewayId.trim();
  const accountId = config.accountId?.trim();
  const base = config.gatewayBaseUrl?.trim().replace(/\/+$/, '');
  if (base) {
    if (base.endsWith('/compat/chat/completions')) return base;
    if (accountId && !base.includes(gatewayId)) return `${base}/${accountId}/${gatewayId}/compat/chat/completions`;
    return `${base}/compat/chat/completions`;
  }
  if (!accountId) throw new AppError('AI_GATEWAY_MISCONFIGURED', 500, 'AI Gateway accountId is required for BYOK calls');
  return `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}/compat/chat/completions`;
}

/** Unified LLM adapter routing Workers AI and BYOK providers through Cloudflare AI Gateway. */
export class AiGatewayAdapter implements LlmProviderAdapter {
  readonly providerId: LlmProviderId;
  constructor(private readonly config: AiGatewayBindingConfig) {
    this.providerId = config.providerId;
  }

  async generateTurn(request: LlmTurnRequest): Promise<LlmTurnResponse> {
    if (!this.config.gatewayId.trim()) throw new AppError('AI_GATEWAY_MISCONFIGURED', 500, 'AI Gateway gatewayId is required');
    return this.providerId === 'workers-ai' ? this.runWorkersAi(request) : this.runGatewayCompat(request);
  }

  private async runWorkersAi(request: LlmTurnRequest): Promise<LlmTurnResponse> {
    if (!this.config.aiBinding) throw new AppError('AI_BINDING_MISSING', 500, 'Workers AI binding is not configured');
    const modelId = request.modelId.trim() || DEFAULT_STAFF_MODEL_ID;
    const secrets = [request.apiKey, this.config.gatewayToken];
    let raw: unknown;
    try {
      raw = await this.config.aiBinding.run(modelId, buildTurnInputs(request), {
        gateway: { id: this.config.gatewayId, metadata: this.config.metadata },
      });
    } catch (err) {
      throw mapGatewayError(err, undefined, secrets);
    }
    if (!isRecord(raw)) {
      return { content: '', toolCalls: [], modelId, inputTokens: 0, outputTokens: 0, estimatedCostMinor: 0, finishReason: 'stop' };
    }
    if (hasErrorEnvelope(raw)) throw mapGatewayError(raw, JSON.stringify(raw), secrets);
    return parseTurnResponse(raw, modelId);
  }

  private async runGatewayCompat(request: LlmTurnRequest): Promise<LlmTurnResponse> {
    const alias = this.config.storedByokKeyAlias?.trim();
    const apiKey = request.apiKey?.trim();
    if (!alias && !apiKey) throw new AppError('AI_BYOK_KEY_MISSING', 400, 'BYOK API key or stored gateway alias is required');

    const endpoint = buildCompatEndpointUrl(this.config);
    const modelId = request.modelId.trim() || DEFAULT_STAFF_MODEL_ID;
    const gwToken = this.config.gatewayToken?.trim();
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'cf-aig-metadata': JSON.stringify(this.config.metadata),
      ...(gwToken ? { 'cf-aig-authorization': gwToken.startsWith('Bearer ') ? gwToken : `Bearer ${gwToken}` } : {}),
      ...(alias ? { 'cf-aig-byok-alias': alias } : apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    };
    const secrets = [request.apiKey, apiKey, this.config.gatewayToken, gwToken];
    let response: Response;
    let rawBody = '';
    try {
      response = await (this.config.fetchImpl ?? fetch)(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: modelId, ...buildTurnInputs(request) }),
      });
      rawBody = await response.text();
    } catch (err) {
      throw mapGatewayError(err, rawBody, secrets);
    }
    if (!response.ok) throw mapGatewayError(response.status, rawBody, secrets);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch (err) {
      throw mapGatewayError(err, rawBody, secrets);
    }
    if (!isRecord(parsed) || hasErrorEnvelope(parsed)) throw mapGatewayError(response.status, rawBody, secrets);
    return parseTurnResponse(parsed, modelId);
  }
}
