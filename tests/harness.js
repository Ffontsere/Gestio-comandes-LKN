// Harness de proves per a index.html (Gestió de comandes LKN).
// Ús: node harness.js <index.html> [fixtures_dir]
// Carrega el <script> principal amb un DOM fals, exposa l'estat intern i
// passa (1) proves de regles fixes i (2) totes les fixtures *.json.
'use strict';
const fs = require('fs'), path = require('path');
const [, , htmlPath, fixDir] = process.argv;
if (!htmlPath) { console.error('Ús: node harness.js <index.html> [fixtures_dir]'); process.exit(2); }
const html = fs.readFileSync(htmlPath, 'utf8');

// El script principal és el <script> sense src més llarg.
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const code = scripts.sort((a, b) => b.length - a.length)[0];

// ── DOM fals: qualsevol element/propietat existeix i no peta ──
function stub(name = 'el') {
  const store = { value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, checked: false, rows: [], children: [] };
  const fn = function () { return stub(name + '()'); };
  return new Proxy(fn, {
    get(t, k) {
      if (k in store) return store[k];
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (k === 'then') return undefined;
      if (k === 'length') return 0;
      if (k === 'querySelectorAll' || k === 'getElementsByClassName' || k === 'getElementsByTagName') return () => [];
      return stub(name + '.' + String(k));
    },
    set(t, k, v) { store[k] = v; return true; },
    apply() { return stub(name + '()'); },
    construct() { return stub('new ' + name); },
  });
}
const elements = {};
const sheets = [];
const ls = {};
const sandbox = {
  document: new Proxy({}, { get(t, k) {
    if (k === 'getElementById') return id => (elements[id] = elements[id] || stub('#' + id));
    if (k === 'querySelector') return () => stub('qs');
    if (k === 'querySelectorAll') return () => [];
    if (k === 'createElement') return () => stub('new');
    return stub('document.' + String(k));
  } }),
  localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; }, clear: () => { for (const k in ls) delete ls[k]; } },
  alert: m => { (sandbox.__alerts = sandbox.__alerts || []).push(String(m)); },
  confirm: m => { (sandbox.__confirms = sandbox.__confirms || []).push(String(m)); return !sandbox.__deny; },
  fetch: async () => ({ ok: false, status: 0, json: async () => ({}) }),
  XLSX: (() => {
    const utils = { aoa_to_sheet: a => { sheets.push(a); return {}; }, book_new: () => ({ SheetNames: [], Sheets: {} }), book_append_sheet() {}, encode_cell: c => 'A1', decode_range: () => ({ s: { r: 0, c: 0 }, e: { r: 0, c: 0 } }) };
    return { utils: new Proxy(utils, { get: (t, k) => (k in t ? t[k] : stub('XLSX.utils.' + String(k))) }), writeFile() {}, write: () => new Uint8Array(), read: () => stub('wb') };
  })(), pdfjsLib: stub('pdfjsLib'),
  URL: { createObjectURL: () => '', revokeObjectURL() {} }, Blob: function () {},
  navigator: { clipboard: { writeText: async () => {} } },
  setTimeout: (f, ms) => { if (ms !== 30000) Promise.resolve().then(f); return 0; }, atob: s => Buffer.from(s, 'base64').toString('latin1'), console: { log() {}, warn() {}, error() {} }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
};
sandbox.window = sandbox;

// Catàleg de codis i llistes Bellacer/Trox: ja no són dins index.html (el repo és públic).
// Per defecte, dades de prova fictícies; amb LKN_DADES=<fitxer .json privat> es fan servir les reals.
const dadesPath = process.env.LKN_DADES || path.join(__dirname, 'dades-prova.json');
const DADES = JSON.parse(fs.readFileSync(dadesPath, 'utf8'));
function seed() {
  ls.lkn_pett_db = JSON.stringify(DADES.pettdb || []);
  if (DADES.bellacer) ls.lkn_bellacer_list = JSON.stringify(DADES.bellacer);
  if (DADES.trox) ls.lkn_trox_list = JSON.stringify(DADES.trox);
}
seed();
sandbox.scrollTo = () => {}; sandbox.addEventListener = () => {}; sandbox.location = { href: '', reload() {} };

const expose = `
globalThis.__api = {
  get scenario(){return scenario}, set scenario(v){scenario=v},
  get lines(){return lines}, set lines(v){lines=v},
  get orderData(){return orderData}, set orderData(v){orderData=v},
  kvSync, resetModel(){_aiModel=null}, set KV_AUTH(v){KV_AUTH=v}, set fetch(v){fetch=v},
  fns: { ${[...code.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z0-9_]+)/gm)].map(m => m[1]).filter((v, i, a) => a.indexOf(v) === i).map(n => `${n}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} },
  consts: { PORTS_CODE: typeof PORTS_CODE!=='undefined'?PORTS_CODE:null,
            TROX_SUBST: typeof TROX_SUBST!=='undefined'?TROX_SUBST:null,
            FIXED_CLIENTS: typeof FIXED_CLIENTS!=='undefined'?FIXED_CLIENTS:null }
};`;
const keys = Object.keys(sandbox);
new Function(...keys, code + '\n' + expose)(...keys.map(k => sandbox[k]));
const api = globalThis.__api;
const F = api.fns;

// ── Utilitats ──
let pass = 0, fail = 0;
const r2 = x => Math.round(x * 100) / 100;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function runOrder({ scenario, coef, orderData }) {
  for (const k in ls) delete ls[k];
  seed();
  api.scenario = scenario;
  api.orderData = JSON.parse(JSON.stringify(orderData));
  if (coef != null) api.orderData.coef = coef;
  F.populateValidation();
  const L = api.lines;
  const venda = r2(L.reduce((s, l) => s + l.quantity * l.unit_price, 0));
  const compraLines = L.filter(l => !F.isPortsLine(l));
  const unknown = compraLines.filter(l => F.getBuyPriceNum(l) == null).length;
  const compra = r2(compraLines.reduce((s, l) => s + (F.getBuyPriceNum(l) || 0) * l.quantity, 0));
  const ports = L.filter(F.isPortsLine);
  return { L, venda, compra, unknown, ports, portsAmount: ports.reduce((s, l) => s + l.unit_price, 0) };
}

// ── 1. Regles fixes (no depenen de fixtures) ──
console.log('Regles fixes');
check('isPortsLine per flag _ports', F.isPortsLine({ _ports: true }));
check('isPortsLine per codi PF-325264', F.isPortsLine({ code: 'PF-325264' }));
check('isPortsLine per descripció "PORTES ..."', F.isPortsLine({ description: 'Portes paqueteria' }));
check('"PORTAVALV..." NO és ports', !F.isPortsLine({ code: 'X', description: 'PORTAVALVULAS 1/2' }));
check('Ordre de botons: Agent, JCI, Bellacer, Trox, CC, Recompra',
  /SC_BUTTONS\s*=\s*\[\s*4\s*,\s*5\s*,\s*7\s*,\s*8\s*,\s*1\s*,\s*6\s*\]/.test(code));
const preserved = ['MOVE LINES', 'BUY/SELL DIVIDER', 'SC4 COEF CARD', 'buyInfo()', 'política de reintents'];
preserved.forEach(p => check('PRESERVED present: ' + p, html.includes(p)));
check('searchPettDB s\'avalua abans de resolveCodeFromMap a llista fixa',
  (() => { const i = code.indexOf('const ex = searchPettDB(l.code, l.description)'); const j = code.indexOf('resolveCodeFromMap(orderData.client_name, l.client_code) ||', i); return i > 0 && j > i; })());
check('Prompt d\'extracció amb cache_control', /system:\s*\[\s*\{[^}]*cache_control/.test(code));

// Ports per escenari amb comandes sintètiques
const tiny = (codeArt, price, qty = 1) => ({ client_name: 'TEST', order_ref: 'T1', lines: [{ code: codeArt, description: 'ART', quantity: qty, unit_price: price, discount: 0 }] });
let o = runOrder({ scenario: 5, orderData: tiny('XYZ123', 100) });
check('JCI: sempre ports de 15 €', o.ports.length === 1 && o.portsAmount === 15, JSON.stringify(o.ports));
o = runOrder({ scenario: 4, coef: 0.89, orderData: tiny('XYZ123', 499) });
check('Agent comercial < 500 € → ports 20 €', o.ports.length === 1 && o.portsAmount === 20);
o = runOrder({ scenario: 4, coef: 0.89, orderData: tiny('XYZ123', 500) });
check('Agent comercial ≥ 500 € → sense ports', o.ports.length === 0);
check('Agent comercial: compra = venda × coef', o.compra === r2(500 * 0.89), o.compra);
o = runOrder({ scenario: 4, coef: 0.89, orderData: { client_name: 'T', lines: [{ code: 'XYZ123', description: 'A', quantity: 2, unit_price: 100, discount: 25 }] } });
check('Agent comercial PVP − dto → net = PVP × (1 − dto)', o.L[0].unit_price === 75, o.L[0].unit_price);
o = runOrder({ scenario: 4, coef: 0.89, orderData: { client_name: 'T', lines: [{ code: 'A', description: 'A', quantity: '10,000', unit_price: 5, discount: 0 }] } });
check('Coma de milers: "10,000" → 10 unitats', o.L[0].quantity === 10, o.L[0].quantity);

check('Cap catàleg ni llista de preus dins index.html', !/const PETT_DB\s*=\s*\[/.test(code) && !/"pc"\s*:\s*\d/.test(code) && !/_DEFAULT\s*=\s*\{"meta"/.test(code));
const fc = api.consts.FIXED_CLIENTS || {};
check('Sense dades carregades, Bellacer i Trox no tenen articles', fc[7] && !Object.keys(fc[7].def().items).length && fc[8] && !Object.keys(fc[8].def().items).length);
const bel = F.getFixedList(7), tro = F.getFixedList(8);
if (bel && Object.keys(bel.items).length) {
  const [c, it] = Object.entries(bel.items)[0];
  o = runOrder({ scenario: 7, orderData: tiny(c, 0, 1) });
  check('Bellacer: preu venda/compra de la llista', o.L[0].unit_price === it.pv && F.getBuyPriceNum(o.L[0]) === it.pc);
  check('Bellacer < 400 € → ports 20 €', it.pv < 400 ? (o.ports.length === 1 && o.portsAmount === 20) : true);
  const q = Math.ceil(400 / it.pv) + 1;
  o = runOrder({ scenario: 7, orderData: tiny(c, 0, q) });
  check('Bellacer ≥ 400 € → sense ports', o.ports.length === 0, o.venda);
  o = runOrder({ scenario: 7, orderData: tiny('NOEXISTEIX99', 10) });
  check('Bellacer: article fora de llista → preu 0', o.L[0].unit_price === 0);
}
if (tro && Object.keys(tro.items).length) {
  const [c, it] = Object.entries(tro.items)[0];
  o = runOrder({ scenario: 8, orderData: tiny(c, 0, 50) });
  check('Trox: sempre ports 20 € (fins i tot comandes grans)', o.ports.length === 1 && o.portsAmount === 20);
  const S = api.consts.TROX_SUBST;
  o = runOrder({ scenario: 8, orderData: tiny(S.from, 0, 1) });
  check('Trox: ' + S.from + ' → ' + S.to, o.L[0].code === S.to || o.L[0]._subst === true, o.L[0].code);
}

// Export de compra real (captura la taula que va a l'Excel)
o = runOrder({ scenario: 4, coef: 0.89, orderData: tiny('XYZ123', 100) });
sheets.length = 0;
try { F.exportA3Compra(); } catch (e) { console.log('  (exportA3Compra ha petat: ' + e.message + ')'); }
const flat = sheets.flat().map(r => (r || []).join('|')).join('\n');
check('Excel de compra generat', sheets.length > 0);
check('Ports mai a l\'Excel de compra', sheets.length > 0 && !/PF-325264|PORTES/i.test(flat));
check('Excel de compra sense columna Ut.', sheets.length > 0 && !sheets.some(a => a.some(r => (r || []).some(c => String(c).trim() === 'Ut.'))));
check('Excel de compra amb Cod. Pettinaroli', /Cod\. Pettinaroli/.test(flat));

// ── Compres a Pettinaroli: preu 0 i bateries ──
{
  api.scenario = 6;
  const L = (code, description, unit_price = 100) => ({ code, description, quantity: 1, unit_price, unit: 'UN', discount: 0 });
  api.orderData = { client_name: 'PROVA', coef: 0.9 };
  check('Codi de la llista amb bateria (sense BAT a la descripció)', F.isBatteryLine(L('PF-325854', 'CONTADOR BACnet 230V AC')));
  check('Racors de comptador sense bateria', !F.isBatteryLine(L('PF-325871', 'RACOR 2P LATON PARA CONTADOR')) && !F.isBatteryLine(L('PF-325872', 'RACOR 2P LATON PARA CONTADOR')));
  check('Sondes i comptadors d\'impulsos sense bateria ni avís', [325941, 325977, 325978, 325979, 325980].every(n => { const l = L('PF-' + n, 'CONTADOR AC M.WMZNC'); return !F.isBatteryLine(l) && !F.isUnknownMeter(l); }));
  check('Article nou amb BAT a la descripció', F.isBatteryLine(L('PF-999999', 'CONTADOR MBUS BAT U')));
  check('Comptador nou sense BAT: avís', F.isUnknownMeter(L('PF-999998', 'CONTADOR ENERGIA 230V AC')));
  check('Preu 0 detectat', F.isZeroBuy(L('PF-325871', 'RACOR', 0)) && !F.isZeroBuy(L('PF-325871', 'RACOR', 10)));
  api.lines = [L('PF-325799', 'CONTADOR BAT'), L('PF-325871', 'RACOR'), L('PF-325854', 'CONTADOR'), L(api.consts.PORTS_CODE, 'PORTES', 20)];
  sheets.length = 0;
  F.exportA3Compra();
  const codis = sheets.map(a => a.map(r => String((r || [])[0] || '')).filter(c => /^PF-/.test(c)).join());
  check('Dos Excels de compra: sense i amb bateria', sheets.length === 2 && codis[0] === 'PF-325871' && codis[1] === 'PF-325799,PF-325854', codis.join(' / '));
  api.lines = [L('PF-325871', 'RACOR', 0)];
  sheets.length = 0;
  sandbox.__deny = true; sandbox.__confirms = [];
  F.exportA3Compra();
  check('Preu 0: avisa i cancel·lar no genera res', sheets.length === 0 && /preu de compra 0/.test(sandbox.__confirms[0] || ''));
  sandbox.__deny = false;
}

// ── Correccions de l'auditoria (24/12/2026) ──
{
  const ln = (code, quantity, unit_price, x = {}) => ({ code, description: 'ART', quantity, unit_price, discount: 0, ...x });
  const ord = (lines, x = {}) => ({ client_name: 'TEST', order_ref: 'T1', lines, ...x });
  const db = JSON.parse(ls.lkn_pett_db || '[]');
  o = runOrder({ scenario: 4, coef: 0.89, orderData: ord([ln('A1', 1000, 2), ln('A2', 2000, 2)]) });
  check('Quantitats de 1.000 o més no es divideixen', o.L[0].quantity === 1000 && o.L[1].quantity === 2000);
  o = runOrder({ scenario: 4, coef: 0.89, orderData: ord([ln(3702092, 1, 600)]) });
  check('Codi numèric de la IA: no peta i passa a text', o.L[0].code === '3702092');
  o = runOrder({ scenario: 4, coef: 0.89, orderData: ord([ln('A1', 1, 600), ln('DTO', 1, -50)]) });
  check('Línia negativa: s\'avisa', o.L.length === 1 && /NO incloses.*DTO/.test(api.orderData._read.join()));
  o = runOrder({ scenario: 4, coef: 0.89, orderData: ord([ln('A1', 10000, 5, { line_total: 50 })], { net_total: 50 }) });
  check('Línia i total que no quadren amb el PDF: s\'avisa', api.orderData._read.length === 2);
  o = runOrder({ scenario: 4, coef: 0.89, orderData: ord([ln('A1', 300, 3.33, { discount: 10, line_total: 899.1 })], { net_total: 899.1 }) });
  check('Lectura que quadra: cap avís', api.orderData._read.length === 0, api.orderData._read.join());

  // Catàleg abans que correspondències
  const it = db[1];
  const seedMap = (k, v) => { const orig = F.populateValidation; ls.lkn_code_map = JSON.stringify({ [k]: v }); api.orderData = ord([ln(it.ref, 1, 600, { client_code: '662' })], { coef: 0.89 }); orig(); return api.lines[0].code; };
  api.scenario = 4;
  check('Agent: el catàleg mana sobre una correspondència', seedMap('TEST|662', 'PF-999999') === it.lkn);
  api.scenario = 5;
  check('JCI: el catàleg mana sobre una correspondència', seedMap('TEST|662', 'PF-999999') === it.lkn);

  // Coeficient
  api.scenario = 4; api.orderData = { coef: 0.89 }; api.lines = [ln('A', 1, 100)];
  elements['v-coef-val'] = stub(); elements['v-coef-val'].value = '89'; F.updateValidationCoef();
  check('Coeficient 89: sense preu i no es pot aprovar', F.getBuyPriceNum(api.lines[0]) === null && F.getLineBuyPrice(api.lines[0]) === 0 && F.approvalIssues().block.length === 1);
  elements['v-coef-val'].value = '0.8'; F.updateValidationCoef();
  check('Coeficient corregit: torna a calcular', F.getBuyPriceNum(api.lines[0]) === 80 && !F.approvalIssues().block.length);

  // Control abans d'aprovar
  api.orderData = { coef: 0.89 };
  api.lines = [{ code: api.consts.PORTS_CODE, description: 'PORTES', quantity: 1, unit_price: 20, _ports: true }];
  check('Només ports: bloqueja', F.approvalIssues().block.length === 1);
  api.lines = [ln('', 1, 10), ln('A', 0, 10)];
  check('Sense codi i quantitat 0: bloqueja', F.approvalIssues().block.length === 2);
  api.lines = [ln('A', 1, 0)];
  check('Preu 0: demana confirmació', !F.approvalIssues().block.length && /Preu de venda 0/.test(F.approvalIssues().ask.join()));

  // Bellacer: corregir el codi porta els preus nous; ports segons import
  const items = F.getFixedList(7).items, [c1, c2] = Object.keys(items);
  o = runOrder({ scenario: 7, orderData: tiny(c1, 0, 1) });
  api.lines[0].code = c2; F.commitCode(0, { dataset: { changed: '1', original: c1 } });
  check('Bellacer: codi corregit → preus de l\'article nou', api.lines[0].unit_price === items[c2].pv && api.lines[0].buy_price === items[c2].pc);
  api.lines[0].quantity = 1000; F.afterLineEdit(0);
  check('Bellacer: en passar de 400 € es treuen els ports', !api.lines.some(F.isPortsLine));
  api.lines[0].quantity = 1; F.afterLineEdit(0);
  check('Bellacer: en baixar de 400 € tornen', api.lines.filter(F.isPortsLine).length === 1);
  F.deleteLine(1); F.afterLineEdit(0);
  check('Ports esborrats a mà: no tornen', !api.lines.some(F.isPortsLine));

  // JCI
  check('JCI: 151L/H i 51L/H no són gamma 51L', F.getJCIDiscount('X', 'VALVULA 151L/H') === 0 && F.getJCIDiscount('X', 'VALVULA 51L/H') === 0 && F.getJCIDiscount('X', 'M.51L 1/2') === 5 && F.getJCIDiscount('X51L', '') === 5);
  o = runOrder({ scenario: 5, coef: 0.8, orderData: ord([ln('GEN1', 2, 100), ln('G2', 1, 10, { description: 'M.51L' })]) });
  check('JCI sense gamma: compra = venda × multiplicador; gamma 51L: 5 %', F.getBuyPriceNum(o.L[0]) === 80 && F.getBuyPriceNum(o.L[1]) === 9.5);
  sheets.length = 0; F.exportA3Compra();
  const row = c => sheets[0].find(r => r[0] === c);
  check('JCI: Excel de compra amb preu net i dto. 0 sense gamma', row('GEN1')[4] === 80 && row('GEN1')[5] === 0 && row('G2')[4] === 10 && row('G2')[5] === 0.05);
  api.orderData.coefInvalid = true;
  check('JCI: multiplicador no vàlid, no es pot aprovar', F.getBuyPriceNum(o.L[0]) === null && F.approvalIssues().block.length === 1);

  // Utilitats
  check('Preus escrits a mà', F.parsePrice('1.234,56') === 1234.56 && F.parsePrice('1234.5') === 1234.5 && F.parsePrice('12,5 €') === 12.5);
  check('Preu unitari amb decimals visibles', F.fmtP(2.9637) === '2.9637' && F.fmtP(3.3) === '3.30' && F.fmtP(100) === '100.00');
  ls.lkn_order_history = JSON.stringify([{ ref: 'PESA1 Rev.0', client: 'JCI', date: 'x' }]);
  check('Duplicat: Rev.1 i JCI S.L. es detecten', !!F.isDuplicateOrder('PESA1 Rev.1', 'JCI S.L.') && !F.isDuplicateOrder('PESA2', 'JCI'));
  check('«BATERIA» a la descripció: es pregunta', F.isUnknownMeter(ln('Z', 1, 1, { description: 'SENSOR CON BATERÍA' })) && F.isUnknownMeter(ln('Z', 1, 1, { description: 'COMPTADOR X' })));
  const mg = F.kvMerge('history', [{ _id: '1-a' }, { _id: '2-b', status: 'pendent' }], [{ _id: '3-c' }, { _id: '2-b', status: 'validada' }]);
  check('Núvol: l\'historial s\'ajunta sense perdre res', mg.map(x => x._id).join() === '3-c,2-b,1-a' && mg[1].status === 'validada');
}

// ── 2. Fixtures ──
if (fixDir && fs.existsSync(fixDir)) {
  const files = fs.readdirSync(fixDir).filter(f => f.endsWith('.json')).sort();
  for (const f of files) {
    const fx = JSON.parse(fs.readFileSync(path.join(fixDir, f), 'utf8'));
    console.log('Fixture ' + f + (fx.name ? ' — ' + fx.name : ''));
    const res = runOrder(fx);
    const e = fx.expect || {};
    const tol = e.tol != null ? e.tol : 0.01;
    if (e.venda != null) check('total venda ' + e.venda, Math.abs(res.venda - e.venda) <= tol, res.venda);
    if (e.compra != null) check('total compra ' + e.compra, Math.abs(res.compra - e.compra) <= tol, res.compra);
    if (e.ports != null) check('ports ' + e.ports, r2(res.portsAmount) === e.ports, res.portsAmount);
    if (e.lines != null) check('línies ' + e.lines, res.L.length === e.lines, res.L.length);
    if (e.no_unknown_buy) check('cap preu de compra desconegut', res.unknown === 0, res.unknown);
    (e.codes || []).forEach((c, i) => check('línia ' + (i + 1) + ' codi ' + c, res.L[i] && res.L[i].code === c, res.L[i] && res.L[i].code));
  }
}

// ── 3. Núvol i crides a la IA (asíncron) ──
(async () => {
  console.log('Núvol i lectura');
  const kv = api.kvSync, remote = {};
  let putOk = false;
  api.KV_AUTH = 'prova';
  api.fetch = async (u, op) => {
    const k = u.split('/').pop();
    if (op && op.method === 'PUT') { if (putOk) remote[k] = JSON.parse(op.body); return { ok: putOk, status: putOk ? 200 : 500, json: async () => ({}) }; }
    return { ok: true, status: 200, json: async () => ({ value: k in remote ? remote[k] : null }) };
  };
  for (const k in ls) delete ls[k];
  remote.history = [{ _id: '1-a' }];
  F.addToHistory({ _id: '2-b' });
  await kv.push('history');
  await kv.load();
  check('Pujada fallida: la comanda no es perd en recarregar', F.getHistory().map(x => x._id).join() === '2-b,1-a', JSON.stringify(F.getHistory()));
  putOk = true;
  await kv.retry();
  check('Reintent: arriba al servidor i deixa d\'estar pendent', remote.history.length === 2 && !Object.keys(F.kvDirty()).length);
  await kv.load();
  check('Tot sincronitzat: el servidor continua manant', F.getHistory().length === 2);

  let calls = 0;
  const reply = (status, body) => { api.fetch = async u => { if (u.endsWith('/api')) calls++; return { ok: status === 200, status, json: async () => body }; }; };
  reply(200, { content: [{ text: '{"client_name":"T","lines":[{"code":3702092,"description":"A","quantity":1,"unit_price":5}]}' }] });
  api.scenario = 4; await F.extractPDF('AAAA', 'x.pdf');
  check('Lectura correcta: una sola crida', calls === 1 && api.lines[0].code === '3702092', calls);
  calls = 0; reply(400, { error: { message: 'pdf no vàlid' } }); await F.extractPDF('AAAA', 'x.pdf');
  check('Petició rebutjada: no es repeteix', calls === 1, calls);
  calls = 0; reply(529, { error: { type: 'overloaded_error', message: 'x' } }); await F.extractPDF('AAAA', 'x.pdf');
  check('Servidor saturat: 5 intents', calls === 5, calls);

  // Model d'IA: sempre l'últim Haiku, amb marxa enrere si falla
  const good = { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"client_name":"T","lines":[{"code":"A","description":"A","quantity":1,"unit_price":5}]}' }] };
  const used = [];
  const models = (latest, bad) => { used.length = 0; api.resetModel(); api.fetch = async (u, op) => {
    if (u.endsWith('/model')) return { ok: !!latest, status: latest ? 200 : 404, json: async () => ({ model: latest }) };
    if (!u.endsWith('/api')) return { ok: true, status: 200, json: async () => ({ value: null }) };
    const b = JSON.parse(op.body); used.push(b.model);
    const ko = b.model === bad;
    return { ok: !ko, status: ko ? 400 : 200, json: async () => ko ? { error: { message: 'no' } } : good };
  }; };
  delete ls.lkn_model_ok;
  models(''); await F.extractPDF('AAAA', 'x.pdf');
  check('Worker sense /model: Haiku 5.5', used.join() === 'claude-haiku-5-5' && api.lines.length > 0, used.join());
  models('claude-haiku-9-1'); await F.extractPDF('AAAA', 'x.pdf');
  check('Haiku nou: es fa servir sol', used.join() === 'claude-haiku-9-1' && ls.lkn_model_ok === 'claude-haiku-9-1', used.join());
  models('claude-haiku-9-2', 'claude-haiku-9-2'); await F.extractPDF('AAAA', 'x.pdf');
  check('Haiku nou que falla: torna a l\'anterior', used.join() === 'claude-haiku-9-2,claude-haiku-9-1' && ls.lkn_model_ok === 'claude-haiku-9-1', used.join());
  models('claude-opus-9'); await F.extractPDF('AAAA', 'x.pdf');
  check('Un model que no és Haiku no s\'accepta', used.join() === 'claude-haiku-5-5,claude-haiku-9-1'.split(',')[0], used.join());

  console.log(`\n${pass} OK, ${fail} KO`);
  process.exit(fail ? 1 : 0);
})();
