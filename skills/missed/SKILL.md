---
name: missed
description: Použi, keď sa operátor pýta, čo zameškal, čo je nové, čo sa robilo, kým nebol pri počítači, kde nájde dokument či artefakt z práce iného operátora alebo vlákna, alebo chce adresu či stránku brainu (Brain board).
---

# missed – čo som zameškal (operátor 2026-12-14, P-078)

Brain zdieľajú dvaja operátori. Jeden nevidí prácu vlákien druhého a nevie, kde sú jej dokumenty a artefakty. Tento skill dá zoznam tej práce od posledného výpisu.

1. `node ${CLAUDE_PLUGIN_ROOT}/bin/overview.mjs missed` vypíše najprv nástenku (nové odkazy pre teba celé, ďalšie otvorené ako názvy; skill `workflow:nastenka`), potom prácu ostatných operátorov od posledného výpisu na tomto stroji, po brainoch a v triáži: **Na prečítanie** (hotové témy s dokumentom: súbor vo `vystupy/` projektu, artefakt), **Rozpracované** (témy, ktoré bežia), **Hotové bez dokumentu** (jeden riadok názvov) a **Ďalej** (rozhodnutia, skilly, zrušené témy). Prvý výpis stroja ukáže posledných 7 dní.
2. Výstup daj operátorovi do odpovede celý a bez zmeny. Je to zoznam v chate: nie artefakt, nie `html_preview`, nie súhrn. Odkazy nechaj tak: súbor otvorí T3, artefakt claude.ai.
3. Výpis posunie značku. Ďalší výpis ukáže iba novšiu prácu: videné = vypísané.
4. Adresa, odkaz či stránka brainu pre operátora („url na brain“, „otvor board“) je Brain board, jedna stránka nad brainmi stroja: `node ${CLAUDE_PLUGIN_ROOT}/bin/board.mjs url` vypíše odkaz a board spustí, keď nebeží. Git adresu repa brainu daj iba na otázku po repe, gite či klone (report-6b6b8054: operátor chcel board, agent poslal git adresu a povedal, že stránka nebeží).
4. Znova ukázať: `missed --since 7d` alebo dátum (`--since 2026-12-10`). Značku nepohne. Aj práca tohto stroja: `--all`.
5. Dokument uzavretej témy je v gite projektu, vo `vystupy/<typ>/`; ten súbor otvorí každý operátor. Artefakt iného účtu otvoríš, iba keď ho autor zdieľal.
