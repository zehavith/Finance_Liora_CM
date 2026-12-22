const DEBUT_CONSTRUCTION=Date.now();
const {ctx,X,ANC,NOUV,feuille,dser}=require('./socle.js');
const GL=ctx.LioraGrandLivre, R=ctx.LioraRules, SE=ctx.LioraSellsy, I=ctx.LioraIngest;
const RG=R.DEFAULT_ECHEANCE_RULES, fs=require('fs');

// LA DATE D'ARRÊTÉ DEMANDÉE, s'il y en a une : --arrete AAAA-MM-JJ.
// Sans elle, la balance s'arrête à la dernière écriture de son grand livre,
// ce qui reste le comportement normal.
const ARRETE_DEMANDE=(()=>{
  const a=process.argv.slice(2);
  let v=null;
  const i=a.indexOf('--arrete');
  if(i>=0) v=a[i+1];
  if(!v){ const eq=a.find(x=>/^--arrete=/.test(x)); if(eq) v=eq.split('=')[1]; }
  if(!v) return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v))
    throw new Error('--arrete attend une date AAAA-MM-JJ, reçu : '+v);
  const d=new Date(v+'T00:00:00');
  if(isNaN(d.getTime())) throw new Error('--arrete : date illisible : '+v);
  d.setHours(0,0,0,0);
  return d;
})();
// Les mandats de prélèvement, tirés de son export GoCardless. Sans eux,
// l'exception qu'elle a posée — « les GoCardless sont prioritaires, date
// d'échéance fin de formation » — ne se déclenchait sur aucune créance :
// la colonne de mandat est vide sur tout l'extrait Pennylane.
// Les factures que ses deux balances âgées remises aux commissaires
// connaissent. Elles ne servent qu'à une chose : savoir si l'absence d'un
// mandat de prélèvement sur une facture est un silence ou une décision.
let FACTURES_CLASSEURS=[];
try{
  FACTURES_CLASSEURS=JSON.parse(fs.readFileSync('depot-classeurs/classement-classeurs.json','utf8'))
    .map(x=>x.numero);
}catch(e){}
let MANDATS=[];
try{ MANDATS=JSON.parse(fs.readFileSync('mandats.json','utf8')); }catch(e){}
console.log('mandats GoCardless : '+MANDATS.length+' client'+(MANDATS.length>1?'s':'')
  +' · '+new Set(MANDATS.flatMap(m=>m.factures||[])).size+' numéros de facture');
// SANS CE FICHIER, LA PROVISION SE TROMPE DE DEUX CENT MILLE EUROS, EN SILENCE.
//
// Constaté le 14/12/2026 : « c'est le même artefact qui m'a donné cette
// balance âgée, tu dois pouvoir retourner sur la même provision ». Elle avait
// raison, et la cause n'était ni une règle ni le grand livre : mandats.json
// avait disparu du dossier. Le `try/catch` ci-dessus se rabattait sur zéro
// mandat, la ligne au-dessus écrivait « 0 client », et personne ne la lisait.
//
// L'exception qu'elle a posée — « les GoCardless sont prioritaires, date
// d'échéance fin de formation » — ne se déclenchait alors sur aucune créance.
// Les 811 créances concernées retombaient sur le barème de leur dispositif,
// qui pour le financement personnel est le DÉBUT de formation, un an plus
// tôt : elles glissaient dans les tranches lourdes. Leur reste dû était
// pourtant identique au centime — 475 453,79 € — et leur provision passait de
// 102 142 € à 304 583 € sur l'arrêté au 30/06/2026.
//
// Une colonne vide ne lève pas d'erreur. C'est la même panne muette que celle
// de l'instantané des liens, et elle mérite le même avertissement.
if(!MANDATS.length)
  console.log('  ATTENTION · aucun mandat de prélèvement GoCardless — mandats.json est '
    +'absent du dossier. L’exception « GoCardless : échéance à la fin de formation » ne '
    +'se déclenchera sur AUCUNE créance, et celles du financement personnel seront datées '
    +'de leur début de formation, un an plus tôt : la provision en sort surévaluée de '
    +'l’ordre de deux cent mille euros. Le refaire : node gocardless/mandats.js '
    +'<export.json> mandats.json');

// LE LIEN PENNYLANE DE CHAQUE FACTURE.
//
// Relevé hors de cette chaîne, par `node pennylane.js`, et gardé dans
// depot-pennylane/urls.json. On le lit ici comme les mandats : un instantané
// sur disque, jamais un appel. La page publiée, elle, n'appelle pas Pennylane —
// quelqu'un d'un autre espace comptable n'y aurait pas accès, et la page lui
// serait inutilisable. Le fichier absent n'est pas une erreur : la colonne
// sort vide et le tableau garde ses numéros sans lien.
let LIENS={};
try{ LIENS=(JSON.parse(fs.readFileSync('depot-pennylane/urls.json','utf8'))||{}).factures||{}; }catch(e){}
// Les libellés du grand livre écrivent parfois le numéro sans ses séparateurs
// — « FACT260414447 » pour « FACT-2604-14447 » — ou avec des espaces à la
// place des tirets. Cent quarante-six numéros sont dans ce cas. On rapproche
// donc aussi sur les seuls caractères alphanumériques : mêmes chiffres, même
// ordre, et c'est sans risque ici puisque les 22 866 numéros rendus par
// Pennylane ne produisent AUCUNE collision sous cette normalisation.
// Vingt-neuf numéros restent introuvables — « FACT-2506-101255 » a un chiffre
// de trop, « FACT-2604-1443 » un de moins : ce sont des coquilles de saisie,
// et on ne devine pas une facture, on la laisse sans lien.
// TROIS CLÉS SONT AMBIGUËS, ET ON LES ÉCARTE.
// « FA-550-4647 » et « # FA-550-4647 » se réduisent au même texte mais mènent
// à deux factures différentes. Choisir au hasard poserait un lien faux sans
// que rien ne le dise ; ne rien poser laisse un numéro nu, qui se voit. La
// correspondance exacte, elle, reste prioritaire : elle n'est jamais ambiguë.
// Et le relevé marque « ambigu » les numéros que PLUSIEURS factures Pennylane
// vivantes portent — on ne pose rien sur ceux-là non plus.
const normNum=s=>String(s).toUpperCase().replace(/[^A-Z0-9]/g,'');
const LIENS_NORM=new Map(); const ambigus=new Set();
for(const k of Object.keys(LIENS)){ const n=normNum(k), v=LIENS[k];
  if(v&&v.ambigu) continue;
  const vu=LIENS_NORM.get(n);
  if(vu && vu.url!==v.url){ ambigus.add(n); continue; }
  LIENS_NORM.set(n,v); }
for(const n of ambigus) LIENS_NORM.delete(n);
const lienPennylane=num=>{ if(!num) return '';
  const f=LIENS[num]||LIENS_NORM.get(normNum(num));
  return (f&&!f.ambigu&&f.url)||''; };
console.log('liens Pennylane : '+Object.keys(LIENS).length+' facture'
  +(Object.keys(LIENS).length>1?'s':'')+' dans l’instantané'
  +' · dont '+Object.values(LIENS).filter(f=>f&&f.via==='sellsy').length+' par le pont Zoho→Sellsy'
  +(ambigus.size?' · '+ambigus.size+' clé(s) ambiguë(s) écartée(s)':''));
const fr=d=>{ if(!d) return ''; const x=new Date(d);
  return String(x.getUTCDate()).padStart(2,'0')+'/'+String(x.getUTCMonth()+1).padStart(2,'0')+'/'+x.getUTCFullYear(); };
const ar=n=>n==null?'':Math.round(n*100)/100;

// L'INSTANTANÉ DES LIENS DOIT ÊTRE PLUS JEUNE QUE LE GRAND LIVRE.
//
// Le relevé Pennylane se fait hors de cette chaîne. Rien n'empêche donc de
// déposer un grand livre neuf et de reconstruire avec le cache de la veille :
// les factures émises entre-temps sortiraient sans lien, et RIEN ne le dirait
// — une colonne vide ne lève pas d'erreur, elle s'affiche. C'est exactement
// la panne muette que les contrôles d'âge des compléments et des paramètres
// existent pour empêcher, et celui-ci est le troisième de la même famille.
{
  const quand=f=>{ try{ return fs.statSync(f).mtime; }catch(e){ return null; } };
  const hms=d=>fr(d)+' à '+String(d.getHours()).padStart(2,'0')+'h'
    +String(d.getMinutes()).padStart(2,'0');
  const tL=quand('depot-pennylane/urls.json'), tG=quand(NOUV);
  const refaire='le relever : node pennylane.js --balayage puis node pennylane.js --alias';
  if(!tL)
    console.log('  ATTENTION · aucun instantané de liens Pennylane — les numéros de '
      +'facture s’afficheront nus. ' + refaire);
  else if(tG && tL<tG)
    console.log('  ATTENTION · l’instantané des liens ('+hms(tL)+') est ANTÉRIEUR au grand '
      +'livre déposé ('+hms(tG)+'). Les factures arrivées depuis n’auront aucun lien, et '
      +'rien d’autre ne le dira. ' + refaire);
}

// CE QU'ELLE RÈGLE DANS LA PAGE DOIT ARRIVER JUSQU'ICI.
//
// « Lorsque je modifie le barème, dispositif par dispositif, cela s'actualise
// quand ? » La page enregistre ses réglages dans sa base — le barème sous
// « echeance », les taux de provision sous « provision » — et les réaffiche
// ensuite. Mais la construction ne les lisait pas : elle repartait des valeurs
// écrites dans ce fichier. Le barème affiché à l'écran n'était donc pas celui
// qui avait daté les lignes juste à côté, et rien ne le disait.
//
// L'instantané se prend avec celui des compléments. On ne reprend QUE ce que
// la page permet de régler — la base et le délai de chaque dispositif, les
// taux de provision. Le reste, familles, fenêtres d'ancienneté, mots reconnus,
// reste écrit ici : un instantané ancien ramènerait une liste de dispositifs
// périmée.
let parametres=[];
try{ parametres=JSON.parse(fs.readFileSync('parametres.json','utf8')); }catch(e){}
const paramDit=id=>{ const d=parametres.find(p=>p&&p.id===id); return d?(d.data||d):null; };
{
  let quand=null;
  try{ quand=fs.statSync('parametres.json').mtime; }catch(e){}
  console.log('paramètres réglés dans la page : instantané du '
    +(quand?fr(quand):'(aucun)')+' · '+parametres.length+' réglage'
    +(parametres.length>1?'s':''));
  if(!quand || (Date.now()-+quand)>36*3600*1000)
    console.log('   ATTENTION : instantané absent ou de plus d’un jour. Réexportez la '
      +'collection « parametres » avant de livrer : ce qu’elle a réglé depuis serait ignoré.');
}

// LE BARÈME QU'ELLE A RÉGLÉ REMPLACE CELUI DU CODE.
//
// Dispositif par dispositif, et seulement sur les deux champs que la page
// laisse modifier : la base de l'échéance et le délai. Un dispositif que
// l'instantané ne connaît pas garde ce qui est écrit dans les règles.
{
  const p=paramDit('echeance');
  const pris=[];
  for(const r of ((p&&p.regles)||[])){
    if(!r||!r.dispositif) continue;
    const regle=RG.find(x=>x&&(x.label===r.dispositif||x.key===r.dispositif));
    if(!regle) continue;
    const g=regle.gl||regle;
    const base=String(r.base||'').trim(), j=Number(String(r.jours).trim());
    let change=false;
    if(base && base!==g.base){ g.base=base; change=true; }
    if(isFinite(j) && j!==Number(g.jours)){ g.jours=j; change=true; }
    if(change) pris.push(r.dispositif);
  }
  if(p) console.log('barème : réglé dans la page le '+(p.quand||'?')
    +(pris.length?' · repris ici pour '+pris.join(' · '):' · identique à celui du code'));
}

const lab=f=>f?R.getRule(f,RG).label:'À classer';
// Ses trois types de client, dictés le 16/10/2026. Tout ce qui n'en est pas un
// est rendu vide plutôt que publié : un quatrième type naîtrait sinon d'un
// dispositif que le référentiel n'a pas encore rattaché, et la colonne
// « À compléter » est faite pour ça.
const TROIS=new Set(['Étatique','Corporate','Financement personnel']);
const troisTypes=t=>TROIS.has(t)?t:'';

// ───────── sources ─────────
// La référence de classement : sa feuille « Copie de Grand livre -Clients  »
// — l'onglet 4 de son classeur, intact — réunie à l'impression PDF de cette
// même feuille, qui porte des lignes que l'onglet n'a pas. Les deux s'accordent
// sur leurs 367 comptes communs sans un seul désaccord.
//
// L'onglet 3, « Grand livre -Clients  Non lettr », est écarté : c'est une
// feuille de travail dont les colonnes de classement sont des valeurs collées
// à la main — zéro formule — que ses propres XLOOKUP, qui pointent vers
// l'onglet 4, contredisent sur deux comptes sur trois.
const REFERENCE='Reference-septembre.xlsx';
// LE CLASSEUR DE RÉFÉRENCE PEUT MANQUER, ET CELA NE DOIT PLUS TOUT ARRÊTER,
// 14/12/2026. Il a disparu deux fois avec le conteneur — le 12/11 et le 11/12 —
// et cette lecture, qui n'était pas gardée, arrêtait la construction à sa
// première ligne, avant le moindre calcul. Son absence est pourtant sans effet
// sur les chiffres : grandlivre.js rend la créance inchangée quand appris est
// absent, et la feuille « Appris de l'ancienne balance » sort alors vide.
const anc=fs.existsSync(REFERENCE)?feuille(REFERENCE,'Grand livre -Clients  Non lettr',1):{rows:[]};
if(!anc.rows.length) console.log('AVERTISSEMENT : '+REFERENCE+" est absent — rien d'appris de l'ancienne balance ; aucun chiffre n'en dépend.");
const luAnc=GL.lire(anc.rows,{rules:RG});

// ───────── CE QUE LES BALANCES ÂGÉES DÉJÀ PUBLIÉES ONT APPRIS ─────────
//
// « d'une balance agé à l'autre on doit pv garder les règles poser pour les
// clients, apprendre de cela », 14/12/2026.
//
// L'apprentissage existait déjà — par identifiant de tiers et par compte
// client, les deux clés qui ne bougent pas d'un arrêté à l'autre — mais il
// n'était nourri que par Reference-septembre.xlsx. Ce classeur a disparu deux
// fois avec le conteneur, et l'apprentissage devenait muet : 199 créances
// sortaient « à compléter » alors que ses propres balances portaient déjà
// leur type de financement.
//
// Les arrêtés, eux, ne peuvent pas disparaître : ils sont publiés avec la page.
// Ce sont donc eux la source, et le classeur de référence vient AVEC, pas
// au-dessus.
//
// EN CAS DE DÉSACCORD, RIEN N'EST TRANCHÉ ICI, 14/12/2026.
// « en cas de désaccord il faut pd ce que moi j'ai dit manuellement, si je n'ai
// rien dit il faut me demander. » Sa décision à la main passe donc devant, par
// la cascade qui la met déjà en premier ; et quand elle n'a rien dit, la clé
// n'enseigne RIEN et part dans la feuille « Désaccords à trancher », qui
// nomme les candidats et leur source. Aucune règle de priorité automatique
// entre les sources : une clé à lui soumettre vaut mieux qu'un arbitrage
// qu'elle n'a pas demandé.
const DOSSIER_ARRETES='art/arretes';
const voixTiers=new Map(), voixComptes=new Map();
const sourcesTiers=new Map(), sourcesComptes=new Map();
const voter=(carte,sources,cle,qualif,n,dou)=>{
  if(!cle||!qualif) return;
  const m=carte.get(cle)||new Map(); m.set(qualif,(m.get(qualif)||0)+n); carte.set(cle,m);
  const d=sources.get(cle)||new Map();
  const ou=d.get(qualif)||new Set(); ou.add(dou); d.set(qualif,ou); sources.set(cle,d);
};
// 1. les arrêtés publiés, du plus ancien au plus récent
const fichiersArretes=fs.existsSync(DOSSIER_ARRETES)
  ? fs.readdirSync(DOSSIER_ARRETES).filter(n=>/^balance-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort() : [];
for(const f of fichiersArretes){
  const d=JSON.parse(fs.readFileSync(DOSSIER_ARRETES+'/'+f,'utf8'));
  const ix={}; (d.cols||[]).forEach((c,i)=>ix[c]=i);
  const dico=d.dico||[];
  const V=(l,n)=>{ const i=ix[n]; if(i===undefined) return '';
    const x=l[i]; if(typeof x==='number') return dico[x]===undefined?'':String(dico[x]);
    return x==null?'':String(x); };
  const quand=f.slice(8,18);
  let pris=0;
  for(const l of (d.lignes||[])){
    const q=V(l,'Type de financement').trim();
    // LE LIBELLÉ, PAS LE CODE INTERNE, 14/12/2026. GL.A_CLASSER vaut
    // « __A_CLASSER__ » ; la page, elle, écrit « À classer ». Filtrée sur le
    // code, aucune ligne non classée n'était écartée : elles votaient comme un
    // type de financement à part entière et cassaient l'unanimité de 782 clés,
    // dont presque toutes n'avaient en réalité aucun désaccord.
    if(!q||q===GL.A_CLASSER||q==='À classer'||!R.detectFinancement(q,RG)) continue;
    voter(voixTiers,sourcesTiers,V(l,'Identifiant du tiers').trim(),q,1,'arrêté du '+quand);
    voter(voixComptes,sourcesComptes,V(l,'N° de compte').trim(),q,1,'arrêté du '+quand);
    pris++;
  }
  console.log('  appris de l’arrêté du '+quand+' : '+pris+' lignes déjà classées');
}
// 2. le classeur de référence, s'il est là : une voix de plus, pas un arbitre
for(const [k,v] of Object.entries(luAnc.apprisTiers||{}))
  voter(voixTiers,sourcesTiers,k,v.qualif,v.nb||1,'classeur de référence');
for(const [k,v] of Object.entries(luAnc.apprisComptes||{}))
  voter(voixComptes,sourcesComptes,k,v.qualif,v.nb||1,'classeur de référence');
// 3. sa règle d'unanimité, celle du code, appliquée à l'union des voix
const apprisTiers=GL.unanimes(voixTiers,RG), apprisComptes=GL.unanimes(voixComptes,RG);

// ───────── CE QU'ELLE A TRANCHÉ À LA MAIN SUR UN CLIENT ─────────
//
// « en cas de désaccord il faut pd ce que moi j'ai dit manuellement », le
// 14/12/2026. Un compte ou un tiers dont les balances publiées portent deux
// dispositifs n'enseigne rien, et ses lignes sans facture partent
// « à compléter » : c'est le cas qu'elle vient de trancher pour quatre
// clients — « safran c tjrs du b2B », « Orange SA — CSPCF ici c du B2B »,
// « google B2B, R benaim B2C entreprise ».
//
// Sa décision ne vote pas : elle REMPLACE le vote. Elle passe donc devant
// l'unanimité, devant la facturation et devant ce que ses propres arrêtés
// portaient — c'est le sens de « ce que moi j'ai dit manuellement ». Elle
// reste moins précise qu'un complément posé sur UNE ligne dans la page :
// celui-là passe après, et gagne.
let decisions=[];
try{ decisions=JSON.parse(fs.readFileSync('decisions.json','utf8')); }catch(e){}
const DECISIONS_T=new Map(), DECISIONS_C=new Map();
for(const d of decisions){
  if(!d||!d.cle||!d.dispositif) continue;
  const v={qualif:d.dispositif, nb:0, part:1, main:true, quand:d.quand||'', client:d.client||''};
  if(d.quoi==='tiers'){ DECISIONS_T.set(String(d.cle).trim(),v); apprisTiers[String(d.cle).trim()]=v; }
  else if(d.quoi==='compte'){ DECISIONS_C.set(String(d.cle).trim(),v); apprisComptes[String(d.cle).trim()]=v; }
}
if(decisions.length) console.log('décisions prises à la main sur un client : '+decisions.length
  +' ('+[...new Set(decisions.map(d=>d.client||d.cle))].join(', ')+')');
// 4. et ce qu'elle refuse d'apprendre devient une question pour elle
const DESACCORDS=[];
for(const [quoi,carte,retenu,sources] of [
    ['identifiant du tiers',voixTiers,apprisTiers,sourcesTiers],
    ['compte',voixComptes,apprisComptes,sourcesComptes]]){
  for(const [cle,m] of carte){
    if(retenu[cle]) continue;
    const cand=[...m.entries()].sort((a,b)=>b[1]-a[1]);
    if(cand.length<2) continue;   // une seule réponse écartée autrement : rien à trancher
    // UN DÉSACCORD N'EST PAS UNE ERREUR, 14/12/2026.
    // « s'il y a des desaccord sur stellantis, edf, c normal, prq il y a des
    // fact B2B et B2C entreprise pour ces 2 entreprises. » Un gros client a
    // réellement les deux, et il n'y a rien à trancher tant que chacune de ses
    // factures se classe toute seule. Le tri se fait donc plus bas, au moment
    // d'écrire la feuille : ne lui sont soumises que les clés qui laissent
    // vraiment une créance sans type de financement.
    DESACCORDS.push({quoi, cle, candidats:cand.map(([q,n])=>({qualif:q, lignes:n,
      ou:[...((sources.get(cle)||new Map()).get(q)||new Set())].sort().join(', ')}))});
  }
}
console.log('appris des balances publiées : '+Object.keys(apprisTiers).length+' tiers et '
  +Object.keys(apprisComptes).length+' comptes enseignent leur type de financement à l’unanimité'
  +' · '+DESACCORDS.length+' clé(s) en désaccord, laissées à trancher');
const appris={
  factures:Object.fromEntries(Object.entries(GL.referentielDepuis(luAnc.lignes,RG)).map(([k,v])=>[k,v.fin])),
  tiers:apprisTiers, comptes:apprisComptes };
// La facturation, dans ses exports frais : celui de son classeur s'arrêtait à
// FACT-2609-15986, et 229 des 230 factures de septembre du grand livre lui
// étaient postérieures. Les avoirs viennent avec, ils portent eux aussi un type
// de client.
const csv=f=>ctx.Papa.parse(fs.readFileSync(f,'utf8'),{header:true,skipEmptyLines:true,delimiter:';'}).data;
// L'ANCIEN CLASSEUR PEUT MANQUER, ET CE QU'IL COÛTE EST MESURÉ, 14/12/2026.
//
// Il repartait avec chaque conteneur recyclé — le 12/11 et le 11/12 — et la
// lecture tombait sur un ENOENT muet. Le 14/12 il a d'abord été rendu
// obligatoire, au motif que son absence rendrait la balance fausse. C'était
// dit sans l'avoir mesuré ; mesuré, c'est faux, et voici les trois chiffres,
// pris sur ses propres dépôts du 14/12 :
//
//   — sa facturation Zoho, d'avant Sellsy : l'export Sellsy du jour couvre
//     8 195 des 8 196 créances antérieures à FACT-2609-15986, les date à 8 144
//     et leur donne un type de client à 8 195. La seule qu'il couvrait seul est
//     FACT-2411-06951 (CAISSE DES DÉPÔTS, 2 490,00 €).
//   — ses avoirs Zoho « CN-… » : AUCUN n'est au grand livre.
//   — ses dossiers Filiz : là est le seul vrai manque, et il a fondu quand elle
//     a déposé un export frais du financeur le 14/12 à 14h03. Celui du 12/11
//     laissait 264 créances d'alternance sans dates de contrat (171 non
//     soldées, 369 086,09 €) ; celui du 14/12 en date 125 de plus et n'en
//     laisse que 149, dont 72 non soldées pour 168 471,36 € — 0,75 % de
//     l'encours. Trois factures que seul l'export du 12/11 datait sont
//     perdues au passage : FCT-FILIZ-DST-2026-675, -679 et -57.
//
// Sans lui, ces 171 créances n'ont donc pas une mauvaise échéance : elles n'en
// ont pas, et sortent « à compléter », ce qui est précisément la règle. Une
// balance qui le dit vaut mieux qu'une construction qui ne part pas.
const AVEC_ANC=fs.existsSync(ANC);
if(!AVEC_ANC) console.log('AVERTISSEMENT : '+ANC+" est absent — ce classeur n'a pas de case sur la"
  +" page ; seules ses factures Zoho se déposent, case « Facturation Zoho — factures ». Mesuré le 14/12/2026, son absence laisse"
  +" 149 créances d'alternance sans dates de contrat (72 non soldées, 168 471,36 €,"
  +" 0,75 % de l'encours, mesuré sur l'export du financeur du 14/12), qui sortiront"
  +" « à compléter », et prive FACT-2411-06951"
  +" de sa facturation. Le reste est couvert par les exports du jour.");
const zo=AVEC_ANC?feuille(ANC,'BdD Zoho - Toutes les factures ',0):{rows:[]};
// LES FACTURES ZOHO DÉPOSÉES SUR LA PAGE.
//
// « Ajoute l'import des factures zoho sur l'appli », 22/12/2026.
//
// Zoho n'émet plus de factures, mais les siennes vivent encore au grand
// livre sous des numéros « FA-… », et l'ancien classeur qui les portait n'a
// pas de case : il repartait avec chaque conteneur. La page a désormais une
// case « Facturation Zoho — factures », et les fichiers qu'on y dépose
// arrivent ici, dans depot-zoho/ — des .xlsx ou des .csv, tels que Zoho les
// exporte. PLUSIEURS FICHIERS SE COMPLÈTENT : Zoho plafonne un export à
// 10 000 lignes, et elle en a remis trois le 22/12/2026 — la liste des
// factures jusqu'au 25/10/2023, et deux exports détaillés de 2023. Tous les
// fichiers du dossier sont lus, dans l'ordre de leur nom. Dans un classeur à
// plusieurs onglets, c'est l'onglet des factures qui est lu, sinon le
// premier.
//
// CE FICHIER NE FAIT QUE COMBLER, ET IL NE DATE QUE. Il est lu APRÈS l'export
// Sellsy et après l'ancien classeur : une facture que l'un des deux décrit
// déjà garde la description qu'elle avait. Et il n'apporte que des DATES —
// début et fin de formation, date de facture. Son type de client n'est pas
// repris.
//
// Mesuré le 22/12/2026 avec son export Zoho du 02/09 (9 958 factures), sur
// les arrêtés du 30/06 et du 30/11 refaits à part :
//   — type de client repris : 1 279 écritures changent de type (des factures
//     « FA-771 » de la Caisse des Dépôts passent de CPF à Financement
//     personnel, parce que Zoho les dit « B2C »), une créance classée par
//     ses classeurs retombe « À classer », et le montant à provisionner du
//     30/06 bouge. Ce qu'elle a déjà rangé fait foi : ce n'est pas repris.
//   — dates seules : le 30/06 est identique au publié, cellule pour cellule ;
//     au 30/11 une seule écriture change, une facture qui n'avait aucune
//     date et que Zoho date.
//
// Rien de déposé : rien ne change, la construction est celle d'avant.
const ZOHO_DEPOSES=fs.existsSync('depot-zoho')
  ? fs.readdirSync('depot-zoho').filter(n=>/\.(xlsx|csv)$/i.test(n) && !/^[~.]/.test(n)).sort().map(n=>'depot-zoho/'+n)
  : [];
// UNE COLONNE VIDE N'EST PAS UNE COLONNE. L'export détaillé de Zoho porte
// 141 colonnes, dont « Date d’émission », toujours vide, à côté de
// « Invoice Date », toujours remplie : lue telle quelle, la première prenait
// la place de la date de facture et aucune facture n'était datée. Les
// colonnes sans aucune valeur sont donc retirées avant la lecture.
const sansColonnesVides=rows=>{
  if(!rows.length) return rows;
  const pleines=Object.keys(rows[0]).filter(c=>rows.some(r=>r[c]!=null && String(r[c]).trim()!==''));
  return rows.map(r=>{ const o={}; for(const c of pleines) o[c]=r[c]; return o; });
};
function lireZohoDepose(f){ return sansColonnesVides(lireZohoBrut(f)); }
function lireZohoBrut(f){
  if(/\.csv$/i.test(f)){
    // Un .csv enregistré par un tableur n'est pas toujours en UTF-8 : lu de
    // travers, « Début de formation » ne se reconnaîtrait plus, en silence.
    const octets=fs.readFileSync(f);
    let t=octets.toString('utf8'); if(t.includes('\uFFFD')) t=octets.toString('latin1');
    return ctx.Papa.parse(t.replace(/^\uFEFF/,''),{header:true,skipEmptyLines:true}).data;
  }
  // Les classeurs de Zoho annoncent des tailles à zéro dans leur archive : la
  // lecture s'en accommode mais le dit quarante fois. On la laisse lire en
  // silence — le compte des factures lues, lui, est affiché juste après.
  const dire=console.error; console.error=()=>{};
  try{
    const noms=X.read(new Uint8Array(fs.readFileSync(f)),{type:'array',bookSheets:true}).SheetNames;
    const nom=noms.find(n=>/zoho/i.test(n) && /factures/i.test(n) && !/avoir/i.test(n))||noms[0];
    return feuille(f,nom,0).rows;
  } finally { console.error=dire; }
}
const zoDepose=ZOHO_DEPOSES.length?{lignes:[]}:null;
for(const f of ZOHO_DEPOSES){
  const l=SE.lireExport(lireZohoDepose(f)).lignes||[];
  console.log('   '+f+' : '+l.length+' factures lues');
  if(!l.length) console.log('AVERTISSEMENT : '+f+' ne se lit pas — aucune colonne de numéro de facture'
    +' reconnue dans sa première ligne. Il est ignoré.');
  zoDepose.lignes=zoDepose.lignes.concat(l);
}
if(zoDepose){
  // Les dates, et rien qui classe : ni type de client, ni mention d'alternance,
  // ni champ de financement, ni colonne libre.
  zoDepose.lignes=(zoDepose.lignes||[]).map(x=>Object.assign({},x,
    {typeClient:'', alternance:false, alternanceTexte:'', financementPersonnalise:'', champs:{}}));
  const l=zoDepose.lignes;
  const distinctes=new Set(l.map(x=>x.cle));
  console.log('factures Zoho déposées ('+ZOHO_DEPOSES.length+' fichier'+(ZOHO_DEPOSES.length>1?'s':'')+') : '
    +distinctes.size+' factures distinctes · '
    +new Set(l.filter(x=>x.dateDebutService||x.dateFinService).map(x=>x.cle)).size+' avec leurs dates de formation'
    +' · le type de client des fichiers n’est pas repris');
  if(l.length && !l.some(x=>x.dateDebutService||x.dateFinService)) console.log('AVERTISSEMENT : les fichiers Zoho'
    +' déposés ne portent aucune date de formation reconnue (colonnes « Début de formation » / « Fin de'
    +' formation ») — ils ne dateront aucune facture.');
}
const sellsy=(SE.lireExport(csv('depot-sellsy/sellsy.csv')).lignes||[])
  .concat(SE.lireExport(csv('depot-sellsy/avoirs.csv')).lignes||[])
  .concat(SE.lireExport(zo.rows).lignes||[])
  .concat(zoDepose?(zoDepose.lignes||[]):[]);
console.log('facturation : '+sellsy.length+' lignes (factures + avoirs + Zoho)');
// Les dossiers du financeur, dans leur export du 13/10/2026 : 4 662 lignes
// contre 3 006 au classeur, et 518 numéros de facture de plus. Ce sont les
// seules dates de formation de l'alternance — Sellsy ne les porte pas.
// L'export du 13/10 d'abord — 2 334 factures datées contre 1 827 — puis celui
// du classeur, qui connaît seul onze dossiers de plus.
const fi={rows: feuille('depot-ech/echeances.xlsx','Échéances',0).rows
  .concat(AVEC_ANC?feuille(ANC,'BdD Filiz - Facture Alternance',0).rows:[])};
// Le fichier du financeur a UNE LIGNE PAR ÉCHÉANCE, pas par facture : 4 662
// lignes pour 2 334 factures. Garder la première ligne rencontrée revenait à
// tirer au sort laquelle des échéances datait la facture — et sur 151 d'entre
// elles la première ne portait pas de date de facturation. On consolide donc :
// le contrat commence au plus tôt, finit au plus tard, et la facturation est la
// première date réellement renseignée.
// Dix cellules « NUMERO FACTURE » du financeur en portent DEUX, séparés par
// une virgule : une ligne d'échéance qui vaut pour deux factures. Lues d'un
// bloc, elles ne désignaient aucune des deux, et neuf factures perdaient leurs
// dates. On ne devine rien — on lit ce que le fichier écrit déjà.
const numerosDeLaCellule=v=>String(v||'').split(/[,;]/).map(x=>x.trim()).filter(Boolean);
const parFacture=new Map();
for(const r of fi.rows){
  const d=dser(r['DATE DEBUT CONTRAT']), f=dser(r['DATE FIN CONTRAT']), fa=dser(r['DATE FACTURATION']);
  if(!d&&!f&&!fa) continue;
  for(const num of numerosDeLaCellule(r['NUMERO FACTURE'])){
    const cle=I.factureKey(num); if(!cle) continue;
    const e=parFacture.get(cle)||{cle,numero:num,dateDebutFormation:null,dateFinFormation:null,dateFacture:null};
    if(d&&(!e.dateDebutFormation||d<e.dateDebutFormation)) e.dateDebutFormation=d;
    if(f&&(!e.dateFinFormation||f>e.dateFinFormation)) e.dateFinFormation=f;
    if(fa&&!e.dateFacture) e.dateFacture=fa;
    parFacture.set(cle,e); } }
const factFiliz=[...parFacture.values()];
console.log('dossiers du financeur : '+fi.rows.length+' lignes → '+factFiliz.length+' factures consolidées');

// Les dates de formation que SA balance de septembre porte et que ni Sellsy ni
// Zoho ne connaissent : 194 factures d'alternance « FCT-FILIZ-… ». Elles ne
// viennent qu'en dernier, après Sellsy, et ne remplissent que les vides — une
// date de formation est un fait sur la formation, c'est la règle du dispositif
// qui décide ensuite de l'échéance.
const datesSeptembre=[];
for(const [cle,d] of (luAnc.datesParNumero||new Map())){
  if(!d.debut&&!d.fin&&!d.facture) continue;
  datesSeptembre.push({cle, numero:cle, dateDebutFormation:d.debut||null,
    dateFinFormation:d.fin||null, dateFacture:d.facture||null});
}
console.log('dates de formation reprises de septembre : '+datesSeptembre.length+' factures');

// ───────── les dates d'un avoir ─────────
// Un avoir n'a pas de formation à lui : il annule une facture, et c'est CETTE
// facture qui porte les dates. Laquelle ? Celle que SON PROPRE enregistrement
// nomme — la colonne « Facture parente » de l'export d'avoirs — et aucune
// autre. « Pour les date d'echeance il faut etre précis et ne récup que les
// infos de la ligne », 20/10/2026.
//
// Sans ce chemin, un avoir prenait les dates de la première facture venue de
// son lettrage, ou, quand le lot n'en contenait aucune, tombait sur l'échéance
// de repli : AVR-2509-01956 se datait au 05/09/2025, sa date d'enregistrement,
// alors que la facture qu'il annule — FACT-2505-09504 — commence le 03/06/2025.
const parNumeroFacturation=new Map();
for(const l of sellsy) if(l.cle && !parNumeroFacturation.has(l.cle)) parNumeroFacturation.set(l.cle,l);
const datesAvoirs=[];
for(const l of sellsy){
  const p=l.champs && l.champs['Facture parente']; if(!p || !l.cle) continue;
  const mere=parNumeroFacturation.get(I.factureKey(p)); if(!mere) continue;
  // La facture annulée n'a pas toujours de dates de formation : sur neuf
  // avoirs (45 346,00 €) elle n'en porte aucune, et l'avoir retombait sur sa
  // propre date d'enregistrement — celle du jour où la comptable l'a saisi.
  // « Les avoirs ont tt leurs info ds l'export sellsy des avoir », 21/10/2026 :
  // cet export donne au moins la DATE de la facture parente, et c'est avec
  // elle que l'avoir doit vieillir.
  if(!mere.dateDebutService && !mere.dateFinService && !mere.dateFacture) continue;
  datesAvoirs.push({cle:l.cle, numero:l.numero, parente:mere.numero,
    dateDebutFormation:mere.dateDebutService||null,
    dateFinFormation:mere.dateFinService||null,
    dateFacture:mere.dateFacture||null});
}
// Les avoirs Zoho — « CN-… » — ne passent pas par Sellsy : leur facture
// annulée se lit dans l'onglet « BdD Zoho -Avoir Zoho » de son classeur, que
// la balance ne lisait pas. 82 écritures du grand livre en portent le numéro,
// 81 tombaient sur le repli. Même règle que pour les AVR- : l'avoir prend les
// dates de la facture qu'il annule, et d'aucune autre.
for(const r of (AVEC_ANC?feuille(ANC,'BdD Zoho -Avoir Zoho',0).rows:[])){
  const n=String(r['Facture d’avoir#']||'').trim(), p=String(r['N° de facture']||'').trim();
  if(!n||!p) continue;
  const cle=I.factureKey(n); if(!cle) continue;
  const mere=parNumeroFacturation.get(I.factureKey(p)); if(!mere) continue;
  if(!mere.dateDebutService && !mere.dateFinService && !mere.dateFacture) continue;
  datesAvoirs.push({cle, numero:n, parente:mere.numero,
    dateDebutFormation:mere.dateDebutService||null,
    dateFinFormation:mere.dateFinService||null,
    dateFacture:mere.dateFacture||null});
}
console.log('avoirs datés par la facture qu’ils annulent : '+datesAvoirs.length);

// Certaines factures n'ont pas de « Début de service » ni de « Fin de service »
// chez Sellsy, mais écrivent les dates en toutes lettres dans leur objet :
// « Apprenant : Fabrice Charraud — Dates de formation : 07/01/2025 au
// 24/11/2025 ». C'est le document lui-même qui le dit : la facture a bien ses
// dates, et le barème peut s'appliquer au lieu du repli. FACT-2501-07881,
// 5 192 €, se datait sur la dernière date de son libellé.
const DATES_OBJET=/dates?\s+de\s+formation\s*:?\s*(?:du\s*)?(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})\s*(?:au|jusqu’au|jusqu'au|à|-|–)\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})/i;
const datesObjet=[];
for(const l of sellsy){
  if(!l.cle || l.dateDebutService || l.dateFinService) continue;
  const m=DATES_OBJET.exec((l.champs&&l.champs['Objet'])||''); if(!m) continue;
  const d=R.parseDate(m[1]), f=R.parseDate(m[2]); if(!d&&!f) continue;
  datesObjet.push({cle:l.cle, numero:l.numero, dateDebutFormation:d||null,
    dateFinFormation:f||null, dateFacture:null, objet:true});
}
console.log('factures datées par leur objet : '+datesObjet.length);

// ───────── les dates que portent les classeurs déjà remis ─────────
//
// « nan je peux pas déposé, recup de ce que je t'ai déjà déposé », 14/12/2026.
//
// L'ancien grand livre — Zoho et Filiz — n'est plus déposable. Or c'est lui
// qui portait les dates de formation des factures à l'ancienne numérotation :
// « FA- », « DV- », « CN- », « FCT-FILIZ- ». Sans elles, le barème du
// dispositif ne peut pas appliquer son délai, et la créance retombe au repli,
// datée d'une date brute sans délai : elle vieillit d'un à deux mois, franchit
// une borne, et se trouve surprovisionnée. Mesuré sur l'arrêté du 30/06 :
// 2 656 créances au repli portent cette numérotation.
//
// Les deux balances âgées remises aux commissaires aux comptes — celle du
// 30/06/2026 et celle du 30/09/2026 — portent ces dates, colonnes « Date de
// début de formation », « Date de fin de formation » et « Date de facture
// (facturation) ». Elles sont reprises ici : 14 303 factures, dont 14 235
// avec une fin de formation, et AUCUN désaccord entre les deux classeurs sur
// une seule date — ce qui est la meilleure preuve qu'elles disent la même
// chose que leur source.
//
// Elles ne remplacent rien. Cette liste est concaténée EN DERNIER, et la
// cascade de grandlivre.js ne retient une date de ce canal que si ni
// l'extrait, ni Sellsy, ni le financeur n'en portent une : elle ne comble que
// les vides, exactement comme la règle d'apprentissage des balances publiées.
const datesClasseurs=[];
try{
  for(const f of JSON.parse(fs.readFileSync('depot-classeurs/dates-classeurs.json','utf8'))){
    const cle=I.factureKey(f.numero); if(!cle) continue;
    const d=R.parseDate(f.dateDebutFormation), fi=R.parseDate(f.dateFinFormation),
          fa=R.parseDate(f.dateFacture);
    if(!d&&!fi&&!fa) continue;
    datesClasseurs.push({cle, numero:f.numero, dateDebutFormation:d||null,
      dateFinFormation:fi||null, dateFacture:fa||null, classeur:true});
  }
}catch(e){}
if(datesClasseurs.length)
  console.log('dates reprises des classeurs remis aux CAC : '+datesClasseurs.length+' factures');
else
  console.log('AVERTISSEMENT : depot-classeurs/dates-classeurs.json est absent — les factures '
    +'à l’ancienne numérotation resteront datées par repli, donc surprovisionnées. Le refaire : '
    +'python3 -I lecteurs/moissonner.py depot-classeurs/dates-classeurs.json <classeur…>');

const DATES=factFiliz.concat(datesSeptembre).concat(datesAvoirs).concat(datesObjet)
  .concat(datesClasseurs);
// De quoi écrire, sur la ligne, QUELLE facture lui a prêté ses dates.
const parenteDeLAvoir=new Map(datesAvoirs.map(a=>[a.cle,a.parente]));
// ET LA MÊME CORRESPONDANCE, SANS LA CONDITION DES DATES.
//
// Celle du dessus sert à dater : elle écarte les avoirs dont la facture
// annulée ne porte aucune date, puisqu'il n'y aurait rien à leur emprunter.
// Le rapprochement, lui, n'a que faire des dates — la parente est la parente.
// Reprendre la carte du dessus aurait laissé de côté les avoirs dont la
// parente n'est pas datée, c'est-à-dire précisément les plus anciens.
const parenteExport=new Map();
for(const l of sellsy){
  const p=l.champs && l.champs['Facture parente'];
  if(p && l.cle && !parenteExport.has(l.cle)) parenteExport.set(l.cle,String(p).trim());
}
for(const r of (AVEC_ANC?feuille(ANC,'BdD Zoho -Avoir Zoho',0).rows:[])){
  const n=String(r['Facture d’avoir#']||'').trim(), p=String(r['N° de facture']||'').trim();
  if(!n||!p) continue;
  const cle=I.factureKey(n); if(cle && !parenteExport.has(cle)) parenteExport.set(cle,p);
}
console.log('avoirs dont l’export nomme la facture annulée : '+parenteExport.size);
// Et ce que cette facture parente porte : la ligne de l'avoir doit pouvoir
// dire QUELLE date elle lui a prise, et d'où.
const datesDeLaParente=new Map(datesAvoirs.map(a=>[a.cle,a]));

// ───────── les numéros abîmés ─────────
//
// « Tu peux réparer ce genre de num ? », 20/10/2026, à propos de
// « FCAT-2507-10687 » et « FACT 2010 06145 ». Sa règle du 20/10 pose le
// principe : « FA_550_3161 correspond à FA-550-3161 » — la graphie ne
// distingue pas deux factures. On l'étend à UN SEUL cas : l'orthographe du
// préfixe, à chiffres rigoureusement identiques — FCAT pour FACT, FACT-FILIZ
// pour FCT-FILIZ.
//
// Les zéros de tête avaient été ajoutés, puis retirés le 21/10/2026 :
// « FA-TRAN-0000016 ça il ne faut pas le modifier, c'est un num de fact qui
// existe ». FA-TRAN-0000016 et FA-TRAN-0016 sont DEUX factures. Un zéro n'est
// pas de la ponctuation : il fait partie du numéro.
//
// Et une réparation n'est retenue que si elle désigne UNE SEULE facture
// connue. Deux candidates, on ne répare pas : « ce n'est pas parce que c'est
// le même client que c'est la même facture ».
//
// Ce qui est refusé, et qui paraissait tentant : la même suite de chiffres
// sous un autre préfixe (FA-AIF-0000078 et FA-REG-0000078 sont deux factures,
// 18 couples fautifs), un chiffre substitué (FA-550-1647 et FA-550-2647
// existent toutes les deux), et « le voisin est sur le même compte » — 665
// des numéros inconnus vivent sur un compte collectif de plus de 600 numéros.
const CONNUS=new Map();
{ const pose=n=>{const k=I.factureKey(n); if(k&&!CONNUS.has(k)) CONNUS.set(k,String(n).trim());};
  for(const l of sellsy) pose(l.numero);
  for(const r of (AVEC_ANC?feuille(ANC,'BdD Zoho -Avoir Zoho',0).rows:[])) pose(r['Facture d’avoir#']);
  for(const r of fi.rows) for(const n of numerosDeLaCellule(r['NUMERO FACTURE'])) pose(n); }
const nouv=feuille(NOUV,'Grand livre - Clients',0);

// ══════════════════════════════════════════════
//  UNE BALANCE À UNE DATE PASSÉE
// ══════════════════════════════════════════════
//
// « j'aimerais pv télécharger une balance âgée à date », 27/10/2026.
//
// ARRÊTER N'EST PAS FILTRER. Masquer les écritures postérieures laisserait le
// reste dû tel qu'il a été calculé aujourd'hui : l'imputation des règlements
// aux factures — lettrage, rapprochement, répartition au prorata — a été
// faite avec les paiements d'octobre sous les yeux. On obtiendrait une
// balance qui ressemble au 30 septembre sans en être une, et qui ne se
// justifierait devant personne.
//
// On coupe donc le grand livre à la date demandée et l'on refait TOUT : une
// facture réglée le 15 octobre redevient due, son ancienneté se compte au 30
// septembre, et son règlement n'existe pas encore. C'est exactement ce que la
// chaîne aurait produit ce jour-là.
// SE METTRE VRAIMENT AU JOUR DE L'ARRÊTÉ, option COMME_AU_JOUR=1.
//
// « si un élément n'était pas pointé le 30/06, tu dois rendre la balance avec
// la ligne non pointé », et « lorsque tu sors la balance âgée du 30 juin tu
// dois faire comme si on était le 30/06 », 14/12/2026.
//
// Écarter les écritures postérieures ne suffit pas : l'export porte le
// lettrage d'AUJOURD'HUI et la facturation d'AUJOURD'HUI. Deux anachronismes
// restent donc dans un arrêté.
//
//  1. LE LETTRAGE. Pennylane n'exporte aucune date de lettrage. Le seul fait
//     vérifiable est la date des écritures du lot : un lot qui contient une
//     écriture postérieure à l'arrêté ne pouvait pas être pointé ce jour-là,
//     puisque cette écriture n'existait pas. Ses écritures retenues sont donc
//     rendues NON LETTRÉES. Mesuré au 30/06/2026 : 1 324 lots, dont 932 ne
//     retiennent qu'une écriture — le lettrage n'y groupe rien.
//
//  2. LA FACTURATION. Une facture émise après l'arrêté n'existait pas non
//     plus. Elle est écartée de l'index Sellsy, ce qui règle du même coup les
//     réémissions : Obami-n'galou Gisèle a trois factures pour un seul numéro
//     Zoho, et seule celle du 31/01/2024 existait au 30/06/2026.
//
// Ce qu'aucune des deux n'attrape : un lettrage DÉFAIT depuis. L'export ne
// garde aucune trace d'un lot démonté.
const COMME_AU_JOUR=process.env.COMME_AU_JOUR==='1';
if(ARRETE_DEMANDE && COMME_AU_JOUR){
  const cD=(nouv.entetes||[]).find(h=>R.norm(h)==='date') || 'Date';
  const cL=(nouv.entetes||[]).find(h=>R.norm(h)==='let') || 'Let.';
  const cC=(nouv.entetes||[]).find(h=>R.norm(h)==='n de compte') || 'N° de compte';
  const apres=new Set(); const retenues=new Map();
  for(const r of nouv.rows){
    const l=String(r[cL]||'').trim(); if(!l) continue;
    const k=String(r[cC]||'').trim()+'|'+l, v=R.parseDate(r[cD]);
    if(v && v>ARRETE_DEMANDE) apres.add(k);
    else retenues.set(k,(retenues.get(k)||0)+1);
  }
  let lots=0, lignes=0;
  for(const r of nouv.rows){
    const l=String(r[cL]||'').trim(); if(!l) continue;
    const k=String(r[cC]||'').trim()+'|'+l; if(!apres.has(k)) continue;
    const v=R.parseDate(r[cD]); if(v && v>ARRETE_DEMANDE) continue;
    r[cL]=''; lignes++;
  }
  for(const k of apres) if(retenues.has(k)) lots++;
  console.log('comme au jour · lettrage : '+lots+' lot(s) contenaient une écriture postérieure à '
    +fr(ARRETE_DEMANDE)+' — '+lignes+' écriture(s) retenue(s) rendue(s) non lettrées');
  let ote=0;
  for(let i=sellsy.length-1;i>=0;i--){
    const d=sellsy[i].dateFacture;
    if(d && d>ARRETE_DEMANDE){ sellsy.splice(i,1); ote++; }
  }
  console.log('comme au jour · facturation : '+ote+' facture(s) Sellsy émise(s) après '
    +fr(ARRETE_DEMANDE)+' écartée(s) de l’index');
}
// UN LOT QUI NE RETIENT QU’UN CRÉDIT FACE À RIEN N’ÉTAIT PAS POINTÉ.
//
// « si un élément n'était pas pointé le 30/06, tu dois rendre la balance avec
// la ligne non pointé », 14/12/2026. La règle générale COMME_AU_JOUR défait
// 1 324 lots au 30/06 et s'éloigne de 6 831 € du classeur remis : beaucoup de
// ces lots étaient bel et bien pointés en juillet, quand il a été sorti. Ici
// on ne défait que le cas certain : après la coupe à la date d'arrêté, le lot
// ne retient que des crédits, sans la moindre contrepartie au débit, et sa
// contrepartie est postérieure à l'arrêté. Un comptable ne lettre pas un
// règlement contre rien : le lettrage a donc été posé plus tard.
//
// Mesuré au 30/06/2026 sur le compte 4110MBOB00100 : le lot B ne retient que
// le règlement de 200 € du 06/01/2026, sa contrepartie est datée du
// 18/11/2026. Rendu non lettré, ce règlement rejoint la facture
// FACT-2606-15408, elle-même non lettrée — +200 − 200 = 0, exactement la
// créance de son classeur remis aux commissaires.
const LOT_CREDIT_SEUL=process.env.LOT_CREDIT_SEUL==='1';
if(ARRETE_DEMANDE && LOT_CREDIT_SEUL && !COMME_AU_JOUR){
  const cD=(nouv.entetes||[]).find(h=>R.norm(h)==='date') || 'Date';
  const cL=(nouv.entetes||[]).find(h=>R.norm(h)==='let') || 'Let.';
  const cC=(nouv.entetes||[]).find(h=>R.norm(h)==='n de compte') || 'N° de compte';
  const cDb=(nouv.entetes||[]).find(h=>R.norm(h)==='debit') || 'Débit';
  const cCr=(nouv.entetes||[]).find(h=>R.norm(h)==='credit') || 'Crédit';
  const nb=x=>{ const v=parseFloat(String(x==null?'':x).replace(/\s/g,'').replace(',','.')); return isFinite(v)?v:0; };
  const etat=new Map();
  for(const r of nouv.rows){
    const l=String(r[cL]||'').trim(); if(!l) continue;
    const k=String(r[cC]||'').trim()+'|'+l, v=R.parseDate(r[cD]);
    let o=etat.get(k); if(!o) etat.set(k, o={debit:0, credit:0, apres:false});
    if(v && v>ARRETE_DEMANDE){ o.apres=true; continue; }
    o.debit+=nb(r[cDb]); o.credit+=nb(r[cCr]);
  }
  const touches=new Set(); let lignes=0;
  for(const r of nouv.rows){
    const l=String(r[cL]||'').trim(); if(!l) continue;
    const k=String(r[cC]||'').trim()+'|'+l, o=etat.get(k);
    if(!o || !o.apres || o.debit>0.004 || o.credit<=0.004) continue;
    const v=R.parseDate(r[cD]); if(v && v>ARRETE_DEMANDE) continue;
    r[cL]=''; lignes++; touches.add(k);
  }
  console.log('lot sans contrepartie : '+touches.size+' lot(s) ne retenaient qu un credit au '
    +fr(ARRETE_DEMANDE)+', leur contrepartie etant posterieure — '+lignes+' ecriture(s) rendue(s) non lettrees');
}
// LE LETTRAGE D'UN ARRÊTÉ DONT ELLE A REMIS LA BALANCE EST CELUI DE SA BALANCE.
//
// « cadre comme le fichier, tout en gardant les mêmes éléments au 30 juin, et
// fais comme si on était le 30/09 pour cet arrêté », 14/12/2026.
//
// L'export porte le lettrage d'AUJOURD'HUI. Quand un lot a été posé après
// qu'elle a sorti sa balance, et que toutes ses écritures sont antérieures à
// l'arrêté, aucune règle de date ne peut le voir : ni COMME_AU_JOUR, ni
// LOT_CREDIT_SEUL. Mesuré au 30/09/2026, sept comptes en portaient un et
// faisaient 22 336,41 € d'écart avec la balance remise — à eux seuls
// Stellantis Auto SAS 33 100 €, par le lot N qui groupe FACT-2602-13732,
// 13733, 13735 et le règlement de 88 909 €, toutes écritures de février et
// avril 2026.
//
// La seule source de vérité sur ce qui était pointé ce jour-là est la balance
// qu'elle a remise, qui porte sa colonne « Let. ». On la recopie : rien n'est
// inventé, tout est vérifiable dans le document livré aux commissaires. La
// lettre du lot elle-même n'a aucun sens en soi — seul compte le
// regroupement, et c'est le sien qui fait foi.
//
// Une ligne de l'arrêté absente de son classeur sort NON LETTRÉE : son
// classeur ne la connaissait pas, donc elle n'y était groupée avec rien.
const LETTRAGE_REMIS=(()=>{ try{
  return JSON.parse(fs.readFileSync('depot-classeurs/lettrage-classeurs.json','utf8'));
}catch(e){ return null; } })();
if(ARRETE_DEMANDE && LETTRAGE_REMIS){
  const iso=ARRETE_DEMANDE.getFullYear()+'-'
    +String(ARRETE_DEMANDE.getMonth()+1).padStart(2,'0')+'-'
    +String(ARRETE_DEMANDE.getDate()).padStart(2,'0');
  const ref=LETTRAGE_REMIS[iso];
  if(ref && ref.lettrage){
    const cD=(nouv.entetes||[]).find(h=>R.norm(h)==='date') || 'Date';
    const cL=(nouv.entetes||[]).find(h=>R.norm(h)==='let') || 'Let.';
    const cC=(nouv.entetes||[]).find(h=>R.norm(h)==='n de compte') || 'N° de compte';
    const cP=(nouv.entetes||[]).find(h=>R.norm(h)==='n de piece') || 'N° de pièce';
    const cLib=(nouv.entetes||[]).find(h=>R.norm(h)==='libelle de piece') || 'Libellé de pièce';
    const cLig=(nouv.entetes||[]).find(h=>R.norm(h)==='libelle de ligne') || 'Libellé de ligne';
    const cDb=(nouv.entetes||[]).find(h=>R.norm(h)==='debit') || 'Débit';
    const cCr=(nouv.entetes||[]).find(h=>R.norm(h)==='credit') || 'Crédit';
    const nb=x=>{ const v=parseFloat(String(x==null?'':x).replace(/\s/g,'').replace(',','.')); return (isFinite(v)?v:0).toFixed(2); };
    // DEUX PASSES. La clé datée d'abord, puis la même sans la date.
    //
    // Pour un « Report à nouveau », la chaîne rétablit la date de la facture
    // d'origine : la date du grand livre brut n'est donc pas celle que porte
    // son classeur, et la clé datée manque ces lignes-là. Une seconde passe
    // sans la date les rattrape. Mesuré au 30/06 : la clé datée seule ne
    // retrouvait que 9 021 lignes sur 34 892.
    const reste=new Map(), resteSD=new Map();
    for(const [k,v] of Object.entries(ref.lettrage)){
      reste.set(k, v.slice());
      const q=k.split('|'), k2=[q[0],q[2],q[3],q[4],q[5],q[6]].join('|');  // sans la date
      if(!resteSD.has(k2)) resteSD.set(k2, []);
      for(const x of v) resteSD.get(k2).push(x);
    }
    const retenues=nouv.rows.filter(r=>{ const v=R.parseDate(r[cD]); return !(v && v>ARRETE_DEMANDE); });
    // LA CLÉ NE PEUT PAS PORTER LE NUMÉRO DE FACTURE.
    //
    // Sur un règlement, le grand livre brut ne le porte pas : c'est la chaîne
    // qui le déduit du libellé, plus loin. La clé s'appuie donc sur le libellé
    // de pièce, que l'export porte tel quel et que son classeur recopie.
    // « attention au libellé de pièce, il peut être sur plusieurs entités
    // différentes », 14/12/2026. C'est vrai — « Report à nouveau » se retrouve
    // sur 1 724 comptes — mais sans effet ici : la clé commence par le numéro
    // de compte, donc deux comptes ne se mélangent jamais. Le vrai trou était
    // à l'intérieur d'un même compte, où deux reports à nouveau de même date
    // et de même montant portaient des lots différents : 1 258 lignes, 3,6 %,
    // et 20 038 € d'écart sur l'arrêté de fin juin. Le LIBELLÉ DE LIGNE les
    // sépare, puisqu'il nomme la facture reportée. Avec lui, il ne reste que
    // 9 clés indiscernables, 20 lignes, 0,06 % — attribuées dans leur ordre
    // d'apparition.
    const cle=r=>{ const v=R.parseDate(r[cD]);
      return [String(r[cC]||'').trim(), fr(v), String(r[cP]||'').trim(),
              String(r[cLib]||'').trim(), String(r[cLig]||'').trim(),
              nb(r[cDb]), nb(r[cCr])].join('|'); };
    const cle2=r=>[String(r[cC]||'').trim(), String(r[cP]||'').trim(),
              String(r[cLib]||'').trim(), String(r[cLig]||'').trim(),
              nb(r[cDb]), nb(r[cCr])].join('|');
    // À SENS UNIQUE. On ne défait, on ne refait jamais.
    //
    // Recopier tout son lettrage s'est révélé pire que de n'y pas toucher :
    // sur l'arrêté de fin juin, où le lettrage du jour reproduit sa balance au
    // centime, la recopie intégrale en éloignait de 16 200 €. La lettre d'un
    // lot est un simple libellé, propre au compte, et le réassigner ligne à
    // ligne recompose un groupement qui n'est pas tout à fait le sien.
    //
    // On garde donc la seule chose dont on a besoin, et qui ne peut rien
    // casser : une ligne que SA balance portait comme NON LETTRÉE est rendue
    // non lettrée. Une ligne qu'elle avait lettrée garde le lot du jour. C'est
    // exactement ce qui défait les lots posés depuis — leurs écritures étaient
    // toutes non lettrées chez elle — sans toucher aux 99 % qui s'accordent.
    const pose=new Map();
    let datees=0, sansDate=0, inconnues=0, defaits=0;
    for(const r of retenues){
      const l=reste.get(cle(r));
      if(l && l.length){ pose.set(r, l.shift()); datees++;
        const q=cle2(r), m=resteSD.get(q);
        if(m){ const i=m.indexOf(pose.get(r)); if(i>=0) m.splice(i,1); } }
    }
    for(const r of retenues){
      if(pose.has(r)) continue;
      const m=resteSD.get(cle2(r));
      if(m && m.length){ pose.set(r, m.shift()); sansDate++; }
      else { inconnues++; }        // absente de son classeur : on ne touche à rien
    }
    const lots=new Set();
    for(const r of retenues){
      if(!pose.has(r)) continue;                 // pas dans son classeur
      if(pose.get(r)!=='') continue;             // elle l'avait lettrée : on garde le lot du jour
      const avant=String(r[cL]||'').trim();
      if(!avant) continue;                       // déjà non lettrée
      lots.add(String(r[cC]||'').trim()+'|'+avant);
      r[cL]=''; defaits++;
    }
    console.log('lettrage repris de la balance remise au '+fr(ARRETE_DEMANDE)
      +' ('+ref.source+') : '+(datees+sansDate)+' ligne(s) retrouvée(s) sur '+retenues.length
      +' ('+inconnues+' absente(s), laissée(s) telles quelles) — '+defaits
      +' ligne(s) rendue(s) non lettrées, sur '+lots.size+' lot(s) posé(s) depuis');
  }
}

// ───────── LES POINTAGES TENUS À LA MAIN ─────────
//
// « l'image doit être juste à date », « à date avec les infos que l'on avait à
// ce moment là », 16/12/2026. Un lettrage DÉFAIT depuis un arrêté est le seul
// anachronisme qu'aucune règle de date ne peut voir : l'export ne garde aucune
// trace d'un lot démonté. Rétablir d'office tous les lots de la balance remise
// a été essayé et rejeté le 16/12/2026 : même resserré aux seules lignes
// aujourd'hui non lettrées, cela portait l'arrêté du 30/06 à 2 908 811,55 €
// au lieu de 2 892 611,55 €.
//
// On nomme donc les pointages un par un, comme on nomme les classements. Le
// cas d'ouverture : à la CPAM, l'avoir AVR-2608-03255 du 10/08/2026 était
// pointé dans sa balance du 30/09 avec la facture du même jour. Il est
// dépointé aujourd'hui, retombe en face du report à nouveau de janvier 2025
// et le solde — la créance de 2 000 € sort alors de la provision, alors
// qu'elle y était pour 1 800 € dans la balance remise.
//
// CE BLOC PASSE EN DERNIER, après la reprise du lettrage de la balance
// remise : ce qu'elle pose à la main ne se fait plus réécrire.
const POINTAGES=(()=>{ try{
  return JSON.parse(fs.readFileSync('pointages.json','utf8'));
}catch(e){ return null; } })();
if(Array.isArray(POINTAGES) && POINTAGES.length){
  const cL=(nouv.entetes||[]).find(h=>R.norm(h)==='let') || 'Let.';
  const cC=(nouv.entetes||[]).find(h=>R.norm(h)==='n de compte') || 'N° de compte';
  const cLib=(nouv.entetes||[]).find(h=>R.norm(h)==='libelle de piece') || 'Libellé de pièce';
  const cLig=(nouv.entetes||[]).find(h=>R.norm(h)==='libelle de ligne') || 'Libellé de ligne';
  const cP=(nouv.entetes||[]).find(h=>R.norm(h)==='n de piece') || 'N° de pièce';
  let poses=0;
  const vides=[];
  let hors=0;
  for(const p of POINTAGES){
    const compte=String(p.compte||'').trim();
    const lot=String(p.lot||'').trim();
    const pieces=(p.pieces||[]).map(x=>String(x).trim().toUpperCase()).filter(Boolean);
    if(!compte||!lot||!pieces.length){ vides.push(p); continue; }
    // UN POINTAGE A UNE FIN DE VALIDITÉ, comme il a une date.
    //
    // « quand on fait l'arrêté du 30/09 on s'en fiche de ce qu'il y a
    // aujourd'hui, on regarde ce qu'il y avait le 30/09 », 16/12/2026. La
    // réciproque tient : un lot qu'une écriture POSTÉRIEURE a défait reste
    // le bon jusqu'à cette écriture, et plus après. À la CPAM, le virement
    // du 05/11/2026 a fait sortir l'avoir du lot ; le pointage vaut donc
    // jusqu'au 04/11/2026 et s'efface ensuite, où le lettrage du jour est
    // le bon. Sans borne, la balance du jour montrerait de nouveau ouverte
    // une créance que ce virement a bel et bien réglée.
    const fin=p.jusqu_au?R.parseDate(p.jusqu_au):null;
    const leJour=ARRETE_DEMANDE||new Date();
    if(fin && leJour>fin){ hors++; continue; }
    let n=0;
    for(const r of nouv.rows){
      if(String(r[cC]||'').trim()!==compte) continue;
      const texte=(String(r[cLib]||'')+' '+String(r[cLig]||'')+' '+String(r[cP]||'')).toUpperCase();
      if(!pieces.some(q=>texte.includes(q))) continue;
      r[cL]=lot; n++; poses++;
    }
    if(!n) vides.push(p);
  }
  console.log('pointages tenus à la main : '+POINTAGES.length+' lot(s) nommé(s), '
    +poses+' ligne(s) pointée(s)'
    +(hors?' — '+hors+' lot(s) hors de leur fenêtre de validité à cette date':'')
    +(vides.length?' — ATTENTION : '+vides.length+' lot(s) n’ont retrouvé aucune ligne à cette date : '
      +vides.map(v=>(v.compte||'?')+' lot '+(v.lot||'?')).join(', '):''));
}

if(ARRETE_DEMANDE){
  const colonne=(nouv.entetes||[]).find(h=>R.norm(h)==='date') || 'Date';
  const avant=nouv.rows.length;
  nouv.rows=nouv.rows.filter(r=>{ const v=R.parseDate(r[colonne]); return v && v<=ARRETE_DEMANDE; });
  if(!nouv.rows.length)
    throw new Error('arrêté au '+fr(ARRETE_DEMANDE)+' : aucune écriture à cette date, rien à arrêter');
  console.log('arrêté demandé : '+fr(ARRETE_DEMANDE)+' — '+(avant-nouv.rows.length)
    +' écriture(s) postérieure(s) écartée(s), '+nouv.rows.length+' retenue(s) sur '+avant);
}

// LA DATE D'ARRÊTÉ SORT DU GRAND LIVRE DÉPOSÉ.
//
// « Si je dépose un gd livre c lui qui doit être retravaillé pour donner une
// balance agé propre », 22/10/2026. Elle était écrite en dur au 12/10/2026.
// Le nouvel extrait allant jusqu'au 22/10, l'ancienneté se serait mesurée dix
// jours avant les montants : une créance de cent jours en aurait compté
// quatre-vingt-dix, et quelques-unes seraient restées dans une tranche
// qu'elles avaient quittée. Une balance propre s'arrête à la date de son
// propre grand livre.
//
// Sans dépasser le jour de la construction : l'exercice court jusqu'en juin
// 2027 et le fichier peut porter des écritures futures — arrêter une balance
// dans l'avenir ne voudrait rien dire.
const REF=(()=>{
  // Une date demandée fait loi : c'est elle, et non la dernière écriture.
  if(ARRETE_DEMANDE) return ARRETE_DEMANDE;
  const colonne=(nouv.entetes||[]).find(h=>R.norm(h)==='date') || 'Date';
  let d=null;
  for(const r of nouv.rows){ const v=R.parseDate(r[colonne]); if(v && (!d || v>d)) d=v; }
  const jour=new Date(); jour.setHours(0,0,0,0);
  if(!d || d>jour) d=jour;
  return d;
})();
console.log('date d’arrêté : '+fr(REF)+(ARRETE_DEMANDE
  ? ' — demandée en ligne de commande'
  : ' — la dernière écriture du grand livre déposé'));

// UNE BALANCE ARRÊTÉE AU J NE PORTE PAS D'ÉCRITURE DU J+1.
//
// La date d'arrêté est plafonnée au jour de la construction, mais les lignes
// postérieures restaient dans le fichier : le grand livre complet du
// 27/10/2026 en portait deux, des 28 et 30 octobre, pour 799 € — un document
// qui s'annonce arrêté au 27 et qui compte le 30 ne se justifie pas, si petit
// que soit l'écart. La branche --arrete coupait déjà ; le chemin ordinaire
// coupe maintenant pareil, et le dit.
{
  const colonne=(nouv.entetes||[]).find(h=>R.norm(h)==='date') || 'Date';
  const avant=nouv.rows.length;
  nouv.rows=nouv.rows.filter(r=>{ const v=R.parseDate(r[colonne]); return !v || v<=REF; });
  const coupees=avant-nouv.rows.length;
  if(coupees) console.log('écritures postérieures à l’arrêté, écartées : '+coupees);
}
const REPARATIONS=new Map();
{ const vus=new Map();
  for(const r of nouv.rows){
    const n=String(r['N° de facture']||'').trim()
      || GL.numeroDepuisTexte(String(r['Libellé de ligne']||''))
      || GL.numeroDepuisTexte(String(r['Libellé de pièce']||''));
    if(!n) continue; const k=I.factureKey(n); if(k&&!vus.has(k)) vus.set(k,n); }
  let ambigus=0;
  for(const [k,n] of vus){
    if(CONNUS.has(k)) continue;
    const cands=new Set();
    for(const v of [k.replace(/^FCAT(?=\d)/,'FACT'), k.replace(/^FACT(?=[A-Z]{2,8}\d)/,'FCT')])
      if(v!==k && CONNUS.has(v)) cands.add(v);
    cands.delete(k);
    if(cands.size===1) REPARATIONS.set(k,CONNUS.get([...cands][0]));
    else if(cands.size>1) ambigus++; }
  console.log('numéros abîmés réparés : '+REPARATIONS.size+' · ambigus laissés tels quels : '+ambigus);
  for(const [k,v] of REPARATIONS) console.log('   '+vus.get(k)+' → '+v); }

// LE REPLI PENNYLANE EST PROPRE À LA BALANCE ÂGÉE, 03/11/2026.
// « Repli sans base de calcul → échéance Pennylane, à défaut date de la ligne ».
// grandlivre.js sert aussi l'onglet Grand livre de l'appli, qui ne pose pas ce
// drapeau : sans lui, le changement sortirait de la balance.
const lu=GL.lire(nouv.rows,{reparations:REPARATIONS, repliPennylane:true});
const cl=GL.classer(GL.creancesOuvertes(lu),
  {rules:RG, sellsy, factures:DATES, mandats:MANDATS, facturesConnues:FACTURES_CLASSEURS,
   referentiel:{}, regles:[], appris});

// ───────── ce qu'elle a complété dans la balance publiée ─────────
// Un dispositif qu'elle a tranché à la main dans la page revient ici et prime
// sur la règle : c'est sa décision, elle ne se redemande pas tous les mois.
// Le fichier est écrit depuis la base de l'artefact — une ligne par créance,
// avec sa clé, le dispositif retenu et la date du choix.
// Les intitulés qu'un dispositif a portés avant d'être renommé. Ses décisions
// sont enregistrées sous le nom en vigueur le jour où elle les a prises : sans
// cette table, renommer un type de financement les perdrait toutes en silence.
// « B2C-Perso » est devenu « Financement personnel » le 16/10/2026, et huit de
// ses décisions le portent encore.
const ANCIENS=[['B2C-Perso','BTC_PERSO']];
// Sa décision sur le client passe devant ce que la cascade a déduit : une
// facture Safran que la facturation marque « B2C » redevient du B2B, puisque
// « safran c tjrs du b2B ». Le barème suit le dispositif — redater() emprunte
// le même chemin que poser(), donc la date d'échéance se recalcule au lieu de
// garder celle de l'ancien dispositif.
const ALTERNANCES_DEC=new Set(['ALTERNANCE','CORPORATE_ALTERNANCE','OPCO_ALTERNANCE','PERSO_ALTERNANCE']);
const parLabelDec=new Map(RG.filter(r=>r&&r.key&&r.label).map(r=>[r.label,r.key]));
const appliquerDecisions=(lot,nom)=>{
  if(!DECISIONS_T.size&&!DECISIONS_C.size) return;
  let changees=0, deja=0, alt=0;
  for(const c of (lot||[])){
    const d=DECISIONS_T.get(String(c.identifiantTiers||'').trim())
          ||DECISIONS_C.get(String(c.compte||'').trim());
    if(!d) continue;
    const k=parLabelDec.get(d.qualif);
    if(!k) continue;
    if(c.financement===k){ deja++; continue; }
    // UNE ALTERNANCE NE SORT PAS DE L'ALTERNANCE.
    // Sa loi prioritaire du 15/10/2026 — « Filiz c'est de l'alternance, c'est
    // sûr, c'est une loi prioritaire » — vaut aussi contre une décision prise
    // sur le client : « allianz c tjrs B2B », le 14/12/2026, aurait tiré hors
    // de l'alternance quatre créances Corporate - Alternance du groupe. Une
    // décision qui porte elle-même sur une alternance, elle, s'applique.
    if(ALTERNANCES_DEC.has(c.financement) && !ALTERNANCES_DEC.has(k)){ alt++; continue; }
    Object.assign(c, GL.redater(c, k, {rules:RG}));
    c.origineClassement='Décision à la main sur le client';
    c.preuveClassement=d.qualif+(d.quand?' · le '+d.quand:'');
    changees++;
  }
  console.log('décisions client appliquées aux '+nom+' : '+changees+' reclassées, '
    +deja+' déjà au bon dispositif'
    +(alt?' · '+alt+' alternance(s) protégée(s) — une alternance ne sort pas de l’alternance':''));
};
// ── TOUTES LES DÉCISIONS DE LA BALANCE ÂGÉE REMISE AU 30/06 ──
//
// « pd tt les décisions qui avait été prise pour la balance agé du 30 jui que
// je t'ai donné », 14/12/2026. Et, le même jour : « nan je ne veux pas
// d'écart ».
//
// Le classement qu'elle a remis aux commissaires EST une décision : il a été
// relu, livré, et il fait foi. Il est repris facture par facture, à l'unanimité
// de ses DEUX classeurs — celui du 30/06 et celui du 30/09 : 17 091 factures
// d'accord, 30 écartées parce que les deux classeurs les rangent autrement.
//
// Il passe AVANT ses décisions sur le client et avant ses compléments, qui sont
// plus récents et le corrigent : ce qu'elle a posé à la main aujourd'hui gagne
// toujours. Il ne touche pas une facture que ses classeurs ne connaissent pas —
// la facturation postérieure au 30/09 garde ce que Sellsy en dit.
//
// Le barème suit le dispositif : redater() emprunte le même chemin que poser(),
// donc l'échéance se recalcule au lieu de garder celle de l'ancien dispositif.
let CLASSEMENT_CLASSEURS=new Map();
try{
  for(const x of JSON.parse(fs.readFileSync('depot-classeurs/classement-classeurs.json','utf8'))){
    const k=I.factureKey(x.numero); if(!k||CLASSEMENT_CLASSEURS.has(k)) continue;
    CLASSEMENT_CLASSEURS.set(k, x.dispositif);
  }
}catch(e){}
const appliquerClasseurs=(lot,nom)=>{
  if(!CLASSEMENT_CLASSEURS.size){
    console.log('AVERTISSEMENT : depot-classeurs/classement-classeurs.json est absent'
      +' — le classement des balances remises n’est pas repris.');
    return;
  }
  let changees=0, deja=0, alt=0, inconnu=0;
  for(const c of (lot||[])){
    const num=c.cle||(c.numero?I.factureKey(c.numero):'')
      ||(c.numeroDocument?I.factureKey(c.numeroDocument):'');
    if(!num) continue;
    const lib=CLASSEMENT_CLASSEURS.get(num); if(!lib) continue;
    const k=parLabelDec.get(lib); if(!k){ inconnu++; continue; }
    if(c.financement===k){ deja++; continue; }
    // La même garde que pour ses décisions : une alternance ne sort pas de
    // l'alternance, « c'est une loi prioritaire », 15/10/2026.
    if(ALTERNANCES_DEC.has(c.financement) && !ALTERNANCES_DEC.has(k)){ alt++; continue; }
    Object.assign(c, GL.redater(c, k, {rules:RG}));
    c.origineClassement='Repris de la balance âgée remise aux commissaires';
    c.preuveClassement=lib+' · classement unanime des classeurs du 30/06 et du 30/09/2026';
    changees++;
  }
  console.log('classement des balances remises appliqué aux '+nom+' : '+changees+' reclassée(s), '
    +deja+' déjà au bon dispositif'
    +(alt?' · '+alt+' alternance(s) protégée(s)':'')
    +(inconnu?' · '+inconnu+' intitulé(s) inconnu(s) du barème':''));
};
appliquerClasseurs(cl,'créances');

appliquerDecisions(cl,'créances');

let complements=[];
try{ complements=JSON.parse(fs.readFileSync('complements.json','utf8')); }catch(e){}
// Ce fichier est un INSTANTANÉ de la base de l'artefact, pas la base elle-même :
// node ne sait pas l'interroger. Un instantané vieilli perd en silence tout ce
// qu'elle a complété dans la page depuis — c'est arrivé le 14/10, cinq
// décisions dont deux qu'elle venait de me donner. On dit donc son âge, et on
// refuse de construire sur un instantané de plus d'un jour sans le dire.
{
  let quandInstantane=null;
  try{ quandInstantane=fs.statSync('complements.json').mtime; }catch(e){}
  const ages=quandInstantane?(Date.now()-quandInstantane.getTime())/3600000:null;
  console.log('compléments : instantané du '+(quandInstantane?fr(quandInstantane)+' à '
    +String(quandInstantane.getHours()).padStart(2,'0')+'h'
    +String(quandInstantane.getMinutes()).padStart(2,'0'):'— aucun fichier —')
    +' · '+complements.length+' décision'+(complements.length>1?'s':''));
  if(ages===null||ages>24) console.log('  ⚠ À RAFRAÎCHIR depuis la base de l’artefact '
    +'(collection « complements ») avant de livrer : ce qu’elle a complété depuis serait perdu.');
}
if(complements.length){
  const parLabel=new Map(RG.filter(r=>r&&r.key&&r.label).map(r=>[r.label,r.key]).concat(ANCIENS));
  const parCleCreance=new Map();
  for(const c of cl) parCleCreance.set((c.compte||'')+'|'+(c.lettre||GL.POOL_NON_LETTRE)+'|'+(c.numero||''),c);
  // Trois rattrapages, du plus précis au plus large. Sa décision est rangée
  // sous « compte | lettrage | facture » : si le comptable lettre la facture le
  // mois suivant, la clé change et le complément se perdrait. On la retrouve
  // alors par le compte et la facture, puis — pour un solde sans facture — par
  // le seul compte.
  // Le dernier rattrapage rend une LISTE. Depuis qu'un lot sans facture fait
  // une créance par facture citée, sa décision prise sur « le solde du compte »
  // ne vise plus une créance mais plusieurs — et quand toutes les écritures du
  // lot citent un numéro, il n'en reste même aucune qui porte l'ancienne clé.
  // Trois de ses décisions se perdaient ainsi en silence.
  const parCompteFacture=new Map(), parComptesSansFacture=new Map(), parLotSansFacture=new Map();
  for(const c of cl){
    if(c.numero && !c.citee){ const k=(c.compte||'')+'|'+I.factureKey(c.numero);
      if(!parCompteFacture.has(k)) parCompteFacture.set(k,c); continue; }
    if(c.numero){ const k=(c.compte||'')+'|'+I.factureKey(c.numero);
      if(!parCompteFacture.has(k)) parCompteFacture.set(k,c); }
    const lot=(c.compte||'')+'|'+(c.lettre||GL.POOL_NON_LETTRE);
    if(!parLotSansFacture.has(lot)) parLotSansFacture.set(lot,[]);
    parLotSansFacture.get(lot).push(c);
    if(!parComptesSansFacture.has(c.compte)) parComptesSansFacture.set(c.compte,[]);
    parComptesSansFacture.get(c.compte).push(c);
  }
  // Une décision SANS NUMÉRO vise le solde d'un lot, pas une créance : depuis
  // qu'une écriture sans numéro fait la sienne, le lot en compte plusieurs et
  // sa décision doit toutes les atteindre. La chercher à la clé exacte n'en
  // aurait touché qu'une.
  // Quand deux créances d'un même lot partagent « compte | lettrage | numéro »,
  // la clé publiée porte un RANG : « 4111001670000|(non lettré)|#2 » désigne le
  // DEUXIÈME solde du lot. Le rattrapage le lisait comme un numéro de facture
  // appelé « #2 », ne le trouvait nulle part, et sa décision du 21/10/2026 sur
  // ce solde-là se perdait en silence. Le rang se lit donc à part, et il
  // désigne UNE créance : sans lui, la décision vise le solde entier du lot et
  // les atteint toutes — c'est la différence entre « ce compte est B2B » et
  // « cette écriture-là est B2B ».
  const soldesDuLot=new Map();
  const lotDe=x=>(x.compte||'')+'|'+(x.lettre||GL.POOL_NON_LETTRE);
  for(const c of cl) if(!c.numero){ const g=lotDe(c);
    if(!soldesDuLot.has(g)) soldesDuLot.set(g,[]); soldesDuLot.get(g).push(c); }
  const retrouver=v=>{
    const brut=String(v.cle||''), rg=/#(\d+)$/.exec(brut);
    const m=(rg?brut.slice(0,rg.index):brut).split('|'), cpt=m[0], num=m[2]||'';
    const lot=cpt+'|'+(m[1]||GL.POOL_NON_LETTRE);
    if(num){ const exact=parCleCreance.get(v.cle); if(exact) return [exact];
      const c=parCompteFacture.get(cpt+'|'+I.factureKey(num)); return c?[c]:[]; }
    if(rg){ const r=(soldesDuLot.get(lot)||[])[(+rg[1])-1]; return r?[r]:[]; }
    return parLotSansFacture.get(lot) || parComptesSansFacture.get(cpt) || [];
  };
  let poses=0, rattrapes=0, eclates=0;
  // « à chaque fois qu'il y a un nb de facture, je dois pv savoir de quelle
  // facture il s'agit ». Un complément qui ne retrouve plus sa créance ne
  // disparaît pas de la base : il cesse simplement d'agir, en silence. Quand
  // elle redépose le grand livre, le lettrage change et les rangs des soldes
  // sans facture — « #2 », « #3 » — se décalent : son travail peut s'évaporer
  // sans un mot. On nomme donc, un par un, ceux qui n'ont pas trouvé.
  const sansCreance=[], sansDispositif=[];
  for(const v of complements){
    const exact=parCleCreance.get(v.cle);
    const liste=retrouver(v), k=parLabel.get(v.dispositif);
    if(!k) sansDispositif.push(v);
    else if(!liste.length) sansCreance.push(v);
    if(!liste.length||!k) continue;          // une écriture, pas une créance : voir plus bas
    if(!exact) rattrapes++;
    if(liste.length>1) eclates+=liste.length-1;
    for(const c of liste){
    // Sa décision du 20/10/2026 : « il faut recalculer ». Un reclassement à la
    // main change le dispositif, donc le barème, donc la date — trois lignes
    // Randstad et France Travail passées en POEI gardaient « fin de formation
    // + 30 j » quand le barème POEI dit + 60. redater() emprunte exactement le
    // chemin de poser() : mêmes exceptions, mêmes replis, même dispatch de
    // l'alternance. La catégorie suit le dispositif par la même occasion.
    Object.assign(c, GL.redater(c, k, {rules:RG}));
    c.origineClassement='Complété à la main dans la balance publiée';
    c.preuveClassement=v.dispositif+(v.quand?' · le '+v.quand:'');
    }
    v.pose=true; poses++;
  }
  console.log('compléments repris sur les créances : '+poses+' / '+complements.length
    +(rattrapes?' · dont '+rattrapes+' retrouvés malgré un lettrage changé':'')
    +(eclates?' · '+eclates+' créances de plus touchées par une décision prise sur un solde de compte':''));
  const nommer=v=>'      '+v.cle+' — '+(v.tiers||'tiers non renseigné')
    +(v.facture?' — facture '+v.facture:'')+' → '+v.dispositif
    +(v.quand?' (le '+v.quand+')':'');
  if(sansDispositif.length){
    console.log('ATTENTION : '+sansDispositif.length+' complément(s) portent un type de '
      +'financement que la chaîne ne connaît pas — ils ne s’appliquent nulle part :');
    for(const v of sansDispositif) console.log(nommer(v));
  }
  if(sansCreance.length){
    console.log(sansCreance.length+' complément(s) n’ont pas retrouvé de créance à cette date — '
      +'ils visent peut-être une écriture d’un lot déjà soldé (repris plus bas), '
      +'sinon leur créance a changé de clé et le classement est à reposer :');
    for(const v of sansCreance) console.log(nommer(v));
  }
}

// ───────── la justification, mot pour mot comme dans l'appli ─────────
const BASES={dateFacture:'date de facture', dateDebutFormation:'début de formation',
  dateFinFormation:'fin de formation', dateFactureFacturation:'date de facture de la facturation',
  dateEcheanceComptable:'échéance portée par le grand livre',
  echeance1:'dernière date du libellé, sinon l’échéance Pennylane, sinon la date de la ligne',
  saisieManuelle:'échéance posée à la main'};
const valeurBase=c=>({dateFacture:c.dateFacture, dateDebutFormation:c.dateDebutFormation,
  dateFinFormation:c.dateFinFormation, dateFactureFacturation:c.dateFactureFacturation,
  dateEcheanceComptable:c.dateEcheanceGrandLivre||c.dateEcheance,
  echeance1:c.dateEcheanceRepli||c.dateEcheance,
  saisieManuelle:c.dateEcheance}[c.echeanceBase]||null);
// « Repli appliqué » doit dire le repli QUI A SERVI, pas celui qui aurait
// servi. La source du repli est posée sur chaque facture dès la lecture, même
// quand le barème a trouvé sa base : la colonne l'annonçait sur 16 066 lignes
// alors que le repli n'a daté que 3 607 d'entre elles. Une colonne d'audit qui
// affirme un chemin qui n'a pas été pris n'est pas auditable.
// Les deux valeurs de cette colonne étaient « Règle » et « Grand livre » : des
// mots de code, qui demandaient un lexique pour se lire. Elles se lisent
// maintenant toutes seules, puisque le lexique a disparu à sa demande.
// « Origine de l’échéance » a été retirée le 21/10/2026 : depuis que chaque
// ligne se date par son propre document, elle affichait « Calculée par vos
// règles d’échéance » sur les 16 080 lignes — une colonne à valeur unique, qui
// contredisait « Règle de datation appliquée » juste à côté en prétendant que le
// barème avait servi là où un repli ou la date de l’encaissement avait tranché.
// Ce qui a daté la ligne se lit dans « Règle de datation appliquée », « Base de calcul
// retenue » et « Détail du calcul ».

const repliServi=c=>(c && c.echeanceBase==='echeance1' && c.echeance1Source) ? c.echeance1Source : '';

// « Règle de datation appliquée » mélangeait deux natures : les deux exceptions qui
// passent AVANT le barème, et les replis qui viennent APRÈS faute de base.
// Chaque motif dit maintenant laquelle des deux il est.
const NATURE_MOTIF=[
  [/mandat de pr/i,              'Exception · mandat de prélèvement GoCardless'],
  [/post[ée]rieure? [àa] la fin/i,'Exception · facture émise après la fin de formation'],
  // La même exception quand aucune date de formation n'existe : la phrase doit
  // dire qu'elle a servi FAUTE de formation, pas qu'une fin a été dépassée.
  [/aucune date de formation/i, 'Exception · facture émise, aucune date de formation connue'],
  // « Aucune facture » se lisait contre un numéro bien visible deux colonnes
  // plus loin — celui que le RÈGLEMENT ou l'AVOIR porte. Vérification faite
  // sur les seize groupes concernés : aucun ne contient d'écriture de nature
  // « facture ». Le motif le dit maintenant tel quel.
  //
  // Et il dit OÙ il a cherché, en deux versions : « le mot lot n'est pas
  // compréhensif », 21/10/2026. Les dix-sept lignes concernées sont toutes
  // dans le pool non lettré de leur compte ; leur écrire « dans ce lettrage »
  // les démentirait en face de la colonne « Let. », qui annonce
  // « (non lettré) ».
  [/au d[ée]bit en face de cette [ée]criture/i,
   'Repli · aucune facture au débit en face de cette écriture,'
   +' la ligne se date elle-même'],
  [/au d[ée]bit parmi les [ée]critures non point[ée]es/i,
   'Repli · aucune facture au débit parmi les écritures non pointées de ce compte,'
   +' la ligne se date elle-même'],
  [/dispositif [àa] qualifier/i,  'Repli · dispositif non qualifié au moment du calcul'],   // précisé ci-dessous
  // Le repli de la balance depuis le 03/11/2026 : « échéance Pennylane, à défaut
  // date de la ligne ». Sans cette entrée, le motif sortirait brut.
  [/[ée]ch[ée]ance Pennylane/i,   'Repli · échéance Pennylane'],
  [/derni[èe]re date du libell/i, 'Repli · dernière date lue dans le libellé'],
  [/date de l[’\'][ée]criture/i,  c=>'Repli · date de l’écriture, aucune date dans le libellé'
    +((c.echeanceJours||0)?' · + '+c.echeanceJours+' jours (facture)':'')],
  [/date d[’\']enregistrement/i,  'Repli · date d’enregistrement, aucune date dans le libellé'],
  // « Ça ne veut rien dire, formule ça de manière pro », 21/10/2026 — et la
  // phrase doit dire LAQUELLE des trois dates a servi. Le motif la nomme déjà ;
  // l'étiquette le reprend tel quel au lieu d'une formule unique et vague.
  // DEUX EN-TÊTES QUI MENTAIENT, 21/10/2026.
  //
  // « Prk tu as pris une date dite exceptionnelle alors qu'on a des dates de
  // début et fin de formation ? » — devant un encaissement de Pôle Emploi qui
  // affichait « EXCEPTION APPLIQUÉE » et « BARÈME APPLIQUÉ : fin de formation
  // + 60 j », et une date qui ne suivait ni l'un ni l'autre.
  //
  // Les deux en-têtes promettaient ce qu'ils ne tenaient pas :
  //  — « Exception appliquée » : 7 949 encaissements et 2 931 replis la
  //    remplissent, soit les deux tiers du grand livre. Dater un encaissement
  //    du jour où l'argent est rentré n'est pas une exception, c'est la règle.
  //    Elle se nomme donc « Règle de datation appliquée ».
  //  — « Barème appliqué » : sur un encaissement, le barème affiché est celui
  //    de la facture réglée, et il n'est PAS appliqué — la ligne porte sa
  //    propre date. L'en-tête dit maintenant ce qu'il montre vraiment : le
  //    « Barème du dispositif ». Ce qui a daté la ligne se lit à côté, dans
  //    « Base de calcul retenue » et « Détail du calcul ».
  //
  // La colonne sert à FILTRER : elle nomme la règle,
  // pas le cas. Le numéro de la facture parente reste dans « Détail du
  // calcul », qui, lui, raconte la ligne.
  [/avoir dat[ée] par la facture qu/i,
   'Avoir · daté par la facture qu’il annule, faute de dates de formation'],
];
const motifExplicite=c=>{
  const m=(c&&c.echeanceMotif)||''; if(!m) return '';
  for(const [re,lib0] of NATURE_MOTIF) if(re.test(m)){
    // Une étiquette peut être une fonction quand elle reprend ce que le motif
    // a nommé — la date retenue, par exemple.
    const lib=typeof lib0==='function'?lib0(c):lib0;
    // Un repli doit toujours nommer la date qu'il a prise. Pour le dispositif
    // non qualifié, le motif ne disait que la raison ; la source se lisait
    // dans une colonne « Repli appliqué » qui ne servait qu'à ça, et qui
    // disparaît. Elle rejoint donc la phrase.
    if(/dispositif non qualifié/.test(lib) && c.echeanceBase==='echeance1'){
      if(c.echeance1Source==='libellé'||!c.echeance1Source)
        return lib+' — dernière date lue dans le libellé';
      return lib+' — '+brancheEcheance1(c)
        +((c.echeanceJours||0)?' + '+c.echeanceJours+' jours':'')
        +' (aucune date dans le libellé)';
    }
    return lib;
  }
  return m;
};

// La BRANCHE qui a servi, pas l'énumération des trois. L'étiquette de la base
// les nomme toutes ; la phrase du calcul doit nommer celle qui a daté la ligne.
const brancheEcheance1=c=>c.echeance1Source==='Pennylane'
  ? 'échéance Pennylane'
  : c.echeance1Source==='libellé'||!c.echeance1Source
  ? 'dernière date du libellé'
  : c.echeance1Source==='écriture' ? 'date de l’écriture'
  : c.echeance1Source==='date comptable' ? 'échéance portée par le grand livre'
  : 'date d’enregistrement';
const bareme=c=>{ if(!c.financement) return '';
  const r=R.getRule(c.financement,RG), g=r&&r.gl?r.gl:r;
  return (!g||!g.base)?'':(BASES[g.base]||g.base)+(g.jours?' + '+g.jours+' j':' (sans délai)'); };
const calcul=c=>{ if(!c.dateEcheance) return '';
  // Une écriture sans facture se date SUR ELLE-MÊME. Sa règle, le 16/10/2026 :
  // « il ne faut pas regarder un lot, chaque ligne est indépendante ». La
  // phrase disait « de la plus récente écriture du lot » — elle renvoyait à une
  // autre ligne que celle qu'on lit, et faisait paraître la date sortie de
  // nulle part.
  //
  // La branche est nommée : la phrase annonçait « dernière date du libellé »
  // même quand le libellé n'en portait aucune et que l'enregistrement avait
  // servi, ce que le motif démentait sur la ligne d'à côté. Et seulement si
  // l'échéance vient VRAIMENT du repli : une écriture qui cite une facture
  // suit le barème de celle-ci, pas le repli.
  //
  // Et la date annoncée est CELLE QUI A SERVI, pas la date de l'écriture : la
  // phrase écrivait « date d'enregistrement de l'écriture, le 07/07/2025 =
  // 09/07/2025 » — deux jours sortis de nulle part, sur 195 lignes, parce
  // qu'elle imprimait la date de la pièce quand le repli avait pris celle de
  // l'enregistrement. C'est maintenant la même date que « Date de la base
  // retenue », par construction.
  if(c.sansNumero&&c.dateFacture&&(!c.echeanceBase||c.echeanceBase==='echeance1')){
    // La branche qui a servi, nommée ; et son délai, s'il y en a un. Sans lui,
    // la phrase sautait de trente jours sans les écrire : « date de l'écriture,
    // le 12/03/2023 = 11/04/2023 ».
    const branche=c.echeance1Source==='libellé'||!c.echeance1Source
      ? 'dernière date du libellé de l’écriture'
      : (c.echeance1Source==='écriture'
         ? 'date de l’écriture' : 'date d’enregistrement de l’écriture');
    const jr=c.echeanceJours||0;
    return branche+', le '+fr(valeurBase(c)||c.dateFacture)
      +(jr?' + '+jr+' j':'')+' = '+fr(c.dateEcheance);
  }
  // L'avoir daté par la facture qu'il annule : la phrase NOMME cette facture.
  // « Date de facture de la facturation 19/08/2026 » laisserait croire que
  // l'avoir a lui-même été facturé ce jour-là ; c'est la facture annulée qui
  // l'a été, et c'est avec elle que l'avoir vieillit.
  const annulee=/avoir dat[ée] par la facture qu’il annule, ([^\s—]+)/i.exec(c.echeanceMotif||'');
  if(annulee && c.dateFactureFacturation)
    return 'date de la facture annulée '+annulee[1]+', le '+fr(c.dateFactureFacturation)
      +' = '+fr(c.dateEcheance);
  const v=valeurBase(c); if(!v||!c.echeanceBase) return fr(c.dateEcheance);
  const j=c.echeanceJours||0;
  const nom=c.echeanceBase==='echeance1'?brancheEcheance1(c):(BASES[c.echeanceBase]||c.echeanceBase);
  return nom+' '+fr(v)+(j?' + '+j+' j':'')+' = '+fr(c.dateEcheance); };
// La colonne porte le nom de ce qu'elle réclame — « À compléter » ne disait
// pas QUOI compléter. Sa demande du 20/10/2026 : « au lieu de À compléter il
// faut mettre type de financement à compléter ». Le libellé de la valeur n'a
// donc plus à répéter « à compléter » : l'en-tête le dit.
const A_COMPLETER='Type de financement : à compléter';
// Excel refuse les deux-points dans un nom d'onglet, et le coupe à trente et un
// caractères : l'onglet garde donc le libellé sans ponctuation.
const ONGLET_A_COMPLETER='Type de financement à compléter';
const aCompleter=c=>{
  if(!c.financement) return 'type de financement à qualifier';
  if(!c.dateEcheance) return 'aucune date d’échéance calculable';
  // Un solde sans facture n'aura jamais de date de formation : l'échéance 1 EST
  // sa règle, par l'une ou l'autre de ses deux branches. La branche retenue
  // reste écrite sur la ligne ; elle n'est pas signalée comme une lacune.
  if(c.sansNumero) return '';
  // L'échéance de repli est la deuxième branche de la règle, pas un défaut :
  // ce qui l'a produite reste dans « Origine de l’échéance », « Branche de
  // l'échéance 1 » et « Motif de l’écart au barème », mais elle n'est plus signalée.
  if(c.echeanceOrigine==='Grand livre') return '';
  return ''; };
const retard=c=>{ const b=c.dateEcheance||c.dateFacture; return b?R.diffDays(REF,b):null; };
const tranche=c=>{ const t=R.bucketFor(retard(c)); return t?t.label:''; };

// ───────── la feuille principale : une ligne par écriture ─────────
const plat=GL.ecrituresAPlat(lu);
// Ce que l'imputation a tranché, en clair dans le journal de construction :
// c'est la seule règle qui déplace de l'argent d'une facture à une autre, et
// elle doit se compter avant de se croire.
{
  const arb=plat.filter(l=>l.imputationArbitree);
  const reparties=arb.filter(l=>(l.imputations||[]).length>1);
  const exactes=arb.filter(l=>(l.imputations||[]).some(p=>/montant exact/.test(p.motif)));
  const enLair=plat.filter(l=>l.resteImpute>0.005);
  const change=plat.filter(l=>l.numeroAvant);
  const som=a=>a.reduce((s,l)=>s+Math.abs((l.credit||0)-(l.debit||0)),0);
  console.log('imputation des règlements : '+arb.length+' écritures nommaient plusieurs factures ('
    +Math.round(som(arb)).toLocaleString('fr-FR')+' €)'
    +' · tranchées par le montant exact : '+exactes.length
    +' · réparties sur plusieurs factures : '+reparties.length);
  console.log('   part restée non imputée : '+enLair.length+' écritures · '
    +Math.round(enLair.reduce((s,l)=>s+l.resteImpute,0)).toLocaleString('fr-FR')+' €'
    +' — les factures qu’elles nomment ne sont pas dans leur lettrage, ou ne doivent plus rien');
  console.log('   écritures dont l’imputation change de facture : '+change.length);
}
// Les factures des lots entièrement soldés : hors balance, mais leurs
// écritures sont dans le grand livre et doivent se justifier.
const soldees=GL.classer(GL.facturesToutes(lu)
  .filter(c=>c.statut&&c.statut!=='Ouverte'&&c.statut!=='Partiellement réglée'),
  {rules:RG, sellsy, factures:DATES, mandats:MANDATS, facturesConnues:FACTURES_CLASSEURS,
   referentiel:{}, regles:[], appris});
// « prk il y en a encore 93 et non 5 ? », 14/12/2026 : les créances recevaient
// l'apprentissage fait sur ses balances publiées, les écritures non. Le
// compteur de la page compte des ÉCRITURES — d'où l'écart entre 5 créances
// et 93 lignes à compléter.
appliquerDecisions(soldees,'factures soldées');
const ecr=GL.classerEcritures(plat,cl,soldees,{sellsy,rules:RG,factures:DATES,appris});
const lignesEcr=ecr.lignes||ecr;

// ───────── LA CONTREPARTIE SUR LE MÊME COMPTE ─────────
//
// « mm si elles s'annulent il faut les classer », le 14/12/2026. Une écriture
// qui se neutralise avec une autre ne pèse rien dans la balance, mais elle
// reste une ligne du grand livre : elle doit porter son type de financement.
//
// Ce qui les classe : leur CONTREPARTIE. Un débit de 2 400 € sur le compte
// d'Unité Consulting fait face à un crédit de 2 400 € déjà rangé en
// B2C - Entreprise ; les cinq prélèvements de 243,75 € rejetés chez Ulrich
// Biyong font face aux prélèvements du même montant déjà rangés sur son
// compte. C'est la même opération, vue des deux côtés — l'outil regardait la
// facture, le lettrage, le compte et le libellé, jamais le montant qui répond.
//
// Deux prudences. Le sens doit être OPPOSÉ : un débit ne se justifie pas par
// un autre débit. Et les lignes qui répondent doivent être UNANIMES, comme
// partout ailleurs : au premier désaccord, la ligne reste à compléter plutôt
// que mal classée.
{
  const centimes=l=>Math.round(Math.abs((l.debit||0)-(l.credit||0))*100);
  const sens=l=>((l.debit||0)-(l.credit||0))>0?1:-1;
  const face=new Map();                       // compte | sens | centimes -> dispositifs
  for(const l of lignesEcr){
    if(!l.financement||!l.compte) continue;
    const m=centimes(l); if(!m) continue;
    const k=l.compte+'|'+sens(l)+'|'+m;
    const e=face.get(k)||new Set(); e.add(l.financement); face.set(k,e);
  }
  let seules=0, groupees=0;
  for(const l of lignesEcr){
    if(l.financement||!l.compte) continue;
    const m=centimes(l); if(!m) continue;
    const e=face.get(l.compte+'|'+(-sens(l))+'|'+m);
    if(!e||e.size!==1) continue;
    l.financement=[...e][0];
    l.origineClassement='Contrepartie exacte sur le même compte';
    l.preuveClassement=ar(m/100)+' au sens inverse sur le compte '+l.compte;
    seules++;
  }
  // La contrepartie peut être à PLUSIEURS lignes : chez MEMBRE DE BDO, deux
  // débits de 5 000 € et 2 245 € font face à un seul crédit de 7 245 € déjà
  // rangé. On ne regroupe que ce qui reste à compléter dans un même lot, et
  // seulement si la somme tombe juste.
  const lots=new Map();
  for(const l of lignesEcr){
    if(l.financement||!l.compte) continue;
    const k=l.compte+'|'+(l.lettre||GL.POOL_NON_LETTRE)+'|'+sens(l);
    (lots.get(k)||lots.set(k,[]).get(k)).push(l);
  }
  for(const [k,groupe] of lots){
    if(groupe.length<2) continue;
    const [cpt,,sg]=k.split('|');
    const somme=groupe.reduce((a,l)=>a+centimes(l),0);
    const e=face.get(cpt+'|'+(-Number(sg))+'|'+somme);
    if(!e||e.size!==1) continue;
    for(const l of groupe){
      l.financement=[...e][0];
      l.origineClassement='Contrepartie exacte, à plusieurs lignes, sur le même compte';
      l.preuveClassement=groupe.length+' lignes pour '+ar(somme/100)
        +' au sens inverse sur le compte '+cpt;
      groupees++;
    }
  }
  console.log('classées par leur contrepartie : '+seules+' seules à seule, '
    +groupees+' en groupe');
}
// La répartition au prorata, posée AVANT les compléments : une ligne qu'elle a
// tranchée à la main ne se redistribue pas, c'est sa décision qui prime.
{
  const b=GL.repartirAuProrata(lignesEcr,cl,{rules:RG});
  console.log('réparties au prorata : '+b.lignes+' écritures sur '+b.comptes+' clients mixtes'
    +' · '+b.lignesChangees+' changent de type de financement ('
    +Math.round(b.euros).toLocaleString('fr-FR')+' €)'
    +' · '+b.creances+' soldes de compte, dont '+b.creancesChangees+' changent ('
    +Math.round(b.eurosCreances).toLocaleString('fr-FR')+' €)');
  console.log('règle France Travail (le montant tranche entre AIF et POEI) : '
    +b.montant+' lignes et soldes, dont '+b.montantChangees+' changent de dispositif');
  for(const x of (b.ecartes||[]))
    console.log('   compte écarté du prorata : '+x.compte+' — ses factures portent '
      +x.types.join(' · ')+', qui n’est pas un type de financement à part entière');
}
// Le reste des compléments ne vise pas une créance : ce sont des écritures de
// lots déjà soldés, qui ne pèsent rien dans la balance mais qu'elle a tout de
// même classées — et que le premier crochet laissait filer. Sa clé est alors
// celle que la page forme à défaut de créance : compte, numéro, date.
if(complements.length){
  const parLabel2=new Map(RG.filter(r=>r&&r.key&&r.label).map(r=>[r.label,r.key]).concat(ANCIENS));
  const parCleEcriture=new Map();
  plat.forEach((l,i)=>{
    const B=l.brut||{};
    const cle=(l.compte||'')+'|'+(l.numero||B.numeroPiece||'·')+'|'+fr(l.date);
    if(!parCleEcriture.has(cle)) parCleEcriture.set(cle,[]);
    parCleEcriture.get(cle).push(i);
  });
  let poses=0, perdus=[];
  for(const v of complements){
    if(v.pose) continue;
    const idx=parCleEcriture.get(v.cle), k=parLabel2.get(v.dispositif);
    if(!idx||!k){ perdus.push(v.cle+' → '+v.dispositif); continue; }
    for(const i of idx){
      const e=lignesEcr[i]; if(!e) continue;
      e.financement=k;
      e.typeClient=R.categorieDe(k,RG)||'';
      e.origineClassement='Complété à la main dans la balance publiée';
      e.preuveClassement=v.dispositif+(v.quand?' · le '+v.quand:'');
    }
    v.pose=true; poses++;
  }
  console.log('compléments repris sur les écritures : '+poses
    +(perdus.length?' · perdus : '+perdus.join(' ; '):' · aucun perdu'));
}
// la créance qui porte la date, retrouvée par son numéro puis par son groupe
const parCle=new Map(), parGroupe=new Map(), parCompteCle=new Map();
for(const c of cl.concat(soldees)){ if(c.cle&&!parCle.has(c.cle)) parCle.set(c.cle,c);
  if(c.cle){ const k=(c.compte||'')+'|'+c.cle; if(!parCompteCle.has(k)) parCompteCle.set(k,c); }
  const g=(c.compte||'')+'|'+(c.lettre||'(non lettré)');
  if(!parGroupe.has(g)) parGroupe.set(g,c); }
// LA créance de la ligne : celle de SON compte ET de son lettrage. Le
// classement, lui, peut venir de la facture citée même si elle vit ailleurs —
// un règlement Alma cite la facture de son client, et c'est bien son dispositif
// qu'il faut suivre. Mais l'IDENTITÉ de la créance, non : 223 lignes portaient
// le reste dû, la sous-catégorie et la tranche d'une créance d'un autre compte,
// et le détail ouvert depuis la balance affichait B2B à 1 403 255 € là où la
// balance en compte 1 400 561.
const grp=x=>(x.compte||'')+'|'+(x.lettre||GL.POOL_NON_LETTRE);
// « Une créance c'est là il y a une facture, qu'elle ait des paiements ou pas »
// — « pas d'avoir par contre », 21/10/2026. Trois natures, et une seule compte.
const natureCreance=c=>!c?'':c.sansNumero?'Sans facture'
  :(GL.EST_AVOIR.test(String(c.numero||''))?'Avoir':'Facture');
// Deux factures du même numéro dans le même lettrage : le grand livre en porte
// 54 paires. Elles font deux créances, qui se partagent le solde au prorata.
// Sans rang, elles partageraient aussi leur clé et le détail n'en montrerait
// qu'une. Le rang ne s'écrit que lorsqu'il y a doublon : la clé d'une créance
// ordinaire ne bouge pas, et les compléments déjà posés restent valables.
// LE solde de compte d'un lot : la créance qui ne porte aucun numéro. Depuis
// qu'un lot sans facture fait UNE CRÉANCE PAR FACTURE CITÉE, un lot peut en
// compter plusieurs ; une écriture qui ne cite rien ne doit pas tomber sur la
// première venue. Sans cela les treize lignes du compte Alma affichaient
// toutes le reste dû et l'échéance de la facture FACT-2506-10079.
const parGroupeSolde=new Map(), parBrut=new Map();
for(const c of cl) if(c.sansNumero && !c.cle){ const g=grp(c);
  if(!parGroupeSolde.has(g)) parGroupeSolde.set(g,c);
  // Depuis qu'une écriture sans numéro fait SA créance, c'est la ligne
  // elle-même qui désigne la sienne. L'écriture à plat est un autre objet que
  // la ligne du grand livre, mais toutes deux portent la même ligne brute :
  // c'est elle qui fait le lien.
  if(c.brutLigne && !parBrut.has(c.brutLigne)) parBrut.set(c.brutLigne,c); }
const parGroupeCle=new Map(), cleDe=new Map();
{ const vus=new Map(), graphie=new Map();
  for(const c of cl){
    // « FA_550_3161 correspond à FA-550-3161 » — sa règle du 20/10/2026. Le
    // moteur rapproche déjà les deux graphies, puisque sa clé interne ne garde
    // que les lettres et les chiffres ; la clé PUBLIÉE, elle, reprenait le
    // numéro tel qu'écrit, si bien qu'une même facture écrite des deux façons
    // faisait deux créances distinctes — quatre sur le compte Stripe. On
    // retient la première graphie rencontrée pour un numéro donné : la clé
    // reste un numéro réel du grand livre, et une facture n'en a qu'une.
    let num=c.numero||'';
    if(c.cle){ const g=grp(c)+'|'+c.cle;
      if(graphie.has(g)) num=graphie.get(g); else graphie.set(g,num); }
    const base=grp(c)+'|'+num;
    const n=(vus.get(base)||0)+1; vus.set(base,n);
    cleDe.set(c, n===1?base:base+'#'+n);
    if(c.cle){ const k=grp(c)+'|'+c.cle;
      if(!parGroupeCle.has(k)) parGroupeCle.set(k,[]);
      parGroupeCle.get(k).push(c); } }
  // Les factures des lots SOLDÉS, qu'aucune créance ouverte ne représente.
  // Sans elles, une ligne de lot soldé ne trouvait pas la sienne et tombait
  // sur la première créance du lot : les trois factures Goodhabitz du
  // 14/05/2026 n'en faisaient qu'une. Sa règle est « une créance par
  // facture », soldée ou non. Elles ne viennent qu'en complément : une
  // facture déjà portée par une créance ouverte garde la sienne.
  for(const c of soldees){ if(!c.cle) continue;
    const k=grp(c)+'|'+c.cle;
    if(!parGroupeCle.has(k)) parGroupeCle.set(k,[c]); }
  for(const c of soldees) if(!cleDe.has(c)){
    const g=c.cle?grp(c)+'|'+c.cle:null;
    cleDe.set(c, grp(c)+'|'+((g&&graphie.get(g))||c.numero||'')); }
}
// Le rang de chaque écriture au débit parmi celles qui portent le même numéro
// dans le même lettrage : la première facture va à la première créance.
const rangLigne=new Map();
{ const vus=new Map();
  for(const l of plat){
    if((l.debit||0)<=0.01 || !l.numero) continue;
    const k=grp(l)+'|'+I.factureKey(l.numero);
    const n=(vus.get(k)||0)+1; vus.set(k,n); rangLigne.set(l,n); } }
// Les factures que CITE chaque lot — toutes lignes confondues, et pas seulement
// celles que le moteur classe en « facture ».
//
// Ne compter que les lignes de nature « facture » laissait passer les numéros
// portés par un règlement dont la facture, elle, est ailleurs : le lot
// 4110NGAN00300 « a » n'a qu'une ligne de facture, FACT-2602-13761, mais ses
// écritures citent aussi FACT-2601-13285 et FACT-2606-15250. Un encaissement
// sans numéro y avait donc trois candidates, pas une — « il ne peut pas y
// avoir 514 lignes lettrées à 1 facture », 20/10/2026. Elle avait raison :
// 136 des 514 étaient dans ce cas.
//
// Un avoir du lot n'est pas une facture concurrente : il annule, il ne se paie
// pas. Il ne compte donc pas dans les candidates.
const facturesDuLot=new Map();
for(const x of plat){
  if(!x.numero || GL.EST_AVOIR.test(x.numero)) continue;
  const k=grp(x); let e=facturesDuLot.get(k);
  if(!e){ e=new Set(); facturesDuLot.set(k,e); }
  e.add(x.numero);
}
// Ce qui autorise à écrire qu'une ligne est rattachée à une facture.
//
// Deux preuves, pas une de plus :
//  1. la ligne NOMME la facture — rien ne prouve mieux, et le rattachement
//     vaut même si cette facture est soldée ou absente du grand livre ;
//  2. à défaut, la ligne est LETTRÉE, et son lot ne contient qu'une facture —
//     le rapprochement a été fait par la comptabilité, il ne reste qu'une
//     candidate.
//
// Hors de là, la colonne reste vide : c'est un lettrage à faire, et elle doit
// le laisser voir. Huit virements SEPA du compte Alma, sans numéro et sans
// lien entre eux, affichaient tous FACT-2506-10079.
//
// Exiger en plus qu'une CRÉANCE OUVERTE porte le numéro vidait la colonne sur
// des lignes qui nomment pourtant leur facture : « ça me dit aucune facture
// alors qu'il y en a », 20/10/2026. Une facture soldée reste la facture à
// laquelle le règlement se rattache.
// Et la colonne DIT laquelle des deux preuves elle a suivie : « comment tu as
// rattaché ces factures alors qu'elles ne st pas marqué ds la ligne ? »,
// 20/10/2026. Un numéro seul, c'est la ligne qui le nomme ; suivi du lettrage,
// c'est le rapprochement de la comptabilité. 514 lignes sont dans ce second
// cas, toutes dans un lot lettré ne contenant qu'une facture.
const rattachee=l=>{
  if(l.numero) return l.numero;
  if(l.lettre && l.lettre!==GL.POOL_NON_LETTRE){
    const e=facturesDuLot.get(grp(l));
    if(e && e.size===1) return [...e][0]+' · lettrage « '+l.lettre+' »';
  }
  return '';
};

// Un montant en toutes lettres dans une phrase, pas dans une cellule de
// calcul : la colonne « Imputation du règlement » se lit, elle ne s'additionne
// pas. Le classeur garde ses nombres dans les colonnes de montants.
const eurFr=n=>(Math.round(n*100)/100).toLocaleString('fr-FR',
  {minimumFractionDigits:2,maximumFractionDigits:2})+' €';

// La phrase que lit l'auditeur : quelles factures cette écriture paie, pour
// combien, pourquoi celles-là, et ce qui reste en l'air. Vide quand la ligne
// ne nommait qu'une facture : il n'y avait rien à choisir.
const imputationLisible=l=>{
  if(!l.imputations) return '';
  // Rien à arbitrer, rien à dire — sauf si l'imputation a quand même changé le
  // numéro que portait la ligne : ça, l'auditeur doit le lire.
  if(!l.imputationArbitree && !l.numeroAvant) return '';
  const parts=l.imputations.filter(p=>Math.abs(p.montant)>0.005);
  const reste=l.resteImpute>0.005?l.resteImpute:0;
  if(!parts.length && !reste) return '';
  const motifs=[...new Set(parts.map(p=>p.motif))];
  const morceaux=parts.map(p=>p.numero+' '+eurFr(p.montant));
  let t=morceaux.join(' + ');
  // La même tournure que les motifs du moteur : pointer, c'est mettre deux
  // écritures en face l'une de l'autre.
  const ou=(l.lettre&&l.lettre!==GL.POOL_NON_LETTRE)
    ?'en face de cette écriture'
    :'parmi les écritures non pointées de ce compte';
  if(reste) t=(t?t+' · ':'')+'non imputé '+eurFr(reste)
    +(parts.length?' (les factures qu’elle nomme ne doivent plus rien)'
      :' (aucune facture qu’elle nomme ne doit encore quelque chose)');
  if(motifs.length) t+=' — '+motifs.join(' ; ');
  if(l.numeroAvant && l.numeroAvant!==l.numero)
    t+=' — la ligne portait '+l.numeroAvant+', qui n’est pas '+ou;
  return t;
};

const creanceDuCompte=l=>{
  // 0. UNE ÉCRITURE QUI N'A PAS TOUT IMPUTÉ EST D'ABORD UNE ÉCRITURE À
  //    RAPPROCHER. Depuis que l'imputation plafonne à ce que la facture doit
  //    encore, un virement peut payer une facture ET laisser une part en
  //    l'air — la facture nommée qui manque au lot. Cette part fait sa propre
  //    créance ; sans ce passage, aucune ligne ne la portait et elle sortait
  //    de la balance publiée : 13 011,34 € de crédits qui disparaissaient du
  //    contrôle G. La ligne dit alors ce qu'elle laisse ouvert, et la colonne
  //    « Imputation du règlement » dit ce qu'elle a payé.
  if(l.resteImpute>0.005){ const r=l.brut&&parBrut.get(l.brut); if(r) return r; }
  // 1. La ligne nomme une facture, et cette facture a une créance dans son
  //    lot : c'est la sienne. Une facture au débit se retrouve ainsi
  //    elle-même ; un règlement se range sous la facture qu'il paie.
  if(l.numero){
    const liste=parGroupeCle.get(grp(l)+'|'+I.factureKey(l.numero));
    if(liste&&liste.length) return liste[Math.min(rangLigne.get(l)||1,liste.length)-1];
  }
  // 2. Sinon, la ligne porte SA propre créance — celle qui a été faite pour
  //    elle. C'est le cas d'un règlement qui nomme une facture absente du
  //    grand livre : il ne doit pas emprunter l'identité d'une voisine.
  //    NAFOUANTA MOILIME, qui nommait FA-550-2627, se retrouvait sur
  //    FA-550-2735, la facture d'un autre client du même pool.
  const propre=l.brut&&parBrut.get(l.brut); if(propre) return propre;
  if(!l.numero){ const s=parGroupeSolde.get(grp(l)); if(s) return s; }
  // 3. En dernier recours seulement.
  return parGroupe.get(l.cleGroupe)
    || (l.numero&&parCompteCle.get((l.compte||'')+'|'+I.factureKey(l.numero)))
    || null;
};
// Le libellé de compte, seule colonne que l'écriture à plat ne porte pas.
const libelleCompte=new Map();
for(const r of nouv.rows){ const k=String(r['N° de compte']||'').trim();
  if(k && !libelleCompte.has(k)) libelleCompte.set(k, r['Libellé de compte']||''); }

// ───────── les propositions de rapprochement ─────────
// Un règlement non lettré, et les créances ouvertes de son compte : le moteur
// comptable dit laquelle il solderait, et avec quel degré de certitude. C'est
// la matière du filtre « proposition de rapprochement » de la page.
// DEUX PROPOSITIONS NE SE TOUCHENT PAS.
//
// « Je veux une séparation nette entre 2 propositions de rapprochement »,
// 22/10/2026. Un séparateur au milieu de la ligne ne sépare rien : on lit une
// phrase. Chacune prend donc sa ligne, précédée d'une puce, et la cellule du
// classeur est mise au retour à la ligne (voir retoursLigne, plus bas).
const enListe = a => a.length>1 ? a.map(x=>'• '+x).join('\n') : (a[0]||'');

const nonPointes=plat.filter(l=>(l.credit||0)>0.01 && (l.lettre===GL.POOL_NON_LETTRE||!l.lettre));
const props=GL.propositionsRapprochement(nonPointes,cl,{parenteDeLAvoir:parenteExport});
const parLigne=new Map();
const raisonSeule=new Map();   // ligne → pourquoi rien n'est proposé
nonPointes.forEach((l,i)=>{ const p=props[i]; if(!p) return;
  // CHAQUE PROPOSITION SE LIT SÉPARÉMENT, ET AVEC SON MONTANT.
  //
  // « Fais un espace entre chaque proposition », 22/10/2026. Elles étaient
  // collées par un « + » qui les faisait lire comme une formule ; elles se
  // séparent maintenant, et chacune dit ce qu'elle doit encore — sans quoi
  // une somme de trois factures ne se vérifie pas à l'œil.
  const nums=(p.proposition||[]).map(c=>(c.numero||'(solde de compte)')
    +' · reste dû '+eurFr(c.resteDu||0)).filter(Boolean);
  // POURQUOI RIEN N'EST PROPOSÉ SE DIT AUSSI.
  //
  // La colonne « Justificatif du rapprochement » ne s'écrivait que lorsqu'une
  // proposition existait : 411 règlements et avoirs non lettrés n'en portaient
  // aucune et ne disaient pas pourquoi — ni « aucune créance ouverte sur ce
  // compte », ni « plusieurs factures de ce même montant », ni « la facture
  // annulée est soldée ». Le moteur calculait pourtant la phrase, elle
  // tombait dans le vide. Elle se pose maintenant sur la ligne, sans
  // proposition ni fiabilité, et la ligne n'entre dans aucun couple : il n'y a
  // rien à apparier, seulement quelque chose à lire.
  if(!nums.length){ if(p.raison) raisonSeule.set(l,p.raison); return; }
  parLigne.set(l, {quoi:enListe(nums), force:p.force||'', raison:p.raison||'',
    euros:(p.proposition||[]).reduce((a,c)=>a+(c.resteDu||0),0)}); });
console.log('propositions de rapprochement : '+parLigne.size+' sur '+nonPointes.length+' règlements non pointés');

// Une proposition ne se lit qu'en couple : la facture au débit, le règlement
// au crédit, l'une sous l'autre — c'est ainsi qu'elle pointe à l'œil. On
// numérote donc chaque proposition et on pose ce numéro sur LES DEUX lignes,
// celle du paiement et celle de la ou des factures proposées. Le couple se
// reconstitue alors sans rapprochement de chaînes dans la page.
const numNorm=n=>String(n||'').trim().toUpperCase();
const lignesAuDebit=new Map();     // compte|lettre|numéro → lignes au débit
for(const l of plat){ if((l.debit||0)<=0.01) continue;
  const k=(l.compte||'')+'|'+(l.lettre||GL.POOL_NON_LETTRE)+'|'+numNorm(l.numero);
  const a=lignesAuDebit.get(k)||[]; a.push(l); lignesAuDebit.set(k,a); }
// Depuis que chaque écriture sans facture fait SA créance, la créance sait de
// quelle ligne elle vient : c'est le lien le plus court et le plus sûr, bien
// meilleur qu'une recherche par compte + lettrage + numéro vide, qui ratissait
// tout le pool non lettré et renonçait au-delà de trois lignes.
const ligneDuBrut=new Map();
for(const l of plat) if(l.brut) ligneDuBrut.set(l.brut,l);
const rappro=new Map();            // ligne → numéros de rapprochement
// LE COUPLE SE LIT DES DEUX CÔTÉS.
//
// « J'ai le numéro de rapprochement, mais pas la cause », 22/10/2026. La
// proposition, sa fiabilité et sa raison n'étaient posées que sur le
// RÈGLEMENT : 1 224 lignes au débit — 601 factures et 623 autres écritures —
// affichaient un numéro de couple et rien pour l'expliquer, obligeant à aller
// chercher l'autre ligne. Chaque numéro garde donc de quoi se raconter sur
// les deux lignes qu'il relie.
const couple=new Map();            // n° de rapprochement → ce qu'il propose
const poser=(l,n)=>{ const a=rappro.get(l)||[]; a.push(n); rappro.set(l,a); };
let nRappro=0, sansLigne=0, apparies=0, trop=0;
nonPointes.forEach((l,i)=>{ const p=props[i]; if(!p||!parLigne.has(l)) return;
  const n=++nRappro; poser(l,n); let trouve=0;
  const q=parLigne.get(l);
  couple.set(n,{ reglement:'règlement du '+fr(l.date)+' · '+eurFr((l.credit||0)-(l.debit||0)),
                 force:q.force||'', raison:q.raison||'' });
  for(const c of (p.proposition||[])){
    // La créance vient d'une écriture précise : on va droit à elle.
    if(c.brutLigne){
      const m=ligneDuBrut.get(c.brutLigne);
      if(m&&(m.debit||0)>0.01){ poser(m,n); trouve++; continue; }
      if(m){ sansLigne++; continue; }   // la créance est un crédit : pas un couple
    }
    const k=(c.compte||'')+'|'+(c.lettre||GL.POOL_NON_LETTRE)+'|'+numNorm(c.numero);
    let lignes=lignesAuDebit.get(k);
    // Une créance SANS NUMÉRO n'est pas une facture : c'est le solde du compte,
    // et la clé attrape alors TOUTES les écritures non numérotées du compte.
    // Une ou deux, c'est bien la dette qui fait face au règlement et il faut la
    // voir ; quarante, ce n'est plus un couple mais le relevé du compte — un
    // seul règlement en traînait 86, et l'écran ne montrait plus que des
    // débits. Au-delà de trois, le règlement reste seul et sa proposition dit
    // « (solde de compte) ».
    if(lignes && !numNorm(c.numero) && lignes.length>3){ trop++; lignes=null; }
    if(!lignes||!lignes.length){ sansLigne++; continue; }
    for(const m of lignes) poser(m,n);
    trouve++;
  }
  if(trouve) apparies++;
});
console.log('rapprochements numérotés : '+nRappro+' · avec leur ligne au débit : '+apparies
  +' · sans ligne retrouvée : '+sansLigne+' · soldes de compte trop larges pour un couple : '+trop);

// Ce que la ligne au DÉBIT doit savoir de son couple. Plusieurs numéros sur
// une même facture — deux règlements qui la visent — se lisent l'un sous
// l'autre, chacun précédé de son numéro pour qu'on sache lequel dit quoi.
// Une facture peut être visée par BEAUCOUP de règlements — un compte de
// Transitions Pro en aligne des dizaines. Tout écrire faisait une cellule de
// plus de 32 767 caractères, qu'Excel refuse. On en montre cinq, et on dit
// combien il en reste : la liste complète se retrouve par le numéro, qui est
// là pour ça.
const MONTRE=5;
const autreCote=(l,quoi)=>{
  const ns=rappro.get(l)||[]; if(!ns.length) return '';
  const vus=new Set(), bouts=[];
  for(const n of ns){ const c=couple.get(n); if(!c) continue;
    const t=c[quoi]||''; if(!t) continue;
    // Deux numéros qui disent la même chose ne la disent qu'une fois.
    const b=ns.length>1?('n° '+n+' : '+t):t;
    if(!vus.has(b)){ vus.add(b); bouts.push(b); }
  }
  if(!bouts.length) return '';
  const reste=bouts.length-MONTRE;
  const vus2=bouts.slice(0,MONTRE);
  if(reste>0) vus2.push('… et '+reste+' autre'+(reste>1?'s':'')+' rapprochement'
    +(reste>1?'s':'')+' proposé'+(reste>1?'s':'')+' sur cette ligne');
  const t=enListe(vus2);
  // Garde-fou dur : Excel refuse une cellule au-delà de 32 767 caractères.
  return t.length>32000?t.slice(0,31990)+' […]':t;
};

// QUELLE RÈGLE A DATÉ CETTE LIGNE.
//
// Le tableau des règles publie, en face de chacune, le nombre d'écritures
// qu'elle a réellement datées. Ce décompte se faisait DANS LA PAGE, par des
// expressions régulières sur le texte français du motif — et il mentait :
//   · « Encaissement · daté à la dernière date de son libellé » contient le
//     mot « libellé », donc 2 782 encaissements étaient comptés comme un repli
//     de libellé ; 212 autres, qui ne contiennent aucun mot reconnu, tombaient
//     sous « barème du dispositif ». Un encaissement ne relève ni de l'un ni
//     de l'autre : il porte sa propre date, et c'est une règle à part entière
//     qui ne figurait même pas au tableau.
//   · dix lignes « dispositif non qualifié » étaient comptées sous le barème,
//     alors que leur motif dit justement qu'aucun dispositif n'était qualifié.
//
// Le rang se décide donc ici, sur les champs STRUCTURÉS que le moteur rend —
// la base retenue et la source du repli — et non sur une phrase ; et il se
// décide une seule fois, pour le classeur comme pour la page.
const parRang=new Map(), parOrigine=new Map();
// LE RANG SUIT L'ORDRE DU CALCUL, 03/11/2026 : la règle de l'encaissement a
// été retirée, la facture tardive ouvre la liste, et le repli a de nouveau
// deux rangs — la dernière date du libellé, puis l'échéance Pennylane.
//
// Le rang du repli se lit sur la SOURCE du repli, un champ structuré, et non
// sur la phrase française du motif : c'est cette lecture-là qui rangeait
// autrefois 2 782 encaissements sous un repli de libellé.
const rangDeLaLigne=src=>{
  const m=String(src.echeanceMotif||'');
  if(/apr[èe]s la fin de formation|post[ée]rieure|aucune date de formation/i.test(m)) return '1';
  if(/mandat de pr/i.test(m)) return '2';
  if(src.echeanceBase==='echeance1')
    return src.echeance1Source==='libellé' ? '4' : '5';
  return '3';
};

const principale=[];
for(let i=0;i<plat.length;i++){
  const l=plat[i], e=lignesEcr[i]||{}, B=l.brut||{};
  // L'ordre compte, et c'est l'ordre de sa règle du 20/10/2026 : « pour les
  // date d'echeance il faut etre précis et ne récup que les infos de la
  // ligne ». La créance de SON numéro d'abord ; à défaut SA PROPRE créance,
  // celle qui a été faite pour cette écriture-là ; et seulement ensuite celle
  // du lot. Ce dernier repli était atteint dès que le numéro cité n'avait pas
  // de créance ouverte — le cas de tout avoir : 192 écritures d'avoir
  // affichaient la formation d'une facture voisine de leur lettrage.
  const srcNumero=l.numero&&parCle.get(I.factureKey(l.numero));
  const srcSienne=l.brut&&parBrut.get(l.brut);
  const srcSolde=!l.numero&&parGroupeSolde.get(grp(l));
  const srcLot=parGroupe.get(l.cleGroupe);
  // Même ordre que `creanceDuCompte` : une écriture qui laisse une part non
  // imputée est d'abord cette part-là. Les deux doivent désigner LA MÊME
  // créance, sinon la ligne annoncerait une clé et le reste dû d'une autre.
  const src0=(l.resteImpute>0.005&&srcSienne)||srcNumero||srcSienne||srcSolde||srcLot||{};
  // CE QUI NE NOMME RIEN N'EMPRUNTE PAS LES DATES D'UNE VOISINE.
  //
  // Quand aucun des trois premiers chemins n'aboutit, il ne reste que la
  // facture du lot : une facture que la ligne ne cite pas, dont elle n'est
  // pas le règlement nommé, et qui se trouve seulement dans le même lettrage.
  // Vingt-sept écritures (212 908,78 €) portaient ainsi les dates de
  // formation d'une facture voisine. « Pour les date d'echeance il faut etre
  // précis et ne récup que les infos de la ligne », 20/10/2026.
  //
  // Le dispositif, lui, continue de se lire ailleurs — « pour les type de
  // financement tu peux voir sur d'autre ligne du mm compte », même jour.
  // Ce sont les DATES qui ne s'empruntent pas.
  // Et la ligne qui NOMME une facture introuvable n'emprunte pas davantage :
  // « facture de la ligne, pas d'une autre ligne », 21/10/2026.
  const datesEmpruntees=!srcNumero && !srcSienne && !srcSolde && !!srcLot;
  // Quand aucune facture ne date la ligne, la ligne se date elle-même :
  // l'échéance 1, portée par l'écriture, avec son motif.
  // Quand aucune créance ne porte la ligne — un lot soldé à zéro, par exemple —
  // c'est l'écriture elle-même qui a été classée et datée. Lire la créance
  // absente faisait dire « dispositif à qualifier » à une ligne que la
  // facturation venait pourtant de classer.
  const propre=creanceDuCompte(l);
  const src={...src0,
    financement: src0.financement||e.financement||null,
    typeClient: src0.typeClient||e.typeClient||null,
    numero: src0.numero||e.numeroFacture||l.numero||'',
    sansNumero: src0.financement?src0.sansNumero:!l.numero,
    dateEcheance: src0.dateEcheance||e.dateEcheance||null,
    // Ce qui justifie la date vient de LA MÊME source que la date : base,
    // délai, origine et motif ensemble. Seuls l'origine et le motif suivaient
    // l'écriture ; la base et le délai restaient ceux de la créance — vides
    // quand aucune créance ne porte la ligne. Trente-trois lignes affichaient
    // donc une échéance sans sa base ni sa date de base, et « Détail du
    // calcul » n'y montrait qu'une date toute seule.
    echeanceBase: src0.dateEcheance?src0.echeanceBase:(e.echeanceBase||''),
    echeanceJours: src0.dateEcheance?src0.echeanceJours:(e.echeanceJours),
    // Et les dates qui ONT SERVI de base, sinon la colonne annonce « début de
    // formation » sans dire de quand : quatre avoirs repêchés par la
    // facturation portaient une base muette.
    dateDebutFormation: src0.dateDebutFormation||(src0.dateEcheance?null:(e.dateDebutFormationSource||null)),
    dateFinFormation: src0.dateFinFormation||(src0.dateEcheance?null:(e.dateFinFormationSource||null)),
    dateFactureFacturation: src0.dateFactureFacturation
      ||(src0.dateEcheance?null:(e.dateFactureFacturationSource||null)),
    echeanceOrigine: src0.dateEcheance?src0.echeanceOrigine:(e.echeanceOrigine||''),
    echeanceMotif: src0.dateEcheance?src0.echeanceMotif:(e.echeanceMotif||'')};
  // L'ENCAISSEMENT NE SE DATE PLUS LUI-MÊME, 03/11/2026 : « j'aimerais que tu
  // enlève la règle numero 1 : Encaissement → sa date d'encaissement ». La
  // règle a été retirée du calcul, et avec elle la base « date de
  // l'encaissement ». Un encaissement suit désormais le chemin commun : la
  // facture qu'il nomme le date, à défaut sa propre créance, et à défaut
  // encore le repli de la ligne — dernière date du libellé, puis échéance
  // Pennylane, puis date de la ligne.
  //
  // Ce que la ligne NOMME continue de la dater : « facture de la ligne, pas
  // d'une autre ligne » (21/10/2026), et `datesEmpruntees` interdit toujours
  // d'aller chercher la facture du lettrage.

  // ── UN AVOIR VIEILLIT AVEC LA FACTURE QU'IL ANNULE ──
  //
  // Quand cette facture porte ses dates de formation, le barème s'applique et
  // l'avoir tombe sur la même échéance qu'elle : c'est déjà le cas de 4 424
  // avoirs. Quand elle n'en porte aucune — neuf avoirs, 45 346,00 € — l'avoir
  // retombait sur SA date d'enregistrement, le jour de la saisie comptable, et
  // paraissait tout neuf à côté d'une facture de l'an passé. L'export Sellsy
  // des avoirs nomme la facture parente, et l'export des factures la date :
  // c'est cette date-là qui vaut, et la ligne le dit.
  {
    const kAv=l.numero?I.factureKey(l.numero):'';
    const pa=kAv?datesDeLaParente.get(kAv):null;
    if(l.nature==='avoir' && pa && !pa.dateDebutFormation && !pa.dateFinFormation && pa.dateFacture){
      src.dateEcheance=pa.dateFacture;
      src.echeanceBase='dateFactureFacturation';
      src.dateFactureFacturation=pa.dateFacture;
      src.echeanceJours=0;
      src.echeanceOrigine='Règle';
      src.echeanceMotif='avoir daté par la facture qu’il annule, '+pa.parente
        +' — elle ne porte pas de dates de formation';
    }
  }

  // ── LES DATES D'UNE VOISINE NE SE PORTENT PAS ──
  //
  // (voir « ce qui ne nomme rien n'emprunte pas » plus haut)
  if(datesEmpruntees){
    src.dateDebutFormation=l.dateDebutFormation||null;
    src.dateFinFormation=l.dateFinFormation||null;
    src.dateFactureFacturation=null;
    // Et l'échéance redevient celle de la ligne : son échéance 1, c'est-à-dire
    // la dernière date de SON libellé, sinon sa date d'enregistrement. C'est
    // la réponse qu'elle a donnée elle-même — « date d'enregistrement du
    // coup ? », 21/10/2026 — là où le libellé ne dit rien.
    src.dateEcheanceRepli=l.dateEcheanceRepli||null;
    src.echeance1Source=l.echeance1Source||'';
    src.echeance1Jours=l.echeance1Jours||0;
    // L'écriture à plat a été classée, elle aussi, par la facture du lot :
    // reprendre SA base laissait la ligne annoncer « date de facture de la
    // facturation » avec une case vide à côté — une base sans date, pire que
    // la date d'une voisine. Le repli est donc entier : l'échéance 1 de la
    // ligne, et rien d'autre.
    // La garde « sauf un règlement » est tombée avec la règle de
    // l'encaissement, 03/11/2026 : elle n'existait que parce que l'encaissement
    // était déjà daté plus haut. Sans elle, un règlement qui n'a que la facture
    // du lettrage retombe comme les autres sur SON échéance 1, au lieu de
    // garder les dates d'une voisine.
    src.dateEcheance=GL.echeanceDuRepli(l);
    src.echeanceBase=l.dateEcheanceRepli?'echeance1':'';
    src.echeanceJours=l.dateEcheanceRepli?(l.echeance1Jours||0):0;
    src.echeanceOrigine=l.dateEcheanceRepli?'Règle':'';
    src.echeanceMotif=l.dateEcheanceRepli
      ? R.motifEcheance1(l.echeance1Source,l.echeance1Jours||0) : '';
  }

  // ── CE QUE LA LIGNE ANNONCE, LA LIGNE DOIT LE PORTER ──
  //
  // « Dernière date du libellé, sinon la date de l'écriture » est une phrase
  // qui se vérifie SUR LA LIGNE : l'auditeur relit le libellé, il doit y
  // retrouver la date. Dix-huit lignes (37 602,33 €) annonçaient cette base
  // en affichant la date d'une AUTRE écriture — une seconde écriture au même
  // numéro de facture, ou la facture du lettrage. « À corriger pour rester ds
  // les regles », 21/10/2026. Quand la base se lit sur la ligne, c'est la
  // ligne qui la fournit.
  if(src.echeanceBase==='echeance1' && l.dateEcheanceRepli
     && +(src.dateEcheanceRepli||src.dateEcheance)!== +l.dateEcheanceRepli){
    // La base affichée se lit dans « dateEcheanceRepli » : la poser seule
    // laissait la colonne annoncer encore la date de la voisine.
    src.dateEcheanceRepli=l.dateEcheanceRepli;
    src.dateEcheance=GL.echeanceDuRepli(l);
    src.echeance1Source=l.echeance1Source||'';
    src.echeance1Jours=l.echeance1Jours||0;
    src.echeanceJours=l.echeance1Jours||0;
    src.echeanceOrigine='Règle';
    src.echeanceMotif=R.motifEcheance1(l.echeance1Source,l.echeance1Jours||0);
  }

  // UNE BASE ANNONCÉE PORTE SA DATE.
  //
  // Une créance — ou une règle posée plus haut — peut annoncer « fin de formation » sans porter la date de fin
  // de formation : son échéance lui est venue du classement de l'écriture, qui
  // la connaissait, et le report ne gardait cette date que si la créance
  // n'avait pas d'échéance à elle. Dix lignes annonçaient ainsi une base avec
  // la case date vide — invisibles tant qu'un repli les recouvrait, à nu dès
  // que l'encaissement a cessé de se dater lui-même. L'écriture a la date :
  // on la reprend, et seulement pour la base qui la réclame.
  if(src.echeanceBase && !valeurBase(src)){
    const dOu={dateDebutFormation:'dateDebutFormationSource',
               dateFinFormation:'dateFinFormationSource',
               dateFacture:'dateFactureFacturationSource',
               dateFactureFacturation:'dateFactureFacturationSource'}[src.echeanceBase];
    // La date que l'écriture a gardée, si elle l'a gardée.
    let v=dOu?e[dOu]:null;
    // Sinon, elle se reconstruit : une échéance est une base plus un délai,
    // donc la base est l'échéance moins le délai. C'est l'égalité que le
    // contrôle A vérifie ligne à ligne — la date retrouvée est donc, par
    // construction, exactement celle qui a servi.
    if(!v && src.dateEcheance) v=new Date(+new Date(src.dateEcheance)-(src.echeanceJours||0)*86400000);
    if(v){
      if(src.echeanceBase==='dateDebutFormation') src.dateDebutFormation=v;
      else if(src.echeanceBase==='dateFinFormation') src.dateFinFormation=v;
      else if(src.echeanceBase==='dateFacture') src.dateFacture=v;
      else if(src.echeanceBase==='dateFactureFacturation') src.dateFactureFacturation=v;
    }
  }
  const o={
    // ── vos colonnes, dans votre ordre ──
    'N° de compte':l.compte||'',
    'Libellé de compte':libelleCompte.get(l.compte)||l.tiers||'',
    'Date':fr(l.date),
    'Journal':l.journal||'',
    'Libellé de pièce':B.libellePiece||'',
    'Libellé de ligne':B.libelleLigne||'',
    'N° de pièce':B.numeroPiece||'',
    'N° de facture':l.numero||'',
    'Taux d’attribution TVA':B.tauxTva==null?'':B.tauxTva,
    'Let.':l.lettre||'',
    'Devise':B.devise||'',
    'Taux de change':B.tauxChange==null?'':B.tauxChange,
    'Débit':ar(l.debit),
    'Crédit':ar(l.credit),
    // L'export Pennylane ne porte pas de colonne « balance » : la colonne
    // sortait vide sur les 16 080 lignes. Sa règle du 20/10/2026 : « solde est
    // vide, il faut faire débit - crédit ». Le solde de l'écriture est donc
    // calculé, pas recopié.
    'Solde':ar((l.debit||0)-(l.credit||0)),
    'Catégories analytiques':B.categories||'',
    'Identifiant du tiers':l.identifiantTiers||'',
    'Tiers':l.tiers||'',
    'SIREN':l.siren||'',
    'Date d’enregistrement':fr(B.dateEnregistrement),
    'Auteur':B.auteur||'',
    'Débit en devise d’origine':B.debitDevise==null?'':B.debitDevise,
    'Crédit en devise d’origine':B.creditDevise==null?'':B.creditDevise,
    'Date d’échéance':fr(l.dateEcheanceFichier),
    // ── le classement ──
    '— CLASSEMENT —':'',
    'Nature de l’écriture':l.nature||'',
    // Un type de financement entraîne son type de client : si ni l'écriture
    // ni la créance ne le portent, le barème le donne. Et le résultat doit
    // être l'un de ses trois types, pas un quatrième : « Alternance » seul ne
    // dit pas si l'alternance est financée par l'OPCO, par l'entreprise ou par
    // l'alternant, et le laisser passer ouvrait une catégorie de fait, à
    // quatre écritures. Sa règle pour ce cas est d'écrire « à compléter ».
    'Type de client':troisTypes(e.typeClient||src.typeClient
      ||R.categorieDe(e.financement||src.financement,RG)||''),
    'Type de financement':lab(e.financement||src.financement||null),
    // Sa décision prime sur l'origine de l'écriture. Sans cela, une créance
    // qu'elle a complétée à la main portait « Hérité de la facture du même
    // lettrage » : la balance appliquait bien son choix, mais la ligne ne le
    // disait plus — 15 décisions sur 34 devenaient invisibles à l'audit.
    'Origine du classement':(src.origineClassement||'').startsWith('Complété à la main')
      ? src.origineClassement : (e.origineClassement||src.origineClassement||''),
    'Justificatif du classement':(src.origineClassement||'').startsWith('Complété à la main')
      ? (src.preuveClassement||'') : (e.preuveClassement||src.preuveClassement||''),
    // La facture à laquelle la ligne est RATTACHÉE, et seulement si quelque
    // chose le prouve. « Ce n'est pas parce que c'est le même client que c'est
    // la même facture », 20/10/2026.
    //
    // Deux preuves, pas une de plus : la ligne NOMME cette facture, ou elle est
    // LETTRÉE avec elle — un lettrage est un rapprochement fait par la compta.
    // Hors de là, la colonne reste vide : c'est un lettrage à faire, et elle
    // doit le laisser voir. Huit virements SEPA du compte Alma, sans numéro et
    // sans lien entre eux, affichaient tous FACT-2506-10079 ; 98 avoirs du
    // pool non lettré étaient collés à une facture qu'ils ne nomment pas.
    'Facture rattachée':rattachee(l),
    // CE QUE LE RÈGLEMENT A PAYÉ, FACTURE PAR FACTURE.
    //
    // « Un paiement peut être pour plusieurs factures », 21/10/2026. Dès qu'il
    // y a eu quelque chose à arbitrer — plusieurs factures nommées — la ligne
    // doit dire ce qu'elle a payé à chacune, et ce qu'elle n'a imputé sur
    // aucune. Sa règle : « à chaque fois qu'il y a un nb de facture, je dois
    // pv savoir de quelle facture il s'agit ». La colonne reste vide sur les
    // 15 942 lignes qui n'ont rien à arbitrer.
    'Imputation du règlement':imputationLisible(l),
    // ── l'échéance, justifiée ──
    '— ÉCHÉANCE —':'',
    'Date d’échéance recalculée':fr(src.dateEcheance),
    'Jours de retard':retard(src)==null?'':retard(src),
    'Tranche d’ancienneté':tranche(src),
    'Barème du dispositif':bareme(src),
    'Base de calcul retenue':src.echeanceBase?(BASES[src.echeanceBase]||src.echeanceBase):'',
    'Date de la base retenue':fr(valeurBase(src)),
    'Délai appliqué (jours)':src.echeanceJours==null?'':src.echeanceJours,
    // L'exception ou le repli se lit contre le délai qu'il a remplacé, pas
    // trois colonnes plus loin. « Motif de l'écart au barème » a disparu : il
    // ne disait rien que celle-ci ne dise déjà, et restait vide 16 047 fois.
    'Règle de datation appliquée':motifExplicite(src),
    'Détail du calcul':calcul(src),
    'Date de début de formation':fr(src.dateDebutFormation),
    'Date de fin de formation':fr(src.dateFinFormation),
    'Date de facture (facturation)':fr(src.dateFactureFacturation),
    // Une créance que la balance compte dans « À classer » doit pouvoir être
    // complétée, même quand SON ÉCRITURE a été classée par ailleurs. Deux
    // d'entre elles — NEXORIS et David Jouve, 5 478 € au crédit — n'avaient
    // aucune ligne signalée : le compte n'a reçu qu'un règlement citant une
    // facture jamais passée au débit, la ligne héritait du classement de cette
    // facture, et la créance, elle, restait « À classer » sans que rien ne le
    // dise. Invisible au filtre, donc incomplétable.
    [A_COMPLETER]:aCompleter(src)
      || ((src0&&src0.compte&&!src0.financement&&Math.abs(src0.resteDu||0)>0.005)
          ? 'type de financement de la créance à qualifier' : '')
      || (troisTypes(e.typeClient||src.typeClient
            ||R.categorieDe(e.financement||src.financement,RG)||'')===''
          && (e.financement||src.financement)
          ? '« '+lab(e.financement||src.financement)
            +' » ne désigne pas encore un de vos trois types de client' : ''),
    'N° de rapprochement':(rappro.get(l)||[]).join(' · '),
    // Les trois colonnes se remplissent des DEUX côtés du couple : sur le
    // règlement, ce qu'il solderait ; sur la facture, le règlement qui la
    // solderait. Même numéro, même fiabilité, même raison — lue de l'autre
    // bout.
    'Proposition de rapprochement':(parLigne.get(l)||{}).quoi||autreCote(l,'reglement'),
    'Fiabilité du rapprochement':(parLigne.get(l)||{}).force||autreCote(l,'force'),
    'Justificatif du rapprochement':(parLigne.get(l)||{}).raison||autreCote(l,'raison')
      ||raisonSeule.get(l)||'',
    'Reste dû de la créance':propre?ar(propre.resteDu):'',
    // La sous-catégorie et la tranche DE LA CRÉANCE, et non celles que la
    // ligne affiche. Les deux diffèrent : quand la créance n'est pas classée,
    // la ligne retombe sur le classement de son écriture — « B2C-Entreprise »
    // s'affichait sur une créance que la balance compte dans « À classer ».
    // Un complément doit déplacer le montant depuis la ligne de synthèse où il
    // est réellement compté, pas depuis celle que l'écriture donne à voir.
    'Type de financement de la créance':propre?lab(propre.financement):'',
    // Et sa CATÉGORIE, pour la même raison. La page la devinait en rattachant
    // chaque sous-catégorie à la catégorie de la première ligne rencontrée :
    // les 31 créances « ETAT » tombaient toutes sous une seule des deux
    // catégories qu'elles portent réellement (29 B2C-Entreprise, 2 B2B), et
    // la balance par catégorie s'écartait de celle par sous-catégorie.
    // Chaque créance porte maintenant la sienne, lisible sur la ligne.
    // Le même garde-fou que sur la ligne : ses trois types, et rien d'autre.
    // Une créance « À classer » n'a pas de dispositif, donc pas de type — et
    // « Inconnu » n'est pas un type de client, c'est une absence.
    'Type de client de la créance':troisTypes(propre?(propre.typeClient||R.categorieDe(propre.financement,RG)||''):''),
    // L'ancienneté DE LA CRÉANCE, et non celle de la ligne : c'est elle qui
    // ordonne l'imputation des crédits non rattachés dans le calcul de la
    // provision. La ligne pouvait être un encaissement — daté de sa propre
    // date depuis le 20/10/2026 — et l'ordre d'imputation s'en trouvait
    // changé : 1 567,51 € d'écart entre la page et le contrôle.
    'Nature de la créance':natureCreance(propre),
    'Jours de retard de la créance':propre?(retard(propre)==null?'':retard(propre)):'',
    'Tranche de la créance':propre?tranche(propre):'',
    // L'identité de la créance, telle que le moteur la forme : compte, lettre
    // de lettrage, numéro. Sans elle, la page ne peut pas réagréger — plusieurs
    // écritures portent le même reste dû, et les compter une fois chacune
    // gonflait le total. Avec elle, la page refait la balance à partir des
    // lignes, et une ligne complétée déplace son montant sous les yeux.
    'Clé de la créance':propre?(cleDe.get(propre)||grp(propre)+'|'+(propre.numero||'')):'',
    // Le lien vers la facture dans Pennylane. TOUJOURS posée, même vide : les
    // colonnes du JSON sortent des clés de la PREMIÈRE ligne seulement, et une
    // clé qui n'apparaîtrait qu'à la quarantième disparaîtrait pour tout le
    // monde.
    //
    // Deux exports, deux comportements, et il faut les distinguer. Celui que
    // la PAGE propose coupe les colonnes à « N° de rapprochement » : la
    // nouvelle, placée en dernier, n'y entre pas. Le CLASSEUR que cette
    // construction écrit, lui, balaie toutes les clés de toutes les lignes :
    // il la reçoit, en 58e colonne de l'onglet « Balance âgée ligne à ligne ».
    // C'est voulu — une adresse cliquable depuis le tableur sert — mais ce
    // n'est pas ce qu'un premier commentaire affirmait ici, et la vérification
    // a tranché : 58 colonnes, « Lien Pennylane » à l'index 57.
    'Lien Pennylane':lienPennylane(l.numero),
  };
  principale.push(o);
  if(src.dateEcheance){ const g=rangDeLaLigne(src); parRang.set(g,(parRang.get(g)||0)+1); }
  { const og=String(o['Origine du classement']||''); parOrigine.set(og,(parOrigine.get(og)||0)+1); }
}
console.log('feuille principale : '+principale.length+' lignes × '+Object.keys(principale[0]).length+' colonnes');
fs.writeFileSync('principale.json',JSON.stringify({n:principale.length}));

// ───────── les autres onglets ─────────
const ligneCreance=c=>({
  [A_COMPLETER]:aCompleter(c),
  'Facture':c.numero||'', 'Client':c.tiers||'', 'N° de compte':c.compte||'',
  'Identifiant du tiers':c.identifiantTiers||'', 'Lettrage':c.lettre||'', 'SIREN':c.siren||'',
  'Nature':natureCreance(c),
  'Type de client':c.typeClient||R.categorieDe(c.financement,RG)||'', 'Type de financement':lab(c.financement),
  'Origine du classement':c.origineClassement||'', 'Justificatif du classement':c.preuveClassement||'',
  'Montant facture':ar(c.montant), 'Restant dû':ar(c.resteDu),
  'Date de facture':fr(c.dateFacture), 'Début de formation':fr(c.dateDebutFormation),
  'Fin de formation':fr(c.dateFinFormation), 'Date de facture (facturation)':fr(c.dateFactureFacturation),
  'Échéance du grand livre':fr(c.dateEcheanceGrandLivre),
  'Barème du dispositif':bareme(c), 'Base de calcul retenue':c.echeanceBase?(BASES[c.echeanceBase]||c.echeanceBase):'',
  'Date de la base retenue':fr(valeurBase(c)), 'Délai appliqué (jours)':c.echeanceJours==null?'':c.echeanceJours,
  'Règle de datation appliquée':motifExplicite(c),
  'Échéance recalculée':fr(c.dateEcheance), 'Détail du calcul':calcul(c),
  'Jours de retard':retard(c)==null?'':retard(c), 'Tranche':tranche(c),
  'Libellé de l’écriture':c.libelle||'', 'Journal':c.journal||'',
});
const bal=GL.balanceAgee(cl,REF,RG);
const balCat=GL.balanceAgee(cl,REF,RG,'categorie');
const buckets=R.AGING_BUCKETS.filter(b=>b.key!=='nonEchu');
// La part du NOMBRE de créances que porte la ligne. Sa règle, le 16/10/2026 :
// « 3 324 créances en B2C : 3 324 / 5 525 ». Écrite en fraction de 1 et
// formatée en pourcentage par Excel, pour qu'elle reste calculable.
const ligneSynth=(r,col,total)=>{ const o={}; o[col]=r.label;
  o['Restant dû']=ar(r.total); o['Échu']=ar(r.echu);
  for(const b of buckets) o[b.label]=ar(r.buckets[b.key]);
  o['Non échu']=ar(r.nonEchu); o['dont créditeur']=ar(r.crediteur||0);
  o['Sans date']=ar(r.sansDate||0);
  // « Une créance c'est là il y a une facture, qu'elle ait des paiements ou
  // pas » — « pas d'avoir par contre », 21/10/2026. Le compteur ne retient
  // donc que les factures : les avoirs et les lignes sans numéro pèsent leur
  // montant dans le restant dû, mais ne sont pas des créances.
  o['Créances']=r.nbFactures;
  o['Part des créances']=(total&&total.nbFactures)
    ?Math.round(r.nbFactures/total.nbFactures*10000)/10000:'';
  return o; };
const wb=X.utils.book_new();
// Excel refuse un nom d'onglet au-delà de 31 caractères. Le tronquer en
// silence donnait « Balance âgée par type de financ » : on le refuse plutôt,
// pour que l'onglet soit nommé et non coupé.
// ───────── le barème de provision ─────────
//
// Son tableau « Règles de provision Groupe », reçu le 16/10/2026. Les quatre
// fenêtres coïncident exactement avec les tranches d'ancienneté déjà en
// place : chacune est la somme de tranches entières, rien n'est à recouper
// ni à proratiser. En deçà de 121 jours, aucune provision.
//
// Le rattachement des quinze types de financement aux trois familles n'est
// plus une supposition : ce sont ses trois types de client, qu'elle a dictés
// le 16/10/2026. Il se modifie malgré tout dans la page, section
// « Paramètres ».
//
// Il est posé ICI, avant le classeur, parce que le classeur le publie
// désormais : « l'imputation pour provision — mets-moi les règles dans
// l'export », 21/10/2026. Une seule définition, lue par l'onglet et par la
// page : les deux ne peuvent pas diverger.
const PROVISION={
  confirme:true,
  fenetres:[
    {label:'121 - 180 j', tranches:['4 à 6 mois']},
    {label:'181 - 360 j', tranches:['6 à 12 mois']},
    {label:'361 - 720 j', tranches:['12 à 18 mois','18 à 24 mois']},
    {label:'> 720 j',     tranches:['24 à 36 mois','36 à 48 mois','> 48 mois']},
  ],
  // Son tableau du groupe nomme les trois familles B2C, ETATIQUE et B2B. Ce
  // sont exactement ses trois types de client : « Financement personnel »
  // pour B2C, « Corporate » pour B2B. On les appelle donc comme elle les
  // appelle dans la balance, pour n'avoir qu'un vocabulaire.
  //
  // « oui tu met interco ds sa propre famille à 0% », 14/12/2026.
  //
  // L'intragroupe était rangé dans Corporate, donc provisionné à 40, 40, 90 et
  // 100 % — alors qu'une créance sur une société du groupe ne se déprécie pas.
  // Il a sa famille, à zéro dans les quatre fenêtres, comme dans le modèle
  // qu'elle a confirmé le 12/11/2026 et comme dans la balance aux règles du
  // commissaire, qui l'isolait déjà. Les deux doctrines lisent désormais le
  // même barème.
  //
  // B2C-Perso revient du même coup dans Financement personnel : il n'était
  // dans AUCUNE famille, donc hors provision par oubli et non par règle.
  //
  // Mesuré le 14/12/2026 sur l'arrêté du 30/06 et sur la balance du jour :
  // aucune créance ouverte ne porte ces quatre dispositifs, l'écart vaut donc
  // zéro euro aujourd'hui. C'est la règle qu'on remet d'aplomb, pas un chiffre.
  taux:{'Étatique':[0,0,0.50,1],'Corporate':[0.40,0.40,0.90,1],
        'Financement personnel':[0.20,0.40,0.90,1],'Interco':[0,0,0,0]},
  familles:{
    'Étatique':['Transition Pro','AIF','POEI','CPF','Region',
                'OPCO - Alternance','OPCO','ETAT','Agefiph'],
    'Corporate':['B2B','B2C-Entreprise','Corporate - Alternance',
                 'Corporate — financement à préciser'],
    'Financement personnel':['Financement personnel','B2C-Perso','Perso-Alternance'],
    'Interco':['Interco','Interne - DST Allemagne'],
  },
};

// Les taux qu'elle a réglés dans la page, famille par famille et fenêtre par
// fenêtre. Seuls les nombres sont repris : une famille que l'instantané ne
// connaît pas garde le taux écrit ci-dessus.
{
  const p=paramDit('provision');
  const pris=[];
  // Une famille que la page connaît et que le code ignore est reprise telle
  // quelle, taux compris : c'est ainsi qu'Interco a pu rester dans Corporate
  // ici pendant que la page le donnait à part. Le barème de la page fait foi.
  if(p && p.taux) for(const [fam,t] of Object.entries(p.taux)){
    if(!Array.isArray(t)) continue;
    const avant=(PROVISION.taux[fam]||[]).join('/');
    PROVISION.taux[fam]=(PROVISION.taux[fam]||t.map(()=>0))
      .map((v,i)=>typeof t[i]==='number'?t[i]:v);
    if(PROVISION.taux[fam].join('/')!==avant) pris.push(fam);
  }
  const refaites=[];
  if(p && p.familles) for(const [fam,liste] of Object.entries(p.familles)){
    if(!Array.isArray(liste) || !liste.length) continue;
    const avant=(PROVISION.familles[fam]||[]).join('|');
    if(liste.join('|')===avant) continue;
    PROVISION.familles[fam]=liste.slice(); refaites.push(fam);
  }
  // Un dispositif que la page a déplacé d'une famille à l'autre ne doit pas
  // rester dans les deux : sinon la première rencontrée le prend, et le
  // déplacement ne sert à rien.
  if(refaites.length) for(const fam of refaites)
    for(const autre of Object.keys(PROVISION.familles)){
      if(autre===fam) continue;
      PROVISION.familles[autre]=PROVISION.familles[autre]
        .filter(x=>PROVISION.familles[fam].indexOf(x)<0);
    }
  if(p) console.log('taux de provision : réglés dans la page le '+(p.quand||'?')
    +(pris.length?' · repris ici pour '+pris.join(' · '):' · identiques à ceux du code')
    +(refaites.length?' · familles reprises : '+refaites.join(' · '):''));
  for(const [fam,l] of Object.entries(PROVISION.familles))
    console.log('   famille '+fam.padEnd(24)+(PROVISION.taux[fam]||[]).join(' / ')
      +'   — '+l.join(', '));
}

const add=(nom,rows)=>{
  if(nom.length>31) throw new Error('onglet trop long pour Excel ('+nom.length+' caractères) : '+nom);
  return X.utils.book_append_sheet(wb,X.utils.json_to_sheet(rows.length?rows:[{'':'(aucune ligne)'}]),nom);
};

// Le premier onglet est la balance âgée telle que vous la lisez : par type de
// client — B2C, B2C - Entreprise, B2B, POEI, Alternance, Interco. Les
// sous-catégories viennent ensuite, puis le détail ligne à ligne.
// Ses trois types de client, dictés le 16/10/2026 : « étatique : Transition
// Pro, AIF, POEI, CPF, Region, OPCO alternance, OPCO, ETAT, Agefiph ;
// Corporate : B2B, B2C entreprise, Corporate alternance, Interco ;
// Financement personnel : B2C perso, Perso alternance ». Les quinze types de
// financement y sont tous, et une seule fois.
const ORDRE=['Étatique','Corporate','Financement personnel'];
const rang=l=>{const i=ORDRE.indexOf(l); return i<0?ORDRE.length+1:i;};
const catRows=[...balCat.rows].sort((a,b)=>rang(a.label)-rang(b.label)||b.total-a.total);
// Une catégorie sans créance ouverte figure quand même, à zéro : son absence
// se lit alors comme un fait, pas comme un oubli.
const vide=l=>({label:l,total:0,echu:0,nonEchu:0,nb:0,nbFactures:0,nbAvoirs:0,nbSansFacture:0,crediteur:0,sansDate:0,
  buckets:Object.fromEntries(R.AGING_BUCKETS.map(b=>[b.key,0]))});
for(const l of ORDRE) if(!catRows.some(r=>r.label===l)) catRows.splice(rang(l),0,vide(l));
// Une ligne « À classer » à zéro ne dit rien : elle sort du tableau. Les six
// types de client restent, eux, affichés à zéro — leur absence se lirait comme
// un oubli alors qu'elle est un fait.
const aQuelqueChose=r=>!(r.label==='À classer' && !r.nb && Math.abs(r.total)<0.005);
add('Balance âgée',[...catRows.filter(aQuelqueChose).map(r=>ligneSynth(r,'Type de client',balCat.total)),
  ligneSynth(balCat.total,'Type de client',balCat.total)]);
add('Balance âgée par financement',[...bal.rows.filter(aQuelqueChose).map(r=>ligneSynth(r,'Type de financement',bal.total)),
  ligneSynth(bal.total,'Type de financement',bal.total)]);
add('Balance âgée ligne à ligne',principale);
add('Créances',cl.map(ligneCreance));
add('À classer',cl.filter(c=>!c.financement).map(ligneCreance));
// « À classer » liste les CRÉANCES sans dispositif ; « Type de financement à
// compléter », les ÉCRITURES que la page signale. Les deux filtres étaient devenus le même et
// les deux onglets sortaient identiques au bit près : l'un répondait à la
// question de l'autre.
add(ONGLET_A_COMPLETER,principale.filter(o=>o[A_COMPLETER]));
// par compte
const parCompte=new Map();
for(const c of cl){ const k=c.compte||'(sans compte)';
  let g=parCompte.get(k); if(!g){g={'N° de compte':k,'Client':c.tiers||'','Créances':0,
    'Avoirs et lignes sans facture':0,'Restant dû':0,
    'Types de financement':new Set(),'Types de financement : à compléter':0}; parCompte.set(k,g);} 
  // Le même mot compte la même chose partout : « Créances » ne retient que les
  // factures. Cet onglet comptait tout — 12 802 contre 5 060 ailleurs, sous le
  // même intitulé. Le reste est compté à côté, sous son nom.
  if(natureCreance(c)==='Facture') g['Créances']++; else g['Avoirs et lignes sans facture']++;
  g['Restant dû']+=c.resteDu||0; g['Types de financement'].add(lab(c.financement));
  if(aCompleter(c)) g['Types de financement : à compléter']++; }
add('Par compte client',[...parCompte.values()].sort((a,b)=>b['Restant dû']-a['Restant dû'])
  .map(g=>({...g,'Restant dû':ar(g['Restant dû']),'Types de financement':[...g['Types de financement']].join(' · ')})));
// ce que l'ancienne balance a appris
//
// LE CLASSEUR DE RÉFÉRENCE PEUT MANQUER, 12/11/2026. Reference-septembre.xlsx a
// disparu avec le conteneur, et le lecteur du grand livre ne rend ses tables
// d'apprentissage que pour une feuille qu'il reconnaît comme comptable : sans
// elles, cet export tombait et emportait toute la construction, qui était
// pourtant allée jusqu'au bout. La feuille sort donc vide quand il n'y a rien
// appris. Aucun chiffre ne dépend de ce garde-fou : grandlivre.js rend déjà la
// créance inchangée quand appris est absent.
const apprisRows=[];
for(const [k,v] of Object.entries(appris.comptes||{})) apprisRows.push({'Clé':'compte','Valeur':k,
  'Type de financement appris':v.qualif,'Lignes qui la portent':v.nb,'Consensus':Math.round(v.part*100)+' %'});
for(const [k,v] of Object.entries(appris.tiers||{})) apprisRows.push({'Clé':'identifiant du tiers','Valeur':k,
  'Type de financement appris':v.qualif,'Lignes qui la portent':v.nb,'Consensus':Math.round(v.part*100)+' %'});
add('Appris de l’ancienne balance',apprisRows);
// LES DÉSACCORDS, À ELLE DE TRANCHER.
//
// « si je n'ai rien dit il faut me demander », 14/12/2026. Une clé dont les
// balances passées donnent deux réponses n'enseigne rien — c'est sa règle
// d'unanimité — mais elle ne doit pas se taire pour autant : la feuille nomme
// la clé, chaque réponse en présence, le nombre de lignes qui la portent et
// les arrêtés d'où elle vient. C'est ce qu'il faut pour trancher sans
// rouvrir huit fichiers.
const desRows=[];
// Les clés qui laissent encore une créance sans type de financement : ce sont
// les seules dont le désaccord l'empêche d'avancer.
const bloquantes=new Set();
for(const c of cl){
  if(!aCompleter(c)) continue;
  const idT=String(c.identifiantTiers||'').trim(), cpt=String(c.compte||'').trim();
  if(idT) bloquantes.add('identifiant du tiers|'+idT);
  if(cpt) bloquantes.add('compte|'+cpt);
}
// Et celles qui laissent une ÉCRITURE sans type de financement. « ce st des
// anciennes ecritures, prk tu ne peux pas classer ? », 14/12/2026 : parce que
// ses propres balances portent DEUX dispositifs sur ce compte — à l'unanimité
// il n'enseigne rien. Ces clés-là n'apparaissaient pas dans la feuille, qui ne
// regardait que les créances : vingt-sept écritures restaient à compléter sans
// que rien ne dise de quoi elles attendaient la réponse.
for(const e of lignesEcr){
  if(e.financement) continue;
  const idT=String(e.identifiantTiers||'').trim(), cpt=String(e.compte||'').trim();
  if(idT) bloquantes.add('identifiant du tiers|'+idT);
  if(cpt) bloquantes.add('compte|'+cpt);
}
const aTrancher=DESACCORDS.filter(d=>bloquantes.has(d.quoi+'|'+d.cle));
console.log('désaccords à lui soumettre : '+aTrancher.length+' sur '+DESACCORDS.length
  +' — les autres portent sur des clés dont chaque ligne se classe déjà seule');
// DE QUI ET DE COMBIEN IL S'AGIT.
// « à chaque fois qu'il y a un nb de facture, je dois pv savoir de quelle
// facture il s'agit » : une clé nue ne se tranche pas. La feuille porte donc
// le nom du client, ce que la clé bloque, et le montant en jeu.
const bloqueesPar=new Map();
for(const c of cl){
  if(!aCompleter(c)) continue;
  for(const k of [c.identifiantTiers?'identifiant du tiers|'+String(c.identifiantTiers).trim():null,
                  c.compte?'compte|'+String(c.compte).trim():null]){
    if(!k) continue;
    const o=bloqueesPar.get(k)||{n:0,euros:0,tiers:'',quoi:[]};
    o.n++; o.euros+=(c.resteDu||0); o.tiers=o.tiers||c.tiers||'';
    if(o.quoi.length<6) o.quoi.push(c.numero||'solde du compte '+c.compte);
    bloqueesPar.set(k,o);
  }
}
for(const e of lignesEcr){
  if(e.financement) continue;
  for(const k of [e.identifiantTiers?'identifiant du tiers|'+String(e.identifiantTiers).trim():null,
                  e.compte?'compte|'+String(e.compte).trim():null]){
    if(!k) continue;
    const o=bloqueesPar.get(k)||{n:0,euros:0,tiers:'',quoi:[],ecr:0,net:0};
    o.ecr=(o.ecr||0)+1; o.net=(o.net||0)+((e.debit||0)-(e.credit||0));
    o.tiers=o.tiers||e.tiers||'';
    if(o.quoi.length<6) o.quoi.push((e.numero||'écriture sans n° du '+fr(e.date))
      +' · '+ar(Math.abs((e.debit||0)-(e.credit||0)))+(e.debit?' au débit':' au crédit'));
    bloqueesPar.set(k,o);
  }
}
const compacter=ou=>{ const d=String(ou).match(/\d{4}-\d{2}-\d{2}/g)||[];
  if(d.length<=1) return String(ou);
  return d.length+' arrêtés, du '+fr(new Date(d[0]))+' au '+fr(new Date(d[d.length-1])); };
for(const d of aTrancher){
  const b=bloqueesPar.get(d.quoi+'|'+d.cle)||{n:0,euros:0,tiers:'',quoi:[]};
  for(const c of d.candidats) desRows.push({
    'Client':b.tiers||'(sans nom)', 'Clé':d.quoi, 'Valeur':d.cle,
    'Type de financement en présence':c.qualif,
    'Lignes qui le portent':c.lignes, 'Vu dans':compacter(c.ou),
    'Créances que ce désaccord laisse sans type':b.n,
    'Écritures que ce désaccord laisse sans type':b.ecr||0,
    'Reste dû en jeu':ar(b.euros),
    'Net des écritures en jeu':ar(b.net||0),
    'Lesquelles':b.quoi.join(', '),
    'Ce qu’il faut faire':'Trancher, puis le poser dans la page — une décision à la main passe devant'});
}
add('Désaccords à trancher',desRows);
// les règles d'échéance appliquées
add('Règles d’échéance',RG.filter(r=>r.key!=='INCONNU').map(r=>{const g=r.gl||r; return {
  'Type de financement':r.label,
  'Suivi recouvrement':(BASES[r.base]||r.base||'')+(r.jours?' + '+r.jours+' j':' (sans délai)'),
  'Balance âgée comptable':(BASES[g.base]||g.base||'')+(g.jours?' + '+g.jours+' j':' (sans délai)'),
  'Repli si la base manque':(BASES[r.fallback]||r.fallback||'')
    +(r.fallbackJours!=null?' + '+r.fallbackJours+' j':''),
};}));
// ───────── l'imputation des règlements, écriture par écriture ─────────
//
// « Imputation de paiement, donne-moi l'impact », 21/10/2026. L'impact ne se
// résume pas : il se lit. Une ligne par écriture que la règle a arbitrée —
// ce qu'elle a payé, à qui, pourquoi celle-là, ce qu'elle laisse ouvert, et
// la facture qu'elle désignait avant. La colonne « Imputation du règlement »
// dit la même chose au fil du détail ; cet onglet les réunit pour qu'elles
// se comptent.
{
  const rows=[];
  for(const l of plat){
    if(!l.imputationArbitree && !l.numeroAvant && !(l.resteImpute>0.005)) continue;
    const parts=(l.imputations||[]).filter(x=>Math.abs(x.montant)>0.005);
    const mt=(l.credit||0)-(l.debit||0);
    const base={
      'N° de compte':l.compte||'', 'Libellé de compte':libelleCompte.get(l.compte)||l.tiers||'',
      'Let.':l.lettre||'', 'Date':fr(l.date), 'Nature':l.nature||'',
      'Montant de l’écriture':ar(mt),
      'Factures nommées':(l.citees||[]).join(' · '),
      'Numéro porté avant':l.numeroAvant||'',
    };
    if(!parts.length) rows.push({...base,'Imputé sur':'','Montant imputé':0,
      'Pourquoi celle-là':'', 'Non imputé':ar(l.resteImpute||0)});
    else parts.forEach((x,i)=>rows.push({...base,
      'Imputé sur':x.numero,'Montant imputé':ar(x.montant),'Pourquoi celle-là':x.motif,
      // Le reste ne se répète pas sur chaque part : il appartient à l'écriture.
      'Non imputé':i===parts.length-1?ar(l.resteImpute||0):''}));
  }
  add('Imputation des règlements',rows);
  console.log('onglet « Imputation des règlements » : '+rows.length+' lignes');
}

// ───────── le barème de provision, tel qu'il est appliqué ─────────
//
// « L'imputation pour provision — mets-moi les règles dans l'export »,
// 21/10/2026. Elles n'étaient que sur la page : qui ouvrait le classeur
// voyait un montant à provisionner sans la règle qui le produit.
{
  const rows=[];
  const pct=x=>Math.round(x*100)+' %';
  const FEN=PROVISION.fenetres.map(f=>f.label);
  for(const [fam,taux] of Object.entries(PROVISION.taux)){
    const o={'Section':'Taux appliqué','Famille / Règle':fam};
    FEN.forEach((f,i)=>{ o[f]=pct(taux[i]); });
    o['Ce que ça dit']='Taux de provision de la famille « '+fam+' », par ancienneté de la créance.';
    rows.push(o);
  }
  for(const [fam,liste] of Object.entries(PROVISION.familles))
    rows.push({'Section':'Qui est dans la famille','Famille / Règle':fam,
      'Ce que ça dit':liste.join(' · ')});
  for(const f of PROVISION.fenetres)
    rows.push({'Section':'Fenêtre d’ancienneté','Famille / Règle':f.label,
      'Ce que ça dit':'Tranches de la balance âgée : '+f.tranches.join(' · ')});
  rows.push({'Section':'Avant 121 jours','Famille / Règle':'Aucune provision',
    'Ce que ça dit':'Une créance de moins de 121 jours de retard, ou non échue, '
      +'n’est pas provisionnée.'});
  rows.push({'Section':'Assiette — premier temps','Famille / Règle':'Imputation du règlement',
    'Ce que ça dit':'Un encaissement mentionnant des factures leur est imputé : par montant '
      +'exact en priorité, puis de la plus ancienne à la plus récente, à concurrence du solde '
      +'restant dû de chacune, avoirs déduits. Le solde non imputé demeure une écriture '
      +'distincte et n’est affecté à aucune facture. Cette imputation modifie les restes dus '
      +'publiés ; elle est détaillée ligne à ligne dans la colonne « Imputation du règlement » '
      +'et dans l’onglet du même nom.'});
  rows.push({'Section':'Assiette — second temps','Famille / Règle':'Imputation pour provision',
    'Ce que ça dit':'Imputation propre au calcul de la provision : elle ne modifie ni les '
      +'restes dus publiés, ni les échéances, ni les tranches d’ancienneté, mais seulement le '
      +'montant exposé au risque. L’assiette d’une créance correspond à son reste dû, diminué '
      +'des encaissements et avoirs du même compte non rattachés à une facture. Ces crédits '
      +'s’imputent sur les créances de la plus ancienne à la plus récente, conformément à '
      +'l’ordre d’imputation de droit commun. À défaut, une facture réglée par un virement non '
      +'lettré serait provisionnée intégralement alors que le client ne doit plus rien.'});
  rows.push({'Section':'Assiette','Famille / Règle':'Assiette nulle ou négative',
    'Ce que ça dit':'Une créance dont l’assiette est nulle ou négative, le compte étant '
      +'créditeur, n’est pas provisionnée : aucune perte n’est à couvrir.'});
  rows.push({'Section':'Ancienneté','Famille / Règle':'Inchangée par l’imputation',
    'Ce que ça dit':'L’imputation pour provision modifie le montant exposé, jamais la date qui '
      +'le classe : chaque créance demeure dans la tranche de sa propre échéance.'});
  add('Règles de provision',rows);
}

fs.writeFileSync('Balance-agee-clients.xlsx',Buffer.from(X.write(wb,{type:'array',bookType:'xlsx',compression:true})));
console.log('écrit : Balance-agee-clients.xlsx');

// LE CLASSEUR DOIT MONTRER CES RETOURS À LA LIGNE.
//
// Une cellule qui contient un retour à la ligne s'affiche quand même sur une
// seule ligne tant qu'Excel n'a pas reçu l'ordre de la renvoyer à la ligne —
// et les deux propositions se recollent. La bibliothèque qui écrit le
// classeur ne sait pas poser de mise en forme ; on rouvre donc le fichier,
// qui est un zip, pour y ajouter UN format (retour à la ligne, aligné en
// haut) et le poser sur les seules colonnes concernées. Rien d'autre n'est
// touché : mêmes feuilles, mêmes valeurs, même ordre.
function retoursLigne(fichier, onglet, colonnes){
  const CFB=X.CFB;
  const cfb=CFB.read(fs.readFileSync(fichier),{type:'buffer'});
  const lire=p=>{ const f=CFB.find(cfb,p); return f?Buffer.from(f.content).toString('utf8'):null; };
  const ecrire=(p,t)=>{ const f=CFB.find(cfb,p); f.content=Buffer.from(t,'utf8'); f.size=f.content.length; };
  const i=wb.SheetNames.indexOf(onglet); if(i<0) return 0;
  // Les feuilles sont écrites dans l'ordre des onglets : sheet1, sheet2…
  let sh=lire('/xl/worksheets/sheet'+(i+1)+'.xml'); if(!sh) return 0;
  // Les lettres des colonnes visées, lues sur la ligne d'en-tête elle-même :
  // un nom de colonne qui bouge ne laisse pas un numéro de colonne périmé.
  const ws=wb.Sheets[onglet], lettres=[];
  for(const a of Object.keys(ws)){
    const m=a[0]!=='!' && /^([A-Z]+)1$/.exec(a);
    if(m && colonnes.indexOf(String(ws[a].v))>=0) lettres.push(m[1]);
  }
  if(lettres.length!==colonnes.length)
    throw new Error('retour à la ligne : '+lettres.length+' colonne(s) trouvée(s) sur '
      +colonnes.length+' dans « '+onglet+' »');
  let st=lire('/xl/styles.xml');
  const m=/<cellXfs count="(\d+)">/.exec(st||'');
  if(!m || st.indexOf('</cellXfs>')<0) throw new Error('retour à la ligne : styles.xml illisible');
  const n=+m[1];
  ecrire('/xl/styles.xml', st.replace(m[0],'<cellXfs count="'+(n+1)+'">')
    .replace('</cellXfs>','<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"'
      +' applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>'));
  let posees=0;
  sh=sh.replace(new RegExp('<c r="(?:'+lettres.join('|')+')(\\d+)"','g'),
    (t,r)=>{ if(r==='1') return t; posees++; return t.replace('<c ','<c s="'+n+'" '); });
  ecrire('/xl/worksheets/sheet'+(i+1)+'.xml', sh);
  fs.writeFileSync(fichier, CFB.write(cfb,{type:'buffer',fileType:'zip',compression:true}));
  return posees;
}
console.log('retour à la ligne posé sur '
  +retoursLigne('Balance-agee-clients.xlsx','Balance âgée ligne à ligne',
    ['Proposition de rapprochement','Fiabilité du rapprochement','Justificatif du rapprochement'])
  +' cellules de rapprochement');
console.log('onglets : '+wb.SheetNames.join(' · '));
console.log('\nTOTAL : '+ar(bal.total.total).toLocaleString('fr-FR')+' € · échu '
  +ar(bal.total.echu).toLocaleString('fr-FR')+' € · non échu '+ar(bal.total.nonEchu).toLocaleString('fr-FR')+' €');


// ───────── les données de la page autonome ─────────
// Mêmes lignes, mêmes colonnes : seuls les deux intertitres sautent, qui ne
// servent qu'à aérer le tableur. Les textes sont mis en dictionnaire — 38 000
// chaînes pour 16 080 × 47 cases — sans quoi le fichier dépasse les 16 Mo.
const colsPage=Object.keys(principale[0]).filter(c=>!/^—/.test(c));
const dico=[''], index=new Map([['',0]]);
const lignesPage=principale.map(o=>colsPage.map(c=>{
  const v=o[c]==null?'':String(o[c]);
  let i=index.get(v); if(i===undefined){ i=dico.length; dico.push(v); index.set(v,i); }
  return i;}));
const synthPage=(b)=>{
  const out=[]; const par=new Map();
  for(const r of [...b.rows,b.total]){
    const nom=r===b.total?'TOTAL':r.label;
    let g=par.get(nom);
    if(!g){ g={cat:nom, total:0, echu:0, nonEchu:0, crediteur:0, nb:0,
      buckets:buckets.map(()=>0)}; par.set(nom,g); out.push(g); }
    g.total+=r.total; g.echu+=r.echu; g.nonEchu+=r.nonEchu;
    // Le compteur ne retient que les factures, ici comme dans le classeur :
    // « une créance c'est là il y a une facture ». Cette lecture-ci était
    // restée sur le compte brut et la page annonçait 12 802 créances quand le
    // classeur en comptait 5 060.
    g.crediteur+=(r.crediteur||0); g.nb+=r.nbFactures;
    buckets.forEach((x,i)=>{ g.buckets[i]+=r.buckets[x.key]; });
  }
  return out.map(g=>({...g, total:ar(g.total), echu:ar(g.echu), nonEchu:ar(g.nonEchu),
    crediteur:ar(g.crediteur), buckets:g.buckets.map(ar)}));
};
fs.writeFileSync('page-donnees.json',JSON.stringify({
  genere:fr(new Date()),
  // L'HEURE, PAS SEULEMENT LE JOUR.
  //
  // La page compare la date de la dernière reconstruction à celle de la
  // demande d'actualisation pour savoir si elle a été servie. À la journée,
  // une reconstruction faite le jour même de la demande ne se distinguait pas
  // d'une reconstruction faite avant : la dernière étape de la bande n'aurait
  // jamais été atteinte dans le cas le plus courant.
  genereISO:new Date().toISOString(),
  // COMBIEN DE TEMPS CETTE RECONSTRUCTION A PRIS.
  //
  // La page s'en sert pour faire avancer sa jauge pendant la suivante : une
  // progression estimée d'après la durée réellement mesurée la fois d'avant,
  // et non d'après une minuterie choisie au hasard.
  dureeMs:Date.now()-DEBUT_CONSTRUCTION,
  arrete:fr(REF),
  source:'Grand livre Clients Pennylane · 01/07/2026 → 30/06/2027',
  cols:colsPage, dico, lignes:lignesPage,
  // Les règles telles qu'elles ont servi : le dispositif, le type de client
  // auquel il appartient, les mots que le moteur y reconnaît, et le barème
  // d'échéance avec son repli. La page en fait le premier onglet du classeur —
  // une balance qu'on ne peut pas relire n'est pas auditable.
  regles:RG.filter(r=>r.key!=='INCONNU').map(r=>{ const g=r.gl||r; return {
    dispositif:r.label,
    // Le même garde-fou que sur la feuille : ses trois types de client, et
    // rien d'autre. « Alternance » tout court ne dit pas qui paie — l'OPCO,
    // l'entreprise ou l'alternant — et la table des règles ne doit pas
    // annoncer un quatrième type que la balance ne publie plus.
    type:troisTypes(r.categorie||'')||'à compléter',
    perimetre:r.perimetre||'',
    base:(BASES[g.base]||g.base||''),
    jours:(g.jours==null?'':g.jours),
    // LE REPLI ET L'ÉNONCÉ SONT CEUX DE LA BALANCE, PAS CEUX DE L'APPLI.
    //
    // « base » et « jours » se lisent déjà sur g = r.gl ; ces deux-là se lisaient
    // encore sur r, le barème du suivi de relance. La page annonçait donc un repli
    // et une note qui ne décrivent pas le calcul qu'elle publie — pour
    // Corporate - Alternance, « début de formation + 30 j » et « date de facture
    // +30 jours, sans dépasser début de formation +30 jours », alors que la balance
    // date à la facture de facturation + 30 j, sans plafond.
    repli:(g===r
      ? (BASES[r.fallback]||r.fallback||'')+(r.fallbackJours!=null?' + '+r.fallbackJours+' j':'')
      : ''),
    note:(g===r?(r.note||''):((BASES[g.base]||g.base||'')
      +(g.jours?' + '+g.jours+' jours':', sans délai'))),
    mots:(r.match||[]).join(' · '),
  };}),
  // L'ordre de préférence, tel qu'elle l'a dicté le 14/10/2026. Il passe
  // avant le tableau des barèmes : une créance sous mandat ne regarde jamais
  // son dispositif. Écrit ici pour qu'on puisse relire une date sans avoir à
  // deviner laquelle des cinq règles a parlé.
  // ───────── la répartition au prorata ─────────
  // Sa règle, le 16/10/2026. Livrée avec les données pour que l'onglet
  // « Règles » et la section « Paramètres » la disent toutes les deux, sans
  // qu'aucune des deux n'ait à la réécrire.
  prorata:{
    titre:'Répartition au prorata des paiements non rattachés',
    regle:'Un règlement ou un avoir ne mentionnant aucune facture, sur un compte client '
      +'dont les factures relèvent de plusieurs types de financement, est réparti au '
      +'prorata et non affecté à un type unique.',
    etapes:[
      {rang:'1', quoi:'La clé',
       dit:'Le nombre de factures de chaque type de financement sur le compte. '
          +'Cinq factures B2B et quatre B2C-Entreprise donnent 5/9 et 4/9.'},
      {rang:'2', quoi:'La cible',
       dit:'La part de chaque type, appliquée au montant total des lignes à répartir.'},
      {rang:'3', quoi:'L’attribution',
       dit:'Les lignes sont prises de la plus grosse à la plus petite et attribuées '
          +'ENTIÈRES au type dont il manque le plus, en euros, pour atteindre sa cible. '
          +'Aucune ligne ne figure des deux côtés.'},
      {rang:'4', quoi:'Le départage',
       dit:'À égalité, le type portant le plus de factures, puis le plus gros encours. '
          +'L’ordre alphabétique n’est jamais retenu comme critère de départage.'},
      {rang:'5', quoi:'Ce qui est écarté',
       dit:'Un compte dont les factures portent « Alternance » sans précision, ou un '
          +'dispositif non qualifié, est exclu de la répartition : le prorata ne '
          +'s’applique qu’entre types de financement pleinement qualifiés.'},
    ],
    limites:'Cette règle ne déplace pas le reste dû des créances d’un lettrage qui '
      +'contient des factures : celui-là est déjà réparti sur ces factures au prorata de leur '
      +'MONTANT, la seule répartition qui laisse chaque facture avec un reste dû '
      +'cohérent avec son débit. Elle change le type de financement affiché sur les '
      +'écritures non numérotées, et celui des créances « solde de compte », qui n’ont '
      +'aucune facture à qui se raccrocher. La colonne « Justificatif du classement » porte la '
      +'clé, la part visée et la part obtenue : les deux diffèrent dès qu’une ligne est '
      +'trop grosse pour tenir dans sa part, puisqu’elle ne se coupe pas en deux.',
  },
  // La nature de chaque règle, à sa demande du 20/10/2026 : une exception
  // passe AVANT le barème et l'écarte ; un repli vient APRÈS, faute de base.
  // C'est le même vocabulaire que la colonne « Règle de datation appliquée ».
  // COMMENT UNE ÉCRITURE REÇOIT SON TYPE DE FINANCEMENT.
  //
  // « Ajoute dans les paramètres les règles de classement. » Elles existaient
  // dans le moteur et nulle part à l'écran : la page disait comment une
  // échéance se calcule, jamais comment un dispositif se décide.
  //
  // Le décompte de chaque règle est le nombre d'écritures qui portent SON
  // origine dans la colonne « Origine du classement ». Il n'est donc pas
  // estimé : c'est le travail réellement fait, ligne à ligne.
  classement:[
    {rang:'1', quoi:'Classement manuel',
     quand:'Le type de financement a été saisi dans la balance publiée',
     note:'Une saisie manuelle prime sur l’ensemble des règles suivantes et est conservée '
         +'d’une reconstruction à l’autre.',
     n:parOrigine.get('Complété à la main dans la balance publiée')||0},
    {rang:'2', quoi:'Facture rattachée à l’écriture',
     quand:'L’écriture porte un numéro de facture référencé dans la facturation',
     note:'Le type de financement retenu est celui de la facture : dispositif renseigné '
         +'dans l’export de facturation, ou dispositif identifié dans son libellé (voir '
         +'« Mots reconnus » du barème).',
     n:parOrigine.get('Facture citée par la ligne')||0},
    {rang:'3', quoi:'Facture d’alternance',
     quand:'Le numéro de facture relève de la série du financeur de l’alternance',
     note:'Une facture émise par le financeur de l’alternance relève de l’alternance, '
         +'indépendamment des autres indications.',
     n:parOrigine.get('Facture Filiz : alternance')||0},
    {rang:'4', quoi:'Type de client de la facturation',
     quand:'La facturation rattache le client à un dispositif unique',
     note:'Le rattachement doit être unanime. Lorsque la facturation associe le client à '
         +'plusieurs dispositifs, il n’est pas retenu pour les factures qu’elle ne nomme '
         +'pas explicitement.',
     n:parOrigine.get('Type de client (facturation)')||0},
    {rang:'5', quoi:'France Travail — AIF ou POEI',
     quand:'Compte France Travail dont le dispositif n’est pas renseigné',
     note:'Ordre d’application : dispositif mentionné sur l’écriture ; à défaut, dispositif '
         +'de la facture dans la facturation, ou du client lorsqu’il est unanime ; à défaut, '
         +'son type de client — « POEI » pour POEI, « AIF » ou particulier pour AIF. '
         +'En dernier lieu, le montant départage : au-delà de 7 000 €, POEI ; en deçà, AIF. '
         +'La POEI est financée par l’employeur, l’AIF est une aide accordée à la personne.',
     n:parOrigine.get('Montant du règlement (règle France Travail)')||0},
    {rang:'6', quoi:'Facture du même lettrage',
     quand:'L’écriture ne porte pas de numéro de facture et son lettrage en contient une',
     note:'Le règlement reprend le type de financement de la facture avec laquelle il est '
         +'pointé.',
     n:parOrigine.get('Hérité de la facture du même lettrage')||0},
    {rang:'7', quoi:'Facture non lettrée du même compte',
     quand:'Le compte client ne porte qu’un seul dispositif',
     note:'En l’absence de lettrage, le classement s’appuie sur le compte, sous réserve '
         +'qu’il soit homogène.',
     n:parOrigine.get('Hérité d’une facture non lettrée du même compte')||0},
    {rang:'8', quoi:'Répartition au prorata',
     quand:'Le compte porte plusieurs dispositifs et l’écriture n’est rattachée à aucune facture',
     note:'Le montant est réparti au prorata des encours du compte, dispositif par '
         +'dispositif. Aucune attribution forfaitaire n’est pratiquée.',
     n:parOrigine.get('Réparti au prorata des factures du client')||0},
    {rang:'9', quoi:'À classer',
     quand:'Aucune des règles précédentes ne s’applique',
     note:'L’écriture reste à qualifier et figure sous « À classer » jusqu’à son classement '
         +'manuel.',
     n:parOrigine.get('')||0},
  ],
  ordreEcheance:[
    {rang:'1', nature:'Règle exception',
     quand:'La date de facture est postérieure à la fin de formation',
     alors:'date de facture + 60 jours',
     note:'Régularisation : le délai court à compter de l’émission de la facture et non '
         +'d’une formation déjà achevée. La date retenue est celle de la facture de '
         +'facturation, non celle de l’écriture comptable. Cette règle passe avant le '
         +'mandat de prélèvement.'},
    {rang:'2', nature:'Règle exception',
     quand:'Le client a un mandat de prélèvement GoCardless',
     alors:'fin de formation + 30 jours',
     note:'Le rapprochement s’effectue par numéro de facture, puis par adresse '
         +'électronique, puis par nom et prénom.'},
    {rang:'3', nature:'Règle barème',
     quand:'Sinon — le barème du type de financement',
     alors:'voir le tableau ci-dessous',
     note:'Chaque type de financement dispose de sa base de calcul et de son délai. '
         +'Cas général.'},
    {rang:'4', nature:'Règle repli',
     quand:'Sinon — la base du barème manque',
     alors:'dernière date du libellé de ligne',
     note:'La date se lit dans le libellé de la ligne elle-même, et nulle part ailleurs : '
         +'l’auditeur la retrouve en relisant la ligne. Quand le libellé en porte '
         +'plusieurs, c’est la dernière qui vaut. Aucun délai n’est ajouté.'},
    {rang:'5', nature:'Règle repli',
     quand:'Sinon — le libellé ne porte aucune date',
     alors:'échéance Pennylane, à défaut date de la ligne',
     note:'La date retenue est l’échéance portée par Pennylane. À défaut, la date de la '
         +'ligne elle-même, sans délai ajouté, facture comprise.'},
  // Le décompte voyage avec la règle. La page le refaisait de son côté, à
  // coups d'expressions régulières sur le texte français du motif, et donnait
  // d'autres chiffres que le classeur. Il n'y a plus qu'un décompte.
  ].map(r=>({...r, n:parRang.get(r.rang)||0})),
  tranches:buckets.map(b=>b.label),
  // L'ordre de ses trois types de client, pour que la vue « à provisionner »
  // les présente comme le tableau.
  ordreTypeClient:ORDRE,
  // Les intitulés qu'un dispositif a portés avant d'être renommé. La page en
  // a besoin : ses décisions sont enregistrées sous le nom en vigueur le jour
  // où elle les a prises, et huit d'entre elles disaient encore « B2C-Perso ».
  // Sans cette table, la balance affichait deux lignes pour un seul dispositif.
  anciensDispositifs:Object.fromEntries(ANCIENS.map(([vieux,cle])=>
    [vieux,(RG.find(r=>r&&r.key===cle)||{}).label||vieux])),
  provision:PROVISION,
  // Le type de client d'abord — c'est la lecture que vous faites —, la
  // sous-catégorie ensuite, pour le détail du dispositif.
  syntheseCat:[...catRows,balCat.total].map(r=>({
    cat:r===balCat.total?'TOTAL':r.label, total:ar(r.total), echu:ar(r.echu), nonEchu:ar(r.nonEchu),
    crediteur:ar(r.crediteur||0), nb:r.nbFactures, buckets:buckets.map(x=>ar(r.buckets[x.key]))})),
  synthese:synthPage(bal),
  // Le trop-perçu, lu par COMPTE CLIENT et non par lettrage. Un règlement non
  // pointé qui fait face à une facture impayée du même compte n'est pas de
  // l'argent en trop : c'est un lettrage à faire. Compter les deux ensemble
  // annonçait 1 320 921 € là où le client ne doit réellement rien rendre que
  // sur 1 033 118 €. Sa règle, le 14/10/2026 : « 1 033 118 € ».
  excedent:(()=>{
    const net=new Map();
    for(const l of plat){ const c=l.compte; if(!c) continue;
      net.set(c,(net.get(c)||0)+(l.debit||0)-(l.credit||0)); }
    let montant=0, comptes=0, sansDette=0;
    for(const [,v] of net) if(v<-0.004){ montant+=v; comptes++; }
    return {montant:ar(montant), comptes};
  })(),
}));
console.log('page-donnees.json : '+lignesPage.length+' lignes × '+colsPage.length
  +' colonnes · dictionnaire de '+dico.length+' chaînes');

// Les pages se refont dans le même souffle. Les reconstruire séparément a
// laissé, trente minutes durant, un classeur à 53 colonnes et des pages à 51 :
// la péremption était purement additive, donc invisible à toute comparaison de
// valeurs. Un seul geste, ou rien.
require('./gabarit.js');
