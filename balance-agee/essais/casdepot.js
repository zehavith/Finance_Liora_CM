// UN DÉPÔT S'AJOUTE, IL NE REMPLACE PLUS — l'essai.
//
// La page de l'artefact est ouverte avec le faux « claude » d'essais/index3.html
// et une case déjà remplie à l'ancienne manière (sans historique). On dépose
// deux fois dans cette case, une fois dans une case vide, deux fois dans la
// case des balances remises, et un fichier du mauvais type. Aucun serveur :
// les fichiers sont servis à la page par interception.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const D = path.join(__dirname);
const TYPES = { '.html':'text/html; charset=utf-8', '.json':'application/json', '.js':'text/javascript' };
let rouges = 0;
const dit = (ok, quoi) => { if(!ok) rouges++; console.log((ok ? 'OK    ' : 'ÉCHEC ') + quoi); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext();
  await ctx.route('http://essai.local/**', r => {
    const f = path.join(D, decodeURIComponent(new URL(r.request().url()).pathname));
    if(!fs.existsSync(f)) return r.fulfill({ status:404, body:'' });
    r.fulfill({ status:200, contentType:TYPES[path.extname(f)]||'application/octet-stream', body:fs.readFileSync(f) });
  });
  const ANCIEN = { slot:'grand-livre', nom:'livre-novembre.xlsx', octets:5000000, asset:'vieux-1',
    enveloppe:'json/base64', quand:'12/11/2026 13:18', va:'depot-nouvelle/balance-nouvelle.xlsx' };
  await ctx.addInitScript(a => {
    if(!localStorage.getItem('_seme')){ localStorage.setItem('_faussebase', JSON.stringify([['depots/grand-livre', a]]));
      localStorage.setItem('_seme','1'); }
  }, ANCIEN);
  const p = await ctx.newPage();
  const erreurs = []; p.on('pageerror', e => erreurs.push(String(e)));
  await p.goto('http://essai.local/index3.html', { waitUntil:'load' });
  await p.waitForFunction(() => document.querySelectorAll('#depot-liste .depot-case').length >= 6, null, { timeout:60000 });
  const base = () => p.evaluate(() => new Map(JSON.parse(localStorage.getItem('_faussebase')||'[]')).size
    ? Object.fromEntries(JSON.parse(localStorage.getItem('_faussebase'))) : {});
  const deposer = async (cle, nom, taille) => {
    await p.setInputFiles('#dep-'+cle, { name:nom, mimeType:'application/octet-stream', buffer:Buffer.alloc(taille, 7) });
    await p.waitForFunction(n => (document.getElementById('depot-etat').textContent||'').includes(n), nom, { timeout:20000 });
    return (await p.textContent('#depot-etat')) || '';
  };
  const etiquette = cle => p.textContent('label[for="dep-'+cle+'"]');

  dit(await p.locator('#depot-liste .depot-case').count() === 7, 'sept cases, dont celles des factures Zoho et des balances remises');
  dit((await etiquette('grand-livre')) === 'Ajouter', 'case déjà remplie : le bouton dit « Ajouter »');
  dit((await etiquette('filiz')) === 'Déposer', 'case vide : le bouton dit « Déposer »');

  // ── la case Zoho : plusieurs fichiers côte à côte, chacun son document ──
  await deposer('zoho-factures', 'Factures (6).xlsx', 2000);
  await deposer('zoho-factures', 'Facture (15).xlsx', 3000);
  const zoho = await p.evaluate(async () => { const db = await claude.use('db'); const q = await db.collection('depots').get();
    return q.docs.filter(x => x.id.startsWith('zoho-factures')).map(x => x.id + ' → ' + x.data().va).sort(); });
  dit(zoho.length === 2 && zoho[0] === 'zoho-factures--facture-15-xlsx → depot-zoho/Facture (15).xlsx'
    && zoho[1] === 'zoho-factures--factures-6-xlsx → depot-zoho/Factures (6).xlsx',
    'factures Zoho : deux fichiers, deux documents, chacun sous son nom dans depot-zoho/');
  dit((await etiquette('zoho-factures')) === 'Ajouter', 'factures Zoho : le bouton dit « Ajouter »');

  let m = await deposer('grand-livre', 'livre-decembre.xlsx', 1200);
  let d = (await base())['depots/grand-livre'];
  dit(d.nom === 'livre-decembre.xlsx' && d.va === 'depot-nouvelle/balance-nouvelle.xlsx', 'en tête de la case : le dernier fichier, au même emplacement');
  dit(Array.isArray(d.historique) && d.historique.length === 1 && d.historique[0].asset === 'vieux-1'
    && d.historique[0].nom === 'livre-novembre.xlsx' && d.historique[0].quand === '12/11/2026 13:18',
    'le dépôt à l’ancienne manière est passé dans l’historique, entier');
  dit(/précédents sont conservés/.test(m), 'le message le dit');

  await deposer('grand-livre', 'livre-janvier.xlsx', 900);
  d = (await base())['depots/grand-livre'];
  dit(d.nom === 'livre-janvier.xlsx' && d.historique.length === 2
    && d.historique[0].nom === 'livre-novembre.xlsx' && d.historique[1].nom === 'livre-decembre.xlsx',
    'deuxième dépôt : deux anciens, du plus ancien au plus récent');
  dit(new Set([d.asset, ...d.historique.map(x => x.asset)]).size === 3, 'trois fichiers distincts dans le magasin, aucun écrasé');
  const resume = await p.textContent('#depot-liste .depot-case:first-child .depot-avant summary');
  dit(/2 dépôts précédents conservés/.test(resume||''), 'la case affiche « 2 dépôts précédents conservés »');
  const lignes = await p.locator('#depot-liste .depot-case:first-child .depot-avant li').allTextContents();
  dit(lignes.length === 2 && /livre-decembre/.test(lignes[0]) && /livre-novembre/.test(lignes[1]), 'liste des anciens : le plus récent en premier');

  await deposer('filiz', 'echeances.xlsx', 500);
  d = (await base())['depots/filiz'];
  dit(d.nom === 'echeances.xlsx' && Array.isArray(d.historique) && d.historique.length === 0, 'premier dépôt dans une case vide : historique vide');

  await deposer('classeur-remis', 'Balance-agee-clients-2026-06-30.xlsx', 700);
  m = await deposer('classeur-remis', 'Balance-agee-clients-2026-09-30.xlsx', 800);
  d = (await base())['depots/classeur-remis'];
  dit(d.va === 'depot-classeurs/remis/Balance-agee-clients-2026-09-30.xlsx'
    && d.historique.length === 1 && d.historique[0].va === 'depot-classeurs/remis/Balance-agee-clients-2026-06-30.xlsx',
    'balances remises : chacune rangée sous son nom, la précédente conservée');
  dit(!/attend la reconstruction/.test(m), 'balances remises : aucune reconstruction annoncée');

  const avant = JSON.stringify(await base());
  await p.setInputFiles('#dep-sellsy-factures', { name:'mauvais.xlsx', mimeType:'application/octet-stream', buffer:Buffer.alloc(10) });
  await p.waitForFunction(() => /rien n’a été déposé/.test(document.getElementById('depot-etat').textContent||''), null, { timeout:10000 });
  dit(JSON.stringify(await base()) === avant, 'mauvais type de fichier : rien n’est écrit');

  // Rechargée, la page relit le tout dans la base.
  await p.reload({ waitUntil:'load' });
  await p.waitForFunction(() => document.querySelectorAll('#depot-liste .depot-avant').length >= 2, null, { timeout:60000 });
  dit((await p.locator('#depot-liste .depot-avant').count()) === 2, 'après rechargement : les deux historiques sont toujours affichés');
  dit(erreurs.length === 0, 'aucune erreur de script dans la page' + (erreurs.length ? ' — ' + erreurs[0] : ''));
  await p.screenshot({ path: process.argv[2] || '/dev/null', clip: await p.locator('#depot-bloc').boundingBox().catch(()=>undefined) || undefined }).catch(()=>{});
  await b.close();
  console.log(rouges ? rouges + ' ÉCHEC(S)' : 'tout est vert');
  process.exit(rouges ? 1 : 0);
})().catch(e => { console.error('ÉCHEC', e); process.exit(1); });
