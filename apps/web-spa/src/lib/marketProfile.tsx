import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  resolveEffectiveBranchCommerce,
  type BranchCommerceOverride,
  type CurrencyProfile,
  type MarketVocabulary,
  type RegionalCommerceConfig,
  type RegionPackId,
  type ResolvedBranchCommerce,
  type TenantMarketProfile,
} from '@shac/kernel';
import { DEFAULT_PROFILE } from '../nav';
import { useAuthSession } from './authSession';
import type { UiLocale } from './posLocale';

export interface ActiveBranchOption {
  id: string;
  name: string;
  orgPath: string;
}

export type ActiveMarketProfile = Pick<
  TenantMarketProfile,
  'tenantId' | 'editionPreset' | 'activeModules' | 'vocabulary'
> & {
  regionPack?: RegionPackId;
  currency?: CurrencyProfile;
  commerce?: RegionalCommerceConfig;
  branchCommerceOverrides?: Record<string, BranchCommerceOverride>;
  orgId?: string;
  activeOrgId?: string;
  branches?: ActiveBranchOption[];
};

type BootstrapMarketInput = Omit<ActiveMarketProfile, 'orgId' | 'activeOrgId' | 'branches'>;

const stableProfileCache = new WeakMap<BootstrapMarketInput, Map<string, ActiveMarketProfile>>();

/** Returns a referentially stable ActiveMarketProfile so shell re-renders (e.g. offline toggle) do not reset POS tender state. */
export function buildStableActiveProfile(
  bootstrapData: BootstrapMarketInput | undefined,
  activeBranchId: string | undefined,
  branches: ActiveBranchOption[],
  fallback: ActiveMarketProfile,
): ActiveMarketProfile {
  if (!bootstrapData) return fallback;
  let byBranch = stableProfileCache.get(bootstrapData);
  if (!byBranch) {
    byBranch = new Map();
    stableProfileCache.set(bootstrapData, byBranch);
  }
  const key = `${activeBranchId ?? ''}::${branches.map((b) => b.id).join(',')}`;
  const cached = byBranch.get(key);
  if (cached && cached.branches === branches) return cached;
  const next: ActiveMarketProfile = {
    tenantId: bootstrapData.tenantId,
    editionPreset: bootstrapData.editionPreset,
    activeModules: bootstrapData.activeModules,
    vocabulary: bootstrapData.vocabulary,
    regionPack: bootstrapData.regionPack,
    currency: bootstrapData.currency,
    commerce: bootstrapData.commerce,
    branchCommerceOverrides: bootstrapData.branchCommerceOverrides,
    orgId: activeBranchId,
    activeOrgId: activeBranchId,
    branches,
  };
  byBranch.set(key, next);
  return next;
}

const resolvedCommerceCache = new WeakMap<ActiveMarketProfile, Map<string, ResolvedBranchCommerce>>();

/** Returns a referentially stable ResolvedBranchCommerce for a given profile reference and orgId. */
export function resolveStableEffectiveCommerce(
  profile: ActiveMarketProfile,
  orgId?: string,
): ResolvedBranchCommerce {
  let byOrg = resolvedCommerceCache.get(profile);
  if (!byOrg) {
    byOrg = new Map();
    resolvedCommerceCache.set(profile, byOrg);
  }
  const cacheKey = orgId ?? '';
  const hit = byOrg.get(cacheKey);
  if (hit) return hit;
  const computed = resolveEffectiveBranchCommerce(profile, orgId);
  byOrg.set(cacheKey, computed);
  return computed;
}

const MarketProfileContext = createContext<ActiveMarketProfile>(DEFAULT_PROFILE);
export const LocaleContext = createContext<[UiLocale, (next: UiLocale) => void]>(['es', () => {}]);

const LOCALE_KEY = 'shac.ui.locale.v1';
const THEME_KEY = 'shac.ui.theme.v1';

function readPersistedLocale(): UiLocale | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage?.getItem(LOCALE_KEY);
    return val === 'es' || val === 'en' ? val : null;
  } catch {
    return null;
  }
}

export function MarketProfileProvider({
  profile,
  children,
}: {
  profile: ActiveMarketProfile;
  children: ReactNode;
}) {
  const session = useAuthSession();
  const effectiveOrgId = profile.orgId ?? profile.activeOrgId ?? session?.actor.orgId;
  const resolved = useMemo(
    () => resolveStableEffectiveCommerce(profile, effectiveOrgId),
    [profile, effectiveOrgId],
  );

  const [userLocale, setUserLocale] = useState<UiLocale | null>(() => readPersistedLocale());
  const locale: UiLocale = userLocale ?? resolved.commerce.localization.locale;

  const setLocale = useCallback((next: UiLocale) => {
    setUserLocale(next);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage?.setItem(LOCALE_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  const localeValue = useMemo<[UiLocale, (next: UiLocale) => void]>(
    () => [locale, setLocale],
    [locale, setLocale],
  );

  return (
    <MarketProfileContext.Provider value={profile}>
      <LocaleContext.Provider value={localeValue}>{children}</LocaleContext.Provider>
    </MarketProfileContext.Provider>
  );
}

/** Returns the active TenantMarketProfile from CONFIG_KV bootstrap. */
export function useMarketProfile(): ActiveMarketProfile {
  return useContext(MarketProfileContext);
}

/** Returns live chameleon MarketVocabulary per DESIGN.md §6. */
export function useMarketVocabulary(): MarketVocabulary {
  return useContext(MarketProfileContext).vocabulary;
}

/** Resolves effective regional commerce configuration for the active or requested branch. */
export function useEffectiveCommerce(orgId?: string): ResolvedBranchCommerce {
  const profile = useContext(MarketProfileContext);
  const session = useAuthSession();
  const effectiveOrgId = orgId ?? profile.orgId ?? profile.activeOrgId ?? session?.actor.orgId;
  return useMemo(
    () => resolveStableEffectiveCommerce(profile, effectiveOrgId),
    [profile, effectiveOrgId],
  );
}

/** Returns current UI locale ('es' | 'en') and user-persisted setter. */
export function useLocale(): [UiLocale, (next: UiLocale) => void] {
  return useContext(LocaleContext);
}

/** Compact ES | EN segmented pill matching Stitch 6A/3E header. */
export function HeaderLocaleSwitch() {
  const [locale, setLocale] = useLocale();
  return (
    <div
      data-slot="header-locale-switch"
      role="group"
      aria-label={locale === 'en' ? 'Language' : 'Idioma'}
      className="inline-flex h-8 shrink-0 items-center rounded-md border border-border bg-background p-0.5 shadow-xs"
    >
      {(['es', 'en'] as const).map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => setLocale(code)}
            className={`inline-flex h-7 items-center rounded px-2 text-xs font-semibold uppercase transition-colors ${
              active
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {code.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}

/** Resolves bimodal UI density ('touch' 48-56px vs 'compact' 36px) per DESIGN.md §1. */
export function resolveRouteDensity(pathname: string): 'touch' | 'compact' {
  if (
    pathname === '/pos' ||
    pathname.startsWith('/kiosk/') ||
    pathname === '/physical' ||
    pathname === '/auth'
  ) {
    return 'touch';
  }
  return 'compact';
}

export function useNetworkOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  return online;
}

export function usePersistedTheme(pathname: string): ['light' | 'dark', () => void] {
  const [stored, setStored] = useState<'light' | 'dark' | null>(() => {
    try {
      const val = window.localStorage?.getItem(THEME_KEY);
      return val === 'dark' || val === 'light' ? val : null;
    } catch {
      return null;
    }
  });
  const effective: 'light' | 'dark' = stored ?? (pathname === '/physical' ? 'dark' : 'light');

  function toggle() {
    const next = effective === 'light' ? 'dark' : 'light';
    setStored(next);
    try {
      window.localStorage?.setItem(THEME_KEY, next);
    } catch {
      /* ignore */
    }
  }

  return [effective, toggle];
}
