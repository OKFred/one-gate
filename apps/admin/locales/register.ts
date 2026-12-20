import { mergeTranslations } from '@/hooks/useTranslation';
import appLocales from './index';

// Register app-specific business dictionary into appStatic layer (overrides UI defaults; remote DB hotfixes remain on top).
for (const [language, defaults] of Object.entries(appLocales)) {
  mergeTranslations(language, defaults);
}
