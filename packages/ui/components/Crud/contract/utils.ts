import type { MuiColor } from '@hodor/contracts/types';

const HASH_COLORS: readonly Exclude<MuiColor, 'default'>[] = [
  'primary',
  'secondary',
  'error',
  'info',
  'success',
  'warning',
];

export function resolveColorHash(input: string): MuiColor {
  if (!input) return 'default';
  return HASH_COLORS[input.charCodeAt(0) % HASH_COLORS.length];
}

export function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
