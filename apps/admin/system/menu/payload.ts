import type { components } from '@hodor/client/types/openapi';
import type { TreeValues } from '../tree/tree';

export const defaultIcon = 'material-symbols:folder';
type Menu = components['schemas']['admin.system.menu.add.req'];

export function menuPayload(
  values: TreeValues,
  { icon, path, sort }: Pick<Menu, 'icon' | 'path' | 'sort'>,
  business?: Menu['business'],
): Menu {
  return {
    ...values,
    icon: icon || defaultIcon,
    path: path || null,
    sort,
    business: business || null,
  };
}
