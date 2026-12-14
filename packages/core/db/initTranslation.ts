import db from './index';
import { translationTable } from '../../admin/i18n/translation/model';
import { utils as translationUtils } from '../../admin/i18n/translation/service';
import { SUPER_ADMIN_ID } from './init';
import { sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';

import { aiTranslations } from '../../admin/ai/translation';
import { swarmTranslations } from '../../admin/swarm/translation';
import { i18nTranslations } from '../../admin/i18n/translation';
import { mailTranslations } from '../../admin/mail/translation';
import { maintenanceTranslations } from '../../admin/maintenance/translation';
import { recycleBinTranslations } from '../../admin/maintenance/recycle-bin/translation';
import { cloudflareUsageTranslations } from '../../admin/maintenance/cloudflare-usage/translation';
import { ossTranslations } from '../../admin/oss/translation';
import { dataTranslations } from '../../admin/data/translation';
import { attendanceTranslations } from '../../enterprise/organization/attendance/translation';
import { workflowTranslations } from '../../enterprise/executive/workflow/translation';
import { edmTranslations } from '../../enterprise/mail/edm/translation';
import { tenantTranslations } from '../../enterprise/tenant/translation';
import { assetTranslations } from '../../enterprise/asset/translation';

import { preferenceTranslations } from '../../personal/base/preference/translation';
import { financialTranslations } from '../../personal/financial/translation';
import { familyTranslations } from '../../personal/family/translation';
import { healthTranslations } from '../../personal/health/translation';
import { socialTranslations } from '../../personal/social/translation';
import { systemTranslations } from '../../admin/system/translation';
import { configTranslations } from '../../admin/rpa/config/translation';
import { baseTranslations } from '../../admin/base/translation';
import { mqttTranslations } from '../../admin/mqtt/translation';
import { voiceTranslations } from '../../admin/voice/translation';
import { sharedTranslations } from './translation/shared';
import type { BusinessKey } from '../types/business';
import type { LanguageCode } from './initLanguage';

export type BatchTranslationItem = {
  application: 'frontend' | 'backend';
  business: BusinessKey;
  tKey: string;
  langCodes: Record<LanguageCode, string>;
  isEnabled: boolean;
};

export type TranslationInputItem = {
  application?: string;
  tKey: string;
  langCodes: Record<LanguageCode, string>;
  isEnabled?: boolean;
};

export function mapTranslations(
  map: Partial<Record<BusinessKey, TranslationInputItem[]>>,
): BatchTranslationItem[] {
  const list: BatchTranslationItem[] = [];
  for (const [business, items] of Object.entries(map)) {
    if (!items) continue;
    for (const item of items) {
      list.push({
        application: item.application === 'backend' ? 'backend' : 'frontend',
        business: business as BusinessKey,
        tKey: item.tKey,
        isEnabled: item.isEnabled ?? true,
        langCodes: item.langCodes,
      });
    }
  }
  return list;
}

/**
 * 准备多语言翻译数据同步语句
 */
export async function prepareTranslation(options?: { reset?: boolean }) {
  const flattenedData: Array<{
    application: 'frontend' | 'backend';
    business: BusinessKey;
    tKey: string;
    langCode: string;
    tValue: string;
    isEnabled: boolean;
  }> = [];

  for (const item of initialTranslationData) {
    for (const [langCode, tValue] of Object.entries(item.langCodes)) {
      flattenedData.push({
        ...item,
        langCode,
        tValue,
      });
    }
  }

  const stats = {
    total: flattenedData.length,
    created: 0,
    updated: 0,
    skipped: 0,
  };

  const queries: BatchItem<'sqlite'>[] = [];

  if (options?.reset) {
    queries.push(db.delete(translationTable));
  }

  // 1. 预处理所有数据的哈希值 (并行处理)
  const mappedData = await Promise.all(
    flattenedData.map(async (item) => {
      const valueHash = await translationUtils.calculateSHA256(item.tValue);
      return {
        application: item.application,
        business: item.business,
        langCode: item.langCode,
        tKey: item.tKey,
        tValue: item.tValue,
        valueHash,
        remark: null,
        isEnabled: item.isEnabled,
        creatorId: SUPER_ADMIN_ID,
      };
    }),
  );

  // 2. 将数据拆分为小批次以规避 SQL 变量限制
  const BATCH_SIZE = 10;
  for (let i = 0; i < mappedData.length; i += BATCH_SIZE) {
    const batch = mappedData.slice(i, i + BATCH_SIZE);
    queries.push(
      db
        .insert(translationTable)
        .values(batch)
        .onConflictDoUpdate({
          target: [translationTable.tKey, translationTable.langCode],
          set: {
            tValue: sql`excluded.t_value`,
            valueHash: sql`excluded.value_hash`,
            isEnabled: sql`excluded.is_enabled`,
          },
        }),
    );
  }

  stats.created = mappedData.length;
  return { queries, stats };
}

export const initialTranslationData = mapTranslations({
  ...sharedTranslations,
  ...aiTranslations,
  ...swarmTranslations,
  ...i18nTranslations,
  ...mailTranslations,
  ...maintenanceTranslations,
  ...recycleBinTranslations,
  ...cloudflareUsageTranslations,
  ...dataTranslations,
  ...ossTranslations,
  ...attendanceTranslations,
  ...workflowTranslations,
  ...edmTranslations,
  'enterprise.tenant': tenantTranslations,
  'enterprise.asset': assetTranslations,

  ...preferenceTranslations,
  ...financialTranslations,
  ...familyTranslations,
  ...healthTranslations,
  ...socialTranslations,
  ...systemTranslations,
  ...configTranslations,
  ...baseTranslations,
  ...mqttTranslations,
  ...voiceTranslations,
}) satisfies BatchTranslationItem[];
