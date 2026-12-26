import { type IconProps as IconifyIconProps } from '@iconify/react';
export interface IconProps extends Omit<IconifyIconProps, 'icon'> {
  /**
   * 图标名称，支持以下格式：
   * - 格式: "material-symbols:home" 或 "material-symbols:home-outline"
   */
  name: string;
  /**
   * 图标大小，默认为 24
   */
  size?: number | string;
}
/**
 * 公共图标组件。离线构建内置菜单图标，未收录的名称使用文件夹图标。
 *
 * 使用方式：
 * <Icon name="material-symbols:home" />
 * <Icon name="material-symbols:home-outline" size={32} />
 *
 * 图标查询：https://icon-sets.iconify.design/material-symbols/
 */
declare const Icon: React.FC<IconProps>;
export default Icon;
