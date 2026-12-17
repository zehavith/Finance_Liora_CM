/* ═══════════════════════════════════════════════════════════════════════
   L'ONGLET OPÉRATIONNEL
   ═══════════════════════════════════════════════════════════════════════

   Repris de « Suivi recouvrement version 2 », onglet « Opérationnel »,
   13/11/2026 : « récupère de suivi recouvrement 2 l'onglet opérationnel et
   met le dans mon appli ».

   CE QU'IL RÉPOND : non pas « combien doit-on » — ça, c'est le pilotage —
   mais « qu'est-ce qu'il faut traiter, et depuis combien de temps ça
   attend ». Il lit les tableaux Monday, pas la comptabilité.

   LE CIRCUIT. Les quatre étapes et leurs cibles viennent de la v2, et la
   table qui range chaque groupe Monday dans son étape aussi. Vérifiée le
   13/11/2026 contre les neuf tableaux : elle couvre 100 % des groupes, zéro
   non classé. Ce modèle est PROPRE À CET ONGLET et ne remplace pas
   LioraRules.ETAPES, qui qualifie un groupe par ses mots et sert ailleurs :
   celui-ci dit quel service tient la facture et sous quel délai.

   L'ÂGE DANS L'ÉTAPE se compte depuis la date d'entrée quand Monday la
   porte (« Date MAJ qualif ADV », « Date bascule en recouvrement »…), sinon
   depuis la date de référence de l'étape — facture pour l'ADV, échéance
   pour les autres. D'où elle vient est écrit sous le graphique : un âge
   dont on ignore l'origine ne se vérifie pas.

   LES ENTRÉES ET LES SORTIES se lisent dans l'historique Monday, qui n'est
   pas dans le paquet publié. Elles se chargent à la demande, avec le même
   jeton que le reste de l'application, et le rapprochement se fait par le
   NUMÉRO DE FACTURE — les exports du paquet ne portent pas l'identifiant
   Monday des lignes.
   ═══════════════════════════════════════════════════════════════════════ */
(function (global) {
    'use strict';

    const U = () => global.LioraUI;

    // ── Le circuit, repris de la v2 ──
    const CIRCUIT = [
        { k: 'adv', n: 'Rendre payable', svc: 'ADV', cible: 10, ref: 'facture',
          d: 'Factures non conformes ou incomplètes, à rendre payables' },
        { k: 'rec', n: 'Relancer', svc: 'Recouvrement', cible: 15, ref: 'echeance',
          d: 'Factures échues à relancer' },
        { k: 'fin', n: 'Clôture', svc: 'Contentieux', cible: 90, ref: 'echeance',
          d: 'Contentieux, perdu, attente de décision de passage en perte' },
        { k: 'cor', n: 'Corriger', svc: 'Comptabilité', cible: 30, ref: 'echeance',
          d: 'Paiement reçu non lettré, facture à annuler, toute autre clôture' },
    ];
    const ETAPE = {}; CIRCUIT.forEach(e => { ETAPE[e.k] = e; });

    // Numéro de groupe Monday → étape. « cours » = pas encore à traiter.
    const GROUPE_ETAPE = {
        '1.0.1': 'adv',
        '1.1.1': 'adv', '1.1.2': 'adv', '1.1.3': 'adv', '1.1.4': 'adv', '1.1.5': 'cours',
        // 1.2.2 « Recouvrement - Facture à déposer » venait de la v2 dans « Rendre
        // payable ». « Il y a dans le rendre payable des factures en recouvrement,
        // je ne comprends pas pourquoi » : un groupe du tableau Recouvrement est
        // tenu par le recouvrement, il compte donc dans « Relancer ».
        '1.2.1': 'rec', '1.2.2': 'rec', '1.2.3': 'rec', '1.2.4': 'fin', '1.2.5': 'fin',
        '1.2.6': 'rec', '1.2.7': 'rec', '1.2.8': 'cor',
        '1.3.1': 'adv', '1.3.5': 'cours',
        '2.1.1': 'adv', '2.1.1.1': 'adv', '2.1.2': 'cor', '2.1.3': 'cor', '2.1.4': 'rec',
        '2.1.5': 'rec', '2.1.6': 'fin', '2.1.7': 'cours', '2.1.8': 'cor',
        '2.2.1': 'adv', '2.2.2': 'rec', '2.2.3': 'cor', '2.2.4': 'cor', '2.2.5': 'cours',
        '2.2.6': 'cor', '2.2.9': 'cor', '2.2.10': 'cor',
        '2.3.1': 'rec', '2.3.3': 'rec', '2.3.5': 'cours', '2.3.6': 'cours', '2.3.7': 'cours',
        '2.3.9': 'cor', '2.3.10': 'cor',
        '2.4.2': 'rec', '2.4.3': 'rec', '2.4.7': 'cours', '2.4.9': 'cor', '2.4.10': 'cor',
    };

    // ═════════ VERSION 3 : TOUS LES GROUPES DE MONDAY, CLASSÉS OU DITS ═════════
    //
    // « Il faut que tu arrives à identifier quel groupe se trouve dans quelle
    // catégorie. » La table ci-dessus ne connaissait que les groupes qui
    // portaient des factures le 13/11/2026. Monday en compte d'autres, vides
    // ce jour-là : une facture qui y arrivait sortait du circuit sans que rien
    // ne le dise. Ils sont rangés ici PAR ANALOGIE avec les groupes déjà
    // classés (« Facture déposée » suit 1.2.7, « En traitement Comptabilité »
    // suit 1.2.8…), et l'écran les signale « à vérifier » : ce classement est
    // une proposition, pas une règle qu'elle a écrite.
    const AJOUTS_V3 = {
        '1.1.6': 'cours',   // Factures en cours - fin de formation
        '1.1.7': 'cor',     // En cours comptabilité
        // « Ds relancer il ne doit pas y avoir entreprise OPCO » : une facture OPCO n'est jamais à relancer,
        // au plus à rendre payable (service ADV), même dans le groupe « Facture en recouvrement » du tableau OPCO.
        '1.3.2': 'adv',     // Facture en recouvrement
        '1.3.3': 'adv',     // Facture déposée
        '1.3.4': 'cor',     // En traitement Comptabilité
        '1.3.9': 'cor',     // Comptabilité : Pennylane non pointé / paiement non remonté
        '2.1.9': 'cor', '2.1.10': 'cor',
        '2.2.8': 'cor',     // Comptabilité : Avoir non rapproché à la facture
        '2.1.11': 'cor', '2.3.11': 'cor', '2.4.11': 'cor', '1.1.8': 'cor',
        '2.3.12': 'cor', '2.4.12': 'cor',   // En traitement Comptabilité, créé sur Pôle emploi et Financement complexe   // le même groupe, créé sur les autres tableaux
        // Financement personnel : « Factures à qualifier » et « Factures à suivre » sont encore à rendre payables (service ADV),
        // tant qu'aucun paiement n'est trouvé dans Pennylane.
        // (ces deux groupes sont réglés plus haut, dans la table d'origine)
        '2.3.2': 'adv',     // Factures avec action partielle à faire
        '2.3.4': 'rec',     // Factures déposées
        '2.3.8': 'fin',     // Factures qualifiées en perte
        '2.4.1': 'adv',     // Factures à classer
        '2.4.4': 'rec',     // Dossier transmis
        '2.4.5': 'rec',     // Facture en recouvrement
        '2.4.6': 'cours', '2.4.8': 'cours',   // Facture en cours REGION / AGEFIPH
    };
    Object.keys(AJOUTS_V3).forEach(p => { if (!GROUPE_ETAPE[p]) GROUPE_ETAPE[p] = AJOUTS_V3[p]; });
    // Un groupe sans numéro se reconnaît à son titre.
    const TITRE_ETAPE = { 'facture en cours sellsy': 'cours' };
    const cleTitre = t => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();

    // Les groupes des neuf tableaux, tels que Monday les nomme (relevé du
    // 13/11/2026). Ils servent à écrire la table de correspondance en entier,
    // groupes vides compris ; un groupe créé depuis s'y ajoute tout seul dès
    // qu'une facture le porte.
    const REFERENTIEL = [
        ['1.0. Entreprise - Tampon', ['1.0.1. Factures à qualifier', '1.0.2. Technique - Assigné à ADV/Recouvrement',
            '1.0.9. Technique - Factures incomplètes', '1.0.9. Technique - Contentieux',
            '1.0.9. Technique - Pas encore à échéance', '1.0.9. Technique - Facture Alternance',
            '1.0.9. Technique - Facture OPCO']],
        ['1.1. Entreprise - ADV', ['1.1.1. Factures non conformes', '1.1.2. Factures incomplètes (Mail)',
            '1.1.3. Facture avec action à faire - B2B', '1.1.4. Factures avec action fin de formation',
            '1.1.5. Factures en cours', '1.1.6. Factures en cours -fin de formation', '1.1.7. En cours comptabilité',
            '1.1.9. Technique - Tampon', '1.1.9. Technique - Archive', '1.1.9. Technique - Service recouvrement']],
        ['1.2. Entreprise - Recouvrement', ['1.2.1. Recouvrement - Facture à relancer',
            '1.2.2.  Recouvrement - Facture à déposer',
            '1.2.3. Dossiers à retraiter - Déposée depuis + de 30 jours / Paiement prévu révolu',
            "1.2.4. Facture catégorie ''perdu'' / ''Partiellement perdu''", '1.2.5 Service contentieux',
            '1.2.6. Paiement Prévu', '1.2.7. Facture déposée', '1.2.8. En traitement Comptabilité',
            '1.2.9. Technique - Service ADV', '1.2.9. Technique - Tampon', '1.2.9. Technique - Archive']],
        ['1.3. Entreprise - OPCO', ['1.3.1. Factures à déposer', '1.3.2 Facture en recouvrement',
            '1.3.3. Facture déposée', '1.3.4. En traitement Comptabilité', '1.3.5. Facture en cours Filiz',
            'Facture en cours sellsy', '1.3.9. Technique - Archive', '1.3.9. Comptabilité : Pennylane non pointé',
            '1.3.9. Comptabilité : Paiement non remonté sur Sellsy']],
        ['2.1. Financement Personnel', ['2.1.1. Factures à qualifier', '2.1.1.1 Factures à suivre',
            '2.1.2. Factures à reclasser', '2.1.3. Factures à annuler', '2.1.4 Recouvrement - En cours de traitement',
            '2.1.5 Recouvrement - Dossier traité', '2.1.6. Facture en Contentieux', '2.1.7. Facture en cours',
            '2.1.8. En traitement Comptabilité - Paiement non validé', '2.1.9. Comptabilité : Pennylane non pointé',
            '2.1.10. Comptabilité : Paiement non remonté sur Sellsy']],
        ['2.2. Financement CPF', ['2.2.1 Facture à Traiter',
            '2.2.2  Factures CPF recouvrement- Fin de formation + 60 jours dépassée',
            '2.2.3  Factures CPF - Remboursement, dossier à annuler', '2.2.4  Factures CPF à annuler',
            '2.2.5  Factures en cours', '2.2.6. Facture En traitement Comptabilité', '2.2.8. Facture Archivée',
            '2.2.9. Comptabilité : Pennylane non pointé - sellsy pointé',
            '2.2.10. Comptabilité : Paiement non remonté sur Sellsy - Pennylane pointé']],
        ['2.3. Financement pôle emploi : AIF / POEI', ['2.3.1 Factures à échéance',
            '2.3.2 Factures avec action partielle à faire', '2.3.3 Factures en recouvrement',
            '2.3.4  Factures déposées', '2.3.5 Factures en cours AIF', '2.3.6 Factures en cours POEI',
            '2.3.7 Factures en cours Pôle emploi - B2B', '2.3.8 Factures qualifiées en perte',
            '2.3.9. Comptabilité : Pennylane non pointé', '2.3.10. Comptabilité : Paiement non remonté sur Sellsy']],
        ['2.4. Financement complexe : REGION / TRANSITION / AGEFIPH', ['2.4.1. Factures à classer',
            '2.4.2. Factures à échéance', '2.4.3. Factures en recouvrement non qualifiées par service ADV',
            '2.4.4. Dossier transmis', '2.4.5. Facture en recouvrement', '2.4.6. Facture en cours REGION',
            '2.4.7. Facture en cours TRANSITION PRO', '2.4.8. Facture en cours AGEFIPH',
            '2.4.9. Comptabilité : Pennylane non pointé', '2.4.10. Comptabilité : Paiement non remonté sur Sellsy']],
    ];

    const estTechnique = t => {
        const R = global.LioraRules;
        return !!(R && R.estGroupeTechnique && R.estGroupeTechnique(t));
    };
    // La catégorie d'un groupe, d'après son seul titre : une des quatre
    // étapes, « cours », « technique », ou null quand rien ne le classe.
    // Les groupes reclassés à la main dans l'onglet « Règles d'application » :
    // titre du groupe → catégorie choisie (« aucune » = non classé).
    const SURCHARGES = {};
    // VERSION 3 — LE TITRE PASSE AVANT LE NUMÉRO pour les groupes que Monday renumérote. Le 29/11/2026, un groupe
    // « 2.2.5. Facture Traité / Service fait validé, facture déposée » a été créé sur le CPF : « Factures en cours » est
    // devenu 2.2.6 et « En traitement Comptabilité » 2.2.7. Lus par leur titre, ils gardent leur étape quel que soit le numéro.
    const TITRES_REGLES = [
        // Tableau CPF : les groupes ont été renumérotés dans Monday, on les reconnaît donc à leur nom, pas à leur numéro.
        [/^\s*2\.2\..*recouvrement/i, 'rec'],
        [/^\s*2\.2\..*(probl[ée]matique|[àa] annuler|remboursement)/i, 'cor'],
        [/^\s*2\.2\..*(service fait valid|facture d[ée]pos[ée]e|facture trait[ée])/i, 'cours'],   // déposée sur EDOF : on attend le versement
        [/^\s*2\.2\..*factures? en cours/i, 'cours'],
        [/en traitement comptabilit/i, 'cor'],
        [/^\s*2\.2\..*comptabilit/i, 'cor'],
        [/^\s*2\.2\..*[àa] traiter/i, 'adv']];
    const categorieOrigine = titre => { const r = TITRES_REGLES.find(x => x[0].test(String(titre || ''))); return (r && r[1]) || GROUPE_ETAPE[prefixe(titre)] || TITRE_ETAPE[cleTitre(titre)] || null; };
    function categorieDuGroupe(titre) {
        if (estTechnique(titre)) return 'technique';
        const s = SURCHARGES[cleTitre(titre)];
        if (s) return s === 'aucune' ? null : s;
        return categorieOrigine(titre);
    }
    // Un groupe que la version 3 a rangé par analogie, et que personne n'a confirmé.
    const estPropose = titre => !SURCHARGES[cleTitre(titre)] && !estTechnique(titre)
        && !!AJOUTS_V3[prefixe(titre)] && AJOUTS_V3[prefixe(titre)] === categorieOrigine(titre);
    const LIB_CATEGORIE = {
        cours: ['Sous contrôle', 'groupe « en cours » : compté dans « Sous contrôle » tant que l’échéance n’est pas passée'],
        technique: ['Technique / archive', 'groupe de service — non compté'],
    };

    // PAS DE MÉTRIQUE « SANS RELANCE », 13/11/2026, et c'est un constat, pas un
    // oubli : AUCUN des sept tableaux de travail ne porte de date de dernière
    // relance. « Relance 1 - J », « Relance 1 » et « Blocage manuel des
    // relances » ne sont pas des dates. La v2 affichait « 100 % de dossiers
    // qui dorment » — vrai au sens du calcul, faux au sens de la réalité :
    // il ne mesurait que l'absence de la colonne. Il n'est pas repris.

    // ── l'état de l'onglet ──
    const F = { etape: 'adv', q: '', deplies: {} };
    let HIST = null;                    // { mois, de, le, par: Map(etape → {e,s,dest,dur}) }
    let histEtat = { s: 'idle', msg: '' };
    let FOCUS_OUVERT = true, OU_OUVERT = false, FOCUS_GROUPE = null;
    let LISTE_FILTRE = 'tout', LISTE_COURANTE = { pr: [], k: '', nom: 'tout' };
    let DERNIERES = [];                 // les factures du dernier rendu

    // ═════════ helpers ═════════
    const prefixe = t => { const m = /^\s*(\d+(?:\.\d+)+)/.exec(String(t || '')); return m ? m[1] : ''; };
    const esc = s => U().escapeHtml(String(s == null ? '' : s));
    const eur = v => U().euros(v);
    const nb = v => (v == null || !isFinite(v)) ? '—' : Math.round(v).toLocaleString('fr-FR');
    const JOUR = 86400000;
    const auj = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
    const jours = (a, b) => (!a || !b) ? null : Math.round((b - new Date(a)) / JOUR);
    const mediane = arr => { const a = arr.filter(x => x != null && isFinite(x)).sort((x, y) => x - y);
        if (!a.length) return null;
        const m = Math.floor(a.length / 2);
        return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
    const somme = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);

    // Le reste dû fait foi ; à défaut le montant TTC.
    const montantDe = f => (f.resteDu != null && isFinite(f.resteDu)) ? f.resteDu : (f.montant || 0);

    // Le groupe et le tableau Monday qui rangent la facture dans son étape.
    // Une facture peut figurer sur plusieurs tableaux ; c'est sa ligne de
    // travail — celle que le circuit suit — qui compte ici.
    const groupeDe = f => String(f.groupeOperationnel || f.groupe || '').trim() || '(sans groupe)';
    const tableauDe = f => String(f.boardOperationnel || f.board || '').trim() || '(tableau inconnu)';

    const estPoleAdv = t => /^\s*2\.[34]\b|^\s*2\.[34]\./.test(String(t || ''));
    /** La colonne « ETAT FACTURE » (Financement complexe) ou « Avancée Etat facture » (Pôle emploi) : ADV, En cours, RECOUVREMENT, ou vide. */
    function etatFacture(f) {
        const b = f.__brut; if (!b) return '';
        const k = Object.keys(b).find(x => /^(avanc[ée]e\s+)?[ée]tat\s+facture$/i.test(x.trim()));
        const v = k ? String(b[k] || '').trim().toLowerCase() : '';
        return /recouvrement/.test(v) ? 'rec' : /^adv/.test(v) ? 'adv' : /en cours/.test(v) ? 'cours' : '';
    }
    // Ce qui reste à encaisser : rien sur une facture payée ou annulée par avoir, même encore rangée dans Monday.
    const resteAEncaisser = f => (f.paye || f.soldeeParAvoir) ? 0 : montantDe(f);
    const etapeDe = f => {
        if (f.groupeTechnique) return null;
        const g = f.groupeOperationnel || f.groupe || '';
        const c = categorieDuGroupe(g);
        // VERSION 3 — PÔLE EMPLOI (2.3) ET FINANCEMENT COMPLEXE (2.4) : pour l'instant, leurs factures « en recouvrement »
        // sont à rendre payables par le service ADV, sauf celles dont la colonne « Avancée Etat facture » (ou « ETAT FACTURE »)
        // dit « Recouvrement ».
        // Sur ces deux tableaux, c'est la colonne d'état qui décide : une facture n'est « à relancer » que si elle dit
        // RECOUVREMENT ; « ADV » la range dans Rendre payable, « En cours » dans Sous contrôle. Colonne vide : la facture
        // d'un groupe de recouvrement reste à rendre payable. Les groupes de comptabilité et de perte gardent leur étape.
        if (estPoleAdv(f.board || g) && c !== 'cor' && c !== 'fin' && c !== 'technique') {
            const e = etatFacture(f);
            if (e) return e;
            if (c === 'rec') return 'adv';
        }
        // ENTREPRISE - OPCO (1.3) : jamais dans « Relancer ». Ce qu'un groupe rangerait à relancer compte en « Rendre payable ».
        if (c === 'rec' && /^\s*1\.3\b|entreprise\s*-\s*opco/i.test(String(f.board || ''))) return 'adv';
        return (c && c !== 'technique') ? c : null;
    };

    // L'ÉTAPE AFFICHÉE : quand la version 3 a rangé chaque facture dans son circuit par financement (lecture EDOF pour le CPF,
    // factures payées encore à déplacer dans « Corriger », échues restées « en cours »…), toutes les cartes suivent ce rangement.
    // Sans lui, l'étape est celle du groupe Monday.
    const surcharge = () => (global.__etapeCircuit instanceof Map && global.__etapeCircuit.size) ? global.__etapeCircuit : null;
    const etapeVue = f => { const s = surcharge(); if (!s) return etapeDe(f); const k = s.get(f); return (k && ETAPE[k]) ? k : null; };

    // Les factures non réglées qu'aucune catégorie ne range : elles ne sont
    // dans aucune étape, et l'écran doit le dire plutôt que les taire.
    function nonClassees(factures) {
        return (factures || []).filter(f => {
            if (f.paye || f.groupeTechnique) return false;
            if (f.role === 'payees' || f.role === 'technique' || f.role === 'ignore' || f.role === 'sellsy') return false;
            if (/^avr/i.test(String(f.numero || ''))) return false;
            return categorieDuGroupe(groupeDe(f)) == null;
        });
    }

    /**
     * La table de correspondance : chaque groupe de chaque tableau, la
     * catégorie où il compte, et combien de factures non réglées il porte.
     */
    function tableCorrespondance(factures) {
        const ouvertesPar = new Map();          // tableau → titre de groupe → factures non réglées
        for (const f of (factures || [])) {
            if (f.paye || f.role === 'payees' || f.role === 'sellsy' || f.role === 'ignore') continue;
            if (/^avr/i.test(String(f.numero || ''))) continue;
            const t = tableauDe(f), g = groupeDe(f);
            if (!ouvertesPar.has(t)) ouvertesPar.set(t, new Map());
            const m = ouvertesPar.get(t);
            if (!m.has(g)) m.set(g, []);
            m.get(g).push(f);
        }
        // Le référentiel d'abord, puis ce que les données portent en plus.
        const num = t => prefixe(t).split('.').slice(0, 2).join('.');
        const tableaux = REFERENTIEL.map(r => ({ nom: r[0], groupes: r[1].slice() }));
        for (const [t, m] of ouvertesPar) {
            let cible = tableaux.find(x => num(x.nom) && num(x.nom) === num(t));
            if (!cible) { cible = { nom: t, groupes: [] }; tableaux.push(cible); }
            const connus = new Set(cible.groupes.map(cleTitre));
            for (const g of m.keys()) if (!connus.has(cleTitre(g))) cible.groupes.push(g);
            cible.donnees = cible.donnees || new Map();
            for (const [g, arr] of m) cible.donnees.set(cleTitre(g), (cible.donnees.get(cleTitre(g)) || []).concat(arr));
        }
        let h = '<table class="op-t op-corr"><thead><tr><th>Groupe Monday</th><th>Compte dans</th>'
              + '<th class="n">Factures non réglées</th></tr></thead><tbody>';
        for (const t of tableaux) {
            h += '<tr class="op-sous-tableau op-corr-tableau"><td colspan="3">' + esc(t.nom) + '</td></tr>';
            for (const g of t.groupes) {
                const cat = categorieDuGroupe(g);
                const its = (t.donnees && t.donnees.get(cleTitre(g))) || [];
                const propose = estPropose(g);
                let lib;
                if (cat && ETAPE[cat]) {
                    lib = '<span class="op-chip op-cat-' + cat + '">' + esc(ETAPE[cat].n) + '</span> '
                        + '<span class="op-pied">' + esc(ETAPE[cat].svc) + '</span>';
                } else if (cat) {
                    lib = '<span class="op-chip">' + esc(LIB_CATEGORIE[cat][0]) + '</span> '
                        + '<span class="op-pied">' + esc(LIB_CATEGORIE[cat][1]) + '</span>';
                } else {
                    lib = '<span class="op-chip mauvais">Non classé</span> '
                        + '<span class="op-pied">ce groupe n’est rangé dans aucune étape</span>';
                }
                if (propose) lib += ' <span class="op-chip moyen" title="Ce groupe n’était pas classé : la version 3 '
                    + 'le range par analogie avec un groupe voisin. À confirmer.">à vérifier</span>';
                h += '<tr><td>' + esc(g) + '</td><td>' + lib + '</td><td class="n">'
                   + (its.length ? ouvrable(nb(its.length), g, its,
                        'Factures non réglées du groupe Monday « ' + g + ' », tableau « ' + t.nom + ' ».') : '0')
                   + '</td></tr>';
            }
        }
        return h + '</tbody></table>';
    }

    // ═════════ VERSION 3 : CHAQUE NOMBRE S'OUVRE SUR SES FACTURES ═════════
    //
    // « Lorsque tu parles de "Rendre payable", que je puisse retrouver à quoi
    // correspond le nombre de factures, dans quels tableaux elles sont. »
    // Un nombre devient un bouton : il ouvre la liste des factures qu'il
    // compte, avec pour chacune son tableau et son groupe Monday. Les lots
    // sont enregistrés pendant le rendu et retrouvés au clic par leur rang.
    let LOTS = [];
    function lot(titre, its, note, opts) {
        LOTS.push({ titre, its: its || [], note: note || '', completer: !!(opts && opts.completer), raison: (opts && opts.raison) || null });
        return LOTS.length - 1;
    }
    // Le nombre cliquable. `texte` est ce qui s'affiche ; le lot est ce qui s'ouvre.
    function ouvrable(texte, titre, its, note, opts) {
        if (!its || !its.length) return texte;
        return '<button type="button" class="op-lien" data-lot="' + lot(titre, its, note, opts)
            + '" title="Voir ces ' + nb(its.length) + ' factures">' + texte + '</button>';
    }

    // Les groupes Monday qui composent une étape, d'après la table ci-dessus.
    // Les numéros des groupes du référentiel que la règle en vigueur range
    // dans cette étape — reclassements faits à la main compris.
    const groupesDeLEtape = k => { const vus = [];
        REFERENTIEL.forEach(t => t[1].forEach(g => { if (categorieDuGroupe(g) === k) { const p = prefixe(g) || g;
            if (vus.indexOf(p) < 0) vus.push(p); } }));
        return vus; };

    // Tableau → groupe → factures, les plus fournis d'abord.
    function composition(its) {
        const t = new Map();
        for (const f of its) {
            const tb = tableauDe(f), g = groupeDe(f);
            if (!t.has(tb)) t.set(tb, new Map());
            const m = t.get(tb);
            if (!m.has(g)) m.set(g, []);
            m.get(g).push(f);
        }
        return [...t.entries()].map(([tableau, m]) => {
            const groupes = [...m.entries()].map(([groupe, arr]) => ({ groupe, its: arr }))
                .sort((a, b) => b.its.length - a.its.length);
            return { tableau, groupes, its: [].concat(...groupes.map(g => g.its)) };
        }).sort((a, b) => b.its.length - a.its.length);
    }

    const lienMonday = f => (/^\d+$/.test(String(f.itemId || '')) && /^\d+$/.test(String(f.boardId || '')))
        ? '<a href="https://cyberuniversity.monday.com/boards/' + f.boardId + '/pulses/' + f.itemId
          + '" target="_blank" rel="noopener">' + esc(f.numero) + '</a>'
        : esc(f.numero);

    // ═════════ VERSION 3 : COMPLÉTER LA DATE QUI MANQUE, SUR PLACE ═════════
    //
    // « Lorsque l'on clique dessus je dois pouvoir compléter direct. » Une
    // facture « à qualifier » n'a pas d'échéance parce qu'il lui manque la
    // date sur laquelle sa règle s'appuie. La liste dit laquelle, et la
    // laisse saisir. La date est gardée dans ce navigateur et sert au calcul
    // ici ; elle n'est PAS écrite dans Monday, et la liste le dit.
    const NOM_DATE = { dateFacture: 'Date de facture', dateFinFormation: 'Fin de formation',
                       dateDebutFormation: 'Début de formation' };
    function dateManquante(f) {
        const R = global.LioraRules, st = global.__recouvrement || {};
        const r = (R && R.getRule) ? R.getRule(f.financement, st.rules) : null;
        const champs = [r && r.base, r && r.fallback, 'dateFacture'].filter(c => NOM_DATE[c]);
        return champs.find(c => !f[c]) || champs[0] || 'dateFacture';
    }
    function celluleCompleter(f, i) {
        const champ = dateManquante(f);
        return '<td class="op-compl"><label class="op-pied" for="op-date-' + i + '">' + esc(NOM_DATE[champ])
            + '</label><span class="op-compl-l"><input type="date" class="input input-sm" id="op-date-' + i + '">'
            + '<button type="button" class="btn btn-primary btn-sm" data-completer="' + i + '" data-champ="'
            + champ + '">Enregistrer</button></span></td>';
    }

    // CPF : la « Compta Qualification » ; à défaut le « Statut appli claude » ; à défaut le « Groupe / Qualification ».
    function qualifCpf(f) {
        const b = (f && f.__brut) || {}, cles = Object.keys(b);
        const lire = re => { const k = cles.find(x => re.test(x.trim())); return k ? String(b[k] || '').trim() : ''; };
        let v = lire(/^compta\s+qualification$/i); if (v) return { v, src: 'Compta Qualification' };
        v = lire(/^statut\s+appli\s+claude$/i); if (v) return { v, src: 'Statut appli claude' };
        v = lire(/^groupe\s*\/\s*qualification$/i); if (v) return { v, src: 'Groupe / Qualification' };
        return null;
    }
    const celluleQualifCpf = f => { if (f.financement !== 'CPF') return '<td>—</td>'; const q = qualifCpf(f);
        return '<td>' + (q ? esc(q.v) + (q.src !== 'Compta Qualification' ? '<br><span class="op-pied">' + esc(q.src) + '</span>' : '') : '<span class="op-pied">—</span>') + '</td>'; };

    // POURQUOI LA FACTURE EST DANS CETTE ÉTAPE : la règle qui l'y a rangée quand il y en a une, sinon la colonne
    // d'état (Pôle emploi, Financement complexe), la qualification ou le groupe Monday.
    const NOM_ETAPE = { ctl: 'Sous contrôle', adv: 'Rendre payable', rec: 'Relancer', fin: 'Clôture', cor: 'Corriger' };
    function raisonEtape(f) {
        // UNE SEULE RAISON (15/12/2026) : « mets-moi ce qui justifie le passage dans cette étape ».
        const s = surcharge(), k = (s && s.get(f)) || etapeDe(f), g = groupeDe(f);
        const etapeG = categorieDuGroupe(g), kG = etapeG === 'cours' ? 'ctl' : etapeG;
        const r = retard(f), ech = f.dateEcheance || f.dateEcheanceSource;
        if (f.__raisonEtape) {
            const t = String(f.__raisonEtape).replace(/^\s*\d+[a-z]*(\s+bis)?\s*·\s*/i, '');
            // CPF : service fait, dépôt ou attente de règlement — c'est le délai après la fin de formation qui range la facture.
            if (/^\s*(2a|2b|3)\s*·/.test(String(f.__raisonEtape)) && (k === 'ctl' || k === 'adv'))
                return 'Fin de formation + 60 jours ' + (k === 'ctl' ? 'non dépassée' : 'dépassée') + ' (' + t.charAt(0).toLowerCase() + t.slice(1) + ')';
            return t;
        }
        if (k === 'cor' && f.soldeeParAvoir) return 'Annulée par un avoir, encore dans Monday';
        if (k === 'cor' && f.paye) return 'Payée, encore dans Monday';
        if (k === 'cor' && f.reglementPropose) return 'Règlement reçu non lettré';
        if (estPoleAdv(f.board || g) && (k === 'adv' || k === 'rec' || k === 'ctl') && kG !== 'cor' && kG !== 'fin') {
            const b = f.__brut || {}, c = Object.keys(b).find(x => /^(avanc[ée]e\s+)?[ée]tat\s+facture$/i.test(x.trim()));
            const v = c ? String(b[c] || '').trim() : '';
            if (v) return '« ' + c.trim() + ' » : ' + v;
            if (k === 'adv' && kG === 'rec') return '« Avancée Etat facture » vide : à rendre payable par l’ADV';
        }
        if (kG === k) return 'Groupe Monday : ' + g;
        if (k === 'ctl') return r != null && r <= 0 ? 'Pas encore échue (échéance ' + U().dateFR(ech) + ')'
            : /gocard/i.test(JSON.stringify(f.qualifs || {}) + ' ' + g) ? 'Prélèvement GoCardless validé' : 'Gardée sous contrôle par la règle';
        if (r != null && r > 0 && kG === 'ctl') return 'Échue depuis ' + r + ' j, encore dans un groupe « en cours »';
        if (r != null && r > 0) return 'Échue depuis ' + r + ' j';
        return 'Groupe Monday : ' + g;
    }


    const LIGNES_MAX = 2000;
    function montrerLot(l) {
        const its = l.its.slice().sort((a, b) => montantDe(b) - montantDe(a));
        const comp = composition(its);
        const avecCpf = its.some(f => f.financement === 'CPF');
        const resume = comp.map(c => '<span class="op-chip">' + esc(c.tableau) + ' · ' + nb(c.its.length) + '</span>').join(' ');
        const lignes = its.slice(0, LIGNES_MAX).map(f => {
            const r = retard(f), ech = f.dateEcheance || f.dateEcheanceSource;
            return '<tr><td>' + lienMonday(f)
                + ((f.client && f.client !== '—') || f.apprenant
                    ? '<br><span class="op-pied">' + esc(f.client && f.client !== '—' ? f.client : f.apprenant) + '</span>' : '')
                + '</td><td>' + esc(tableauDe(f)) + '</td><td>' + esc(groupeDe(f)) + '</td>'
                + '<td>' + esc(f.financement || '—') + '</td>'
                + (avecCpf ? celluleQualifCpf(f) : '')
                + '<td class="op-raison">' + esc((l.raison || raisonEtape)(f)) + '</td>'
                + '<td class="n">' + eur(montantDe(f)) + '</td>'
                + '<td class="n">' + (ech ? U().dateFR(ech)
                    + (r != null && r > 0 ? '<br><span class="op-pied">dépassée de ' + r + ' j</span>' : '')
                    : '<span class="op-acompleter">à qualifier</span>') + '</td>'
                + (l.completer ? celluleCompleter(f, its.indexOf(f)) : '') + '</tr>';
        }).join('');
        const html = (l.note ? '<p class="op-pied op-lot-note">' + esc(l.note) + '</p>' : '')
            + '<p class="op-lot-total"><b>' + nb(its.length) + ' factures</b> · ' + eur(somme(its, montantDe))
            + ' de restant dû</p>'
            + '<p class="op-lot-resume"><span class="op-pied">Tableaux Monday :</span> ' + resume + '</p>'
            + '<div class="table-wrap"><table class="op-t"><thead><tr><th>Facture · client</th>'
            + '<th>Tableau Monday</th><th>Groupe Monday</th><th>Financement</th>'
            + (avecCpf ? '<th>Qualification compta</th>' : '')
            + '<th>' + (l.raison ? 'Raison' : 'Raison de l’étape') + '</th>'
            + '<th class="n">Restant dû</th><th class="n">Échéance</th>'
            + (l.completer ? '<th>Date à compléter</th>' : '') + '</tr></thead><tbody>'
            + lignes + '</tbody></table></div>'
            + (l.completer ? '<p class="op-pied">La date saisie sert au calcul de l’échéance dans cette '
                + 'application et reste dans ce navigateur. Elle n’est pas écrite dans Monday : '
                + 'pensez à l’y reporter, sans quoi la facture reviendra « à qualifier » sur un autre poste.</p>' : '')
            + (its.length > LIGNES_MAX ? '<p class="op-pied">Les ' + LIGNES_MAX + ' plus gros montants sur '
                + nb(its.length) + '. « Exporter en Excel » donne toutes les lignes.</p>' : '');
        const corps = U().modal(l.titre, html, [
            { label: 'Exporter en Excel', close: false, onClick: () => exporterLot(l.titre, its, l.raison) },
            { label: 'Fermer', primary: true },
        ], { large: true });
        if (!l.completer || !corps) return;
        corps.querySelectorAll('[data-completer]').forEach(b => b.onclick = async () => {
            const i = +b.dataset.completer, f = its[i];
            const champ = b.dataset.champ, saisie = corps.querySelector('#op-date-' + i);
            const V3 = global.LioraV3;
            if (!f || !saisie || !saisie.value) { U().toast('Choisissez d’abord une date.', 'error'); return; }
            if (!V3 || !V3.completerDate) { U().toast('La saisie n’est pas disponible ici.', 'error'); return; }
            b.disabled = true;
            const ok = await V3.completerDate(f.cle, champ, saisie.value);
            if (ok) {
                b.closest('td').innerHTML = '<span class="op-chip bon">' + esc(NOM_DATE[champ]) + ' enregistrée</span>';
            } else {
                b.disabled = false;
                U().toast('La date n’a pas pu être appliquée à cette facture.', 'error');
            }
        });
    }

    function exporterLot(titre, its, raison) {
        const X = global.XLSX;
        if (!X) { U().toast && U().toast('SheetJS n’est pas chargé.'); return; }
        const lignes = its.map(f => ({
            'Facture': f.numero, 'Client': f.client, 'Apprenant': f.apprenant || '',
            'Tableau Monday': tableauDe(f), 'Groupe Monday': groupeDe(f),
            'Étape du circuit': (ETAPE[etapeVue(f)] || {}).n || '',
            [raison ? 'Raison' : 'Raison de l’étape']: (raison || raisonEtape)(f),
            'Financement': f.financement || '',
            'Qualification compta': f.financement === 'CPF' ? ((qualifCpf(f) || {}).v || '') : '',
            'Qualification compta — colonne lue': f.financement === 'CPF' ? ((qualifCpf(f) || {}).src || '') : '',
            'Problématique': f.problematique || '',
            'Restant dû': montantDe(f), 'Échéance': f.dateEcheance || f.dateEcheanceSource || '',
            'Jours de retard': retard(f) == null ? '' : retard(f),
            'Propriétaire': f.proprietaire || '',
        }));
        const wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.json_to_sheet(lignes), 'Factures');
        X.writeFile(wb, 'operationnel-' + String(titre).toLowerCase().replace(/[^a-z0-9]+/gi, '-').slice(0, 40)
            + '-' + new Date().toISOString().slice(0, 10) + '.xlsx');
    }

    // Les factures que le circuit suit : ni réglées, ni avoirs, ni « en cours ».
    function ouvertes(factures) {
        return (factures || []).filter(f => {
            if (surcharge()) return !!etapeVue(f);
            if (f.paye) return false;
            if (/^avr/i.test(String(f.numero || ''))) return false;
            const k = etapeDe(f);
            return !!(k && ETAPE[k]);
        });
    }

    // L'âge dans l'étape, et d'où il vient.
    function ageEtape(f, k) {
        const e = ETAPE[k], t = auj();
        // VERSION 3 — une date d'entrée dans le FUTUR n'en est pas une : sur le tableau CPF, la colonne « Date basculement
        // en recouvrement » porte la date PRÉVUE du passage en recouvrement. La retenir donnait un âge négatif.
        if (f.dateEtape && new Date(f.dateEtape) <= t) return { j: jours(f.dateEtape, t), src: 'etape' };
        // CPF à rendre payable : l'étape commence à la fin de formation + 45 jours (réglable dans les règles d'application).
        if (k === 'adv' && f.dateFinFormation && /cpf/i.test(String(f.financement || '') + ' ' + String(f.board || ''))) {
            const reg = (global.LioraV3Regles && global.LioraV3Regles.reglages && global.LioraV3Regles.reglages()) || {};
            const jp = +((reg.controle || {}).cpfPayable) > 0 ? +reg.controle.cpfPayable : 60;
            const debut = new Date(new Date(f.dateFinFormation).getTime() + jp * 86400000);
            return { j: Math.max(0, jours(debut, t)), src: 'ref' };
        }
        const ref = e.ref === 'facture' ? f.dateFacture : (f.dateEcheance || f.dateEcheanceSource);
        return ref ? { j: Math.max(0, jours(ref, t)), src: 'ref' } : { j: null, src: 'aucune' };
    }

    function statsEtape(items, k) {
        const its = items.filter(f => etapeVue(f) === k);
        const ages = its.map(f => ageEtape(f, k).j).filter(j => j != null);
        const cible = ETAPE[k].cible;
        return {
            its, st: its.length, mt: somme(its, resteAEncaisser),
            a: mediane(ages), c: cible,
            h: ages.length ? ages.filter(j => j > cible).length / ages.length * 100 : null,
        };
    }

    const retard = f => { const d = f.dateEcheance || f.dateEcheanceSource;
        return d ? jours(d, auj()) : null; };

    // ═════════ l'historique Monday ═════════
    //
    // Monday garde le journal de ses tableaux. Un déplacement de ligne d'un
    // groupe à l'autre est une sortie pour l'un et une entrée pour l'autre :
    // c'est tout ce qu'il faut pour compter les mouvements d'un mois.
    //
    // LE RAPPROCHEMENT SE FAIT PAR LE NUMÉRO DE FACTURE, qui est le nom de la
    // ligne Monday. Les exports du paquet ne portent pas l'identifiant Monday,
    // et un identifiant qu'on n'a pas ne rapproche rien.
    // VERSION 3 — LES ENTRÉES ET LES SORTIES SE LISENT PAR LE CONNECTEUR.
    //
    // « Pourquoi ici je n'ai rien dans entrées et sorties ? Tu n'as pas les
    // infos sur Monday ? » Si : Monday tient le journal de ses tableaux, et
    // chaque déplacement d'une facture d'un groupe à un autre y est écrit
    // (« move_pulse_from_group », avec le groupe de départ et le groupe
    // d'arrivée). L'ancienne lecture demandait un jeton que la page publiée
    // n'a pas, et cherchait le déplacement sous un autre nom : les colonnes
    // restaient vides. La lecture passe maintenant par le connecteur
    // monday.com, tableau par tableau, sur le mois en cours.
    const etapeDuTitre = t => { const c = categorieDuGroupe(t); return (c && ETAPE[c]) ? ((c === 'rec' && estPoleAdv(t)) ? 'adv' : c) : null; };

    // Les tableaux Monday, d'après le numéro qui ouvre le titre de leurs groupes (« 1.2.1 … » appartient au tableau 1.2).
    const TABLEAUX_MVT = { '0.1': '0.1. Factures payées', '1.0': '1.0. Entreprise - Zone tampon', '1.1': '1.1. Entreprise - ADV', '1.2': '1.2. Entreprise - Recouvrement',
        '1.3': '1.3. Entreprise - OPCO', '2.1': '2.1. Financement personnel', '2.2': '2.2. Financement CPF', '2.3': '2.3. Financement Pôle emploi', '2.4': '2.4. Financement complexe' };
    const numTableau = t => { const m = /^\s*(\d)\.(\d+)/.exec(String(t || '')); return m ? m[1] + '.' + m[2] : ''; };
    // Où la facture se trouve aujourd'hui (tableau), d'après son identifiant Monday ou, à défaut, son numéro.
    let TA_CACHE = null, TA_ETAT = null;
    function tableauActuel(id) {
        const st = global.__recouvrement || {};
        if (TA_ETAT !== st.factures) { TA_ETAT = st.factures; TA_CACHE = { item: {}, cle: {} };
            (st.factures || []).forEach(f => { if (f.cle) TA_CACHE.cle[f.cle] = f; if (f.itemId) TA_CACHE.item[String(f.itemId)] = f; });
            (st.brutes || []).forEach(b => { if (b.itemId && b.cle && TA_CACHE.cle[b.cle] && !TA_CACHE.item[String(b.itemId)]) TA_CACHE.item[String(b.itemId)] = TA_CACHE.cle[b.cle]; }); }
        const noms = (MVT && MVT.noms) || {}, FK = global.LioraIngest && global.LioraIngest.factureKey;
        const f = TA_CACHE.item[id] || (noms[id] && FK ? TA_CACHE.cle[FK(noms[id])] : null);
        if (!f) return '';
        const n = numTableau(f.board);
        // Déjà en « Factures payées » : le groupe des payées dit par quel service elle est passée.
        if (n === '0.1') { const g = String(f.groupe || ''); return /opco/i.test(g) ? '1.3' : /recouvr/i.test(g) ? '1.2' : /adv/i.test(g) ? '1.1' : ''; }
        return n;
    }
    function tableauDuMouvement(depT, arrT, tableauArr, bascule, id) {
        const dep = numTableau(depT); let arr = numTableau(tableauArr) || numTableau(arrT);
        // Un groupe « Technique » de la zone tampon n'est qu'un passage : la facture est en réalité partie vers le tableau ADV,
        // Recouvrement ou OPCO, ce que dit la colonne « Basculement ».
        if ((arr === '1.0' || !arr) && bascule) { const b = String(bascule); arr = /opco/i.test(b) ? '1.3' : /recouvr/i.test(b) ? '1.2' : /adv/i.test(b) ? '1.1' : arr; }
        // Sans basculement renseigné, un groupe « Technique » de la zone tampon se lit d'après le tableau où la facture se trouve aujourd'hui.
        if (arr === '1.0' && /technique/i.test(String(arrT || '')) && id) { const a = tableauActuel(String(id)); if (a === '1.1' || a === '1.2' || a === '1.3') arr = a; }
        if (!arr) return tableauArr ? String(tableauArr) : 'Autre tableau';
        const nom = TABLEAUX_MVT[arr] || ('Tableau ' + arr);
        return arr === dep ? nom + ' — même tableau, autre étape' : nom;
    }
    // Un déplacement : il sort d'une étape, il entre dans une autre.
    function compterMouvement(par, evenement, d, ligne) {
        const depT = d.source_group && d.source_group.title, arrT = d.dest_group && d.dest_group.title;
        const dep = depT ? etapeDuTitre(depT) : null, arr = arrT ? etapeDuTitre(arrT) : null;
        // Un changement de tableau s'écrit deux fois, une au départ et une à
        // l'arrivée : la sortie se compte au départ, l'entrée à l'arrivée.
        const entre = evenement !== 'move_pulse_from_board';
        const sort = evenement !== 'move_pulse_into_board';
        if (dep === arr) return false;                    // resté dans la même étape
        if (entre && arr && par[arr]) { par[arr].e++; if (ligne && par[arr].eL) par[arr].eL.push(ligne); }
        if (sort && dep && par[dep]) {
            par[dep].s++;
            // Une facture partie vers le tableau ou un groupe « Factures payées » est passée en payée.
            const versPayees = /factures? pay[ée]es?/i.test(String(arrT || '') + ' ' + String((d.dest_board && d.dest_board.name) || ''));
            // LA DESTINATION SE LIT AU NIVEAU DU TABLEAU Monday (et non du groupe, ni de la qualification ou du basculement) :
            // c'est le tableau d'arrivée qui dit à quel service la facture est passée.
            const ou = versPayees ? TABLEAUX_MVT['0.1'] : tableauDuMouvement(depT, arrT, d.dest_board && d.dest_board.name, ligne && ligne.bascule, ligne && ligne.id);
            par[dep].dest[ou] = (par[dep].dest[ou] || 0) + 1;
            if (ligne && par[dep].sL) { par[dep].sL.push(ligne); (par[dep].destL[ou] = par[dep].destL[ou] || []).push(ligne); }
        }
        return true;
    }

    // VERSION 3 — ENTRÉES ET SORTIES ENTRE DEUX DATES. « Il faut fixer des dates
    // d'entrée et date de sortie. » Le journal des déplacements de Monday est
    // relevé à part et publié avec la page, chaque déplacement avec sa date :
    // les entrées et sorties de chaque étape se comptent donc entre les deux
    // dates choisies à l'écran, sans attendre le connecteur.
    let MVT = null, mvtEtat = '', HIST_DU = '', HIST_AU = '';
    const isoJour = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    function chargerMouvements() {
        if (mvtEtat) return;
        mvtEtat = 'charge';
        fetch('donnees/mouvements.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
            .then(j => { if (j && j.lignes) { MVT = j; mvtEtat = 'ok'; rendre(DERNIERES); } else mvtEtat = 'absent'; })
            .catch(() => { mvtEtat = 'absent'; });
    }
    function histDepuisJournal() {
        if (!MVT) return;
        // PAS DE FILTRE DE DATE : l'entrée est le jour où la facture entre dans l'étape, la sortie le jour où elle
        // change d'étape ou est payée. On compte donc tout le journal, du premier au dernier déplacement relevé.
        HIST_DU = MVT.depuis; HIST_AU = String(MVT.releve).slice(0, 10);
        const fact = (global.__recouvrement || {}).factures || [];
        if (HIST && HIST.publie && HIST.le === MVT.releve && HIST.regles === REGLES_VERSION && HIST.nFact === fact.length) return;
        const par = {}; CIRCUIT.forEach(e => { par[e.k] = { e: 0, s: 0, dest: {}, dur: [], eL: [], sL: [], destL: {} }; });
        const EV = ['move_pulse_from_group', 'move_pulse_into_board', 'move_pulse_from_board'], T = MVT.titres;
        let lus = 0;
        for (const l of MVT.lignes) {
            if (l[0] < HIST_DU || l[0] > HIST_AU) continue;
            lus++;
            compterMouvement(par, EV[l[1]], { source_group: T[l[2]] ? { title: T[l[2]] } : null, dest_group: T[l[3]] ? { title: T[l[3]] } : null,
                                              dest_board: T[l[4]] ? { name: T[l[4]] } : null },
                             { jour: l[0], de: T[l[2]] || '', vers: T[l[3]] || (T[l[4]] ? 'tableau ' + T[l[4]] : ''), id: String(l[5] || ''), bascule: (MVT.bascule || {})[String(l[5] || '')] || '' });
        }
        // ENTRÉES − SORTIES = STOCK. On raisonne par FACTURE (et non par ligne Monday : une même facture peut porter
        // plusieurs identifiants), et on ne retient que ce qui explique le stock d'aujourd'hui :
        //   · entrée : la facture est arrivée dans l'étape (date du journal), ou elle y était déjà au début du journal ;
        //   · sortie : la facture est passée par l'étape et n'y est plus — elle a changé d'étape, elle est payée, ou annulée.
        // Une facture sortie puis revenue est dans le stock : elle ne compte pas comme sortie.
        const FK = global.LioraIngest && global.LioraIngest.factureKey, idCle = {}, noms = MVT.noms || {};
        const cleFact = f => String(f.cle || f.numero || f.itemId || '');
        fact.forEach(f => { if (f.itemId) idCle[String(f.itemId)] = cleFact(f); });
        ((global.__recouvrement || {}).brutes || []).forEach(b0 => { if (b0.itemId && b0.cle && !idCle[String(b0.itemId)]) idCle[String(b0.itemId)] = String(b0.cle); });
        const cleDe = id => idCle[id] || (noms[id] && FK ? String(FK(noms[id])) : '') || id;
        const ctlPaiement = {}; fact.forEach(f => { if (f.dateControlePaiement) { const d = new Date(f.dateControlePaiement); if (!isNaN(d)) ctlPaiement[cleFact(f)] = isoJour(d); } });
        const DEFAUT = 'Déjà dans l’étape au ' + String(MVT.depuis).split('-').reverse().join('/') + ' (entrée par défaut)';
        const PAYEE = 'Payées — pas encore déplacées dans Monday', AVOIR = 'Annulées par un avoir — encore dans Monday', PERDUE = 'Sortie sans date connue (plus dans l’étape)';
        const VUES = new Set(DERNIERES || []);   // les factures que les filtres du haut de page laissent à l'écran
        CIRCUIT.forEach(e => { const fl = par[e.k];
            fl.eL.forEach(x => { x.k = cleDe(x.id); }); fl.sL.forEach(x => { x.k = cleDe(x.id); });
            const stock = {}, ici = {};
            fact.forEach(f => { if (f.role === 'payees' || etapeVue(f) !== e.k) return; const k = cleFact(f); ici[k] = f; if (surcharge() ? VUES.has(f) : (!f.paye && !f.soldeeParAvoir)) stock[k] = f; });
            // entrées : une par facture — la première du journal, sinon une entrée par défaut au début du journal
            const entree = {}; fl.eL.slice().sort((x, y) => x.jour < y.jour ? -1 : 1).forEach(x => { if (x.k && !entree[x.k]) entree[x.k] = x; });
            const defaut = (k, f, vers) => { if (!k || entree[k]) return; entree[k] = { jour: MVT.depuis, de: DEFAUT, vers: vers || '', id: f ? String(f.itemId || '') : k, k: k, bascule: '' }; };
            fl.sL.forEach(x => defaut(x.k, null, x.de)); Object.keys(ici).forEach(k => defaut(k, ici[k], ici[k].groupe));
            // sorties : la dernière sortie connue de chaque facture qui n'est plus dans le stock
            const sortie = {}; fl.sL.slice().sort((x, y) => x.jour < y.jour ? -1 : 1).forEach(x => { if (x.k && !stock[x.k]) sortie[x.k] = x; });
            fl.revenues = new Set(fl.sL.filter(x => stock[x.k]).map(x => x.k)).size;
            const destDe = {}; Object.keys(fl.destL).forEach(d => fl.destL[d].forEach(x => { destDe[x.jour + '|' + x.id + '|' + x.vers] = d; }));
            Object.keys(entree).forEach(k => { if (stock[k]) return; const f = ici[k];
                // encore dans un groupe de l'étape, mais payée ou annulée : c'est cela, sa sortie
                if (f && f.paye) sortie[k] = { jour: f.datePaiement ? isoJour(new Date(f.datePaiement)) : '', de: f.groupe || '', vers: PAYEE, id: String(f.itemId || ''), k: k, bascule: '', dest: PAYEE };
                else if (f && f.soldeeParAvoir) sortie[k] = { jour: f.dateAvoir ? isoJour(new Date(f.dateAvoir)) : '', de: f.groupe || '', vers: AVOIR, id: String(f.itemId || ''), k: k, bascule: '', dest: AVOIR };
                else if (!sortie[k]) sortie[k] = { jour: '', de: '', vers: PERDUE, id: entree[k].id, k: k, bascule: '', dest: PERDUE }; });
            // LA DATE DE SORTIE VERS LES FACTURES PAYÉES est celle du dernier contrôle de paiement de la facture, quand
            // Monday la porte : c'est ce contrôle qui constate le paiement, le déplacement ne fait que suivre.
            Object.keys(sortie).forEach(k => { const x = sortie[k], d = x.dest || destDe[x.jour + '|' + x.id + '|' + x.vers] || x.vers || '';
                if (!/pay[ée]e/i.test(d)) return; const f = ctlPaiement[k]; if (!f) return;
                if (!x.dest) x.dest = d; x.jourDeplacement = x.jour; x.jour = f; });
            fl.eL = Object.keys(entree).map(k => entree[k]);
            fl.sL = Object.keys(sortie).map(k => sortie[k]);
            fl.destL = {}; fl.dest = {};
            fl.sL.forEach(x => { const d = x.dest || destDe[x.jour + '|' + x.id + '|' + x.vers] || x.vers || 'Autre'; (fl.destL[d] = fl.destL[d] || []).push(x); });
            Object.keys(fl.destL).forEach(d => { fl.dest[d] = fl.destL[d].length; });
            fl.e = fl.eL.length; fl.s = fl.sL.length; fl.stock = Object.keys(stock).length; });
        HIST = { mois: HIST_DU.slice(0, 7), de: HIST_DU, au: HIST_AU, le: MVT.releve, par, lus, tronque: false, publie: true, regles: REGLES_VERSION, nFact: fact.length };
    }
    // ═════════ VERSION 3 — PAR SERVICE ═════════
    // Le service ADV compte quatre pôles (Financement personnel dont CPF, Corporate et Alternance, Pôle emploi,
    // Financement complexe) ; le Recouvrement (relance, clôture, zone tampon Corporate) et la Comptabilité sont
    // chacun tenus par une personne. Aucun nom de personne n'est affiché.
    const SERVICES = [['Service ADV Financement personnel', 'ADV'], ['Service ADV Corporate et Alternance', 'ADV'], ['Service ADV Pôle emploi', 'ADV'],
        ['Service ADV Financement complexe', 'ADV'], ['Service Recouvrement', 'Recouvrement'], ['Service Comptabilité', 'Comptabilité']];
    const COULEUR_EQUIPE = { ADV: 'var(--serie-2)', Recouvrement: 'var(--accent, #c8472b)', 'Comptabilité': '#8a857c' };
    function serviceDe(k, texte) {
        if (!ETAPE[k]) return null;
        if (k === 'rec' || k === 'fin') return 'Service Recouvrement';
        if (k === 'cor') return 'Service Comptabilité';
        // Le numéro se lit sur le texte d'origine (« 2.3.3 … »), les mots sur le texte sans accents.
        const brut = String(texte || '').trim(), t = global.LioraRules.norm(brut);
        return /^1\.0/.test(brut) || /tampon/.test(t) ? 'Service Recouvrement' : /^2\.[12]/.test(brut) || /financement personnel|cpf/.test(t) ? 'Service ADV Financement personnel'
            : /^2\.3/.test(brut) || /pole emploi/.test(t) ? 'Service ADV Pôle emploi' : /^2\.4/.test(brut) || /complexe/.test(t) ? 'Service ADV Financement complexe' : 'Service ADV Corporate et Alternance';
    }
    function blocServices(items) {
        const med = a => { if (!a.length) return null; a = a.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };
        const S = {}; SERVICES.forEach(x => { S[x[0]] = { nom: x[0], eq: x[1], its: [], e: {}, s: {}, dest: {}, sem: [] }; });
        items.forEach(f => { const k = etapeVue(f), sv = serviceDe(k, f.board); if (sv && S[sv]) { S[sv].its.push(f); f.__k = k; } });
        // les mouvements du journal, ramenés au service
        const CAT = ['Encaissé / passé en payées', 'Transféré vers une autre file', 'Annulé par avoir', 'Passé en perte'];
        const COUL = ['var(--serie-2)', '#a9a39a', '#d39a1c', '#8c2a23'];
        const fin = MVT ? String(MVT.releve).slice(0, 10) : '', SEM = 12, jourMs = 86400000;
        const finT = fin ? new Date(fin).getTime() : 0;
        if (MVT) { const T = MVT.titres;
            SERVICES.forEach(x => { S[x[0]].sem = Array(SEM).fill(0); });
            for (const l of MVT.lignes) {
                const dT = T[l[2]] || '', aT = T[l[3]] || '', bT = T[l[4]] || '';
                const sd = dT ? serviceDe(etapeDuTitre(dT), dT) : null, sa = aT ? serviceDe(etapeDuTitre(aT), aT) : null;
                if (sd === sa) continue;
                const id = String(l[5] || l[0] + dT + aT), dansPeriode = l[0] >= HIST_DU && l[0] <= HIST_AU;
                const w = finT ? SEM - 1 - Math.floor((finT - new Date(l[0]).getTime()) / (7 * jourMs)) : -1;
                if (l[1] !== 2 && sa && S[sa]) { if (dansPeriode) S[sa].e[id] = 1; if (w >= 0 && w < SEM) S[sa].sem[w]++; }
                if (l[1] !== 1 && sd && S[sd]) { if (w >= 0 && w < SEM) S[sd].sem[w]--;
                    if (dansPeriode) { S[sd].s[id] = 1; const vers = aT + ' ' + bT + ' ' + ((MVT.bascule || {})[String(l[5] || '')] || '');
                        const c = /factures? pay[ée]es?|pay[ée]e/i.test(vers) ? 0 : /avoir|annul/i.test(vers) ? 2 : /perte|irr[ée]couvrable|abandon/i.test(vers) ? 3 : 1;
                        (S[sd].dest[c] = S[sd].dest[c] || {})[id] = 1; } }
            }
        }
        const L = SERVICES.map(x => S[x[0]]).filter(x => x.its.length || Object.keys(x.e).length || Object.keys(x.s).length);
        L.forEach(x => { const ages = x.its.map(f => ({ a: ageEtape(f, f.__k).j, c: ETAPE[f.__k].cible })).filter(o => o.a != null);
            x.age = med(ages.map(o => o.a)); x.hd = x.its.filter(f => { const a = ageEtape(f, f.__k).j; return a != null && a > ETAPE[f.__k].cible; });
            x.pHd = ages.length ? x.hd.length / ages.length * 100 : null; x.mt = somme(x.its, montantDe);
            x.sans = x.its.filter(f => !f.derniereRelance || jours(f.derniereRelance, auj()) > 30);
            x.prom = x.its.filter(f => f.promesse); x.promKO = x.prom.filter(f => new Date(f.promesse) < auj());
            x.nE = Object.keys(x.e).length; x.nS = Object.keys(x.s).length; });
        if (!L.length) return '';
        // 1. charge et tenue des délais
        const W = 520, H = 250, mg = { g: 44, d: 150, h: 14, b: 34 }, mxX = Math.max(...L.map(x => x.its.length), 1) * 1.1;
        const px = v => mg.g + v / mxX * (W - mg.g - mg.d), py = v => mg.h + (100 - v) / 100 * (H - mg.h - mg.b);
        const medX = med(L.map(x => x.its.length)), medY = med(L.filter(x => x.pHd != null).map(x => x.pHd));
        const nuage = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="op-nuage" role="img" aria-label="Charge et part hors délai par service">'
            + [0, 25, 50, 75, 100].map(v => '<line x1="' + mg.g + '" x2="' + (W - mg.d) + '" y1="' + py(v) + '" y2="' + py(v) + '" class="op-nuage-grille"/><text x="' + (mg.g - 6) + '" y="' + (py(v) + 4) + '" text-anchor="end" class="op-nuage-axe">' + v + ' %</text>').join('')
            + '<line x1="' + px(medX) + '" x2="' + px(medX) + '" y1="' + mg.h + '" y2="' + (H - mg.b) + '" class="op-nuage-med"/>'
            + (medY == null ? '' : '<line x1="' + mg.g + '" x2="' + (W - mg.d) + '" y1="' + py(medY) + '" y2="' + py(medY) + '" class="op-nuage-med"/>')
            + '<text x="' + mg.g + '" y="' + (H - 8) + '" class="op-nuage-axe">0</text><text x="' + (W - mg.d) + '" y="' + (H - 8) + '" text-anchor="end" class="op-nuage-axe">' + nb(mxX) + '</text>'
            + '<text x="' + ((mg.g + W - mg.d) / 2) + '" y="' + (H - 8) + '" text-anchor="middle" class="op-nuage-axe">factures en portefeuille</text>'
            + L.filter(x => x.pHd != null).map((x, i, tous) => { const proche = tous.slice(0, i).filter(o => Math.abs(py(o.pHd) - py(x.pHd)) < 13 && Math.abs(px(o.its.length) - px(x.its.length)) < 150).length;
                return '<circle cx="' + px(x.its.length) + '" cy="' + py(x.pHd) + '" r="6" fill="' + COULEUR_EQUIPE[x.eq] + '"><title>' + esc(x.nom) + ' : ' + nb(x.its.length) + ' factures, ' + nb(x.pHd) + ' % hors délai</title></circle>'
                + '<text x="' + (px(x.its.length) + 10) + '" y="' + (py(x.pHd) + 4 + proche * 13) + '" class="op-nuage-nom">' + esc(x.nom.replace('Service ', '')) + '</text>'; }).join('') + '</svg>';
        const legEq = '<div class="op-legende">' + Object.keys(COULEUR_EQUIPE).map(q => '<span><i style="background:' + COULEUR_EQUIPE[q] + ';border-radius:50%"></i>' + q + '</span>').join('') + '</div>';
        // 2. comment chaque service vide son portefeuille
        const mxS = Math.max(...L.map(x => x.nS), 1);
        const vide = MVT ? L.map(x => { const tot = [0, 1, 2, 3].map(c => Object.keys(x.dest[c] || {}).length), t = tot.reduce((a, b) => a + b, 0);
            return '<div class="op-hb op-hb-pile"><span class="op-hb-nom" title="' + esc(x.nom) + '">' + esc(x.nom.replace('Service ', '')) + '</span><span class="op-pile">'
                + tot.map((v, c) => v ? '<i style="width:' + (v / mxS * 100).toFixed(1) + '%;background:' + COUL[c] + '" title="' + CAT[c] + ' : ' + nb(v) + '"></i>' : '').join('') + '</span><span class="op-v">' + nb(t) + '</span></div>'; }).join('')
            : '<p class="op-vide">Le journal des déplacements n’est pas disponible.</p>';
        const legCat = '<div class="op-legende op-legende-pli">' + CAT.map((c, i) => '<span><i style="background:' + COUL[i] + '"></i>' + c + '</span>').join('') + '</div>';
        // 3. le tableau par service
        const chip = (v, a, b) => v == null ? '—' : '<span class="op-chip ' + (v >= b ? 'mauvais' : v >= a ? 'moyen' : 'bon') + '">' + nb(v) + ' %</span>';
        const trait = x => { if (!MVT || !x.sem.length) return '—'; let stock = x.its.length; const pts = [stock]; for (let i = SEM - 1; i > 0; i--) { stock -= x.sem[i]; pts.unshift(stock); }
            const mn = Math.min(...pts), mxp = Math.max(...pts), e = (mxp - mn) || 1;
            return '<svg viewBox="0 0 90 24" class="op-trait" role="img" aria-label="Stock sur 12 semaines : de ' + nb(pts[0]) + ' à ' + nb(pts[SEM - 1]) + '"><title>Stock sur 12 semaines : de ' + nb(pts[0]) + ' à ' + nb(pts[SEM - 1]) + ' factures</title><polyline fill="none" stroke="'
                + (pts[SEM - 1] > pts[0] ? 'var(--red)' : '#2f7d5b') + '" stroke-width="1.6" points="' + pts.map((v, i) => (i / (SEM - 1) * 88 + 1).toFixed(1) + ',' + (22 - (v - mn) / e * 20).toFixed(1)).join(' ') + '"/></svg>'; };
        const lignes = L.map(x => { const net = x.nE - x.nS, rec = x.eq === 'Recouvrement';
            return '<tr><td><b>' + esc(x.nom) + '</b></td><td><i class="op-pastille" style="background:' + COULEUR_EQUIPE[x.eq] + '"></i>' + x.eq + '</td>'
                + '<td class="n">' + ouvrable(nb(x.its.length), x.nom + ' — portefeuille', x.its, 'Factures non réglées dont l’étape du circuit relève de ce service.') + '</td><td class="n">' + eur(x.mt) + '</td>'
                + '<td class="n">' + (MVT ? '<b class="' + (net > 0 ? 'op-net-plus' : 'op-net-moins') + '">' + (net > 0 ? '+' : '') + nb(net) + '</b><br><small>' + nb(x.nE) + ' entrées · ' + nb(x.nS) + ' sorties</small>' : '—') + '</td>'
                + '<td class="n">' + (x.age == null ? '—' : nb(x.age) + ' j') + '</td>'
                + '<td class="n">' + chip(x.pHd, 30, 60) + ' ' + ouvrable('<small>' + nb(x.hd.length) + '</small>', x.nom + ' — hors délai', x.hd, 'Factures dans leur étape depuis plus longtemps que la cible de l’étape.') + '</td>'
                + '<td class="n">' + (rec ? chip(x.its.length ? x.sans.length / x.its.length * 100 : null, 20, 40) + ' ' + ouvrable('<small>' + nb(x.sans.length) + '</small>', x.nom + ' — sans relance depuis 30 jours', x.sans, 'Aucune relance manuelle datée, ou dernière relance de plus de 30 jours.') : '—') + '</td>'
                + '<td class="n">' + (x.prom.length ? ouvrable(nb(x.prom.length), x.nom + ' — promesses de paiement', x.prom, 'Factures portant une date de paiement promis.')
                    + (x.promKO.length ? ' <span class="op-chip mauvais">' + ouvrable(nb(x.promKO.length) + ' dépassées', x.nom + ' — promesses dépassées', x.promKO, 'La date de paiement promis est passée.') + '</span>' : '') : '—') + '</td>'
                + '<td class="n">' + trait(x) + '</td></tr>'; }).join('');
        const jr = d => String(d || '').split('-').reverse().join('/');
        return '<div class="charts-grid"><div class="chart-card chart-wide"><details class="v3-pli" id="op-services-pli" open><summary><h3>3 · Par service</h3>'
            + '<span class="pil-coin">Qui porte quoi, qui tient ses délais, et comment chaque portefeuille se vide.</span></summary>'
            + '<p class="pil-note">ADV : quatre pôles, d’après le tableau Monday de la facture (le CPF est dans le pôle Financement personnel). Recouvrement : relance, clôture et zone tampon Corporate. '
            + 'Comptabilité : l’étape « Corriger ». Aucun nom de personne n’est affiché.</p>'
            + '<div class="charts-grid charts-grid-2"><div class="op-sub"><b>Charge et tenue des délais</b>'
            + '<span class="op-pied">Portefeuille en nombre de factures et part hors délai. En haut à droite : surcharge. En haut à gauche : méthode. Les pointillés sont les médianes.</span>' + legEq + nuage + '</div>'
            + '<div class="op-sub"><b>Comment chaque service vide son portefeuille</b>'
            + '<span class="op-pied">Factures sorties depuis le ' + jr(HIST_DU) + ', par destination, d’après le journal des déplacements Monday.</span>' + legCat + '<div class="op-hbs">' + vide + '</div></div></div>'
            + '<div class="op-sub"><b>Par service</b><span class="op-pied">Net, entrées et sorties depuis le début du journal des déplacements ; la courbe retrace le stock des 12 dernières semaines'
            + (fin ? ' jusqu’au ' + jr(fin) : '') + '. Chaque nombre souligné ouvre ses factures.</span>'
            + '<div class="op-defile-libre"><table class="op-t"><thead><tr><th>Service</th><th>Équipe</th><th class="n">Factures</th><th class="n">Montant</th><th class="n">Net période</th><th class="n">Âge médian</th>'
            + '<th class="n">Hors délai</th><th class="n">Sans relance 30 j</th><th class="n">Promesses</th><th class="n">12 semaines</th></tr></thead><tbody>' + lignes + '</tbody></table></div></div>'
            + '</details></div></div>';
    }

    let REGLES_VERSION = 0;
    let JOURNAL_ENTIER = null;
    /** Entrées dans chaque étape, sur tout le journal : sert à mesurer combien de temps une facture sortie y est restée. */
    function entreesJournal() {
        if (!MVT) return null;
        if (JOURNAL_ENTIER && JOURNAL_ENTIER.regles === REGLES_VERSION && JOURNAL_ENTIER.le === MVT.releve) return JOURNAL_ENTIER;
        const par = {}; CIRCUIT.forEach(e => { par[e.k] = { e: 0, s: 0, dest: {}, dur: [], eL: [], sL: [], destL: {} }; });
        const EV = ['move_pulse_from_group', 'move_pulse_into_board', 'move_pulse_from_board'], T = MVT.titres;
        for (const l of MVT.lignes) compterMouvement(par, EV[l[1]], { source_group: T[l[2]] ? { title: T[l[2]] } : null, dest_group: T[l[3]] ? { title: T[l[3]] } : null,
            dest_board: T[l[4]] ? { name: T[l[4]] } : null }, { jour: l[0], de: T[l[2]] || '', vers: T[l[3]] || '', id: String(l[5] || ''), bascule: '' });
        const ent = {}; CIRCUIT.forEach(e => { const m = {}; par[e.k].eL.forEach(x => { if (x.id) (m[x.id] = m[x.id] || []).push(x.jour); }); ent[e.k] = m; });
        return (JOURNAL_ENTIER = { ent, regles: REGLES_VERSION, le: MVT.releve });
    }
    /** Temps réellement passé dans l'étape par les factures qui en sont sorties sur la période (médiane, en jours). */
    function delaiConstate(k) {
        const J = entreesJournal(), fl = HIST && HIST.par[k]; if (!J || !fl) return null;
        const vus = {}, d = [];
        fl.sL.forEach(x => { if (!x.id || vus[x.id]) return; const es = (J.ent[k][x.id] || []).filter(j => j <= x.jour).sort(); if (!es.length) return;
            vus[x.id] = 1; d.push(Math.round((new Date(x.jour) - new Date(es[es.length - 1])) / 86400000)); });
        if (!d.length) return { n: 0, sorties: fl.s };
        d.sort((a, b) => a - b); const m = d.length >> 1;
        return { n: d.length, sorties: fl.s, med: d.length % 2 ? d[m] : Math.round((d[m - 1] + d[m]) / 2), dans: d.filter(x => x <= ETAPE[k].cible).length };
    }
    const MVT_DEST = {};
    /** Les factures derrière un nombre d'entrées, de sorties, ou une destination. */
    function montrerMouvements(k, quoi, i) {
        const fl = HIST && HIST.par[k]; if (!fl) return;
        const e = ETAPE[k], dest = quoi === 'd' ? (MVT_DEST[k] || [])[+i] : '';
        const lignes = (quoi === 'e' ? fl.eL : quoi === 's' ? fl.sL : (fl.destL[dest] || [])).slice().sort((a, b) => a.jour < b.jour ? 1 : -1);
        const st = global.__recouvrement || {}, parItem = {}, parCle = {};
        (st.factures || []).forEach(f => { if (f.cle) parCle[f.cle] = f; if (f.itemId) parItem[String(f.itemId)] = f; });
        (st.brutes || []).forEach(b => { if (b.itemId && b.cle && parCle[b.cle]) parItem[String(b.itemId)] = parCle[b.cle]; });
        const noms = (MVT && MVT.noms) || {}, FK = global.LioraIngest && global.LioraIngest.factureKey;
        const factureDe = id => parItem[id] || (noms[id] && FK ? parCle[FK(noms[id])] : null) || null;
        const jr = x => String(x || '').split('-').reverse().join('/');
        const rows = lignes.map(l => { const f = factureDe(l.id); return { jour: l.jour, de: l.de, vers: l.vers, id: l.id, bascule: l.bascule || '',
            numero: f ? f.numero : (noms[l.id] || ''), qui: f ? ((f.client && f.client !== '—' ? f.client : '') || f.apprenant || '') : '', montant: f ? f.montant : null,
            fin: f ? (f.financement || '') : '', auj: f ? ((f.paye ? 'Payée' : 'Non payée') + ' · ' + (f.groupe || '')) : (noms[l.id] ? 'Facture absente des données du jour' : 'Élément supprimé de Monday') }; });
        const titre = e.n + ' — ' + (quoi === 'e' ? 'entrées' : quoi === 's' ? 'sorties' : 'sorties vers « ' + dest + ' »') + ' depuis le ' + jr(HIST.de);
        const cols = [{ key: 'jour', label: 'Date', width: '92px', format: jr },
            { key: 'numero', label: 'Facture', width: '160px', format: (v, r) => v ? '<b>' + esc(v) + '</b>' + (r.qui ? '<br><span class="op-pied">' + esc(r.qui) + '</span>' : '') : '<span class="op-pied">élément Monday n° ' + esc(r.id) + '</span>' },
            { key: 'montant', label: 'Montant', align: 'right', width: '100px', format: v => v == null ? '—' : eur(v) },
            { key: 'de', label: 'Venait de', width: '230px', format: v => esc(v || '—') },
            { key: 'vers', label: 'Est allée dans', width: '230px', format: (v, r) => esc(v || '—') + (r.bascule ? '<br><span class="op-pied">Basculement : ' + esc(r.bascule) + '</span>' : '') },
            { key: 'auj', label: 'Aujourd’hui', width: '230px', format: v => esc(v) }];
        const connus = rows.filter(r => r.numero).length, distinctes = new Set(rows.map(r => r.id)).size;
        U().modal(titre, '<p class="pil-note">' + nb(distinctes) + ' facture' + (distinctes > 1 ? 's' : '') + ' · ' + nb(rows.length) + ' déplacement' + (rows.length > 1 ? 's' : '') + ' (une facture déplacée plusieurs fois apparaît sur plusieurs lignes). '
            + nb(connus) + ' ont un numéro de facture connu.</p><div class="table-wrap-tall v3-table-libre">'
            + U().table(cols, rows.slice(0, 2000), { vide: 'Aucun déplacement.' }) + '</div>', [{ label: 'Fermer' }], { large: true });
        setTimeout(() => { const pied = document.querySelector('#modal-overlay .modal-foot'); if (!pied || pied.querySelector('.v3-export-lot') || !global.XLSX) return;
            const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'btn btn-ghost btn-sm v3-export-lot'; bt.textContent = 'Exporter cette liste (Excel)';
            bt.onclick = () => { const X = global.XLSX, wb = X.utils.book_new();
                X.utils.book_append_sheet(wb, X.utils.json_to_sheet(rows.map(r => ({ 'Date': jr(r.jour), 'Facture': r.numero, 'Client ou apprenant': r.qui, 'Financement': r.fin, 'Montant': r.montant == null ? '' : r.montant,
                    'Venait de': r.de, 'Est allée dans': r.vers, 'Basculement': r.bascule, 'Aujourd’hui': r.auj, 'Identifiant Monday': r.id }))), 'Déplacements');
                X.writeFile(wb, 'deplacements-' + k + '-' + quoi + '-' + HIST.de + '-' + HIST.au + '.xlsx'); };
            pied.insertBefore(bt, pied.firstChild); }, 60);
    }

    async function chargerHistorique(mois, onAvance) {
        const M = global.LioraMonday;
        if (!M || !M.requeteConnecteur || !M.connecteurDisponible || !(await M.connecteurDisponible()))
            throw new Error('le connecteur monday.com n’est pas disponible dans cette vue (page ouverte hors '
                + 'de claude.ai, ou connecteurs non autorisés pour cette page).');
        const de = mois + '-01T00:00:00Z';
        const dernier = new Date(+mois.slice(0, 4), +mois.slice(5, 7), 0).getDate();
        const au = mois + '-' + String(dernier).padStart(2, '0') + 'T23:59:59Z';
        const par = {}; CIRCUIT.forEach(e => { par[e.k] = { e: 0, s: 0, dest: {}, dur: [] }; });
        // Les tableaux de travail ; celui des factures payées ne fait pas partie du circuit.
        const tableaux = (M.TABLEAUX_CONNECTEUR || []).slice(1);
        const TYPES = '["move_pulse_from_group", "move_pulse_into_board", "move_pulse_from_board"]';
        let lus = 0, tronque = false;
        for (let i = 0; i < tableaux.length; i++) {
            if (onAvance) onAvance('Lecture du journal Monday — tableau ' + (i + 1) + ' sur ' + tableaux.length
                + ' · ' + nb(lus) + ' déplacements lus');
            let curseur = null, pages = 0;
            do {
                const rep = await M.requeteConnecteur('query { boards(ids: [' + tableaux[i] + ']) { activity_logs('
                    + 'from: "' + de + '", to: "' + au + '", event_types: ' + TYPES + ', limit: 500'
                    + (curseur ? ', cursor: ' + JSON.stringify(curseur) : '') + ') { cursor logs { event data } } } }');
                const page = (((rep && rep.boards) || [])[0] || {}).activity_logs || {};
                for (const a of (page.logs || [])) {
                    let d; try { d = JSON.parse(a.data); } catch (_) { continue; }
                    if (d && d.is_undo_action) continue;
                    lus++;
                    compterMouvement(par, a.event, d || {});
                }
                curseur = page.cursor || null;
                pages++;
                if (curseur && pages >= 40) { tronque = true; curseur = null; }
            } while (curseur);
        }
        HIST = { mois, de: de.slice(0, 10), au: au.slice(0, 10), le: new Date().toISOString(), par, lus, tronque };
        return HIST;
    }

    // ═════════ VERSION 3 : UNE ÉTAPE SE DESCEND EN TROIS NIVEAUX ═════════
    //
    // « Lorsque je clique sur Rendre payable, j'ai les tableaux concernés avec
    // montant et nombre de factures — puis si je clique sur un des tableaux
    // j'ai les groupes concernés, et si je clique sur un des groupes j'ai les
    // factures. » La fenêtre d'une étape n'est donc plus une liste à plat :
    // elle s'ouvre sur ses tableaux, descend dans leurs groupes, puis dans
    // leurs factures, et le fil en tête permet de remonter d'un niveau.
    let ST = null;                      // les étapes du dernier rendu

    // « EN PREMIÈRE ÉTAPE DU CIRCUIT, UNE VIGNETTE AVEC TOUTES LES FACTURES
    // AVANT ÉCHÉANCE. » Ce n'est pas une cinquième étape de traitement : rien
    // n'y est en retard. C'est ce qui arrive — les factures non réglées dont
    // l'échéance calculée n'est pas encore passée, où qu'elles soient rangées
    // dans Monday, groupes « en cours » compris. Certaines sont déjà dans une
    // étape du circuit (une facture incomplète se traite avant son échéance) :
    // la vignette le dit, et elle n'entre pas dans le total du circuit.
    // « UNE FACTURE EN RECOUVREMENT NE PEUT PAS ÊTRE SOUS CONTRÔLE. » Une
    // facture déjà rangée dans une étape — à rendre payable, à relancer, en
    // clôture, à corriger — est suivie par cette étape, même si son échéance
    // calculée n'est pas passée : elle n'entre pas ici. C'est la règle
    // « horsEtapes », modifiable dans l'onglet « Règles d'application ».
    const CONTROLE = { k: 'ctl', n: 'Sous contrôle', svc: 'Avant échéance', proche: 15, horsEtapes: true,
        d: 'Factures non réglées dont l’échéance n’est pas encore passée' };
    const etapeOuControle = k => k === 'ctl' ? CONTROLE : ETAPE[k];
    const joursAvant = f => { const r = retard(f); return r == null ? null : -r; };
    function sousControle(factures) {
        const sc = surcharge(); if (sc) return (factures || []).filter(f => sc.get(f) === 'ctl');
        return (factures || []).filter(f => {
            if (f.paye || f.groupeTechnique) return false;
            if (f.role === 'payees' || f.role === 'technique' || f.role === 'ignore' || f.role === 'sellsy') return false;
            if (/^avr/i.test(String(f.numero || ''))) return false;
            if (CONTROLE.horsEtapes) { const k = etapeDe(f); if (k && ETAPE[k]) return false; }
            const r = retard(f);
            return r != null && r <= 0;
        });
    }
    // Échues, non réglées, et pourtant encore dans un groupe « en cours » :
    // elles ne sont ni sous contrôle (leur échéance est passée) ni dans une
    // étape. Sans cette alerte, elles n'apparaîtraient nulle part.
    function echuesEnCours(factures) {
        return (factures || []).filter(f => {
            if (f.paye || f.groupeTechnique) return false;
            if (f.role === 'payees' || f.role === 'technique' || f.role === 'ignore' || f.role === 'sellsy') return false;
            if (/^avr/i.test(String(f.numero || ''))) return false;
            const r = retard(f);
            return r != null && r > 0 && categorieDuGroupe(groupeDe(f)) === 'cours';
        });
    }
    function vignetteControle(c, circuit, oubliees) {
        const dans = new Set((circuit || []).map(f => f.cle));
        const deja = c.its.filter(f => dans.has(f.cle));
        const proches = c.its.filter(f => { const j = joursAvant(f); return j >= 0 && j <= CONTROLE.proche; });
        // Avec le rangement par financement : les échues de cette carte sont celles qu'une règle garde sous contrôle ;
        // les échues restées « en cours » dans Monday sont comptées dans leur étape (Rendre payable ou Relancer).
        const sc = surcharge(), ici = new Set(c.its);
        const gardees = sc ? c.its.filter(f => { const r = retard(f); return r != null && r > 0; }) : [];
        const ailleurs = sc ? (oubliees || []).filter(f => !ici.has(f)) : [];
        if (sc) oubliees = [];
        const comp = composition(c.its);
        return '<div class="op-fcard op-fcard-ctl" data-carte="ctl">'
            + '<span class="op-ft">' + ouvrableEtape(esc(CONTROLE.n), 'ctl') + '<span>' + esc(CONTROLE.svc) + '</span></span>'
            + '<span class="op-fs op-fdesc">' + esc(CONTROLE.d) + (CONTROLE.horsEtapes
                ? ' et qui ne sont encore dans aucune étape du circuit.' : ', où qu’elles soient dans Monday.') + '</span>'
            + '<span class="op-fbig">' + ouvrableEtape(nb(c.st), 'ctl') + ' <small>factures</small></span>'
            + '<span class="op-fs">' + eur(c.mt) + ' de restant dû</span>'
            + cmpEtape('ctl', c.its, c.mt)
            + '<span class="op-fs">échéance médiane dans <b>'
            + (c.its.length ? nb(mediane(c.its.map(joursAvant))) + ' j' : '—') + '</b></span>'
            + '<span class="op-chips">'
            + (proches.length ? '<span class="op-chip moyen">' + ouvrable(nb(proches.length) + ' à échéance sous '
                + CONTROLE.proche + ' jours', 'Sous contrôle — échéance sous ' + CONTROLE.proche + ' jours', proches,
                'Factures non réglées dont l’échéance tombe dans les ' + CONTROLE.proche + ' prochains jours.')
                + ' · ' + eur(somme(proches, montantDe)) + '</span>' : '')
            + ((oubliees || []).length ? '<span class="op-chip mauvais">' + ouvrable(nb(oubliees.length)
                + ' échues encore dans un groupe « en cours »', 'Échues encore dans un groupe « en cours »', oubliees,
                'Factures non réglées dont l’échéance est passée, mais qui sont toujours dans un groupe Monday « en cours » : '
                + 'elles ne sont ni sous contrôle ni dans une étape du circuit. À déplacer dans Monday.')
                + ' · ' + eur(somme(oubliees, montantDe)) + '</span>' : '')
            + (gardees.length ? '<span class="op-chip moyen">' + ouvrable(nb(gardees.length) + ' échues gardées sous contrôle',
                'Sous contrôle — échues gardées sous contrôle', gardees,
                'Échéance passée, mais une règle les garde sous contrôle : CPF avant fin de formation + 60 jours, ou prélèvement GoCardless validé.')
                + ' · ' + eur(somme(gardees, montantDe)) + '</span>' : '')
            + (ailleurs.length ? '<span class="op-chip">' + ouvrable(nb(ailleurs.length) + ' échues encore « en cours » dans Monday',
                'Échues encore dans un groupe « en cours » de Monday', ailleurs,
                'Échéance passée, toujours dans un groupe Monday « en cours ». Elles ne sont pas dans les factures de cette carte : elles sont comptées dans leur étape (Rendre payable ou Relancer). À déplacer dans Monday.')
                + ' — comptées dans leur étape, pas ici</span>' : '')
            + (deja.length ? '<span class="op-chip">' + ouvrable(nb(deja.length) + ' déjà dans une étape',
                'Sous contrôle — déjà dans une étape du circuit', deja,
                'Factures pas encore échues mais déjà rangées dans un groupe du circuit (à rendre payable, à corriger…). '
                + 'Elles sont aussi comptées dans leur étape.') + '</span>' : '')
            + '</span>'
            + (comp.length ? '<span class="op-ou op-ou-large"><button type="button" class="op-ou-t op-ou-bascule" data-ou-tableaux="1">Tableaux Monday concernés</button>'
                + comp.map(x => '<span class="op-ou-l"><span>' + esc(x.tableau) + '</span>'
                    + '<span>' + ouvrableEtape(nb(x.its.length), 'ctl', x.tableau) + cmpTableau('ctl', x.tableau, x.its.length) + '</span></span>').join('') + '</span>' : '')
            + '</div>';
    }

    function ouvrableEtape(texte, k, t, g) {
        return '<button type="button" class="op-lien" data-nav-etape="' + k + '"'
            + (t ? ' data-t="' + esc(t) + '"' : '') + (g ? ' data-g="' + esc(g) + '"' : '')
            + ' title="Voir le détail : tableaux, groupes, factures">' + texte + '</button>';
    }
    // Ce qu'on veut savoir d'un lot de factures, quel que soit le niveau.
    // Dans une étape : ce qui est échu, l'âge dans l'étape, la part hors
    // délai. Sous contrôle : ce qui échoit bientôt, et dans combien de jours.
    function resumeLot(its, k) {
        if (k === 'ctl') {
            const pr = its.filter(f => joursAvant(f) <= CONTROLE.proche);
            return { n: its.length, mt: somme(its, montantDe), nEch: pr.length, mtEch: somme(pr, montantDe),
                     age: mediane(its.map(joursAvant)), hd: null };
        }
        const cible = ETAPE[k].cible;
        const ages = its.map(f => ageEtape(f, k).j).filter(j => j != null);
        const ech = its.filter(f => { const r = retard(f); return r != null && r > 0; });
        return { n: its.length, mt: somme(its, montantDe), nEch: ech.length, mtEch: somme(ech, montantDe),
                 age: mediane(ages),
                 hd: ages.length ? ages.filter(j => j > cible).length / ages.length * 100 : null };
    }
    function problematiquePrincipale(its) {
        const c = {};
        its.forEach(f => { const t = (f.problematique || '').trim(); if (t) c[t] = (c[t] || 0) + 1; });
        const noms = Object.keys(c).sort((a, b) => c[b] - c[a]);
        return noms.length ? noms[0] + ' (' + nb(c[noms[0]]) + ')' : '—';
    }
    function montrerEtape(k, t, g) {
        const e = etapeOuControle(k), ctl = k === 'ctl';
        if (!e || !ST || !ST[k]) return;
        const tous = ST[k].its;
        const comp = composition(tous);
        const ct = t ? comp.find(c => c.tableau === t) : null;
        const cg = (ct && g) ? ct.groupes.find(x => x.groupe === g) : null;
        const its = cg ? cg.its : ct ? ct.its : tous;
        const niveau = cg ? 3 : ct ? 2 : 1;
        const r = resumeLot(its, k);

        // Le fil : étape › tableau › groupe. Le dernier maillon est l'endroit
        // où l'on est ; les précédents ramènent à leur niveau.
        const maillon = (texte, actif, vt, vg) => actif
            ? '<b>' + esc(texte) + '</b>'
            : '<button type="button" class="op-lien" data-vers="1" data-t="' + esc(vt || '') + '" data-g="'
              + esc(vg || '') + '">' + esc(texte) + '</button>';
        const fil = '<nav class="op-fil" aria-label="Niveau affiché">'
            + maillon(e.n, niveau === 1, '', '')
            + (ct ? '<span aria-hidden="true">›</span>' + maillon(ct.tableau, niveau === 2, ct.tableau, '') : '')
            + (cg ? '<span aria-hidden="true">›</span>' + maillon(cg.groupe, true) : '')
            + '</nav>';
        const chiffres = '<p class="op-lot-total"><b>' + nb(r.n) + ' factures</b> · ' + eur(r.mt) + ' de restant dû'
            + (ctl ? ' · dont ' + nb(r.nEch) + ' à échéance sous ' + CONTROLE.proche + ' jours (' + eur(r.mtEch) + ')'
                     + ' · échéance médiane dans ' + (r.age == null ? '—' : nb(r.age) + ' j')
                   : ' · dont ' + nb(r.nEch) + ' échues (' + eur(r.mtEch) + ')'
                     + ' · âge médian dans l’étape ' + (r.age == null ? '—' : nb(r.age) + ' j')
                     + ' pour une cible de ' + e.cible + ' j') + '</p>';

        const enTete = (premier, dernier) => '<thead><tr><th>' + premier + '</th><th class="n">Factures</th>'
            + '<th class="n">Restant dû</th><th class="n">Part</th>'
            + (ctl ? '<th class="n">Échéance sous ' + CONTROLE.proche + ' j</th><th class="n">Échéance médiane dans</th>'
                   : '<th class="n">Dont échues</th><th class="n">Âge médian</th><th class="n">% hors délai</th>')
            + '<th>' + dernier + '</th></tr></thead>';
        const ligne = (nom, lot, total, vt, vg, dernier) => { const x = resumeLot(lot, k);
            return '<tr class="op-nav" data-vers="1" data-t="' + esc(vt) + '" data-g="' + esc(vg || '') + '">'
                + '<td><button type="button" class="op-lien">' + esc(nom) + '</button></td>'
                + '<td class="n">' + nb(x.n) + '</td><td class="n">' + eur(x.mt) + '</td>'
                + '<td class="n">' + nb(total ? x.n / total * 100 : 0) + ' %</td>'
                + '<td class="n">' + nb(x.nEch) + '<br><span class="op-pied">' + eur(x.mtEch) + '</span></td>'
                + '<td class="n">' + (x.age == null ? '—' : nb(x.age) + ' j') + '</td>'
                + (ctl ? '' : '<td class="n">' + (x.hd == null ? '—' : '<span class="op-chip '
                    + (x.hd >= 60 ? 'mauvais' : x.hd >= 30 ? 'moyen' : 'bon') + '">' + nb(x.hd) + ' %</span>') + '</td>')
                + '<td>' + dernier + '</td></tr>'; };

        let corps, aide;
        if (niveau === 1) {
            aide = (ctl ? 'Les factures non réglées dont l’échéance calculée n’est pas encore passée'
                    + (CONTROLE.horsEtapes ? ' et qui ne sont dans aucune étape du circuit (groupes « en cours »).'
                        : ', où qu’elles soient rangées dans Monday.')
                    + ' Rien n’y est en retard : c’est ce qui arrive à échéance.' : noteEtape(k))
                + ' Cliquez un tableau pour voir ses groupes.';
            corps = '<table class="op-t">' + enTete('Tableau Monday', 'Groupes concernés') + '<tbody>'
                + comp.map(c => ligne(c.tableau, c.its, r.n, c.tableau, '',
                    nb(c.groupes.length) + ' groupe' + (c.groupes.length > 1 ? 's' : ''))).join('')
                + '</tbody></table>';
        } else if (niveau === 2) {
            aide = 'Les groupes du tableau « ' + ct.tableau + ' » qui comptent dans « ' + e.n
                + ' ». Cliquez un groupe pour voir ses factures.';
            corps = '<table class="op-t">' + enTete('Groupe Monday', ctl ? 'Étape du groupe' : 'Problématique la plus fréquente')
                + '<tbody>'
                + ct.groupes.map(x => { const cat = categorieDuGroupe(x.groupe);
                    return ligne(x.groupe, x.its, r.n, ct.tableau, x.groupe,
                        ctl ? esc(cat && ETAPE[cat] ? ETAPE[cat].n : cat === 'cours' ? 'En cours' : 'Non classé')
                            : esc(problematiquePrincipale(x.its))); }).join('')
                + '</tbody></table>';
        } else {
            aide = 'Les factures non réglées du groupe « ' + cg.groupe + ' », tableau « ' + ct.tableau + ' », '
                + (ctl ? 'de l’échéance la plus proche à la plus lointaine.' : 'des plus gros montants aux plus petits.');
            const tri = its.slice().sort(ctl ? (a, b) => joursAvant(a) - joursAvant(b)
                                             : (a, b) => montantDe(b) - montantDe(a));
            corps = '<table class="op-t"><thead><tr><th>Facture · client</th><th>Financement</th>'
                + '<th>Problématique</th><th class="n">Restant dû</th><th class="n">Échéance</th>'
                + '<th class="n">' + (ctl ? 'Échéance dans' : 'Dans l’étape depuis') + '</th><th>Propriétaire</th></tr></thead><tbody>'
                + tri.slice(0, LIGNES_MAX).map(f => { const rt = retard(f), a = ctl ? joursAvant(f) : ageEtape(f, k).j;
                    const ech = f.dateEcheance || f.dateEcheanceSource;
                    return '<tr><td>' + lienMonday(f)
                        + ((f.client && f.client !== '—') || f.apprenant ? '<br><span class="op-pied">'
                            + esc(f.client && f.client !== '—' ? f.client : f.apprenant) + '</span>' : '')
                        + '</td><td>' + esc(f.financement || '—') + '</td>'
                        + '<td>' + esc(f.problematique || '—') + '</td>'
                        + '<td class="n">' + eur(montantDe(f)) + '</td>'
                        + '<td class="n">' + (ech ? U().dateFR(ech) + (rt != null && rt > 0
                                ? '<br><span class="op-pied">dépassée de ' + rt + ' j</span>' : '')
                            : '<span class="op-acompleter">à qualifier</span>') + '</td>'
                        + '<td class="n">' + (a == null ? '—' : a + ' j'
                            + (ctl ? (a <= CONTROLE.proche ? '<br><span class="op-chip moyen">bientôt</span>' : '')
                                   : (a > e.cible ? '<br><span class="op-chip moyen">hors délai</span>' : ''))) + '</td>'
                        + '<td>' + esc(f.proprietaire && f.proprietaire !== '—' ? f.proprietaire : '—') + '</td></tr>';
                  }).join('')
                + '</tbody></table>'
                + (tri.length > LIGNES_MAX ? '<p class="op-pied">Les ' + LIGNES_MAX + ' premières lignes sur '
                    + nb(tri.length) + '. « Exporter en Excel » donne toutes les lignes.</p>' : '');
        }

        const titre = e.n + (ct ? ' — ' + ct.tableau : '') + (cg ? ' — ' + cg.groupe : '');
        const hote = U().modal(e.n + ' · ' + e.svc,
            fil + '<p class="op-pied op-lot-note">' + esc(aide) + '</p>' + chiffres
            + '<div class="table-wrap">' + corps + '</div>', [
            { label: 'Exporter ces factures en Excel', close: false, onClick: () => exporterLot(titre, its) },
            { label: 'Fermer', primary: true },
        ], { large: true });
        if (!hote) return;
        hote.querySelectorAll('[data-vers]').forEach(el => el.onclick = () =>
            montrerEtape(k, el.dataset.t || '', el.dataset.g || ''));
        hote.scrollTop = 0;
    }

    // Comment le nombre d'une étape est constitué, en une phrase.
    function noteEtape(k) {
        const e = ETAPE[k];
        return 'Étape « ' + e.n + ' » (' + e.svc + ') : les factures non réglées rangées dans les groupes Monday '
            + groupesDeLEtape(k).join(', ') + ' (classement modifiable dans l’onglet « Règles d’application »). Les factures réglées, les avoirs et les groupes « en cours » '
            + 'ou techniques n’y sont pas comptés.';
    }

    // ═════════ rendu ═════════
    function vignetteEtape(st, k, fleche) {
        const s = st[k], e = ETAPE[k];
        // D'où vient le nombre : un tableau Monday par ligne, avec son compte.
        const comp = composition(s.its);
        const ou = comp.length
            ? '<span class="op-ou"><button type="button" class="op-ou-t op-ou-bascule" data-ou-tableaux="1">Tableaux Monday concernés</button>'
              + comp.map(c => '<span class="op-ou-l"><span>' + esc(c.tableau) + '</span>'
                  + '<span>' + ouvrableEtape(nb(c.its.length), k, c.tableau) + cmpTableau(k, c.tableau, c.its.length) + '</span></span>').join('')
              + '</span>'
            : '';
        return '<div class="op-fcard" data-carte="' + k + '">'
            + '<span class="op-ft">' + ouvrableEtape(esc(e.n), k) + '<span>' + esc(e.svc) + '</span></span>'
            + '<span class="op-fs op-fdesc">' + esc(e.d) + '</span>'
            + '<span class="op-fbig">' + ouvrableEtape(nb(s.st), k) + ' <small>factures</small></span>'
            + '<span class="op-fs">' + eur(s.mt) + ' de restant dû</span>'
            + cmpEtape(k, s.its, s.mt)
            + '<span class="op-fs">âge médian du traitement <b>' + (s.a == null ? '—' : nb(s.a) + ' j')
            + '</b> · cible ' + e.cible + ' j</span>'
            + (s.h == null ? '' : '<span class="op-chip ' + (s.h >= 60 ? 'mauvais' : s.h >= 30 ? 'moyen' : 'bon')
                + '">' + nb(s.h) + ' % hors délai</span>')
            + ou
            + '<button type="button" class="btn btn-ghost btn-sm op-fdetail" data-etape="' + k
            + '">Détail de l’étape</button>'
            + '</div>' + (fleche ? '<div class="op-fleche" aria-hidden="true">→</div>' : '');
    }

    function tableauCircuit(items, st) {
        const mx = Math.max(...CIRCUIT.map(e => st[e.k].mt), 1);
        const barre = (p, c) => '<span class="op-mini"><i style="width:'
            + Math.max(0, Math.min(100, p)).toFixed(1) + '%;background:' + c + '"></i></span>';
        let h = '<table class="op-t"><thead><tr><th>Étape du process</th><th class="n">Factures</th>'
            + '<th class="n">Montant</th><th class="n">Entrées</th><th class="n">Sorties</th>'
            + '<th class="n">Âge médian du traitement</th><th class="n">Cible</th>'
            + '<th class="n">% hors délai</th></tr></thead><tbody>';
        let tSt = 0, tMt = 0, tE = 0, tS = 0;
        // Sans le journal, la case dit pourquoi elle est vide et comment la remplir.
        const sansHist = '<button type="button" class="op-lien op-lire-hist" title="Les entrées et sorties se '
            + 'lisent dans le journal de Monday : cliquez pour les charger.">à lire</button>';
        for (const e of CIRCUIT) {
            const s = st[e.k], ouvert = !!F.deplies[e.k];
            const fl = HIST ? HIST.par[e.k] : null;
            tSt += s.st; tMt += s.mt; if (fl) { tE += fl.e; tS += fl.s; }
            h += '<tr><td><button class="op-tog" data-deplie="' + e.k + '" aria-expanded="' + ouvert + '">'
               + (ouvert ? '▾ ' : '▸ ') + esc(e.n) + '</button>'
               + '<br><span class="op-pied">' + esc(e.d) + '</span></td>'
               + '<td class="n">' + ouvrableEtape(nb(s.st), e.k) + (CMP_RES ? '<br>' + cmpTableauEtape(e.k, s.st, false) : '') + '</td>'
               + '<td class="n">' + eur(s.mt) + barre(s.mt / mx * 100, 'var(--serie-2)') + (CMP_RES ? cmpTableauEtape(e.k, s.mt, true) : '') + '</td>'
               + '<td class="n">' + (fl ? (fl.eL && fl.e ? '<button type="button" class="op-lien" data-mvt="' + e.k + '|e" title="Voir ces factures">' + nb(fl.e) + '</button>' : nb(fl.e)) : sansHist) + '</td>'
               + '<td class="n">' + (fl ? (fl.sL && fl.s ? '<button type="button" class="op-lien" data-mvt="' + e.k + '|s" title="Voir ces factures">' + nb(fl.s) + '</button>' : nb(fl.s)) : sansHist) + '</td>'
               + '<td class="n">' + (s.a == null ? '—' : nb(s.a) + ' j') + '</td>'
               + '<td class="n">' + e.cible + ' j</td>'
               + '<td class="n">' + (s.h == null ? '—' : nb(s.h) + ' %'
                    + barre(s.h, s.h >= 60 ? 'var(--red)' : s.h >= 30 ? 'var(--amber)' : 'var(--green)')) + '</td></tr>';
            if (ouvert) {
                // D'abord où sont ces factures dans Monday : tableau, puis groupe.
                h += '<tr class="op-sous op-sous-titre"><td colspan="8">Où sont ces factures dans Monday — '
                   + 'tableau, puis groupe</td></tr>';
                composition(s.its).forEach(c => {
                    const mT = somme(c.its, montantDe);
                    h += '<tr class="op-sous op-sous-tableau"><td>' + esc(c.tableau) + '</td><td class="n">'
                       + ouvrableEtape(nb(c.its.length), e.k, c.tableau)
                       + '</td><td class="n">' + eur(mT) + barre(mT / mx * 100, 'var(--text-muted)') + '</td>'
                       + '<td class="n" colspan="5"></td></tr>';
                    c.groupes.forEach(gr => {
                        const mG = somme(gr.its, montantDe);
                        const agesG = gr.its.map(f => ageEtape(f, e.k).j).filter(j => j != null);
                        const hdG = agesG.length ? agesG.filter(j => j > e.cible).length / agesG.length * 100 : null;
                        h += '<tr class="op-sous op-sous-groupe"><td>' + esc(gr.groupe) + '</td><td class="n">'
                           + ouvrableEtape(nb(gr.its.length), e.k, c.tableau, gr.groupe)
                           + '</td><td class="n">' + eur(mG) + '</td><td class="n"></td><td class="n"></td>'
                           + '<td class="n">' + (mediane(agesG) == null ? '—' : nb(mediane(agesG)) + ' j') + '</td>'
                           + '<td class="n">' + e.cible + ' j</td>'
                           + '<td class="n">' + (hdG == null ? '—' : nb(hdG) + ' %') + '</td></tr>';
                    });
                });
                // En recouvrement et en clôture, ce qui compte est la QUALIFICATION RECOUVREMENT ; la problématique
                // pré-échéance ne concerne que ce qui précède l'échéance (Rendre payable, Corriger).
                const parQualif = e.k === 'rec' || e.k === 'fin';
                h += '<tr class="op-sous op-sous-titre"><td colspan="8">Les mêmes factures, par '
                   + (parQualif ? 'qualification recouvrement' : 'problématique pré-échéance') + '</td></tr>';
                const g = {};
                s.its.forEach(f => { const t = parQualif ? (String(f.qualifRecouvrement || '').trim() || 'Qualification recouvrement non renseignée')
                        : ((f.problematique || '').trim() || 'Problématique non renseignée');
                    (g[t] || (g[t] = [])).push(f); });
                Object.keys(g).sort((a, b) => g[b].length - g[a].length).forEach(t => {
                    const arr = g[t];
                    const ages = arr.map(f => ageEtape(f, e.k).j).filter(j => j != null);
                    const hd = ages.length ? ages.filter(j => j > e.cible).length / ages.length * 100 : null;
                    const m2 = somme(arr, montantDe);
                    h += '<tr class="op-sous"><td>' + esc(t) + '</td><td class="n">'
                       + ouvrable(nb(arr.length), e.n + ' — ' + t, arr,
                            'Factures de l’étape « ' + e.n + ' » dont la ' + (parQualif ? 'qualification recouvrement' : 'problématique pré-échéance') + ' est « ' + t + ' ».')
                       + '</td>'
                       + '<td class="n">' + eur(m2) + barre(m2 / mx * 100, 'var(--text-muted)') + '</td>'
                       + '<td class="n"></td><td class="n"></td>'
                       + '<td class="n">' + (mediane(ages) == null ? '—' : nb(mediane(ages)) + ' j') + '</td>'
                       + '<td class="n">' + e.cible + ' j</td>'
                       + '<td class="n">' + (hd == null ? '—' : nb(hd) + ' %') + '</td></tr>';
                });
            }
        }
        h += '<tr class="total"><td>Total circuit</td><td class="n">'
           + ouvrable(nb(tSt), 'Toutes les factures du circuit', items,
                'Les factures non réglées des quatre étapes du circuit.') + '</td>'
           + '<td class="n">' + eur(tMt) + '</td>'
           + '<td class="n">' + (HIST ? nb(tE) : '—') + '</td>'
           + '<td class="n">' + (HIST ? nb(tS) : '—') + '</td>'
           + '<td class="n"></td><td class="n"></td><td class="n"></td></tr>';
        // Le circuit ne compte que ses quatre étapes : on ajoute « Sous contrôle » pour retomber sur toutes les factures de Monday.
        if (st.ctl && st.ctl.its) {
            const vus = new Set(items), ctlSeul = st.ctl.its.filter(f => !vus.has(f)), mC = somme(ctlSeul, resteAEncaisser);
            h += '<tr><td>Sous contrôle<br><span class="op-pied">Avant le circuit : rien à réclamer pour l’instant</span></td><td class="n">'
               + ouvrable(nb(ctlSeul.length), 'Sous contrôle', ctlSeul, 'Factures sous contrôle, hors des quatre étapes du circuit.') + '</td>'
               + '<td class="n">' + eur(mC) + '</td><td class="n"></td><td class="n"></td><td class="n"></td><td class="n"></td><td class="n"></td></tr>'
               + '<tr class="total"><td>Total des factures dans Monday<br><span class="op-pied">circuit + sous contrôle — le nombre de la tuile « Reste à encaisser »</span></td><td class="n">'
               + nb(tSt + ctlSeul.length) + '</td><td class="n">' + eur(tMt + mC) + '</td>'
               + '<td class="n"></td><td class="n"></td><td class="n"></td><td class="n"></td><td class="n"></td></tr>';
        }
        return h + '</tbody></table>';
    }

    function blocSorties() {
        if (histEtat.s === 'run')
            return '<div class="op-vide">' + esc(histEtat.msg || 'Lecture de l’historique Monday…') + '</div>';
        if (histEtat.s === 'error')
            return '<div class="op-vide">L’historique n’a pas pu être lu : ' + esc(histEtat.msg)
                 + '<br><br><button class="btn btn-sm" id="op-hist">Réessayer</button></div>';
        if (!HIST)
            return '<div class="op-vide">Les entrées, les sorties et leurs destinations se lisent dans le '
                 + 'journal de Monday, à la demande : claude.ai vous demande d’autoriser le connecteur '
                 + 'monday.com la première fois.<br><br>'
                 + '<button class="btn btn-primary btn-sm" id="op-hist">Lire les entrées et sorties du mois '
                 + 'dans Monday</button></div>';
        const TEINTES = ['var(--serie-1)', 'var(--serie-2)', 'var(--serie-3)', 'var(--serie-4)',
                         'var(--serie-5)', 'var(--serie-6)'];
        let h = '';
        for (const e of CIRCUIT) {
            const fl = HIST.par[e.k];
            const noms = Object.keys(fl.dest).sort((a, b) => fl.dest[b] - fl.dest[a]);
            if (!fl.s) { h += '<div class="op-stk"><div class="op-stk-h"><b>' + esc(e.n) + '</b>'
                + '<span class="op-pied">aucune sortie</span></div></div>'; continue; }
            const totDest = noms.reduce((t, n) => t + fl.dest[n], 0) || 1;
            const seg = noms.map((n, i) => { const p = fl.dest[n] / totDest * 100;
                return '<div style="width:' + p.toFixed(2) + '%;background:' + TEINTES[i % TEINTES.length]
                     + '" title="' + esc(n + ' : ' + fl.dest[n] + ' factures')
                     + '">' + (p >= 9 ? Math.round(p) + ' %' : '') + '</div>'; }).join('');
            MVT_DEST[e.k] = noms;
            const leg = noms.map((n, i) => '<span><i class="op-sw" style="background:'
                + TEINTES[i % TEINTES.length] + '"></i>' + esc(n) + ' — '
                + (fl.destL ? '<button type="button" class="op-lien" data-mvt="' + e.k + '|d|' + i + '" title="Voir ces factures">' + nb(fl.dest[n]) + ' factures</button>' : nb(fl.dest[n]) + ' factures')
                + ' · ' + nb(fl.dest[n] / totDest * 100) + ' %</span>').join('');
            h += '<div class="op-stk"><div class="op-stk-h"><b>' + esc(e.n) + '</b>'
               + '<span class="op-pied">' + nb(fl.s) + ' factures sorties</span></div>'
               + '<div class="op-stk-bar">' + seg + '</div><div class="op-legende">' + leg + '</div></div>';
        }
        return h;
    }

    // Les lignes à traiter en premier : montant d'abord, ancienneté du retard
    // ensuite. Une facture sans échéance n'est pas prioritaire — elle est à
    // qualifier, et elle le dit.
    function priorisees(its, k) {
        return its.map(f => {
            const a = ageEtape(f, k), r = retard(f), m = montantDe(f);
            const tags = [];
            if (r != null && r > 0) tags.push(['échue de ' + r + ' j', r > 90 ? 'mauvais' : r > 30 ? 'moyen' : '']);
            if (!f.dateEcheance && !f.dateEcheanceSource) tags.push(['échéance à qualifier', 'moyen']);
            if (f.promesse) tags.push([new Date(f.promesse) < auj() ? 'promesse dépassée' : 'paiement promis',
                                       new Date(f.promesse) < auj() ? 'mauvais' : 'bon']);
            if (a.j != null && a.j > ETAPE[k].cible) tags.push(['hors délai', 'moyen']);
            const score = (m || 0) * (1 + Math.max(0, (r == null ? 0 : r)) / 180);
            return { f, a: a.j, r, m, tags, score };
        }).sort((x, y) => y.score - x.score);
    }


    // ═════════ VERSION 3 — COMPARAISON (15/12/2026) ═════════
    // « Ajoute moi un filtre de comparaison comme dans pilotage, il ajoutera les éléments de comparaison sur tout
    // l'onglet dont le circuit. » L'application ne garde pas l'état passé du circuit : il est RECONSTITUÉ.
    //   · Une facture compte à la date D si elle était émise (date de facture ≤ D) et pas encore payée ni annulée
    //     (date de paiement — tableau des payées de Monday, Pennylane, EDOF — ou date d'avoir après D).
    //   · Son étape à D : depuis le 01/07/2026, le journal des déplacements Monday donne son groupe à D ; sinon, elle est
    //     « Sous contrôle » si son échéance n'était pas passée, « Relancer » si elle avait déjà basculé en recouvrement
    //     (date de bascule), « Rendre payable » sinon — et son étape d'aujourd'hui si elle est encore ouverte.
    const CMP = { mode: '', date: '' };
    const CMP_LIB = { 'J-1': 'la veille', 'S-1': 'S-1', 'M-1': 'M-1', 'M-2': 'M-2', 'M-3': 'M-3', 'A-1': 'N-1', 'A-2': 'N-2', 'A-3': 'N-3', 'date': '' };
    function dateComparaison() {
        if (!CMP.mode) return null;
        const t = auj(); let d = null;
        if (CMP.mode === 'date') { if (!CMP.date) return null; d = new Date(CMP.date + 'T00:00:00'); }
        else if (CMP.mode === 'J-1') d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
        else if (CMP.mode === 'S-1') d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 7);
        else { const m = /^([MA])-(\d)$/.exec(CMP.mode); if (!m) return null;
            d = m[1] === 'M' ? new Date(t.getFullYear(), t.getMonth() - +m[2], t.getDate()) : new Date(t.getFullYear() - +m[2], t.getMonth(), t.getDate()); }
        return isNaN(d) ? null : d;
    }
    const libCmp = d => 'vs ' + (CMP.mode === 'date' || !CMP_LIB[CMP.mode] ? '' : CMP_LIB[CMP.mode] + ', ') + 'le ' + d.toLocaleDateString('fr-FR');
    let JOURNAL_IDX = null, JOURNAL_DE = null;
    function indexJournal() {
        if (!MVT) return null;
        if (JOURNAL_DE === MVT) return JOURNAL_IDX;
        const idx = {}, T = MVT.titres;
        for (const l of MVT.lignes) { const id = String(l[5] || ''); const de = T[l[2]] || ''; if (!id || !de) continue;
            (idx[id] = idx[id] || []).push([l[0], de]); }
        Object.keys(idx).forEach(id => idx[id].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        JOURNAL_IDX = idx; JOURNAL_DE = MVT; return idx;
    }
    const dateDe = x => { if (!x) return null; const d = x instanceof Date ? x : new Date(x); return isNaN(d) ? null : d; };
    function dateBascule(f) {
        const d = dateDe(f.dateEtape); if (d) return d;
        const b = f.__brut || {}, k = Object.keys(b).find(x => /^date\s+bascul/i.test(x.trim()));
        return k ? dateDe(String(b[k] || '').trim() || null) : null;
    }
    function echueA(f, D) {
        const e = dateDe(f.dateEcheance || f.dateEcheanceSource);
        if (e) return e < D;
        const fa = dateDe(f.dateFacture); return !!fa && (D - fa) / JOUR > 30;
    }
    // Pas de relance pour Entreprise ADV, OPCO, Pôle emploi, Financement complexe et le financement personnel « en cours ».
    const sansRelance = f => /^\s*(1\.[13]|2\.[34])\b/.test(String(f.board || '')) || /opco|adv|poei|aif|cpf|complexe|r[ée]gion|transition|agefiph/i.test(numTableau(f.board) === '0.1' ? String(f.groupe || '') : '');
    function etapeA(f, D, kNow) {
        const echue = echueA(f, D), ouverte = !!kNow;
        const idx = indexJournal(), jDe = MVT && MVT.depuis ? new Date(MVT.depuis + 'T00:00:00') : null;
        if (idx && jDe && D >= jDe && f.itemId) {
            const jD = isoJour(D), mv = idx[String(f.itemId)] || [];
            const apres = mv.find(x => x[0] > jD);
            const gD = apres ? apres[1] : (ouverte ? groupeDe(f) : '');
            const c = gD ? categorieDuGroupe(gD) : null;
            if (c && ETAPE[c]) {
                if (c === 'rec' && estPoleAdv(f.board || gD)) return etatFacture(f) === 'rec' ? 'rec' : 'adv';
                if (c === 'rec' && /^\s*1\.[13]\b/.test(String(f.board || ''))) return 'adv';
                if (!apres && ouverte && kNow !== c) return echue ? kNow : 'ctl';
                return c;
            }
            if (c === 'cours') return !echue ? 'ctl' : (!apres && ouverte) ? kNow : sansRelance(f) ? 'adv' : 'rec';
        }
        if (!echue) return 'ctl';
        const b = dateBascule(f);
        if (ouverte) return ((kNow === 'rec' || kNow === 'fin') && b && b > D) ? 'adv' : kNow;
        return (b && b <= D && !sansRelance(f)) ? 'rec' : 'adv';
    }
    // L'état du circuit à la date D : pour chaque étape, ses factures et leur montant à D.
    function etatA(D, base, ouvertesNow) {
        const res = {}; ['ctl'].concat(CIRCUIT.map(e => e.k)).forEach(k => { res[k] = { its: [], mt: 0 }; });
        const q = F.q.trim().toLowerCase();
        for (const f of base) {
            if (f.groupeTechnique || f.role === 'sellsy' || f.role === 'ignore' || f.role === 'technique') continue;
            if (/^avr/i.test(String(f.numero || ''))) continue;
            if (q && ![f.numero, f.client, f.apprenant, f.groupe].some(v => String(v || '').toLowerCase().includes(q))) continue;
            const fa = dateDe(f.dateFacture); if (!fa || fa > D) continue;
            const kNow = ouvertesNow.get(f) || null;
            const soldee = !!(f.paye || f.soldeeParAvoir);
            const fin = soldee ? (dateDe(f.paye ? f.datePaiement : null) || dateDe(f.soldeeParAvoir ? f.dateAvoir : null)) : null;
            let k, mt;
            if (soldee && (!fin || fin <= D)) {
                // Déjà payée ou annulée à la date : elle ne compte que si elle était encore dans Monday, à « Corriger » comme aujourd'hui.
                if (kNow !== 'cor') continue;
                k = 'cor'; mt = 0;
            } else if (soldee) {
                // Payée depuis : à la date, elle était encore due, dans l'étape de son groupe Monday.
                let kG = etapeDe(f);
                if (kG === 'cours' || !ETAPE[kG]) kG = !echueA(f, D) ? 'ctl' : sansRelance(f) ? 'adv' : 'rec';
                k = etapeA(f, D, kNow ? kG : null); mt = f.montant || 0;
            } else {
                k = etapeA(f, D, kNow); mt = kNow ? montantDe(f) : (f.montant || 0);
            }
            if (!res[k]) continue;
            res[k].its.push(f); res[k].mt += mt;
        }
        return res;
    }
    let CMP_RES = null, CMP_D = null;
    // « lorsque je clique sur un montant, pourcentage de comparaison, j'ai une
    // explication de cette évolution et comment ça a été calculé ».
    let EXPL_OP = [];
    function explique(txt, cls, nom, maintenant, avant, eurs) {
        const f = v => eurs ? eur(v) : nb(v) + ' facture' + (Math.abs(v) > 1 ? 's' : '');
        const dv = maintenant - avant, d = CMP_D.toLocaleDateString('fr-FR');
        const html = '<p><b>Ce qu’on compare :</b> « ' + esc(nom) + ' » aujourd’hui et à la date de comparaison (' + esc(libCmp(CMP_D)) + ').</p>'
            + '<p><b>Maintenant :</b> ' + f(maintenant) + (eurs ? ' restant dus' : '') + '.</p>'
            + '<p><b>Le ' + esc(d) + ' :</b> ' + f(avant) + (eurs ? ' restant dus' : '') + '. État reconstitué : les factures déjà émises et pas encore payées à cette date '
            + '(d’après le tableau des payées de Monday et Pennylane), rangées dans l’étape où elles étaient : journal Monday des déplacements depuis le 01/07/2026, '
            + 'sinon leur échéance et leur date de bascule.</p>'
            + '<p><b>Calcul :</b> ' + f(maintenant) + ' − ' + f(avant) + ' = ' + (dv > 0 ? '+' : dv < 0 ? '−' : '') + f(Math.abs(dv))
            + (avant && dv ? ', soit ' + (dv > 0 ? '+' : '−') + Math.abs(Math.round(dv / avant * 100)) + ' % (' + f(Math.abs(dv)) + ' ÷ ' + f(avant) + ')' : '') + '.</p>'
            + (eurs ? '' : '<p>Les liens « entrées » et « sorties » sous la vignette donnent les factures qui font cet écart, avec leur raison.</p>')
            + '<p class="expl-exemple">' + (eurs
                ? 'Exemple : 350 000 € restaient dus dans l’étape à la date de comparaison, 300 000 € aujourd’hui → 300 000 − 350 000 = −50 000 €, soit −14 % (50 000 ÷ 350 000).'
                : 'Exemple : 10 factures dans l’étape à la date de comparaison ; depuis, 3 sont entrées et 1 est sortie → 12 aujourd’hui. 12 − 10 = +2 factures, soit +20 % (2 ÷ 10).') + '</p>';
        EXPL_OP.push({ titre: nom + ' : ' + txt, html: '<div class="expl-cmp">' + html + '</div>' });
        return '<button type="button" class="pil-lien ' + (cls || '') + '" data-op-expl="' + (EXPL_OP.length - 1) + '" title="Comprendre cette évolution">' + txt + '</button>';
    }
    document.addEventListener('click', ev => {
        const b = ev.target.closest && ev.target.closest('[data-op-expl]');
        if (!b) return;
        ev.preventDefault(); ev.stopPropagation();
        const x = EXPL_OP[+b.dataset.opExpl]; if (!x) return;
        U().modal(x.titre, x.html, [{ label: 'Fermer', primary: true }]);
    }, true);
    // L'écart, écrit sous le chiffre : « vs M-1, le 15/11/2026 : 1 020 (+126) ».
    function ecartCmp(maintenant, avant, eurs, titre, its, nom) {
        if (!CMP_RES || avant == null) return '';
        const dv = maintenant - avant, pct = avant ? Math.round(dv / avant * 100) : null;
        const f = v => eurs ? eur(v) : nb(v);
        const sens = Math.abs(dv) < (eurs ? 1 : 0.5) ? '=' : dv > 0 ? '▲ +' : '▼ −';
        const val = its && its.length ? ouvrable(f(avant), titre, its, 'État reconstitué au ' + CMP_D.toLocaleDateString('fr-FR')
            + ' : factures émises et pas encore payées à cette date, rangées dans l’étape où elles étaient (journal Monday des déplacements depuis le 01/07/2026, sinon échéance et date de bascule).') : f(avant);
        const txtE = sens + (sens === '=' ? '' : f(Math.abs(dv)))
            + (pct != null && sens !== '=' ? ' · ' + (dv > 0 ? '+' : '−') + Math.abs(pct) + ' %' : '');
        return '<span class="op-cmp">' + esc(libCmp(CMP_D)) + ' : ' + val + ' <b>'
            + explique(txtE, '', nom || String(titre || '').split(' — ')[0] || 'Indicateur', maintenant, avant, eurs) + '</b></span>';
    }
    // ENTRÉES ET SORTIES depuis la date de comparaison : « pourquoi il y a 10 factures qui sont sorties ? »
    function raisonSortie(f, ici) {
        const s = surcharge(), k = s && s.get(f);
        if (f.paye) return 'Payée' + (f.datePaiement ? ' le ' + U().dateFR(f.datePaiement) : '') + (k ? '' : ', sortie de Monday');
        if (f.soldeeParAvoir) return 'Annulée par un avoir' + (f.dateAvoir ? ' le ' + U().dateFR(f.dateAvoir) : '');
        if (k && ETAPE[k] && !ici) return 'Passée dans « ' + ETAPE[k].n + ' » : ' + raisonEtape(f);
        if (k === 'ctl') return 'Repassée « Sous contrôle » : ' + raisonEtape(f);
        if (k && ETAPE[k]) return 'Passée dans « ' + ETAPE[k].n + ' » : ' + raisonEtape(f);
        return 'Plus dans les tableaux suivis (archivée, groupe technique ou hors filtre) — groupe actuel : ' + (f.groupe || '—');
    }
    function raisonEntree(f) {
        if (CMP_D && f.dateFacture && new Date(f.dateFacture) > CMP_D) return 'Facture émise le ' + U().dateFR(f.dateFacture) + ', après la date de comparaison';
        return raisonEtape(f);
    }
    function mouvementsCmp(maintenant, avant, titre) {
        if (!CMP_RES || !avant) return '';
        const dans = new Set(maintenant), avAnt = new Set(avant);
        const sorties = avant.filter(f => !dans.has(f)), entrees = maintenant.filter(f => !avAnt.has(f));
        if (!sorties.length && !entrees.length) return '';
        const d = CMP_D.toLocaleDateString('fr-FR');
        return '<span class="op-cmp">depuis le ' + esc(d) + ' : '
            + (entrees.length ? ouvrable(nb(entrees.length) + ' entrées', titre + ' — entrées depuis le ' + d, entrees,
                'Factures qui n’y étaient pas le ' + d + ' et y sont aujourd’hui, avec ce qui les y a fait entrer.', { raison: raisonEntree }) : '0 entrée')
            + ' · ' + (sorties.length ? ouvrable(nb(sorties.length) + ' sorties', titre + ' — sorties depuis le ' + d, sorties,
                'Factures qui y étaient le ' + d + ' (état reconstitué) et n’y sont plus aujourd’hui, avec la raison de leur sortie.', { raison: f => raisonSortie(f, dans) }) : '0 sortie')
            + '</span>';
    }
    function cmpEtape(k, its, mt) {
        if (!CMP_RES || !CMP_RES[k]) return '';
        const a = CMP_RES[k], n = (ETAPE[k] || {}).n || 'Sous contrôle';
        return mouvementsCmp(its, a.its, n) + ecartCmp(its.length, a.its.length, false, n + ' — ' + libCmp(CMP_D), a.its, n) + ecartCmp(mt, a.mt, true, null, null, n + ' (montant)');
    }
    function cmpTableau(k, tableau, n) {
        if (!CMP_RES || !CMP_RES[k]) return '';
        const l = CMP_RES[k].its.filter(f => tableauDe(f) === tableau || numTableau(tableauDe(f)) === numTableau(tableau));
        const dv = n - l.length;
        return ' <span class="op-cmp-mini">' + explique(dv === 0 ? '=' : (dv > 0 ? '+' : '−') + nb(Math.abs(dv)), '', ((ETAPE[k] || {}).n || 'Sous contrôle') + ' · ' + tableau, n, l.length, false) + '</span>';
    }
    function cmpTableauEtape(k, v, eurs) {
        const a = CMP_RES && CMP_RES[k]; if (!a) return '';
        const av = eurs ? a.mt : a.its.length, dv = v - av;
        return '<span class="op-cmp-mini">'
            + explique(Math.abs(dv) < (eurs ? 1 : 0.5) ? '=' : (dv > 0 ? '+' : '−') + (eurs ? eur(Math.abs(dv)) : nb(Math.abs(dv))), '',
                ((ETAPE[k] || {}).n || 'Sous contrôle') + (eurs ? ' (montant)' : ''), v, av, eurs) + '</span>';
    }
    function brancherComparaison() {
        const sel = document.getElementById('op-comparaison'), dt = document.getElementById('op-comparaison-date');
        if (!sel || sel.__branche) return; sel.__branche = true;
        const maj = () => { CMP.mode = sel.value; if (dt) { dt.hidden = sel.value !== 'date'; CMP.date = dt.value || ''; } rendre(DERNIERES); };
        sel.addEventListener('change', maj); if (dt) dt.addEventListener('change', maj);
        const raz = document.getElementById('btn-reset-filters');
        if (raz) raz.addEventListener('click', () => { sel.value = ''; if (dt) { dt.value = ''; dt.hidden = true; } CMP.mode = ''; CMP.date = ''; });
    }

    function rendre(factures) {
        const hote = document.getElementById('op-corps');
        if (!hote) return;
        LOTS = []; EXPL_OP = [];
        DERNIERES = factures || [];
        chargerMouvements(); histDepuisJournal(); brancherComparaison();
        const items0 = ouvertes(factures);
        const q = F.q.trim().toLowerCase();
        const items = !q ? items0 : items0.filter(f =>
            [f.numero, f.client, f.apprenant, f.groupe].some(v => String(v || '').toLowerCase().includes(q)));
        const st = {}; CIRCUIT.forEach(e => { st[e.k] = statsEtape(items, e.k); });
        // Avant le circuit : tout ce qui n'est pas encore arrivé à échéance.
        const ctl0 = sousControle(factures);
        const ctl = !q ? ctl0 : ctl0.filter(f =>
            [f.numero, f.client, f.apprenant, f.groupe].some(v => String(v || '').toLowerCase().includes(q)));
        st.ctl = { its: ctl, st: ctl.length, mt: somme(ctl, resteAEncaisser) };
        // La comparaison : l'état reconstitué à la date choisie.
        CMP_D = dateComparaison(); CMP_RES = null;
        if (CMP_D) { const now = new Map(); (st.ctl.its || []).forEach(f => now.set(f, 'ctl')); CIRCUIT.forEach(e => (st[e.k].its || []).forEach(f => { if (!now.has(f)) now.set(f, e.k); }));
            // Les factures de l'onglet, filtres du haut compris — payées comprises, pour retrouver celles encore dues à la date.
            CMP_RES = etatA(CMP_D, factures || [], now); }
        const oubliees0 = echuesEnCours(factures);
        const oubliees = !q ? oubliees0 : oubliees0.filter(f =>
            [f.numero, f.client, f.apprenant, f.groupe].some(v => String(v || '').toLowerCase().includes(q)));
        ST = st;
        const avecEntree = items.filter(f => !!f.dateEtape).length;
        const horsCircuit = nonClassees(factures);

        // ── le portefeuille ──
        // Le portefeuille compte aussi les factures sous contrôle : elles sont non réglées, la plupart pas encore échues.
        const dejaVues = new Set(items);
        const tousOuverts = items.concat((st.ctl.its || []).filter(f => !dejaVues.has(f)));
        // LES TUILES SUIVENT LE CIRCUIT (14/12/2026) : « les 2 doivent cadrer ». « Non échu » est exactement la carte
        // « Sous contrôle », « En recouvrement » exactement la somme des quatre étapes (Rendre payable, Relancer, Corriger,
        // Clôture). Une facture compte là où le circuit la range, pas d'après sa seule date : une facture sous prélèvement
        // GoCardless validé ou un dossier CPF en session reste « non échu » ; une facture déjà mise dans une étape compte
        // « en recouvrement ». Les écarts avec l'échéance calculée par les règles sont écrits sous chaque tuile, et s'ouvrent.
        const ctlSet = new Set(st.ctl.its || []);
        const ech = tousOuverts.filter(f => !ctlSet.has(f));
        const nonEch = tousOuverts.filter(f => ctlSet.has(f));
        const echAvant = ech.filter(f => { const r = retard(f); return r != null && r <= 0; });
        const nonEchPasse = nonEch.filter(f => { const r = retard(f); return r != null && r > 0; });
        const sans = tousOuverts.filter(f => retard(f) == null);
        // Une facture payée ou annulée par un avoir, encore dans Monday, compte dans le nombre mais plus rien n'est à encaisser dessus.
        const montantDu = f => (f.paye || f.soldeeParAvoir) ? 0 : montantDe(f);
        const soldees = tousOuverts.filter(f => f.paye || f.soldeeParAvoir).length;
        const tot = somme(tousOuverts, montantDu);
        // Le libellé, la valeur et la ligne du dessous s'empilent dans .kpi-data :
        // posés à même la carte, ils s'alignaient sur une ligne et se coupaient.
        const tuile = (l, v, s, ton) => '<div class="kpi-card op-tuile' + (ton ? ' ' + ton : '') + '">'
            + '<div class="kpi-data"><span class="kpi-label">' + esc(l) + '</span>'
            + '<span class="kpi-value">' + v + '</span>'
            + '<span class="kpi-sub">' + s + '</span></div></div>';
        // La comparaison des tuiles : le même découpage, reconstitué à la date choisie.
        let cTot = null, cEch = null, cCtl = null;
        if (CMP_RES) { const quatre = [].concat(...CIRCUIT.map(e => CMP_RES[e.k].its)), ctlA = CMP_RES.ctl.its;
            const mtA = l => { const set = new Set(l); return CIRCUIT.concat([{ k: 'ctl' }]).reduce((t, e) => t + (CMP_RES[e.k].its.some(f => set.has(f)) ? CMP_RES[e.k].mt : 0), 0); };
            cEch = { its: quatre, mt: CIRCUIT.reduce((t, e) => t + CMP_RES[e.k].mt, 0) }; cCtl = { its: ctlA, mt: CMP_RES.ctl.mt };
            cTot = { its: quatre.concat(ctlA), mt: cEch.mt + cCtl.mt }; void mtA; }
        const cmpTuile = (n, mt, c, titre, l) => c ? '<br>' + ecartCmp(n, c.its.length, false, titre + ' — ' + libCmp(CMP_D), c.its, titre) + ecartCmp(mt, c.mt, true, null, null, titre + ' (montant)') + (l ? mouvementsCmp(l, c.its, titre) : '') : '';
        const portefeuille = '<div class="kpi-grid">'
            + tuile('Reste à encaisser', eur(tot), ouvrable(nb(tousOuverts.length) + ' factures',
                'Reste à encaisser — le circuit', tousOuverts,
                'Toutes les factures non réglées suivies, échues ou non, y compris celles sous contrôle.') + ' dans Monday' + (soldees ? ', dont ' + nb(soldees) + ' payées ou annulées par avoir à sortir' : '')
                + cmpTuile(tousOuverts.length, tot, cTot, 'Reste à encaisser', tousOuverts))
            + tuile('En recouvrement', eur(somme(ech, montantDu)), ouvrable(nb(ech.length) + ' factures',
                'En recouvrement — les quatre étapes du circuit', ech,
                'Factures rangées dans Rendre payable, Relancer, Corriger ou Clôture : la somme des quatre cartes du circuit.')
                + ' dans le circuit · ' + nb(tot ? somme(ech, montantDu) / tot * 100 : 0) + ' % du reste'
                + (echAvant.length ? ' — dont ' + ouvrable(nb(echAvant.length) + ' pas encore échues', 'En recouvrement avant leur échéance', echAvant,
                    'Factures rangées dans une étape du circuit alors que leur échéance, calculée par la règle de leur financement, n’est pas passée : passage en recouvrement anticipé, ou date à vérifier.') + ' selon la règle d’échéance' : '')
                + cmpTuile(ech.length, somme(ech, montantDu), cEch, 'En recouvrement', ech))
            + tuile('Non échu', eur(somme(nonEch, montantDu)), ouvrable(nb(nonEch.length) + ' factures',
                'Non échu — Sous contrôle', nonEch, 'Exactement la carte « Sous contrôle » du circuit : rien à réclamer pour l’instant.')
                + ' sous contrôle'
                + (nonEchPasse.length ? ' — dont ' + ouvrable(nb(nonEchPasse.length) + ' déjà échues', 'Sous contrôle, échéance passée', nonEchPasse,
                    'Factures sous contrôle (prélèvement GoCardless validé, dossier CPF en session d’après EDOF) dont l’échéance calculée par la règle de leur financement est passée.') + ' selon la règle d’échéance' : '')
                + cmpTuile(nonEch.length, somme(nonEch, montantDu), cCtl, 'Non échu', nonEch))
            // À zéro, la tuile n'a rien à dire : elle ne s'affiche que s'il y
            // a des dates à compléter, et elle s'ouvre alors sur leur saisie.
            + (sans.length ? tuile('Échéance à qualifier', eur(somme(sans, montantDe)),
                ouvrable(nb(sans.length) + ' factures', 'Échéance à qualifier', sans,
                'Factures du circuit dont l’échéance ne peut pas être calculée : une date manque dans Monday. '
                + 'Saisissez-la ici pour que l’échéance se calcule.', { completer: true })
                + ' dont la date manque, déjà comptées ci-dessus — cliquez pour la compléter') : '')
            + '</div>';

        // ── le focus ──
        const k = ETAPE[F.etape] ? F.etape : 'adv';
        const e = ETAPE[k], s = st[k];
        // VERSION 3 — un clic sur un groupe de « Où sont les factures » concentre tout le focus sur ce groupe :
        // les tuiles, le graphique d'ancienneté et la liste priorisée ne parlent plus que de lui.
        const lignesG = [];
        composition(s.its).forEach(c => c.groupes.forEach(gr => lignesG.push({ t: c.tableau, g: gr.groupe, its: gr.its })));
        lignesG.sort((a, b) => b.its.length - a.its.length);
        const choisi = FOCUS_GROUPE && FOCUS_GROUPE.k === k ? lignesG.find(x => x.t === FOCUS_GROUPE.t && x.g === FOCUS_GROUPE.g) : null;
        if (!choisi) FOCUS_GROUPE = null;
        const sIts = choisi ? choisi.its : s.its;
        const agesF = sIts.map(f => ageEtape(f, k).j).filter(a => a != null).sort((x, y) => x - y);
        const sF = choisi ? { st: sIts.length, mt: somme(sIts, montantDe),
            a: agesF.length ? (agesF.length % 2 ? agesF[agesF.length >> 1] : Math.round((agesF[(agesF.length >> 1) - 1] + agesF[agesF.length >> 1]) / 2)) : null,
            h: agesF.length ? agesF.filter(a => a > e.cible).length / agesF.length * 100 : null } : s;
        const srcs = { etape: 0, ref: 0, aucune: 0 };
        sIts.forEach(f => { srcs[ageEtape(f, k).src]++; });
        const prom = sIts.filter(f => f.promesse);
        const promKO = prom.filter(f => new Date(f.promesse) < auj());
        const echK = sIts.filter(f => { const r = retard(f); return r != null && r > 0; });
        // La promesse de paiement n'est saisie que sur l'ADV, le Recouvrement et
        // le Financement personnel. Ailleurs la tuile le dit plutôt que
        // d'afficher un zéro qui passerait pour « aucune promesse ».
        const portePromesse = ['adv', 'rec'].indexOf(k) >= 0 || prom.length > 0;
        const dc = delaiConstate(k);
        const horsDelai = sIts.filter(f => { const a = ageEtape(f, k).j; return a != null && a > e.cible; });
        const quatrieme = k === 'adv'
            ? ['Échues encore à l’ADV', ouvrable(nb(echK.length), 'Échues encore à l’ADV', echK,
                    'Factures de l’étape « Rendre payable » dont l’échéance est déjà dépassée.')
                    + ' · ' + eur(somme(echK, montantDe)),
               'en retard sans avoir été rendues payables']
            : portePromesse
            ? ['Promesses de paiement', ouvrable(nb(prom.length), 'Promesses de paiement — ' + e.n, prom,
                    'Factures de l’étape qui portent une date de paiement promis.'),
               ouvrable(nb(promKO.length), 'Promesses dépassées — ' + e.n, promKO,
                    'Factures de l’étape dont la date de paiement promis est passée.') + ' dont la date est passée']
            : ['Promesses de paiement', '<span class="op-acompleter">à compléter</span>',
               'ces tableaux ne portent pas de colonne de paiement promis'];
        const tuilesFocus = '<div class="kpi-grid">'
            + tuile(choisi ? 'Stock de ce groupe' : 'Stock de l’étape', (choisi ? ouvrableEtape(nb(sF.st), k, choisi.t, choisi.g) : ouvrableEtape(nb(s.st), k)) + ' · ' + eur(sF.mt),
                choisi ? 'factures non réglées de ce groupe' : HIST ? (HIST.par[k].e ? '<button type="button" class="op-lien" data-mvt="' + k + '|e" title="Voir les factures entrées">' + nb(HIST.par[k].e) + ' entrées</button>' : '0 entrée') + ' − ' + (HIST.par[k].s ? '<button type="button" class="op-lien" data-mvt="' + k + '|s" title="Voir les factures sorties">' + nb(HIST.par[k].s) + ' sorties</button>' : '0 sortie') + ' = ' + nb(HIST.par[k].e - HIST.par[k].s) + ' en stock, depuis le début du journal'
                     : 'factures non réglées de cette étape')
            + tuile('Âge médian du traitement', (sF.a == null ? '—' : nb(sF.a) + ' j'),
                'cible ' + e.cible + ' j · ' + (sF.h == null ? '—' : nb(sF.h) + ' % hors délai'))
            + tuile('Montant hors délai', eur(somme(horsDelai, montantDe)),
                ouvrable(nb(horsDelai.length) + ' factures', 'Hors délai — ' + e.n, horsDelai,
                    'Factures de l’étape qui y attendent depuis plus de ' + e.cible + ' jours.')
                + ' depuis plus de ' + e.cible + ' jours')
            + tuile(quatrieme[0], quatrieme[1], quatrieme[2])
            + (choisi || !dc ? '' : tuile(k === 'adv' ? 'Délai de mise en conformité constaté' : 'Délai de traitement constaté', dc.n ? nb(dc.med) + ' j' : '—',
                dc.n ? 'médiane du temps passé dans l’étape par ' + nb(dc.n) + ' factures sorties depuis le début du journal · cible ' + e.cible + ' j · ' + nb(dc.dans / dc.n * 100) + ' % dans la cible'
                     : 'aucune sortie dont l’entrée soit connue du journal'))
            + '</div>';

        // par tableau et groupe Monday : le groupe garde son numéro, qui dit
        // à lui seul de quel tableau il vient, et le tableau est écrit dessous.
        const mxG = Math.max(...lignesG.map(x => x.its.length), 1);
        const barres = lignesG.map(x =>
            '<div class="op-hb' + (choisi === x ? ' op-hb-choisi' : '') + '"><button type="button" class="op-hb-nom op-hb-clic" data-focus-t="' + esc(x.t) + '" data-focus-g="' + esc(x.g)
            + '" title="' + (choisi === x ? 'Retirer le filtre' : 'Concentrer le focus sur ce groupe') + ' — ' + esc(x.g + ' — ' + x.t) + '">' + esc(x.g)
            + '<small>' + esc(x.t) + '</small></button>'
            + '<span class="op-track"><i style="width:' + (x.its.length / mxG * 100).toFixed(1)
            + '%;background:var(--serie-2)"></i></span>'
            + '<span class="op-v">' + ouvrableEtape(nb(x.its.length), k, x.t, x.g) + '</span></div>').join('');

        // l'âge dans l'étape
        const BK = { adv: [5, 10, 20, 30], rec: [15, 30, 90, 180], fin: [90, 180, 365, 730],
                     cor: [15, 30, 60, 120] }[k];
        const libs = ['0-' + BK[0] + ' j', (BK[0] + 1) + '-' + BK[1] + ' j', (BK[1] + 1) + '-' + BK[2] + ' j',
                      (BK[2] + 1) + '-' + BK[3] + ' j', '> ' + BK[3] + ' j'];
        const cpt = [0, 0, 0, 0, 0], parTranche = [[], [], [], [], []];
        sIts.forEach(f => { const a = ageEtape(f, k).j; if (a == null) return;
            const i = a <= BK[0] ? 0 : a <= BK[1] ? 1 : a <= BK[2] ? 2 : a <= BK[3] ? 3 : 4;
            cpt[i]++; parTranche[i].push(f); });
        const mxB = Math.max(...cpt, 1);
        const hist = cpt.map((v, i) => { const bas = i === 0 ? 0 : BK[i - 1];
            return '<div class="op-col"><span class="op-col-v">' + ouvrable(nb(v), e.n + ' — depuis ' + libs[i],
                    parTranche[i], 'Factures de l’étape qui y sont depuis ' + libs[i] + '.') + '</span>'
                 + '<i style="height:' + (v / mxB * 100).toFixed(1) + '%;background:'
                 + (bas >= e.cible ? 'var(--red)' : 'var(--serie-2)') + '"></i>'
                 + '<span class="op-col-l">' + libs[i] + '</span></div>'; }).join('');

        // la liste priorisée
        // VERSION 3 — cinq lignes visibles, le reste défile ; trois pastilles
        // pour ne garder que les grosses factures ou les retards longs ; et
        // l'export donne exactement la liste affichée.
        const prTout = priorisees(sIts, k);
        const FILTRES_LISTE = [['tout', 'Toutes', () => true], ['m10k', 'Plus de 10 000 €', p => p.m > 10000],
            ['r90', 'Plus de 90 jours de retard', p => p.r != null && p.r > 90],
            ['r360', 'Plus de 360 jours de retard', p => p.r != null && p.r > 360]];
        const filtreListe = FILTRES_LISTE.find(x => x[0] === LISTE_FILTRE) || FILTRES_LISTE[0];
        const prListe = prTout.filter(filtreListe[2]);
        LISTE_COURANTE = { pr: prListe, k: k, nom: filtreListe[0] };
        // POURQUOI LES FACTURES BLOQUENT : la problématique pré-échéance (Rendre payable, Corriger) ou la qualification recouvrement (Relancer, Clôture).
        const champMotif = (k === 'rec' || k === 'fin') ? 'qualifRecouvrement' : 'problematique';
        const nomMotif = champMotif === 'problematique' ? 'problématique pré-échéance' : 'qualification recouvrement';
        const duGroupe = {};
        const parMotif = {}; sIts.forEach(f => { let m = String(f[champMotif] || '').trim();
            // Sans problématique saisie, le groupe Monday dit pourquoi la facture bloque (« Factures incomplètes (Mail) »…).
            if (!m && champMotif === 'problematique') { m = String(f.groupe || '').replace(/^\s*[\d.]+\s*/, '').trim(); if (m) duGroupe[m] = 1; }
            m = m || '(non renseigné)'; (parMotif[m] = parMotif[m] || []).push(f); });
        const motifsL = Object.keys(parMotif).map(m => ({ m, its: parMotif[m] })).sort((a, b) => (a.m === '(non renseigné)') - (b.m === '(non renseigné)') || b.its.length - a.its.length);
        const mxM = Math.max(...motifsL.filter(x => x.m !== '(non renseigné)').map(x => x.its.length), 1);
        const barresMotifs = motifsL.map(x => '<div class="op-hb"><span class="op-hb-nom' + (x.m === '(non renseigné)' ? ' op-hb-vide' : '') + '" title="' + esc(x.m) + (duGroupe[x.m] ? ' — d’après le groupe Monday' : '') + '">' + esc(x.m) + (duGroupe[x.m] ? ' <small class="op-du-groupe">groupe</small>' : '') + '</span>'
            + '<span class="op-track"><i style="width:' + Math.min(100, x.its.length / mxM * 100).toFixed(1) + '%;background:' + (x.m === '(non renseigné)' ? 'var(--text-muted)' : duGroupe[x.m] ? 'var(--serie-3, #7a8fb8)' : 'var(--serie-2)') + '"></i></span>'
            + '<span class="op-v">' + ouvrable(nb(x.its.length), e.n + ' — ' + x.m, x.its, 'Factures de l’étape dont la ' + nomMotif + ' est « ' + x.m + ' ».') + '</span></div>').join('');
        // PAR PERSONNE : le propriétaire de la facture dans Monday.
        const medianeDe = a => { if (!a.length) return null; a = a.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };
        const parPers = {}; sIts.forEach(f => { const p = f.proprietaire && f.proprietaire !== '—' ? f.proprietaire : 'Non attribué'; (parPers[p] = parPers[p] || []).push(f); });
        const suitRelance = k === 'rec' || k === 'fin';
        const chipPct = (v, seuils) => v == null ? '—' : '<span class="op-chip ' + (v >= seuils[1] ? 'mauvais' : v >= seuils[0] ? 'moyen' : 'bon') + '">' + nb(v) + ' %</span>';
        const lignesDe = (parPers, quoi) => Object.keys(parPers).map(p => ({ p, its: parPers[p] })).sort((a, b) => (a.p === 'Non attribué') - (b.p === 'Non attribué') || b.its.length - a.its.length).map(x => {
            const ages = x.its.map(f => ageEtape(f, k).j).filter(a => a != null);
            const hd = x.its.filter(f => { const a = ageEtape(f, k).j; return a != null && a > e.cible; });
            const sansAct = x.its.filter(f => !f.derniereRelance || jours(f.derniereRelance, auj()) > 30);
            const pr = x.its.filter(f => f.promesse), prKO = pr.filter(f => new Date(f.promesse) < auj());
            return '<tr' + (x.p === 'Non attribué' ? ' class="op-pers-vide"' : '') + '><td><b>' + esc(x.p) + '</b></td>'
                + '<td class="n">' + ouvrable(nb(x.its.length), e.n + ' — ' + x.p, x.its, 'Factures de l’étape dont ' + quoi + ' est « ' + x.p + ' ».') + '</td>'
                + '<td class="n">' + eur(somme(x.its, montantDe)) + '</td>'
                + '<td class="n">' + (ages.length ? nb(medianeDe(ages)) + ' j' : '—') + '</td>'
                + '<td class="n">' + (ages.length ? chipPct(hd.length / ages.length * 100, [30, 60]) : '—') + ' ' + ouvrable('<small>' + nb(hd.length) + '</small>', e.n + ' — ' + x.p + ' — hors délai', hd, 'Dans l’étape depuis plus de ' + e.cible + ' jours.') + '</td>'
                + (suitRelance ? '<td class="n">' + chipPct(sansAct.length / x.its.length * 100, [20, 40]) + ' ' + ouvrable('<small>' + nb(sansAct.length) + '</small>', e.n + ' — ' + x.p + ' — sans relance récente', sansAct, 'Aucune relance manuelle datée, ou dernière relance de plus de 30 jours.') + '</td>' : '')
                + '<td class="n">' + (pr.length ? ouvrable(nb(pr.length), e.n + ' — ' + x.p + ' — promesses', pr, 'Factures portant une date de paiement promis.')
                    + (prKO.length ? ' <span class="op-chip mauvais">' + ouvrable(nb(prKO.length) + ' dépassées', e.n + ' — ' + x.p + ' — promesses dépassées', prKO, 'La date de paiement promis est passée.') + '</span>' : '') : '—') + '</td></tr>'; }).join('');
        const lignesPers = '';
        // PAR PÔLE : le service est découpé en pôles, un par famille de tableaux Monday.
        const poleDe = f => { const t = global.LioraRules.norm(String(f.board || '')).replace(/^(\d) (\d)/, '$1.$2');
            return /^1\.0|tampon/.test(t) ? 'Zone tampon Corporate — gérée par le service Recouvrement' : /^2\.1|financement personnel|^2\.2|cpf/.test(t) ? 'Financement personnel (dont CPF)'
                : /^2\.3|pole emploi/.test(t) ? 'Pôle emploi' : /^2\.4|complexe/.test(t) ? 'Financement complexe'
                : /^1\.|entreprise/.test(t) ? 'Corporate et Alternance' : 'Autre tableau'; };
        const parPole = {}; sIts.forEach(f => { let p = poleDe(f); if (k === 'adv' && !/^Zone tampon|^Autre/.test(p)) p = 'Service ADV ' + p.replace(' (dont CPF)', ''); (parPole[p] = parPole[p] || []).push(f); });
        const enTete = c => '<thead><tr><th>' + c + '</th><th class="n">Factures</th><th class="n">Montant</th><th class="n">Âge médian</th><th class="n">Hors délai</th>'
            + (suitRelance ? '<th class="n">Sans relance depuis 30 j</th>' : '') + '<th class="n">Promesses</th></tr></thead>';
        const tablePole = '<div class="op-defile-libre"><table class="op-t">' + enTete(k === 'adv' ? 'Service' : 'Famille de financement') + '<tbody>' + lignesDe(parPole, 'le pôle') + '</tbody></table></div>';
        const nNonAttr = (parPers['Non attribué'] || []).length;
        const tablePers = '<div class="op-defile-libre"><table class="op-t"><thead><tr><th>Personne</th><th class="n">Factures</th><th class="n">Montant</th><th class="n">Âge médian</th><th class="n">Hors délai</th>'
            + (suitRelance ? '<th class="n">Sans relance depuis 30 j</th>' : '') + '<th class="n">Promesses</th></tr></thead><tbody>' + lignesPers + '</tbody></table></div>';
        const bandeauGroupe = choisi ? '<p class="op-focus-filtre">Le focus ne montre que le groupe <b>' + esc(choisi.g) + '</b> (' + esc(choisi.t) + ') : '
            + nb(sIts.length) + ' factures sur les ' + nb(s.its.length) + ' de l’étape. <button type="button" class="btn btn-ghost btn-sm" id="op-focus-retirer">Retirer le filtre</button></p>' : '';
        const pastillesListe = '<div class="pil-vues">' + FILTRES_LISTE.map(x =>
            '<button type="button" class="pil-vue' + (x[0] === filtreListe[0] ? ' active' : '') + '" data-liste-filtre="' + x[0] + '">'
            + x[1] + ' <span class="op-cnt">' + nb(prTout.filter(x[2]).length) + '</span></button>').join('') + '</div>';
        const pr = prTout, top = prListe.slice(0, 2000);
        const lien = lienMonday;
        const lignes = top.map(p => { const f = p.f;
            return '<tr><td>' + lien(f)
                 + ((f.client && f.client !== '—') || f.apprenant
                    ? '<br><span class="op-pied">' + esc(f.client !== '—' ? f.client : f.apprenant) + '</span>' : '')
                 + '</td><td>' + esc(f.financement || '—') + '</td>'
                 + '<td>' + esc(groupeDe(f))
                 + '<br><span class="op-pied">' + esc(tableauDe(f))
                 + (f.problematique ? ' · ' + esc(f.problematique) : '') + '</span></td>'
                 + '<td class="n">' + eur(p.m) + '</td>'
                 + '<td class="n">' + (f.dateEcheance || f.dateEcheanceSource
                        ? U().dateFR(f.dateEcheance || f.dateEcheanceSource)
                          + (p.r != null ? '<br><span class="op-pied">' + (p.r > 0 ? 'dépassée de ' + p.r + ' j'
                             : p.r === 0 ? 'aujourd’hui' : 'dans ' + (-p.r) + ' j') + '</span>' : '')
                        : '<span class="op-acompleter">à qualifier</span>') + '</td>'
                 + '<td class="n">' + (p.a == null ? '—' : p.a + ' j') + '</td>'
                 + '<td><span class="op-tags">' + p.tags.map(t =>
                        '<span class="op-chip ' + t[1] + '">' + esc(t[0]) + '</span>').join('') + '</span></td></tr>';
        }).join('');

        const sousTabs = CIRCUIT.map(x => '<button class="seg-btn' + (x.k === k ? ' active' : '')
            + '" data-focus="' + x.k + '">' + esc(x.n) + ' <span class="op-cnt">' + nb(st[x.k].st)
            + '</span></button>').join('');

        hote.innerHTML =
            '<p class="aide-bloc">Ce qu’il faut traiter, étape par étape du circuit. Les actions se font dans '
          + 'Monday. Les factures réglées, les avoirs et les groupes « en cours » n’entrent pas dans le circuit. '
          + '<strong>Chaque nombre souligné s’ouvre</strong> : il montre les factures qu’il compte, avec leur '
          + 'tableau et leur groupe Monday.</p>'
          + '<div class="table-toolbar"><div class="table-toolbar-right">'
          + '<input type="search" id="op-q" class="op-rech" placeholder="Facture, client, groupe" value="'
          + esc(F.q) + '">'
          + '<button class="btn btn-ghost btn-sm" id="op-export">Exporter l’étape</button>'
          + '</div></div>'
          + portefeuille
          + '<div class="charts-grid"><div class="chart-card chart-wide">'
          + '<div class="chart-header"><h3>1 · Le circuit</h3></div>'
          + '<p class="pil-note">Combien de factures à chaque étape, depuis combien de temps elles y sont, '
          + 'face à la cible de traitement.</p>'
          + '<div class="op-flow op-flow-ctl">' + vignetteControle(st.ctl, items, oubliees) + '</div>'
          + '<div class="op-sep"><span></span>à l’échéance, la facture non réglée entre dans le circuit<span></span></div>'
          // LE CIRCUIT EN CERCLE : une étape, une flèche, l'étape suivante — et la dernière revient à la première.
          // « Sous contrôle » et ses alertes restent au-dessus, en dehors du cercle.
          + '<div class="op-cercle">'
          + vignetteEtape(st, 'adv') + '<span class="op-fl op-fl-h" aria-hidden="true">→</span>' + vignetteEtape(st, 'rec')
          + '<span class="op-fl-vide"></span><span class="op-cercle-centre">Le circuit<small>chaque étape passe la main à la suivante</small></span><span class="op-fl op-fl-v" aria-hidden="true">↓</span>'
          + vignetteEtape(st, 'cor') + '<span class="op-fl op-fl-h op-fl-g" aria-hidden="true">←</span>' + vignetteEtape(st, 'fin')
          + '</div>'
          + '<div class="op-sub"><b>Les étapes du process</b>'
          + '<span class="op-pied">Âge du traitement = jours depuis l’entrée dans l’étape quand Monday '
          + 'porte la date — ' + nb(avecEntree) + ' factures sur ' + nb(items.length) + ' — sinon depuis '
          + 'la date de facture (Rendre payable) ou l’échéance (les autres). Les tableaux Tampon, ADV et '
          + 'Recouvrement n’ont pas de colonne de date d’entrée : sur eux, le « % hors délai » mesure '
          + 'l’ancienneté de la créance, pas le temps de traitement du service. '
          + '<strong>Dépliez une étape (▸)</strong> pour voir dans quels tableaux et groupes Monday se trouvent '
          + 'ses factures, puis leur problématique pré-échéance (Rendre payable, Corriger) ou leur qualification recouvrement (Relancer, Clôture).</span>'
          + (MVT ? '<p class="op-periode-hist"><b>Entrées et sorties</b> <span class="op-pied">Une entrée : la facture arrive dans l’étape. Une sortie : elle change d’étape, ou elle est payée. '
              + 'Comptées sur tout le journal des déplacements Monday, du ' + String(MVT.depuis).split('-').reverse().join('/') + ' au ' + String(MVT.releve).slice(0, 10).split('-').reverse().join('/')
              + '. Une facture déjà dans l’étape au début du journal reçoit par défaut une entrée au ' + String(MVT.depuis).split('-').reverse().join('/')
              + '. La date de sortie vers les factures payées est celle du dernier contrôle de paiement ; chaque nombre ouvre ses factures avec leur date.</span></p>' : '')
          + tableauCircuit(items, st) + '</div>'
          + '<div class="op-sub"><b>Où sont parties les factures sorties d’une étape</b>'
          + '<span class="op-pied">' + (HIST ? 'Déplacements du ' + U().dateFR(new Date(HIST.de)) + ' au '
              + U().dateFR(new Date(HIST.au)) + ', lus dans le journal de Monday le '
              + new Date(HIST.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
              + ' · ' + nb(HIST.lus) + ' déplacements. Une entrée est une facture arrivée dans un groupe de '
              + 'l’étape ; une sortie, une facture qui l’a quitté.'
              + (HIST.tronque ? ' Le journal est très long : la lecture a été arrêtée avant la fin, les '
                  + 'nombres sont un minimum.' : '') : '') + '</span>'
          + blocSorties() + '</div></div></div>'
          + '<div id="v3-op-edof"></div>'
          + '<div class="charts-grid"><div class="chart-card chart-wide">'
          + '<details class="v3-pli" id="op-focus-pli"' + (FOCUS_OUVERT ? ' open' : '') + '><summary><h3>2 · Focus sur chaque étape</h3>'
          + '<span class="pil-coin">Quoi traiter, pourquoi ça bloque, et est-ce que ça avance.</span></summary>'
          + '<div class="seg" id="op-seg">' + sousTabs + '</div>'
          + '<p class="op-focus-h"><b>' + esc(e.n) + '</b> · ' + esc(e.d)
          + ' <span class="op-chip">' + esc(e.svc) + '</span></p>'
          + bandeauGroupe + tuilesFocus
          + '<div class="charts-grid charts-grid-2">'
          + '<div class="op-sub"><b>Où sont les factures</b>'
          + '<span class="op-pied">Nombre de factures par groupe Monday, avec le tableau dessous. '
          + 'Cliquez le nom d’un groupe pour concentrer le focus sur lui, un nombre pour voir les factures.</span>'
          + '<div class="op-hbs">' + barres + '</div></div>'
          + '<div class="op-sub"><b>Depuis combien de temps elles sont dans ' + (choisi ? 'le groupe ' + esc(choisi.g) : 'l’étape') + '</b>'
          + '<span class="op-pied">En rouge, au-delà de la cible de ' + e.cible + ' jours. '
          + 'Date d’entrée : colonne Monday pour ' + nb(srcs.etape) + ' factures, à défaut '
          + (e.ref === 'facture' ? 'date de facture (CPF : fin de formation + 45 jours)' : 'échéance') + ' pour ' + nb(srcs.ref)
          + (srcs.aucune ? ', et ' + nb(srcs.aucune) + ' sans aucune date' : '') + '.</span>'
          + '<div class="op-legende"><span><i style="background:var(--serie-2)"></i>Dans la cible</span><span><i style="background:var(--red)"></i>Hors délai</span></div>'
          + '<div class="op-chart">' + hist + '</div></div></div>'
          + '<div class="charts-grid charts-grid-2">'
          + '<div class="op-sub"><b>Pourquoi les factures bloquent</b>'
          + '<span class="op-pied">Nombre de factures par ' + nomMotif + ', telle qu’elle est saisie dans Monday' + (champMotif === 'problematique' ? ' ; quand elle est vide, le nom du groupe Monday la remplace (marqué « groupe »)' : '') + '. Cliquez un nombre pour voir les factures.</span>'
          + '<div class="op-hbs">' + barresMotifs + '</div></div>'
          + '<div class="op-sub"><b>' + (k === 'adv' ? 'Par service ADV' : 'Par famille de financement') + '</b>'
          + '<span class="op-pied">' + (k === 'adv' ? 'Le service ADV compte plusieurs pôles ; la zone tampon Corporate est gérée par le service Recouvrement. ' : 'Le service ' + esc(e.svc) + ' est tenu par une seule personne : la charge est montrée par famille de financement. ')
          + 'D’après le tableau Monday de la facture : Financement personnel (2.1, et le CPF 2.2 qui en fait partie), Pôle emploi (2.3), '
          + 'Financement complexe (2.4), Corporate et Alternance (tableaux Entreprise 1.1 à 1.3), zone tampon (1.0).</span>'
          + tablePole + '</div></div>'
          + '<div class="charts-grid" hidden><div class="op-sub"><b>Par personne</b>'
          + '<span class="op-pied">Propriétaire de la facture dans Monday. ' + (nNonAttr ? nb(nNonAttr) + ' factures sur ' + nb(sIts.length) + ' n’ont pas de propriétaire. ' : '') + 'Chaque nombre ouvre ses factures.</span>'
          + tablePers + '</div></div>'
          + '<div class="op-sub"><b>Liste priorisée</b>'
          + '<span class="op-pied">' + nb(prListe.length) + ' facture' + (prListe.length > 1 ? 's' : '') + ' · '
          + eur(prListe.reduce((t, p) => t + (p.m || 0), 0)) + ', classées par montant et ancienneté du retard. '
          + 'Cinq lignes visibles : faites défiler pour voir les autres.'
          + (prListe.length > 2000 ? ' Les 2 000 premières sont affichées ; l’export les donne toutes.' : '') + '</span>'
          + pastillesListe
          + '<p><button type="button" class="btn btn-ghost btn-sm" id="op-export-liste">Exporter cette liste (Excel)</button></p>'
          + (top.length ? '<div class="op-defile"><table class="op-t"><thead><tr><th>Facture · client</th><th>Financement</th>'
              + '<th>Groupe Monday</th><th class="n">Restant dû</th><th class="n">Échéance</th>'
              + '<th class="n">Dans l’étape depuis</th><th>Priorité</th></tr></thead><tbody>'
              + lignes + '</tbody></table></div>'
            : '<div class="op-vide">Aucune facture dans cette étape avec ces filtres.</div>')
          + '</div></details></div></div>'
          + blocServices(items)
          + '<div class="charts-grid"><div class="chart-card chart-wide" id="op-correspondance">'
          + (horsCircuit.length ? '<p class="op-alerte">' + ouvrable(nb(horsCircuit.length) + ' factures non réglées',
                'Factures dans un groupe non classé', horsCircuit,
                'Ces factures sont dans un groupe Monday qu’aucune étape ne range : elles ne sont comptées nulle part '
                + 'dans le circuit.') + ' se trouvent dans un groupe qu’aucune étape ne range. '
                + 'Elles ne sont comptées dans aucun des nombres ci-dessus.</p>' : '')
          + '<p class="pil-note">Quel groupe Monday compte dans quelle étape, avec le nombre de factures non réglées de chaque groupe : '
          + 'c’est dans <button type="button" class="op-lien" data-vers-regles="1">Contrôles › Règles d’application</button>, '
          + 'règle « Circuit — dans quelle vignette compte chaque groupe Monday ».</p>'
          + '</div></div>';

        brancher(items, st, k, pr);
    }

    function brancher(items, st, k, pr) {
        const h = document.getElementById('op-corps');
        if (!h) return;
        // Le circuit CPF d'après EDOF se pose juste sous le circuit général.
        try { if (global.LioraV3 && global.LioraV3.carteEdof) global.LioraV3.carteEdof(); } catch (e) { /* le circuit reste lisible sans lui */ }
        h.querySelectorAll('[data-nav-etape]').forEach(b =>
            b.onclick = ev => { ev.stopPropagation();
                montrerEtape(b.dataset.navEtape, b.dataset.t || '', b.dataset.g || ''); });
        // Le focus est replié au départ ; il garde ensuite l'état qu'on lui donne.
        // « Dans quels tableaux Monday » : replié au départ, une flèche l'ouvre pour toutes les vignettes à la fois.
        h.classList.toggle('ou-ouvert', OU_OUVERT);
        h.querySelectorAll('[data-ou-tableaux]').forEach(b => b.onclick = ev => { ev.stopPropagation(); ev.preventDefault(); OU_OUVERT = !OU_OUVERT; h.classList.toggle('ou-ouvert', OU_OUVERT); });
        const pliFocus = document.getElementById('op-focus-pli');
        if (pliFocus) pliFocus.addEventListener('toggle', () => { FOCUS_OUVERT = pliFocus.open; });
        const redessiner = () => { const y = window.scrollY; rendre(DERNIERES); window.scrollTo(0, y); };
        h.querySelectorAll('[data-focus-g]').forEach(b => b.onclick = () => {
            const meme = FOCUS_GROUPE && FOCUS_GROUPE.t === b.dataset.focusT && FOCUS_GROUPE.g === b.dataset.focusG;
            FOCUS_GROUPE = meme ? null : { k: F.etape && ETAPE[F.etape] ? F.etape : 'adv', t: b.dataset.focusT, g: b.dataset.focusG }; redessiner(); });
        const retirer = document.getElementById('op-focus-retirer'); if (retirer) retirer.onclick = () => { FOCUS_GROUPE = null; redessiner(); };
        h.querySelectorAll('[data-vers-regles]').forEach(b => b.onclick = () => {
            const o = document.querySelector('[data-tab="regles"]'); if (o) o.click();
            setTimeout(() => { const d = document.querySelector('#v3-regles-corps details[data-regle="groupes"], #v3-regle-groupes');
                if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 400); });
        h.querySelectorAll('[data-lot]').forEach(b =>
            b.onclick = ev => { ev.stopPropagation(); const l = LOTS[+b.dataset.lot]; if (l) montrerLot(l); });
        h.querySelectorAll('[data-etape]').forEach(b =>
            b.onclick = () => { F.etape = b.dataset.etape; FOCUS_OUVERT = true; rendre(DERNIERES);
                const cible = document.getElementById('op-seg');
                if (cible && cible.scrollIntoView) cible.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        h.querySelectorAll('[data-focus]').forEach(b =>
            b.onclick = () => { F.etape = b.dataset.focus; rendre(DERNIERES); });
        h.querySelectorAll('[data-deplie]').forEach(b =>
            b.onclick = () => { const x = b.dataset.deplie; F.deplies[x] = !F.deplies[x]; rendre(DERNIERES); });
        const q = document.getElementById('op-q');
        if (q) { let t = null; q.oninput = () => { clearTimeout(t);
            t = setTimeout(() => { F.q = q.value; rendre(DERNIERES);
                const n = document.getElementById('op-q');
                if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 300); }; }
        ['op-hist-du', 'op-hist-au'].forEach(id => { const el = document.getElementById(id);
            if (el) el.onchange = () => { const du = document.getElementById('op-hist-du').value, au = document.getElementById('op-hist-au').value;
                if (!du || !au) return; HIST_DU = du <= au ? du : au; HIST_AU = du <= au ? au : du; const y = window.scrollY; rendre(DERNIERES); window.scrollTo(0, y); }; });
        h.querySelectorAll('[data-mvt]').forEach(b => b.onclick = ev => { ev.stopPropagation(); const a = b.dataset.mvt.split('|'); montrerMouvements(a[0], a[1], a[2]); });
        const hb = document.getElementById('op-hist');
        h.querySelectorAll('.op-lire-hist').forEach(b => b.onclick = () => { if (hb) { hb.scrollIntoView({ block: 'center' }); hb.click(); } });
        if (hb) hb.onclick = async () => {
            const mois = String(new Date().toISOString().slice(0, 7));
            histEtat = { s: 'run', msg: 'Lecture de l’historique Monday…' }; rendre(DERNIERES);
            try {
                await chargerHistorique(mois, msg => { histEtat = { s: 'run', msg };
                    const v = document.querySelector('#op-corps .op-vide'); if (v) v.textContent = msg; });
                histEtat = { s: 'ok', msg: '' };
            }
            catch (err) { histEtat = { s: 'error', msg: (err && err.message) || String(err) }; }
            rendre(DERNIERES);
        };
        h.querySelectorAll('[data-liste-filtre]').forEach(b => b.onclick = () => {
            LISTE_FILTRE = b.dataset.listeFiltre; const y = window.scrollY; rendre(DERNIERES); window.scrollTo(0, y); });
        // Exactement cinq lignes visibles, quelle que soit leur hauteur.
        const boite = h.querySelector('.op-defile');
        if (boite) { const tete = boite.querySelector('thead'), rangs = [...boite.querySelectorAll('tbody tr')].slice(0, 5);
            const haut = (tete ? tete.offsetHeight : 0) + rangs.reduce((t, r) => t + r.offsetHeight, 0);
            if (haut > 0) boite.style.maxHeight = (haut + 2) + 'px'; }
        const exl = document.getElementById('op-export-liste');
        if (exl) exl.onclick = () => exporter(LISTE_COURANTE.pr || [], LISTE_COURANTE.k,
            LISTE_COURANTE.nom === 'tout' ? '' : '-' + LISTE_COURANTE.nom);
        const ex = document.getElementById('op-export');
        if (ex) ex.onclick = () => exporter(pr || [], k);
    }

    // L'export donne TOUTES les lignes de l'étape, pas les trente affichées.
    function exporter(pr, k, suffixe) {
        const X = global.XLSX;
        if (!X) { U().toast && U().toast('SheetJS n’est pas chargé.'); return; }
        const lignes = pr.map(p => ({
            'Facture': p.f.numero, 'Client': p.f.client, 'Apprenant': p.f.apprenant || '',
            'Financement': p.f.financement || '', 'Tableau': p.f.board, 'Groupe': p.f.groupe,
            'Problématique': p.f.problematique || '',
            'Restant dû': p.m, 'Échéance': p.f.dateEcheance || p.f.dateEcheanceSource || '',
            'Jours de retard': p.r == null ? '' : p.r,
            'Dans l’étape depuis (j)': p.a == null ? '' : p.a,
            'Cible (j)': ETAPE[k].cible,
            'Paiement promis': p.f.promesse || '', 'Dernière relance': p.f.derniereRelance || '',
            'Propriétaire': p.f.proprietaire || '',
        }));
        const wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.json_to_sheet(lignes), ETAPE[k].n.slice(0, 30));
        X.writeFile(wb, 'operationnel-' + k + (suffixe || '') + '-' + new Date().toISOString().slice(0, 10) + '.xlsx');
    }

    function ouvrir(factures) { rendre(factures); }

    // ═════════ les réglages posés depuis l'onglet « Règles d'application » ═════════
    const CIBLES_ORIGINE = {}; CIRCUIT.forEach(e => { CIBLES_ORIGINE[e.k] = e.cible; });
    function appliquerReglages(r) {
        r = r || {};
        Object.keys(SURCHARGES).forEach(k => { delete SURCHARGES[k]; });
        Object.keys(r.groupes || {}).forEach(k => { SURCHARGES[k] = r.groupes[k]; });
        REGLES_VERSION++;
        CIRCUIT.forEach(e => { const v = r.cibles ? +r.cibles[e.k] : 0; e.cible = v > 0 ? v : CIBLES_ORIGINE[e.k]; });
        const c = r.controle || {};
        CONTROLE.proche = +c.proche > 0 ? +c.proche : 15;
        // Une facture sous contrôle n'est dans aucune étape : ce n'est plus un réglage, c'est la définition.
        CONTROLE.horsEtapes = true;
    }

    /** Les factures non réglées de chaque groupe Monday, pour l'onglet des règles. */
    function ouvertesParGroupe(factures) {
        const num = t => prefixe(t).split('.').slice(0, 2).join('.');
        const sortie = {};
        for (const f of (factures || [])) {
            if (f.paye || f.role === 'payees' || f.role === 'sellsy' || f.role === 'ignore') continue;
            if (/^avr/i.test(String(f.numero || ''))) continue;
            const t = tableauDe(f), g = groupeDe(f), k = (num(t) || t) + '|' + cleTitre(g);
            (sortie[k] = sortie[k] || { tableau: t, groupe: g, its: [] }).its.push(f);
        }
        return sortie;
    }
    const cleGroupe = (t, g) => ((prefixe(t).split('.').slice(0, 2).join('.')) || t) + '|' + cleTitre(g);
    const montrerFactures = (titre, its, note) => montrerLot({ titre, its: its || [], note: note || '', completer: false });

    global.LioraOperationnel = {
        ouvertesParGroupe, cleGroupe, montrerFactures, raisonEtape,
        appliquerReglages, categorieDuGroupe, estPropose, estTechnique, cleTitre,
        referentiel: REFERENTIEL, CONTROLE, CIBLES_ORIGINE,
        rendre, ouvrir, CIRCUIT, GROUPE_ETAPE, etapeDe, dernieres: () => DERNIERES,
        etat: () => ({ F, HIST, histEtat }),
    };
})(window);
