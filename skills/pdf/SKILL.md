---
name: pdf
description: Použi, keď čítaš alebo prehľadávaš PDF (zmluva, faktúra, cenník, návod, sken), aj stiahnuté z webu, alebo keď chceš inštalovať pypdf, pdfplumber, PyMuPDF či pdfjs.
argument-hint: "<súbor.pdf> [--pages 3-7,12] [--out <priečinok>]"
---

# pdf – čítanie PDF (operátor 2026-12-30)

`node ${CLAUDE_PLUGIN_ROOT}/bin/pdf.mjs <súbor.pdf> [<súbor.pdf> ...] [--pages 3-7,12] [--out <priečinok v pracovných súboroch>]`

1. Vypíše text po stranách. Stranu bez textu (sken, písmo v krivkách) prečíta sám cez OCR a označí `(OCR)`; husto popísaná strana trvá asi 3 s. Sken nad 30 strán čítaj po častiach (`--pages`) alebo na pozadí.
2. Dlhý dokument alebo viac súborov: `--out`, potom Grep a Read v súbore `.txt`. Bez `--out` vypíše najviac 25 000 znakov a povie, ktoré strany chýbajú.
3. Predvoľba drží stĺpce tabuliek. Text sadzaný do stĺpcov (leták, časopis): `--columns`. Text strany nedáva zmysel, hoci na nej je: `--ocr`. OCR číta slovensky, česky, nemecky a anglicky; iný jazyk: `--lang pol+eng` (musí byť na stroji: `tesseract --list-langs`).
4. Číslo, meno a sumu zo strany `(OCR)`, na ktorých záleží, over pohľadom na stranu: nástroj Read s `pages`. Read použi aj na výkres, schému, pečiatku, podpis a rozloženie strany.
5. PDF z webu: `site.mjs get <url> --out <priečinok>` (skill `workflow:browser`), potom `pdf.mjs`.
6. `is not on this machine`: spusti príkaz inštalácie, ktorý hláška uvádza, a čítanie zopakuj.
7. `FAILED` je neprečítaný zdroj, nie prázdny dokument: uveď ho vo Failures (P-019).

nie `pip install pypdf` ani `npm install pdfjs-dist` do pracovných súborov, lebo sken neprečítajú a každé vlákno ich inštaluje znova (december 2026).
