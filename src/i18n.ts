import { createLocalizer } from '../site/language.js';
import { POLISH } from './polish';
import ru from './locales/ru.json';
import fr from './locales/fr.json';
import de from './locales/de.json';
import es from './locales/es.json';
import zhHans from './locales/zh-Hans.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';

export { currentLanguage, LANGUAGES, onLanguageChange, setLanguage } from '../site/language.js';
export const { translate: t, text: uiText, attribute: uiAttribute, refresh: refreshTranslations } =
  createLocalizer({ pl: POLISH, ru, fr, de, es, 'zh-Hans': zhHans, ja, ko });
