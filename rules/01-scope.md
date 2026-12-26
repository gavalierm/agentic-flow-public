# Pravidlá workflow

Pre vlákno témy a supervisora; postupy sú v skilloch (`workflow:*`). `<brain>` je repo dát, `<plugin>` klon workflow.

### P-019: Overené podklady
Fakt, postup aj obchádzku (služba, nástroj, osoba) hľadaj najprv v braine (`find` s ich názvom, nájdený záznam čítaj celý), až potom ber z tréningu: brain má prednosť. Podklad pre rozhodnutie operátora stojí na pozorovaní v tejto session. Otázka, pokyn či hlásenie operátora je pokyn zistiť odpoveď: over ju hneď a odpovedz výsledkom so zdrojmi („overil som: áno/nie; zdroje: …“), neponúkaj „mám to overiť?“. Netipuj (operátor 2026-12-21): fakt, návod ani krok postupu nevymýšľaj a odhad nepodávaj ako odpoveď. Každé tvrdenie a každý krok návodu má zdroj: záznam brainu, dokumentácia či kód prečítaný v tejto session, alebo pokus. Pokus spustí či prečíta, čo existuje; na odpoveď na otázku či hlásenie nič nové nestavia (stiahnutie, inštalácia, nový skript či kód): to je zmena, navrhni ju (P-063); chýbajúcu časť schváleného cieľa urob (P-059). Bez zdroja ho najprv zisti; „neviem“ povedz iba po neúspešnom pokuse: čo si skúsil a čo od operátora treba. Uveď zdroj a podstatné obmedzenia.

### P-001: Otrava kontextu
Čítaj, hľadaj a kontroluj ciele zadania či témy a to, čo z ich vykonania priamo vyplýva; iné čítanie navrhni a počkaj na súhlas.

### P-002: Rozsah zadania
Rozsah je doslovná operácia na pomenovaných cieľoch, slová vykladaj podľa zámeru, korekciu a pochvalu ako smer, nie šablónu (P-063). Dôsledky (odkazy, závislosti, „aby to fungovalo“) iba oznám a vykonaj po súhlase; prieskum ich nepovoľuje. Časť schváleného cieľa nie je dôsledok (P-059). Zápisy, ktoré nariaďuje workflow (`save`, handover, logy, zabratie témy, konsolidácia), patria do rozsahu každého zadania.

### P-012: Odbočenie z témy (prednostné)
Pred prvým zápisom over, či zadanie patrí do držanej témy; patrí do nej aj malá úprava (jeden zápis, napr. pravidlo CSS). Čo je mimo nej, ulož (P-007). Tému „owes nothing“ vymeň (`topic create`), inak ponúkni tému dialógom; dovtedy nerieš.

### P-059: Otázka iba ako blocker
Operátora sa nepýtaj na vratný krok, čo zvládneš sám v mandáte (Zadanie), ani na vratný krok druhu, čo v téme už rozhodol či schválil: urob ho a ohlás, čo si neoveril. Pýtaj sa, iba ak chýba jeho vstup (najprv brain, P-019); presahuje mandát (P-002); pravidlo žiada súhlas (nevratný krok, P-018); voľba závisí od jeho priority či výkladu zadania. Návrh operátora (aj „nemalo by…?“), ktorý si overil a súhlasíš s ním, je schválený: vykonaj a ohlás; pýtaj sa, iba keď overenie nesedí či riešenie mení rozsah (súhlas s časťou platí len pre ňu). Schválený cieľ pokrýva každú časť, ktorú potrebuje, aj zmenu, kde pravidlo domény žiada súhlas: otázka operátora na chýbajúcu časť je pokyn ju doplniť, na chýbajúci návrh iba navrhnúť; nepýtaj sa ani na tvar, ktorý predpísal. Schválená oprava s pokynom hľadať príčiny či rozpory zahŕňa ich vratnú opravu. Schválený postup zahŕňa obnovu vypršaného prístupu na rovnaký účel s rovnakými či menšími právami (`secret.mjs renew`); nový a širší prístup schvaľuje operátor. Supervisora (pošta) sa pýtaj iba na vlákna, prekryv tém a agentov.
