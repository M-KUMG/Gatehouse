// Shared by the static pages and the app bundle. The preference belongs to the origin, not a project.
export const LANGUAGE_KEY = 'gatehouse.language';
export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'pl', label: 'Polski' },
  { id: 'ru', label: 'Русский' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'es', label: 'Español' },
  { id: 'zh-Hans', label: '简体中文' },
  { id: 'ja', label: '日本語' },
  { id: 'ko', label: '한국어' },
];
const supported = new Set(LANGUAGES.map(({ id }) => id));

export function parseLanguage(value) {
  return supported.has(value) ? value : 'en';
}

let language = 'en';
const listeners = new Set();

function apply(value) {
  const previous = language;
  language = parseLanguage(value);
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  if (previous !== language) for (const listener of listeners) listener(language);
}

function readPreference() {
  try {
    apply(window.localStorage.getItem(LANGUAGE_KEY));
  } catch {
    // Storage may be blocked. Keep the choice for the current page.
  }
}

if (typeof window !== 'undefined') {
  readPreference();
  window.addEventListener('pageshow', readPreference);
  window.addEventListener('storage', (event) => {
    if (event.storageArea === window.localStorage && (event.key === LANGUAGE_KEY || event.key === null)) apply(event.newValue);
  });
}

export function currentLanguage() {
  return language;
}

export function setLanguage(value) {
  if (!supported.has(value)) return;
  try {
    window.localStorage.setItem(LANGUAGE_KEY, value);
  } catch {
    // The current page can still change language.
  }
  apply(value);
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Bind interface copy explicitly. Detached elements can be collected normally. */
export function createLocalizer(catalogs) {
  const bindings = new WeakMap();
  const translate = (source, params = {}) => {
    const catalog = catalogs[language];
    const message = catalog && Object.hasOwn(catalog, source) ? catalog[source] : source;
    return message.replace(/\{(\w+)\}/g, (match, key) => {
      if (!Object.hasOwn(params, key)) return match;
      const value = params[key];
      return String(typeof value === 'function' ? value() : value);
    });
  };
  const bind = (element, field, source, params) => {
    let fields = bindings.get(element);
    if (!fields) {
      fields = new Map();
      bindings.set(element, fields);
      element.setAttribute('data-gh-localized', '');
    }
    let textNode;
    if (field === 'text') {
      textNode = element.firstChild;
      if (textNode?.nodeType !== Node.TEXT_NODE) {
        textNode = element.ownerDocument.createTextNode('');
        element.prepend(textNode);
      }
    }
    const render = () => {
      const value = translate(source, params);
      if (textNode) {
        if (textNode.data !== value) textNode.data = value;
      } else {
        // The app's tooltip temporarily holds a hovered title in data-tip.
        const attr = field === 'title' && element.hasAttribute('data-tip') ? 'data-tip' : field;
        if (element.getAttribute(attr) !== value) element.setAttribute(attr, value);
      }
    };
    fields.set(field, render);
    render();
  };
  const refresh = (root = document) => {
    bindings.get(root)?.forEach((render) => render());
    for (const element of root.querySelectorAll('[data-gh-localized]')) {
      bindings.get(element)?.forEach((render) => render());
    }
  };
  if (typeof document !== 'undefined') onLanguageChange(() => refresh());

  return {
    translate,
    text: (element, source, params) => bind(element, 'text', source, params),
    attribute: (element, attr, source, params) => bind(element, attr, source, params),
    refresh,
  };
}
