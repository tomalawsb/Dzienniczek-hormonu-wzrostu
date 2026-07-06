# Dzienniczek hormonu wzrostu

Wersja: **1.12 - 0607260810**

Aplikacja do zapisywania podań hormonu wzrostu na telefonie i komputerze.

## Najważniejsze funkcje

- dokładnie jeden wpis dziennie — podanie albo pominięcie dawki,
- przejrzysty ekran główny z trzema najważniejszymi informacjami: status, miejsce, ampułka,
- szybki zapis daty, aktualnej godziny, dawki i miejsca wkłucia,
- obsługa głosowa po polsku,
- polecenia głosowe można podawać etapami, np. najpierw „wczoraj”, potem „lewy brzuch”,
- brak daty w poleceniu nie nadpisuje wcześniej wybranej daty,
- kalendarz, historia, wyszukiwanie, edycja i usuwanie wpisów,
- automatyczna rotacja miejsc bez uwzględniania przyszłych wpisów,
- automatyczne odświeżenie daty po północy i po powrocie do aplikacji,
- przypomnienie systemowe z proponowanym miejscem wkłucia, dawką i stanem ampułki,
- licznik ampułki liczony automatycznie po kolejnych podaniach, bez zużycia przy dawkach pominiętych,
- automatyczne rozpoczęcie kolejnej ampułki przy następnym podaniu po zakończeniu poprzedniej,
- numer aktualnej ampułki i data jej startu widoczne w aplikacji oraz w raportach PDF/Word/CSV,
- ustawienia zgód dostępne bez blokowania pierwszego uruchomienia,
- raport PDF przez systemowe okno drukowania,
- prawidłowy dokument Microsoft Word `.docx`,
- eksport CSV i pełnej kopii JSON,
- import JSON z walidacją i blokowaniem zduplikowanych dni,
- lokalna kopia poprzedniego zapisu danych,
- działanie offline po pierwszym poprawnym otwarciu,
- obsługa klawiaturą.

## Zasada jednego wpisu dziennie

Aplikacja nie pozwala utworzyć dwóch wpisów z tą samą datą. Jeśli wpis dla wybranego dnia już istnieje, przycisk dodawania otworzy go do edycji. Dotyczy to zapisu ręcznego, głosowego oraz importu danych.

## Przykładowe polecenia głosowe

- `lewy brzuch`
- `wczoraj prawe ramię`
- `wczoraj`, a następnie `prawe ramię`
- `dawka jeden przecinek jeden`
- `pomiń dzisiaj`
- `zapisz`
- `anuluj`

## Ampułka 10 ml

W ustawieniach należy wskazać datę rozpoczęcia ampułki oraz jej numer. Aplikacja liczy kolejne ampułki po rzeczywistych podaniach. Jeśli poprzednia ampułka została zakończona, następna zacznie się automatycznie przy kolejnym podaniu. Pominięta dawka nie zużywa ampułki i nie rozpoczyna nowej.

Zużycie ampułki jest liczone na podstawie jej pojemności i dawki zużywanej w ml. Jeśli domyślna jednostka dawki to `ml`, używana jest dawka domyślna. Przy jednostkach `mg`, `IU` albo `j.m.` trzeba wpisać osobno zużycie w ml, bo aplikacja nie przelicza medycznie mg/IU na ml.

Na ekranie głównym pojawia się status ampułki. Gdy dzisiejsza dawka jest ostatnia z bieżącej ampułki, aplikacja pokazuje komunikat i dopisuje tę informację do powiadomienia.

## Przypomnienia

W ustawieniach można wybrać godzinę, zezwolić na powiadomienia i wysłać test. Treść zawiera proponowane miejsce i dawkę, np.:

```text
Czas na zastrzyk
Dzisiaj: lewe udo. Dawka: 1,1 mg. Dzisiaj jest ostatni zastrzyk z tej ampułki.
```

Przypomnienie zależy od ustawień telefonu i przeglądarki. Dla pewności nie należy całkowicie zamykać aplikacji przed godziną przypomnienia.

## Eksport raportów

- **PDF** — otwiera raport i systemowe okno drukowania; wybierz „Zapisz jako PDF”.
- **Word** — pobiera prawidłowy plik `.docx`.
- **CSV** — tabela historii do Excela lub innego arkusza, od najstarszego do najnowszego wpisu, z numerem ampułki, datą jej startu i stanem po wpisie.
- **JSON** — pełna kopia danych i ustawień.

## Skróty klawiaturowe

| Skrót | Działanie |
|---|---|
| `Alt + 1` | Dzisiaj |
| `Alt + 2` | Kalendarz |
| `Alt + 3` | Raporty |
| `Alt + 4` | Ustawienia |
| `Alt + M` | Mikrofon |
| `Alt + N` | Dodaj lub edytuj dzisiejszy wpis |
| `Alt + P` | Raport PDF |
| `Alt + W` | Raport Word |
| `Ctrl + Enter` | Zapis przygotowanego wpisu |
| `Esc` | Zamknięcie okna lub zatrzymanie mikrofonu |

Elementy interfejsu można obsługiwać klawiszami `Tab`, `Shift + Tab`, `Enter` i `Spacja`. W kalendarzu działają strzałki.

## Dane użytkownika

Dane medyczne są przechowywane lokalnie w przeglądarce i nie trafiają do repozytorium GitHub. Telefon i komputer mają osobne dane, dopóki użytkownik nie przeniesie kopii JSON.

Przed każdym zapisem aplikacja tworzy lokalną kopię poprzedniego stanu. Importowane wpisy są sprawdzane pod kątem daty, godziny, dawki, jednostki, miejsca, statusu oraz duplikatów dni.

## Uruchomienie lokalne

Nie otwieraj `index.html` bezpośrednio z dysku. Uruchom serwer w folderze projektu:

```powershell
python -m http.server 8080
```

Następnie otwórz:

```text
http://localhost:8080
```

## Wysyłanie na GitHub

### Windows

Uruchom:

```powershell
.\upload_to_github.ps1
```

### Android / Termux

Uruchom w folderze projektu:

```bash
bash upload_to_github_android.sh
```

Skrypty używają repozytorium:

```text
https://github.com/tomalawsb/Dzienniczek-hormonu-wzrostu.git
```

Nie pytają o opis commita. Przed wysłaniem wykonują kontrolę projektu. Skrypty nie usuwają automatycznie dodatkowych plików istniejących już w repozytorium.


## Zmiany w wersji 1.9 - 2506260900

- Uproszczono ekran „Dzisiaj”: przycisk „Przygotuj wpis” zastąpiono „Użyj propozycji”, a zapis nazwano „Zapisz podanie”.
- Dodano widoczny przycisk „Rozpocznij ampułkę dzisiaj” przy braku daty startu ampułki.
- Dodano stały opis pod przyciskiem zapisu, żeby było jasne, czego brakuje do zapisania wpisu.
- Dodano osobny zapis ustawień obsługi głosowej.
- Jeżeli przeglądarka nie obsługuje rozpoznawania mowy, mikrofon jest wyraźnie oznaczony jako niedostępny.
- Pierwsze uruchomienie nie jest już blokowane modalem zgód; zgody można pominąć i wrócić do nich w ustawieniach.
- Kliknięcie pola „Miejsce” otwiera prosty wybór miejsca wkłucia zamiast pełnego formularza.
- W trybie „Pominięto” ukrywane są pola dawki, strony i miejsca.
- Historia na telefonie układa się jak lista kart, bez poziomego przewijania tabeli.


## Zmiany w wersji 1.10 - 0607260700

- Dodano wyraźny pasek najważniejszych informacji na ekranie głównym: status dzisiejszego wpisu, miejsce oraz ampułka.
- Zmieniono nazwę głównego przycisku na „Wstaw propozycję”, żeby było jasne, że wpis nie jest jeszcze zapisany.
- Nowe wpisy dla dzisiejszej daty domyślnie dostają aktualną godzinę, a nie stałe 20:00.
- Ręczne dodawanie wpisu jest prostsze: formularz wstawia proponowane miejsce, ma przycisk „Godzina teraz” i krótki wybór miejsca.
- Kalendarz otwiera dodawanie/edycję dla wybranego dnia, a nie zawsze dla dzisiaj.
- Uporządkowano tekst zgód aplikacji i poprawiono zapasowy numer wersji.


## Zmiany w wersji 1.11 - 0607260740

- poprawiono import kopii JSON na telefonach i w trybie PWA: przycisk importu jest teraz etykietą pola pliku, więc systemowy wybór pliku otwiera się bezpośrednio po dotknięciu,
- zachowano obsługę klawiatury dla importu przez Enter lub Spację,
- doprecyzowano, że data rozpoczęcia ampułki jest zapisywana w lokalnych danych aplikacji jako `settings.ampouleStartDate`.


## Zmiany w wersji 1.12 - 0607260810

- poprawiono obsługę przycisków tak, aby pojedynczy błąd JavaScript nie blokował reszty interfejsu,
- przywrócono import JSON jako zwykły przycisk z bezpiecznym otwieraniem wyboru pliku,
- dodano szybkie przyciski wyboru miejsca w ręcznym wpisie: lewy/prawy brzuch oraz lewe/prawe udo,
- uporządkowano nazwy w menu: „Raporty” i „Ustawienia”,
- zmieniono ikonę aplikacji na polski skrót „HW”,
- ikony są pełnotłowe, bez przezroczystych/białych obwódek na Androidzie,
- podniesiono cache service workera do wersji 1.12 i dodano pobieranie świeżych plików przy aktualizacji.
