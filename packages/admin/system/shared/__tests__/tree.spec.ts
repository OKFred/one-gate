import { describe, it, expect, vi } from 'vitest';
import type { UserObj } from '@hodor/core/types/app';
import { menuRepository } from '../../menu/repository';
import menu from '../../menu/service';

describe('menu tree visibility', () => {
  const entries = [
    [1, null, ''],
    [2, 1, 'shown'],
    [3, 1, 'denied'],
    [4, 3, 'shown'],
    [5, null, ''],
    [6, 5, 'denied'],
    [7, 99, 'shown'],
    [8, 1, 'shown'],
    [9, null, 'shown'],
    [10, 11, 'shown'],
    [11, 10, 'shown'],
  ] as const;
  const rows = entries.map(([id, parentId, business]) => ({
    id,
    parentId,
    business,
    name: String(id),
    sort: id,
    icon: 'x',
    path: null,
    remark: null,
    isEnabled: true,
    creatorId: 1,
    updaterId: null,
    createTimeUtc: 1,
    updateTimeUtc: null,
  }));
  it('prunes orphan, empty, denied and cyclic branches while preserving sibling order', async () => {
    const lookup = vi.spyOn(menuRepository, 'getTreeMenus').mockResolvedValue(rows);
    const ensureLoaded = vi.fn();
    try {
      const actor = {
        profile: {},
        isSuperAdmin: false,
        ensureLoaded,
        permissions: [{ code: 'shown:read' }],
      } as unknown as UserObj;
      const filtered = await menu.tree.service({}, actor);
      expect(ensureLoaded).toHaveBeenCalledOnce();
      expect(filtered).toMatchObject([{ id: 1, children: [{ id: 2 }, { id: 8 }] }, { id: 9 }]);
      const all = await menu.tree.service({ showAll: true }, { isSuperAdmin: true } as UserObj);
      expect(all).toMatchObject([
        { id: 1, children: [{ id: 2 }, { id: 3, children: [{ id: 4 }] }, { id: 8 }] },
        { id: 5 },
        { id: 9 },
      ]);
      expect(lookup).toHaveBeenLastCalledWith(true);
    } finally {
      lookup.mockRestore();
    }
  });
});
