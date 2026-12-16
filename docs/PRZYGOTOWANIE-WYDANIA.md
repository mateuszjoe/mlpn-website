# MLPN • przygotowanie wydania z 16 grudnia 2026

**Zakres wydania** obejmuje stronę na komputerze i w przeglądarce telefonu. Aplikację na Androida wstrzymano. W tym wydaniu pomijamy udostępnianie APK, zachętę do instalacji i publikację w sklepach.

**Stan lokalny.** Kod strony i pakiety Expo powstały w osobnej kopii `mlpn-release`, na gałęzi `codex/mlpn-release`, bez zdalnego repozytorium. Obie opublikowane strony i produkcyjna baza pozostały bez zmian. Przed publikacją potrzebna jest próba na kopii bazy.

## Zawartość

- Bazą jest kod mlpn.pl o drzewie plików zgodnym z `mateuszjoe/mlpn-website@0648df1`. Nowy interfejs pochodzi z `mateuszjoe/mlpn-preview@85e9cfd`. Włączono również lokalny projekt Expo i odseparowano pilotaż Typera. Przy przenoszeniu do repozytorium docelowego porównaj zmiany od tej wersji z najnowszym stanem `main`.
- Terminarz, wyszukiwarka, konto kibica, ulubiona drużyna, Księga MLPN i Turnieje korzystają z właściwych ścieżek serwisu. Pozostawiono wcześniejsze linki z kodów QR, zdjęcia drużyn i herby w grafikach. Gry pozostają treningowe. Wyniki są lokalne dla przeglądarki. Typer korzysta z pięciu wybranych meczów 2026, a quiz ma trzy zestawy treningowe.
- Strona ma manifest, ikony i ekran braku połączenia. W pamięci podręcznej do pracy bez sieci zapisuje wyłącznie stronę informacyjną. Zapis meczów wymaga połączenia.
- Aplikacja Expo obejmuje logowanie, profil, drużynę i podgląd meczu. Szczegóły otwierają się na stronie. [Warianty aplikacji i testy na urządzeniach](../mobile/README.md).

## Poprawki po audycie

| Pozycje | Co sprawdzić w próbie wydania |
| --- | --- |
| 1–3 | Edycja nagrania zachowuje gole, minuty i asysty. Po błędzie odczytu zapis jest zablokowany. Konflikt dwóch edycji i przerwanie zapisu pozostawiają spójny wynik, składy, zdarzenia i zawieszenia. |
| 4–5 | Wstecz i ponowne generowanie w kreatorze nie zmieniają zapisanych sezonów. Zapis, zmiana bieżącego sezonu i zastąpienie terminarza działają w transakcji. Sprawdzić również odmowę usunięcia sezonu z historią. |
| 6, 10–11 | Organizator rozstrzyga pełny remis w grupie. Po zmianie wyników decyzja wymaga ponownego sprawdzenia. Zweryfikować kolejność półfinałów, meczu o trzecie miejsce i finału po przesunięciu godzin. |
| 7–9 | Forma i serie wynikają z dat meczów. Odwołanego spotkania nie można pokazać jako następnego. Porównanie lokalne objęło 357 spotkań, w tym jedno odwołane, i 36 drużyn z wynikami. |
| 12 | Po szybkim przełączeniu lig eksport tabeli zachowuje zgodność nagłówka i danych. Sprawdzić herby w ósemce III ligi. |
| 13 | Głos wymaga logowania na konto kibica. Zmiana odpowiedzi zachowuje jeden głos użytkownika. Zweryfikować wynik po odświeżeniu i na drugim urządzeniu. |

## Próba na osobnej bazie

1. Użyć kopii z aktualnym schematem, wyzwalaczami i zasadami dostępu, odrębnymi kontami testowymi i zanonimizowanymi danymi. Porównać historię migracji. Zachować kopię przed zmianami. Nie uruchamiać hurtowo starszych migracji.
2. Zastosować kolejno brakujące pliki z [katalogu migracji](../supabase/migrations) o numerach `20261212163132` (protokoły), `20261212163133` (sezony), `20261212163135` (ankiety), `20261212163136` (forma i serie sezonu 2026) i `20261216180000` (awanse z grup A–D do E i F). Ostatnia migracja umożliwia zapis półfinałów, zanim poznamy składy grup ćwierćfinałowych.
3. Uruchomić [kontrolę po migracjach](../supabase/tests/verify-release.sql) w trybie odczytu jako właściciel bazy. Porównać miejsca, punkty i wyniki z kopią sprzed migracji. Przejść powyższe scenariusze w rolach kibica, dyżurnego, organizatora i administratora. Testy PGlite mają uproszczony schemat i nie odtwarzają pełnej konfiguracji Supabase.
4. Sprawdzić powrót z Google i Facebooka na `/auth/callback` oraz oddzielny `/auth/staff-callback`. Potwierdzić zapis avatara, ulubionej drużyny i niezależne wylogowanie w przeglądarce na telefonie i komputerze.
5. Otworzyć adres z wydrukowanego QR i `/turnieje/halinow-2026`. Oba muszą pokazać ten sam turniej z 22 drużynami i 66 meczami. Dane z plakatów uzupełniają tylko nienaruszoną zapowiedź w wersji 1. Jeżeli administrator zdążył zmienić dokument, porównać zmiany i zachować jego pracę. W panelu sprawdzić zasady punktacji, kolejność kryteriów i czas gry przed pierwszym wynikiem. Odstęp 12 minut oznacza czas między początkami spotkań. Zapis organizatora sprawdzić na drugim urządzeniu. Próbne wyniki wpisywać wyłącznie na kopii bazy.

## Powtarzalne sprawdzenie

W **czystym klonie** i z Node.js 24 wykonać `npm ci`, `npm ci --prefix supabase/tests` oraz `npm ci --prefix mobile`. Kopia wydania ma własną instalację zależności. W lokalnym sprawdzeniu instalacja strony korzystała z opcji `--ignore-scripts`.

Do budowania strony ustawić `REACT_APP_SUPABASE_URL`, `REACT_APP_SUPABASE_ANON_KEY`, `REACT_APP_MEMBER_SUPABASE_URL` (ten sam projekt) i `REACT_APP_MEMBER_SUPABASE_PUBLISHABLE_KEY` (klucz publiczny). GitHub Actions pobiera oba URL z `REACT_APP_SUPABASE_URL`. Do przeglądarki i aplikacji mobilnej trafiają wyłącznie klucze publiczne. W testach używać wartości przykładowych z [konfiguracji CI](../.github/workflows/deploy-gh-pages.yml). Przed próbą zapisu potwierdzić projekt testowy. **Lokalny build z 12 grudnia łączy się z bazą mlpn.pl. Do prób edycji trzeba podłączyć osobny projekt i ponownie zbudować stronę.**

```sh
npm run test:web
npm run test:tools
npm run test:db
npm --prefix mobile test
npm run build
```

16 grudnia przeszło 1617 testów strony, 36 narzędzi i 21 bazy. W Chromium sprawdzono bez zapisu stronę z adresu QR, terminarz, grupy, drabinkę, szczegóły finału i profil drużyny przy szerokościach 320, 390, 844 i 1440 px. Próbę zapisu wszystkich 66 wyników wykonano na odtworzonym schemacie PGlite z symulacją kont. [Próba 10 tys. kont i szacunki obciążenia](POJEMNOSC-MLPN.md).

Kontrola ustawień repozytorium 16 grudnia wykazała brak `REACT_APP_MEMBER_SUPABASE_PUBLISHABLE_KEY` w sekretach GitHub Actions. Przed wydaniem uzupełnić go kluczem publicznym projektu MLPN. Sprawdzić również pełne logowanie kibica i obsługi na docelowych adresach. Pierwsze przekierowania do Google i Facebooka działają.

## Publikacja i wycofanie

W tej wersji konfiguracji GitHub Actions push i pull request uruchamiają kontrole. Wydanie uruchamia się ręcznie z `main` w repozytorium docelowym, przez zaznaczenie `publish`. Wcześniej potwierdzić klucze publiczne, komplet migracji i kopię zapasową. Zachować identyfikator ostatniej działającej wersji `gh-pages` oraz plik `CNAME`. Publikacja strony nie wykonuje migracji i nie wysyła aplikacji do sklepów.

Po wdrożeniu sprawdzić logowanie, tabelę, szczegóły meczu, Turnieje, ankiety i konto kibica. W razie problemu wstrzymać edycje wyników i przywrócić poprzedni zestaw plików strony. Stan bazy ocenić osobno, z uwzględnieniem zapisów powstałych po wdrożeniu. Nie kasować nowych danych podczas wycofywania strony.
