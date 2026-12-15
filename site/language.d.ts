export type Language = 'en' | 'pl' | 'ru' | 'fr' | 'de' | 'es' | 'zh-Hans' | 'ja' | 'ko';
export const LANGUAGE_KEY: string;
export const LANGUAGES: readonly { id: Language; label: string }[];
export function parseLanguage(value: unknown): Language;
export function currentLanguage(): Language;
export function setLanguage(value: Language): void;
export function onLanguageChange(listener: (language: Language) => void): () => void;

type Params = Readonly<Record<string, string | number | (() => string)>>;

export function createLocalizer(catalogs: Record<Exclude<Language, 'en'>, Readonly<Record<string, string>>>): {
  translate(source: string, params?: Params): string;
  text(element: Element, source: string, params?: Params): void;
  attribute(element: Element, attr: string, source: string, params?: Params): void;
  refresh(root?: ParentNode): void;
};
