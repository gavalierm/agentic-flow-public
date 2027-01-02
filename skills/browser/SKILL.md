---
name: browser
description: Použi, keď čítaš web a stránka nejde (403, výzva, prázdny obsah, JavaScript), pri dávke stránok, formulári, klikaní, stránkovaní, snímke stránky, alebo keď chceš inštalovať puppeteer či playwright.
---

# browser – čítanie webu a prehliadač stroja (operátor 2026-11-30 a 2026-12-23)

## Čítanie stránky: rebrík fetch → curl → prehliadač s profilom

`node ${CLAUDE_PLUGIN_ROOT}/bin/site.mjs get <url> [<url> ...] [--out <priečinok v pracovných súboroch>] [--html] [--expect "<text>"]`

- Rebrík prechádza skript, nie ty. Ďalší krok skúsi, keď web nástroj odmietne (výzva, blokovacia stránka aj so stavom 200), keď spojenie zlyhá alebo keď stránka príde bez obsahu. `--expect` je text, ktorý na stránke musí byť (EAN, cena); bez neho sa stránka ráta ako neúplná (`INCOMPLETE`).
- Jednu verejnú stránku môžeš čítať aj nástrojom WebFetch. Keď neprejde alebo obsah chýba, ďalší krok je `site.mjs get`, nie vlastný `curl` ani skript.
- 429 a 503 zastavia web najmenej na 1 h, captcha na 24 h. Zastavenie platí pre všetky nástroje: neobchádzaj ho, súbor stavu nemaž, stav ukáže `site.mjs status`. Captchu rieši iba človek. 401, 403 a 404 bez výzvy sú odpoveď webu, nie chyba nástroja.
- Na jeden web ide jedna požiadavka naraz s pauzou 1 až 2 s, aj medzi procesmi.
- Vstupný krok webu, ktorý ľahšie nástroje trvalo odmieta: `site.mjs entry <doména> curl|browser --why "<dôvod s dátumom>"`; platí v braine na všetkých strojoch. `blocked` je web, na ktorý sa nesmie nič poslať, `none` záznam zruší. Nezapisuj krok, ktorý iba raz prešiel.
- Web, pre ktorý má doména vlastný skill (dodávatelia, vlastný e-shop), číta ten skill.

## Prehliadač

Stroj prehliadač má (chrome-headless-shell harnessu, inak Chrome, Chromium alebo Edge). Riadi ho `browser.mjs` cez `puppeteer-core`; ovládač sa nainštaluje sám pri prvom volaní (asi 2 s), prehliadač sa nesťahuje. Jeden príkaz je jeden ťah pre celú dávku.

1. Text stránok po vykonaní JavaScriptu: `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs text <url> [<url> ...]`. Načíta 4 weby naraz, stránky jedného webu po jednej s pauzou.
   - Dávka: `--out <priečinok v pracovných súboroch>` zapíše stránku do súboru a vypíše iba `<url> -> <súbor> (<n> znakov)`; súbory potom čítaj nástrojom Grep alebo Read. Bez `--out` ide text do výstupu: iba pre pár stránok.
   - Obsah, ktorý príde neskôr: `--wait "<css selektor>"`. Vykreslené HTML namiesto textu: `--html`.
2. Viac krokov (klik, formulár, stránkovanie, cyklus cez zoznam): skript v pracovných súboroch a `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs run <skript.mjs> [argumenty]`. Prehliadač spustí a zavrie `run`; vrátená hodnota sa vypíše ako JSON.
   ```js
   export default async ({ page, args }) => {
     const rows = [];
     for (const url of args) { await page.goto(url, { waitUntil: 'networkidle2' }); rows.push({ url, ean: await page.$eval('.ean', (e) => e.textContent.trim()).catch(() => null) }); }
     return rows;
   };
   ```
   Skript dostane `{ browser, page, puppeteer, args, ready, windowOf }` (API Puppeteer). Viac kariet naraz: `browser.newPage()` a `Promise.all` nad nezávislými stránkami.
   - Pred každou snímkou a meraním: `await ready(page)` alebo `await ready(page, '<selektor>')`. Čaká, kým zmizne úvodná obrazovka appky, inak skript skončí chybou. `networkidle2` na ňu nečaká a text v DOM je pod ňou už hotový.
   - Veľkosť okna: `await page.setViewport(windowOf(390, 844))`. Pod 1024 px je dotykové, od 1024 px má myš (`hover: hover`).
3. Snímka stránky: `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs shot <url alebo súbor.html> <súbor.png> [--full] [--width <px>] [--height <px>]`; čaká na koniec úvodnej obrazovky. Každú snímku, aj z vlastného skriptu, si pozri nástrojom Read, kým o nej niečo tvrdíš; v odpovedi oddeľ, čo si videl na snímke a čo si čítal z DOM. Vlastný web pred ukázaním náhľadu meria `browser.mjs layout` (skill `workflow:web`).
4. Nástroje `preview_*` harnessu použi, keď má stránku vidieť alebo ovládať operátor (náhľad, prihlásenie v jeho profile). Na dávku nie: každá navigácia je ťah modelu.
5. Bez `--profile` má prehliadač z `browser.mjs` prázdny profil: nie je prihlásený nikde a po behu nič nepamätá. Stránka za prihlásením: `--profile <služba>` (`text`, `shot`, `run --profile <služba> <skript>`) drží cookies medzi behmi, postup je `workflow:login`. Prihlásenie s captchou alebo kódom urobí operátor cez `preview_*` v svojom profile.
6. Vlastný nástroj mimo `run`: `puppeteer-core` (prehliadač nesťahuje) a `executablePath` z `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs path`.
7. Stroj bez prehliadača (`browser.mjs` to povie): `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs install-browser` stiahne chrome-headless-shell (asi 280 MB), alebo `WORKFLOW_BROWSER=<cesta>`.
8. Stránka, ktorá sa nenačítala (`FAILED`), je neprečítaný zdroj, nie zdroj bez obsahu: uveď ju vo Failures (P-019).

nie `npm install puppeteer`, `npm install playwright`, `pip install playwright` ani `playwright install`, lebo sťahujú druhý Chrome vedľa toho, ktorý stroj má; na stroji bez `unzip` sťahovanie zlyhalo a ostal prázdny priečinok bez prehliadača (2026-11-30). Hook inštaláciu zamietne.
nie `curl` na stránku, ktorej obsah načíta JavaScript, lebo tabuľky, varianty a EAN v odpovedi chýbajú (flow-public#52).
nie zmena nástroja po 429 či captche, lebo ďalšie požiadavky blok predĺžia a web zablokuje IP adresu stroja (Shoptet, 2026-12-15).
nie 200 volaní `preview_*` na 200 stránok, lebo každé volanie je ťah modelu; `browser.mjs text --out` ich načíta jedným príkazom.
nie snímka bez pozretia ako dôkaz, lebo agent ukázal úvodnú animáciu namiesto obsahu a text z DOM pritom sedel (operátor 2027-01-01: „naco robis screenshoty ked si to neoveril co na nich je a ako to vyzera“).
