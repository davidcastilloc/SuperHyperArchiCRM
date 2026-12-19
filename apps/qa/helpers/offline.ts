import { expect, type BrowserContext, type Page } from '@playwright/test';

export interface OfflinePersistenceCheck {
  readonly indexedDbName?: string;
  readonly checkOpfs?: boolean;
}

/**
 * Executes an action while simulating offline network conditions, then
 * restores connectivity and verifies browser storage persistence.
 */
export async function withOfflineMode(
  context: BrowserContext,
  page: Page,
  action: () => Promise<void>,
  persistence: OfflinePersistenceCheck = {},
): Promise<void> {
  await context.setOffline(true);
  try {
    await action();
    await assertClientPersistence(page, persistence);
  } finally {
    await context.setOffline(false);
  }
}

/** Verifies IndexedDB / OPFS availability for TanStack Query offlineFirst state. */
export async function assertClientPersistence(
  page: Page,
  options: OfflinePersistenceCheck = {},
): Promise<void> {
  const result = await page.evaluate(async (opts) => {
    const idbSupported = typeof indexedDB !== 'undefined';
    let dbFound = true;
    if (opts.indexedDbName && idbSupported && typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      dbFound = dbs.some((d) => d.name === opts.indexedDbName);
    }

    let opfsAvailable = true;
    if (opts.checkOpfs) {
      opfsAvailable = Boolean(navigator.storage && typeof navigator.storage.getDirectory === 'function');
      if (opfsAvailable) {
        await navigator.storage.getDirectory();
      }
    }
    return { idbSupported, dbFound, opfsAvailable };
  }, options);

  expect(result.idbSupported, 'IndexedDB must be available for offline persistence').toBe(true);
  expect(result.dbFound, `Expected IndexedDB '${options.indexedDbName ?? ''}' to exist`).toBe(true);
  expect(result.opfsAvailable, 'Expected OPFS storage directory to be accessible').toBe(true);
}
