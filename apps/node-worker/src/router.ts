import { assertOrgScope } from '@shac/db-d1';
import { AppError, createProfileLoader, type ProfileLoader } from '@shac/kernel';
import { createAuditChainRoutes } from './audit-chain-routes.js';
import {
  catalogLabelsBatchCommand,
  catalogPricingQuoteCommand,
  catalogProductsListCommand,
  catalogProductsUpsertCommand,
  catalogRatesUpsertCommand,
} from '@shac/mod-catalog';
import {
  customersConflictsCheckCommand,
  customersDealsCreateCommand,
  customersDealsListCommand,
  customersDealsStageCommand,
  customersInteractionsListCommand,
  customersInteractionsUpsertCommand,
  customersLinksCreateCommand,
  customersPartiesListCommand,
  customersPartiesUpsertCommand,
} from '@shac/mod-customers';
import {
  iamApiKeysCreateCommand,
  iamDelegationIssuePinCommand,
  iamOrgsCreateCommand,
  iamOrgsListCommand,
} from '@shac/mod-iam';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import { createAiStaffRoutes } from './ai-staff-routes.js';
import { createAiKbRoutes } from './ai-kb-routes.js';
import { createAiPublicRoutes } from './ai-public-routes.js';
import { createAuthRoutes } from './auth-routes.js';
import {
  createBranchPosRoutes,
  createBranchRoutes,
} from './branch-routes.js';
import { createCatalogExtRoutes } from './catalog-ext-routes.js';
import { createClinicalEhrRoutes } from './clinical-ehr-routes.js';
import {
  authenticateWorkerActor,
  hasExplicitAuthHeader,
  jsonCommandHandler,
  onWorkerError,
  resolveWorkerActor,
  queryCommandHandler,
  type HonoEnv,
} from './command-registry.js';
import { createConnectorsRoutes } from './connectors-routes.js';
import { createAdaptiveCorsMiddleware } from './cors.js';
import { createCustomFieldsRoutes } from './custom-fields-routes.js';
import { createFederationRoutes } from './federation-routes.js';
import { createFinanceGaapRoutes } from './finance-gaap-routes.js';
import { createFormsWorkflowsRoutes } from './forms-workflows-routes.js';
import { createHospitalityCondoRoutes } from './hospitality-condo-routes.js';
import { createIamAdminRoutes } from './iam-admin-routes.js';
import { createLegalEdiscoveryRoutes } from './legal-ediscovery-routes.js';
import { createLegalPracticeRoutes } from './legal-practice-routes.js';
import { createMediaAndWebhooksRoutes } from './media-and-webhooks-routes.js';
import { createPhysicalHeliosRoutes } from './physical-helios-routes.js';
import { createPublicPortalRoutes } from './public-portal-routes.js';
import { createStaffRoutes } from './staff-routes.js';
import { createWmsFleetLabelsRoutes } from './wms-fleet-labels-routes.js';
import { buildMcpServerForRequest } from './mcp-server.js';
import {
  createPosRoutes,
  createRegionalRoutes,
  createWmsRoutes,
} from './pos-wms-registry.js';
import {
  createAutomationRoutes,
  createCasesRoutes,
  createFinanceRoutes,
  createPortalRoutes,
  createServicesRoutes,
} from './phase7-registry.js';
import { createPhysicalRoutes } from './phase8-registry.js';
import {
  createLeasesRoutes,
  createSpacesRoutes,
} from './spaces-leases-registry.js';
import {
  createStudioBlueprintReadHandler,
  systemStudioPublishBlueprintCommand,
  systemStudioRollbackBlueprintCommand,
} from './studio-blueprint-routes.js';
import {
  createSystemRoutes,
  setProfileInvalidator,
  systemAppStoreToggleCommand,
  systemGetProfileCommand,
} from './system-routes.js';

export type { WorkerEnv } from './command-registry.js';

const defaultProfileLoader = createProfileLoader();
const adaptiveCors = createAdaptiveCorsMiddleware<HonoEnv>();

export function invalidateProfileCache(): void {
  defaultProfileLoader.invalidate();
}

function createWorkerApp(
  profileLoader: ProfileLoader = defaultProfileLoader,
) {
  setProfileInvalidator(() => profileLoader.invalidate());
  return new Hono<HonoEnv>()
    .use('*', async (c, next) => {
      if (c.req.path.startsWith('/api/public/ai')) return next();
      return adaptiveCors(c, next);
    })
    .onError(onWorkerError)
    .get('/api/health', (c) =>
      c.json({ ok: true, service: 'shac-node-worker' }, 200),
    )
    .get('/ws/branch/:branchId', async (c) => {
      if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
        return c.text('Expected Upgrade: websocket', 426);
      }
      const tenantId = c.req.query('tenantId') ?? 'ten_1';
      const branchId = c.req.param('branchId');
      const stub = c.env.BRANCH_DO.get(c.env.BRANCH_DO.idFromName(`${tenantId}:${branchId}`));
      return stub.fetch('https://branch/ws', c.req.raw);
    })
    .get('/api/branch/:branchId/realtime/ws', async (c) => {
      if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
        return c.text('Expected Upgrade: websocket', 426);
      }
      const tenantId = c.req.query('tenantId') ?? 'ten_1';
      const branchId = c.req.param('branchId');
      const url = new URL(c.req.url);
      const stub = c.env.BRANCH_DO.get(c.env.BRANCH_DO.idFromName(`${tenantId}:${branchId}`));
      return stub.fetch(`https://branch/branch/realtime/ws${url.search}`, c.req.raw);
    })
    .route('/api/audit-chain', createAuditChainRoutes(profileLoader))
    .route('/api/auth', createAuthRoutes(profileLoader))
    .route('/api', createPublicPortalRoutes())
    .get('/api/iam/orgs', queryCommandHandler(iamOrgsListCommand, profileLoader))
    .post('/api/iam/orgs', jsonCommandHandler(iamOrgsCreateCommand, profileLoader))
    .post(
      '/api/iam/api-keys',
      jsonCommandHandler(iamApiKeysCreateCommand, profileLoader),
    )
    .post(
      '/api/iam/delegation/pins',
      jsonCommandHandler(iamDelegationIssuePinCommand, profileLoader),
    )
    .get(
      '/api/customers/parties',
      queryCommandHandler(customersPartiesListCommand, profileLoader),
    )
    .post(
      '/api/customers/parties',
      jsonCommandHandler(customersPartiesUpsertCommand, profileLoader),
    )
    .post(
      '/api/customers/links',
      jsonCommandHandler(customersLinksCreateCommand, profileLoader),
    )
    .get(
      '/api/customers/deals',
      queryCommandHandler(customersDealsListCommand, profileLoader),
    )
    .post(
      '/api/customers/deals',
      jsonCommandHandler(customersDealsCreateCommand, profileLoader),
    )
    .post(
      '/api/customers/deals/stage',
      jsonCommandHandler(customersDealsStageCommand, profileLoader),
    )
    .get(
      '/api/customers/interactions',
      queryCommandHandler(customersInteractionsListCommand, profileLoader),
    )
    .post(
      '/api/customers/interactions',
      jsonCommandHandler(customersInteractionsUpsertCommand, profileLoader),
    )
    .delete('/api/customers/interactions/:id', async (c) => {
      const auth = await authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'customers',
        'customers.parties.write',
      );
      const id = c.req.param('id').trim();
      const row = await c.env.DB.prepare(
        `SELECT i.id, i.tenant_id, i.org_id, o.tree_path
         FROM crm_interactions_and_tasks i
         LEFT JOIN iam_organizations o ON o.id = i.org_id AND o.tenant_id = i.tenant_id AND o.deleted_at IS NULL
         WHERE i.id = ?1 AND i.tenant_id = ?2 AND i.deleted_at IS NULL LIMIT 1`,
      )
        .bind(id, auth.actor.tenantId)
        .first<{ id: string; tenant_id: string; org_id: string; tree_path: string | null }>();
      if (!row) {
        throw new AppError('NOT_FOUND', 404, `Interaction '${id}' not found`);
      }
      assertOrgScope(
        auth.actor,
        row.tenant_id,
        row.tree_path ?? (row.org_id === auth.actor.orgId ? auth.actor.orgPath : '/__out_of_scope__'),
      );
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `UPDATE crm_interactions_and_tasks SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3`,
      )
        .bind(nowSec, id, auth.actor.tenantId)
        .run();
      return c.json({ ok: true, id }, 200);
    })
    .post(
      '/api/customers/conflict-checks',
      jsonCommandHandler(customersConflictsCheckCommand, profileLoader),
    )
    .get(
      '/api/catalog/products',
      queryCommandHandler(catalogProductsListCommand, profileLoader),
    )
    .post(
      '/api/catalog/products',
      jsonCommandHandler(catalogProductsUpsertCommand, profileLoader),
    )
    .post(
      '/api/catalog/pricing/quote',
      jsonCommandHandler(catalogPricingQuoteCommand, profileLoader),
    )
    .post(
      '/api/catalog/rates',
      jsonCommandHandler(catalogRatesUpsertCommand, profileLoader),
    )
    .post(
      '/api/catalog/labels/batches',
      jsonCommandHandler(catalogLabelsBatchCommand, profileLoader),
    )
    .route('/api/regional', createRegionalRoutes(profileLoader))
    .route('/api/pos', createPosRoutes(profileLoader))
    .route('/api/wms', createWmsRoutes(profileLoader))
    .route('/api/spaces', createSpacesRoutes(profileLoader))
    .route('/api/leases', createLeasesRoutes(profileLoader))
    .route('/api/services', createServicesRoutes(profileLoader))
    .route('/api/cases', createCasesRoutes(profileLoader))
    .route('/api/finance', createFinanceRoutes(profileLoader))
    .route('/api/portal', createPortalRoutes(profileLoader))
    .route('/api/automation', createAutomationRoutes(profileLoader))
    .route('/api/physical', createPhysicalRoutes(profileLoader))
    .route('/api/branch/inventory', createBranchRoutes(profileLoader))
    .route('/api/branch/pos', createBranchPosRoutes(profileLoader))
    .route('/api/federation', createFederationRoutes(profileLoader))
    .get(
      '/api/system/profile',
      queryCommandHandler(systemGetProfileCommand, profileLoader),
    )
    .post(
      '/api/system/app-store/toggle',
      jsonCommandHandler(systemAppStoreToggleCommand, profileLoader),
    )
    .get('/api/system/studio/blueprint', createStudioBlueprintReadHandler(profileLoader, resolveWorkerActor))
    .post('/api/system/studio/blueprint', jsonCommandHandler(systemStudioPublishBlueprintCommand, profileLoader))
    .post('/api/system/studio/blueprint/rollback', jsonCommandHandler(systemStudioRollbackBlueprintCommand, profileLoader))
    .route('/api/system', createCustomFieldsRoutes(profileLoader))
    .route('/api', createMediaAndWebhooksRoutes(profileLoader))
    .route('/api', createWmsFleetLabelsRoutes(profileLoader))
    .route('/api', createClinicalEhrRoutes(profileLoader))
    .route('/api', createLegalPracticeRoutes(profileLoader))
    .route('/api', createLegalEdiscoveryRoutes(profileLoader))
    .route('/api', createHospitalityCondoRoutes(profileLoader))
    .route('/api', createPhysicalHeliosRoutes(profileLoader))
    .route('/api', createFinanceGaapRoutes(profileLoader))
    .route('/api/staff', createStaffRoutes(profileLoader))
    .route('/api', createIamAdminRoutes(profileLoader))
    .route('/api', createCatalogExtRoutes(profileLoader))
    .route('/api', createFormsWorkflowsRoutes(profileLoader))
    .route('/api', createConnectorsRoutes(profileLoader))
    .route('/api/ai/staff', createAiStaffRoutes(profileLoader))
    .route('/api/ai/kb', createAiKbRoutes(profileLoader))
    .route('/api/public/ai', createAiPublicRoutes(profileLoader))
    .route(
      '/api/system',
      createSystemRoutes(profileLoader, authenticateWorkerActor),
    )
    .all('/mcp', async (c) => {
      if (!hasExplicitAuthHeader(c.req.raw.headers)) {
        throw new AppError('UNAUTHORIZED', 401, 'Authentication required for /mcp');
      }
      const profile = await profileLoader.load(c.env.CONFIG_KV);
      const actor = await resolveWorkerActor(c.env, c.req.raw.headers, profile);
      if (!actor) {
        throw new AppError('UNAUTHORIZED', 401, 'Invalid or expired authentication for /mcp');
      }
      const requestId = c.req.header('X-Request-Id') ?? crypto.randomUUID();
      const server = await buildMcpServerForRequest(
        c.env,
        c.req.raw.headers,
        profileLoader,
        requestId,
      );
      const handler = createMcpHandler(() => server, { legacy: 'stateless' });
      return handler.fetch(c.req.raw);
    });
}

export const workerApp = createWorkerApp();
export type AppRouter = typeof workerApp;
