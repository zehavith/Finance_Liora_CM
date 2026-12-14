#!/usr/bin/env node
/**
 * LA BALANCE ÂGÉE SELON LES RÈGLES DU COMMISSAIRE AUX COMPTES.
 *
 * Sa demande du 02/11/2026 : « duplique l'artefact balance âgée client que
 * l'on travaille et nomme la nouvelle version balance agé - Liora ; sur cette
 * balance âgée utilise les règles de l'onglet CAC pour bien cadrer avec ce qui
 * est mis pour être provisionné », puis « tu fais comme le fichier ».
 *
 * DEUX BALANCES, DEUX DOCTRINES. « Les 2 balances âgées se basent sur des
 * règles différentes, c'est normal qu'elles ne soient pas identiques. » Celle-
 * ci ne remplace pas la sienne : elle dit ce que le CAC provisionnerait.
 *
 * ON NE REFAIT PAS LA CHAÎNE, ON TRANSFORME SA SORTIE. Le grand livre, le
 * lettrage, le rapprochement et les restes dus ne changent pas d'une doctrine
 * à l'autre — seules l'échéance, la tranche et l'assiette changent. Refaire
 * construire.js avec un second jeu de règles aurait dupliqué trois mille
 * lignes de code pour recalculer à l'identique tout ce qui ne bouge pas.
 *
 * Les règles sont celles de l'onglet « Règles CAC » de son fichier
 * « Balance_agee_300626_regles_CAC_reste_du_artefact », lu le 02/11/2026.
 */
const fs=require('fs'), path=require('path');

const SRC=process.argv[2]||path.join(__dirname,'..','art','balance.json');
const DST=process.argv[3]||path.join(__dirname,'..','art-cac','balance.json');

// ───────── les règles CAC, telles qu'écrites dans son onglet ─────────
//
// Rang 1  facture postérieure à la fin de formation, ou facture sans fin de
//         formation            → date de facture + 60 j
// Rang 2  mandat GoCardless    → fin de formation + 30 j
// Rang 3  le barème du dispositif
// Rang 4  base manquante       → échéance Pennylane, à défaut la date de la ligne
const PLUS60=new Set(['Agefiph','AIF','B2B','B2C-Entreprise','CPF','POEI','Region',
  'Transition Pro','Interco','Interne - DST Allemagne']);
const PLUS30=new Set(['ETAT','OPCO','OPCO - Alternance','Alternance']);
const DEBUT=new Set(['Financement personnel','B2C-Perso','Perso-Alternance']);
const FACT30=new Set(['Corporate - Alternance']);

// Les bornes du CAC, en jours de retard. « mois de 30 j », son onglet.
const BORNES=[[90,'0 à 3 mois'],[120,'3 à 4 mois'],[180,'4 à 6 mois'],[360,'6 à 12 mois'],
  [540,'12 à 18 mois'],[720,'18 à 24 mois'],[1080,'24 à 36 mois'],[1440,'36 à 48 mois']];

// Les types de client du barème CAC. Le regroupement du barème EST le type
// de client : vérification faite type de financement par type de financement,
// il coïncide exactement avec celui que porte la donnée. Le fichier CAC les
// nomme B2C, ETATIQUE et B2B ; la maison dit Financement personnel, Étatique
// et Corporate. Un seul mot pour une seule chose, et la correspondance est
// écrite dans les règles.
//
// L'INTRAGROUPE EST UNE FAMILLE À 0 %, 04/11/2026 : « tu ajoute ds les regles
// de provisionnement un provisionnement à 0% de l'interco ».
//
// Il était jusque-là ABSENT de toute famille. Le résultat était juste — rien
// n'était provisionné — mais invisible : son reste dû figurait dans les
// tranches du type de client Corporate, et pas dans l'assiette du barème. Les
// deux lectures s'écartaient de 6 960 € sans qu'aucune ligne ne le dise, et la
// question s'est posée le 04/11 sur l'arrêté au 30/06. Une famille à 0 %
// répond aux deux : elle se montre dans le barème, et la multiplication tombe
// juste parce que l'intragroupe a sa propre ligne partout.
const FAMILLES={
  'Financement personnel':['Financement personnel','B2C-Perso','Perso-Alternance'],
  'Étatique':['CPF','Transition Pro','AIF','POEI','Region','Agefiph','ETAT','OPCO','OPCO - Alternance'],
  'Corporate':['B2C-Entreprise','B2B','Corporate - Alternance'],
  'Interco':['Interco','Interne - DST Allemagne'],
};
const TAUX={'Financement personnel':[0.2,0.4,0.9,1],'Étatique':[0,0,0.5,1],
  'Corporate':[0.4,0.4,0.9,1],'Interco':[0,0,0,0]};
// Les noms du fichier CAC, pour que le commissaire aux comptes retrouve les
// siens en face des nôtres.
const NOMS_CAC={'Financement personnel':'B2C','Étatique':'ETATIQUE','Corporate':'B2B',
  'Interco':'INTERCO'};
// Les financements que la famille Interco rassemble, pour reclasser leurs
// créances : l'intragroupe se lit sur sa propre ligne, et non noyé dans
// Corporate, sinon le barème et la balance ne se superposent plus.
const INTRAGROUPE=new Set(FAMILLES['Interco']);
const FENETRES=[
  {label:'121 - 180 j',tranches:['4 à 6 mois']},
  {label:'181 - 360 j',tranches:['6 à 12 mois']},
  {label:'361 - 720 j',tranches:['12 à 18 mois','18 à 24 mois']},
  {label:'> 720 j',tranches:['24 à 36 mois','36 à 48 mois','> 48 mois']},
];
// Ce que le grand livre ne peut pas dire : repris de son fichier CAC.
const COMPTA={provisionEnCompta:-1396287.77, compte511:-275353.88};

// ───────── outils de date ─────────
const J=86400000;
function lire(s){
  if(!s) return null;
  const t=String(s).trim();
  let m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if(m) return Date.UTC(+m[3],+m[2]-1,+m[1]);
  m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  return m?Date.UTC(+m[1],+m[2]-1,+m[3]):null;
}
const ecrire=t=>t==null?'':new Date(t).toISOString().slice(0,10).split('-').reverse().join('/');
const plus=(t,j)=>t==null?null:t+j*J;

// ───────── le dictionnaire ─────────
// Chaque cellule est un indice dans d.dico. Pour écrire une valeur neuve il
// faut l'y ajouter — et ne l'ajouter qu'une fois, sinon le dictionnaire double
// de taille à chaque colonne réécrite.
function dictionnaire(dico){
  const vers=new Map();
  dico.forEach((v,i)=>{ if(!vers.has(v)) vers.set(v,i); });
  return {
    index(v){
      const s=v==null?'':String(v);
      let i=vers.get(s);
      if(i===undefined){ i=dico.length; dico.push(s); vers.set(s,i); }
      return i;
    }
  };
}

function transformer(){
  const d=JSON.parse(fs.readFileSync(SRC,'utf8'));
  const C={}; d.cols.forEach((c,i)=>{ C[c]=i; });
  const dic=dictionnaire(d.dico);
  const txt=(l,nom)=>{ const i=C[nom]; return i===undefined?'':String(d.dico[l[i]]??''); };
  const nb=(l,nom)=>{ const v=txt(l,nom).replace(/\s/g,'').replace(',','.');
                      const x=parseFloat(v); return Number.isFinite(x)?x:0; };
  const REF=lire(d.arrete);
  if(REF==null) throw new Error('date d’arrêté illisible : '+d.arrete);

  // ── l'échéance CAC d'une facture ──
  function echeance(l){
    const fin=lire(txt(l,'Date de fin de formation'));
    const deb=lire(txt(l,'Date de début de formation'));
    // PAS DE REPLI SUR LA DATE DE L'ÉCRITURE.
    // Le rang 1 exige une VRAIE date de facture. En repliant sur la date de
    // la ligne, on en fabriquait une là où il n'y en a pas, et 1 038 créances
    // prenaient « facture + 60 j » quand son fichier leur donne l'échéance
    // Pennylane du rang 4 — soixante jours plus tard, donc une tranche trop
    // jeune. Constaté le 02/11/2026 en joignant sa feuille « Détail créances »
    // créance par créance.
    const fac=lire(txt(l,'Date de facture (facturation)'));
    const penn=lire(txt(l,'Date d’échéance'));
    const sc=txt(l,'Type de financement de la créance')||txt(l,'Type de financement');
    const mandat=/mandat de prélèvement GoCardless/.test(txt(l,'Règle de datation appliquée'));
    if(fac!=null && (fin==null || fac>fin))
      return {t:plus(fac,60), base:'date de facture', dateBase:fac, jours:60,
        rang:1, regle:'Rang 1 · facture postérieure à la fin de formation'};
    if(mandat && fin!=null)
      return {t:plus(fin,30), base:'fin de formation', dateBase:fin, jours:30,
        rang:2, regle:'Rang 2 · mandat de prélèvement GoCardless'};
    if(PLUS60.has(sc) && fin!=null)
      return {t:plus(fin,60), base:'fin de formation', dateBase:fin, jours:60,
        rang:3, regle:'Rang 3 · barème du dispositif'};
    if(PLUS30.has(sc) && fin!=null)
      return {t:plus(fin,30), base:'fin de formation', dateBase:fin, jours:30,
        rang:3, regle:'Rang 3 · barème du dispositif'};
    if(DEBUT.has(sc) && deb!=null)
      return {t:deb, base:'début de formation', dateBase:deb, jours:0,
        rang:3, regle:'Rang 3 · barème du dispositif'};
    if(FACT30.has(sc) && fac!=null)
      return {t:plus(fac,30), base:'date de facture', dateBase:fac, jours:30,
        rang:3, regle:'Rang 3 · barème du dispositif'};
    if(penn!=null)
      return {t:penn, base:'échéance Pennylane', dateBase:penn, jours:0,
        rang:4, regle:'Rang 4 · base manquante, échéance Pennylane'};
    const own=lire(txt(l,'Date'));
    return {t:own, base:'date de l’écriture', dateBase:own, jours:0,
      rang:4, regle:'Rang 4 · base manquante, aucune échéance Pennylane'};
  }
  const tranche=j=>{ if(j==null||j<=0) return '';
    for(const [b,n] of BORNES) if(j<=b) return n; return '> 48 mois'; };

  // ── l'échéance de chaque créance, portée par sa facture ──
  // ON GROUPE PAR PIÈCE, PAS PAR CRÉANCE.
  //
  // Toutes les lignes d'une même pièce prennent l'échéance de cette pièce :
  // c'est ce que fait son fichier, et c'est la seule lecture qui tienne pour
  // les trois cas observés. FA-771-000664 : la facture est au 05/07/2022, son
  // règlement du 11/08 appartient à une AUTRE créance (non lettrée) et prenait
  // donc sa propre date. FA-550-0958 : huit règlements mensuels, aucune
  // facture, huit créances distinctes, qu'elle date toutes au 01/03/2022 — la
  // ligne la plus ancienne de la pièce. Grouper par créance manquait les deux.
  //
  // Une ligne sans pièce se date elle-même : « une ligne sans facture se date
  // elle-même », son onglet Règles CAC.
  // Ce qui permet de dater autrement que par la date de l'écriture : les
  // dates de la formation ou celle de la facturation.
  const aUneBase=l=>lire(txt(l,'Date de fin de formation'))!=null
    || lire(txt(l,'Date de début de formation'))!=null
    || lire(txt(l,'Date de facture (facturation)'))!=null;
  const groupes=new Map();
  for(const l of d.lignes){
    const p=txt(l,'N° de facture'); if(!p) continue;
    if(!groupes.has(p)) groupes.set(p,[]);
    groupes.get(p).push(l);
  }
  const ech=new Map();
  for(const [p,g] of groupes){
    // La facture de la pièce si elle en a une ; sinon la ligne la plus
    // ancienne, qui tient lieu d'origine. L'ordre de lecture du fichier ne
    // doit pas décider : on trie sur la date.
    let f=g.find(x=>/facture/i.test(txt(x,'Nature de l’écriture')))
      || g.slice().sort((x,y)=>{
           const a=lire(txt(x,'Date')), b=lire(txt(y,'Date'));
           if(a==null) return 1; if(b==null) return -1; return a-b; })[0];
    // SI LA PIÈCE CHOISIE N'OFFRE AUCUNE BASE, ON PREND CELLE QUI EN A UNE.
    //
    // « nan je ne veux pas d'écart », 14/12/2026.
    //
    // Une pièce dont aucune ligne ne porte la nature « facture » est datée par
    // sa ligne la plus ancienne. Quand cette ligne-là ne connaît ni formation
    // ni facturation, toute la pièce tombait au rang 4 — sur la date d'une
    // écriture — alors qu'une autre de ses lignes porte les dates de la
    // formation. Son classeur du 30/06 range ces créances-là au barème du
    // dispositif, sur le début de formation.
    //
    // Le secours ne s'ouvre QUE là où la ligne retenue n'a rien : une pièce
    // déjà datable garde sa ligne d'origine, et l'ordre reste la date.
    if(!aUneBase(f)){
      const autre=g.slice().sort((x,y)=>{
          const a=lire(txt(x,'Date')), b=lire(txt(y,'Date'));
          if(a==null) return 1; if(b==null) return -1; return a-b; })
        .find(aUneBase);
      if(autre) f=autre;
    }
    ech.set(p, echeance(f));
  }
  // LE RANG 4 SE RÉSOUT LIGNE PAR LIGNE, PAS PAR CRÉANCE.
  //
  // Les rangs 1 à 3 viennent de la facture : un règlement est daté à
  // l'échéance de la facture qu'il solde, c'est la règle de son fichier. Mais
  // quand la facture elle-même n'offre aucune base — ni formation, ni date de
  // facture — le rang 4 dit « échéance Pennylane, à défaut la date de la
  // ligne », et son fichier ajoute : « une ligne sans facture se date
  // elle-même ». Une créance qui regroupe plusieurs pièces prenait alors la
  // date d'une autre pièce que la sienne : douze créances dataient de travers,
  // et la provision manquait 1 943 € au 30/06/2026.
  const rang4=l=>{
    const penn=lire(txt(l,'Date d’échéance'));
    if(penn!=null) return {t:penn, base:'échéance Pennylane', dateBase:penn, jours:0,
      rang:4, regle:'Rang 4 · base manquante, échéance Pennylane'};
    const own=lire(txt(l,'Date'));
    return {t:own, base:'date de la ligne', dateBase:own, jours:0,
      rang:4, regle:'Rang 4 · base manquante, la ligne se date elle-même'};
  };

  // L'ÉCHÉANCE DE CHAQUE CRÉANCE : celle de la pièce de SA FACTURE.
  // Une créance sans facture prend la pièce de sa première ligne.
  const echCreance=new Map();
  {
    const parCle=new Map();
    for(const l of d.lignes){
      const k=txt(l,'Clé de la créance'); if(!k) continue;
      if(!parCle.has(k)) parCle.set(k,[]); parCle.get(k).push(l);
    }
    for(const [k,g] of parCle){
      const f=g.find(x=>/facture/i.test(txt(x,'Nature de l’écriture')))||g[0];
      const p=txt(f,'N° de facture');
      echCreance.set(k, p?ech.get(p):rang4(f));
    }
  }

  // ── réécrire les colonnes de datation, ligne par ligne ──
  let refaites=0; const parRang={};
  for(const l of d.lignes){
    const p=txt(l,'N° de facture');
    const k=txt(l,'Clé de la créance');
    const e=p?ech.get(p):rang4(l);
    const j=e.t==null?null:Math.round((REF-e.t)/J);
    const tr=tranche(j);
    const detail=(e.jours?(e.base+' '+ecrire(e.dateBase)+' + '+e.jours+' j'):(e.base+' '+ecrire(e.dateBase)))
      +' = '+ecrire(e.t);
    l[C['Date d’échéance recalculée']]=dic.index(ecrire(e.t));
    l[C['Jours de retard']]=dic.index(j==null?'':String(j));
    l[C['Tranche d’ancienneté']]=dic.index(tr);
    l[C['Base de calcul retenue']]=dic.index(e.base);
    l[C['Date de la base retenue']]=dic.index(ecrire(e.dateBase));
    l[C['Délai appliqué (jours)']]=dic.index(String(e.jours));
    l[C['Règle de datation appliquée']]=dic.index(e.regle);
    l[C['Détail du calcul']]=dic.index(detail);
    // L'INTRAGROUPE PORTE SON PROPRE TYPE DE CLIENT. Sans cela, la balance le
    // range sous Corporate tandis que le barème lui applique 0 % : la somme
    // des tranches de Corporate, multipliée par son taux, ne retombe plus sur
    // le montant provisionné. Avec, chaque ligne du barème a sa ligne dans la
    // balance, et la multiplication se refait à la main.
    const scL=txt(l,'Type de financement de la créance')||txt(l,'Type de financement');
    if(INTRAGROUPE.has(scL)){
      if(C['Type de client de la créance']!==undefined)
        l[C['Type de client de la créance']]=dic.index('Interco');
      if(C['Type de client']!==undefined) l[C['Type de client']]=dic.index('Interco');
    }
    // LA TRANCHE DE LA CRÉANCE EST UNIFORME SUR TOUTES SES LIGNES.
    //
    // L'échéance se porte par PIÈCE, mais la provision se calcule par
    // CRÉANCE — et une créance rassemble parfois plusieurs pièces : une
    // facture et un règlement qui porte un autre numéro. Ses lignes
    // recevaient alors deux tranches, donc deux fenêtres, donc deux taux :
    // la créance 4110FARA00100|a|FACT-2505-09670 valait 0 € lue depuis sa
    // synthèse et 1 800 € lue depuis son dépliage. Un montant qui ne
    // s'additionne pas avec son détail ne se défend pas.
    //
    // La tranche DE LA LIGNE reste celle de sa pièce — c'est ce qui se lit
    // dans le détail. La tranche DE LA CRÉANCE est celle de la pièce de sa
    // facture, et elle seule décide de la provision.
    const ec=k?echCreance.get(k):null;
    const jc=ec&&ec.t!=null?Math.round((REF-ec.t)/J):j;
    l[C['Jours de retard de la créance']]=dic.index(jc==null?'':String(jc));
    l[C['Tranche de la créance']]=dic.index(ec?tranche(jc):tr);
    parRang[e.rang]=(parRang[e.rang]||0)+1;
    refaites++;
  }

  // ── refaire les synthèses, PAR CRÉANCE ──
  const TR=d.tranches;
  function synthese(champ){
    const m=new Map(), vues=new Set();
    for(const l of d.lignes){
      const k=txt(l,'Clé de la créance'); if(!k||vues.has(k)) continue; vues.add(k);
      // UNE CRÉANCE SANS TYPE DE CLIENT VA DANS « À CLASSER », ELLE NE DISPARAÎT PAS.
      //
      // Le 09/11/2026, la page du jour annonçait 13 668 639 € là où la balance
      // clients annonçait 13 906 633 €. Trente-six créances — les factures
      // d'octobre et de novembre pas encore qualifiées — n'ont aucun type de
      // client sur aucune de leurs lignes, et le « continue » les sortait de la
      // synthèse après les avoir marquées vues : leur reste dû, 237 994 €,
      // n'était compté nulle part. La balance clients, elle, les range dans
      // « À classer » et les compte ; la synthèse par financement de cette
      // page-ci aussi, puisque la colonne y porte déjà « À classer ». Seule la
      // synthèse par type de client les perdait. Le défaut existait depuis le
      // premier jour mais ne se voyait pas : avant ce grand livre, aucune
      // créance n'était restée sans type.
      const c=txt(l,champ)||'À classer';
      const rd=nb(l,'Reste dû de la créance');
      let o=m.get(c);
      if(!o){ o={cat:c,total:0,echu:0,nonEchu:0,crediteur:0,nb:0,buckets:TR.map(()=>0)}; m.set(c,o); }
      o.total+=rd;
      const i=TR.indexOf(txt(l,'Tranche de la créance'));
      if(i>=0){ o.buckets[i]+=rd; o.echu+=rd; } else o.nonEchu+=rd;
      if(rd<0) o.crediteur+=rd;
      if(Math.abs(rd)>=0.005) o.nb++;
    }
    const liste=[...m.values()].sort((a,b)=>b.total-a.total);
    const T={cat:'TOTAL',total:0,echu:0,nonEchu:0,crediteur:0,nb:0,buckets:TR.map(()=>0)};
    for(const o of liste){ T.total+=o.total; T.echu+=o.echu; T.nonEchu+=o.nonEchu;
      T.crediteur+=o.crediteur; T.nb+=o.nb; o.buckets.forEach((v,i)=>{T.buckets[i]+=v;}); }
    liste.push(T);
    return liste;
  }
  d.syntheseCat=synthese('Type de client de la créance');
  d.synthese=synthese('Type de financement de la créance');

  // ── la provision CAC : le solde NET, sans aucune imputation ──
  //
  // « Sommes nettes par sous-catégorie, montants négatifs compris », son
  // onglet. Le CAC n'impute rien : chaque créance porte son reste dû dans sa
  // tranche, débiteur ou créditeur, et le taux s'applique au solde net de la
  // famille dans la fenêtre. Une tranche négative allège donc la provision.
  const famDe=sc=>{ for(const [f,l] of Object.entries(FAMILLES)) if(l.indexOf(sc)>=0) return f; return null; };
  const assiette={}, provision={};
  for(const f of Object.keys(TAUX)){ assiette[f]=FENETRES.map(()=>0); provision[f]=FENETRES.map(()=>0); }
  for(const o of d.synthese){
    if(o.cat==='TOTAL') continue;
    const f=famDe(o.cat); if(!f) continue;
    o.buckets.forEach((v,i)=>{
      const w=FENETRES.findIndex(x=>x.tranches.indexOf(TR[i])>=0);
      if(w>=0) assiette[f][w]+=v;
    });
  }
  let total=0;
  for(const f of Object.keys(TAUX)){
    provision[f]=assiette[f].map((v,i)=>v*TAUX[f][i]);
    total+=provision[f].reduce((a,b)=>a+b,0);
  }
  d.provision={
    confirme:true, methode:'CAC',
    fenetres:FENETRES, taux:TAUX, familles:FAMILLES, nomsCac:NOMS_CAC,
    quand:d.arrete,
    // Ce que la doctrine CAC fait de l'assiette, dit une fois pour toutes.
    assiette:'solde net de la sous-catégorie dans la tranche, négatifs compris, sans imputation',
    // Plus d'exclusion : l'intragroupe est une famille du barème, provisionnée
    // à 0 %. Il se lit, au lieu de manquer.
    exclus:[],
  };
  d.provisionCac={ assiette, provision, total,
    provisionEnCompta:COMPTA.provisionEnCompta, compte511:COMPTA.compte511,
    aPasser: total+COMPTA.provisionEnCompta+COMPTA.compte511 };
  // ───── LES RÈGLES QUE LA PAGE AFFICHE ─────
  //
  // « dans la balance âgée Liora, en bas, dans les paramètres, j'aimerais que
  // tu me mettes clairement les règles de classement que tu as utilisées et
  // les règles de provision », 02/11/2026. La page affichait encore l'ordre
  // d'échéance de l'autre balance : six rangs qui ne sont pas les siens.
  // Elle doit se lire seule.
  d.ordreEcheance=[
    {rang:1, nature:'Règle exception',
     quand:'La facture est postérieure à la fin de formation, ou la facture n’a pas de fin de formation',
     alors:'date de facture + 60 jours',
     note:'Une prestation facturée après sa fin, ou sans fin connue, se compte depuis sa facture.',
     n:parRang[1]||0},
    {rang:2, nature:'Règle exception',
     quand:'Le client a un mandat de prélèvement GoCardless',
     alors:'fin de formation + 30 jours',
     note:'Le prélèvement raccourcit le délai : trente jours au lieu du barème du dispositif.',
     n:parRang[2]||0},
    {rang:3, nature:'Règle barème',
     quand:'Sinon — le barème du dispositif',
     alors:'voir le tableau ci-dessous',
     note:'Fin de formation + 60 j, sauf ETAT et OPCO à + 30 j, le financement personnel au début de formation, et Corporate - Alternance à la facture + 30 j.',
     n:parRang[3]||0},
    {rang:4, nature:'Règle repli',
     quand:'Sinon — aucune base de calcul',
     alors:'échéance Pennylane, à défaut la date de la ligne',
     note:'L’échéance se porte par pièce : toutes les lignes d’une même pièce prennent la sienne, calculée sur sa facture si elle en a une, sinon sur sa ligne la plus ancienne.',
     n:parRang[4]||0},
  ];
  // Le barème, dispositif par dispositif, tel qu'il a servi.
  const BAREME=[
    ['Agefiph','fin de formation',60],['AIF','fin de formation',60],
    ['B2B','fin de formation',60],['B2C-Entreprise','fin de formation',60],
    ['CPF','fin de formation',60],['POEI','fin de formation',60],
    ['Region','fin de formation',60],['Transition Pro','fin de formation',60],
    ['Interco','fin de formation',60],['Interne - DST Allemagne','fin de formation',60],
    ['ETAT','fin de formation',30],['OPCO','fin de formation',30],
    ['OPCO - Alternance','fin de formation',30],['Alternance','fin de formation',30],
    ['Financement personnel','début de formation',0],['Perso-Alternance','début de formation',0],
    ['Corporate - Alternance','date de facture',30],
  ];
  const ancien=new Map((d.regles||[]).map(r=>[r.dispositif,r]));
  d.regles=BAREME.map(([disp,base,jours])=>{
    const a=ancien.get(disp)||{};
    const exclu=(disp==='Interco'||disp==='Interne - DST Allemagne');
    // LE TYPE DE CLIENT DE LA RÈGLE EST CELUI DU BARÈME CAC, pas celui que
    // portait la balance de la maison. Repris tel quel, il annonçait « Interco
    // → Corporate » deux lignes au-dessus d'un tableau qui en fait son propre
    // type de client : une feuille de règles qui se contredit ne vaut rien.
    const famille=Object.keys(FAMILLES).find(f=>(FAMILLES[f]||[]).includes(disp))||'';
    return {dispositif:disp, type:famille||a.type||'', perimetre:a.perimetre||'',
      base, jours, repli:'échéance Pennylane, à défaut la date de la ligne',
      note:exclu?'Créance intragroupe : provisionnée à 0 % dans toutes les fenêtres.'
                :(base==='début de formation'?'La formation est payée d’avance : l’échéance court du début.'
                 :(jours===30?'Trente jours à compter de la base.':'Soixante jours à compter de la base.')),
      mots:a.mots||''};
  });
  // L'ordre d'affichage des types de client : l'intragroupe en dernier, après
  // les trois familles du barème.
  d.ordreTypeClient=['Étatique','Corporate','Financement personnel','Interco']
    .filter(x=>Object.keys(TAUX).includes(x));
  d.source=d.source+' · règles du commissaire aux comptes';
  d.doctrine='CAC';

  fs.mkdirSync(path.dirname(DST),{recursive:true});
  fs.writeFileSync(DST, JSON.stringify(d), 'utf8');
  const eur=n=>Math.round(n).toLocaleString('fr-FR')+' €';
  const T=d.synthese[d.synthese.length-1];
  console.log('balance âgée · règles CAC · arrêtée au '+d.arrete);
  console.log('  '+refaites.toLocaleString('fr-FR')+' écritures redatées · '
    +groupes.size.toLocaleString('fr-FR')+' créances · dictionnaire '+d.dico.length.toLocaleString('fr-FR'));
  console.log('  reste dû '+eur(T.total)+' · échu '+eur(T.echu)+' · non échu '+eur(T.nonEchu));
  console.log('\n  assiette      '+FENETRES.map(f=>f.label.padStart(14)).join('')+'         TOTAL');
  for(const f of Object.keys(TAUX))
    console.log('  '+f.padEnd(14)+assiette[f].map(v=>eur(v).padStart(14)).join('')
      +eur(assiette[f].reduce((a,b)=>a+b,0)).padStart(14));
  console.log('\n  provision     '+FENETRES.map(f=>f.label.padStart(14)).join('')+'         TOTAL');
  for(const f of Object.keys(TAUX))
    console.log('  '+f.padEnd(14)+provision[f].map(v=>eur(v).padStart(14)).join('')
      +eur(provision[f].reduce((a,b)=>a+b,0)).padStart(14));
  console.log('  '+'TOTAL'.padEnd(14)+FENETRES.map(()=>''.padStart(14)).join('')+eur(total).padStart(14));
  console.log('\n  provision théorique '+eur(total));
  console.log('  provision en compta '+eur(COMPTA.provisionEnCompta));
  console.log('  compte d’attente 511 '+eur(COMPTA.compte511));
  console.log('  PROVISION À PASSER   '+eur(d.provisionCac.aPasser));
  console.log('\n  écrit dans '+DST);
}
transformer();
