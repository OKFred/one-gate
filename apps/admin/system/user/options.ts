import type { components } from '@hodor/client/types/openapi';
import type { TreeOption } from '../tree/tree';

type Schemas = components['schemas'];
type UserFields = Schemas['admin.system.user.add.req'];
export type RegionOptionItem = Schemas['admin.i18n.region.listall.res']['data'][number];
export type LanguageOptionItem = Schemas['admin.i18n.language.listall.res']['data'][number];
export type RoleOptionItem = Schemas['admin.system.role.listall.res']['data'][number];
export type DepartmentTreeNode = TreeOption<number>;
export type SelectOptionPair = UserFields['roleArr'][number];
export type UserRecord = Schemas['admin.system.user.list.res']['data']['list'][number] &
  Partial<Pick<UserFields, 'departmentObj' | 'regionObj' | 'roleArr'>> &
  Record<string, unknown>;

export function getRegionDisplayLabel(region: RegionOptionItem, preferredLang?: string): string {
  const labels = region.labels ?? {};
  const localized = (preferredLang && labels[preferredLang]) || Object.values(labels).find(Boolean);
  const code = region.alpha2Code ?? '';
  return localized ? `${localized} (${code})` : code;
}

export function regionOption(region?: RegionOptionItem) {
  return region ? { value: region.id, label: region.alpha2Code ?? '' } : null;
}

export function roleOptions(roles: RoleOptionItem[], ids: number[]) {
  return ids.map((value) => ({
    value,
    label: roles.find((role) => role.id === value)?.name ?? String(value),
  }));
}

export function userOptions(
  departments: DepartmentTreeNode[],
  languages: LanguageOptionItem[],
  regions: RegionOptionItem[],
  roles: RoleOptionItem[],
  langCode?: string,
) {
  const names = new Map<number, string>();
  function visit(nodes: DepartmentTreeNode[]) {
    for (const node of nodes) {
      names.set(node.id, node.name);
      if (node.children) visit(node.children);
    }
  }
  visit(departments);
  const languageByCode = new Map(languages.map((item) => [item.langCode, item.nativeName]));
  const regionById = new Map(regions.map((item) => [item.id, item]));

  return {
    labels: {
      departmentId: ({ departmentId }: UserRecord) =>
        departmentId ? (names.get(departmentId) ?? '--') : '--',
      roleIdArr: ({ roleIdArr }: UserRecord) =>
        roleIdArr?.length
          ? roleOptions(roles, roleIdArr)
              .map(({ label }) => label)
              .join(', ')
          : '--',
      langCode: ({ langCode }: UserRecord) => languageByCode.get(langCode) || langCode || '--',
      regionId: ({ regionId }: UserRecord) => {
        if (!regionId) return '--';
        const region = regionById.get(regionId);
        return region ? getRegionDisplayLabel(region, langCode) : String(regionId);
      },
    },
    open(form: Partial<UserRecord>, editing: boolean, row?: UserRecord): Partial<UserRecord> {
      if (!editing) return { ...form, langCode: form.langCode || langCode || '' };
      if (!row) return form;
      const { departmentId, regionId, roleIdArr } = row;
      const name = departmentId && names.get(departmentId);
      return {
        ...form,
        departmentObj: departmentId && name ? { value: departmentId, label: name } : null,
        regionObj: regionOption(regionId ? regionById.get(regionId) : undefined),
        roleArr: roleOptions(roles, roleIdArr ?? []),
      };
    },
  };
}
