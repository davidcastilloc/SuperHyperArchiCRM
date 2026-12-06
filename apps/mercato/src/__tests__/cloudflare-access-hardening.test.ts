import crypto from 'node:crypto'
import {
  buildPasswordRotationSql,
  enforceStartAndRotationGates,
  sanitizeStartRedirectTarget,
} from '../../cloudflare/credential-rotation-guard'

function signTestStaffJwt(payload: Record<string, unknown>, baseSecret: string): string {
  const b64url = (input: Buffer | string) =>
    (typeof input === 'string' ? Buffer.from(input, 'utf8') : input)
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
  const derivedHex = crypto
    .createHmac('sha256', baseSecret)
    .update('open-mercato:jwt:v1:staff')
    .digest('hex')
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(
    JSON.stringify({
      iss: 'open-mercato',
      aud: 'staff',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payload,
    }),
  )
  const sig = b64url(crypto.createHmac('sha256', derivedHex).update(`${header}.${body}`).digest())
  return `${header}.${body}.${sig}`
}

describe('Production /start gate and credential rotation guard', () => {
  const origin = 'https://crm.pc911itglobal.com'

  it('gates /start to 302 /login unless OM_ENABLE_START_PAGE=true and blocks open redirects (Review Focus #1)', async () => {
    const blocked = await enforceStartAndRotationGates({
      request: new Request(`${origin}/start`),
      env: {},
      url: new URL(`${origin}/start`),
    })
    expect(blocked?.status).toBe(302)
    expect(blocked?.headers.get('location')).toBe(`${origin}/login`)
    const allowed = await enforceStartAndRotationGates({
      request: new Request(`${origin}/start`),
      env: { OM_ENABLE_START_PAGE: 'true' },
      url: new URL(`${origin}/start`),
    })
    expect(allowed).toBeNull()

    for (const bad of [
      '//evil.example/phish',
      '/\\evil.example',
      '/%0d%0aSet-Cookie:pwn=1',
      'https://evil.example',
    ]) {
      expect(sanitizeStartRedirectTarget(bad, origin)).toBeNull()
      const u = new URL(`${origin}/start?redirect=${encodeURIComponent(bad)}`)
      const res = await enforceStartAndRotationGates({ request: new Request(u), env: {}, url: u })
      expect(res?.headers.get('location')).toBe(`${origin}/login`)
    }
    expect(sanitizeStartRedirectTarget('/backend/customers/deals', origin)).toBe('/backend/customers/deals')
  })

  it('enforces OM_FORCE_CREDENTIAL_ROTATION via sub/global KV keys, allows /backend/profile*, and builds D1 rotation SQL', async () => {
    const sub = '11111111-1111-4111-8111-111111111111'
    const hmacKey = 'unit-test-hmac-material'
    const jwt = signTestStaffJwt({ sub, roles: ['superadmin'] }, hmacKey)
    const env = {
      OM_FORCE_CREDENTIAL_ROTATION: 'true',
      JWT_SECRET: hmacKey,
      CACHE_KV: { get: async (k: string) => (k.endsWith(sub) ? '1' : null) } as never,
    }

    const apiRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/customers/deals`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env,
      url: new URL(`${origin}/api/customers/deals`),
    })
    expect(apiRes?.status).toBe(403)
    await expect(apiRes?.json()).resolves.toMatchObject({ code: 'credential_rotation_required' })

    const pageRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/backend`, { headers: { cookie: `auth_token=${jwt}` } }),
      env,
      url: new URL(`${origin}/backend`),
    })
    expect(pageRes?.headers.get('location')).toBe(`${origin}/login?reason=password_rotation_required`)

    const profileRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/backend/profile/security`, {
        headers: { cookie: `auth_token=${jwt}` },
      }),
      env,
      url: new URL(`${origin}/backend/profile/security`),
    })
    expect(profileRes).toBeNull()

    const globalEnv = {
      OM_FORCE_CREDENTIAL_ROTATION: 'true',
      JWT_SECRET: hmacKey,
      CACHE_KV: { get: async (k: string) => (k === '_om:sec:force_rotate:global' ? '1' : null) } as never,
    }
    const globalRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/customers/deals`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env: globalEnv,
      url: new URL(`${origin}/api/customers/deals`),
    })
    expect(globalRes?.status).toBe(403)

    const plan = buildPasswordRotationSql({
      email: 'Admin@Example.com',
      passwordHash: `$2b$10$${'a'.repeat(53)}`,
      nowIso: '2026-12-06T00:00:00.000Z',
    })
    expect(plan.sql).toContain(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE lower(email) = lower(?) AND deleted_at IS NULL',
    )
  })
})
