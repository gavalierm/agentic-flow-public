---
name: login
description: Použi, keď sa prihlasuješ na web alebo do adminu menom a heslom (skript, curl, fetch, requests, prehliadač) alebo píšeš skript či skill, ktorý sa prihlasuje.
---

# login – prihlásenie raz, potom uložená session (operátor 2026-12-14 a 2026-12-15, P-018)

Prihlásenie bez cookies je pre web nové zariadenie. Majiteľ účtu dostane oznam o prihlásení z neznámeho miesta (Shoptet), ochrana proti robotom beh zablokuje (Incapsula na beretta.com, 2026-12-06) a veľa prihlásení zamkne účet. Preto sa agent prihlási raz, session (cookies) uloží a ďalšie behy ju použijú.

1. Poradie v každom behu: načítaj uloženú session, over ju jednou požiadavkou na stránku za prihlásením, prihlás sa iba vtedy, keď neplatí (presmerovanie na prihlasovací formulár, 401, 403), a novú session hneď ulož.
2. Session je tajomstvo: otvára účet ako heslo. Ukladaj ju iba do `<projekt>/local/tajomstva/` (`workflow:secrets`), súbor 600, jedna služba jeden súbor (`<služba>-session.json`, `<služba>-cookies.txt`). Worktree témy nemá `local/`: cesta ide do hlavnej kópie projektu.
3. Prehliadač: `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs run --profile <služba> <skript.mjs>`, rovnako `text … --profile <služba>` a `shot … --profile <služba>`.
   - Profil `local/tajomstva/prehliadac/<služba>/` drží cookies a úložisko stránky medzi behmi, aj cookies relácie, ktoré Chrome pri zatvorení zahodí.
   - Skript vyplní formulár iba vtedy, keď stránka za prihlásením ukáže prihlásenie.
   - Behy s jedným profilom idú za sebou; druhý počká na prvý.
   - Vlastný nástroj nad `puppeteer-core`: `browser.mjs path --profile <služba>` vypíše `userDataDir`.
4. curl: ten istý súbor v `-c` aj `-b` pri každom volaní: `curl -sS -c "$J" -b "$J" …`.
5. Node: prihlásenie ide cez strážcu flow `~/.claude/skills/workflow/scripts/site-session.mjs` (`import(pathToFileURL(path.join(os.homedir(), '.claude', 'skills', 'workflow', 'scripts', 'site-session.mjs')).href)`), nie vlastným POST:
   - `cookieClient({ guard })` je fetch, ktorý drží cookies a sám ide cez presmerovania (cookie z odpovede 302 sa nestratí).
   - `ensureSiteSession(client, url, { check, login, guard })`: načíta session z `local/tajomstva/<doména>-session.json`, overí ju (`check`), prihlási sa (`login`, pred odoslaním `attempt.sent = true`) iba pri neplatnej, pod zámkom domény medzi procesmi a vláknami, a session uloží.
   - `defaultGuard({ block })`: najviac 1 prihlásenie za 10 min a 3 za hodinu na doménu, neúspešné zastaví ďalšie na 24 h. `block: { name, domains, match(url) }` je stránka bloku webu: potom 24 h žiadna požiadavka na jeho domény.
   - Zastavenie (`LoginStopError`) ohlás operátorovi: beh neopakuj a neprihlasuj sa inak.
   - Uloženie skillu (`save skill`) odmietne nový skript, ktorý posiela heslo bez tohto modulu (priamo alebo cez modul skillu).
6. Python: `requests.Session()` s `http.cookiejar.MozillaCookieJar(<súbor>)`; `load(ignore_discard=True)` na začiatku, `save(ignore_discard=True)` po prihlásení a na konci (`ignore_discard` drží aj cookies relácie).
7. Skill domény, ktorý sa prihlasuje: prihlásenie služby je v jednom module skillu nad `site-session.mjs` a ostatné skripty ho volajú (DRY).
8. Session neplatí ani po novom prihlásení, alebo web chce captchu či kód z e-mailu alebo SMS: zastav a povedz to operátorovi. Prihlásenie s overením urobí operátor cez `preview_*` v svojom profile.

nie prihlásenie na začiatku každého skriptu alebo behu, lebo každé pošle majiteľovi oznam o prihlásení z neznámeho miesta a požiadavky bez cookies ochrana webu zablokovala (beretta.com, 2026-12-06).
nie dve prihlásenia naraz (dva produkty, dva HTTP klienti, dve vlákna), lebo druhé zneplatní token prvého, prvé dostane HTTP 403 a séria 403 je pre web útok: 25 prihlásení z piatich vlákien za 20 minút zablokovalo IP stroja pre všetky obchody Shoptetu (2026-12-15).
nie nový pokus o prihlásenie v cykle po chybe, lebo zlé heslo alebo zmenený formulár potom zamkne účet: jeden pokus, potom operátor.
nie session v pracovných súboroch témy, v pamäti, v poznámke ani v správe, lebo cookies otvárajú účet ako heslo (P-018).
