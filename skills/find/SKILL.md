---
name: find
description: Použi pred každým hľadaním v brain – či subjekt, rozhodnutie, pravidlo, skill alebo skript skillu existuje – namiesto čítania súborov a pred písaním nového skriptu. Vráti iba cesty a jeden riadok popisu.
argument-hint: "<query> | --relates-to <path>"
---

# find – deterministické vyhľadanie v brain (P-031)

- `node ${CLAUDE_PLUGIN_ROOT}/bin/find.mjs <query>` – zhoda na kľúč, alias alebo normalizovaný názov v pamäti, rozhodnutiach, pravidlách a skilloch všetkých úložísk stroja: najprv brain session, potom brain domény, potom ostatné (brainy projektov a domén, `<repo>/agentic/`). Výstup: `cesta: popis`, nikdy obsah; záznam iného operátora (autor commitu, ktorý pridal jeho súbor) končí `[by <meno>]`, záznam mimo brainu session `[store <úložisko>]`. `D-0001` nájde to číslo vo všetkých úložiskách, `<úložisko>/D-0001` iba v menovanom. Bez presnej zhody nasleduje slovná zhoda (všetky slová dopytu v kľúči, mene, aliasoch alebo popise) s riadkom `no exact match: …; word matches:`. Bez zhody v kľúči, mene, aliasoch a popise prečíta telá a vypíše iba cesty záznamov, v ktorých tele sú všetky slová dopytu (`no match in key, name, aliases or description: …; in the body of:`); tak nájdeš tému či voľné slovo, ktoré nie je väzbou (D-0029). Keď všetky slová nemá žiadny záznam, vypíše najviac 5 najbližších (aspoň polovica slov, aj v inom tvare slova) s riadkom `no record has all the words: …; closest:` a počtom `[n/m words]`: sú to kandidáti, over ich popis. `no match` znamená, že záznam neexistuje ani podľa slov v tele, ani ako najbližší. Nie hľadanie iba podľa celého mena, lebo skill pre tú istú prácu pod iným menom by ostal neodhalený a vznikla by duplicita.
- Po presnej zhode ukáže riadok `also:` ďalšie záznamy so slovami dopytu, skilly prvé: postup môže byť v braine iného projektu.
- Textový dopyt vypíše aj skripty skillov, ktoré majú jeho slová v mene súboru alebo v prvom komentári (`cesta: script of skill <skill>: <čo robí>`). Pred novým skriptom hľadaj: existujúci skript zavolaj alebo doplň, druhý nepíš.
- `find.mjs --relates-to <kľúč|D-NNNN|P-NNN|cesta>` – záznamy (najmä rozhodnutia), ktoré sa viažu na danú vec. Pri `D-NNNN` a `P-NNN` aj záznamy, ktoré ho menujú iba v tele (`[named in the body]`). Pred zmenou veci s platným rozhodnutím si rozhodnutie prečítaj (P-008).
- `find.mjs --similar <type-name>` – podobné kľúče rovnakého typu (používa `save`).

Detail záznamu čítaj až po zhode a iba ten jeden súbor (P-001).
