import { crmParties, crmPartyLinks, legMatters, type ShacD1Database } from '@shac/db-d1';
import { sha256Hex } from '@shac/kernel';
import { and, eq, isNull } from 'drizzle-orm';
import { parseRolesMaskJson, type PartyRole } from './identity.js';

export interface ConflictMatch {
  partyId: string;
  displayName: string;
  taxIdNumber: string | null;
  rolesMask: PartyRole[];
  matchedTerms: string[];
}

/** Strips accents, punctuation noise and normalizes case for conflict term comparison. */
export function normConflictText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function termMatchesHaystacks(
  termNorm: string,
  termTokens: readonly string[],
  haystacks: readonly string[],
): boolean {
  if (!termNorm) return false;
  for (const h of haystacks) {
    if (!h) continue;
    if (h.includes(termNorm)) return true;
    if (termTokens.length >= 2 && termTokens.every((tk) => h.includes(tk))) return true;
  }
  return false;
}

export async function searchConflictParties(
  db: ShacD1Database,
  tenantId: string,
  searchedTerms: string[],
  _candidatePartyId?: string | null,
): Promise<ConflictMatch[]> {
  const uniqueTerms = Array.from(
    new Set(searchedTerms.map((t) => t.trim()).filter((t) => t.length > 0)),
  );
  if (uniqueTerms.length === 0) return [];

  const termChecks = await Promise.all(
    uniqueTerms.map(async (term) => {
      const lowerNorm = normConflictText(term);
      const tokens = lowerNorm.split(' ').filter((tk) => tk.length >= 2);
      const normTax = term.toUpperCase().replace(/[\s.-]+/g, '');
      const taxHash = normTax.length > 0 ? await sha256Hex(normTax) : null;
      const emailHash = term.includes('@') ? await sha256Hex(term.toLowerCase()) : null;
      return { term, lowerNorm, tokens, normTax, taxHash, emailHash };
    }),
  );

  const [candidates, links] = await db.batch([
    db
      .select({
        id: crmParties.id,
        displayName: crmParties.displayName,
        legalName: crmParties.legalName,
        taxIdNumber: crmParties.taxIdNumber,
        taxIdHash: crmParties.taxIdHash,
        primaryEmail: crmParties.primaryEmail,
        emailHash: crmParties.emailHash,
        rolesMaskJson: crmParties.rolesMaskJson,
        customFields: crmParties.customFields,
      })
      .from(crmParties)
      .where(and(eq(crmParties.tenantId, tenantId), isNull(crmParties.deletedAt)))
      .limit(500),
    db
      .select({
        fromPartyId: crmPartyLinks.fromPartyId,
        toPartyId: crmPartyLinks.toPartyId,
        linkType: crmPartyLinks.linkType,
        roleTitle: crmPartyLinks.roleTitle,
      })
      .from(crmPartyLinks)
      .where(and(eq(crmPartyLinks.tenantId, tenantId), isNull(crmPartyLinks.deletedAt)))
      .limit(500),
  ]);

  let matters: Array<{
    clientPartyId: string;
    referenceNumber: string;
    title: string;
    description: string | null;
    customFields: string;
  }> = [];
  try {
    matters = await db
      .select({
        clientPartyId: legMatters.clientPartyId,
        referenceNumber: legMatters.referenceNumber,
        title: legMatters.title,
        description: legMatters.description,
        customFields: legMatters.customFields,
      })
      .from(legMatters)
      .where(and(eq(legMatters.tenantId, tenantId), isNull(legMatters.deletedAt)))
      .limit(300);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('no such table')) throw err;
  }

  const partyNameById = new Map(candidates.map((c) => [c.id, normConflictText(c.displayName)]));
  const extraHaystacks = new Map<string, string[]>();
  const pushExtra = (partyId: string, val: string | null | undefined) => {
    if (!val) return;
    const norm = normConflictText(val);
    if (!norm) return;
    const arr = extraHaystacks.get(partyId) ?? [];
    arr.push(norm);
    extraHaystacks.set(partyId, arr);
  };

  for (const l of links) {
    const fromName = partyNameById.get(l.fromPartyId);
    const toName = partyNameById.get(l.toPartyId);
    if (toName) pushExtra(l.fromPartyId, `${toName} ${l.roleTitle ?? ''}`);
    if (fromName) pushExtra(l.toPartyId, `${fromName} ${l.roleTitle ?? ''}`);
  }
  for (const m of matters) {
    pushExtra(m.clientPartyId, `${m.referenceNumber} ${m.title} ${m.description ?? ''} ${m.customFields ?? ''}`);
  }

  const matches: ConflictMatch[] = [];
  for (const row of candidates) {
    const baseHaystacks = [
      normConflictText(row.displayName),
      row.legalName ? normConflictText(row.legalName) : '',
      row.taxIdNumber ? normConflictText(row.taxIdNumber) : '',
      row.taxIdNumber ? row.taxIdNumber.replace(/[\s.-]+/g, '').toLowerCase() : '',
      row.primaryEmail ? normConflictText(row.primaryEmail) : '',
      row.customFields ? normConflictText(row.customFields) : '',
      ...(extraHaystacks.get(row.id) ?? []),
    ];

    const matchedTerms = termChecks
      .filter((tc) => {
        const textMatch = termMatchesHaystacks(tc.lowerNorm, tc.tokens, baseHaystacks);
        const taxNormMatch = tc.normTax.length >= 4 && baseHaystacks.some((h) => h.includes(tc.normTax.toLowerCase()));
        const hashMatch =
          (tc.taxHash !== null && row.taxIdHash === tc.taxHash) ||
          (tc.emailHash !== null && row.emailHash === tc.emailHash);
        return textMatch || taxNormMatch || hashMatch;
      })
      .map((tc) => tc.term);

    if (matchedTerms.length > 0) {
      matches.push({
        partyId: row.id,
        displayName: row.displayName,
        taxIdNumber: row.taxIdNumber,
        rolesMask: parseRolesMaskJson(row.rolesMaskJson),
        matchedTerms,
      });
    }
  }

  return matches;
}
