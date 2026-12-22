// ═══════════════════════════════════════════════════════════════════
//  LE GRAND LIVRE, DEMANDÉ DIRECTEMENT À PENNYLANE
// ═══════════════════════════════════════════════════════════════════
//
// Ce qu'il fait : il demande à Pennylane l'export « grand livre » — le même
// classeur que celui que Zehavit exporte à la main et dépose dans la page —,
// attend qu'il soit prêt, le télécharge, et le met au format exact de ses
// deux dépôts :
//
//   balance-nouvelle.xlsx       feuille « Grand livre - Clients », comptes 411
//   grand-livre-complet.xlsx    feuille « Grand livre », tous les comptes
//
// AUCUNE RÈGLE DE CALCUL ICI. Le script ne classe rien, ne date rien, ne
// lettre rien : il change la PROVENANCE du grand livre, pas la balance.
// construire.js lit ensuite ces fichiers comme il lit les siens.
//
// CE QUI DIFFÈRE ENTRE L'EXPORT DEMANDÉ ICI ET SON EXPORT À LA MAIN.
// Mesuré le 22/12/2026, ligne à ligne, contre son dépôt du 14/12/2026 :
// mêmes 24 colonnes, mêmes lignes — 39 853 des 39 859 lignes clients du dépôt
// s'y retrouvent, les 6 autres ont été modifiées en comptabilité entre-temps.
// Deux écarts de forme, et deux seulement :
//
//   1. LE NUMÉRO DE COMPTE. Son export l'écrit sur 13 caractères au moins,
//      complété de zéros à droite : « 41102IPO00100 ». Celui d'ici le rend
//      tel qu'il est saisi : « 41102IPO001 ». Tout ce qu'elle a décidé est
//      accroché au compte sur 13 caractères — décisions, compléments,
//      arrêtés publiés. On complète donc, et rien d'autre.
//
//   2. LE SIGNE « ↔ » DE LA COLONNE « Let. ». Son export l'ajoute aux
//      lettrages qui touchent un exercice antérieur : « A ↔ ». Celui d'ici
//      ne le met pas : « A ». Le calcul ne lit que la lettre — lettreDe(),
//      dans recouvrement/js/grandlivre.js, ne garde que lettres et chiffres.
//      On ne l'invente donc pas.
//
// LES LETTRES NE SONT PAS DES IDENTIFIANTS. Pennylane les attribue dans
// l'ordre, compte par compte : un lettrage nouveau décale les suivants
// (« b » devient « c »). C'est vrai de son export à la main comme de
// celui-ci, et la construction le sait déjà — elle annonce à chaque fois
// combien de compléments elle a repris.
//
// RIEN N'EST REMPLACÉ SANS QU'ON LE DEMANDE. Par défaut les deux fichiers
// vont dans depot-pennylane/grand-livre/, à côté des dépôts, et les dépôts
// ne sont pas touchés. « --deposer » les met à la place des dépôts, après
// avoir gardé les précédents dans depot-pennylane/grand-livre/avant/ : sa
// règle du 14/12/2026, un fichier s'ajoute aux précédents, il ne les efface
// pas.
//
// Usage :
//   node grand-livre-pennylane.js                 demande, télécharge, convertit
//   node grand-livre-pennylane.js --fin 2026-12-31
//   node grand-livre-pennylane.js --fichier X.xlsx  convertit un export déjà là
//   node grand-livre-pennylane.js --vers dossier    écrit ailleurs
//   node grand-livre-pennylane.js --deposer         remplace les deux dépôts

// Le proxy, avant tout le reste : même détour que pennylane.js, pour la même
// raison — `fetch` de Node ne l'emprunte que si la variable est posée avant
// son démarrage.
if (!process.env.NODE_USE_ENV_PROXY && (process.env.HTTPS_PROXY || process.env.https_proxy)) {
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, ['--max-old-space-size=6000', ...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  });
  process.exit(r.status == null ? 1 : r.status);
}

const fs = require('fs');
const path = require('path');
const X = require(path.resolve(__dirname, '..', 'vendor', 'xlsx.full.min.js'));

const BASE = 'https://app.pennylane.com/api/external/v2';
const arg = n => process.argv.includes(n);
const valeur = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };

// L'export part du 01/07/2025 : c'est le premier jour que Pennylane porte, et
// tout ce qui précède y arrive en report à nouveau. Ses dépôts partent tous
// de cette date.
const DEBUT = valeur('--debut') || '2025-07-01';
const aujourdHui = () => new Date().toISOString().slice(0, 10);
const FIN = valeur('--fin') || aujourdHui();
const VERS = path.resolve(valeur('--vers') || 'depot-pennylane/grand-livre');
const DEPOT_CLIENTS = 'depot-nouvelle/balance-nouvelle.xlsx';
const DEPOT_COMPLET = 'depot-provision/grand-livre-complet.xlsx';

// Les 24 colonnes de son export, dans l'ordre. Si Pennylane en change une, on
// s'arrête : mieux vaut pas de fichier qu'un fichier que la construction
// lirait de travers en silence.
const COLONNES = ['N° de compte', 'Libellé de compte', 'Date', 'Journal', 'Libellé de pièce',
  'Libellé de ligne', 'N° de pièce', 'N° de facture', 'Taux d’attribution TVA', 'Let.', 'Devise',
  'Taux de change', 'Débit', 'Crédit', 'Solde', 'Catégories analytiques', 'Identifiant du tiers',
  'Tiers', 'SIREN', 'Date d’enregistrement', 'Auteur', 'Débit en devise d’origine',
  'Crédit en devise d’origine', 'Date d’échéance'];
const LARGEUR_COMPTE = 13;
const COMPTE_CLIENT = /^411/;

const JETON = (process.env.PENNYLANE_TOKEN || '').trim();
const entetes = () => ({
  'Authorization': 'Bearer ' + (JETON || 'injecte-par-le-proxy'),
  'Accept': 'application/json', 'Content-Type': 'application/json',
});
const souffler = ms => new Promise(r => setTimeout(r, ms));
const euros = n => (Math.round(n * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const arreter = (m, code) => { console.error('ÉCHEC : ' + m); process.exit(code || 1); };

// ───────── demander l'export et le télécharger ─────────
// Pennylane le prépare en tâche de fond : on demande, on reçoit un numéro, et
// on repasse jusqu'à ce qu'il soit prêt — une minute et demie pour dix-huit
// mois d'écritures, mesuré le 22/12/2026. L'adresse du fichier est
// temporaire : on le télécharge aussitôt.
async function telecharger(sortie) {
  let r;
  try {
    r = await fetch(BASE + '/exports/general_ledgers', { method: 'POST', headers: entetes(),
      body: JSON.stringify({ period_start: DEBUT, period_end: FIN }) });
  } catch (e) { arreter('Pennylane injoignable : ' + e.message, 2); }
  if (r.status === 401 || r.status === 403)
    arreter('Pennylane refuse la demande (' + r.status + ') : le jeton est absent, ou il lui manque le droit d’exporter le grand livre.', 3);
  if (!r.ok) arreter('la demande d’export a répondu ' + r.status + ' : ' + (await r.text()).slice(0, 200), 4);
  const id = (await r.json()).id;
  console.log('export demandé à Pennylane, du ' + DEBUT + ' au ' + FIN + ' (n° ' + id + ')');
  const debut = Date.now();
  for (;;) {
    await souffler(5000);
    if (Date.now() - debut > 15 * 60 * 1000) arreter('l’export n’est toujours pas prêt après quinze minutes', 5);
    let e;
    try {
      const s = await fetch(BASE + '/exports/general_ledgers/' + id, { headers: entetes() });
      if (s.status === 429 || s.status === 503) continue;
      if (!s.ok) arreter('le suivi de l’export a répondu ' + s.status, 6);
      e = await s.json();
    } catch (x) { continue; }
    if (e.file_url) {
      const f = await fetch(e.file_url);
      if (!f.ok) arreter('le téléchargement a répondu ' + f.status, 7);
      const b = Buffer.from(await f.arrayBuffer());
      fs.mkdirSync(path.dirname(sortie), { recursive: true });
      fs.writeFileSync(sortie, b);
      console.log('téléchargé en ' + Math.round((Date.now() - debut) / 1000) + ' s : ' + (b.length / 1e6).toFixed(1) + ' Mo');
      return;
    }
    if (e.status && !/pending|processing/.test(e.status)) arreter('l’export a fini en « ' + e.status + ' »', 8);
  }
}

// ───────── lire une feuille en lignes de cellules ─────────
// On garde les CELLULES, pas leurs valeurs : une date reste une date, un
// nombre un nombre, et le n° de pièce garde son lien. La construction lit
// ensuite exactement ce qu'elle lirait dans son export.
function lire(fichier) {
  const wb = X.read(fs.readFileSync(fichier), { type: 'buffer', cellFormula: true, cellNF: true, cellDates: false });
  const nom = wb.SheetNames[0], ws = wb.Sheets[nom];
  const ref = X.utils.decode_range(ws['!ref']);
  const lignes = [];
  for (let r = ref.s.r; r <= ref.e.r; r++) {
    const l = new Array(COLONNES.length);
    let vide = true;
    for (let c = 0; c < COLONNES.length; c++) {
      const cel = ws[X.utils.encode_cell({ r, c })];
      if (cel) { l[c] = cel; if (cel.v !== '' && cel.v != null) vide = false; }
    }
    if (!vide) lignes.push(l);
  }
  return { nom, lignes };
}
const v = cel => (cel == null || cel.v == null) ? '' : cel.v;
const nombre = cel => { const n = Number(v(cel)); return isFinite(n) ? n : 0; };

function ecrire(fichier, nomFeuille, lignes) {
  const ws = {};
  lignes.forEach((l, r) => { for (let c = 0; c < l.length; c++) if (l[c]) ws[X.utils.encode_cell({ r, c })] = l[c]; });
  ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lignes.length - 1, c: COLONNES.length - 1 } });
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, nomFeuille);
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(fichier, X.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true, bookSST: true }));
}

// ───────── la comparaison avec le dépôt en place ─────────
// Une ligne se reconnaît à son compte, sa date, son débit, son crédit et son
// n° de pièce. On dit combien de lignes du dépôt se retrouvent, combien ont
// disparu, combien sont nouvelles, et combien ont changé d'état de lettrage :
// c'est ce qui explique un écart de balance d'un dépôt au suivant.
const lettre = cel => String(v(cel)).replace(/[^A-Za-z0-9]/g, '');
const etat = cel => { const s = lettre(cel); return !s ? 'non lettrée' : (s[0] === s[0].toUpperCase() ? 'lettrée' : 'lettrée en partie'); };
const cle = l => [v(l[0]), v(l[2]), nombre(l[12]).toFixed(2), nombre(l[13]).toFixed(2), v(l[6])].join('|');
function comparer(nouvelles, anciennes) {
  const pile = new Map();
  for (const l of nouvelles) { const k = cle(l); if (!pile.has(k)) pile.set(k, []); pile.get(k).push(l); }
  const r = { retrouvees: 0, disparues: [], etats: {}, nouvelles: [] };
  for (const a of anciennes) {
    const p = pile.get(cle(a));
    if (!p || !p.length) { r.disparues.push(a); continue; }
    // À clé égale, on prend d'abord la ligne de même état de lettrage.
    let j = p.findIndex(n => etat(n[9]) === etat(a[9])); if (j < 0) j = 0;
    const n = p.splice(j, 1)[0];
    r.retrouvees++;
    if (etat(n[9]) !== etat(a[9])) { const t = etat(a[9]) + ' → ' + etat(n[9]); r.etats[t] = (r.etats[t] || 0) + 1; }
  }
  for (const p of pile.values()) for (const n of p) r.nouvelles.push(n);
  return r;
}
const jour = cel => { const n = Number(v(cel)); if (!isFinite(n) || n < 1000) return String(v(cel)).slice(0, 10);
  return new Date(Date.UTC(1899, 11, 30 + Math.floor(n))).toISOString().slice(0, 10); };

(async () => {
  let brut = valeur('--fichier');
  const quand = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  if (!brut) {
    brut = path.join(VERS, 'brut', 'grand-livre-' + quand + '.xlsx');
    await telecharger(brut);
  }
  const { nom, lignes } = lire(brut);
  // ── l'en-tête doit être celui qu'on attend, colonne pour colonne
  const tete = lignes[0].map(c => String(v(c)).trim());
  const faux = COLONNES.map((c, i) => c === tete[i] ? null : '« ' + (tete[i] || '') + ' » au lieu de « ' + c + ' »').filter(Boolean);
  if (tete.length !== COLONNES.length || faux.length) arreter('l’export n’a plus les colonnes attendues : ' + faux.join(' ; '), 10);
  const corps = lignes.slice(1);
  // ── le numéro de compte, sur 13 caractères comme dans ses exports
  let completes = 0;
  for (const l of corps) {
    const c = l[0]; if (!c) continue;
    const s = String(c.v == null ? '' : c.v);
    if (s.length < LARGEUR_COMPTE) { l[0] = { t: 's', v: s.padEnd(LARGEUR_COMPTE, '0') }; completes++; }
    else if (c.t !== 's') l[0] = { t: 's', v: s };
  }
  // ── le grand livre doit être équilibré : c'est la preuve qu'il est entier
  const debit = corps.reduce((s, l) => s + nombre(l[12]), 0), credit = corps.reduce((s, l) => s + nombre(l[13]), 0);
  if (Math.abs(debit - credit) > 0.005) arreter('le grand livre reçu n’est pas équilibré : débit ' + euros(debit) + ', crédit ' + euros(credit), 11);
  const clients = corps.filter(l => COMPTE_CLIENT.test(String(v(l[0]))));
  if (!clients.length) arreter('le grand livre reçu ne porte aucun compte client 411', 12);
  const dates = clients.map(l => jour(l[2])).sort();
  console.log('feuille « ' + nom + ' » : ' + corps.length + ' écritures, dont ' + clients.length + ' sur les comptes clients');
  console.log('équilibre du grand livre : débit = crédit = ' + euros(debit) + ' €');
  console.log('écritures clients du ' + dates[0] + ' au ' + dates[dates.length - 1] + ' · ' + completes + ' numéros de compte complétés à ' + LARGEUR_COMPTE + ' caractères');

  // ── ce qui a changé depuis le dépôt en place
  const releve = { demande: new Date().toISOString(), du: DEBUT, au: FIN, ecritures: corps.length, clients: clients.length,
    debit: Math.round(debit * 100) / 100, premiere: dates[0], derniere: dates[dates.length - 1] };
  if (fs.existsSync(DEPOT_CLIENTS)) {
    const avant = lire(DEPOT_CLIENTS).lignes.slice(1);
    const c = comparer(clients, avant);
    releve.depot = { lignes: avant.length, retrouvees: c.retrouvees, disparues: c.disparues.length, nouvelles: c.nouvelles.length, etats: c.etats };
    console.log('contre le dépôt en place (' + avant.length + ' lignes clients) : ' + c.retrouvees + ' retrouvées, '
      + c.disparues.length + ' disparues, ' + c.nouvelles.length + ' nouvelles');
    for (const [t, n] of Object.entries(c.etats)) console.log('   lettrage : ' + n + ' ligne(s) ' + t);
    for (const l of c.disparues.slice(0, 20))
      console.log('   disparue : ' + [v(l[0]), jour(l[2]), v(l[3]), String(v(l[4])).slice(0, 60), v(l[7]), euros(nombre(l[12]) - nombre(l[13]))].join(' · '));
    if (c.disparues.length > 20) console.log('   … et ' + (c.disparues.length - 20) + ' autres');
    const parJour = {}; for (const l of c.nouvelles) { const d = jour(l[2]); parJour[d] = (parJour[d] || 0) + 1; }
    const anciennesDates = Object.keys(parJour).filter(d => d <= (avant.map(l => jour(l[2])).sort().pop() || '')).sort();
    releve.depot.nouvellesAnterieures = anciennesDates.reduce((s, d) => s + parJour[d], 0);
    console.log('   nouvelles datées d’avant la dernière écriture du dépôt : ' + releve.depot.nouvellesAnterieures);
  }

  // ── les deux fichiers, au format des dépôts
  const sortieClients = path.join(VERS, 'balance-nouvelle.xlsx'), sortieComplet = path.join(VERS, 'grand-livre-complet.xlsx');
  ecrire(sortieClients, 'Grand livre - Clients', [lignes[0]].concat(clients));
  ecrire(sortieComplet, 'Grand livre', [lignes[0]].concat(corps));
  fs.writeFileSync(path.join(VERS, 'releve.json'), JSON.stringify(releve, null, 2));
  console.log('écrit : ' + path.relative(process.cwd(), sortieClients) + ' et ' + path.relative(process.cwd(), sortieComplet));

  if (arg('--deposer')) {
    const garde = path.join(VERS, 'avant', quand);
    fs.mkdirSync(garde, { recursive: true });
    for (const [de, vers] of [[sortieClients, DEPOT_CLIENTS], [sortieComplet, DEPOT_COMPLET]]) {
      if (fs.existsSync(vers)) fs.copyFileSync(vers, path.join(garde, path.basename(vers)));
      fs.mkdirSync(path.dirname(vers), { recursive: true });
      fs.copyFileSync(de, vers);
    }
    console.log('déposé à la place des deux dépôts ; les précédents sont gardés dans ' + path.relative(process.cwd(), garde));
  } else {
    console.log('les dépôts en place ne sont pas touchés (ajouter --deposer pour les remplacer)');
  }
})().catch(e => arreter(e && e.message || String(e), 99));
