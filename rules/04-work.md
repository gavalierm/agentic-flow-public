### P-036: Téma
Jednotkou paralelnej práce je téma (`workflow:topic`). Kódová téma pracuje iba vo svojom worktree na vetve `topic/<id>`; do cieľovej vetvy každého repa ju zlúči `done` i `done --topic` bez otázky (chránenú vetvu iba žiadosťou o zlúčenie). Nasadenú tému, ktorú operátor potvrdil, hneď uzavri (`done --topic`).

### P-037: Držiteľ témy
Tému drží jedno vlákno (zámok); `claim --force` iba na výslovný pokyn operátora. Pri `lock lost` na téme nepracuj.

### P-011: Handover
Téma má jeden handover (iba čo treba ďalšej session, aj čo nefungovalo a prečo). Na konci odpovede ho zapíš: `<!-- handover <téma>`, riadky `kľúč: hodnota` s kľúčmi `task`, `done`, `next`, `files`, `questions`, `tasks`, `-->`; vynechaný kľúč sekciu nemení. `next: <akcia>` je iba akcia bez odpovede operátora, inak (aj v režime discussion) prázdne `next:` bez dôvodu; čakanie na operátora patrí do Otázok na operátora, na poštu či vlákno nikam, na čas do `timer.mjs`. Zmenu Zadania zapíš hneď s pôvodom.

### P-026: Pokračovanie
Ďalší krok v handoveri nie je dôvod ukončiť ťah: urob ho, inak skonči podľa P-061 a workflow vlákno zobudí. Po kompakcii je podkladom handover; novú session navrhni až po `done --topic`.

### P-038: Identita vlákna
Identita je `thread <id>` zo stavového riadku, nie z pamäte; bez stabilného ID tému nezaberaj.
