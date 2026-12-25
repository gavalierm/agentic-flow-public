---
name: proposal
description: Použi pred každou stránkou pre operátora (Artifact, html_preview; „artefakt“, „report“, „pre board“, podklad na poradu) a keď predkladáš návrh, report výsledku či prehľad stavu. Forma board zo šablóny, krátka vec ASCII v odpovedi; nie súbor .md ani dlhý text (P-077).
---

# proposal – stránka pre operátora vo forme board (P-077)

Operátor stránku prezerá, nečíta. Každá stránka pre neho (report, návrh, prehľad, podklad na poradu) má formu **board**, aj keď o forme nič nepovie: report pre vedenie, ktorý laik pochopí na jeden pohľad. Hlava so záverom, obrazovky s jednou myšlienkou, kroky (call to action), podrobnosti v zbalenej prílohe. Formu volíš sám podľa obsahu (operátor 2026-11-18):

| Forma | Kedy |
|---|---|
| ASCII diagram v odpovedi (blok kódu, do ~20 riadkov) | tok, štruktúra, stav či porovnanie, ktoré sa zmestia na jednu obrazovku; návrh do 5 riadkov ostáva textom |
| Stránka board (kroky 1–11) | každý väčší návrh, report či prehľad, aj „artefakt“; operátor ju otvorí vo vlákne aj v prehliadači a pri zmene ostáva na tej istej adrese |
| Artifact na claude.ai z tej istej stránky (krok 12) | iba keď operátor povie zdieľať („zdieľaj“, „publikuj“, „daj na claude.ai“) |
| Mapa stavu | čo je hotové a čo nie (sekcia Mapa stavu) |

Vzhľad dáva šablóna, nie návod nástroja Artifact (quickstart, dizajn) ani skill domény: ten dodá iba obsah (`workflow:save`, písanie skillu).

## Stránka board

1. Súbor: `cp ${CLAUDE_PLUGIN_ROOT}/templates/report.html <pracovné súbory>/<report|navrh>-<názov>.html` (cesta pracovných súborov zo štartu, P-052). Farby, písmo a veľkosti šablóny sú zmerané (WCAG AA): použi jej triedy, farby nemeň. Bloky s `data-sample` sú ukážka: prepíš ich vlastným obsahom alebo zmaž. Stránka je jeden súbor bez externých zdrojov (CSS, SVG a skript vnútri, žiadne CDN). Súbor `.md` s návrhom nevzniká.
2. Hlava (`.hero`, tmavý pás), celá na prvej obrazovke:
   - štítok: projekt · téma · dátum;
   - nadpis: záver celej stránky v jednej vete, najviac dva riadky; pri návrhu odporúčanie („Varianta A stačí: o tretinu lacnejšia a hotová do týždňa.“), nie názov témy;
   - 2–3 kľúčové body (`.keys`): heslá do 5 slov bez čísel; každý je samostatná logika, podmet a čo sa stalo alebo čo to spôsobilo („Pokles spôsobili stratené bestsellery“), nie úlomok, ktorý stojí na predchádzajúcom bode;
   - najviac 3 karty s veľkým číslom (`.big3`): nad číslom pomenovanie, čo číslo je („Rast tržieb 2023 → 2025“), pod ním obdobie a spresnenie; hlavné zistenie je jedna z nich (`b.o`);
   - tlačidlo `.go` na kroky, keď stránka od čitateľa niečo chce („Čo od teba treba ↓“). Rámik Rozhodnúť v hlave nie je.
3. Obrazovky (`section.slide`, striedavo `.t`): 3–8, každá je jedna myšlienka:
   - štítok „číslo · téma“ (`.num`);
   - nadpis je záver v jednej vete („Predaj padá, lebo chýba tovar.“), nie názov témy;
   - jedna veta vysvetlenia (`.say`);
   - jeden obrázok alebo bloky, k tomu 2–3 veľké čísla, každé s pomenovaním (`.facts`).
   Čo k sebe patrí (sada, varianta, osoba, krok, dodávateľ), je jeden blok (`.blocks` > `.card`): nadpis, 2–5 riadkov, súčet (`.sum`); odporúčaný blok je `.card.best`. Nie dlhá tabuľka, v ktorej si čitateľ skupiny skladá sám. Chyba, varovanie a čo si neoveril (P-019) sú blok `.alert` navrchu obrazovky (farba, ikona, miesto), nikdy iba veta v texte.
4. Návrh má tieto obrazovky, bez opakovania kontextu, ktorý operátor pozná: problém (1–2 vety a obrázok), návrh vizuálne (schéma toku, bloky zmien: čo, kde, prečo), možnosti ako bloky s odporúčanou prvou a pri každej cena a riziko, dopady a riziká. Súbory a príkazy iba v prílohe.
5. Kroky (`section#dalej`, „Čo ďalej“) sú call to action. Kde stoja: keď na rozhodnutie či krok čaká operátor (jeho pracovný report, návrh), hneď pod hlavou; na stránke pre vedenie či klienta na konci, ako päta. Kroky sú 1–5 kariet `.step`, každá s veľkým číslom, nadpisom so slovesom („Objednaj sadu A“), štítkom kto („Na tebe“, „Robí agent“), 1–2 vetami a pod čiarou jedným údajom (termín, cieľ, cena). Kroky operátora sú prvé a zvýraznené (`.step.me`). Keď nič nečaká: jedna karta „Nič od teba netreba“ (P-059: jeho návrh, s ktorým súhlasíš, „nasadzujem …“). Otázka na rozhodnutie je aj v odpovedi (P-061); ciele, ktoré navrhol agent, v odpovedi označ ako návrh.
6. Príloha na konci stránky: podrobné dáta (tabuľka, zoznam položiek, nové znenia, výpočty) iba v zbalenom `<details class="app">`; jeho `summary` povie, čo v ňom je a koľko. Riadky tabuľky sú zoskupené po blokoch (`tr.g`), pri viac ako 20 riadkoch je nad tabuľkou filter (`.find`, skript šablóny). Zdroje na konci (`.src`), 3–5 riadkov.
7. Text: heslá a krátke vety, odsek najviac 2 vety. Číslo a jednotku (3 %, 1 500 €) a skupiny číslic oddeľuj nezlomiteľnou medzerou (U+00A0), aj vo výstupe skriptu. V obrázku čísla zaokrúhli (156 000 €, 66 zo 100), presné čísla daj do vety pod ním. Text po slovensky. Text, ktorý má operátor čítať, nie je tlmený (sivý, malý, „poznámka“).
8. Dôležitosť ukáž miestom, pozadím celej karty, farbou čísla alebo celým okrajom, nie farebným ľavým okrajom karty. Rámik okolo jednej položky medzi veľkými číslami kresli cez `outline` s `outline-offset`, nie `border` s `padding`, aby číslo ostalo zarovnané s ostatnými.
9. Kontrola: `node ${CLAUDE_PLUGIN_ROOT}/bin/page-check.mjs <súbor>` vypíše každú dvojicu farieb a veľkosť, ktorá nevyhovuje WCAG AA vo svetlom aj tmavom režime, a na stránke zo šablóny aj stenu: text nad 350 znakov, tabuľku nad 8 riadkov a viac ako 2 tabuľky mimo prílohy, zvyšnú ukážku. Stránku s nálezom hook nezobrazí. Potom pozri stránku pri šírke 1280 a 390 px (`workflow:browser`): nič orezané, nič mimo obrazovky. Pripomienku operátora oprav v celej stránke, nie iba na mieste, ktoré ukázal.
10. Zobrazenie: v T3 `html_preview` s cestou k súboru, potom `html_render` (vlákno stránku ukáže); bez T3 stačí adresa do prehliadača. Adresu vypíše hook po `html_render`, inak `node ${CLAUDE_PLUGIN_ROOT}/bin/board.mjs page <súbor>`; daj ju do odpovede ako odkaz [Otvoriť v prehliadači](adresa). Vlastný server nespúšťaj. Odpoveď: odkaz, 1–3 riadky k stránke (záver, odporúčanie) a otázka v bloku Otázky, ak treba rozhodnutie (P-061). Text stránky do odpovede nekopíruj.
11. Uchovanie: stránku, ktorá stojí za uchovanie (rozhodnutie sa na ňu odvoláva, téma pokračuje podľa nej), ulož `save.mjs result <súbor> --as navrh-<názov>.html` (P-067); zmenu stránky `--replace`.
12. Zdieľanie na claude.ai: iba na pokyn operátora, z toho istého súboru nástrojom Artifact; sám ho neponúkaj. Hook odmietne novú stránku bez pokynu. Na účte Claude, ktorý nie je operátorov vlastný, sa najprv spýtaj dialógom (hook povie možnosti): artefakt odtiaľ si operátor musí ručne zdieľať. Zdieľanú stránku potom aktualizuj na jej `url`.

Stránka pre ľudí mimo vlákna (vedenie, klient, kolega) má tú istú formu. Otázky operátorovi do nej nepíš, patria do odpovede.

### Obrázok mimo šablóny

Obrázok, ktorý laik pochopí bez osí a mriežky:
- podiel v celku: 100 štvorcov („keby e-shop mal iba 100 produktov“) alebo jeden pruh 100 % (`.bar`), najviac 4 segmenty, hodnoty v legende pod pruhom;
- sumy vedľa seba: vodorovné pruhy na spoločnej dráhe, suma za pruhom (`.rows`), súčet pod čiarou;
- je a chýba (veľkosť, kus): bodky, plná bodka je, prerušovaný kruh chýba;
- roky: stĺpce s hodnotou nad stĺpcom; dve obdobia: dva vodorovné pruhy a veľké percento zmeny.

Hlavné zistenie má v každom obrázku vlastný vzhľad (červený prerušovaný okraj a šrafovanie, `.rows i.neg`), položku v legende a číslo vedľa obrázku; nikdy rovnaké farby a štýl ako ostatné dáta. Hodnota sa v obrázku nikdy neoreže: číslo, ktoré sa do pruhu nezmestí (úzky segment, mobil), stojí za pruhom.

Vlastná kresba (inline SVG) a farba mimo šablóny spĺňajú WCAG AA v oboch režimoch, merané, nie odhadnuté:
- text voči pozadiu, na ktorom leží, aspoň 4,5 : 1 (veľký text od 24 px aspoň 3 : 1), aj vedľajší text, štítok a popis v diagrame; nie tlmený sivý text na sivom podklade;
- čiara a šípka diagramu voči pozadiu aspoň 3 : 1, aj „zrušené“ či „vypnuté“ (odlíš ich prerušovanou čiarou, nie bledou farbou);
- text stránky aspoň 12 px; text v SVG aspoň 11 px pri šírke stĺpca 720 px: `viewBox` najviac 720 široký, alebo väčšie písmo (text v kresbe širokej 960 sa zmenší na tri štvrtiny);
- farebný štítok: tmavá farba textu na svetlom podklade tej istej farby (v tmavom režime naopak), oranžová a žltá potrebujú tmavší odtieň než modrá;
- šírka podľa okna: obal stránky bez pevnej `max-width` (iba okraje), odsek najviac 75 znakov na riadok, tabuľka širšia než okno má vodorovný posun vo vlastnom obale (`overflow-x: auto`), stránka sama ho nemá ani na úzkej obrazovke.

## Report výsledku

Report výsledku práce (porovnanie, migrácia, kontrola dát) je stránka board s týmto obsahom:

1. Hlava je jeden overený súhrn: čísla z vlastného pozorovania v tejto session, nie prevzaté z výsledku pracovníka ani odvodené (P-019, P-053). Číslo, ktoré si neoveril, je tak označené.
2. Obrazovky ukazujú iba to, čo vyžaduje rozhodnutie, kontrolu alebo pozornosť operátora: zoznam položiek, nie ukážku. Chyby a varovania sú vlastný zvýraznený blok; nikdy nie sú tiché ani schované v texte. Bez nálezu: jeden riadok „nič nevyžaduje pozornosť“.
3. Bez ukážok toho, čo je v poriadku, a bez metrík, ktoré nemajú rozhodovací účel.
4. Téma má jeden report a ten ukazuje stav teraz, nie históriu. Ďalšie zistenia aj ďalšiu prácu témy doň zapíš prepisom (`--replace`; stránku už zdieľanú na claude.ai prečítaj cez `action read`, uprav a publikuj s jej `url`): vyriešenú položku z neho vyraď, nové zistenie, ktoré vyžaduje pozornosť, pridaj; hotové iba spočíta súhrn navrchu („opravené 10 z 11“). Sekcia hotových krokov, zápisov či odpovedí operátora do reportu nepatrí (história je v gite a v handoveri); tabuľku so stĺpcom Stav a 3 a viac hotovými riadkami `page-check.mjs` vypíše a hook ju nezobrazí. Nová stránka nevzniká (operátor 2026-12-04: „dávaj to všetko do jedného“). Samostatnú stránku určí iba operátor: ak si myslíš, že ju práca potrebuje, spýtaj sa dialógom (sekcia v ktorej stránke, alebo nová stránka). Artefakt z vlákna T3 zmazať nejde (potvrdenie mazania sa v ňom nedá položiť), preto zbytočný nevytváraj. Nový artefakt v téme, ktorá už stránky má, hook zamietne a vypíše ich; prejde až po dialógu s operátorom.
5. Každá položka zo zadania má rovnaký prvok na rovnakom mieste (karta, graf, riadok). Položka bez dát má ten istý prvok s nápisom, čo chýba a prečo (graf s textom „nedostatok dát v Google“), nie poznámku pod mriežkou. Jedna vec je jeden blok: graf, príčina a čo s tým stoja spolu pri položke; nie mriežka grafov a zvlášť tabuľka či druhá sekcia s tou istou štruktúrou.
6. Graf: legenda je rad značiek (vzorka čiary či farby a 2–4 slová), nie veta ani odsek. Udalosť v grafe (zvislá čiara) má pri sebe značku (číslo) a pod grafom zoznam: číslo, dátum, čo sa stalo. Farba tvrdí iba zmeraný stav: zelená je zmerané a vyriešené; opravené, ale ešte nezmerané je oranžové s textom „opravené <dátum>, čakáme na dáta“. Stav položky je štítok pod grafom, nie nad ním (inak posúva mriežku). Udalosť s dátumom za koncom dát kresli na pravý okraj grafu, nie mimo neho. Pred grafom načítaj skill harnessu `dataviz`, ak ho zoznam skillov má.

nie stránka bez formy board, keď operátor formu nepovie, ani dlhý dokument, do ktorého sa pribaľujú časti a tabuľky, lebo operátor formu „pre board“ pýtal pri každom reporte a stránku iteroval („keď mu nepoviem, aby to spravil ako board, je to hrozne neprehľadné… niekoľkokrát to s ním musím iterovať“, operátor 2026-12-17; „To je board štýl? veď sa v tom neviem orientovať“, „je to len dlhá tabuľka náhradných dielov a nie je mi jasné, čo všetko vlastne k sebe patrí“, 2026-12-17).
nie rozsiahle tabuľky a hustý text na obrazovkách, lebo vedenie ich nečíta („board, ktorému to predstavujem, nezaujímajú rozsiahle tabuľky… nesmie to byť chudobné… jednoduchšie a graficky“, operátor 2026-12-09).
nie hlavné zistenie iba na jednej obrazovke, ako textový pás pod grafom, ako značka bez čísla ani v rovnakých farbách a štýle ako graf vedľa, lebo ho operátor nevidel („únik si dal ako text, to nikto nečíta“, „máš tam 3 čísla pod sebou, ale komunikácia úniku tam nie je“, „oba grafy vyzerajú rovnako, farebne aj štýlovo“, 2026-12-09).
nie farebný ľavý okraj (border-left) na kartách, boxoch ani rámiku rozhodnutí, lebo ho operátor odmietol ako „hnusný AI slop“ (2026-12-09); ani podčiarknuté slovo ako ozdoba (2026-12-24). Oboje odmietne kontrola stránky.
nie rámik Rozhodnúť v hlave stránky, lebo vedenie nemá byť nútené rozhodovať hneď („rozhodnutie z úvodu daj preč, nenúťme board robiť hneď rozhodnutia“, 2026-12-09); čo od čitateľa treba, ukážu kroky a tlačidlo na ne. Operátorovi rozhodnutia navrchu vyhovujú (vzor SEO reportu s rámikom rozhodnutí navrchu, „extrémne spokojný“, 2026-12-04), preto jeho kroky stoja hneď pod hlavou.
nie holé veľké číslo s vysvetlením iba pod ním, lebo operátor nevedel, čo čísla hovoria („tie tri karty pomenuj jasne, rast tržieb, strata“, 2026-12-09).
nie odrážky ako vety s číslami a vysvetlením, krátke nejasné heslo ani úlomok, ktorý stojí na predchádzajúcej odrážke, lebo operátor ich odmietol („príliš veľa textu, heslovito kratšie“, „čisté, ale nepochopiteľné“, „prázdny text“, 2026-12-09).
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
