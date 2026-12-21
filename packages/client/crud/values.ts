import {
  encodeBase64Utf8,
  evaluateCondition,
  getValueByPath,
  interpolateTemplate,
  resolvePayloadMap,
} from '@this-time-tech/web-core';

export {
  encodeBase64Utf8,
  evaluateCondition,
  getValueByPath,
  interpolateTemplate,
  resolvePayloadMap,
};

export function parseJsonStringArray(raw: unknown, fallback: readonly string[] = []): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed.map((item) => String(item));
    } catch {
      return [...fallback];
    }
  }
  return [...fallback];
}

export function parseJsonNumberArray(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => Number(item)).filter((n) => Number.isFinite(n));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((item) => Number(item)).filter((n) => Number.isFinite(n));
      }
    } catch {
      return [];
    }
  }
  return [];
}
