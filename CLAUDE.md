# Gestió de comandes LKN

Eina d'un sol fitxer (`index.html`) que extreu comandes de client en PDF amb IA, permet validar-les i genera els Excels de venda i de compra per importar a l'A3 ERP. Publicada amb GitHub Pages des de la branca `main`. Només la fa servir Francesc.

**Idioma:** respon sempre en català, curt i directe.

## Arquitectura

- Tot és a `index.html` (HTML + CSS + JS). No hi ha build ni dependències locals.
- La IA llegeix els PDF a través del Worker de Cloudflare `lkn-proxy.ffontsere.workers.dev` (la clau de l'API d'Anthropic és al Worker, mai al codi).
- Una pujada al KV que falla queda marcada a `lkn_kv_pendents` i es reintenta; mentrestant el KV no trepitja les dades locals.
- Dades compartides (codis, historial, clients, tarifa): `kvSync` → Worker `/kv` amb la capçalera `X-Auth-Token`, sobre el KV `LKN_DATA`.
- Model: sempre l'últim Haiku. `aiModel()` el demana al Worker (`GET /model`, que el consulta a Anthropic un cop al dia); reserva `MODEL_DEFAULT` = `claude-haiku-5-5`. Si el nou rebutja la petició, `callAI()` torna a l'últim que va funcionar. Totes les crides passen per `callAI()`, sense `temperature` ni prefill, amb `cache_control` al system prompt. Aplica sempre `cache_control` als blocs estables (system, documents llargs, eines).

### Flux principal

`extractPDF()` → `populateValidation()` → `renderLines()` / `renderSummary()` → `approveOrder()` → `exportA3()` / `exportA3Compra()` → llista «Pendents de validar A3» → validador (`compareOrders()`, `runCheck()`).

### Modes (`scenario`)

| Valor | Mode | Helper |
|---|---|---|
| 1 | Control de costos (Excel) | `isCC()` |
| 4 | Agent comercial | `isAgent()` |
| 5 | Johnson Controls (JCI) | `isJCI()` |
| 6 | Recompra | `isRecompra()` |
| 7 | Bellacer | `isBellacer()` |
| 8 | Trox | `isTrox()` |

- Ordre dels botons: `SC_BUTTONS = [4, 5, 7, 8, 1, 6]`.
- Els valors 2 i 3 són antics: `normSc()` els converteix en 1.
- `isFixedList()` = Bellacer o Trox. `usesCoef()` = Agent o Recompra.
- Clients de preus fixos: `FIXED_CLIENTS` (clau = REF.FABRICANT, `pv` = venda, `pc` = compra).
- **Dades fora del codi:** el catàleg `PETT_DB` i les llistes de Bellacer i Trox es carreguen del KV (claus `pettdb`, `bellacer`, `trox`) i del navegador. Mai tornar-les a posar dins `index.html` (el repo és públic). Primera càrrega: «Importar dades (.json)» a la pantalla inicial.

## Regles de negoci que NO es poden trencar

Si un canvi toca alguna d'aquestes regles i hi ha dubtes, **pregunta abans de fer-lo**.

- **Preu de compra:** només es calcula a `buyInfo()`. Una regla nova s'hi afegeix; mai es calcula en cap altre lloc.
- **Coeficient de compra:** l'única font és `orderData.coef` (via `getSc4Coef()`). No es llegeix del DOM en paral·lel ni s'aplica el coeficient del perfil del client.
- **Prioritat de codis:** `searchPettDB()` va abans de `resolveCodeFromMap()`. Un `client_code` que, dins de la mateixa comanda, correspon a més d'un codi LKN no es desa com a correspondència.
- **Ports** (`PF-325264`, «PORTES Paqueteria Zona FC»): es detecten amb `isPortsLine()` (flag `_ports`, el codi o una descripció que comenci per PORTES) i **mai entren a l'Excel de compra**. Imports automàtics:
  - JCI: sempre 15 €
  - Agent comercial: 20 € si la venda és < 500 €
  - Bellacer: 20 € si la venda és < 400 €
  - Trox: sempre 20 €
  - Botó de ports per defecte: 20 € (15 € a JCI)
- Els ports automàtics de Bellacer i Agent es recalculen en editar (`syncAutoPorts()`), si l'usuari no els ha tocat.
- **JCI sense gamma amb descompte (51L, 52CET, BF2SE, BF4SE):** la compra és preu net = venda × coeficient de compra (`orderData.coef`), amb dto. 0 a l'Excel. La gamma manté el 5 % o el 6 %.
- **Abans d'aprovar:** `approvalIssues()` bloqueja (cap article, sense codi, quantitat 0, coeficient no vàlid) o demana confirmació. No s'aplica a Control de costos, que està pendent.
- **Proveïdor:** a Agent comercial, JCI, Bellacer i Trox sempre és Pettinaroli (2262).
- **PVP − dto (Agent comercial):** net = PVP × (1 − dto/100), sense arrodonir. Es guarden `_pvp` i `_dto`.
- **Trox:** el 6032050216 (Actuador A542O2S) se substitueix sempre per V542O2Q001C, a la validació i al validador.
- **Bellacer/Trox:** un article fora de la llista té preu 0 i genera un avís. Avís quan la llista ha caducat.
- **Excels:** el de compra no té columna `Ut.` en cap mode. La columna `Cod. Pettinaroli` va just després d'Article als dos Excels.
- **JCI:** el PDF es desa a `Y:\O-0010000 a 0010999\0010875 CONDICIONES GENERALES JCI canal EUROPA by Marcello\04 Comandes client\AAAA\AAAAMM`, amb la data al davant del nom.
- **Agent comercial:** no es toca si Francesc no ho demana.

### Extracció amb IA

- Codi: REF.FABRICANT abans que CODI.
- Es permeten línies amb preu 0.
- Els PDF amb diversos blocs no agreguen línies.
- Coma i punt: la IA decideix comprovant que quantitat × preu quadri amb l'import de la línia. Com a text, "10,000" → 10 (`parseDocNum`). Les quantitats de 1.000 o més són vàlides: **no es divideixen mai** (24/12/2026).
- `readIssues()` contrasta línies i total amb el PDF. Només avisa, no corregeix. Les línies negatives no s'inclouen, però s'avisen.
- Reintents: 5 intents amb backoff exponencial (màxim 15 s) per a `overloaded_error`. Els errors d'autenticació i les peticions rebutjades (4xx) no es reintenten, ni tampoc un error en omplir la pantalla.

## Funcionalitats que han desaparegut altres vegades

Estan marcades amb `PRESERVED FEATURE — do not remove`. Si un canvi les toca, digues-ho **abans** de fer-lo:

- Moure línies (▲▼ i arrossegar)
- Divisor de columnes compra/venda
- Targeta de coeficient editable (pantalla inicial i de validació)
- `buyInfo()`
- Política de reintents

## Com fer un canvi

Ganxos de Claude Code (`.claude/settings.json` + `.claude/hooks/`): aturen commits a `main` i commits amb secrets, i després de cada edició passen `node --check` a cada `<script>` i comproven que hi ha com a mínim 9 blocs `PRESERVED FEATURE`.

1. Treballa en una branca, mai directament a `main`.
2. Edita amb canvis concrets i comprova que el text que substitueixes apareix una sola vegada.
3. Valida:
   - Sintaxi: extreu el `<script>` principal i passa-hi `node --check`.
   - `grep -c "PRESERVED FEATURE"` no pot baixar respecte d'abans del canvi.
   - Proves de regressió: `node tests/harness.js index.html tests/fixtures` ha d'acabar amb 0 KO (vegeu `tests/README.md`). GitHub Actions les repeteix a cada push. Ganxo local: `git config core.hooksPath .githooks`.
4. Ensenya el diff i espera el vistiplau abans del commit.
5. Missatge de commit descriptiu, en català.
6. Recorda a Francesc que actualitzi la còpia d'`index.html` del projecte de claude.ai.
7. Informa en 2–4 línies: què ha canviat, el hash del commit, el resultat de les proves i què queda pendent.

## Seguretat

- **Mai** posis claus d'API ni tokens al codi: el repositori és públic.
- La clau del Worker (`X-Auth-Token`) es demana a l'usuari i es desa només a `localStorage` (`lkn_kv_auth`). Es canvia fent clic a l'indicador de sincronització. S'envia a `/kv/*` i també a `/api`.
