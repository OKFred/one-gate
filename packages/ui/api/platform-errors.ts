import { common as english } from '../locales/en-US/common';
import { common as chinese } from '../locales/zh-CN/common';
import { platformMessageKeys, readPlatformErrorCode } from '@hodor/client/api/platform-errors';

export { readPlatformErrorCode };

type LocalMessageKey = keyof typeof english & keyof typeof chinese;

export interface ApiErrorMessageOptions {
  data: unknown;
  status?: number;
  headers?: unknown;
  hasResponse: boolean;
  langCode?: string;
  translate: (key: string) => string;
  fallbackMessage: string;
}

/** Adapter fallback is bundled locally so login/bootstrap failures need no translation request. */
export function resolveApiErrorMessage(options: ApiErrorMessageOptions): string {
  const local = options.langCode?.toLowerCase().startsWith('zh') ? chinese : english;
  const message = (key: LocalMessageKey) => {
    const translated = options.translate(key);
    return translated === key ? local[key] : translated;
  };
  const platformCode = readPlatformErrorCode(options.data, options.status, options.headers);
  if (platformCode) return message(platformMessageKeys[platformCode]);
  if (!options.hasResponse) return message('error.networkOrServiceUnavailable');

  const data = options.data;
  if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') {
    if (
      data.message === 'errorHandler.unknownError' ||
      data.message === 'errorHandler.undefinedError' ||
      data.message === 'errorHandler.serverError'
    ) {
      return message('error.serverUnavailable');
    }
    if (data.message) return options.translate(data.message);
  }
  if (options.status === 429) return message('error.requestRateLimited');
  if (options.status !== undefined && options.status >= 500) {
    return message('error.serverUnavailable');
  }
  return options.fallbackMessage;
}
