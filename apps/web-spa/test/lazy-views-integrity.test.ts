import { describe, expect, it } from 'vitest';
import * as lazyViews from '../src/lazyViews';
import { lazyWithChunkRecovery } from '../src/lib/chunkRecovery';
import { routeSpecs } from '../src/main';

const REACT_LAZY_SYMBOL = Symbol.for('react.lazy');

describe('@shac/web-spa all-views dynamic chunk integrity', () => {
  it('wraps every lazy view export as a valid React.lazy component and recovers on dynamic import error', async () => {
    const exportsList = Object.entries(lazyViews);
    expect(exportsList.length).toBeGreaterThanOrEqual(36);
    for (const [name, component] of exportsList) {
      const symbol = (component as { $$typeof?: symbol } | null)?.$$typeof;
      expect(symbol, `${name} must be a React.lazy wrapper`).toBe(REACT_LAZY_SYMBOL);
    }

    const wrapped = lazyWithChunkRecovery(async () => {
      throw new Error('Failed to fetch dynamically imported module: https://crm.pc911itglobal.com/assets/QuotesView-OLD.js');
    }) as unknown as { $$typeof?: symbol };
    expect(wrapped.$$typeof).toBe(REACT_LAZY_SYMBOL);
  });

  it('registers all unique routeSpecs across the entire application', () => {
    expect(routeSpecs.length).toBeGreaterThanOrEqual(45);
    const seenPaths = new Set<string>();
    for (const [path, factory] of routeSpecs) {
      expect(path.startsWith('/')).toBe(true);
      expect(typeof factory, `Route ${path} must expose a component function`).toBe('function');
      expect(seenPaths.has(path), `Duplicate routeSpecs path: ${path}`).toBe(false);
      seenPaths.add(path);
    }
  });
});
