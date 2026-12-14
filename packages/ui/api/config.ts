import { createApiClient } from '@hodor/client/api/transport';
import { showGlobalNotification, showSnackbar } from '@/components/Notification';
import {
  authUtils,
  captureRequestAuthSession,
  isCurrentAuthSession,
  TOTP_GATE_REQUIRED_EVENT,
} from '@/utils/auth';
import { createTranslator } from '@/hooks/useTranslation';
import { loginPath } from '@/routes';
import { resolveApiErrorMessage } from './platform-errors';

export type {
  AxiosConfig,
  RequestGeneric,
  ResponseGeneric,
  UrlGeneric,
  DynamicApiRequestOptions,
} from '@hodor/client/api/transport';
export {
  classifyApiFailure,
  readApiErrorReference,
  type ApiFailure,
  type ApiErrorReference,
} from '@hodor/client/api/failure';

const production = import.meta.env.MODE === 'production';

export const { axiosPlus, postApiJson } = createApiClient(
  {
    baseURL: production ? import.meta.env.VITE_SERVER_URL : '',
    timeout: production ? 30000 : 180000,
  },
  {
    captureSession: captureRequestAuthSession,
    isCurrentSession: isCurrentAuthSession,
    isAuthPage() {
      const path = window.location.hash.slice(1);
      return path.startsWith(loginPath) || path.startsWith('/sso/callback');
    },
    onTotpRequired() {
      window.dispatchEvent(new Event(TOTP_GATE_REQUIRED_EVENT));
    },
    onUnauthorized(session) {
      const t = createTranslator(authUtils.getUserInfo()?.langCode);
      showGlobalNotification({
        message: t('error.sessionExpired'),
        type: 'warning',
        beforeClose: (_, __, done) => {
          // The user may already have signed in again while this notice was open.
          if (isCurrentAuthSession(session)) {
            authUtils.logout();
            window.location.hash = loginPath;
          }
          done();
        },
      });
    },
    onError({ response, message, fallback }) {
      const langCode = authUtils.getUserInfo()?.langCode;
      const translate = createTranslator(langCode);
      const text = resolveApiErrorMessage({
        data: response?.data,
        status: response?.status,
        headers: response?.headers,
        hasResponse: response !== undefined,
        langCode,
        translate,
        fallbackMessage: message || translate(fallback),
      });
      showSnackbar({ message: text, type: 'error' });
    },
  },
);
