import { createLocalizer, currentLanguage, LANGUAGES, onLanguageChange, setLanguage } from './language.js';
import ru from './locales/ru.js';
import fr from './locales/fr.js';
import de from './locales/de.js';
import es from './locales/es.js';
import zhHans from './locales/zh-Hans.js';
import ja from './locales/ja.js';
import ko from './locales/ko.js';

const polish = {
  Language: 'Język',
  'Build circuits and run real firmware on emulated chips, in your browser or on your desktop.':
    'Buduj układy i uruchamiaj prawdziwe oprogramowanie na emulowanych mikrokontrolerach, w przeglądarce lub aplikacji komputerowej.',
  Download: 'Pobierz',
  'Open the web app': 'Otwórz aplikację webową',
  'Download Gatehouse for Windows or try the Linux preview. You can also use Gatehouse in a desktop browser.':
    'Pobierz Gatehouse na Windows lub wypróbuj wersję testową na Linuksa. Z Gatehouse możesz też korzystać w przeglądarce na komputerze.',
  'Real firmware': 'Prawdziwy kod mikrokontrolera',
  'Gatehouse compiles your sketch and runs it instruction by instruction on an emulated chip.':
    'Gatehouse kompiluje Twój szkic i wykonuje go instrukcja po instrukcji na emulowanym mikrokontrolerze.',
  'Compiles in the browser': 'Kompilacja w przeglądarce',
  'The compiler runs locally using WebAssembly. Once loaded, it works offline.':
    'Kompilator działa lokalnie dzięki WebAssembly. Po pobraniu potrzebnych plików działa również bez internetu.',
  'A live circuit': 'Symulacja układów',
  'Wire parts on a grid, watch current flow, and probe voltages with a scope and a logic analyzer.':
    'Łącz elementy na siatce, obserwuj przepływ prądu i analizuj sygnały za pomocą oscyloskopu oraz analizatora stanów logicznych.',
  'Open source (MIT)': 'Otwarty kod źródłowy (MIT)',
  'A university project, built with Claude': 'Projekt uczelniany stworzony z pomocą Claude',
  'This site uses no cookies or tracking. Your settings and circuits stay in your browser. The server may keep standard access logs (including IP addresses) for security.':
    'Ta witryna nie używa plików cookie ani mechanizmów śledzenia. Twoje ustawienia i układy pozostają w przeglądarce. Ze względów bezpieczeństwa serwer może zapisywać standardowe dzienniki dostępu, w tym adresy IP.',
  'Download Gatehouse': 'Pobierz Gatehouse',
  'Download Gatehouse for Windows or try the portable Linux preview.':
    'Pobierz Gatehouse na Windows lub wypróbuj przenośną wersję testową na Linuksa.',
  'Version {version} · free and open source (MIT)': 'Wersja {version} · bezpłatna, z otwartym kodem źródłowym (MIT)',
  'New in this version': 'Nowości w tej wersji',
  'Searchable library with 130 presets across 21 component editors': 'Biblioteka z wyszukiwarką i 130 zestawami parametrów dla 21 typów elementów',
  'Editable ratings and model settings for more component types': 'Edytowalne parametry znamionowe i ustawienia modeli dla kolejnych typów elementów',
  'Scientific notation in numeric component settings': 'Notacja naukowa w ustawieniach liczbowych elementów',
  'Portable Linux x64 preview with offline compiler packs': 'Przenośna wersja testowa na Linuksa x64 z pakietami kompilatora do pracy offline',
  "Electrical I2C and SPI on the Uno and Nano, where pull-ups matter": "Elektryczne I2C i SPI na Uno i Nano, gdzie liczą się rezystory podciągające",
  "New parts: an I2C EEPROM (24C02 to 24LC256) and the 74HC595 shift register": "Nowe elementy: pamięć EEPROM I2C (od 24C02 do 24LC256) i rejestr przesuwny 74HC595",
  "Pico board running MicroPython, with an open-source boot ROM": "Płytka Pico z MicroPythonem i otwartym bootromem",
  "PWM LEDs no longer flicker while you edit a circuit": "Diody LED z PWM nie migają już podczas edycji obwodu",
  "Pins that change mode, such as INPUT_PULLUP, now read the right level at once": "Piny zmieniające tryb, jak INPUT_PULLUP, od razu odczytują właściwy poziom",
  "Rings of logic gates with a delay now oscillate instead of chattering": "Pierścienie bramek logicznych z opóźnieniem oscylują zamiast drgać",
  "A Pico with no Python files now starts at the REPL": "Pico bez plików Python startuje teraz w REPL",
  'Windows 10 or 11, 64-bit · installer (.exe)': 'Windows 10 lub 11, 64-bitowy · instalator (.exe)',
  '64-bit x86 · portable preview (.tar.gz)': 'x86 64-bit · przenośna wersja testowa (.tar.gz)',
  'Download from our server': 'Pobierz z naszego serwera',
  'Download from GitHub': 'Pobierz z GitHuba',
  'Coming soon': 'Wkrótce',
  'Windows may show a SmartScreen warning because the installer is unsigned. Both download links for a platform serve the same file.':
    'Windows może wyświetlić ostrzeżenie funkcji SmartScreen, ponieważ instalator nie jest podpisany. Oba linki dla danej platformy prowadzą do tego samego pliku.',
  'Back to the main page': 'Powrót do strony głównej',
  'All releases and notes': 'Wszystkie wydania i zmiany',
  'No cookies and no tracking on this page.': 'Ta strona nie używa plików cookie ani mechanizmów śledzenia.',
};

export const { text, attribute } = createLocalizer({ pl: polish, ru, fr, de, es, 'zh-Hans': zhHans, ja, ko });

for (const element of document.querySelectorAll('[data-translate]')) text(element, element.textContent.trim());
for (const element of document.querySelectorAll('[data-translate-content]')) attribute(element, 'content', element.content);

// The language control: a glass pill that unrolls its list downward like the app's File and Windows menus.
const host = document.querySelector('.site-language');
const caption = host.querySelector('span');
const box = document.createElement('div');
box.className = 'site-language-box';
const button = document.createElement('button');
button.type = 'button';
button.className = 'site-language-button';
button.setAttribute('aria-haspopup', 'menu');
button.setAttribute('aria-expanded', 'false');
const current = document.createElement('span');
current.className = 'site-language-current';
const chevron = document.createElement('span');
chevron.className = 'site-language-chevron';
chevron.setAttribute('aria-hidden', 'true');
button.append(caption, current, chevron);
const fold = document.createElement('div');
fold.className = 'site-language-fold';
fold.inert = true;
const inner = document.createElement('div');
const menu = document.createElement('div');
menu.className = 'site-language-list';
menu.setAttribute('role', 'menu');
inner.append(menu);
fold.append(inner);
box.append(button, fold);
const wrap = document.createElement('div');
wrap.className = 'site-language';
wrap.append(box);
host.replaceWith(wrap);

const items = LANGUAGES.map(({ id, label }) => {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'site-language-item';
  item.setAttribute('role', 'menuitemradio');
  item.lang = id;
  item.textContent = label;
  item.addEventListener('click', () => {
    setLanguage(id);
    setOpen(false);
    button.focus();
  });
  return item;
});
menu.append(...items);

function refresh() {
  const language = currentLanguage();
  current.textContent = LANGUAGES.find(({ id }) => id === language)?.label ?? '';
  current.lang = language;
  items.forEach((item, index) => item.setAttribute('aria-checked', String(LANGUAGES[index].id === language)));
}
refresh();
onLanguageChange(refresh);

function setOpen(open) {
  fold.inert = !open;
  box.classList.toggle('open', open);
  button.setAttribute('aria-expanded', String(open));
  if (open) document.addEventListener('pointerdown', onOutside, true);
  else document.removeEventListener('pointerdown', onOutside, true);
}
function onOutside(event) {
  if (!(event.target instanceof Node && wrap.contains(event.target))) setOpen(false);
}
button.addEventListener('click', () => setOpen(!box.classList.contains('open')));
wrap.addEventListener('focusout', (event) => {
  if (box.classList.contains('open') && !(event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget))) setOpen(false);
});
wrap.addEventListener('keydown', (event) => {
  const { key } = event;
  if (key === 'Escape' && box.classList.contains('open')) {
    setOpen(false);
    button.focus();
  } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
    const active = items.indexOf(document.activeElement);
    setOpen(true);
    const start = key === 'End' || key === 'ArrowUp' ? items.length - 1 : 0;
    const step = key === 'ArrowUp' ? -1 : 1;
    const next = active < 0 || key === 'Home' || key === 'End' ? start : (active + step + items.length) % items.length;
    items[next].focus();
  } else return;
  event.preventDefault();
});
