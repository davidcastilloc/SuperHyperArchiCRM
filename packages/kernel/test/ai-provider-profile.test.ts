import { describe, expect, it } from 'vitest';
import {
  aiProviderEntitlementsSchema,
  createProfileLoader,
  profileSchema,
  type AiProviderEntitlements,
  type AiProviderPlanTier,
  type TenantMarketProfile,
} from '../src/index.js';

function createMemoryKv(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    async get(key: string): Promise<string | null> {
      return store.get(key) ?? null;
    },
  } as unknown as KVNamespace;
}

const LEGACY_PROFILE: TenantMarketProfile = {
  deploymentId: 'dep_legacy_1',
  tenantId: 'ten_legacy_1',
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
    nodeDid: 'did:shac:ten_legacy_1',
    publishPublicCatalog: false,
    acceptPeerB2BOrders: false,
    consolidateLowStockHours: 24,
    allowedSupplierDids: [],
  },
  updatedAt: '2026-11-16T12:00:00Z',
};

describe('@shac/kernel aiProvider profile entitlements', () => {
  it('loads a legacy TenantMarketProfile JSON without entitlements.aiProvider via createProfileLoader', async () => {
    const kv = createMemoryKv({
      'profile:current': JSON.stringify(LEGACY_PROFILE),
    });
    const loader = createProfileLoader(60_000);
    const result = await loader.load(kv);

    expect(result.tenantId).toBe('ten_legacy_1');
    expect(result.entitlements.aiCopilotEnabled).toBe(true);
    expect(result.entitlements.aiProvider).toBeUndefined();
  });

  it('validates profileSchema.safeParse with aiProvider for starter, growth, and pro plans', () => {
    const plans: Array<{ tier: AiProviderPlanTier; aiProvider: AiProviderEntitlements }> = [
      {
        tier: 'starter',
        aiProvider: {
          planTier: 'starter',
          monthlyStaffTurnsLimit: 100,
          monthlyCustomerTurnsLimit: 0,
          allowByok: true,
          customerAgentEnabled: false,
          whatsappEnabled: false,
        },
      },
      {
        tier: 'growth',
        aiProvider: {
          planTier: 'growth',
          monthlyStaffTurnsLimit: 1000,
          monthlyCustomerTurnsLimit: 500,
          monthlyManagedTurnsLimit: 1500,
          allowByok: true,
          customerAgentEnabled: true,
          whatsappEnabled: false,
        },
      },
      {
        tier: 'pro',
        aiProvider: {
          planTier: 'pro',
          monthlyStaffTurnsLimit: 5000,
          monthlyCustomerTurnsLimit: 3000,
          monthlyManagedTurnsLimit: 8000,
          allowByok: true,
          customerAgentEnabled: true,
          whatsappEnabled: true,
        },
      },
    ];

    for (const { tier, aiProvider } of plans) {
      const candidate = {
        ...LEGACY_PROFILE,
        entitlements: {
          ...LEGACY_PROFILE.entitlements,
          aiProvider,
        },
      };
      const parsed = profileSchema.safeParse(candidate);
      expect(parsed.success, `expected ${tier} plan to pass`).toBe(true);
      if (parsed.success) {
        expect(parsed.data.entitlements.aiProvider?.planTier).toBe(tier);
        expect(parsed.data.entitlements.aiProvider?.monthlyStaffTurnsLimit).toBe(
          aiProvider.monthlyStaffTurnsLimit,
        );
      }
    }
  });

  it('rejects negative or non-integer quotas and exports schemas from index', () => {
    expect(aiProviderEntitlementsSchema).toBeDefined();
    expect(profileSchema).toBeDefined();

    const negativeStaff = aiProviderEntitlementsSchema.safeParse({
      planTier: 'starter',
      monthlyStaffTurnsLimit: -1,
      monthlyCustomerTurnsLimit: 0,
      allowByok: false,
      customerAgentEnabled: false,
      whatsappEnabled: false,
    });
    expect(negativeStaff.success).toBe(false);

    const fractionalStaff = aiProviderEntitlementsSchema.safeParse({
      planTier: 'growth',
      monthlyStaffTurnsLimit: 12.5,
      monthlyCustomerTurnsLimit: 100,
      allowByok: true,
      customerAgentEnabled: true,
      whatsappEnabled: false,
    });
    expect(fractionalStaff.success).toBe(false);

    const negativeCustomer = profileSchema.safeParse({
      ...LEGACY_PROFILE,
      entitlements: {
        ...LEGACY_PROFILE.entitlements,
        aiProvider: {
          planTier: 'pro',
          monthlyStaffTurnsLimit: 500,
          monthlyCustomerTurnsLimit: -5,
          allowByok: true,
          customerAgentEnabled: true,
          whatsappEnabled: true,
        },
      },
    });
    expect(negativeCustomer.success).toBe(false);
  });
});
