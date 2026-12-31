---
name: proposal
description: Použi pred každou stránkou pre operátora (Artifact, html_preview; „artefakt“, „report“, „pre board“, podklad na poradu) a keď predkladáš návrh, report výsledku či prehľad stavu. Forma board zo šablóny, krátka vec ASCII v odpovedi; nie súbor .md ani dlhý text (P-077).
---

# proposal – stránka pre operátora vo forme board (P-077)

Stránku nesú vety, nie čísla. Každá stránka pre operátora (report, návrh, prehľad, podklad na poradu) aj pre klienta má formu **board**, aj keď o forme nič nepovie: laik po prečítaní nadpisov vie, čo sa deje, prečo a čo má urobiť. Poradie: odkaz, čo treba od čitateľa, dôvody, podrobnosti v zbalenej prílohe. Formu volíš sám podľa obsahu (operátor 2026-11-18):

| Forma | Kedy |
|---|---|
| ASCII diagram v odpovedi (blok kódu, do ~20 riadkov) | tok, štruktúra, stav či porovnanie, ktoré sa zmestia na jednu obrazovku; návrh do 5 riadkov ostáva textom |
| Stránka board (kroky 1–11) | každý väčší návrh, report či prehľad, aj „artefakt“; operátor ju otvorí vo vlákne aj v prehliadači a pri zmene ostáva na tej istej adrese |
| Artifact na claude.ai z tej istej stránky (krok 13) | iba keď operátor povie zdieľať a potvrdí to v dialógu |
| Mapa stavu | čo je hotové a čo nie (sekcia Mapa stavu) |

Vzhľad dáva šablóna, nie návod nástroja Artifact (quickstart, dizajn) ani skill domény: ten dodá iba obsah (`workflow:save`, písanie skillu).

## Stránka board

1. Súbor: `cp ${CLAUDE_PLUGIN_ROOT}/templates/report.html <pracovné súbory>/<report|navrh>-<názov>.html` (cesta pracovných súborov zo štartu, P-052). Farby, písmo a veľkosti šablóny sú zmerané (WCAG AA): použi jej triedy, farby nemeň. Bloky s `data-sample` sú ukážka: prepíš ich vlastným obsahom alebo zmaž. Stránka je jeden súbor bez externých zdrojov (CSS, SVG a skript vnútri, žiadne CDN). Súbor `.md` s návrhom nevzniká.
2. Hlava (`header.part`): nadpis je odkaz celej stránky, jedna alebo dve vety aj s číslom, na ktorom záleží („Váš web potrebuje pravidelnú správu. Stojí 15 € mesačne.“), nie názov témy. Pod ním `.lead`: prečo a čo z toho pre čitateľa vyplýva, najviac dve vety. Projekt, téma a dátum sú na konci pri zdrojoch.
3. Časti (`section.part`): 3–7, každá je jedna myšlienka. Nadpis je záver celou vetou („Predaj padá, lebo chýba tovar.“), pod ním 1–2 vety a jedna z týchto vecí:
   - dôvody alebo body (`ul.points`): tučná veta povie bod, zvyšok ho vysvetlí;
   - čo k sebe patrí, sada, varianta, osoba, dodávateľ (`.groups`): vľavo meno aj s cenou („Sada A za 455 €“, odporúčaná má pod menom „Odporúčam“), vpravo veta a 2–5 riadkov; nie dlhá tabuľka, v ktorej si čitateľ skupiny skladá sám;
   - výpočet alebo cena (`table.sum`): riadky a súčet, ktorý povie, čo je („Zaplatíš spolu“);
   - obrázok (`.rows`, `.bar`), keď ide o podiel alebo sumy vedľa seba.
   Hlavné zistenie, ktoré čitateľ nesmie minúť, je celá veta v bloku `.key`, na stránke jedna. Chyba, varovanie a čo si neoveril (P-019) je blok `.alert` navrchu časti, nikdy iba veta v texte.
   Číslo: stojí vo vete, ktorá povie, čo znamená, nie samo veľkým písmom („server odpovie až po 1,5 sekundy“). Porovnanie zvýrazní argument, nie väčšie číslo, a obe strany majú rovnakú jednotku („rok správy, 180 €, stojí menej ako dva PR články, 220 €“; nie mesačná cena vedľa ročnej).
4. Návrh má tieto časti, bez opakovania kontextu, ktorý operátor pozná: problém (1–2 vety a obrázok), návrh vizuálne (schéma toku, bloky zmien: čo, kde, prečo), možnosti ako bloky s odporúčanou prvou a pri každej cena a riziko, dopady a riziká. Súbory a príkazy iba v prílohe.
5. Kroky (`section#dalej`) sú call to action. Kde stoja: keď na rozhodnutie či krok čaká operátor (jeho pracovný report, návrh), hneď pod hlavou; na stránke pre vedenie či klienta na konci. Nadpis povie, čo treba („Od teba treba dve veci“, pre klienta „Stačí zavolať“). Kroky sú očíslovaný zoznam (`ol.points`), 1–5: tučná veta so slovesom a termínom („Objednaj sadu A do piatka.“) a jedna veta prečo a ako. Čo robí agent, je veta pod zoznamom. Keď nič nečaká: „Nič od teba netreba“ (P-059: jeho návrh, s ktorým súhlasíš, „nasadzujem …“). Otázka na rozhodnutie je aj v odpovedi (P-061); ciele, ktoré navrhol agent, v odpovedi označ ako návrh.
6. Príloha na konci stránky: podrobné dáta (tabuľka, zoznam položiek, nové znenia, výpočty) iba v zbalenom `<details class="app">`; jeho `summary` povie, čo v ňom je a koľko. Riadky tabuľky sú zoskupené po blokoch (`tr.g`), pri viac ako 20 riadkoch je nad tabuľkou filter (`.find`, skript šablóny). Zdroje na konci (`.src`), 3–5 riadkov.
7. Text: celé krátke vety, odsek najviac 2–3 vety. Číslo a jednotku (3 %, 1 500 €) a skupiny číslic oddeľuj nezlomiteľnou medzerou (U+00A0), aj vo výstupe skriptu. V obrázku čísla zaokrúhli (156 000 €, 66 zo 100), presné čísla daj do vety pod ním. Text po slovensky. Text, ktorý má operátor čítať, nie je tlmený (sivý, malý, „poznámka“).
8. Dôležitosť ukáž poradím a vetou (`.key`, `.alert`, tučný začiatok bodu), nie ozdobou. Na stránke nie je: číslo samo veľkým písmom, štítok verzálkami ani nad nadpisom, farebný štítok, tlačidlo-pilulka, mriežka rovnakých kariet, tmavý pás s kartami, farebný ľavý okraj.
9. Kontrola: `node ${CLAUDE_PLUGIN_ROOT}/bin/page-check.mjs <súbor>` vypíše každú dvojicu farieb a veľkosť, ktorá nevyhovuje WCAG AA vo svetlom aj tmavom režime, a na stránke zo šablóny aj stenu (text nad 350 znakov, tabuľku nad 8 riadkov, viac ako 2 tabuľky mimo prílohy), zvyšnú ukážku, číslo samo veľkým písmom, verzálky a pilulku. Stránku s nálezom hook nezobrazí. Potom celú stránku zmeraj: `node ${CLAUDE_PLUGIN_ROOT}/bin/browser.mjs layout <súbor> --out <nový priečinok v pracovných súboroch>` nájde prekrytý, orezaný a pretekajúci obsah v celej výške; nález oprav a pozri každú snímku, ktorú vypíše. Náhľad `html_preview` túto kontrolu nenahradí: ukáže iba prvých 4000 px (report-38dcf041). Maketa webu či obrazovky appky na stránke: aj `workflow:web`, bod 5 (hierarchia prvku). Pripomienku operátora oprav v celej stránke, nie iba na mieste, ktoré ukázal.
10. Zobrazenie: v T3 `html_preview` s cestou k súboru, potom `html_render` (vlákno stránku ukáže); bez T3 stačí adresa do prehliadača. Adresu vypíše hook po `html_render`, inak `node ${CLAUDE_PLUGIN_ROOT}/bin/board.mjs page <súbor>`; daj ju do odpovede ako odkaz [Otvoriť v prehliadači](adresa). Vlastný server nespúšťaj. Odpoveď: odkaz, 1–3 riadky k stránke (záver, odporúčanie) a otázka v bloku Otázky, ak treba rozhodnutie (P-061). Text stránky do odpovede nekopíruj.
11. Uchovanie: stránku, ktorá stojí za uchovanie (rozhodnutie sa na ňu odvoláva, téma pokračuje podľa nej), ulož `save.mjs result <súbor> --as navrh-<názov>.html` (P-067); zmenu stránky `--replace`.
12. Zdieľanie s človekom bez prístupu k boardu (stránka aj iný súbor), iba na pokyn operátora: dialóg `AskUserQuestion` (kto odkaz dostane, na koľko dní), ktorého schvaľujúca možnosť (`metadata: {"source": "consent: <jej popisok>"}`) má v `preview` celú cestu súboru, potom `node ${CLAUDE_PLUGIN_ROOT}/bin/board.mjs share <súbor> [--days <n>]`. Odkaz ukáže iba ten súbor; ruší ho `share --revoke <id>`, zoznam `share --list`. Operátor to vie aj sám tlačidlom „Zdieľať“ na boarde.
13. Zdieľanie na claude.ai: iba keď operátor chce claude.ai alebo stroj nemá verejnú adresu boardu, z toho istého súboru nástrojom Artifact; sám ho neponúkaj. Hook odmietne novú stránku bez súhlasu v dialógu: `AskUserQuestion`, ktorý menuje claude.ai, schvaľujúcu možnosť menuje `metadata.source` (`consent: <popisok>`). Na účte Claude, ktorý nie je operátorov vlastný, sa najprv spýtaj dialógom (hook povie možnosti): artefakt odtiaľ si operátor musí ručne zdieľať. Zdieľanú stránku potom aktualizuj na jej `url`.

Stránka pre ľudí mimo vlákna (vedenie, klient, kolega) má tú istú formu a číta sa ako list: čo sa deje, čo dostane, koľko zaplatí, ako začať. Otázky operátorovi do nej nepíš, patria do odpovede.
Stránku v starej forme (značka `board` bez `-2`, trieda `.hero` alebo `.big3`) pri najbližšej zmene prepíš do novej šablóny; ako vzor ju neber.

### Obrázok mimo šablóny

Obrázok, ktorý laik pochopí bez osí a mriežky:
- podiel v celku: 100 štvorcov („keby e-shop mal iba 100 produktov“) alebo jeden pruh 100 % (`.bar`), najviac 4 segmenty, hodnoty v legende pod pruhom;
- sumy vedľa seba: vodorovné pruhy na spoločnej dráhe, suma za pruhom (`.rows`), súčet pod čiarou;
- je a chýba (veľkosť, kus): bodky, plná bodka je, prerušovaný kruh chýba;
- roky: stĺpce s hodnotou nad stĺpcom; dve obdobia: dva vodorovné pruhy a zmena vo vete.

Hlavné zistenie má v každom obrázku vlastný vzhľad (červený prerušovaný okraj a šrafovanie, `.rows i.neg`), položku v legende a vetu pod obrázkom; nikdy rovnaké farby a štýl ako ostatné dáta. Hodnota sa v obrázku nikdy neoreže: číslo, ktoré sa do pruhu nezmestí (úzky segment, mobil), stojí za pruhom.

Vlastná kresba (inline SVG) a farba mimo šablóny spĺňajú WCAG AA v oboch režimoch, merané, nie odhadnuté:
- text voči pozadiu, na ktorom leží, aspoň 4,5 : 1 (veľký text od 24 px aspoň 3 : 1), aj vedľajší text, štítok a popis v diagrame; nie tlmený sivý text na sivom podklade;
- čiara a šípka diagramu voči pozadiu aspoň 3 : 1, aj „zrušené“ či „vypnuté“ (odlíš ich prerušovanou čiarou, nie bledou farbou);
- text stránky aspoň 12 px; text v SVG aspoň 11 px pri šírke stĺpca 720 px: `viewBox` najviac 720 široký, alebo väčšie písmo (text v kresbe širokej 960 sa zmenší na tri štvrtiny);
- farebný text na farebnom podklade: tmavá farba na svetlom podklade tej istej farby (v tmavom režime naopak), oranžová a žltá potrebujú tmavší odtieň než modrá;
- šírka podľa okna: obal stránky bez pevnej `max-width` (iba okraje), odsek najviac 75 znakov na riadok, tabuľka širšia než okno má vodorovný posun vo vlastnom obale (`overflow-x: auto`), stránka sama ho nemá ani na úzkej obrazovke.

## Report výsledku

Report výsledku práce (porovnanie, migrácia, kontrola dát) je stránka board s týmto obsahom:

1. Hlava je jeden overený súhrn: čísla z vlastného pozorovania v tejto session, nie prevzaté z výsledku pracovníka ani odvodené (P-019, P-053). Číslo, ktoré si neoveril, je tak označené.
2. Časti ukazujú iba to, čo vyžaduje rozhodnutie, kontrolu alebo pozornosť operátora: zoznam položiek, nie ukážku. Chyby a varovania sú vlastný zvýraznený blok; nikdy nie sú tiché ani schované v texte. Bez nálezu: jeden riadok „nič nevyžaduje pozornosť“.
3. Bez ukážok toho, čo je v poriadku, a bez metrík, ktoré nemajú rozhodovací účel.
4. Téma má jeden report a ten ukazuje stav teraz, nie históriu. Ďalšie zistenia aj ďalšiu prácu témy doň zapíš prepisom (`--replace`; stránku už zdieľanú na claude.ai prečítaj cez `action read`, uprav a publikuj s jej `url`): vyriešenú položku z neho vyraď, nové zistenie, ktoré vyžaduje pozornosť, pridaj; hotové iba spočíta súhrn navrchu („opravené 10 z 11“). Sekcia hotových krokov, zápisov či odpovedí operátora do reportu nepatrí (história je v gite a v handoveri); tabuľku so stĺpcom Stav a 3 a viac hotovými riadkami `page-check.mjs` vypíše a hook ju nezobrazí. Nová stránka nevzniká (operátor 2026-12-04: „dávaj to všetko do jedného“). Samostatnú stránku určí iba operátor: ak si myslíš, že ju práca potrebuje, spýtaj sa dialógom (sekcia v ktorej stránke, alebo nová stránka). Artefakt z vlákna T3 zmazať nejde (potvrdenie mazania sa v ňom nedá položiť), preto zbytočný nevytváraj. Nový artefakt v téme, ktorá už stránky má, hook zamietne a vypíše ich; prejde až po dialógu s operátorom.
5. Každá položka zo zadania má rovnaký prvok na rovnakom mieste (blok, graf, riadok). Položka bez dát má ten istý prvok s nápisom, čo chýba a prečo (graf s textom „nedostatok dát v Google“), nie poznámku pod mriežkou. Jedna vec je jeden blok: graf, príčina a čo s tým stoja spolu pri položke; nie mriežka grafov a zvlášť tabuľka či druhá sekcia s tou istou štruktúrou.
6. Graf: legenda je rad značiek (vzorka čiary či farby a 2–4 slová), nie veta ani odsek. Udalosť v grafe (zvislá čiara) má pri sebe značku (číslo) a pod grafom zoznam: číslo, dátum, čo sa stalo. Farba tvrdí iba zmeraný stav: zelená je zmerané a vyriešené; opravené, ale ešte nezmerané je oranžové s textom „opravené <dátum>, čakáme na dáta“. Stav položky je veta pod grafom, nie nad ním (inak posúva mriežku). Udalosť s dátumom za koncom dát kresli na pravý okraj grafu, nie mimo neho. Pred grafom načítaj skill harnessu `dataviz`, ak ho zoznam skillov má.

nie stránka bez formy board, keď operátor formu nepovie, ani dlhý dokument, do ktorého sa pribaľujú časti a tabuľky, lebo operátor formu „pre board“ pýtal pri každom reporte a stránku iteroval („keď mu nepoviem, aby to spravil ako board, je to hrozne neprehľadné… niekoľkokrát to s ním musím iterovať“, operátor 2026-12-17; „To je board štýl? veď sa v tom neviem orientovať“, „je to len dlhá tabuľka náhradných dielov a nie je mi jasné, čo všetko vlastne k sebe patrí“, 2026-12-17).
nie rozsiahle tabuľky a hustý text mimo prílohy, lebo vedenie ich nečíta („board, ktorému to predstavujem, nezaujímajú rozsiahle tabuľky… nesmie to byť chudobné… jednoduchšie a graficky“, operátor 2026-12-09).
nie hlavné zistenie iba na jednej obrazovke, ako drobný text pod grafom, ako značka bez vysvetlenia ani v rovnakých farbách a štýle ako graf vedľa, lebo ho operátor nevidel („únik si dal ako text, to nikto nečíta“, „máš tam 3 čísla pod sebou, ale komunikácia úniku tam nie je“, „oba grafy vyzerajú rovnako, farebne aj štýlovo“, 2026-12-09).
nie farebný ľavý okraj (border-left) na kartách, boxoch ani rámiku rozhodnutí, lebo ho operátor odmietol ako „hnusný AI slop“ (2026-12-09); ani podčiarknuté slovo ako ozdoba (2026-12-24). Oboje odmietne kontrola stránky.
nie rámik Rozhodnúť v hlave stránky, lebo vedenie nemá byť nútené rozhodovať hneď („rozhodnutie z úvodu daj preč, nenúťme board robiť hneď rozhodnutia“, 2026-12-09); čo od čitateľa treba, ukážu kroky. Operátorovi rozhodnutia navrchu vyhovujú (vzor SEO reportu s rámikom rozhodnutí navrchu, „extrémne spokojný“, 2026-12-04), preto jeho kroky stoja hneď pod hlavou.
nie holé veľké čísla s malým štítkom, ani s pomenovaním nad nimi, ani karty so štítkami, lebo čitateľ vidí číslo a správa zanikne („nechápem, tá komunikácia je debilná, zvýrazňuješ to, čo je väčšie… vidím 15 €, vidím 7 mesiacov, vidím 6000, všetko ostatné je stratené v malých AI slop labeloch… ja by som to nekúpil“, operátor 2026-12-29 o ponuke pre klienta v prvej forme board; „tie tri karty pomenuj jasne“, 2026-12-09, pomenovanie nestačilo; pilulky, verzálky nad nadpisom a mriežky kariet nazval AI slop už 2026-12-08).
nie nejasné heslo ani úlomok, ktorý stojí na predchádzajúcej odrážke, a nie odrážka na štyri riadky, lebo operátor odmietol oboje („čisté, ale nepochopiteľné“, „prázdny text“, „príliš veľa textu“, 2026-12-09): bod je tučná krátka veta, vysvetlenie za ňou jedna veta.
nie zložitý graf (stĺpce s osami, bodový graf pozícií, scenáre na spoločnej stupnici), lebo ho laik musí najprv pochopiť a operátor ho odmietol (2026-11-13).
nie číslo v úzkom pruhu s `overflow:hidden` ani prípona zalomená na nový riadok, lebo operátor dostal orezané „24 300 €“ („prípona sa nesmie zalamovať“, 2026-12-09).
nie ukážka 24 správnych riadkov z 11 664 ani samostatná stránka namiesto doplnenia, lebo operátor stránku prerábal 4× v jednej session („chcem len zoznam toho, čo treba skontrolovať alebo vyžaduje pozornosť“, 2026-11-17).
nie sivá poznámka pod mriežkou pre položky bez dát ani tá istá vec v dvoch blokoch, lebo operátor položky hľadal a tlmený text nečíta („to čo nemá graf treba zobraziť ako graf s informáciou že nie sú dostatočné dáta… operátor nebude čítať nejaké sivé dimmed poznámky“, „načo to lámeš na 2 bloky“, 2026-12-04, report-2e2ba788).
nie legenda vetou („čiarkovaná čiara = …, zelená = …“), čiara udalosti bez popisu ani zelená pre nezmeranú opravu, lebo operátor nevedel, čo čiara znamená, a zelenú čítal ako vyriešené („legenda by mala byť vo forme legendy a nie bloky textu“, „zelená vertikálna čiara v grafe je čo?“, „opravené, ale nemáš to zmerané, nemôže byť zeleným“, 2026-12-04, report-66152bdc).
nie farby „od oka“, lebo operátor diagram siete neprečítal: popisy 11,5 px v kresbe širokej 960, sivý popis 2,5 : 1 a oranžový 3,9 : 1 („toto určite nespĺňa čitateľnosť, neviem to prečítať“, 2026-11-22).
nie pevná šírka stránky (do v2.0.119 „šírka do 960 px“), lebo tabuľka a porovnanie sa operátorovi do reportu nezmestili ani na širokom okne („stále riešim, že sa mi tam nevojde, čo chcem“, 2026-12-03).
nie sekcia hotového pri ďalšej práci („Opravy <dátum>“ s tabuľkou Krok | Čo sa zmenilo | Stav, „Tvoje odpovede“), lebo operátor sa hotovým prehrabával znova („mňa už nezaujíma to čo je hotové… zaujíma ma to čo nie je vyriešené, čo si vyžaduje moju pozornosť“, 2026-12-14, report-d0f275e8).
nie nový artefakt bez pohľadu na stránky témy, lebo vznikli 2 takmer rovnaké reporty a zbytočný sa z vlákna nedal zmazať (operátor 2026-11-18).

## Mapa stavu

Prehľad, čo je hotové a čo nie (stav skillu, migrácie, plánu, práce po častiach; „ukáž stav“, „čo je hotové“, „kde sme“), je strom zo šablóny. Stránku nepíšeš, píšeš iba údaje:

1. Údaje: `<pracovné súbory>/stav-<názov>.json`:
   `{"title": "…", "root": {"name": "…", "note": "…"}, "areas": [{"name": "…", "items": [["done", "čo", "kde", "poznámka"]]}], "log": [["20. 11. 00:12", "čo sa zmenilo"]]}`
   - `root` je to, čoho stav ukazuješ (skill, projekt, migrácia); `areas` sú jeho schopnosti alebo časti práce (do ~8); `log` sú posledné zmeny, najnovšia prvá.
   - Položka je jedna vec, ktorú operátor pozná menom, nie súbor ani commit. `kde` (skill, skript, súbor) a `poznámka` sú nepovinné.
   - Stav položky: `done` hotové, `work` robí sa, `wait` čaká na operátora (poznámka = čo má urobiť), `miss` chýba, `off` zrušené (poznámka = prečo).
   - `done` iba po vlastnom overení (P-019); čo si neoveril naživo, napíš do poznámky položky.
2. Stránka: `node ${CLAUDE_PLUGIN_ROOT}/bin/status-map.mjs <údaje.json>` zapíše `stav-<názov>.html` vedľa údajov. Neznámy stav či prázdnu položku odmietne s miestom chyby.
3. Zobrazenie a uchovanie podľa krokov 10–11. Farby a veľkosti šablóny sú zmerané (WCAG AA), stránku z nej nekontroluješ. Je to jeden dokument práce („Report výsledku“ bod 4): pri zmene uprav údaje, spusti skript znova a ukáž tú istú stránku (adresa v prehliadači ostáva; zdieľanú publikuj s jej `url`); ulož údaje aj stránku.

Hotové sú malé štítky a nehotové veľké lístky, preto oko ide na to, čo ostáva. Nie vlastná stránka stavu ani tabuľka so stĺpcom „stav“, lebo strom zo šablóny operátor číta na jeden pohľad („extrémne prehľadný o tom, čo je spravené a čo nie“, 2026-11-20).

Nie je to návrh: dokument, ktorý má byť v repe ako Markdown (README, dokumentácia kódu), a správa inému agentovi (pošta je text, P-041).
