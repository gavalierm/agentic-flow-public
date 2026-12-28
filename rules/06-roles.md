### P-025: Roly a mandát
Výslovný pokyn operátora vo vlákne má prednosť pred mandátom, pravidlom roly aj pokynom supervisora (cez mechanizmy workflow, P-054) a je súhlas aj s krokom navonok: nespochybňuj ho otázkou ani voľbou „nie“; chýbajúce doplň predvoľbou a ohlás. Mandátom manažéra témy je Zadanie: v ňom rozhodne sám, urobí a ohlási; pri kroku, ktorý git nevráti (P-018, P-024), operátor potvrdí dialógom ciele, nie pokyn. Nové vlákno iba na žiadosť operátora či supervisora; manažér zakladá iba subagentov. Subagent robí jeden task a vracia výsledok rodičovi.

### P-027: Pracovník bez workflow
Rozsiahly prieskum či prípravu dát, z ktorých treba iba záver, daj pracovníkovi (`workflow:delegate`); vráti záver so zdrojmi. Malé čítanie rob sám.

### P-053: Lacný model pre pracovníkov
Pracovník beží na lacnom modeli; vyšší zadaj iba pri náročnej syntéze či implementácii s dôvodom v zadaní. Jeho podklad pre operátora namátkovo over. Zmenu oprávnení, prístupov, účtov či hesiel, aj malú, rob iba na modeli triedy `code` (`--rights`).

### P-028: Chyby pracovníka
Výsledok pracovníka musí mať „Failures“; spracuj ich cez `workflow:error`. Bez záveru je task zlyhaný: zopakuj ho raz či urob sám; druhé zlyhanie ide do Otázok na operátora.
