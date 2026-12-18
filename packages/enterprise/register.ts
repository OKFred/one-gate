import { registry } from './common/registry';
import { registerTenantReadGuard } from '@hodor/admin/common/registry';
import { assetProjection } from './asset/projection';
import { tenantGuard } from './tenant/context';

export function initEnterpriseRegistry(): void {
  registry.register('assetProjection', assetProjection);
  registerTenantReadGuard((tenantId, userId) =>
    tenantGuard({ tenantId, principal: { kind: 'user', userId }, capability: 'read' }),
  );
}
