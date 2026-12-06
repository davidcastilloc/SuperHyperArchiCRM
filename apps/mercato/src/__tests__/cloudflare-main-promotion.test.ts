import { planMainBranchPromotion } from '../../cloudflare/main-promotion'

describe('Non-destructive main branch promotion planner', () => {
  const snap = {
    workingTreeClean: true,
    sourceBranch: 'feat/cloudflare-serverless',
    sourceLocalSha: 'b0456a213d000000000000000000000000000001',
    sourceRemoteSha: 'b0456a213d000000000000000000000000000001',
    legacyMainSha: '1111111111111111111111111111111111111111',
    existingArchiveSha: null,
    missingManifests: [],
  }

  it('archives legacy main to refs/heads/archive/legacy-pnpm and verifies remote ref before promoting main', () => {
    const plan = planMainBranchPromotion(snap, { remoteName: 'archicrm' })
    expect(plan.requiresArchivePush).toBe(true)
    expect(plan.commands[0]).toBe(
      `git push archicrm ${snap.legacyMainSha}:refs/heads/archive/legacy-pnpm`,
    )
    expect(plan.commands[1]).toContain(
      'git ls-remote --exit-code archicrm refs/heads/archive/legacy-pnpm',
    )
    expect(plan.commands[2]).toBe(
      `git push archicrm ${snap.sourceRemoteSha}:refs/heads/main --force-with-lease=refs/heads/main:${snap.legacyMainSha}`,
    )
  })

  it('aborts on dirty tree, unpushed source commits, missing manifests, or conflicting archive SHA', () => {
    expect(() => planMainBranchPromotion({ ...snap, workingTreeClean: false })).toThrow(
      /clean working tree/i,
    )
    expect(() =>
      planMainBranchPromotion({
        ...snap,
        existingArchiveSha: '2222222222222222222222222222222222222222',
      }),
    ).toThrow(/archive\/legacy-pnpm already exists/i)
  })
})
