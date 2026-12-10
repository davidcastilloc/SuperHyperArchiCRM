import { describe, expect, it } from 'vitest';
import {
  AppError,
  authenticateRequest,
  createProfileLoader,
  enforceModuleGate,
  generateEd25519KeyPair,
  sha256Hex,
  signJwtEdDsa,
  type TenantMarketProfile,
} from '../src/index.js';

function createMemoryKv(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  let getCalls = 0;

  const kv = {
    async get(key: string): Promise<string | null> {
      getCalls += 1;
      return store.get(key) ?? null;
    },
    async put(key: string, value: string): Promise<void> {
      store.set(key, value);
    },
  } as unknown as KVNamespace;

  return {
    kv,
    getCallCount: () => getCalls,
    setRaw: (key: string, value: string) => store.set(key, value),
    deleteRaw: (key: string) => store.delete(key),
  };
}

const VALID_PROFILE: TenantMarketProfile = {
  deploymentId: 'dep_1',
  tenantId: 'ten_1',
  editionPreset: 'retail-pos',
  regionPack: 've',
  activeModules: ['iam', 'pos'],
  vocabulary: {
    partySingular: 'Cliente',
    partyPlural: 'Clientes',
    orderSingular: 'Ticket',
    branchSingular: 'Tienda',
    spaceSingular: 'Caja',
    caseSingular: 'Reclamo',
  },
  currency: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'VES'],
    rateSource: 'bcv',
    enforceAccountCurrencyMatch: true,
  },
  entitlements: {
    maxBranches: 5,
    maxPosRegisters: 10,
    maxSpacesOrUnits: 20,
    aiCopilotEnabled: true,
    customEntitiesLimit: 10,
  },
  federation: {
    enabled: false,
    nodeDid: 'did:shac:ten_1',
    publishPublicCatalog: false,
    acceptPeerB2BOrders: false,
    consolidateLowStockHours: 24,
    allowedSupplierDids: [],
  },
  updatedAt: '2026-11-16T12:00:00Z',
};

describe('@shac/kernel pipeline guards', () => {
  it('caches profile:current in memory for TTL and fails closed on missing/corrupt KV', async () => {
    const mem = createMemoryKv({
      'profile:current': JSON.stringify(VALID_PROFILE),
    });
    const loader = createProfileLoader(60_000);

    const first = await loader.load(mem.kv);
    const second = await loader.load(mem.kv);
    expect(first.tenantId).toBe('ten_1');
    expect(second.editionPreset).toBe('retail-pos');
    expect(mem.getCallCount()).toBe(1);

    loader.invalidate();
    mem.deleteRaw('profile:current');
    await expect(loader.load(mem.kv)).rejects.toMatchObject({
      code: 'PROFILE_UNAVAILABLE',
      status: 503,
    });

    mem.setRaw('profile:current', '{corrupt-json');
    await expect(loader.load(mem.kv)).rejects.toBeInstanceOf(AppError);
    await expect(loader.load(mem.kv)).rejects.toMatchObject({
      code: 'PROFILE_UNAVAILABLE',
      status: 503,
    });
  });

  it('enforces moduleGate with 403 MODULE_NOT_ENABLED when module is disabled', () => {
    expect(() => enforceModuleGate(VALID_PROFILE, 'iam')).not.toThrow();
    expect(() => enforceModuleGate(VALID_PROFILE, 'wms')).toThrow(AppError);
    try {
      enforceModuleGate(VALID_PROFILE, 'wms');
    } catch (err) {
      expect(err).toMatchObject({ code: 'MODULE_NOT_ENABLED', status: 403 });
    }
  });

  it('authenticates Bearer JWT, Bearer mk_live_ API key, and X-Delegation-Pin', async () => {
    const keys = await generateEd25519KeyPair();
    const apiKey = 'mk_live_secret_token_123';
    const apiKeyHash = await sha256Hex(apiKey);
    const pin = '482910';
    const pinHash = await sha256Hex(pin);
    const expiredPin = '999999';
    const expiredPinHash = await sha256Hex(expiredPin);

    const sessionMem = createMemoryKv({
      [`apikey:${apiKeyHash}`]: JSON.stringify({
        keyId: 'key_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        perms: ['iam.read'],
      }),
      [`delegation:${pinHash}`]: JSON.stringify({
        userId: 'usr_cashier',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        perms: ['pos.sell'],
        delegatedById: 'usr_mgr',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }),
      [`delegation:${expiredPinHash}`]: JSON.stringify({
        userId: 'usr_cashier',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        perms: ['pos.sell'],
        delegatedById: 'usr_mgr',
        expiresAt: Math.floor(Date.now() / 1000) - 10,
      }),
    });

    // 1. JWT
    const jwt = await signJwtEdDsa(
      {
        sub: 'usr_admin',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        actorType: 'staff',
        perms: ['*'],
      },
      keys.privateKeyJwk,
      300,
    );
    const jwtActor = await authenticateRequest(
      new Headers({ Authorization: `Bearer ${jwt}` }),
      sessionMem.kv,
      keys.publicKeyJwk,
    );
    expect(jwtActor.id).toBe('usr_admin');
    expect(jwtActor.type).toBe('staff');

    // 2. API Key
    const apiActor = await authenticateRequest(
      new Headers({ Authorization: `Bearer ${apiKey}` }),
      sessionMem.kv,
      keys.publicKeyJwk,
    );
    expect(apiActor.id).toBe('key_1');
    expect(apiActor.type).toBe('api_key');

    // 3. Valid Delegation PIN
    const pinActor = await authenticateRequest(
      new Headers({ 'X-Delegation-Pin': pin, 'X-Org-Id': 'org_1' }),
      sessionMem.kv,
      keys.publicKeyJwk,
    );
    expect(pinActor.type).toBe('delegated_staff');
    expect(pinActor.delegatedById).toBe('usr_mgr');

    // 4. Delegation PIN used from wrong org -> 401 INVALID_DELEGATION_PIN
    await expect(
      authenticateRequest(
        new Headers({ 'X-Delegation-Pin': pin, 'X-Org-Id': 'org_other' }),
        sessionMem.kv,
        keys.publicKeyJwk,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_DELEGATION_PIN', status: 401 });

    // 5. Expired Delegation PIN -> 401 INVALID_DELEGATION_PIN
    await expect(
      authenticateRequest(
        new Headers({ 'X-Delegation-Pin': expiredPin }),
        sessionMem.kv,
        keys.publicKeyJwk,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_DELEGATION_PIN', status: 401 });

    // 6. Interactive Session Token (shac_sess_*)
    const sessionToken = 'shac_sess_test_token_123';
    const expiredSessionToken = 'shac_sess_expired_456';
    const sessionMem2 = createMemoryKv({
      [`session:${await sha256Hex(sessionToken)}`]: JSON.stringify({
        userId: 'usr_cashier',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        actorType: 'staff',
        perms: ['customers.read'],
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      }),
      [`session:${await sha256Hex(expiredSessionToken)}`]: JSON.stringify({
        userId: 'usr_cashier',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        actorType: 'staff',
        perms: ['customers.read'],
        expiresAt: Math.floor(Date.now() / 1000) - 10,
      }),
    });

    const sessActor = await authenticateRequest(
      new Headers({ Authorization: `Bearer ${sessionToken}` }),
      sessionMem2.kv,
      keys.publicKeyJwk,
    );
    expect(sessActor.id).toBe('usr_cashier');
    expect(sessActor.type).toBe('staff');
    expect(sessActor.perms).toEqual(['customers.read']);

    await expect(
      authenticateRequest(
        new Headers({ Authorization: `Bearer ${expiredSessionToken}` }),
        sessionMem2.kv,
        keys.publicKeyJwk,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_SESSION', status: 401 });
  });

  it('preserves commerce and branchCommerceOverrides when loading profile:current', async () => {
    const richProfile: TenantMarketProfile = {
      ...VALID_PROFILE,
      commerce: {
        taxRates: [
          { code: 'VAT_16', label: 'IVA 16%', rateBps: 1600, taxClass: 'GENERAL', isDefault: true, enabled: true },
        ],
        paymentMethods: [
          { key: 'USD_CASH', label: 'Efectivo USD', currency: 'USD', enabled: true, tenderTaxBps: 300, tenderTaxLabel: 'IGTF (3%)' },
        ],
        tipping: { enabled: true, presetsBps: [1000, 1500, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
        localization: {
          locale: 'es',
          taxInclusivePrices: false,
          allowTaxExemptToggle: true,
          taxIdLabel: 'Cédula / RIF',
          taxIdPrefixes: ['V', 'E', 'J'],
          taxIdTypeDefault: 'RIF',
          anonymousCustomerLabel: 'Contribuyente Anónimo',
          anonymousTaxId: 'V-00000000-0',
          fiscalAdapter: 've_seniat_hka',
        },
        cashClosing: {
          blindMode: false,
          enableRecountGate: true,
          varianceToleranceMinor: 150,
          requireReasonOnVariance: true,
          requireSupervisorPinOnVariance: true,
        },
        pinLength: 6,
      },
      branchCommerceOverrides: {
        org_miami: {
          regionPack: 'us',
          currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: true },
          commerce: {
            tipping: { enabled: true, presetsBps: [1500, 1800, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
            cashClosing: { requireSupervisorPinOnVariance: false, varianceToleranceMinor: 500 },
            pinLength: 6,
          },
        },
      },
    };
    const mem = createMemoryKv({ 'profile:current': JSON.stringify(richProfile) });
    const loaded = await createProfileLoader(60_000).load(mem.kv);
    expect(loaded.commerce?.tipping.enabled).toBe(true);
    expect(loaded.commerce?.paymentMethods[0]?.tenderTaxBps).toBe(300);
    expect(loaded.commerce?.paymentMethods[0]?.tenderTaxLabel).toBe('IGTF (3%)');
    expect(loaded.commerce?.cashClosing).toEqual({
      blindMode: false,
      enableRecountGate: true,
      varianceToleranceMinor: 150,
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
    });
    expect(loaded.branchCommerceOverrides?.['org_miami']?.regionPack).toBe('us');
    expect(loaded.branchCommerceOverrides?.['org_miami']?.commerce?.tipping?.enabled).toBe(true);
    expect(loaded.branchCommerceOverrides?.['org_miami']?.commerce?.cashClosing).toEqual({
      requireSupervisorPinOnVariance: false,
      varianceToleranceMinor: 500,
    });
    expect(loaded.commerce?.pinLength).toBe(6);
    expect(loaded.branchCommerceOverrides?.['org_miami']?.commerce?.pinLength).toBe(6);
  });
});
