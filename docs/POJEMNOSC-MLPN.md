# MLPN • 10 tys. kont i ruch meczowy

**Ocena na 12 grudnia 2026 r.** Obecny plan wystarcza do utrzymania 10 tys. zarejestrowanych użytkowników. Przed promocją na dużą skalę potrzebny jest oddzielny test jednoczesnych wejść. Próby obciążeniowej na mlpn.pl nie przeprowadzano.

## Konta

Projekt działa w organizacji Supabase Pro. [Plan](https://supabase.com/pricing) obejmuje 100 tys. aktywnych użytkowników miesięcznie w organizacji, 8 GB dysku na projekt, 100 GB na pliki i 250 GB transferu wychodzącego oraz osobną pulę transferu z pamięci podręcznej. [Aktywność konta](https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users) obejmuje logowanie lub odnowienie tokenu. Ta sama osoba z tym samym kontem na telefonie i WWW jest liczona raz w cyklu rozliczeniowym.

- W chwili badania odczyt zbiorczy wykazał 39 kont, bazę o rozmiarze 72,19 MB i ok. 10 MB obiektów w Storage. W logach z ostatniej doby spośród 1377 żądań do bramy Supabase po odjęciu OPTIONS nie było odpowiedzi 429 ani 5xx. To mała próba obejmująca również wejścia testowe.
- Lokalna próba w PGlite na uproszczonej tabeli użytkowników z automatycznym tworzeniem profili dała ok. 2,9 MB na 10 tys. wierszy samych profili z indeksami. Nie obejmuje to m.in. sesji, historii, uprawnień niestandardowych i wpisów Auth.
- Jeden własny awatar na każdym z 10 tys. kont przy limicie 64 KiB daje do 625 MiB. Osobno należy monitorować pliki pozostałe po zmianie zdjęć.
- Lokalny test panelu na 9999 użytkownikach i jednym pracowniku potwierdził dostęp do ostatniej strony, polskie wyszukiwanie i otwarcie edycji najstarszego konta. Panel pokazuje 50 wierszy na stronę. Uprawniony administrator wciąż pobiera pełny katalog w 20 porcjach po 500. Strony kibiców nie pobierają tego katalogu.

## Ruch

Pomiar dotyczy lokalnej wersji wydania na ekranie 390 px i niezalogowanego gościa. Pierwsze otwarcie strony głównej bez pamięci podręcznej, po zamknięciu powitania, bez przewijania. Szacunek dla statycznych zasobów używa gzip dla tekstu i rzeczywistych rozmiarów plików graficznych. Dane API obliczono na podstawie transferu raportowanego przez Chromium. Wyniki mogą się różnić przy innym sponsorze, ekranie i ustawieniach kompresji.

| Jedno otwarcie strony głównej | Przed optymalizacją | Po zmianie |
| --- | ---: | ---: |
| Pliki z hostingu strony, po założonej kompresji | 4,34 MB | 1,54 MB |
| Pobrania z Supabase | 0,68 MB | 0,68 MB |
| Żądania GET do Supabase | 25 | 25 |

Oryginalne herby są zachowane do eksportu. W widokach do 96 px strona pobiera małe warianty. Pasek ulubionej drużyny i wybór klubu pomijają pobranie wszystkich zawodników. Pełny katalog graczy jest potrzebny po wpisaniu zapytania w wyszukiwarce.

Dla 10 tys. osób po jednym takim wejściu miesięcznie to ok. 15,4 GB z hostingu i 6,8 GB z Supabase. Przy dziesięciu wejściach każdej osoby bez wykorzystania pamięci podręcznej byłoby to ok. 154 GB i 68 GB. Te wielkości nie są prognozą faktury. Pomijają kolejne ekrany, pozostałych gości, logowanie i aktualizacje wyników. Nagłówki mlpn.pl wskazują GitHub Pages. [Miękki limit GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) wynosi 100 GB miesięcznie. To pierwsze miejsce do monitorowania. Warto rozważyć CDN lub zmianę hostingu statycznego, jeśli faktyczny transfer zbliży się do tej wielkości.

## Mecze na żywo

Przy jednym trwającym meczu i 357 meczach w sezonie poprzednie odświeżanie co 12 sekund pobierało około 107 100 wierszy na widza w godzinę. W przygotowanej wersji to ok. 4,6 tys. wierszy z uwzględnieniem pełnej synchronizacji co 5 minut. Zmiana listy trwających meczów i powrót do karty uruchamiają dodatkową pełną synchronizację. Spadek o ok. 96% dotyczy liczby wierszy. Liczba wywołań pozostaje zbliżona.

| Otwarte widoczne karty podczas meczu | Odczyty LIVE na sekundę, średnio |
| ---: | ---: |
| 100 | 8 |
| 500 | 42 |
| 1000 | 83 |
| 10 000 | 833 |

Są to obliczenia dla jednego mechanizmu strony. Pomijają pobieranie innych danych i spiętrzenie ruchu przy pierwszym otwarciu strony. To nie jest pomiar wydajności serwera.

## Przed otwarciem zapisów na dużą skalę

1. Na odizolowanej kopii o takich samych zasobach i z fikcyjnymi kontami sprawdzić kolejno 100, 500 i 1000 aktywnych widzów. Mierzyć opóźnienie 95. percentyla, błędy, CPU, połączenia i transfer. Uwzględnić równoczesny start meczu, końcowy gwizdek i zapis protokołu.
2. Jeśli pojawią się opóźnienia, wprowadzić współdzielenie krótkotrwałej odpowiedzi dla publicznych wyników. Pominąć logowanie, profile, głosy i zapisy panelu. Osobno sprawdzić ankiety, które po głosie ponownie liczą głosy, oraz turnieje odświeżające dokumenty co 20 sekund.
3. Po kilku kolejkach porównać rzeczywiste zużycie transferu z limitami. W pomiarze pojedyncza odpowiedź sponsorów zajmowała ok. 0,50 MB. Przed dalszym zwiększaniem ruchu warto rozdzielić dane partnerów od samych obrazów.
4. Treningowe rankingi gier są lokalne. Przed wprowadzeniem wspólnej klasyfikacji należy zmierzyć koszt zapisu typów, odpowiedzi i składu oraz naliczania punktów.
