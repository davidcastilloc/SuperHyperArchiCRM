import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_PIN_LENGTH, resolveEffectiveBranchCommerce, type MarketVocabulary } from '@shac/kernel';
import { AuthBranchGate, type BranchOption } from '@shac/ui';
import { setAuthSession, type AuthSession } from '../lib/authSession';
import type { createRpcClient } from '../lib/rpc';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from '../nav';
import { SetupOnboardingCard } from './SetupOnboardingCard';

const AUTH_BOOTSTRAP_CACHE_KEY = 'shac.auth.bootstrap.cache.v1';

interface CachedAuthBootstrap {
  vocabulary: MarketVocabulary;
  branches: BranchOption[];
}

function readCachedAuthBootstrap(): CachedAuthBootstrap | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage?.getItem(AUTH_BOOTSTRAP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAuthBootstrap>;
    if (!parsed.vocabulary || !Array.isArray(parsed.branches)) return null;
    return { vocabulary: parsed.vocabulary, branches: parsed.branches };
  } catch {
    return null;
  }
}

interface AuthPageProps {
  rpc: ReturnType<typeof createRpcClient>;
  onAuthenticated: () => void;
}

/** Branch authentication gate page wired to /api/auth/{bootstrap,login,pin}. */
export function AuthPage({ rpc, onAuthenticated }: AuthPageProps) {
  const queryClient = useQueryClient();
  const [cachedBootstrap] = useState<CachedAuthBootstrap | null>(() => readCachedAuthBootstrap());
  const bootstrapQuery = useQuery({
    queryKey: ['auth', 'bootstrap'],
    queryFn: async () => {
      const res = await rpc.api.auth.bootstrap.$get();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  useEffect(() => {
    const data = bootstrapQuery.data;
    if (!data || typeof window === 'undefined') return;
    if ('vocabulary' in data && Array.isArray(data.branches)) {
      try {
        window.localStorage?.setItem(
          AUTH_BOOTSTRAP_CACHE_KEY,
          JSON.stringify({ vocabulary: data.vocabulary, branches: data.branches }),
        );
      } catch {
        /* ignore */
      }
    }
  }, [bootstrapQuery.data]);

  const branches = bootstrapQuery.data?.branches ?? cachedBootstrap?.branches ?? (bootstrapQuery.isLoading ? [] : DEFAULT_BRANCHES);
  const vocabulary = bootstrapQuery.data?.vocabulary ?? cachedBootstrap?.vocabulary ?? DEFAULT_PROFILE.vocabulary;
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const effectiveBranchId = selectedBranchId || branches[0]?.id || '';
  const configuredPinLength = bootstrapQuery.data
    ? (resolveEffectiveBranchCommerce(bootstrapQuery.data, effectiveBranchId).commerce.pinLength ?? DEFAULT_PIN_LENGTH)
    : DEFAULT_PIN_LENGTH;

  async function handleCredentialsSubmit(credentials: {
    email: string;
    password: string;
    branchId: string;
  }) {
    setLoading(true);
    setError(null);
    try {
      const res = await rpc.api.auth.login.$post({ json: credentials });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      }
      const session = (await res.json()) as AuthSession;
      setAuthSession(session);
      void queryClient.invalidateQueries();
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión');
    } finally {
      setLoading(false);
    }
  }

  async function handlePinSubmit(payload: {
    pin: string;
    branchId: string;
    mode: 'cashier' | 'delegation';
  }) {
    setLoading(true);
    setError(null);
    try {
      const res = await rpc.api.auth.pin.$post({ json: payload });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      }
      const session = (await res.json()) as AuthSession;
      setAuthSession(session);
      void queryClient.invalidateQueries();
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN inválido');
    } finally {
      setLoading(false);
    }
  }

  if (bootstrapQuery.isLoading && !cachedBootstrap) {
    return (
      <div className="py-2">
        <div
          data-slot="auth-bootstrap-skeleton"
          className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-6 rounded-xl border border-border bg-card p-6 md:grid-cols-2"
        >
          <div className="space-y-4">
            <div className="h-6 w-48 animate-pulse rounded bg-muted" />
            <div className="h-11 w-full animate-pulse rounded bg-muted" />
            <div className="h-11 w-full animate-pulse rounded bg-muted" />
            <div className="h-11 w-full animate-pulse rounded bg-muted" />
          </div>
          <div className="space-y-4">
            <div className="h-6 w-40 animate-pulse rounded bg-muted" />
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (bootstrapQuery.data && 'needsSetup' in bootstrapQuery.data && bootstrapQuery.data.needsSetup) {
    return (
      <div className="py-2">
        <SetupOnboardingCard
          rpc={rpc}
          hasProvisionedProfile={Boolean(bootstrapQuery.data.hasProvisionedProfile)}
          initialPreset={bootstrapQuery.data.editionPreset}
          onInitialized={() => {
            void queryClient.invalidateQueries();
            onAuthenticated();
          }}
        />
      </div>
    );
  }

  return (
    <div className="py-2">
      <AuthBranchGate
        vocabulary={vocabulary}
        branches={branches}
        selectedBranchId={effectiveBranchId}
        pinLength={configuredPinLength}
        onSelectBranch={setSelectedBranchId}
        onCredentialsSubmit={(creds) => void handleCredentialsSubmit(creds)}
        onPinSubmit={(payload) => void handlePinSubmit(payload)}
        loading={loading}
        error={error}
      />
    </div>
  );
}
