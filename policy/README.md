# policy/

`policy.json`: jediný deklaratívny zdroj nastavení workflow (P-017, P-015). Adaptéry z neho generujú natívne súbory harnessov.
Projekt hodnoty dopĺňa v `<brain>/policy.json`. Hodnoty zodpovedajú tabuľke „Predvolené hodnoty politiky“ v `docs/principles/README.md`.

`fixed/<report-fp>`: jeden súbor na opravené hlásenie chyby workflow (P-003). Správca ho pridá v commite opravy; kľúč je riadok `key:` hlásenia, obsah jeden riadok s opisom opravy. Štart session podľa neho vypíše skill, ktorý chybu obchádzal (`scripts/report.mjs` `fixedWorkarounds`). Súbor sa nemení ani nemaže: jeho čas určuje, či bol skill upravený po oprave.
