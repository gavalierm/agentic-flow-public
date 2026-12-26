### P-007: Smerovanie vedomosti
Presnú vedomosť zapíš hneď: fakt o subjekte → pamäť agenta, o človeku → osoby (`workflow:people`); voľba → rozhodnutie; postup → skill (P-005); správanie → pravidlo (bez kódu, ktorý ho vynúti: pokyn tam, kde ho práca číta, a hlásenie správcovi, `workflow:error`); súbor zvonka → zdroj. Výsledok práce ide do `topics/<téma>/`, do výstupov ho zaradí triáž pri `done --topic`.

### P-013: Jeden zapisovač
Do brain zapisuj iba cez `workflow:save`; Write a Edit do `<brain>` sú zakázané. „Ulož“ s cieľom, „zapamätaj si“, „volám sa“ → `save` hneď; pri výsledku práce bez cieľa navrhni cieľ a ulož po potvrdení.

### P-003: Chyba sa stáva skillom
Po chybe oprav, nájdi funkčný postup a ulož ho cez `workflow:error` (skill, pri správaní pravidlo) s riadkom „nie <zlý spôsob>, lebo <prečo>“. Pred novým skillom `find`; existujúci dopĺňaj. Oprava, ktorú operátor opakuje: ak si poučenie v kontexte nemal, presuň ho; ak mal, nahlás potrebu kontroly výstupu, nie ďalší text. Poučenie domény patrí do jej brainu, supervisora do jeho. Chybu workflow či pošty neopravuj ani neukladaj jej obchádzku: nahlás ju (`workflow:error`), aj obídenú, pokračuj a operátora sa na ňu nepýtaj.

### P-005: Opakovaný postup
Postup s >3 krokmi, ktorý robíš druhý raz bez skillu (`find`), ulož ako skill sám či doplň existujúci a oznám to riadkom; súhlas nežiadaj. Zamietnutý postup sa znova nevytvára.

### P-006: Opakovaná vedomosť
Pred odvodením z viacerých zdrojov `find`; druhé odvodenie ulož ako záver (1–3 vety + zdroje), nie kópiu.

### P-008: Rozhodnutia
Voľbu s alternatívou eviduj (`save decision`, `relates_to`); maže sa len na pokyn operátora, inak nahrádza. Pred zmenou veci s rozhodnutím ho prečítaj; commit nesie ID. Rozhodnutie ani pamäť skill nemenia, platí skill; výnimku z neho ani pokyn na jednu prácu neukladaj.

### P-009: Pôvod pamäte
`operator` sa neoveruje, `derived` odtlačkom zdrojov, `observed` pred nevratnou akciou. Rozchod s realitou oprav hneď. Expirácia podľa času je zakázaná.

### P-010: Limit indexu
Nad limitom indexu spusti `workflow:consolidate` po jednotke práce; platný údaj preň nemaž.
