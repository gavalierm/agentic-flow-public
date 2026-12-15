---
name: nastenka
description: Použi, keď operátor chce niečo odkázať inému operátorovi alebo všetkým („daj na nástenku“, „zverejni na nástenku“, „odkáž mu“), pýta sa, čo je na nástenke, alebo chce odkaz z nástenky zložiť.
---

# nastenka – odkazy medzi operátormi (operátor 2026-12-15)

Nástenka je index vecí, ktoré si operátori chcú odovzdať. Príklady: dohoda z osobného rozhovoru alebo z iného chatu, výsledok, ktorý má druhý operátor vidieť, pokyn. Nástenka nie je log práce (ten ukáže `workflow:missed`). Nie je to ani úloha pre agenta.

1. Zverejni: `node ${CLAUDE_PLUGIN_ROOT}/bin/save.mjs note nastenka --title "..." --content "..." [--to <osoba>|all] [--form report|quote] [--source "..."]`.
   - `--form quote`: slová operátora doslova, najviac 1500 znakov. `report` (predvolený): tvoje prerozprávanie v štýle report pre board. Píš heslá, najviac 6 riadkov po 240 znakov, bez úvodu a bez vysvetľovania. Dlhší text skript odmietne: skráť ho, nedeľ ho na viac odkazov.
   - `--title`: jedna veta, čo sa odovzdáva, najviac 80 znakov.
   - `--to`: alias osoby z `osoby/` repa operátora. Skript ho preloží na id. Viac zhôd alebo žiadnu zhodu skript odmietne. Predvolene `all`.
   - `--source`: odkiaľ vec je: `osobne`, `messenger`, `discord`, `vlákno` (predvolený).
   - Výsledok daj do textu ako odkaz: URL artefaktu alebo cesta súboru v gite.
   - Odkaz sa nemení. Oprava je nový odkaz; starý zlož (krok 3).
   - Tajomstvá a dáta klientov (IBAN, telefón, e-mail zákazníka) na nástenku nepatria.
   - Odkaz zverejníš iba v ťahu operátora. V ťahu zo zvončeka ho skript odmietne (P-047).
2. Čítaj: board, pohľad Nástenka (kláves 9), alebo `node ${CLAUDE_PLUGIN_ROOT}/bin/overview.mjs missed` (sekcia Nástenka ide prvá: nové odkazy celé, staršie ako názvy). Odkazy brainu session: `save.mjs note nastenka --list [--all]`. Štart session vypíše riadok `nástenka: …` s názvami nových odkazov. Povedz ich operátorovi jednou vetou v prvej odpovedi.
3. Zlož iba na pokyn operátora: `save.mjs note nastenka <id>[,<id>] --state processed --reason "..."`. Agent odkaz nespracúva a nezloží ho sám.
4. Pokyn „daj na nástenku“ znamená tento kanál. Iný kanál zápiskov (`notes/<kanál>/`) je pripomienka na neskoršie spracovanie, nie odkaz pre operátora.
