import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import * as AssetAPI from '@/api/enterprise/asset';
import { permissions, usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import { QueryStatus } from './shared';
import {
  formatTime,
  useRequestScope,
  useScopedQuery,
  type QueryRefreshResult,
} from './sharedHooks';
import { AssetIdentifiersTab } from './asset-details/AssetIdentifiersTab';
import { AssetRelationshipsTab } from './asset-details/AssetRelationshipsTab';
import { AssetMappingResolver } from './asset-details/AssetMappingResolver';

export function AssetDetails({
  tenantId,
  id,
  canEdit,
  onClose,
  onChanged,
}: {
  tenantId: number;
  id: number;
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => Promise<QueryRefreshResult>;
}) {
  const t = useTranslation();
  const { hasAllPermissions } = usePermission();
  const scope = useRequestScope(`asset-detail:${tenantId}:${id}`);
  const [tab, setTab] = useState('overview');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const detail = useScopedQuery(
    scope,
    'detail',
    async (requestOptions) =>
      (await AssetAPI.getFn({ ...requestOptions, data: { tenantId, id } })).data.data,
  );
  const changed = async () => {
    const results = await Promise.all([detail.refresh(), onChanged()]);
    if (results.every((result) => result !== 'stale'))
      setRefreshFailed(results.some((result) => result === 'failed'));
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" aria-labelledby="asset-detail-title">
      <DialogTitle id="asset-detail-title">
        {t('assetManagement.details')}
        {detail.data ? ` · ${detail.data.name}` : ''}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          {refreshFailed && (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" onClick={() => void changed()}>
                  {t('common.refresh')}
                </Button>
              }
            >
              {t('assetManagement.refreshFailed')}
            </Alert>
          )}
          <QueryStatus loading={detail.loading} failed={detail.failed} refresh={detail.refresh} />
          {detail.data && (
            <>
              {detail.data.status === 'retired' && (
                <Alert severity="info">{t('assetManagement.retiredHelp')}</Alert>
              )}
              <Tabs
                value={tab}
                onChange={(_, value: string) => setTab(value)}
                variant="scrollable"
                scrollButtons="auto"
                aria-label={t('assetManagement.details')}
              >
                {['overview', 'identifiers', 'assignments', 'bindings'].map((value) => (
                  <Tab key={value} value={value} label={t(`assetManagement.${value}`)} />
                ))}
                {hasAllPermissions([permissions.enterprise.asset.mapping.read]) && (
                  <Tab value="resolve" label={t('assetManagement.resolve')} />
                )}
              </Tabs>
              {tab === 'overview' && (
                <Stack spacing={1}>
                  <Typography sx={{ overflowWrap: 'anywhere' }}>
                    {t('assetManagement.assetId')}: {detail.data.assetId}
                  </Typography>
                  <Typography>
                    {t('column.id')}: {detail.data.id}
                  </Typography>
                  <Typography>
                    {t('assetManagement.assetCode')}: {detail.data.assetCode ?? '—'}
                  </Typography>
                  <Typography>
                    {t('assetManagement.category')}:{' '}
                    {t(`assetManagement.category.${detail.data.category}`)}
                  </Typography>
                  <Typography>
                    {t('assetManagement.brand')}: {detail.data.brand ?? '—'} ·{' '}
                    {t('assetManagement.model')}: {detail.data.model ?? '—'}
                  </Typography>
                  <Typography>
                    {t('column.status')}: {t(`assetManagement.status.${detail.data.status}`)}
                  </Typography>
                  <Typography>
                    {t('assetManagement.reason')}: {detail.data.stateReason ?? '—'}
                  </Typography>
                  <Typography>
                    {t('column.remark')}: {detail.data.remark ?? '—'}
                  </Typography>
                  <Typography>
                    {t('column.updateTime')}: {formatTime(detail.data.updateTimeUtc)}
                  </Typography>
                </Stack>
              )}
              {tab === 'identifiers' && (
                <AssetIdentifiersTab
                  asset={detail.data}
                  canEdit={canEdit && detail.data.status === 'active'}
                  changed={changed}
                />
              )}
              {tab === 'assignments' && (
                <AssetRelationshipsTab
                  key="assignments"
                  kind="assignment"
                  asset={detail.data}
                  canEdit={canEdit && detail.data.status === 'active'}
                  changed={changed}
                />
              )}
              {tab === 'bindings' && (
                <AssetRelationshipsTab
                  key="bindings"
                  kind="binding"
                  asset={detail.data}
                  canEdit={canEdit && detail.data.status === 'active'}
                  changed={changed}
                />
              )}
              {tab === 'resolve' &&
                hasAllPermissions([permissions.enterprise.asset.mapping.read]) && (
                  <AssetMappingResolver tenantId={tenantId} />
                )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => void detail.refresh()}>{t('common.refresh')}</Button>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
