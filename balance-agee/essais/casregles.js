// ── LES RÈGLES NE DOIVENT PLUS BOUGER TOUTES SEULES ──
//
// « c quoi la diff des règles entre juin, sept et nov ? », puis « remet les
// règles qu'il y avait en juin », « et sept », « et garde ces règles », le
// 14/12/2026.
//
// La réponse à la question était : RIEN, à une ligne près. Les deux classeurs
// qu'elle a remis au commissaire aux comptes — celui du 30/06, édité le
// 04/11/2026, et celui du 30/09, édité le 10/11/2026 — portent le même ordre
// de détermination des échéances, le même barème par dispositif, les mêmes
// taux, les mêmes bornes de tranche, le même prorata et la même doctrine
// d'assiette. Le seul écart tient au type de client de l'intragroupe, qui
// valait Corporate en juin et Interco en septembre, et pèse 6 264 € sur une
// créance intragroupe de −6 960 €.
//
// Les deux cents mille euros d'écart sur la provision ne viennent donc PAS
// des règles. Ils viennent de ce à quoi les règles s'appliquent : le
// classement des clients et le découpage en créances.
//
// UNE RÈGLE NE VAUT QUE SI ELLE VAUT PARTOUT, 14/12/2026.
//
// « il n'y a pas de "pour le seul calcul de la provision" ; si on fait
// quelque chose on le garde. » Proposer un traitement qui ne vaudrait que
// pour le chiffre à provisionner, et pas pour la balance âgée elle-même,
// n'est pas recevable : la balance doit être auditable, et deux lectures
// d'une même créance ne le sont pas. Ce qui est décidé s'applique au
// document entier, ou ne s'applique pas.
//
// Mesure faite le même jour, pour solde de tout compte : renetter les
// créances créditrices d'un compte sur ses créances débitrices du même
// dispositif ne rend RIEN. Sur l'arrêté au 30/06 cela déplace la provision
// de huit mille euros vers le haut, pas de deux cent mille vers le bas —
// un crédit qui allégeait sa propre tranche à cent pour cent n'en allège
// plus que quarante quand il va s'imputer sur une facture plus jeune. Le
// renettage n'est donc pas un levier, dans un sens ni dans l'autre.
//
// Ce cas fige les règles pour qu'on le sache désormais tout de suite. Il
// compare l'état courant à la référence déposée dans
// essais/reference-regles.txt et dit, ligne par ligne, ce qui a bougé.
// Pour redéposer la référence APRÈS une décision explicite :
//     node essais/casregles.js --poser
const path = require('path'), fs = require('fs');
const { ctx } = require(path.resolve(__dirname, '..', 'socle.js'));
const R = ctx.LioraRules;
const D = path.resolve(__dirname, '..');
const REF = path.resolve(__dirname, 'reference-regles.txt');
const POSER = process.argv.indexOf('--poser') >= 0;
const ok = (t, c) => { console.log((c ? '  OK   ' : ' ÉCHEC ') + t); if (!c) process.exitCode = 1; };

// ───────── 1. le barème par dispositif ─────────
//
// IL Y EN A DEUX, ET C'EST VOULU. Les colonnes « Base de l'échéance » et
// « Délai » du classeur remis au commissaire aux comptes ne sortent PAS de
// recouvrement/js/rules.js : elles sortent des quatre ensembles écrits en tête
// de cac/transformer.js, qui recopient son onglet « Règles CAC ».
//
// ET LE BARÈME MAISON SE LIT DANS LA PAGE, PAS DANS rules.js. Vérification
// faite le 14/12/2026 : construire.js réécrit la base et le délai de quatre
// dispositifs avant de les publier — rules.js donne « date de facture + 30 j »
// à B2C-Entreprise là où la page affiche « fin de formation + 60 j », et
// l'inverse pour ETAT et OPCO - Alternance. Figer rules.js seul laisserait
// donc libre ce que le document dit vraiment. On fige les deux : les mots
// reconnus, qui viennent bien de rules.js, et la base et le délai tels que la
// page les publie.
const publies = (() => {
  try { const d = JSON.parse(fs.readFileSync(path.resolve(D, 'art', 'balance.json'), 'utf8'));
    const m = new Map(); for (const r of d.regles || []) m.set(r.dispositif, r); return m;
  } catch (e) { return null; }
})();
const dispositifs = (R.DEFAULT_ECHEANCE_RULES || []).slice()
  .sort((a, b) => String(a.label).localeCompare(String(b.label), 'fr'))
  .map(r => { const p = publies && publies.get(r.label);
    return [r.label, r.perimetre || '',
            p ? p.base : '(' + r.base + ', non publié)',
            p ? p.jours : '(' + r.jours + ', non publié)',
            (r.match || r.mots || []).join(' · ')].join(' | '); });
if (!publies) console.log('  (art/balance.json absent : base et délai lus dans rules.js,'
  + ' et non tels que la page les publie)');

// Les ensembles du classeur CAC, lus dans le transformateur lui-même.
const tr = fs.readFileSync(path.resolve(D, 'cac', 'transformer.js'), 'utf8');
const ensemble = nom => {
  const m = tr.match(new RegExp('const\\s+' + nom + '\\s*=\\s*new Set\\(\\[([^\\]]*)\\]'));
  return m ? m[1].split(',').map(x => x.replace(/['"\s]/g, '')).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr')) : null;
};
const cacBareme = [
  'fin de formation + 60 j : ' + (ensemble('PLUS60') || ['(introuvable)']).join(', '),
  'fin de formation + 30 j : ' + (ensemble('PLUS30') || ['(introuvable)']).join(', '),
  'début de formation : '      + (ensemble('DEBUT')  || ['(introuvable)']).join(', '),
  'date de facture + 30 j : '  + (ensemble('FACT30') || ['(introuvable)']).join(', '),
  'bornes des tranches (jours de retard) : '
    + (tr.match(/const BORNES=\[([\s\S]*?)\];/) || [, ''])[1]
        .replace(/\s+/g, '').replace(/\[(\d+),'[^']*'\]/g, '$1').replace(/,+/g, ' / ').replace(/^ \/ | \/ $/g, ''),
];

// ───────── 2. le modèle de provision, tel qu'elle l'a confirmé ─────────
let prov = null;
try {
  const p = JSON.parse(fs.readFileSync(path.resolve(D, 'parametres.json'), 'utf8'));
  const e = p.find(x => x.id === 'provision');
  prov = e && e.data;
} catch (e) {}
const provLignes = prov ? [
  prov.methode ? 'méthode : ' + prov.methode : '',
  'fenêtres : ' + (prov.fenetres || []).map(f => f.label + ' = ' + f.tranches.join(' + ')).join('  ·  '),
  ...Object.keys(prov.taux || {}).sort((a, b) => a.localeCompare(b, 'fr'))
    .map(f => 'taux ' + f + ' : ' + prov.taux[f].join(' / ')),
  ...Object.keys(prov.familles || {}).sort((a, b) => a.localeCompare(b, 'fr'))
    .map(f => 'famille ' + f + ' : ' + prov.familles[f].slice().sort((a, b) => a.localeCompare(b, 'fr')).join(', ')),
  prov.assiette ? 'assiette : ' + prov.assiette : '',
  'exclus : ' + ((prov.exclus || []).join(', ') || 'aucun'),
].filter(Boolean) : ['(parametres.json absent de ce poste : modèle de provision non vérifié)'];

// ───────── 3. la prose des deux doctrines, lue dans la page elle-même ─────────
//
// Le classeur ne l'invente pas : elle est écrite dans page-apres.html, et
// c'est elle que le commissaire aux comptes lit dans l'onglet « Règles ».
const page = fs.readFileSync(path.resolve(D, 'page-apres.html'), 'utf8');
const bloc = (depuis, jusqu) => {
  const a = page.indexOf(depuis); if (a < 0) return ['(bloc introuvable : ' + depuis + ')'];
  const b = page.indexOf(jusqu, a + depuis.length); if (b < 0) return ['(fin de bloc introuvable)'];
  return page.slice(a + depuis.length, b)
    .split(/\],\s*\[/).map(s => s.replace(/\s+/g, ' ').replace(/^\s*\[?\s*|\s*\]?,?\s*$/g, '').trim())
    .filter(s => s && !/^\/\//.test(s));
};
const doctrineCac    = bloc('const dit=CAC()?[', ']:[');
const doctrineMaison = bloc(']:[', '\n  ];');

// ───────── la référence ─────────
const texte = [
  '# RÈGLES DE LA BALANCE ÂGÉE — référence figée le 14/12/2026',
  '# Elles sont celles des classeurs remis au CAC au 30/06 (édition du 04/11/2026)',
  '# et au 30/09 (édition du 10/11/2026). Seul le type de client de l’intragroupe',
  '# a changé entre les deux : Corporate en juin, Interco en septembre et depuis.',
  '',
  '## BARÈME PAR DISPOSITIF — RÈGLES DU COMMISSAIRE AUX COMPTES',
  ...cacBareme,
  '',
  '## BARÈME PAR DISPOSITIF — RÈGLES DE LA MAISON',
  '(dispositif | périmètre | base | délai | mots reconnus)',
  ...dispositifs,
  '',
  '## MODÈLE DE PROVISION',
  ...provLignes,
  '',
  '## DOCTRINE — RÈGLES DU COMMISSAIRE AUX COMPTES',
  ...doctrineCac,
  '',
  '## DOCTRINE — RÈGLES DE LA MAISON',
  ...doctrineMaison,
  '',
].join('\n');

if (POSER) {
  fs.writeFileSync(REF, texte);
  console.log('référence déposée dans ' + REF + ' (' + texte.split('\n').length + ' lignes)');
  return;
}
if (!fs.existsSync(REF)) {
  fs.writeFileSync(REF, texte);
  console.log('  OK   référence absente : elle vient d’être déposée, '
    + texte.split('\n').length + ' lignes');
  return;
}
const avant = fs.readFileSync(REF, 'utf8').split('\n');
const apres = texte.split('\n');
const sa = new Set(avant), sp = new Set(apres);
const partis = avant.filter(l => l && !l.startsWith('#') && !sp.has(l));
const venus  = apres.filter(l => l && !l.startsWith('#') && !sa.has(l));
ok('les règles n’ont pas bougé depuis la référence',
   partis.length === 0 && venus.length === 0);
if (partis.length) { console.log('\n  CE QUI A DISPARU :'); partis.forEach(l => console.log('   − ' + l)); }
if (venus.length)  { console.log('\n  CE QUI EST APPARU :'); venus.forEach(l => console.log('   + ' + l)); }
if (!partis.length && !venus.length)
  console.log('         ' + dispositifs.length + ' dispositifs · '
    + cacBareme.length + ' lignes de barème CAC · '
    + provLignes.length + ' lignes de provision · '
    + doctrineCac.length + ' règles CAC · ' + doctrineMaison.length + ' règles maison');
