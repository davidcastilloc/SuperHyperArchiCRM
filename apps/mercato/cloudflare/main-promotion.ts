import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const SHA_RE = /^[0-9a-f]{40}$/i
const ARCHIVE_REF = 'refs/heads/archive/legacy-pnpm' as const
const TARGET_REF = 'refs/heads/main' as const
const REQUIRED_SERVERLESS_MANIFESTS = [
  'apps/mercato/wrangler.jsonc',
  'apps/jobs-worker/wrangler.jsonc',
  'apps/agents-worker/wrangler.jsonc',
] as const

export interface MainPromotionSnapshot {
  readonly workingTreeClean: boolean
  readonly sourceBranch: string
  readonly sourceLocalSha: string
  readonly sourceRemoteSha: string
  readonly legacyMainSha: string
  readonly existingArchiveSha: string | null
  readonly missingManifests: string[]
}

export interface MainPromotionPlan {
  readonly archiveRef: typeof ARCHIVE_REF
  readonly targetRef: typeof TARGET_REF
  readonly archiveTargetSha: string
  readonly promotedMainSha: string
  readonly requiresArchivePush: boolean
  readonly commands: string[]
}

function assertValidSha(label: string, value: string): string {
  const trimmed = value.trim()
  if (!SHA_RE.test(trimmed)) {
    throw new Error(`Invalid Git SHA for ${label}: "${value}"`)
  }
  return trimmed.toLowerCase()
}

export function planMainBranchPromotion(
  snapshot: MainPromotionSnapshot,
  options?: { readonly remoteName?: string; readonly expectedArchiveSha?: string },
): MainPromotionPlan {
  if (!snapshot.workingTreeClean) {
    throw new Error('Refusing main branch promotion without a clean working tree')
  }
  if (snapshot.missingManifests.length > 0) {
    throw new Error(
      `Refusing main branch promotion; missing required Cloudflare manifests: ${snapshot.missingManifests.join(', ')}`,
    )
  }

  const remote = (options?.remoteName ?? 'archicrm').trim()
  if (!remote || /\s/.test(remote)) {
    throw new Error(`Invalid Git remote name: "${remote}"`)
  }

  const sourceLocalSha = assertValidSha('sourceLocalSha', snapshot.sourceLocalSha)
  const sourceRemoteSha = assertValidSha('sourceRemoteSha', snapshot.sourceRemoteSha)
  if (sourceLocalSha !== sourceRemoteSha) {
    throw new Error(
      `Source branch "${snapshot.sourceBranch}" has unpushed local commits (${sourceLocalSha} != ${sourceRemoteSha})`,
    )
  }

  const legacyMainSha = assertValidSha('legacyMainSha', snapshot.legacyMainSha)
  const expectedArchive = options?.expectedArchiveSha
    ? assertValidSha('expectedArchiveSha', options.expectedArchiveSha)
    : legacyMainSha
  const existingArchiveSha = snapshot.existingArchiveSha
    ? assertValidSha('existingArchiveSha', snapshot.existingArchiveSha)
    : null

  if (existingArchiveSha && existingArchiveSha !== expectedArchive) {
    throw new Error(
      `Ref archive/legacy-pnpm already exists at ${existingArchiveSha} (expected ${expectedArchive})`,
    )
  }

  const requiresArchivePush = existingArchiveSha === null
  const commands: string[] = []
  if (requiresArchivePush) {
    commands.push(`git push ${remote} ${legacyMainSha}:${ARCHIVE_REF}`)
  }
  commands.push(`git ls-remote --exit-code ${remote} ${ARCHIVE_REF}`)
  commands.push(
    `git push ${remote} ${sourceRemoteSha}:${TARGET_REF} --force-with-lease=${TARGET_REF}:${legacyMainSha}`,
  )

  return {
    archiveRef: ARCHIVE_REF,
    targetRef: TARGET_REF,
    archiveTargetSha: expectedArchive,
    promotedMainSha: sourceRemoteSha,
    requiresArchivePush,
    commands,
  }
}

function parseLsRemoteSha(raw: string): string | null {
  const firstToken = raw.trim().split(/\s+/)[0] ?? ''
  return SHA_RE.test(firstToken) ? firstToken.toLowerCase() : null
}

export function inspectMainPromotionSnapshot(options: {
  readonly remoteName: string
  readonly sourceBranch: string
  readonly repoRoot: string
  readonly runGit: (args: readonly string[]) => string
}): MainPromotionSnapshot {
  const { remoteName, sourceBranch, repoRoot, runGit } = options
  const workingTreeClean = runGit(['status', '--porcelain']).trim().length === 0
  const missingManifests = REQUIRED_SERVERLESS_MANIFESTS.filter(
    (rel) => !existsSync(path.join(repoRoot, rel)),
  )
  const sourceLocalSha = runGit(['rev-parse', '--verify', sourceBranch]).trim()
  const sourceRemoteSha =
    parseLsRemoteSha(runGit(['ls-remote', remoteName, `refs/heads/${sourceBranch}`])) ?? ''
  const legacyMainSha = parseLsRemoteSha(runGit(['ls-remote', remoteName, TARGET_REF])) ?? ''
  const existingArchiveSha = parseLsRemoteSha(
    runGit(['ls-remote', remoteName, ARCHIVE_REF]),
  )

  return {
    workingTreeClean,
    sourceBranch,
    sourceLocalSha,
    sourceRemoteSha,
    legacyMainSha,
    existingArchiveSha,
    missingManifests,
  }
}

export function executeMainBranchPromotion(options: {
  readonly remoteName?: string
  readonly sourceBranch?: string
  readonly execute?: boolean
  readonly expectedArchiveSha?: string
  readonly repoRoot?: string
  readonly runGit?: (args: readonly string[]) => string
}): MainPromotionPlan & { readonly executed: boolean } {
  const remoteName = options.remoteName ?? 'archicrm'
  const sourceBranch = options.sourceBranch ?? 'feat/cloudflare-serverless'
  const repoRoot = options.repoRoot ?? process.cwd()
  const runGit =
    options.runGit ??
    ((args: readonly string[]) =>
      execFileSync('git', [...args], { cwd: repoRoot, encoding: 'utf8' }))

  const snapshot = inspectMainPromotionSnapshot({
    remoteName,
    sourceBranch,
    repoRoot,
    runGit,
  })
  const plan = planMainBranchPromotion(snapshot, {
    remoteName,
    expectedArchiveSha: options.expectedArchiveSha,
  })

  if (options.execute !== true) {
    return { ...plan, executed: false }
  }

  if (plan.requiresArchivePush) {
    runGit(['push', remoteName, `${plan.archiveTargetSha}:${ARCHIVE_REF}`])
  }
  const verifiedArchiveRaw = runGit(['ls-remote', '--exit-code', remoteName, ARCHIVE_REF])
  const verifiedArchiveSha = parseLsRemoteSha(verifiedArchiveRaw)
  if (verifiedArchiveSha !== plan.archiveTargetSha) {
    throw new Error(
      `Archive verification mismatch on ${remoteName}/${ARCHIVE_REF}: got ${verifiedArchiveSha ?? 'missing'}`,
    )
  }

  runGit([
    'push',
    remoteName,
    `${plan.promotedMainSha}:${TARGET_REF}`,
    `--force-with-lease=${TARGET_REF}:${snapshot.legacyMainSha}`,
  ])
  return { ...plan, executed: true }
}
