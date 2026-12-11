import { AppError } from '@shac/kernel';
import type { LlmProviderId } from './ports.js';

export interface ByokAadContext {
  readonly tenantId: string;
  readonly orgId: string;
  readonly providerId: LlmProviderId;
}

const BYOK_VERSION_PREFIX = 'v1';
const AES_GCM_IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function fromBase64(input: string): Uint8Array<ArrayBuffer> {
  const binary = atob(input);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveByokAesKey(masterSecret: string): Promise<CryptoKey> {
  if (!masterSecret || masterSecret.trim().length === 0) {
    throw new AppError('BYOK_MASTER_SECRET_MISSING', 500, 'BYOK master secret is not configured');
  }
  const keyBytes = await crypto.subtle.digest('SHA-256', encoder.encode(masterSecret));
  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function encodeByokAad(aad: ByokAadContext): Uint8Array<ArrayBuffer> {
  if (!aad.tenantId.trim() || !aad.orgId.trim() || !aad.providerId.trim()) {
    throw new AppError('BYOK_INVALID_AAD', 400, 'BYOK AAD requires non-empty tenantId, orgId, and providerId');
  }
  const encoded = encoder.encode(`shac:byok:v1:${aad.tenantId}:${aad.orgId}:${aad.providerId}`);
  return new Uint8Array(encoded);
}

/** Encrypts a tenant BYOK provider API key using WebCrypto AES-256-GCM bound to tenant/org/provider AAD. */
export async function encryptByokApiKey(
  plaintextKey: string,
  masterSecret: string,
  aad: ByokAadContext,
): Promise<string> {
  if (!plaintextKey || plaintextKey.trim().length === 0) {
    throw new AppError('BYOK_INVALID_KEY', 400, 'BYOK API key cannot be empty');
  }
  const key = await deriveByokAesKey(masterSecret);
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(AES_GCM_IV_BYTES)));
  const additionalData = encodeByokAad(aad);
  const plainBytes = new Uint8Array(encoder.encode(plaintextKey));
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plainBytes);
  return `${BYOK_VERSION_PREFIX}:${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuffer))}`;
}

/** Decrypts a compact v1 AES-256-GCM BYOK payload after verifying exact tenant/org/provider AAD. */
export async function decryptByokApiKey(
  encryptedPayload: string,
  masterSecret: string,
  aad: ByokAadContext,
): Promise<string> {
  const parts = encryptedPayload.split(':');
  const [version, ivB64, cipherB64] = parts;
  if (parts.length !== 3 || version !== BYOK_VERSION_PREFIX || !ivB64 || !cipherB64) {
    throw new AppError('BYOK_DECRYPT_FAILED', 403, 'Failed to decrypt tenant BYOK credential');
  }
  const key = await deriveByokAesKey(masterSecret);
  const additionalData = encodeByokAad(aad);
  try {
    const iv = fromBase64(ivB64);
    const cipherBytes = fromBase64(cipherB64);
    if (iv.byteLength !== AES_GCM_IV_BYTES || cipherBytes.byteLength === 0) {
      throw new AppError('BYOK_DECRYPT_FAILED', 403, 'Failed to decrypt tenant BYOK credential');
    }
    const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, cipherBytes);
    return decoder.decode(plainBuffer);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('BYOK_DECRYPT_FAILED', 403, 'Failed to decrypt tenant BYOK credential');
  }
}

/** Returns a safe key preview (e.g. sk-l***9999) without exposing middle secret characters. */
export function maskByokKeyPreview(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 4) return '***';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`;
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`;
}

/** Strips every occurrence of known secrets from logs or upstream error text. */
export function redactSecretsFromText(
  text: string,
  secrets: readonly (string | null | undefined)[],
): string {
  const uniqueSecrets = Array.from(
    new Set(secrets.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)),
  ).sort((a, b) => b.length - a.length);

  let sanitized = text;
  for (const secret of uniqueSecrets) {
    sanitized = sanitized.split(secret).join('[REDACTED]');
  }
  return sanitized;
}
