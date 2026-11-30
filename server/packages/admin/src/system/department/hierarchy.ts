import { preventEmpty } from "@hodor/core/middleware/auth/prevention";
import { departmentRepository } from "./repository";

/** @description 根据ID获取部门名称 */
export async function getDepartmentNameById(
  id: number
): Promise<string | null> {
  return await departmentRepository.getDepartmentNameById(id);
}

/** @description 获取所有部门列表 */
async function getAllDepartments(
  isEnabled?: boolean
): Promise<{ name: string; id: number; parentId: number }[]> {
  return await departmentRepository.getAllDepartments(isEnabled);
}

/** @description 获取子孙部门的列表 */
export async function getDescendantDepartments(
  departmentId: number
): Promise<{ name: string; id: number; parentId: number }[] | null> {
  if (!departmentId) return null;
  const allDepartments = await getAllDepartments(true);
  const thisDepartment = allDepartments.find(
    (dept) => dept.id === departmentId
  );
  if (!thisDepartment) return null;
  // 递归查找子女部门
  function findSubDepartments(id: number): typeof allDepartments {
    const result: typeof allDepartments = [];
    for (const dept of allDepartments) {
      if (dept.parentId === id) {
        result.push(dept);
        result.push(...findSubDepartments(dept.id));
      }
    }
    return result;
  }
  return findSubDepartments(departmentId);
}

/** @description 获取祖先部门的列表 */
export async function getAncestorDepartments(departmentId: number): Promise<
  | {
      name: string;
      id: number;
      parentId: number;
    }[]
  | null
> {
  if (!departmentId) return null;
  const allDepartments = await getAllDepartments(true);
  const thisDepartment = allDepartments.find(
    (dept) => dept.id === departmentId
  );
  if (!thisDepartment) return null;
  // 递归查找祖先部门
  const ancestors: { name: string; id: number; parentId: number }[] = [];
  function findAncestors(id: number) {
    const dept = allDepartments.find((d) => d.id === id);
    if (dept && dept.parentId) {
      const parentDept = allDepartments.find((d) => d.id === dept.parentId);
      if (parentDept) {
        ancestors.push(parentDept);
        findAncestors(parentDept.id);
      }
    }
  }
  findAncestors(departmentId);
  return ancestors;
}

/** @description 获取父母部门的列表 */
export async function getParentDepartment(
  departmentId: number
): Promise<{ name: string; id: number; parentId: number } | null> {
  if (!departmentId) return null;
  const allDepartments = await getAllDepartments(true);
  const thisDepartment = allDepartments.find(
    (dept) => dept.id === departmentId
  );
  if (!thisDepartment) return null;
  const { parentId } = thisDepartment;
  if (!parentId) return null;
  const parentDept = allDepartments.find((dept) => dept.id === parentId);
  if (!parentDept) return null;
  return parentDept;
}

/** @description 获取子女部门的列表 */
export async function getChildDepartments(
  departmentId: number
): Promise<{ name: string; id: number; parentId: number }[] | null> {
  if (!departmentId) return null;
  const allDepartments = await getAllDepartments(true);
  const children = allDepartments.filter(
    (dept) => dept.parentId === departmentId
  );
  return children.length > 0 ? children : null;
}

/** @description 获取父母部门及其所有子孙部门的列表 */
export async function getParentAndItsDescendants(
  departmentId: number
): Promise<{ name: string; id: number; parentId: number }[] | null> {
  const parentDepartment = await getParentDepartment(departmentId);
  if (!parentDepartment) return null;
  const descendants = await getDescendantDepartments(parentDepartment.id);
  return [parentDepartment, ...(descendants || [])];
}

/** @description 获取同辈部门的列表 */
export async function getSiblingDepartments(
  departmentId: number
): Promise<{ name: string; id: number; parentId: number }[] | null> {
  const parentDepartment = await getParentDepartment(departmentId);
  if (!parentDepartment) return null;
  const allDepartments = await getAllDepartments(true);
  const siblings = allDepartments.filter(
    (dept) => dept.parentId === parentDepartment.id && dept.id !== departmentId
  );
  return siblings;
}

/** @description 验证部门是否存在 */
export async function verifyDepartment(departmentId: number) {
  const row = await departmentRepository.findById(departmentId);
  preventEmpty(row);
}

export const utils = {
  verifyDepartment,
  getDepartmentNameById,
  getDescendantDepartments,
  getAncestorDepartments,
  getParentDepartment,
  getChildDepartments,
  getSiblingDepartments,
  getParentAndItsDescendants,
};
