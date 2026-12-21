---
name: catch-up
description: Použi, keď operátor napíše iba „zhrnutie“, „zhrň“, „catch up“, „kde sme“ alebo „o čom je toto vlákno“: zhrnutie vlákna na 15 sekúnd, overenie, či otázky a úlohy ešte platia, a uzavretie témy, ktorej práca už nie je potrebná.
---

# catch-up – zhrnutie vlákna (operátor 2026-12-21)

Operátor sa vracia do starého vlákna a nevie, o čom je. Po odpovedi vie za 15 sekúnd, o čo ide a čo má urobiť. Keď práca už nie je potrebná, vlákno sa uprace. Pokyn, ktorý je celý iba jedným zo slov politiky `prompt.catch_up_prompts` (aj bez diakritiky), hook ohlási riadkom `catch-up requested`.

1. **Zber:** `node ${CLAUDE_PLUGIN_ROOT}/bin/catch-up.mjs` (jedno volanie, iba čítanie). Za každú držanú tému vypíše handover (Zadanie, posledné Hotové, Ďalší krok, Otvorené otázky, Úlohy pre operátora, Súbory), čas poslednej práce, záznamy brainu a vydania flow od nej, kópiu kódu a časovač vlákna. Vlákno bez témy: zhrň z tohto rozhovoru, kroky 2 a 3 vynechaj.
2. **Platnosť:** pri každej otázke a úlohe rozhodni:
   - platí;
   - neplatí: neskorší záznam na ňu odpovedal, vec, na ktorú sa pýta, už nie je, alebo je to duplikát inej položky. Dôkaz prečítaj (záznam celý, `find` s jeho menom), názov z výpisu nestačí;
   - neisté: ostáva.
   Neplatnú položku odstráň a duplikáty zlúč do jednej: `save.mjs handover <téma> --questions "<zvyšné>"` (úlohy `--tasks`). Skill, ktorý téma používa a výpis ho menuje ako zmenený, prečítaj znova pred ďalším krokom.
3. **Cesta:**
   - **Uzavrieť** iba pri jasnom dôkaze. Téma je hotová (výpis `finished`, alebo po kroku 2 nič nedlží a nemá krok) → `done.mjs --topic` (skill `workflow:done`, triáž). Práca už nie je potrebná (urobená inde, nahradená) → `done.mjs --topic --cancel`. Potom ako posledný krok ťahu označ vlákno ako vybavené: nástroj `t3_thread_organize`, `action: settle`, bez `threadId`. Neuzatváraj tému v režime diskusie, kódovú tému s necommitnutými zmenami ani tému s platnou otázkou.
   - **Pokračovať** inak a pri pochybnosti. Okrem kroku 2 nič nemeň, ďalší krok iba povedz.
4. **Odpoveď** má 4 riadky, každý najviac 2 vety, bez logov a bez opisu commitov:
   - **O čom to je:** problém a prečo na ňom záleží.
   - **Kde to je:** čo je hotové, kde leží výsledok (cesta, artefakt), stav kódu.
   - **Čo ostáva:** 1 až 3 body; odstránené položky jednou vetou s dôvodom.
   - **Ďalší krok:** jedna akcia alebo jedno rozhodnutie, odporúčanie prvé.

   Pri Uzavrieť stačí jedna veta: čo je hotové a prečo je téma uzavretá. Otázku, na ktorú téma čaká, napíš pod **Otázky na operátora:** doslova z handoveru, nie inými slovami: hook Stop preformulovanú otázku pridá ako novú položku. Riadok položiek a **Stav:** podľa P-061.
