---
name: web
description: Použi, keď meníš vzhľad alebo skladbu webu (sekcia, banner, tlačidlo, menu, pás, e-shop) a vždy pred ukázaním náhľadu webu operátorovi; aj pri pripomienke „výraznejšie“, „prekrýva sa“, „nesedí na mobile“.
argument-hint: "<url náhľadu> [--at \"<css selektor zmenenej časti>\"]"
---

# web – úprava webu a kontrola pred náhľadom (operátor 2026-12-24)

Platí pre každý web domény. Dizajn, texty a nasadenie konkrétneho webu má skill domény; ak ho doména má, použi oba.

## Pred zmenou

1. Prelož pripomienku na to, čo má návštevník vidieť, a napíš si to jednou vetou. „Výraznejšie“ alebo „novinka“ znamená vizuálne iný blok (celoširokový banner s vlastnou farbou, veľkosťou a obrazom), nie ďalší prvok v rovnakom rytme stránky.
2. Jedna vec má na stránke jedno miesto a jednu výzvu. Keď pridáš nový blok, odstráň staré tlačidlo či pás, ktoré vedú na to isté.
3. Vzhľad ber z webu, ktorý už je: jeho farby, písmo, odstupy, prípadne stránka veci, ktorú banner ukazuje. Do časti s absolútne umiestnenými prvkami nový prvok nepridávaj bez úpravy celej časti.
4. Druhá pripomienka k tej istej veci znamená, že smer je zlý: zmeň návrh, nepridávaj k nemu.

## Pred ukázaním náhľadu (povinné)

1. `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs layout <url> [<url> ...] --at "<selektor zmenenej časti>" --out <nový priečinok v pracovných súboroch>` pre každú zmenenú stránku (asi 10 s na stránku; berie aj súbor `.html`). Meria 9 veľkostí okna od 360×640 po 1920×1080: prekrytý text a tlačidlá, zakryté tlačidlá, orezaný text, zalomenú položku vodorovného menu, vodorovné posúvanie.
2. Nález oprav a zmeraj znova do nového priečinka. Riadok `first screen … lies under the floating …` hovorí, že plávajúca lišta (cookies) zakrýva tlačidlo na prvej obrazovke: oprav ho, alebo ho povedz operátorovi. Nález, ktorý je chybou merania, over na snímke, vymenuj ho v odpovedi a nahlás (`workflow:error`).
3. Pozri obe snímky, ktoré príkaz vypíše (`…-mobile.png`, `…-desktop.png`), nástrojom Read. Meranie nevidí text na fotke, prázdne miesta, zlé zarovnanie a či je blok naozaj výrazný. Porovnaj ich s vetou z bodu 1 pred zmenou.
4. Správanie (menu, formulár, rozbaľovanie), ktoré si menil, vyskúšaj skriptom `browser.mjs run`.
5. V odpovedi povedz, čo si zmeral a videl. Bez merania netvrď, že náhľad je v poriadku.

nie pohľad na jednu či dve snímky, lebo agent ukázal náhľad s orezaným tlačidlom a operátor chybu našiel sám („neostatoval scresnhoty su tam CTA ktore sa prekryvaju“, 2026-12-24).
nie druhé tlačidlo a ďalší rovnaký pás pri „ešte výraznejšie“, lebo operátor čakal „full baner vizaulne odlisny od behneho tempa stranky“ (2026-12-24).
