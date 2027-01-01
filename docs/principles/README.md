# Princípy workflow (špecifikácia)

Zdroj pravdy pre tento workflow je tento priečinok (`docs/principles/`) v repe `agentic-flow`. Vznikol prevzatím sekcií „Dohodnuté princípy“ a „Predvolené hodnoty politiky“ zo zápiskov operátora (stav 2026-11-01, P-001 až P-053 vrátane rozhodnutí k medzerám z plánovania, bez otvorených výhrad). Mená osôb, konkrétne cesty a názvy služieb z príkladov sú zovšeobecnené (P-004); názvy harnessov a prostredí (Claude Code, Codex, T3), pre ktoré existujú adaptéry, ostávajú, lebo sú to mechanika, nie dáta inštancie.

Zmena princípu sa robí v jeho súbore, vo vývojovej vetve, a workflow sa z princípov odvodí nanovo (ZAMER: vždy nanovo, nikdy iterácia).

Konvencie zápisu: `<brain>` je koreň brain repa (P-024), `<plugin>` je koreň klonu workflow (`~/.claude/skills/workflow/`, P-048), `<project>` je koreň projektu. Technické identifikátory sú anglické (P-049). Príkazy a skripty sú iba Node.js (P-034).

## Dohodnuté princípy

Každý princíp je v samostatnom súbore `P-NNN.md`. Agent číta jeden súbor, ktorý potrebuje (dôvod pravidla, ktoré nie je jasné); celý priečinok sa neprehľadáva (hook to zamietne). Krátke normatívne znenie je v `rules/`.

## Zoznam

- [P-001](P-001.md): Otrava kontextu (context poisoning)
- [P-002](P-002.md): Prekročenie rozsahu (scope creep)
- [P-003](P-003.md): Chyba sa stáva skillom (error-to-skill)
- [P-004](P-004.md): Agnostický workflow (project/agent/session-agnostic)
- [P-005](P-005.md): Opakovaná činnosť sa stáva skillom (procedure crystallization)
- [P-006](P-006.md): Opakovaná vedomosť sa stáva pamäťou (knowledge crystallization)
- [P-007](P-007.md): Jednoznačné smerovanie vedomosti (knowledge routing)
- [P-008](P-008.md): Evidencia rozhodnutí (decision record)
- [P-009](P-009.md): Overovanie pamäte podľa pôvodu (memory staleness)
- [P-010](P-010.md): Limit indexu a triedenie pamäte (memory consolidation)
- [P-011](P-011.md): Handover (prenos rozpracovanej práce)
- [P-012](P-012.md): Jednotka práce a odbočenie z témy (unit of work, topic drift)
- [P-013](P-013.md): Jeden vstupný bod zápisu (single writer)
- [P-014](P-014.md): Lokálnosť mechanizmov (no global state)
- [P-015](P-015.md): Vynútenie cez nastavenia repozitára (settings as enforcement)
- [P-016](P-016.md): Distribúcia a aktualizácia workflow (workflow as submodule)
- [P-017](P-017.md): Jeden zdroj, adaptéry pre harnessy (harness adapters)
- [P-018](P-018.md): Ochrana dát (destructive operations)
- [P-019](P-019.md): Overené podklady pre rozhodnutie (grounding)
- [P-020](P-020.md): Overenie práce (verification)
- [P-021](P-021.md): Štartovacia sekvencia (boot sequence)
- [P-022](P-022.md): Rozpočet štartovacieho kontextu (context budget)
- [P-023](P-023.md): Vkladanie do kontextu počas session (mid-session injection)
- [P-024](P-024.md): Oddelenie mechaniky a dát (workflow vs. brain)
- [P-025](P-025.md): Roly a mandát (roles and mandate)
- [P-026](P-026.md): Kompakcia a pokračovanie (compaction, continuation)
- [P-027](P-027.md): Pracovník bez workflow (worker isolation)
- [P-028](P-028.md): Cyklus chýb pracovníka (worker error loop)
- [P-029](P-029.md): Základné skilly (base skills)
- [P-030](P-030.md): Neagentické sekvencie sa stávajú skillom so skriptom (command sequence crystallization)
- [P-031](P-031.md): Deterministické vyhľadávanie v brain (`find`)
- [P-032](P-032.md): Umiestnenie skillov podľa autora (skill ownership)
- [P-033](P-033.md): Jednotka práce vo worktree (worktree per unit of work)
- [P-034](P-034.md): Spustiteľné časti workflow v Node.js (single cross-platform runtime)
- [P-035](P-035.md): Vrstvy pravidiel (rule layers)
- [P-036](P-036.md): Téma ako jednotka práce (topic)
- [P-037](P-037.md): Držiteľ témy (topic holder)
- [P-038](P-038.md): Identita vlákna (stable thread identity)
- [P-039](P-039.md): Spoločné dáta ako samostatné súbory, indexy sa generujú (derived indexes)
- [P-040](P-040.md): Zápis a synchronizácia brain (brain write and sync)
- [P-041](P-041.md): Pošta ako samostatná služba (comms service); stav správy: P-072
- [P-042](P-042.md): Úroveň správy podľa blokovania odosielateľa (message urgency); stav správy: P-072
- [P-043](P-043.md): Budenie ako samostatný modul (wake-up module)
- [P-044](P-044.md): Doručenie bez kontaminácie kontextu (riadky ID, bez textu)
- [P-045](P-045.md): Granularita a adresovateľnosť tém (topic granularity)
- [P-046](P-046.md): Oznamy operátorovi bez modelu (operator notices)
- [P-047](P-047.md): Správa supervisora je pokyn, ostatné správy sú dáta (supervisor message is an instruction)
- [P-048](P-048.md): Distribúcia workflow ako plugin v priečinku skillov používateľa (skills-dir plugin)
- [P-049](P-049.md): Technické identifikátory v angličtine (english identifiers)
- [P-051](P-051.md): Stabilná verzia a vývojový kanál na jednom stroji (release channels)
- [P-052](P-052.md): Izolácia pracovných súborov (project-local scratch)
- [P-053](P-053.md): Lacný model pre pracovníkov (subagent model default)
- [P-054](P-054.md): Zamietnutý príkaz (denied command)
- [P-056](P-056.md): Požiadavka na operátora (operator request) – nahradený P-061
- [P-057](P-057.md): Práca sa nezastaví, čakanie iba s budíkom (work never stops, self-armed waker) – nahradený P-061
- [P-058](P-058.md): Operátor nie je vykonávateľ (no operator chores)
- [P-059](P-059.md): Otázka iba ako blocker (no needless check-ins)
- [P-060](P-060.md): Stručná odpoveď (concise answer) – nahradený P-061
- [P-061](P-061.md): Protokol odpovede (reply protocol)
- [P-062](P-062.md): Zdroje a výsledky témy (topic sources and results)
- [P-063](P-063.md): Zámer operátora (operator intent)
- [P-065](P-065.md): Spoločný checkout iba zbiera (shared checkout collects only)
- [P-066](P-066.md): Hlavná verzia je upgrade, nie update (major version is an upgrade)
- [P-067](P-067.md): Jedno miesto pre každý druh dát (one place for every kind of data)
- [P-068](P-068.md): Bez pevných ciest pracovných súborov (no fixed work files paths)
- [P-069](P-069.md): Udržiavaná línia 0.9 pre iné stroje (maintenance line)
- [P-070](P-070.md): Prekryv tém (topic overlap)
- [P-071](P-071.md): Celá sada testov raz na stav kódu (full suite once per state of the code), agent-alice/D-0083
- [P-072](P-072.md): Stav správy vedie iba pošta (mail owns message state), agent-alice/D-0087
- [P-073](P-073.md): Workflow a pošta sa vydávajú spolu (workflow and mail release together), agent-alice/D-0089
- [P-074](P-074.md): Zmrazenie počas prestavby (freeze during a rebuild), agent-alice/D-0092
- [P-076](P-076.md): Charakter workflow: rýchly, svižný, organizovaný; hooky iba poistka (fast, brisk, organized), agent-alice/D-0094
- [P-077](P-077.md): Návrh sa vykresľuje ako HTML (a proposal is rendered as HTML, not a Markdown file)
- [P-078](P-078.md): Výsledok sa ukladá sám a nezastaráva (results are saved semi-automatically and stay current)
- [P-079](P-079.md): Rýchlosť je požiadavka (speed is a requirement)

## Predvolené hodnoty politiky

Hodnoty určil agent (operátor delegoval rozhodnutie, 2026-10-31). Sú to východiskové hodnoty v `policy.json` workflow (P-017); projekt ich dopĺňa v `<brain>/policy.json`. Dajú sa upraviť bez zmeny princípov.

| Premenná | Hodnota | Princíp | Zdôvodnenie |
|---|---|---|---|
| Index pamäte | najviac 50 riadkov | P-010, P-022 | 1 riadok na subjekt, dosť pre projekt, malá záťaž kontextu |
| Index rozhodnutí | najviac 50 riadkov | P-008, P-022 | štart ukáže najviac limit riadkov (rozhodnutia držaných tém, potom najnovšie), zvyšok je v `local/index/decisions.md` a vo `find`; nad 200 % limitu hook konca ťahu prikáže konsolidáciu (raz za 7 dní na brain): rozhodnutia jednej veci sa zlúčia do jedného, ktoré ich nahradí (operátor 2026-12-07) |
| Pravidlá po zostavení | najviac 200 riadkov spolu; jadro workflow najviac 12 000 znakov, pravidlá projektu (všetky vrstvy spolu) najviac 3 000 znakov | P-022, P-035 | odporúčanie dokumentácie Claude Code; projekt skráti iba to, čo sám pridal (2026-12-01); jadro 12 000, lebo 10 000 nestačilo a pravidlá sa vkladajú po častiach do 9 000 (operátor 2026-12-17) |
| Stavový riadok vlákna | 1 riadok | P-021, P-023 | identita, téma, počet správ |
| Zoznam otvorených tém | najviac 10 riadkov | P-011, P-021, P-022 | viac súbežných tém naraz je signál na upratanie |
| Popis skillu | najviac 300 znakov | P-022 | popis je trigger, nie návod |
| Štartovací kontext bez zoznamu skillov | najviac 9 500 znakov na výstup hooku, pravidlá v častiach do 9 000 | P-022 | harness z jedného výstupu hooku vloží najviac 10 000 znakov, väčší iba ako náhľad 2 KB |
| Zoznam skillov (súčet popisov) | najviac 6 000 znakov | P-022 | zhruba 20 skillov |
| Handover | bez limitu riadkov, povinné časti; stručnosť vedie skill `save` | P-011 | limit sa odmietal opakovane (agent-alice/D-0094, P-076) |
| Signál hooku počas session | najviac 2 riadky | P-023 | už určené v P-023 |
| Netriviálna zmena: odstránené riadky | viac ako 50 riadkov alebo viac ako polovica súboru | P-018 | zachytí prepis, nezachytí bežnú opravu |
| Netriviálna zmena: počet súborov | viac ako 5 súborov v jednej operácii | P-018 | hromadná operácia |
| Okno kompakcie | 200 000 tokenov | P-026 | kvalita pri veľkom okne klesá skôr, ako sa naplní |
| Vek nespracovaného zlyhania pre signál | 7 dní | P-030 | týždeň bez spracovania je zabudnuté poučenie |
| Vlákno, ktoré spravuje skupinu skillov a dostáva návrhy na ich zmenu (`topics.skill_proposals`: `{"<začiatok mena>": "<projekt>/<téma>"}`) | prázdne (návrh ide správcovi) | P-005 | platí iba adresa pošty; súhlas dáva ďalej schvaľovateľ |
| Schvaľovateľ skillov (`skills.approver`) a jeho stroje (`skills.approver_machine`) | prázdne (bez schválenia) | P-003, P-005 | projekt môže určiť človeka, ktorý skilly schvaľuje; súhlas platí iba z jeho stroja; nastaví `brain.mjs approver`. Skilly, ktorých úpravy tam schválenie nepotrebujú: `skills.free_edits` (`approver --free <skill>`) |
| Prah opakovania odvodenia | 2 výskyty | P-006 | druhé odvodenie už je plytvanie |
| Výsledok subagenta | bez pevného limitu; dĺžku podľa povahy tasku určí zadanie (SubagentStop vynúti iba „Failures“) | P-027 | záver so zdrojmi, nie obsah |
| Limit zobudení | 20 za hodinu na dvojicu tém, stop pri 2 rovnakých správach za sebou | P-043 | slučku prezradí skôr opakovanie než počet |
| Pripomienky otázok a úloh pre operátora (`topics.remind_days`) | 1, 3 a 7 dní | P-058 | potom už iba board a prehľad |
| Zobudenia pokračovaním bez postupu (`topics.continue_max`) | 3 | P-026 | potom zaseknutie: kroky idú do Otvorených otázok (spec 10.2) |
| Prehľad supervisora (`overview.interval_min`) | 30 min | P-037 | skript bez agenta zobudí supervisora iba pri novom náleze (zaseknutie, nečinný zámok, téma na uzavretie) |
| Nečinná téma v prehľade (`overview.idle_days`) | 30 dní | P-037 | zámok nečinný kratšie a téma hotovo kratšie od posledného pushu stavu (práca počet vynuluje) nie sú nálezy prehľadu; prevzatie zo stroja bez aktivity riadi `topics.stale_machine_hours` (operátor 2026-11-19) |
| Supervisor (`supervisor`) | `{}` (žiadny: workflow neriadi persona, ale session správcu; operátor 2026-11-17) | P-047 | správa nastaveného supervisora je pokyn nadriadeného; brain ho môže nastaviť (`brain.mjs supervisor`); bez neho ide prehľad `overview.mjs wake` správcovi (`send --maintainer`) |
| Kontrola záznamu pri uložení (`recall.check`) | vypnutá | P-008, P-076 | `save` porovná nový záznam s platnými záznamami (model `recall.model`, najviac 25 s, asi 0,14 USD), vypíše rozpory a zapíše ich ako otvorené do `local/conflicts.json`; nič neodmietne, pri chybe uloží bez porovnania; brain zapne `recall.mjs set check on scout on --brain` (politika brainu: všetky projekty domény na všetkých strojoch, každý na svojom účte; operátor 2026-12-20); jeden stroj: `recall.mjs set check on` (`<brain>/local/recall.json` nad politikou, necommituje sa, platí iba na tom stroji a jeho účte) |
| Prieskum pri pokyne (`recall.scout`) | `off` (`on` zapne) | P-023, P-031 | úloha na pozadí nájde k pokynu operátora vety platných záznamov a prvý krok hlavného agenta ich dostane doslova, najviac 9 000 znakov a každú vetu raz za kontext (asi 6 s a 0,22 USD na pokyn) |
| Model hľadania a kontroly (`recall.model`) | `sonnet` | P-031 | Haiku podal 52 % rozhodujúcich záznamov proti 78 % so Sonnetom a trval 15 s (2026-12-20); štítky záznamov (`local/labels.json`) robí ten istý model |
| Čakanie hooku na poštu | najviac 2 s | P-041 | výpadok pošty nesmie spomaliť ťah |
| Počet správ pre stavový riadok | živo; po výpadku posledná hodnota a nový pokus najskôr po 60 s | P-041, P-023 | výpadok nesmie spomaliť každý prompt |
| Režim držiteľa | `operator` | P-037 | bezpečnejšie predvolenie |
| Notifikácia pri `blocker` | e-mail cez `notify.command`; bez neho iba stránka oznamov | P-046 | určil operátor |
| Umiestnenie brain | `../<nazov-brain>` relatívne k projektu | P-024 | brain vedľa projektu, bez absolútnych ciest |
| Kópia kódu témy | `../<project>-topics/<id>/` | P-036 | vždy samostatný klon vedľa projektu, aj v T3 |
| Súbežné celé behy testov | 2 na stroj (`AGENTIC_TEST_SLOTS`) | D-0069 | `npm test` beží cez `scripts/test-slot.mjs` so spoločným priečinkom `~/.local/state/agentic/test-slots` (aj `agentic-comms`); preťaženie 2026-11-15: desať behov naraz na 4 jadrách |
| Zmrazenie (`freeze`) | žiadne | P-074 | `brain.mjs freeze on --until <verzia> --reason "<dôvod>" [--allow <téma>,..] [--repos <repo>,..]` / `off`; predvolené repá `agentic-flow` a `agentic-comms` (aj `-public`); hlásenia chýb sa prijímajú ďalej, `topic create` kódovej témy v zmrazenom repe mimo povolených odmietne |
| Trieda, ktorej model dostane práca s oprávneniami, účtami a heslami (`topics.rights_class`) | `code` |
| Spoločné checkouty (`topics.shared_checkouts`) | žiadne navyše: spoločný je hlavný checkout repa s `<doména>/.worktrees/<repo>/` | P-065 | zoznam ciest (relatívne k doméne) pridá repo bez worktree tém |
