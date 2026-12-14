export function permissionChecks(items: readonly { code: string; isEnabled: boolean }[]) {
  const permissionCodes = new Set(items.filter((item) => item.isEnabled).map((item) => item.code));
  return {
    permissionCodes,
    hasAnyPermission: (codes: readonly string[]) => codes.some((code) => permissionCodes.has(code)),
    hasAllPermissions: (codes: readonly string[]) =>
      codes.every((code) => permissionCodes.has(code)),
  };
}
