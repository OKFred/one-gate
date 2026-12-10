import { getTranslations, mergeTranslations } from '@/hooks/useTranslation';
import appLocales from './index';

// Login can change the preferred language without reloading the app.
for (const [language, defaults] of Object.entries(appLocales)) {
  mergeTranslations(language, { ...defaults, ...getTranslations(language) });
}
