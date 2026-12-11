# Proves de regressió

```
node tests/harness.js index.html tests/fixtures
```

Ha d'acabar amb `N OK, 0 KO`. GitHub Actions («Proves») les passa a cada push i PR, i el ganxo `.githooks/pre-commit` abans de cada commit (activa'l amb `git config core.hooksPath .githooks`).

- `harness.js`: carrega el `<script>` principal amb un DOM fals i comprova les regles fixes (ports, ordre de botons, blocs PRESERVED, prioritat de codis, `cache_control`, coeficient, PVP − dto, coma de milers, Bellacer/Trox, Excel de compra).
- `fixtures/*.json`: comandes amb els totals esperats.

**Les fixtures d'aquest repo han de ser fictícies o anonimitzades**: el repositori és públic. Sense noms reals de clients, adreces, contactes ni referències de comanda. Les fixtures fetes amb comandes reals es guarden fora del repo (en local) i es passen igual:

```
node tests/harness.js index.html C:\ruta\fixtures-reals
```

Si una regla de negoci canvia de debò, actualitza la comprovació de `harness.js` en el mateix canvi i explica-ho a la PR.

## Dades de prova

El catàleg de codis i les llistes de preus de Bellacer i Trox **no són dins `index.html`**: l'eina les llegeix del KV (claus `pettdb`, `bellacer`, `trox`). Les proves fan servir `tests/dades-prova.json`, amb preus **inventats**. Per provar amb les dades reals (fitxer privat, mai al repo):

```
LKN_DADES=/ruta/Dades-Gestio-comandes-LKN.json node tests/harness.js index.html C:\ruta\fixtures-reals
```

Amb les dades reals, les fixtures `exemple-bellacer` i `exemple-trox` del repo fallen pels totals (estan calculades amb els preus de prova).
