---
name: web
description: Použi, keď meníš vzhľad alebo skladbu webu, obrazovky appky či jej makety (sekcia, banner, tlačidlo, menu, karta, riadok zoznamu, panel) a vždy pred ukázaním náhľadu operátorovi; aj pri pripomienke „výraznejšie“, „prekrýva sa“, „nesedí na mobile“, „nemá hierarchiu“.
argument-hint: "<url náhľadu> [--at \"<css selektor zmenenej časti>\"]"
---

# web – úprava webu a kontrola pred náhľadom (operátor 2026-12-24)

Platí pre každý web a appku domény, aj pre maketu obrazovky. Dizajn, texty a nasadenie konkrétneho webu má skill domény; ak ho doména má, použi oba.

## Pred zmenou

1. Prelož pripomienku na to, čo má návštevník vidieť, a napíš si to jednou vetou. „Výraznejšie“ alebo „novinka“ znamená vizuálne iný blok (celoširokový banner s vlastnou farbou, veľkosťou a obrazom), nie ďalší prvok v rovnakom rytme stránky.
2. Jedna vec má na stránke jedno miesto a jednu výzvu. Keď pridáš nový blok, odstráň staré tlačidlo či pás, ktoré vedú na to isté.
3. Vzhľad ber z webu, ktorý už je: jeho farby, písmo, odstupy, prípadne stránka veci, ktorú banner ukazuje. Do časti s absolútne umiestnenými prvkami nový prvok nepridávaj bez úpravy celej časti.
4. Druhá pripomienka k tej istej veci znamená, že smer je zlý: zmeň návrh, nepridávaj k nemu.
5. Prvok (karta, riadok, panel) má jednu hlavnú vec, najväčšiu a najtučnejšiu; ostatné údaje sú menšie a tichšie, stále čitateľné. Medzera vnútri skupiny je menšia ako medzi skupinami, hodnoty ber zo stupnice dizajnu. Po pridaní údaja či fotky do úzkeho miesta prekresli celý prvok, nevkladaj nové medzi ostatné.

## Pred ukázaním náhľadu (povinné)

1. `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs layout <url> [<url> ...] --at "<selektor zmenenej časti>" --out <nový priečinok v pracovných súboroch>` pre každú zmenenú stránku (asi 10 s na stránku; berie aj súbor `.html`). Meria 9 veľkostí okna od 360×640 po 1920×1080: prekrytý text a tlačidlá, zakryté tlačidlá, orezaný text, text, ktorý vytečie z panelu či karty, zalomenú položku vodorovného menu, vodorovné posúvanie, na mobile dotykové plochy pod 44×44 (s `--at` iba v zmenenej časti) a posun rozloženia pri načítaní.
2. Nález oprav a zmeraj znova do nového priečinka. Riadok `first screen … lies under the floating …` hovorí, že plávajúca lišta (cookies) zakrýva tlačidlo na prvej obrazovke: oprav ho, alebo ho povedz operátorovi. Nález, ktorý je chybou merania, over na snímke, vymenuj ho v odpovedi a nahlás (`workflow:error`).
3. Pozri obe snímky, ktoré príkaz vypíše (`…-mobile.png`, `…-desktop.png`), nástrojom Read. Meranie nevidí text na fotke, prázdne miesta, zlé zarovnanie, náhodne zalomený údaj, chýbajúcu hierarchiu (bod 5) a či je blok naozaj výrazný. Porovnaj ich s vetou z bodu 1 pred zmenou.
4. Správanie, ktoré si menil (menu, formulár, rozbaľovanie, posúvanie, načítanie ďalších položiek), zmeraj skriptom `browser.mjs run` pred zmenou aj po nej tou istou veličinou: poloha posunu, výška, počet položiek či požiadaviek, čas.
5. V odpovedi ukáž operátorovi dôkaz: snímku z mobilu aj z desktopu ako obrázok (`![mobil](/absolútna/cesta.png)`) a jednou vetou čísla (nálezy, posun, pri správaní pred → po). Pracovník ich vráti v správe s cestami, ukáže ich hlavné vlákno. Čo si nezmeral, pomenuj. Bez merania netvrď, že náhľad je v poriadku.

nie pohľad na jednu či dve snímky, lebo agent ukázal náhľad s orezaným tlačidlom a operátor chybu našiel sám („neostatoval scresnhoty su tam CTA ktore sa prekryvaju“, 2026-12-24).
nie druhé tlačidlo a ďalší rovnaký pás pri „ešte výraznejšie“, lebo operátor čakal „full baner vizaulne odlisny od behneho tempa stranky“ (2026-12-24).
nie ďalší údaj vložený do hotovej karty, lebo kontrola pretečenia prešla a operátor kartu odmietol: „nema to hierarhciju nema to tempo ani kadenciu“ (2026-12-31).
nie hotová zmena vzhľadu bez snímok v odpovedi, lebo operátor dostal nezmeranú stránku a tlačidlo „Načítať ďalšie“ išlo na živý web so skákajúcim posunom („kazda aplikacia potrebuje posielat dokazy o tom co spravila“, 2026-12-31).
