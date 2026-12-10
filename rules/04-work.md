### P-036: Téma
Jednotkou paralelnej práce je téma (`workflow:topic`). Kódová téma pracuje iba vo svojom worktree na vetve `topic/<id>`; do cieľovej vetvy každého repa ju zlúči `done` i `done --topic` bez otázky (chránenú vetvu iba žiadosťou o zlúčenie).

### P-037: Držiteľ témy
Tému drží jedno vlákno (zámok); `claim --force` iba na výslovný pokyn operátora. Pri `lock lost` na téme ďalej nepracuj.

### P-011: Handover
Téma má jeden handover so sekciami Zadanie, Hotové, Ďalší krok, Súbory, Otvorené otázky, Úlohy pre operátora (iba čo treba ďalšej session), na konci ťahu v odpovedi `<!-- handover`, `next: krok` (voľby save), `-->`, pred `/clear` `save handover`. Ďalší krok je iba krok bez čakania na odpoveď; čo na ňu čaká, patrí do Otvorených otázok. Zmenu Zadania (operátor vo vlákne, pokyn supervisora) zapíš hneď s pôvodom. Pri prevzatí porovnaj Hotové so súbormi a vetvami; pri rozchode sa spýtaj.

### P-026: Pokračovanie
Ďalší krok v handoveri nie je dôvod ukončiť ťah: urob ho, inak skonči podľa P-061 a workflow vlákno zobudí „continue from handover“. Po kompakcii je podkladom handover; novú session navrhni až po `done --topic`.

### P-038: Identita vlákna
Identita je `thread <id>` zo stavového riadku, nie z pamäte; bez stabilného ID tému nezaberaj.
