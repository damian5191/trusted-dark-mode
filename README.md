# Trusted Dark Mode

Prywatne, lekkie rozszerzenie (Manifest V3) dla **Google Chrome** i **Microsoft Edge**, które konwertuje wybrane strony internetowe na ciemny motyw tylko wtedy, gdy strona nie ma własnego ciemnego motywu — bez telemetrii, bez bibliotek zewnętrznych i bez globalnego dostępu do stron.

## Bezpieczeństwo i architektura Zero-Trust

Rozszerzenie zostało zaprojektowane tak, aby każdy mógł je łatwo przeczytać i zweryfikować w całości:

- **Brak globalnych uprawnień do stron (`optional_host_permissions`)** — po instalacji rozszerzenie ma dostęp do **zero** witryn. Uprawnienie `http://<domena>/*` lub `https://<domena>/*` przyznajesz ręcznie wyłącznie wtedy, gdy włączysz ciemny motyw dla danej domeny, a wyłączenie przełącznika cofa uprawnienie z przeglądarki.
- **Twarda blokada sieci w CSP** — polityka `content_security_policy` (`default-src 'self'; connect-src 'none'; object-src 'none';`) sprawia, że sama przeglądarka blokuje jakiekolwiek połączenia sieciowe ze stron rozszerzenia.
- **Zero zależności i brak bundlera** — czysty kod Vanilla JS/HTML/CSS bez `npm`, bez minifikacji i bez skryptów z zewnątrz.
- **Ochrona przed szerokimi uprawnieniami** — jeśli użytkownik nada w menu kontekstowym przeglądarki uprawnienie z symbolem `*` (np. na wszystkich stronach), `background.js` ignoruje takie wzorce przy rejestracji skryptów i pokazuje ostrzeżenie w panelu audytu uprawnień.
- **Dane wyłącznie lokalnie** — ustawienia per domena zapisywane są w `chrome.storage.local` na Twoim urządzeniu.

## Funkcje

- **Auto-detekcja wbudowanego ciemnego motywu** — analizuje atrybuty motywu (`data-theme`, `data-bs-theme`, `data-color-mode` itp.), klasy CSS, `<meta name="color-scheme">` oraz rzeczywistą luminancję tła i tekstu w centralnej części widoku (ignorując górny pasek nawigacji `< 80px`, żeby ciemny nagłówek na białej stronie nie wprowadzał w błąd).
- **Wymuszenie ciemnego motywu** — opcja *Wymuś ciemny motyw* pozwala zignorować auto-detekcję, gdy strona zostanie błędnie uznana za ciemną.
- **Silnik hybrydowy** (wybór osobno dla każdej domeny):
  - **Inteligentny (DOM/CSS)** *(domyślny)* — przelicza i przyciemnia jasne tła (z zachowaniem hierarchii kart i nasyconych kolorów akcentów/przycisków), przyciemnia jasne gradienty i obramowania, rozjaśnia ciemny tekst oraz małe ciemne ikony SVG, a zdjęcia/wideo/canvas pozostawia nietknięte.
  - **Szybki filtr (Invert)** — nakłada lekki filtr `invert(0.92) hue-rotate(180deg)` z automatyczną kontr-inwersją mediów (`img`, `video`, `picture`, `canvas`, `iframe`, `embed`, `object` oraz tła `background-image: url(...)`).
- **Indywidualna regulacja obrazu per domena**:
  - Jasność (`70–130%`)
  - Kontrast (`70–130%`)
  - Ocieplenie barw / sepia (`0–60%`)
  - Przycisk przywracania domyślnych parametrów (`100% / 100% / 0%`)
- **Panel audytu uprawnień** — rozwijana sekcja *Przyznane uprawnienia domen* odczytuje rzeczywisty stan z `chrome.permissions.getAll()` i pozwala jednym kliknięciem cofnąć uprawnienie dowolnej domeny.

## Kompatybilność: Google Chrome i Microsoft Edge

Manifest nie zawiera własnościowych kluczy Chrome ani ograniczeń powodujących ostrzeżenia w Edge. Rozszerzenie obsługuje chronione adresy i sklepy obu przeglądarek (`chrome://`, `edge://`, `extension://`, `chrome-extension://`, `about:`, `devtools:`, `view-source:`, Chrome Web Store oraz Microsoft Edge Add-ons) oraz poprawnie obsługuje zamykanie okienka popup podczas wyświetlania natywnego monitu o uprawnienia (dzięki nasłuchowi `chrome.permissions.onAdded` w `background.js`).

## Instalacja lokalna (Load unpacked)

### Google Chrome
1. Sklonuj lub pobierz to repozytorium na dysk (np. `git clone https://github.com/damian5191/trusted-dark-mode.git`).
2. Otwórz `chrome://extensions`.
3. Włącz **Tryb dewelopera** (przełącznik w prawym górnym rogu).
4. Kliknij **Załaduj rozpakowane** i wskaż folder `trusted-dark-mode` (ten z plikiem `manifest.json`).
5. Przypnij ikonę rozszerzenia do paska narzędzi.

### Microsoft Edge
1. Sklonuj lub pobierz to repozytorium na dysk.
2. Otwórz `edge://extensions`.
3. Włącz **Tryb dewelopera** (w lewym panelu bocznym).
4. Kliknij **Załaduj rozpakowane** i wskaż folder `trusted-dark-mode`.
5. Kliknij ikonę puzzli na pasku narzędzi Edge i przypnij **Trusted Dark Mode**.

## Mapa plików do audytu kodu

| Plik | Rozmiar / linie | Rola |
| --- | --- | --- |
| `manifest.json` | 37 linii | Konfiguracja MV3, minimalne uprawnienia (`storage`, `scripting`, `activeTab`), `optional_host_permissions`, CSP `connect-src 'none'`. |
| `background.js` | 612 linii (535 bez pustych) | Service worker: serializowana rejestracja `content.js`, walidacja wzorców URL (bez portów i wildcardów), obsługa `permissions.onAdded` / `onRemoved`, aktualizacja plakietki (`ON` / `AUTO`). |
| `content.js` | 995 linii (864 bez pustych) | Auto-detekcja ciemnego motywu, hybrydowy silnik Smart DOM/CSS i CSS Invert, obsługa `MutationObserver` (bez pętli mutacji) i czyste wyłączanie bez przeładowania strony. |
| `popup.html` | 129 linii | Struktura interfejsu panelu w języku polskim. |
| `popup.css` | 511 linii | Ciemny styl panelu bez zewnętrznych fontów ani zasobów. |
| `popup.js` | 468 linii (411 bez pustych) | Synchroniczne żądanie `chrome.permissions.request()` w geście użytkownika, sterowanie trybem i suwakami, audyt `chrome.permissions.getAll()`. |
| `icons/` | 4 pliki PNG | Ikony rozszerzenia (`16`, `32`, `48`, `128` px). |

## Licencja

[MIT](LICENSE)
