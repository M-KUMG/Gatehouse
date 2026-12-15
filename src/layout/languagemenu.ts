import { currentLanguage, LANGUAGES, onLanguageChange, setLanguage } from '../i18n';
import { createRadioMenu } from './radiomenu';

export function createLanguageMenu(): HTMLElement {
  const choices = LANGUAGES.map((choice) => ({ ...choice, lang: choice.id }));
  return createRadioMenu('language-menu', 'Language', 'Change the interface language',
    choices, currentLanguage, setLanguage, onLanguageChange);
}
