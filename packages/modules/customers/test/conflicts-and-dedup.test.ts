import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { customersConflictsCheckCommand } from '../src/commands/deals-and-conflicts.js';
import { customersLinksCreateCommand } from '../src/commands/party-links.js';
import { customersPartiesUpsertCommand } from '../src/commands/parties-upsert.js';
import { makeCustomersCtx, setupCustomersD1 } from './test-helpers.js';

describe('Conflict matcher & anti-duplicate party creation (Wave A2)', () => {
  beforeAll(async () => {
    await setupCustomersD1(env.DB);
  });

  it('detects conflicts on active/selected candidate, ignores diacritics/case, checks links, and rejects duplicate taxId/email when rejectOnDuplicate=true', async () => {
    const { ctx } = makeCustomersCtx(env.DB);

    const david = await customersPartiesUpsertCommand.handler(
      ctx,
      customersPartiesUpsertCommand.inputSchema.parse({
        clientMutationId: 'mut_david_1',
        partyKind: 'person',
        rolesMask: ['customer'],
        displayName: 'David Castillo',
        taxIdType: 'CEDULA',
        taxIdNumber: 'V-19.222.333',
        primaryEmail: 'david.castillo@example.com',
        rejectOnDuplicate: true,
      }),
    );

    const maria = await customersPartiesUpsertCommand.handler(
      ctx,
      customersPartiesUpsertCommand.inputSchema.parse({
        clientMutationId: 'mut_maria_1',
        partyKind: 'person',
        rolesMask: ['customer'],
        displayName: 'María José Pérez',
        taxIdType: 'CEDULA',
        taxIdNumber: 'V-20.111.222',
        primaryEmail: 'maria.jose@example.com',
        rejectOnDuplicate: true,
      }),
    );

    await customersLinksCreateCommand.handler(
      ctx,
      customersLinksCreateCommand.inputSchema.parse({
        clientMutationId: 'mut_link_1',
        fromPartyId: david.id,
        toPartyId: maria.id,
        linkType: 'company_contact',
        roleTitle: 'Representante Comercial',
      }),
    );

    // Selecting David Castillo and searching "David Castillo" MUST flag potential_conflict (not CLEAR 0).
    const selfSearch = await customersConflictsCheckCommand.handler(
      ctx,
      customersConflictsCheckCommand.inputSchema.parse({
        candidatePartyId: david.id,
        matterTitle: 'Verificación CRM',
        searchedTerms: ['David Castillo'],
      }),
    );
    expect(selfSearch.riskStatus).toBe('potential_conflict');
    expect(selfSearch.matchedParties.some((m) => m.partyId === david.id)).toBe(true);

    // Accent-insensitive and case-insensitive search ("maria jose perez")
    const accentSearch = await customersConflictsCheckCommand.handler(
      ctx,
      customersConflictsCheckCommand.inputSchema.parse({
        matterTitle: 'Evaluación conflicto',
        searchedTerms: ['maria jose perez'],
      }),
    );
    expect(accentSearch.riskStatus).toBe('potential_conflict');
    expect(accentSearch.matchedParties.some((m) => m.partyId === maria.id)).toBe(true);

    // Duplicate Tax ID rejected when rejectOnDuplicate is true on create
    await expect(
      customersPartiesUpsertCommand.handler(
        ctx,
        customersPartiesUpsertCommand.inputSchema.parse({
          clientMutationId: 'mut_dup_tax',
          rolesMask: ['customer'],
          displayName: 'Otro Registro',
          taxIdNumber: 'V-19.222.333',
          rejectOnDuplicate: true,
        }),
      ),
    ).rejects.toMatchObject({ code: 'DUPLICATE_PARTY', status: 409 });

    // Duplicate Email rejected when rejectOnDuplicate is true on create
    await expect(
      customersPartiesUpsertCommand.handler(
        ctx,
        customersPartiesUpsertCommand.inputSchema.parse({
          clientMutationId: 'mut_dup_email',
          rolesMask: ['customer'],
          displayName: 'Otro Registro Email',
          primaryEmail: 'DAVID.CASTILLO@EXAMPLE.COM',
          rejectOnDuplicate: true,
        }),
      ),
    ).rejects.toMatchObject({ code: 'DUPLICATE_PARTY', status: 409 });

    expect(david.id).toBeTruthy();
  });
});
