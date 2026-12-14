import { AppError, type AuthenticatedActor, type TenantMarketProfile } from '@shac/kernel';
import { assertUserBranchScope, parseUserPrefs } from './auth-setup-routes.js';
import type { WorkerEnv } from './command-registry.js';

type AccessJwk = JsonWebKey & { kid?: string; kty?: string; alg?: string; use?: string };

interface JwksCacheEntry {
  keys: AccessJwk[];
  expiresAtMs: number;
}

const JWKS_TTL_MS = 300_000;
const jwksCache = new Map<string, JwksCacheEntry>();

function decodeBase64UrlBytes(segment: string): Uint8Array<ArrayBuffer> {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
  const bin = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtJson<T>(segment: string): T | null {
  try {
    const json = new TextDecoder().decode(decodeBase64UrlBytes(segment));
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function resolveAccessJwks(
  teamDomain: string,
  kid: string,
  options?: { jwksJson?: string; fetchFn?: typeof fetch },
): Promise<AccessJwk[]> {
  if (options?.jwksJson) {
    const parsed = JSON.parse(options.jwksJson) as { keys?: AccessJwk[] };
    return Array.isArray(parsed.keys) ? parsed.keys : [];
  }
  const nowMs = Date.now();
  const cached = jwksCache.get(teamDomain);
  if (cached && cached.expiresAtMs > nowMs && cached.keys.some((k) => k.kid === kid)) {
    return cached.keys;
  }
  const fetchImpl = options?.fetchFn ?? fetch;
  const certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
  const res = await fetchImpl(certsUrl, { method: 'GET' });
  if (!res.ok) {
    throw new AppError('UNAUTHORIZED', 401, 'Failed to fetch Cloudflare Access JWKS');
  }
  const body = (await res.json()) as { keys?: AccessJwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(teamDomain, { keys, expiresAtMs: nowMs + JWKS_TTL_MS });
  return keys;
}

/** Verifies a Cloudflare Access RS256 JWT assertion against team JWKS and AUD list. */
export async function verifyCfAccessJwt(
  token: string,
  teamDomain: string,
  expectedAuds: readonly string[],
  options?: { jwksJson?: string; fetchFn?: typeof fetch; nowSec?: number },
): Promise<{ email: string; sub: string; aud: string[]; iss: string }> {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || expectedAuds.length === 0) {
    throw new AppError('UNAUTHORIZED', 401, 'Invalid Cloudflare Access JWT format');
  }
  const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];
  const header = decodeJwtJson<{ alg?: unknown; kid?: unknown }>(headerSeg);
  const payload = decodeJwtJson<{
    iss?: unknown;
    sub?: unknown;
    aud?: unknown;
    exp?: unknown;
    nbf?: unknown;
    email?: unknown;
  }>(payloadSeg);
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || !payload) {
    throw new AppError('UNAUTHORIZED', 401, 'Invalid Cloudflare Access JWT header or payload');
  }
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const expectedIss = `https://${teamDomain}`;
  const audList =
    typeof payload.aud === 'string'
      ? [payload.aud]
      : Array.isArray(payload.aud)
        ? payload.aud.filter((a): a is string => typeof a === 'string')
        : [];
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const nbfOk = payload.nbf === undefined || (typeof payload.nbf === 'number' && payload.nbf <= nowSec + 30);
  if (
    payload.iss !== expectedIss ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    !nbfOk ||
    !audList.some((a) => expectedAuds.includes(a)) ||
    !email ||
    !sub
  ) {
    throw new AppError('UNAUTHORIZED', 401, 'Cloudflare Access JWT claims rejected');
  }

  const keys = await resolveAccessJwks(teamDomain, header.kid, options);
  const jwk = keys.find((k) => k.kid === header.kid && (k.kty === undefined || k.kty === 'RSA'));
  if (!jwk) {
    throw new AppError('UNAUTHORIZED', 401, 'Matching Cloudflare Access JWK not found');
  }
  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signingBytes = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    decodeBase64UrlBytes(sigSeg),
    signingBytes,
  );
  if (!ok) {
    throw new AppError('UNAUTHORIZED', 401, 'Invalid Cloudflare Access JWT signature');
  }
  return { email, sub, aud: audList, iss: expectedIss };
}

/** Authenticates a staff actor from Cf-Access-Jwt-Assertion mapped to D1 iam_users. */
export async function authenticateCfAccessRequest(
  env: WorkerEnv,
  rawHeaders: Headers,
  profile: TenantMarketProfile,
): Promise<AuthenticatedActor> {
  const token = rawHeaders.get('Cf-Access-Jwt-Assertion')?.trim() ?? '';
  const teamDomain = env.CF_ACCESS_TEAM_DOMAIN?.trim() ?? '';
  const expectedAuds = (env.CF_ACCESS_AUD ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  if (!token || !teamDomain || expectedAuds.length === 0) {
    throw new AppError('UNAUTHORIZED', 401, 'Cloudflare Access JWT authentication is not configured');
  }
  const verified = await verifyCfAccessJwt(
    token,
    teamDomain,
    expectedAuds,
    env.CF_ACCESS_JWKS_JSON ? { jwksJson: env.CF_ACCESS_JWKS_JSON } : undefined,
  );
  const user = await env.DB.prepare(
    `SELECT id, default_org_id, preferences_json
     FROM iam_users
     WHERE tenant_id = ?1 AND lower(email) = ?2 AND is_active = 1 AND deleted_at IS NULL
     LIMIT 1`,
  )
    .bind(profile.tenantId, verified.email)
    .first<{ id: string; default_org_id: string; preferences_json: string }>();
  if (!user) {
    throw new AppError('UNAUTHORIZED', 401, 'Access user is not provisioned or inactive');
  }
  const prefs = parseUserPrefs(user.preferences_json);
  const targetOrgId = rawHeaders.get('X-Org-Id')?.trim() || user.default_org_id;
  const org = await env.DB.prepare(
    `SELECT id, tree_path FROM iam_organizations
     WHERE tenant_id = ?1 AND id = ?2 AND is_active = 1 AND deleted_at IS NULL
     LIMIT 1`,
  )
    .bind(profile.tenantId, targetOrgId)
    .first<{ id: string; tree_path: string }>();
  if (!org) {
    throw new AppError('UNAUTHORIZED', 401, 'Target organization not found or inactive');
  }
  await assertUserBranchScope(env.DB, profile.tenantId, user.default_org_id, org, prefs);
  return {
    id: user.id,
    type: 'staff',
    perms: prefs.perms,
    tenantId: profile.tenantId,
    orgId: org.id,
    orgPath: org.tree_path,
  };
}
