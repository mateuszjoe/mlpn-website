# MLPN na iOS i Androida

Gość i użytkownik bez ulubionej drużyny widzą mecz ligi. Po zalogowaniu aplikacja odczytuje nazwę użytkownika i ulubioną drużynę z tego samego profilu co strona. Wybiera mecz na żywo, najbliższy zaplanowany lub ostatni rozstrzygnięty. Harmonogram korzysta z czasu warszawskiego i wspólnego kodu strony w `../src/lib`. Szczegóły meczu otwierają się na mlpn.pl.

## Test na Androidzie bez Google Play

Otwórz podpisany APK na telefonie ARM64 z Androidem 7 lub nowszym. Przy instalacji z pliku Android może poprosić o pozwolenie dla użytego menedżera plików. Po instalacji możesz cofnąć to pozwolenie. Aktualizacje wymagają tego samego podpisu testowego i identyfikatora `pl.mlpn.mobile.test`.

Lokalną wersję 0.1.0 sprawdzono na emulatorze Androida 15. Do odtworzenia kompilacji użyj krótkiej ścieżki roboczej, JDK 21, SDK 37.0 i Ninja z obsługą długich ścieżek w Windowsie. W katalogu `mobile` ustaw publiczne dane połączenia, `MLPN_APP_VARIANT=test` i `MLPN_NATIVE_BUILD=1`. Uruchom `npm ci` oraz `npx expo prebuild --platform android --no-install` w świeżej kopii. W wygenerowanym projekcie skonfiguruj wariant Release z lokalnym kluczem testowym MLPN. Sprawdź podpis przed przekazaniem APK.

W katalogu `mobile/android` użyj poniższego polecenia. Rozpakowanie bibliotek ARM64 podczas instalacji umożliwia ich załadowanie także na emulatorze x86_64 z translacją ARM64.

```powershell
.\gradlew.bat "-PreactNativeArchitectures=arm64-v8a" "-Pexpo.useLegacyPackaging=true" "-Pandroid.enableMinifyInReleaseBuilds=false" :app:assembleRelease
```

## Test na własnym iPhonie bez App Store

Na Macu z Xcode, Node.js 24 i CocoaPods zaloguj się w Xcode na [konto Apple](https://developer.apple.com/help/account/basics/about-your-developer-account/). Podłącz iPhone'a, potwierdź zaufanie i włącz tryb deweloperski urządzenia. Przy pierwszym podpisaniu wybierz swój zespół w Xcode w sekcji Signing & Capabilities. Bezpłatny Personal Team służy do prób na własnym urządzeniu i wymaga okresowego ponownego podpisania.

W świeżej kopii zachowaj wspólny katalog `src/lib` obok `mobile`. W `mobile/.env.local` ustaw wyłącznie publiczny adres Supabase i klucz publikowalny. W katalogu `mobile` uruchom na Macu poniższe polecenia i wybierz swój iPhone.

```sh
npm ci
export MLPN_APP_VARIANT=test MLPN_NATIVE_BUILD=1 EXPO_NO_TELEMETRY=1
npm run ios -- --device --configuration Release --no-bundler
```

Wersja Release zawiera kod aplikacji. Po odłączeniu telefonu zamknij aplikację i uruchom ją ponownie z ikony MLPN Test. Sprawdź „Zobacz mecz bez logowania” z dostępem do Internetu. Do logowania przez Google lub Facebook potrzebny jest powrót `mlpn-test://auth/callback` w Supabase Auth.

## Instalacja na telefonie

Projekt React Native ma dwa [profile kompilacji Expo](./eas.json). Oba tworzą samodzielną aplikację bez Expo Go i bez lokalnego serwera. MLPN i MLPN Test mogą działać obok siebie.

| Profil | Android | iPhone |
| --- | --- | --- |
| `preview` | [APK do instalacji na urządzeniu](https://docs.expo.dev/build-reference/apk/) | [IPA ad hoc](https://docs.expo.dev/build/internal-distribution/) dla zarejestrowanych urządzeń |
| `production` | AAB do Google Play, również do testów wewnętrznych | IPA do App Store Connect, również do TestFlight |

1. W katalogu `mobile` zainstaluj zależności przez `npm ci` z Node.js 24 i uruchom `npm test`. Testy offline sprawdzają oba profile, w tym schematy logowania w AndroidManifest i Info.plist.
2. Przed pierwszą kompilacją w chmurze uzgodnij konto, koszty, identyfikatory i podpisy. [Połącz Expo z projektem](https://docs.expo.dev/build/setup/) przez `eas init` w katalogu `mobile`. Oba profile dzielą jeden projekt o nazwie `mlpn-mobile`. Jeżeli CLI poprosi o ręczne uzupełnienie konfiguracji dynamicznej, dodaj otrzymany identyfikator do `expo.extra.eas.projectId` w `app.json`.
3. Ustaw publiczne dane połączenia w [środowiskach Expo](https://docs.expo.dev/eas/environment-variables/usage/) `preview` i `production`, używając nazw z [.env.example](.env.example). Do prób edycji użyj projektu testowego. W obu środowiskach pozostaw `EXPO_PUBLIC_PILOT_TYPER_URL` nieustawione. Przy kolejnych kompilacjach sklepowych Expo zwiększy numer kompilacji.
4. Przed wysłaniem kodu sprawdź lokalnie zawartość archiwum przez `eas build:inspect -p android -s archive -o .expo/archive-check --profile preview`. Plik [.easignore](../.easignore) ogranicza je do klienta mobilnego i czterech wspólnych modułów. Sprawdź poprawność konfiguracji i brak danych lokalnych.
5. Po akceptacji wysłania źródeł do Expo uruchom `eas build -p android --profile preview`. Dla iPhone'a potrzebne są podpis Apple Developer i rejestracja urządzenia przez `eas device:create` przed `eas build -p ios --profile preview`. Po udanej kompilacji link Expo pozwoli zainstalować wersję testową na telefonie. Dla sklepów użyj `--profile production`. Publikacja w sklepach jest osobnym krokiem.

## Konfiguracja i próby lokalne

Zostaw katalog `mobile` w repozytorium obok `src`. W katalogu `mobile` użyj Node.js 24 i `npm ci`. W pliku `.env.local` ustaw `EXPO_PUBLIC_SUPABASE_URL` oraz `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` dla tego samego projektu co konto kibica. Wartości trafią do aplikacji, więc korzystaj wyłącznie z klucza publicznego. `npm test` korzysta z lokalnych danych testowych.

| Wariant | Identyfikator iOS i Androida | Powrót z Google i Facebooka | Eksport |
| --- | --- | --- | --- |
| MLPN Test | `pl.mlpn.mobile.test` | `mlpn-test://auth/callback` | `npm run bundle` |
| MLPN | `pl.mlpn.mobile` | `mlpn://auth/callback` | `npm run bundle:production` |

Wariant ustawia `MLPN_APP_VARIANT`. Domyślnie działa `test`. Polecenia eksportu wybierają wariant automatycznie i służą wyłącznie do sprawdzenia pakietów JavaScript. Wydanie produkcyjne zapisuje pakiety Hermes do `dist-production` i pomija kod lokalnego Typera. Eksport testowy zapisuje pakiety oraz wersję WWW do `dist`. `npm run preview` uruchamia podgląd na [komputerze](http://127.0.0.1:4188/). Testowy adres powrotu w przeglądarce to `http://127.0.0.1:4188/auth/callback`.

Opcjonalny Typer treningowy w wersji testowej korzysta z `EXPO_PUBLIC_PILOT_TYPER_URL` oraz lokalnego serwera `npm run typer`. Komputer i symulator iOS mogą użyć `http://127.0.0.1:4199`. Android z USB wymaga wtedy `adb reverse tcp:4199 tcp:4199`. Na telefonie przez Wi-Fi potrzebny jest osiągalny adres HTTPS z zaufanym certyfikatem. Bez tego ustawienia karta Typera pozostaje ukryta.

## Przed wydaniem

1. Potwierdź docelowe identyfikatory aplikacji. W konfiguracji Supabase Auth sprawdź dokładne adresy powrotu dla testowanych wariantów. Zachowaj istniejące adresy strony. [Warianty Expo](https://docs.expo.dev/build-reference/variants/) i [schematy adresów](https://docs.expo.dev/linking/into-your-app/) wymagają zgodnej kompilacji natywnej.
2. Przygotuj osobne czyste kopie robocze dla obu wariantów. Dla wydania produkcyjnego ustaw `MLPN_APP_VARIANT=production` również podczas generowania projektu natywnego i kompilacji. Sprawdź identyfikator oraz adres powrotu w `npx expo config --type public`. Katalogi `android` i `ios` powstałe w innym wariancie mogą zachować poprzednią konfigurację.
3. Na urządzeniach testowych użyj `npm run android -- --device` z Android SDK i JDK albo `npm run ios -- --device` na Macu z Xcode i podpisem Apple. Sprawdź oba logowania, powrót po zamknięciu aplikacji, wylogowanie, tryb gościa, zmianę ulubionej drużyny na WWW, odświeżenie i szczegóły meczu po zakończeniu sezonu.
4. Przed zgłoszeniem do sklepów przygotuj podpisane kompilacje, deklaracje prywatności i zweryfikuj proces usuwania konta oraz zgodność metod logowania z [wytycznymi Apple 4.8 i 5.1.1](https://developer.apple.com/app-store/review/guidelines/). Obecnie „Usuwanie konta” otwiera instrukcję MLPN. Sam eksport JavaScript nie tworzy podpisanych plików AAB ani IPA.
