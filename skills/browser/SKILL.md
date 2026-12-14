---
name: browser
description: Použi, keď potrebuješ prehliadač: stránka, ktorej obsah načíta JavaScript, dávka stránok, formulár, klikanie, stránkovanie, snímka stránky, alebo keď chceš inštalovať puppeteer či playwright.
---

# browser – prehliadač stroja (operátor 2026-11-30)

Stroj prehliadač má (chrome-headless-shell harnessu, inak Chrome, Chromium alebo Edge). Riadi ho `browser.mjs` cez `puppeteer-core`; ovládač sa nainštaluje sám pri prvom volaní (asi 2 s), prehliadač sa nesťahuje. Jeden príkaz je jeden ťah pre celú dávku.

1. Text stránok po vykonaní JavaScriptu: `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs text <url> [<url> ...]`. Načíta 4 stránky naraz.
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
   Skript dostane `{ browser, page, puppeteer, args }` (API Puppeteer). Viac kariet naraz: `browser.newPage()` a `Promise.all` nad nezávislými stránkami.
3. Snímka stránky: `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs shot <url alebo súbor.html> <súbor.png> [--full] [--width <px>] [--height <px>]`; snímku si pozri nástrojom Read.
4. Nástroje `preview_*` harnessu použi, keď má stránku vidieť alebo ovládať operátor (náhľad, prihlásenie v jeho profile). Na dávku nie: každá navigácia je ťah modelu.
5. Bez `--profile` má prehliadač z `browser.mjs` prázdny profil: nie je prihlásený nikde a po behu nič nepamätá. Stránka za prihlásením: `--profile <služba>` (`text`, `shot`, `run --profile <služba> <skript>`) drží cookies medzi behmi, postup je `workflow:login`. Prihlásenie s captchou alebo kódom urobí operátor cez `preview_*` v svojom profile.
6. Vlastný nástroj mimo `run`: `puppeteer-core` (prehliadač nesťahuje) a `executablePath` z `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs path`.
7. Stroj bez prehliadača (`browser.mjs` to povie): `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs install-browser` stiahne chrome-headless-shell (asi 280 MB), alebo `WORKFLOW_BROWSER=<cesta>`.
8. Stránka, ktorá sa nenačítala (`FAILED`), je neprečítaný zdroj, nie zdroj bez obsahu: uveď ju vo Failures (P-019).

nie `npm install puppeteer`, `npm install playwright`, `pip install playwright` ani `playwright install`, lebo sťahujú druhý Chrome vedľa toho, ktorý stroj má; na stroji bez `unzip` sťahovanie zlyhalo a ostal prázdny priečinok bez prehliadača (2026-11-30). Hook inštaláciu zamietne.
nie `curl` na stránku, ktorej obsah načíta JavaScript, lebo tabuľky, varianty a EAN v odpovedi chýbajú (flow-public#52).
nie 200 volaní `preview_*` na 200 stránok, lebo každé volanie je ťah modelu; `browser.mjs text --out` ich načíta jedným príkazom.
