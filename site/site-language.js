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

const selector = document.querySelector('.site-language select');
for (const { id, label } of LANGUAGES) {
  const option = new Option(label, id);
  option.lang = id;
  selector.add(option);
}
selector.value = currentLanguage();
selector.addEventListener('change', () => setLanguage(selector.value));
onLanguageChange((language) => { selector.value = language; });
