# rules/

Jadro pravidiel (`*.md`), vrstva „workflow“ podľa P-035. Krátke normatívne vety bez zdôrazňovania (veľké písmená, výkričníky): model zdôraznenie berie ako pokyn na väčšiu opatrnosť a pravidlo preháňa (operátor 2026-12-10). Pravidlo nemá výnimku ani „okrem“: hranicu zapíš do rozsahu pravidla, lebo výnimka necháva agenta rozhodnúť po svojom alebo nerozhodnúť (operátor 2026-12-10). Postupy patria do skillov (P-022).
Výsledné pravidlá zostavuje `bin/rules.mjs` z vrstiev jadro → harness → stroj → projekt → lokálne a doručuje ich SessionStart hook (P-021).
Limit po zostavení: 200 riadkov; jadro 10 000 znakov, pravidlá projektu 3 000 znakov. Dôvod a podrobné znenie pravidla P-NNN je v `docs/principles/P-NNN.md`; číta sa iba ten jeden súbor, keď agent nie je istý, prečo pravidlo platí (priečinok sa neprehľadáva, hook to zamietne).
