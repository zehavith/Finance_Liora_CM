// ═══════════════════════════════════════════════════════════════════
//  LA FACTURATION, DEMANDÉE DIRECTEMENT À SELLSY
// ═══════════════════════════════════════════════════════════════════
//
// Ce qu'il fait : il lit dans Sellsy toutes les factures et tous les avoirs,
// et il les écrit au format exact des deux exports que Zehavit dépose à la
// main dans la page :
//
//   sellsy.csv    les factures   (22 colonnes)
//   avoirs.csv    les avoirs     (14 colonnes)
//
// AUCUNE RÈGLE DE CALCUL ICI. Le script ne classe rien et ne date rien : il
// change la PROVENANCE de la facturation, pas la balance. construire.js lit
// ensuite ces deux fichiers comme il lit les siens.
//
// CE QUE SELLSY NE REND PAS PAR CETTE VOIE. La colonne « Rapprochement
// bancaire » de ses exports n'existe pas dans le service : elle sort vide.
// La construction de la balance ne la lit pas.
//
// LA FACTURE PARENTE D'UN AVOIR se demande avoir par avoir — une requête
// chacun, trois mille sept cents la première fois, un quart d'heure. Elle ne
// change plus une fois posée : le script la garde dans parentes.json et ne
// redemande ensuite que les avoirs nouveaux ou restés sans parente.
//
// QUAND SELLSY RATTACHE UN AVOIR À PLUSIEURS FACTURES (14 avoirs sur 3 675
// le 22/12/2026), son export n'en nomme qu'une et le service ne dit pas
// laquelle. On ne choisit pas : on garde celle que son dernier export
// nommait, et pour un avoir qu'aucun export n'a encore vu, la colonne reste
// vide et le relevé le signale.
//
// L'ORDRE DES LIGNES COMPTE. Un même numéro Zoho est parfois porté par
// plusieurs factures Sellsy (une refacturation), et la construction retient
// la première qu'elle lit. Les factures gardent donc l'ordre de son dernier
// export, et les nouvelles viennent à la suite : une facture qui arrive ne
// prend jamais la place d'une facture déjà retenue. Les avoirs sortent comme
// dans son export, du numéro le plus récent au plus ancien.
//
// LES BROUILLONS RESTENT DEHORS, comme dans ses exports : un brouillon n'a
// pas de numéro définitif et n'est pas une facture émise.
//
// RIEN N'EST REMPLACÉ SANS QU'ON LE DEMANDE. Par défaut les deux fichiers
// vont dans depot-sellsy/direct/, et ses dépôts ne sont pas touchés.
// « --deposer » les met à leur place après avoir gardé les précédents dans
// depot-sellsy/direct/avant/ : sa règle du 14/12/2026, un fichier s'ajoute
// aux précédents, il ne les efface pas.
//
// Usage :
//   node facturation-sellsy.js              lit Sellsy, écrit les deux fichiers
//   node facturation-sellsy.js --limite 3   s'arrête après 3 pages (pour éprouver)
//   node facturation-sellsy.js --vers dossier
//   node facturation-sellsy.js --deposer    remplace les deux dépôts

// Le proxy, avant tout le reste : même détour que pennylane.js.
if (!process.env.NODE_USE_ENV_PROXY && (process.env.HTTPS_PROXY || process.env.https_proxy)) {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  });
  process.exit(r.status == null ? 1 : r.status);
}

const fs = require('fs');
const path = require('path');

const BASE = 'https://api.sellsy.com/v2';
const JETONS = 'https://login.sellsy.com/oauth2/access-tokens';
const arg = n => process.argv.includes(n);
const valeur = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const VERS = path.resolve(valeur('--vers') || 'depot-sellsy/direct');
const LIMITE = Number(valeur('--limite')) || 0;
const DEPOT_FACTURES = 'depot-sellsy/sellsy.csv', DEPOT_AVOIRS = 'depot-sellsy/avoirs.csv';
const CACHE_PARENTES = path.join(VERS, 'parentes.json');

// Les colonnes de ses deux exports, dans l'ordre et à la lettre — y compris
// l'apostrophe ouvrante de « Date d‘échéance », qui est celle de Sellsy.
const COLONNES_FACTURES = ['Id document', 'Numéro', 'Id client', 'Statut', 'Objet', 'Client', 'Email client',
  'Contact', 'Propriétaire', 'Date', 'Date de création', 'Montant', 'Début de service', 'Fin de service',
  'Montant dû TTC', 'Date d‘échéance', 'Rapprochement bancaire', 'Type de client', 'Numéro de facture Zoho',
  'Invoice id Zoho', 'Hubspot contact ID', 'Avoir - Motif de l\'annulation de la facture'];
const COLONNES_AVOIRS = ['Id document', 'Numéro', 'Id client', 'Statut', 'Objet', 'Client', 'Propriétaire', 'Date',
  'Montant', 'Rapprochement bancaire', 'Facture parente', 'Type de client', 'Numéro de facture Zoho',
  'Avoir - Motif de l\'annulation de la facture'];

// Les champs personnalisés, par leur code : le numéro change d'un compte
// Sellsy à l'autre, le code non.
const CHAMPS = { 'type-client': 'Type de client', 'zohonumfact': 'Numéro de facture Zoho',
  'invoice-id-zoho': 'Invoice id Zoho', 'hubspot-contact-id': 'Hubspot contact ID',
  'motif-avoir': 'Avoir - Motif de l\'annulation de la facture' };

// Les statuts, tels que ses exports les écrivent.
const STATUT_FACTURE = { paid: 'Payée', late: 'Retard', due: 'À régler', payinprogress: 'Paiement partiel', cancelled: 'Annulée' };
const STATUT_AVOIR = { spent: 'Soldé', stored: 'À solder', partialspend: 'Partiel', cancelled: 'Annulé' };

const souffler = ms => new Promise(r => setTimeout(r, ms));
const arreter = (m, code) => { console.error('ÉCHEC : ' + m); process.exit(code || 1); };

// ───────── le jeton ─────────
// L'identifiant et le secret sont posés en « network secret » sur
// l'environnement : le proxy écrit l'en-tête lui-même, et la valeur envoyée
// ici n'est jamais lue. Le jeton rendu vit le temps du script, en mémoire.
let JETON = null;
async function jeton() {
  let r;
  try {
    r = await fetch(JETONS, { method: 'POST', body: 'grant_type=client_credentials',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json',
        'Authorization': 'Basic injecte-par-le-proxy' } });
  } catch (e) { arreter('Sellsy injoignable : ' + e.message, 2); }
  if (!r.ok) arreter('Sellsy refuse l’identification (' + r.status + ') : l’identifiant ou le secret manque sur l’environnement.', 3);
  JETON = (await r.json()).access_token;
  if (!JETON) arreter('Sellsy n’a pas rendu de jeton', 3);
}

// ───────── un appel ─────────
// Cinq requêtes par seconde au plus ; on s'espace nous-mêmes. Reprise sur
// 429 et 5xx seulement, en honorant retry-after.
let dernier = 0, appels = 0;
async function appeler(chemin) {
  for (let essai = 0; ; essai++) {
    const attente = dernier + 220 - Date.now(); if (attente > 0) await souffler(attente);
    dernier = Date.now(); appels++;
    let r;
    try { r = await fetch(BASE + chemin, { headers: { 'Authorization': 'Bearer ' + JETON, 'Accept': 'application/json' } }); }
    catch (e) { if (essai >= 4) arreter('réseau injoignable : ' + e.message, 4); await souffler(2000 * (essai + 1)); continue; }
    if (r.status === 429 || r.status >= 500) {
      if (essai >= 5) arreter('Sellsy répond ' + r.status + ' après six tentatives sur ' + chemin.split('?')[0], 5);
      const dit = Number(r.headers.get('retry-after')); await souffler(dit > 0 ? dit * 1000 : 3000 * (essai + 1)); continue;
    }
    if (r.status === 401 && essai === 0) { await jeton(); continue; }
    if (!r.ok) arreter('Sellsy répond ' + r.status + ' sur ' + chemin.split('?')[0] + ' : ' + (await r.text()).slice(0, 200), 6);
    return r.json();
  }
}

// ───────── parcourir une liste ─────────
async function parcourir(chemin, quoi) {
  const tout = [];
  let suite = null, pages = 0, total = null;
  for (;;) {
    const j = await appeler(chemin + (suite ? '&offset=' + encodeURIComponent(suite) : ''));
    const lot = j.data || [];
    tout.push(...lot); pages++;
    if (total == null && j.pagination) total = j.pagination.total;
    if (pages % 20 === 0) console.log('   ' + quoi + ' : ' + tout.length + (total ? ' / ' + total : ''));
    suite = j.pagination && j.pagination.offset;
    if (!lot.length || !suite || (j.pagination && lot.length < j.pagination.limit)) break;
    if (LIMITE && pages >= LIMITE) break;
  }
  return tout;
}

// ───────── mettre en forme ─────────
const jourFr = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
const montant = s => { const n = Number(s); return isFinite(n) && s !== '' && s != null ? n.toFixed(2).replace('.', ',') : ''; };
// L'objet arrive en HTML ; ses exports le portent en texte, balises retirées
// sans rien mettre à leur place — « NguilaPrix », pas « Nguila Prix ». On
// fait de même : c'est ce texte que la construction lit déjà.
const texte = s => String(s == null ? '' : s).replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#0?39;|&apos;/g, '\'').replace(/&quot;/g, '"').trim();
const nomDe = p => !p ? '' : (p.name != null ? String(p.name)
  : [p.first_name || p.firstname, p.last_name || p.lastname].filter(Boolean).join(' '));
function champs(doc) {
  const o = {};
  for (const c of ((doc._embed || {}).custom_fields || [])) {
    const col = CHAMPS[c.code]; if (!col) continue;
    let val = c.value;
    if (val != null && c.type === 'select') {
      const it = ((c.parameters || {}).items || []).find(i => String(i.id) === String(val));
      val = it ? it.label : '';
    }
    o[col] = val == null ? '' : String(val);
  }
  return o;
}
function commun(doc) {
  const e = doc._embed || {};
  const tiers = (doc.related || []).find(x => x.type === 'company' || x.type === 'individual') || {};
  const client = e.company || e.individual || null;
  return { 'Id document': String(doc.id), 'Numéro': String(doc.number || ''), 'Id client': tiers.id != null ? String(tiers.id) : '',
    'Objet': texte(doc.subject), 'Client': client ? nomDe(client) : String(doc.company_name || ''),
    'Email client': client && client.email ? String(client.email) : '', 'Contact': nomDe(e.contact),
    'Propriétaire': nomDe(e.owner), 'Date': jourFr(doc.date), 'Date de création': jourFr(doc.created),
    'Montant': montant((doc.amounts || {}).total_incl_tax), 'Rapprochement bancaire': '', ...champs(doc) };
}
const ligneFacture = d => ({ ...commun(d), 'Statut': STATUT_FACTURE[d.status] || String(d.status || ''),
  'Début de service': jourFr((d.service_dates || {}).start), 'Fin de service': jourFr((d.service_dates || {}).end),
  'Montant dû TTC': montant((d.amounts || {}).total_remaining_due_incl_tax), 'Date d‘échéance': jourFr(d.due_date) });
const ligneAvoir = (d, parente) => ({ ...commun(d), 'Statut': STATUT_AVOIR[d.status] || String(d.status || ''), 'Facture parente': parente || '' });

// Le même CSV que ses exports : point-virgule, guillemets au besoin, BOM.
const cellule = s => { s = String(s == null ? '' : s); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function ecrireCsv(fichier, colonnes, lignes) {
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(fichier, '\uFEFF' + [colonnes.map(cellule).join(';')]
    .concat(lignes.map(l => colonnes.map(c => cellule(l[c])).join(';'))).join('\n') + '\n', 'utf8');
}
function lireCsv(fichier) {
  const t = fs.readFileSync(fichier, 'utf8').replace(/^\uFEFF/, '');
  const lignes = []; let l = [], c = '', dans = false;
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (dans) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else dans = false; } else c += x; }
    else if (x === '"') dans = true;
    else if (x === ';') { l.push(c); c = ''; }
    else if (x === '\n') { l.push(c); lignes.push(l); l = []; c = ''; }
    else if (x !== '\r') c += x;
  }
  if (c !== '' || l.length) { l.push(c); lignes.push(l); }
  const tete = lignes.shift() || [];
  return lignes.filter(r => r.some(v => v !== '')).map(r => { const o = {}; tete.forEach((h, i) => o[h] = r[i] == null ? '' : r[i]); return o; });
}

// ───────── comparer avec le dépôt en place ─────────
// Colonne par colonne, sur les numéros communs : c'est ce qui dit si la
// lecture directe rend bien la même chose que son export, et ce qui a
// changé dans Sellsy depuis.
const serre = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
function comparer(nom, colonnes, nouvelles, fichierDepot, ignorer) {
  if (!fs.existsSync(fichierDepot)) return null;
  const avant = lireCsv(fichierDepot);
  const parNum = new Map(nouvelles.map(l => [l['Numéro'], l]));
  const vus = new Set(); const ecarts = {}; const ex = {}; let communes = 0; const disparues = [];
  for (const a of avant) {
    const n = parNum.get(a['Numéro']); vus.add(a['Numéro']);
    if (!n) { disparues.push(a['Numéro']); continue; }
    communes++;
    for (const c of colonnes) {
      if (ignorer.includes(c)) continue;
      if (serre(a[c]) !== serre(n[c])) { ecarts[c] = (ecarts[c] || 0) + 1; if (!ex[c]) ex[c] = a['Numéro'] + ' : « ' + serre(a[c]).slice(0, 40) + ' » → « ' + serre(n[c]).slice(0, 40) + ' »'; }
    }
  }
  const neuves = nouvelles.filter(l => !vus.has(l['Numéro'])).map(l => l['Numéro']);
  console.log(nom + ' — contre le dépôt en place (' + avant.length + ' lignes) : ' + communes + ' retrouvées, '
    + disparues.length + ' disparues, ' + neuves.length + ' nouvelles');
  for (const c of colonnes) if (ecarts[c]) console.log('   ' + c + ' : ' + ecarts[c] + ' valeur(s) différente(s) — ex. ' + ex[c]);
  if (disparues.length) console.log('   disparues : ' + disparues.slice(0, 15).join(', ') + (disparues.length > 15 ? ' …' : ''));
  return { depot: avant.length, retrouvees: communes, disparues, nouvelles: neuves.length, ecarts };
}

(async () => {
  await jeton();
  // Les champs personnalisés à demander : on lit leur numéro par leur code.
  const cf = (await appeler('/custom-fields?limit=100')).data || [];
  const manquants = Object.keys(CHAMPS).filter(code => !cf.some(c => c.code === code));
  if (manquants.length) arreter('Sellsy n’a plus les champs personnalisés attendus : ' + manquants.join(', '), 10);
  const embed = cf.filter(c => CHAMPS[c.code]).map(c => 'embed[]=cf.' + c.id)
    .concat(['embed[]=owner', 'embed[]=company', 'embed[]=individual', 'embed[]=contact']).join('&');

  console.log('lecture des factures dans Sellsy…');
  const factures = (await parcourir('/invoices?limit=100&order=created&direction=asc&' + embed, 'factures')).filter(d => d.status !== 'draft');
  console.log('lecture des avoirs dans Sellsy…');
  const avoirs = (await parcourir('/credit-notes?limit=100&order=created&direction=asc&' + embed, 'avoirs')).filter(d => d.status !== 'draft');
  const inconnus = [...new Set(factures.map(d => d.status).filter(s => !STATUT_FACTURE[s])
    .concat(avoirs.map(d => d.status).filter(s => !STATUT_AVOIR[s])))];
  if (inconnus.length) arreter('Sellsy rend un statut que ses exports ne connaissent pas : ' + inconnus.join(', '), 11);

  // ── la facture parente de chaque avoir
  let parentes = {};
  try { parentes = JSON.parse(fs.readFileSync(CACHE_PARENTES, 'utf8')); } catch (e) { /* première fois */ }
  const aDemander = avoirs.filter(d => !parentes[d.id]);
  if (aDemander.length) console.log('facture parente à demander pour ' + aDemander.length + ' avoir(s) sur ' + avoirs.length + '…');
  let faits = 0;
  for (const d of aDemander) {
    const j = await appeler('/credit-notes/' + d.id + '/invoices?limit=25');
    const nums = (j.data || []).map(f => String(f.number || '')).filter(Boolean);
    if (nums.length) parentes[d.id] = nums.join(', ');
    if (++faits % 200 === 0) {
      console.log('   parentes : ' + faits + ' / ' + aDemander.length);
      fs.mkdirSync(VERS, { recursive: true }); fs.writeFileSync(CACHE_PARENTES, JSON.stringify(parentes));
    }
    if (LIMITE && faits >= LIMITE * 20) break;
  }
  fs.mkdirSync(VERS, { recursive: true }); fs.writeFileSync(CACHE_PARENTES, JSON.stringify(parentes));

  // Plusieurs factures rattachées : celle que son dernier export nommait.
  const dejaDit = new Map();
  if (fs.existsSync(DEPOT_AVOIRS)) for (const a of lireCsv(DEPOT_AVOIRS)) if (serre(a['Facture parente'])) dejaDit.set(a['Numéro'], serre(a['Facture parente']));
  const aPreciser = [];
  const parenteDe = d => {
    const liste = String(parentes[d.id] || '').split(',').map(x => x.trim()).filter(Boolean);
    if (liste.length <= 1) return liste[0] || '';
    const dit = dejaDit.get(String(d.number || ''));
    if (dit && liste.includes(dit)) return dit;
    aPreciser.push(String(d.number) + ' (' + liste.join(', ') + ')');
    return '';
  };
  const lf = factures.map(ligneFacture), la = avoirs.map(d => ligneAvoir(d, parenteDe(d)));
  // L'ordre : celui de son dernier export pour les factures, les nouvelles à la suite.
  const rang = new Map();
  if (fs.existsSync(DEPOT_FACTURES)) lireCsv(DEPOT_FACTURES).forEach((a, i) => { if (!rang.has(a['Numéro'])) rang.set(a['Numéro'], i); });
  lf.forEach((l, i) => { l._r = rang.has(l['Numéro']) ? rang.get(l['Numéro']) : rang.size + i; });
  lf.sort((a, b) => a._r - b._r);
  la.sort((a, b) => a['Numéro'] < b['Numéro'] ? 1 : a['Numéro'] > b['Numéro'] ? -1 : 0);
  if (aPreciser.length) console.log('avoirs rattachés à plusieurs factures, parente à préciser : ' + aPreciser.join(' ; '));
  console.log(lf.length + ' factures et ' + la.length + ' avoirs lus dans Sellsy (' + appels + ' requêtes)');
  const releve = { demande: new Date().toISOString(), factures: lf.length, avoirs: la.length, parenteAPreciser: aPreciser,
    derniereFacture: lf.map(l => l['Date'].split('/').reverse().join('-')).sort().pop() || '' };
  releve.contreFactures = comparer('factures', COLONNES_FACTURES, lf, DEPOT_FACTURES, ['Rapprochement bancaire']);
  releve.contreAvoirs = comparer('avoirs', COLONNES_AVOIRS, la, DEPOT_AVOIRS, ['Rapprochement bancaire']);

  const sf = path.join(VERS, 'sellsy.csv'), sa = path.join(VERS, 'avoirs.csv');
  ecrireCsv(sf, COLONNES_FACTURES, lf); ecrireCsv(sa, COLONNES_AVOIRS, la);
  fs.writeFileSync(path.join(VERS, 'releve.json'), JSON.stringify(releve, null, 2));
  console.log('écrit : ' + path.relative(process.cwd(), sf) + ' et ' + path.relative(process.cwd(), sa));
  if (LIMITE) { console.log('lecture partielle (--limite) : rien n’est déposé'); return; }
  if (arg('--deposer')) {
    const garde = path.join(VERS, 'avant', new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'));
    fs.mkdirSync(garde, { recursive: true });
    for (const [de, vers] of [[sf, DEPOT_FACTURES], [sa, DEPOT_AVOIRS]]) {
      if (fs.existsSync(vers)) fs.copyFileSync(vers, path.join(garde, path.basename(vers)));
      fs.mkdirSync(path.dirname(vers), { recursive: true }); fs.copyFileSync(de, vers);
    }
    console.log('déposé à la place des deux dépôts ; les précédents sont gardés dans ' + path.relative(process.cwd(), garde));
  } else console.log('les dépôts en place ne sont pas touchés (ajouter --deposer pour les remplacer)');
})().catch(e => arreter(e && e.message || String(e), 99));
