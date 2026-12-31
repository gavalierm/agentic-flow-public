---
name: secrets
description: Použi, keď pracuješ s tajomstvom (heslo, token, kľúč, súbor z request_secret): kontroluješ jeho formát alebo platnosť, kopíruješ ho alebo o ňom niečo vypisuješ.
---

# secrets – tajomstvo nikdy v prepise (P-018, P-003)

1. Z tajomstva vypisuj iba booleany a dĺžky: obsahuje oddeľovač (`@`, `:`), počet častí, dĺžka každej časti, zhoda so vzorom (regex → true/false).
2. Časť tajomstva (napr. doménu adresy) vypíš iba po overení, že zodpovedá vzoru, ktorý ju robí verejnou (e-mail pred `@`); inak iba false.
3. Overenie prihlásením (SMTP, API) vypíše iba OK/FAIL a typ chyby, nie text odpovede, ktorý môže obsahovať vstup.
4. Správca tajomstiev (`bws`, `bw`, `vault`, `op`) vypisuje hodnoty aj v zozname a pri zápise: názvy cez filter (`bws secret list <projekt> --output json | jq -r '.[].key'`), hodnotu do premennej (`X=$(… | jq -r .value)`) alebo do súboru v `local/tajomstva/`, zápis s `--output none`. Príkaz, ktorého hodnoty idú na výstup, hook zamietne (report-b1bf2fa5).
5. Tajomstvo ukladaj príkazom `node <plugin>/bin/secret.mjs save <projekt>/local/tajomstva/<služba>.env --key <KĽÚČ> < <zdroj hodnoty>` (celý súbor, napr. kľúč SSH: bez `--key`). Keď je na stroji napojený Bitwarden, hodnota ide najprv tam a potom do súboru (operátor 2026-12-30); hodnotu nevypíše. Platí pre každé tajomstvo: od operátora, vygenerované, nastavené na zariadení.
   - `Bitwarden: <názov>` vo výstupe znamená uložené; `NOT in Bitwarden` znamená iba súbor, koniec ťahu to skúsi znova sám. Koniec ťahu pošle aj súbor, ktorý zapísal iný príkaz.
   - Pred kartou pre operátora hľadaj aj tam: `secret.mjs list <slovo>` (iba názvy); stratený súbor vráti `secret.mjs restore <názov> <súbor>`.
   - Do Bitwardenu nejde session prihlásenia, stará kópia, záloha, prázdny súbor a súbor nad 16 kB (`secret.mjs sync` ich vypíše).
   Súbory sú iba v `<projekt>/local/tajomstva/` (P-018), nikde inde v `local/` ani v pracovných súboroch:
   - hodnoty ako riadky `KLÚČ=hodnota` v `<služba>.env` (`local/tajomstva/github.env`: `GH_TOKEN=…`), jedna služba jeden súbor; hodnotu s medzerou, `#` alebo `$` daj do jednoduchých úvodzoviek;
   - súbory tajomstiev (súkromný kľúč, JSON servisného účtu) vedľa nich (`local/tajomstva/ssh/id_ed25519`);
   - práva: priečinok 700, súbor 600 (`chmod 600 local/tajomstva/<služba>.env`); chýbajúci priečinok založ `mkdir -m 700 -p local/tajomstva`;
   - hodnotu od operátora vypýtaj cez `request_secret` s `delivery: "file"` a zo súboru ju ulož bez výpisu a súbor zmaž v tom istom príkaze (`node <plugin>/bin/secret.mjs save local/tajomstva/github.env --key GH_TOKEN < "$file" && rm -f -- "$file"`);
   - prístup k serveru, hostingu, Cloudflare či DNS pýtaj najprv poštou od persony, ktorá server spravuje (`server_persona` v `~/.config/agentic-flow/config.json`, napr. `"server_persona": "<meno>"`): má prístup alebo krok urobí sama; operátora až keď odpovie, že ho nemá, a napíš to do karty (operátor 2026-12-29); inak kartu hook zamietne;
   - súbor z `request_secret` je dočasný: hodnotu ulož hneď. Čo neuložíš, presunie hook na konci ťahu do `local/tajomstva/<menovka karty>/<pole>` brainu (report-23fdf9cd). Jednorazový kód, PIN a heslo sudo pýtaj cez `fields` s menom poľa na `_once`: také pole neukladá, iba zmaže. Pred kartou pozri `local/tajomstva/` brainu aj projektu: operátor zadáva prístup raz.
   Odovzdávaj ho cestou k súboru, nie hodnotou v príkaze ani v správe: načítanie `set -a; . local/tajomstva/<služba>.env; set +a` v tom istom príkaze, v Node `process.loadEnvFile('local/tajomstva/<služba>.env')`. Do pamäti a dokumentov píš iba cestu a meno premennej.
   - obnova vypršaného prístupu, ktorý už používaš (P-059): `<nástroj služby> | node <plugin>/bin/secret.mjs renew local/tajomstva/<súbor> [--key <KĽÚČ>]`; hodnotu nevypíše, starú odloží vedľa. Priamy prepis súboru hook zamietne.
6. Tajomstvo pre MCP server z `.mcp.json`: `${VAR}` sa tam dosadzuje z prostredia, v ktorom Claude Code štartoval; hodnotu daj serveru zo súboru v `<projekt>/local/` (spúšťací skript servera ho načíta) alebo z prostredia spustenia; riadok štartu `mcp: server … gets the literal ${…}` hlási premennú, ktorá sa nedosadí. Nie hodnotu iba v `env` súboru `.claude/settings.json` či `.claude/settings.local.json`, lebo platí pre Bash, ale server dostal doslovné `${VAR}` a vracal 401 (report-ef63d010, 2026-11-13).
7. Prihlásenie na web menom a heslom robí agent raz a session (cookies) ukladá vedľa hesla: `workflow:login`.
8. Keď sa časť tajomstva dostala do prepisu: povedz to operátorovi hneď (čo a koľko znakov, nie hodnotu) a navrhni zmenu tajomstva.
nie vlastný skript či `bws secret create` na ukladanie, lebo `secret.mjs save` robí oboje a pri prepise nechá v Bitwardene predošlú hodnotu.
nie `split()` a výpis časti (napr. `u.split('@')[-1]`), lebo bez oddeľovača vráti celú hodnotu a tajomstvo sa ocitne v prepise (2026-11-03).
