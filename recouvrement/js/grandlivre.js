/* ==========================================================
   Liora — Suivi Recouvrement
   grandlivre.js — Lecture d'un grand livre client lettré

     1. Reconnaissance des colonnes comptables
     2. Regroupement par lettrage (compte + lettre)
     3. Ce que chaque groupe dit de la facture : soldée,
        soldée par avoir, partiellement réglée, ouverte
     4. Lecture simple, pour un fichier « numéro + date »

   Un grand livre ne porte pas une ligne par facture mais une
   ligne par écriture : la facture au débit, le règlement au
   crédit, l'avoir au crédit lui aussi. Le règlement bancaire
   ne nomme jamais la facture — c'est la lettre de lettrage,
   au sein d'un même compte client, qui les rattache.

   Lire ce fichier ligne à ligne comme une liste de factures
   réglées revenait à déclarer encaissée toute facture qui y
   apparaît, y compris celles qui n'ont jamais été payées.
   ========================================================== */

(function (global) {
    'use strict';

    const R = global.LioraRules;

    /**
     * Le nom d'un dispositif tel que la balance l'écrit partout ailleurs.
     *
     * Les classements repris de l'ancien grand livre voyagent sous leur CLÉ de
     * référentiel — BTC_PERSO, OPCO_ALTERNANCE — parce que c'est ce que la
     * reprise produit. Imprimée telle quelle dans la colonne « Justificatif du
     * classement », cette clé ne se lit pas : 2 643 lignes affichaient
     * « BTC_PERSO » là où leur colonne « Type de financement » dit
     * « Financement personnel », et l'ancien grand livre, lui, écrit
     * « BTC-Perso ». Une valeur qui n'est pas une clé du référentiel est
     * rendue intacte : c'est alors la valeur lue, et elle fait foi.
     */
    function nomDuFinancement(v, rules) {
        const k = String(v == null ? '' : v);
        if (!k) return '';
        const r = (rules || []).find(x => x && x.key === k);
        return (r && r.label) || k;
    }
    const I = global.LioraIngest;

    // ──────────────────────────────────────────────
    //  1. Colonnes
    // ──────────────────────────────────────────────

    /**
     * Libellés des exports comptables courants (Pennylane, Sage, Cegid).
     *
     * L'ordre compte : le premier alias trouvé gagne, du plus explicite au plus
     * général. « Date » seul arrive en dernier — un grand livre porte plusieurs
     * dates, et celle de l'écriture n'est pas celle de l'échéance.
     */
    // ── QUAND LE GRAND LIVRE ARRIVE PAR L'API, IL PARLE ANGLAIS ──
    //
    // Un export Pennylane porte des en-têtes français ; la même donnée
    // demandée à son API porte des noms de champs anglais, mis à plat par
    // js/api.js — « ledger_account.number » devient « ledger account number ».
    // Les alias ci-dessous les reconnaissent.
    //
    // Ils sont écrits d'après la documentation, SANS avoir pu être confrontés
    // au service : il n'est pas joignable depuis l'endroit où ce code a été
    // écrit. Un alias qui ne correspond à rien ne coûte rien — il n'est
    // consulté que si aucun nom français n'a été trouvé — mais un champ
    // réellement nommé autrement passera à côté. C'est pourquoi le bouton
    // « Tester » de l'onglet Données rend la liste exacte des colonnes et dit
    // lesquelles il a su rapprocher : cette liste est ce qui permettra de
    // remplacer ces suppositions par les vrais noms.
    const COLONNES = {
        compte:       ['n de compte', 'numero de compte', 'compte', 'compte general', 'compte tiers',
                       'ledger account number', 'account number', 'ledger account id'],
        // « 4110600400000 - Clients - Alma » : le numéro de compte entier, que
        // la colonne dédiée perd parfois en notation scientifique.
        concat:       ['concat', 'compte et libelle', 'cle compte'],
        libelleCompte:['libelle de compte', 'intitule du compte', 'libelle compte'],
        lettrage:     ['let', 'lettrage', 'lettre', 'code lettrage', 'let ', 'rapprochement',
                       'lettering', 'matching code', 'reconciliation code'],
        journal:      ['journal', 'code journal', 'jrnl', 'journal code', 'journal label'],
        date:         ['date d ecriture', 'date ecriture', 'date de piece', 'date piece', 'date'],
        numero:       ['n de facture', 'numero de facture', 'numero facture', 'n facture',
                       'n de piece', 'numero de piece', 'piece', 'reference',
                       'invoice number', 'document number', 'invoice reference'],
        // Le classeur de trésorerie porte une colonne où le numéro a déjà été
        // extrait du libellé de ligne : sur l'extrait de septembre elle est
        // remplie sur 10 599 lignes, contre 3 435 pour la colonne « N° de
        // facture ». C'est là que vivent les numéros Zoho — FA-, DV-, CN- —
        // que la colonne dédiée ne porte pas.
        numeroExtrait: ['numero de facture zoho extrait du libelle de ligne',
                        'numero de facture zoho extrait', 'numero extrait du libelle',
                        'numero de facture extrait'],
        // Le libellé de ligne porte souvent le numéro de facture que la colonne
        // dédiée laisse vide : sur un extrait réel, il en révèle 5 862 de plus
        // que les 3 756 déjà nommées, soit deux fois et demie plus. Il se
        // réclame AVANT le libellé de pièce, et celui-ci ne le réclame plus :
        // un fichier qui ne porte qu'une colonne « Libellé de ligne » la
        // voyait partir au libellé de pièce, d'où les dates ne se lisent pas.
        // La colonne existait, la date était dedans, et la ligne ressortait
        // datée de son enregistrement.
        libelleLigne: ['libelle de ligne', 'libelle ligne', 'detail', 'libelle ecriture',
                       'label', 'line label', 'description'],
        // Le libellé de PIÈCE est celui de l'écriture entière. On n'y lit
        // jamais de date — « que ds libéllé de ligne », 20/10/2026 — mais il
        // nomme la nature de l'écriture, report à nouveau compris.
        libelle:      ['libelle de piece', 'libelle piece', 'libelle', 'intitule'],
        debit:        ['debit', 'montant debit', 'debit eur'],
        credit:       ['credit', 'montant credit', 'credit eur'],
        solde:        ['solde', 'solde progressif'],
        tiers:        ['tiers', 'nom du tiers', 'client', 'raison sociale',
                       'third party name', 'customer name', 'supplier name'],
        dateEcheance: ['date d echeance', 'date echeance', 'echeance', 'due date', 'deadline'],
        // Cette colonne ne figure que dans VOTRE balance travaillée : elle sert
        // à reconnaître votre feuille d'un export Pennylane brut.
        echeanceRecalculee: ['date d echeance recalculee', 'date echeance recalculee'],
        // La date à laquelle l'écriture est entrée en comptabilité. Dernier
        // recours pour dater une créance, et DERNIER depuis le 22/10/2026 :
        // entre le libellé et elle s'est intercalée la colonne « Date », la
        // date de l'écriture. Elle ne sert plus que si ni le libellé ni la
        // colonne « Date » ne donnent rien.
        dateEnregistrement: ['date d enregistrement', 'date enregistrement',
                             'date de saisie', 'date de creation'],
        // L'identifiant du tiers est plus stable que le numéro de compte pour
        // reconnaître un client d'un extrait à l'autre.
        identifiantTiers: ['identifiant du tiers', 'id tiers', 'identifiant tiers', 'code tiers',
                           'third party id', 'customer id', 'supplier id'],
        // Le SIREN dit qu'un tiers est une entreprise immatriculée. Il ne dit
        // pas l'inverse — il n'est renseigné que sur un compte sur cinq — mais
        // là où il est présent, il vaut certitude.
        siren: ['siren', 'siret', 'n siren', 'numero siren'],
        // Un extrait déjà qualifié porte sa propre réponse : la sous-catégorie
        // est le financement, plus fine que le type de client — « B2C » couvre
        // aussi bien BTC-Perso que CPF, Transition Pro, AIF ou Agefiph.
        sousCategorie: ['type de financement', 'sous categorie de type de client',
                        'sous categorie type de client',
                        'sous categorie', 'sous type de facture', 'sous type'],
        typeClient:   ['type de client', 'type client', 'typologie client'],

        // ── Les dates que porte la facturation, reprises dans l'extrait ──
        // Sans elles, l'échéance se calculait sur la date comptable : sur
        // l'extrait de septembre, 3 402 lignes portent leurs dates de
        // formation et n'en profitaient pas.
        dateDebutFormation: ['date de debut de formation', 'date debut de formation',
                             'debut de formation', 'date debut formation'],
        dateFinFormation:   ['date de fin de formation', 'date fin de formation',
                             'fin de formation', 'date fin formation'],
        // Le fichier porte deux colonnes « Date de facture » : la première est
        // la date comptable, la seconde celle de la facturation.
        dateFactureFacturation: ['date de facture 1', 'date de la facture', 'date facture sellsy'],
        mandatEtat: ['mandat gocardless etat du mandat', 'etat du mandat'],
        mandatPaid: ['mandat gocardless montant paid', 'montant paid'],

        // ── L'ancien grand livre, déjà classé à la main ──
        // Trois recherches, dans l'ordre de vos formules : par numéro de
        // facture, puis par identifiant du tiers, puis par numéro de compte.
        // La sous-catégorie est lue avant le type : elle est plus fine.
        ancienSousParNumero: ['sous type de facture colonne z'],
        ancienTypeParNumero: ['type de facture colonne z'],
        ancienSousParTiers:  ['sous categorie de type de client depuis identifiant du tiers'],
        ancienTypeParTiers:  ['type de client depuis identifiant du tiers'],
        ancienSousParCompte: ['sous categorie type de client depuis ancien gd livre'],
        ancienTypeParCompte: ['type de client depuis ancien gd livre'],

        // ── Les colonnes que l'application n'exploite pas, mais que l'export
        //    doit rendre : votre grand livre doit se relire tel quel.
        numeroPiece:  ['n de piece', 'numero de piece'],
        auteur:       ['auteur'],
        categories:   ['categories analytiques', 'categorie analytique'],
        balance:      ['balance'],
        devise:       ['devise'],
        tauxChange:   ['taux de change'],
        debitDevise:  ['debit en devise d origine', 'debit en devise'],
        creditDevise: ['credit en devise d origine', 'credit en devise'],
        tauxTva:      ['taux d attribution tva', 'taux de tva'],
        nbJoursEchus: ['jours de retard', 'nb jours echus'],
        avoirApparente: ['n de l avoir apparente', 'numero de l avoir apparente'],
        commentaire:  ['commentaire'],
        statutSellsy: ['statut sellsy'],
        facturePosterieure: ['date de facture posterieur a date de fin de formation'],
    };

    /** Une valeur de tableur qui ne dit rien : vide, #N/A, tiret. */
    function utile(v) {
        const t = String(v == null ? '' : v).trim();
        if (!t || t === '-' || t === '—') return '';
        return /^#[A-Z/]+[!?]?$/i.test(t) ? '' : t;
    }

    function trouver(entetes, alias) {
        const normalises = entetes.map(h => ({ h, n: R.norm(h) }));
        for (const cible of alias.map(a => R.norm(a))) {
            const exact = normalises.find(x => x.n === cible);
            if (exact) return exact.h;
        }
        for (const cible of alias.map(a => R.norm(a))) {
            const partiel = normalises.find(x => x.n.includes(cible));
            if (partiel) return partiel.h;
        }
        return null;
    }

    function detecterColonnes(entetes) {
        const mapping = {}, pris = new Set();
        for (const [champ, alias] of Object.entries(COLONNES)) {
            const libres = entetes.filter(h => !pris.has(h));
            const col = trouver(libres, alias);
            if (col) { mapping[champ] = col; pris.add(col); }
        }
        return mapping;
    }

    /**
     * Le fichier est-il un grand livre comptable, ou une simple liste de
     * factures réglées ?
     *
     * Le lettrage et les colonnes débit/crédit font la différence : sans eux,
     * il n'y a rien à regrouper et la lecture simple suffit.
     */
    function estComptable(mapping) {
        return !!(mapping.lettrage && (mapping.debit || mapping.credit));
    }

    // ──────────────────────────────────────────────
    //  2. Nature d'une écriture
    // ──────────────────────────────────────────────

    /**
     * La date que porte le libellé d'une écriture.
     *
     * Pennylane préfixe très souvent son libellé de ligne par la date de la
     * pièce : « 2025-06-24 – Charge: = Receipt: 1199-3270 (txn_…) – G9VK083OKQ »,
     * « 2024-07-31 – Facture 2B INNOVATION - FACT-2407-04923 ». Sur l'extrait
     * de septembre, 71 % des lignes en portent une. Quand la colonne de date
     * est absente ou vide — un export brut n'a pas toujours de « Date de
     * facture » — c'est la seule date disponible, et sans elle la créance
     * n'est pas vieillissable.
     *
     * La dernière date du texte est retenue, comme dans le classeur — la
     * dernière date RECEVABLE, précisément. Un libellé porte parfois, après sa
     * date utile, une suite de chiffres qui ressemble à une date sans en être
     * une ; ne garder que la dernière chaîne captée faisait alors tomber la
     * lecture à vide et perdait la date valide qui la précédait.
     */
    const DATE_DANS_TEXTE = /(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})/g;
    function dateDepuisTexte(txt) {
        const t = String(txt == null ? '' : txt);
        if (!t) return null;
        DATE_DANS_TEXTE.lastIndex = 0;
        let m, derniere = null;
        while ((m = DATE_DANS_TEXTE.exec(t)) !== null) {
            const d = R.parseDate(m[1]);
            if (d) derniere = d;
        }
        return derniere;
    }

    // Le journal où sont passées les factures de vente. Une écriture au débit
    // qui en vient est une facture, même si son numéro a dû être lu au libellé.
    const JOURNAL_VENTE = /^(vt|ve|vte|vent)/i;
    // Une facture peut aussi entrer par un report à nouveau : les 1 528
    // factures Zoho de l'extrait de septembre y arrivent toutes, en débit,
    // journal AN. Un débit passé en banque, lui, n'est jamais une facture —
    // c'est un rejet de prélèvement, et le prendre pour une facture créait un
    // second exemplaire de la vraie, avec l'échéance du rejet.
    const JOURNAL_FACTURE = /^(vt|ve|vte|vent|an)/i;

    // Les mêmes préfixes que MOTIFS_NUMERO : « FCAT-2312-00417 » n'était
    // reconnu nulle part, l'écriture était perdue, et sa créance se retrouvait
    // sans numéro, sans montant et sans date — donc vieillie en « Non échu ».
    // « DV » est une forme de numéro Zoho — leur table en compte 1 901, et ce
    // sont bien des factures. Un chiffre est exigé après le préfixe pour qu'un
    // mot commençant par ces lettres ne passe pas pour un numéro.
    // « FCT-FILIZ-DST-2025-276 » : un dispositif s'intercale entre le préfixe
    // et l'année. Sans cette forme, les 410 écritures Filiz de l'extrait de
    // septembre n'étaient pas reconnues comme des factures — elles passaient en
    // « autre écriture », donc hors de la balance et hors du classement.
    // La forme Filiz s'écrit « FCT-FILIZ-DST-2025-276 », mais aussi
    // « FACT-FILIZ-DST-2025-969 » : le libellé d'un virement de La Poste la
    // porte ainsi, et le numéro n'était pas repris.
    const EST_FACTURE = /^(fact|fcat|fct|fa|dv)[-_ ]?\d|^(?:fct|fact)(?:[-_][a-z]{2,8}){1,3}[-_]\d/i;
    // « CN » — credit note — est la forme des avoirs chez Zoho : la balance de
    // septembre en compte 89. Sans elle, ils passaient pour des règlements et
    // faisaient entrer de l'argent qui n'est jamais rentré.
    // Et l'avoir Filiz s'écrit « AV-FILIZ-DST-2026-713 » : trente écritures du
    // grand livre le portent, qui n'étaient ni facture ni avoir.
    const EST_AVOIR = /^(avr|av|avo|cn)[-_ ]?\d|^(?:avr?|avo)(?:[-_][a-z]{2,8}){1,3}[-_]\d/i;

    /**
     * Formes de numéro réellement émises chez Liora.
     *
     * Les motifs sont bornés — quatre chiffres d'année-mois, puis le rang — pour
     * ne pas happer ce qui suit : sans bornes, un libellé de virement collait
     * l'identifiant de la transaction au numéro et le rendait inutilisable.
     */
    const MOTIFS_NUMERO = [
        /\bFACT[-_ ]?\d{4}[-_ ]?\d{4,6}\b/ig,               // FACT-2407-04923
        // Le préfixe varie — FCT, FACT, AV, AVR, FA — mais la forme est la
        // même : un dispositif, puis l'année, puis le rang.
        /\b(?:FACT|FCT|AVR|AV|FA)(?:[-_][A-Z]{2,8}){1,3}[-_]\d{4}[-_]\d{1,6}\b/ig, // FCT-FILIZ-DST-2025-276
        /\bAVR[-_ ]?\d{4}[-_ ]?\d{4,6}\b/ig,                // AVR-2512-02297
        /\bFCAT[-_ ]?\d{4}[-_ ]?\d{4,6}\b/ig,
        /\bFA[-_ ]?\d{3,4}[-_ ]?\d{3,6}\b/ig,               // FA-880-0097
        // Les formes de Zoho, relevées sur sa table : un préfixe de dispositif
        // au milieu du numéro, une suite de chiffres longue, et les « DV ».
        /\bFA[-_ ][A-Z]{2,6}[-_ ]\d{4,9}\b/ig,             // FA-POEI-123456
        /\bFA[-_ ]?\d{7,13}(?:[-_]\d{1,3})?\b/ig,          // FA-09051502108
        /\bDV[-_ ]?\d{4,9}(?:[-_]\d{1,3})?\b/ig,           // DV-005370
        /\bCN[-_ ]?\d{4,8}\b/ig,                           // CN-00750, l'avoir de Zoho
    ];

    /**
     * Retrouve un numéro de facture dans un texte libre.
     *
     * Le règlement bancaire ne remplit pas la colonne « N° de facture », mais
     * son libellé cite très souvent la facture qu'il paie — « /RNF ALMA … 
     * FACT-2504-09118 ». Sans cette lecture, deux écritures sur trois restaient
     * anonymes et ne pouvaient ni solder une facture ni être classées.
     *
     * @param {string} txt
     * @param {Set<string>} [connus]  clés des numéros existants. Fournies, un
     *   candidat reconnu l'emporte sur un candidat seulement plausible.
     */
    function candidatsNumero(txt) {
        const s = String(txt == null ? '' : txt).toUpperCase();
        if (!s) return [];
        const trouves = [];
        for (const re of MOTIFS_NUMERO) {
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(s)) !== null) trouves.push({ pos: m.index, val: m[0].trim() });
        }
        // Dans l'ordre du texte, et non dans l'ordre des motifs : « AVOIR
        // AVR-2512-02297 ANNULATION FACT-2504-09118 » nomme d'abord l'avoir,
        // et c'est l'avoir qui est l'identité de cette écriture.
        trouves.sort((a, b) => a.pos - b.pos);
        const vus = new Set();
        return trouves.filter(t => (vus.has(t.val) ? false : vus.add(t.val))).map(t => t.val);
    }

    function numeroDepuisTexte(txt, connus, prefere) {
        const candidats = candidatsNumero(txt);
        if (!candidats.length) return '';
        // Une préférence explicite passe avant tout : sur une écriture au
        // crédit, un numéro d'avoir dit ce qu'est la ligne, alors que le numéro
        // de facture ne dit que ce qu'elle vise.
        if (prefere) { const p = candidats.find(prefere); if (p) return p; }
        if (connus && connus.size) {
            for (const c of candidats) if (connus.has(I.factureKey(c))) return c;
        }
        return candidats[0];
    }

    /**
     * La lettre de lettrage, débarrassée des flèches d'état de Pennylane.
     *
     * La casse est conservée : Pennylane émet aussi bien « a » que « A », et ce
     * sont deux codes différents. Les confondre fusionnerait deux lettrages
     * sans rapport, dont les débits et crédits s'équilibreraient par accident.
     */
    function lettreDe(valeur) {
        return String(valeur == null ? '' : valeur).replace(/[^A-Za-z0-9]/g, '').trim();
    }

    /**
     * Clé du pool non lettré d'un compte.
     *
     * Une écriture sans lettre n'est rattachée à aucune facture en particulier,
     * mais elle pèse bel et bien sur le compte : c'est même toute la matière
     * d'un extrait « non lettré », où les créances vivantes n'ont par
     * définition pas encore été rapprochées. Les écarter, comme le faisait la
     * première version, revenait à ne rien trouver dans le fichier fait pour
     * les montrer. Elles sont donc regroupées par compte — le solde non lettré
     * du client, au sens comptable.
     */
    const POOL_NON_LETTRE = '(non lettré)';

    /**
     * L'échéance que donne le repli : sa base, plus le délai que la nature de
     * la ligne commande.
     *
     * Quatre endroits la calculaient chacun de leur côté, et trois d'entre eux
     * prenaient la base pour l'échéance. Depuis que le repli porte un délai —
     * « pour les factures colonne D + 30 jours », 22/10/2026 — ils se seraient
     * contredits de trente jours sans rien signaler.
     */
    function echeanceDuRepli(o) {
        const d = o && o.dateEcheanceRepli;
        return d ? R.addDays(d, (o && o.echeance1Jours) || 0) : null;
    }

    /**
     * Le nom de la date qui a servi, pour les phrases publiées.
     *
     * « Si tu as pris la date d'enregistrement, cite celle-ci », 21/10/2026.
     * Une écriture tient sa date de sa colonne « Date », à défaut de la
     * dernière date lue dans son libellé, à défaut de sa date
     * d'enregistrement : la phrase dit laquelle des trois.
     */
    function nomDeLaDate(source) {
        if (source === 'enregistrement') return 'à sa date d’enregistrement';
        if (source === 'libellé') return 'à la dernière date de son libellé';
        return 'à sa date d’écriture';
    }

    // Une écriture sans lettre est rangée dans un lot fictif, propre à son
    // compte, dont la clé est POOL_NON_LETTRE. Dire alors « hérité de la
    // facture du même lettrage » affirme un rapprochement comptable qui n'a
    // pas eu lieu : 5 504 lignes sur 6 444 le disaient en face d'une colonne
    // « Let. » qui annonce « (non lettré) » et les dément. Deux libellés donc,
    // selon que le lot est un vrai lettrage ou le pool d'un compte.
    const HERITE_LETTRAGE = 'Hérité de la facture du même lettrage';
    const HERITE_POOL = 'Hérité d’une facture non lettrée du même compte';
    const HERITES = [HERITE_LETTRAGE, HERITE_POOL];

    /**
     * Valeur en texte, sans notation scientifique.
     *
     * Un identifiant lu en nombre — numéro de compte, identifiant de tiers —
     * doit garder tous ses chiffres. String() d'un entier le fait ; le format
     * d'affichage de la cellule, non.
     */
    function texteBrut(v) {
        if (v == null) return '';
        if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
        return String(v).trim();
    }

    /**
     * Un numéro de compte qu'un tableur a réduit à sa notation scientifique.
     *
     * « 4.1106E+12 » n'est plus un numéro de compte : c'est le même texte pour
     * tous les comptes qui commencent pareil — huit mille lignes de l'extrait
     * de septembre s'y confondent. La colonne « Concat » du même fichier porte
     * la valeur entière, « 4110600400000 - Clients - Alma » : c'est elle qui
     * fait foi quand le numéro est devenu illisible.
     */
    const SCIENTIFIQUE = /^-?\d(?:[.,]\d+)?[eE][+-]?\d+$/;
    function compteRepare(brut, concat) {
        if (!SCIENTIFIQUE.test(brut)) return brut;
        const tete = String(concat == null ? '' : concat).split(/\s+-\s+/)[0].trim();
        return /^[0-9A-Za-z]{4,}$/.test(tete) ? tete : brut;
    }

    function nombre(valeur) {
        const v = I.parseMontant(valeur);
        return v == null ? 0 : v;
    }

    // ──────────────────────────────────────────────
    //  3. Lecture comptable
    // ──────────────────────────────────────────────

    // LE DÉLAI DU REPLI D'ÉCHÉANCE.
    //
    // « Pour les paiements et avoir colonne D, pour les factures colonne D
    // + 30 jours », 22/10/2026. Trente jours ne s'ajoutent qu'à une facture,
    // et qu'au repli : un paiement et un avoir sont exigibles le jour où ils
    // sont passés.
    const REPLI_FACTURE_JOURS = 30;

    const TOLERANCE = 0.01;   // euros — un solde nul à un centime près l'est

    /**
     * Regroupe les écritures par lettrage et en déduit le sort de chaque
     * facture.
     *
     * Un groupe de lettrage, c'est un compte client et une lettre : la facture
     * et ce qui l'a soldée. Le groupe est soldé quand ses débits égalent ses
     * crédits — la définition comptable, valable que le fichier contienne ou
     * non les écritures non lettrées.
     *
     * Trois issues, qui n'ont pas le même sens en recouvrement :
     * — soldée par un règlement : l'argent est rentré ;
     * — soldée par un avoir : la créance a été annulée, rien n'est rentré,
     *   et il n'y a plus rien à relancer ;
     * — partiellement réglée : le groupe ne se solde pas, il reste dû.
     */
    /**
     * Ce que le libellé d'une écriture dit du prélèvement GoCardless.
     *
     * Pennylane recopie dans le libellé de ligne la référence du prélèvement
     * telle que GoCardless la fournit :
     *
     *   « Nadia … FACT-2504-09170 MD003RX8BFJW25 payment_paid_out DSTTRAINING-JRGX2Z »
     *
     * Trois informations y sont, que le classeur de trésorerie va chercher
     * dans un export séparé : l'identifiant du mandat — c'est la colonne AT,
     * « le client est-il prélevé ? » —, le sort du prélèvement — c'est le
     * filtre « paid_out » de la colonne AS —, et la référence du versement,
     * qui relie l'écriture au virement réellement reçu en banque.
     *
     * Les lire ici évite de dépendre d'un export GoCardless : le grand livre
     * les porte déjà, et il fait foi.
     */
    const MANDAT_GCL = /\bMD[0-9A-Z]{8,}\b/;
    const STATUT_GCL = /\bpayment_(paid_out|failed|charged_back|cancelled|confirmed|submitted|pending_submission)\b/i;
    const VERSEMENT_GCL = /\b([A-Z][A-Z0-9]{3,}-[A-Z0-9]{5,})\b/;

    function tracesGocardless(texte) {
        const t = String(texte || '');
        if (!t) return null;
        const m = MANDAT_GCL.exec(t);
        const st = STATUT_GCL.exec(t);
        if (!m && !st) return null;
        // La référence du versement n'a de sens qu'accompagnée du reste :
        // seule, la forme « XXXX-YYYYY » attraperait n'importe quel numéro
        // de facture.
        const v = VERSEMENT_GCL.exec(t.replace(MANDAT_GCL, ' '));
        return {
            mandat: m ? m[0] : '',
            statut: st ? st[1].toLowerCase() : '',
            versement: v ? v[1] : '',
        };
    }

    function lireComptable(rows, mapping, opts) {
        const o = opts || {};
        const connus = o.numerosConnus;
        const col = (r, champ) => (mapping[champ] ? r[mapping[champ]] : '');

        const sansColonneNumero = !mapping.numero;
        // Votre balance déjà travaillée porte la colonne « Date d'échéance
        // recalculée » ; un export Pennylane brut, non. C'est à cela qu'on
        // reconnaît lequel des deux on lit — et donc si la colonne « Date
        // d'échéance » est votre AA ou celle de Pennylane.
        const saBalance = !!mapping.echeanceRecalculee;
        const groupes = new Map();
        // Les colonnes AO, AP et AQ du classeur sont renseignées ligne à ligne
        // par recherche du numéro de facture : la même facture les porte sur
        // son écriture de vente comme sur ses règlements. 2 566 des 3 402
        // lignes datées sont des règlements — sans cette table, les dates de la
        // facture restaient sur des lignes qui ne sont pas elle.
        const datesParNumero = new Map();
        // Ce que le grand livre sait des prélèvements, compte client par
        // compte client : les mandats vus, ce qui est réellement sorti en
        // « paid_out », et les rejets. C'est la matière des colonnes AT et AS
        // du classeur, mais prise à la source comptable.
        const prelevements = new Map();
        // Ce que la balance déposée sait classer, par tiers et par compte.
        const apprisTiers = new Map();
        const apprisComptes = new Map();
        let ignorees = 0, numerosExtraits = 0;
        for (const r of rows) {
            const lettre = lettreDe(col(r, 'lettrage'));
            // Un numéro de compte lu en nombre doit revenir en texte sans
            // notation scientifique : String(4110600400000) le fait, mais pas
            // le format d'affichage de la cellule.
            const compte = compteRepare(texteBrut(col(r, 'compte')), col(r, 'concat'));
            const debit = nombre(col(r, 'debit'));
            const credit = nombre(col(r, 'credit'));
            // Un report à nouveau porte la date d'ouverture de l'exercice, pas
            // celle de la facture : « Report à nouveau », journal AN, date
            // 01/07/2025, alors que le libellé dit « 2024-07-31 – Facture … ».
            // Prendre la colonne rajeunirait la créance d'un exercice entier et
            // la sortirait des tranches anciennes. Sur ces lignes, le libellé
            // fait foi ; partout ailleurs il ne sert que de secours.
            //
            // Et la date se lit dans le LIBELLÉ DE LIGNE, jamais dans le
            // libellé de pièce : « des dates ds libéllé de piece ne doivent pas
            // être prisent, que ds libéllé de ligne », 20/10/2026. Le libellé
            // de pièce est celui de l'écriture entière — « Facture X du … » —
            // et il datait des lignes qui ne sont pas cette facture-là.
            const dateTexte = dateDepuisTexte(col(r, 'libelleLigne'));
            const aNouveau = /^an/i.test(String(col(r, 'journal') || '').trim())
                || /report a nouveau|a nouveaux?/.test(R.norm(col(r, 'libelle')));
            const date = (aNouveau && dateTexte) ? dateTexte
                : (R.parseDate(col(r, 'date')) || dateTexte
                   || R.parseDate(col(r, 'dateEnregistrement')));
            // D'OÙ VIENT CETTE DATE. « Si tu as pris la date d'enregistrement,
            // cite celle-ci », 21/10/2026 : une phrase qui dit « daté de sa
            // propre date » ne dit rien, puisque la date d'une écriture peut
            // venir de trois endroits. Celui qui a servi est noté ici, et les
            // motifs le nomment.
            const dateSource = !date ? ''
                : ((aNouveau && dateTexte) ? 'libellé'
                   : (R.parseDate(col(r, 'date')) ? 'écriture'
                      : (dateTexte ? 'libellé' : 'enregistrement')));

            // Le numéro porté par sa colonne d'abord ; à défaut, celui que cite
            // le libellé — c'est ainsi que se rattache un règlement bancaire.
            // Un numéro peut arriver préfixé — « # DV-002048 » — d'une saisie ou
            // d'un export. La ponctuation de tête n'appartient pas au numéro.
            const propre = v => texteBrut(v).replace(/^[#\s.:;,-]+/, '');
            let numero = propre(col(r, 'numero'));
            let numeroExtrait = false;
            let numeroAbime = '';
            // La colonne où le classeur a déjà fait le travail : elle porte les
            // numéros Zoho que la colonne dédiée laisse vides. Le numéro y est
            // extrait du libellé de ligne — c'est le nom même de la colonne —
            // donc il reste un numéro *cité*, pas un numéro d'écriture : un
            // rejet de prélèvement passé en banque cite la facture qu'il
            // rejette sans en être une. Le garde-fou du journal s'applique
            // donc, et laisse passer les ventes et les reports à nouveau, par
            // où arrivent les 1 528 factures Zoho de l'extrait.
            if (!numero) {
                const dejaExtrait = propre(col(r, 'numeroExtrait'));
                if (dejaExtrait) { numero = dejaExtrait; numeroExtrait = true; numerosExtraits++; }
            }
            if (!numero) {
                // Au crédit, l'avoir cité l'emporte sur la facture citée :
                // « AVOIR AVR-… ANNULATION FACT-… » est un avoir, pas un
                // règlement de la facture qu'il annule.
                const prefere = (credit > 0 && !debit) ? (c => EST_AVOIR.test(c)) : null;
                numero = numeroDepuisTexte(col(r, 'libelleLigne'), connus, prefere)
                    || numeroDepuisTexte(col(r, 'libelle'), connus, prefere);
                if (numero) { numeroExtrait = true; numerosExtraits++; }
            }

            // Un numéro abîmé désigne la facture qu'il voulait nommer. La table
            // est construite par l'assemblage, qui seul connaît la facturation,
            // et elle ne contient que des réparations sans ambiguïté : zéros de
            // tête d'un bloc de chiffres, ou orthographe du préfixe à chiffres
            // identiques. Le libellé d'origine reste sur la ligne : la graphie
            // abîmée se relit, la facture est retrouvée.
            if (numero && o.reparations && o.reparations.size) {
                const vrai = o.reparations.get(I.factureKey(numero));
                if (vrai && vrai !== numero) { numeroAbime = numero; numero = vrai; }
            }

            // Qualification déjà portée par le fichier : la sous-catégorie est
            // le financement, le type de client ne l'est qu'à défaut.
            const qualif = String(col(r, 'sousCategorie') || '').trim()
                || String(col(r, 'typeClient') || '').trim();

            // Ce qu'une balance déjà classée apprend, ligne par ligne.
            //
            // Le référentiel ne retenait que les factures, par leur numéro. Or
            // sur une balance réelle, quatre lignes sur dix n'en ont pas :
            // règlements non lettrés, avoirs, soldes de compte. Leur
            // classement se perdait, et il fallait le refaire à chaque extrait.
            // Le compte client et l'identifiant du tiers, eux, ne bougent pas
            // d'un arrêté à l'autre : ce sont les clés qui les rattrapent.
            if (qualif) {
                const idT = String(col(r, 'identifiantTiers') || '').trim();
                if (idT) {
                    let m = apprisTiers.get(idT);
                    if (!m) { m = new Map(); apprisTiers.set(idT, m); }
                    m.set(qualif, (m.get(qualif) || 0) + 1);
                }
                if (compte) {
                    let m = apprisComptes.get(compte);
                    if (!m) { m = new Map(); apprisComptes.set(compte, m); }
                    m.set(qualif, (m.get(qualif) || 0) + 1);
                }
            }

            // Sans compte, l'écriture n'appartient à personne : rien à en tirer.
            // Sans lettre, en revanche, elle rejoint le pool non lettré de son
            // compte — c'est là que vivent les créances non encore rapprochées.
            if (!compte) { ignorees++; continue; }
            const groupe = lettre || POOL_NON_LETTRE;

            const cle = compte + '|' + groupe;
            let g = groupes.get(cle);
            if (!g) {
                g = { cle, compte, lettre: groupe, nonLettre: !lettre,
                      tiers: '', siren: '', debit: 0, credit: 0,
                      factures: [], avoirs: [], reglements: [], autres: [] };
                groupes.set(cle, g);
            }
            if (!g.tiers) g.tiers = String(col(r, 'tiers') || col(r, 'libelleCompte') || '').trim();
            if (!g.identifiantTiers) g.identifiantTiers = texteBrut(col(r, 'identifiantTiers'));
            if (!g.siren) g.siren = texteBrut(col(r, 'siren'));
            if (!g.qualif && qualif) g.qualif = qualif;
            g.debit += debit;
            g.credit += credit;

            // Avant tout regroupement : ce que cette ligne sait des dates de sa
            // facture, mis en commun pour toutes les lignes du même numéro.
            const cleNum = numero ? I.factureKey(numero) : null;
            if (cleNum) {
                const dDeb = R.parseDate(utile(col(r, 'dateDebutFormation')));
                const dFin = R.parseDate(utile(col(r, 'dateFinFormation')));
                const dFac = R.parseDate(utile(col(r, 'dateFactureFacturation')));
                if (dDeb || dFin || dFac) {
                    const e = datesParNumero.get(cleNum) || {};
                    if (dDeb && !e.debut) e.debut = dDeb;
                    if (dFin && !e.fin) e.fin = dFin;
                    if (dFac && !e.facture) e.facture = dFac;
                    datesParNumero.set(cleNum, e);
                }
            }

            const journal = String(col(r, 'journal') || '').trim();
            // Ce que l'ancien grand livre, déjà classé à la main, dit de cette
            // écriture : par numéro de facture d'abord, puis par identifiant du
            // tiers, puis par numéro de compte — l'ordre de vos formules. La
            // sous-catégorie prime sur le type : « B2C » ne dit pas si c'est du
            // CPF, de l'AIF ou du financement personnel.
            //
            // Les six valeurs sont gardées une à une, en plus de la fusion :
            // « B2C » et « CPF » ne disent pas la même chose, et un auditeur
            // qui refait votre raisonnement doit voir les deux. La fusion sert
            // au classement, le détail à la justification.
            const ancien = {
                numero: utile(col(r, 'ancienSousParNumero')) || utile(col(r, 'ancienTypeParNumero')),
                tiers:  utile(col(r, 'ancienSousParTiers'))  || utile(col(r, 'ancienTypeParTiers')),
                compte: utile(col(r, 'ancienSousParCompte')) || utile(col(r, 'ancienTypeParCompte')),
                numeroType: utile(col(r, 'ancienTypeParNumero')),
                numeroSousType: utile(col(r, 'ancienSousParNumero')),
                tiersType: utile(col(r, 'ancienTypeParTiers')),
                tiersSousType: utile(col(r, 'ancienSousParTiers')),
                compteType: utile(col(r, 'ancienTypeParCompte')),
                compteSousType: utile(col(r, 'ancienSousParCompte')),
            };
            // Tout ce que la ligne porte et que l'application n'utilise pas :
            // conservé tel quel pour que l'export rende votre fichier entier.
            const brut = {
                numeroPiece: texteBrut(col(r, 'numeroPiece')),
                libellePiece: String(col(r, 'libelle') || '').trim(),
                libelleLigne: String(col(r, 'libelleLigne') || '').trim(),
                dateEnregistrement: R.parseDate(col(r, 'dateEnregistrement')),
                auteur: String(col(r, 'auteur') || '').trim(),
                categories: String(col(r, 'categories') || '').trim(),
                balance: utile(col(r, 'balance')),
                devise: String(col(r, 'devise') || '').trim(),
                tauxChange: utile(col(r, 'tauxChange')),
                debitDevise: utile(col(r, 'debitDevise')),
                creditDevise: utile(col(r, 'creditDevise')),
                mandatEtat: utile(col(r, 'mandatEtat')),
                tauxTva: utile(col(r, 'tauxTva')),
                nbJoursEchus: utile(col(r, 'nbJoursEchus')),
                avoirApparente: utile(col(r, 'avoirApparente')),
                commentaire: String(col(r, 'commentaire') || '').trim(),
                statutSellsy: utile(col(r, 'statutSellsy')),
                facturePosterieure: utile(col(r, 'facturePosterieure')),
                mandatPaid: utile(col(r, 'mandatPaid')),
                typeClientFichier: String(col(r, 'typeClient') || '').trim(),
                sousCategorieFichier: String(col(r, 'sousCategorie') || '').trim(),
                numeroZoho: texteBrut(col(r, 'numeroExtrait')),
                // La date de l'écriture — la colonne E. Elle était perdue dès
                // qu'une date de facturation existait : « dateFacture » prend
                // alors la seconde, et la première ne figurait plus nulle part.
                dateComptable: date || null,
            };
            // Les traces GoCardless que porte le libellé : mandat, sort du
            // prélèvement, référence du versement reçu en banque.
            const gcl = tracesGocardless(brut.libelleLigne + ' ' + brut.libellePiece);
            if (gcl) {
                brut.mandatId = gcl.mandat;
                brut.statutPrelevement = gcl.statut;
                brut.refVersement = gcl.versement;
                let p = prelevements.get(compte);
                if (!p) {
                    p = { mandats: new Set(), versements: new Set(), paidOut: 0,
                          nbPaidOut: 0, rejets: 0, nbRejets: 0, nbLignes: 0 };
                    prelevements.set(compte, p);
                }
                p.nbLignes++;
                if (gcl.mandat) p.mandats.add(gcl.mandat);
                if (gcl.versement) p.versements.add(gcl.versement);
                if (gcl.statut === 'paid_out') { p.paidOut += credit; p.nbPaidOut++; }
                else if (gcl.statut === 'failed' || gcl.statut === 'charged_back') {
                    p.rejets += debit || credit; p.nbRejets++;
                }
            }
            // TOUTES les factures que la ligne NOMME, et pas seulement celle
            // qu'on a retenue pour l'identifier. « Un paiement peut être pour
            // plusieurs factures », 21/10/2026 : un virement de Transitions Pro
            // nomme les neuf dossiers qu'il solde, un payout ALMA en nomme
            // treize. Retenir un seul numéro, c'était imputer tout le virement
            // sur une seule des factures et laisser les autres impayées.
            //
            // Même source que le numéro, dans le même ordre : le libellé de
            // ligne d'abord, et le libellé de pièce seulement s'il ne dit rien.
            // Et les mêmes réparations de graphie, sans quoi un « FCAT-… » cité
            // ne retrouverait pas sa facture.
            const citeesLigne = candidatsNumero(col(r, 'libelleLigne'));
            const citees = (citeesLigne.length ? citeesLigne : candidatsNumero(col(r, 'libelle')))
                .map(n => {
                    if (!o.reparations || !o.reparations.size) return n;
                    return o.reparations.get(I.factureKey(n)) || n;
                });

            // Une facture est un débit portant un numéro de facture. Le test
            // se fait ICI, avant l'objet, parce que le repli d'échéance en
            // dépend : trente jours pour une facture, rien pour un paiement ou
            // un avoir. Sa justification complète est plus bas, là où les
            // quatre paniers se remplissent.
            const facture = EST_FACTURE.test(numero) && (!numeroExtrait
                || sansColonneNumero || JOURNAL_FACTURE.test(journal));

            const ligne = {
                brut,
                numero, numeroExtrait, qualif, date, dateSource, debit, credit, journal,
                citees,
                libelle: String(col(r, 'libelle') || '').trim(),
                // Votre colonne AA n'est pas une donnée du grand livre : c'est
                // une formule — la dernière date lue dans le libellé de ligne,
                // à défaut la date d'enregistrement.
                //
                // La deuxième branche a été remise en cause le 13/10/2026 —
                // 4 627 écritures sans date dans le libellé portent une date
                // comptable fiable, qui diffère de la date d'enregistrement de
                // 8,4 jours en moyenne sur 1 615 d'entre elles — et elle avait
                // alors choisi de garder l'enregistrement.
                //
                // Elle l'a TRANCHÉE AUTREMENT le 22/10/2026, capture du
                // classeur à l'appui, en désignant la colonne « Date » : « au
                // lieu de prendre par défaut la date d'enregistrement je veux
                // que tu prennes cette date ». La date d'enregistrement n'est
                // que le jour où la comptable a saisi l'écriture ; la colonne
                // « Date » est la date de l'opération. Elle ne reste que comme
                // tout dernier recours, pour l'écriture qui n'a ni l'une ni
                // l'autre.
                //
                // L'export Pennylane porte, lui, sa PROPRE « Date d'échéance ».
                // Votre feuille ne la reprend pas : vos vingt-trois colonnes
                // « Extraction Grand livre » s'arrêtent au crédit en devise, et
                // vous recalculez la vôtre. Les deux divergent — Pennylane n'en
                // donne une que sur 3 979 lignes sur 16 082, et là où les deux
                // existent elles ne s'accordent que 36 fois sur 100, à 87 jours
                // d'écart médian. La lire revenait donc à dater autrement que
                // vous sur 2 561 lignes.
                //
                // Elle n'est donc retenue que si le fichier est votre balance
                // déjà travaillée, reconnaissable à sa colonne « Date
                // d'échéance recalculée » : là, « Date d'échéance » EST votre
                // AA. Sur un extrait brut, on refait votre calcul.
                dateEcheance: saBalance ? R.parseDate(col(r, 'dateEcheance')) : null,
                // La colonne telle que le fichier la porte, qu'on la retienne
                // ou non. Écartée du calcul, elle restait invisible : l'export
                // affichait « Date d'échéance » vide sur les 16 080 lignes,
                // alors que Pennylane en remplit 3 979. L'auditeur doit lire la
                // donnée d'origine à côté de la date retenue — c'est ainsi
                // qu'il vérifie qu'on l'a écartée, et non perdue.
                dateEcheanceFichier: R.parseDate(col(r, 'dateEcheance')) || null,
                // LE REPLI, DANS CET ORDRE : le libellé de ligne, puis la
                // date de l'écriture, puis — pour l'écriture qui n'a ni l'une
                // ni l'autre — sa date d'enregistrement.
                //
                // SOUS « repliPennylane », 03/11/2026, LE REPLI A DEUX RANGS :
                // la dernière date du libellé de ligne d'abord — « il manque
                // cette regle en avant dernier choix » —, puis l'échéance
                // Pennylane, à défaut la date de la ligne. Le délai de trente
                // jours accordé à une facture disparaît : sa règle dit « à
                // défaut date de la ligne », sans rien ajouter.
                //
                // LE DRAPEAU EST EXPLICITE, ET POSÉ PAR LA SEULE BALANCE ÂGÉE
                // (balance-agee/construire.js). Ce fichier sert aussi l'onglet
                // Grand livre de l'appli suivi recouvrement, qui ne le pose pas :
                // le drapeau « gl » de rules.js n'existe pas à cet étage, et sans
                // lui le changement sortirait de la balance.
                dateEcheanceRepli: (o.repliPennylane
                    ? (dateTexte || R.parseDate(utile(col(r, 'dateEcheance'))) || date || null)
                    : (dateTexte || date || null)),
                // Les trois branches ne se valent pas, et la phrase publiée
                // doit dire laquelle a servi : la date LUE DANS LE LIBELLÉ est
                // l'opération elle-même, la DATE DE L'ÉCRITURE est celle que la
                // comptabilité lui donne, la date d'enregistrement n'est que le
                // jour de la saisie. Sans les distinguer, on ne peut pas dire
                // laquelle des lignes reste à confirmer.
                echeance1Source: o.repliPennylane
                    ? (dateTexte ? 'libellé'
                       : (R.parseDate(utile(col(r, 'dateEcheance'))) ? 'Pennylane'
                          : (!date ? null
                             : (R.parseDate(col(r, 'date')) ? 'écriture' : 'enregistrement'))))
                    : (dateTexte ? 'libellé'
                       : (!date ? null
                          : (R.parseDate(col(r, 'date')) ? 'écriture' : 'enregistrement'))),
                // « Pour les paiements et avoir colonne D, pour les factures
                // colonne D + 30 jours », 22/10/2026. Le délai ne s'ajoute
                // qu'au repli — une date lue dans le libellé n'en a jamais eu —
                // et qu'aux factures.
                // ET SEULEMENT SUR LA COLONNE « DATE ».
                //
                // Sa règle nomme la colonne D, pas le dernier recours : une
                // écriture qui n'a ni date dans son libellé ni date d'écriture
                // garde sa date d'enregistrement NUE. La garde ne regardait que
                // « une date a servi » et ajoutait les trente jours au dernier
                // recours aussi — ce que le tableau des règles publié dans la
                // page dément expressément.
                // Sous « repliPennylane » le délai est TOUJOURS NUL : sa règle
                // dit « à défaut date de la ligne », sans rien ajouter.
                echeance1Jours: (!o.repliPennylane && !dateTexte && R.parseDate(col(r, 'date'))
                                 && debit > 0 && facture)
                    ? REPLI_FACTURE_JOURS : 0,
                // Les dates de la facturation, telles que l'extrait les porte.
                dateDebutFormation: R.parseDate(utile(col(r, 'dateDebutFormation'))),
                dateFinFormation: R.parseDate(utile(col(r, 'dateFinFormation'))),
                dateFacturation: R.parseDate(utile(col(r, 'dateFactureFacturation'))),
                mandatEtat: utile(col(r, 'mandatEtat')),
                ancien,
            };
            for (const k of ['numero', 'tiers', 'compte']) {
                if (!g.ancien) g.ancien = { numero: '', tiers: '', compte: '' };
                if (!g.ancien[k] && ancien[k]) g.ancien[k] = ancien[k];
            }
            if (!g.dateDebutFormation && ligne.dateDebutFormation) g.dateDebutFormation = ligne.dateDebutFormation;
            if (!g.dateFinFormation && ligne.dateFinFormation) g.dateFinFormation = ligne.dateFinFormation;
            if (!g.mandatEtat && ligne.mandatEtat) g.mandatEtat = ligne.mandatEtat;

            // Une facture est un débit portant un numéro de facture ; un avoir
            // un crédit portant un numéro d'avoir. Tout autre crédit est un
            // règlement — le virement bancaire ne nomme jamais la facture.
            //
            // Encore faut-il que le numéro soit celui de l'écriture. Un débit
            // dont le numéro n'a été que deviné dans un libellé — rejet de
            // prélèvement, contre-passation, pénalité — cite la facture sans
            // en être une : la prendre pour telle créerait une seconde facture
            // au même numéro et couperait en deux le reste dû de la vraie.
            // Deux exceptions : le journal de ventes, où seules des factures
            // sont passées, et le fichier sans colonne de numéro, où tout
            // numéro vient forcément du libellé.
            //
            // Le test lui-même est posé plus haut, avant l'objet : le repli
            // d'échéance a besoin de savoir si la ligne est une facture.
            if (debit > 0 && facture) g.factures.push(ligne);
            else if (credit > 0 && EST_AVOIR.test(numero)) g.avoirs.push(ligne);
            else if (credit > 0) g.reglements.push(ligne);
            // Débit nul ET crédit nul : une écriture à zéro. Les quatre
            // branches ci-dessus demandaient toutes un montant, et ces lignes
            // tombaient entre elles — ni facture, ni avoir, ni règlement, ni
            // autre, donc dans aucun des quatre paniers que le classeur
            // publie. Deux reports à nouveau du 01/07/2025 disparaissaient
            // ainsi en silence : « 2 écritures du grand livre n'arrivent pas
            // dans le classeur », 21/10/2026. Elles ne déplacent pas un euro
            // — c'est bien pour cela qu'elles sont à zéro — mais le grand
            // livre en compte 16 082 et le classeur doit en publier 16 082 :
            // une balance âgée auditable ne perd pas de ligne, même vide.
            else g.autres.push(ligne);
        }

        // ──────────────────────────────────────────────
        //  L'IMPUTATION DES RÈGLEMENTS
        // ──────────────────────────────────────────────
        //
        // « Un paiement peut être pour plusieurs factures », 21/10/2026. Jusque
        // là, une écriture portait AU PLUS UN numéro et s'imputait entièrement
        // dessus. Un virement de Transitions Pro qui solde neuf dossiers
        // nommait ses neuf factures, et les neuf lignes du grand livre —
        // chacune du montant exact d'une des factures — allaient toutes sur la
        // PREMIÈRE citée : une facture payée neuf fois, huit factures impayées.
        //
        // La règle, dans cet ordre :
        //
        //  1. ON NE RETIENT QUE LES FACTURES DU LOT. Le lettrage est le
        //     rapprochement qu'a fait la comptabilité ; une facture d'un autre
        //     lot n'est pas payée par cette écriture-ci. Une facture nommée
        //     mais absente du lot ne reçoit rien — et c'est elle qui explique
        //     ce qui restera non imputé.
        //  2. LES AVOIRS D'ABORD. « Tu prends bien en compte les avoirs quand
        //     tu impute pour être sûr que tu n'impute pas sur une facture
        //     annulée ? », 21/10/2026 : un avoir qui porte le numéro d'une
        //     facture réduit son reste dû avant toute imputation, et une
        //     facture entièrement annulée ne reçoit plus rien.
        //  3. LE MONTANT EXACT D'ABORD. Si le montant de l'écriture est
        //     exactement ce qu'une — et une seule — des factures nommées doit
        //     encore, c'est celle-là, en entier. Les écritures à montant exact
        //     passent AVANT les autres : sinon un virement arrivé plus tôt
        //     mangerait le reste dû d'une facture qu'un autre solde au centime.
        //  4. SINON, DE LA PLUS ANCIENNE À LA PLUS RÉCENTE, à concurrence de ce
        //     que chacune doit encore.
        //  5. LE RESTE N'EST JAMAIS FORCÉ. Ce qui dépasse ne s'impute sur rien :
        //     il reste une écriture à part, visible, à rapprocher.
        //
        // Une écriture qui ne nomme qu'UNE facture n'a rien à arbitrer : elle
        // garde son imputation entière, négative comprise. Un sur-paiement sur
        // une facture unique est un fait du compte, pas un choix d'imputation.
        //
        // Le total est conservé par construction : chaque euro d'une écriture
        // va soit sur une facture du lot, soit dans son reste non imputé.
        imputer(groupes);

        const derniere = lignes => lignes.reduce(
            (max, l) => (l.date && (!max || l.date > max)) ? l.date : max, null);

        const resultats = [];
        for (const g of groupes.values()) {
            const solde = g.debit - g.credit;
            // Un pool non lettré n'est pas un lettrage : ses écritures ne se
            // répondent pas deux à deux. Que son solde tombe à zéro ne prouve
            // rien — un acompte sans rapport suffit — et déclarer soldée une
            // créance vivante est exactement l'erreur que ce module existe pour
            // éviter. Le pool sert au solde du compte, pas au lettrage.
            g.soldee = !g.nonLettre && Math.abs(solde) < TOLERANCE;
            g.reste = g.soldee ? 0 : solde;
            g.creditReglements = g.reglements.reduce((s, l) => s + l.credit, 0);
            g.creditAvoirs = g.avoirs.reduce((s, l) => s + l.credit, 0);
            g.dateReglement = derniere(g.reglements);
            g.dateAvoir = derniere(g.avoirs);
            // Soldée sans qu'aucun règlement n'y contribue : c'est un avoir qui
            // a fait disparaître la créance. L'argent n'est pas rentré.
            g.parAvoir = g.soldee && g.creditReglements < TOLERANCE && g.creditAvoirs > 0;

            for (const f of g.factures) {
                resultats.push({
                    numero: f.numero,
                    numeroExtrait: f.numeroExtrait,
                    qualif: f.qualif || g.qualif || '',
                    cle: I.factureKey(f.numero),
                    identifiantTiers: g.identifiantTiers || '',
                    compte: g.compte,
                    lettre: g.lettre,
                    tiers: g.tiers,
                    montant: f.debit,
                    dateFacture: f.date,
                    dateEcheance: f.dateEcheance,
                    soldee: g.soldee,
                    parAvoir: g.parAvoir,
                    // Sur un groupe à facture unique, le montant réglé est
                    // exact. À plusieurs, il n'est pas attribuable : mieux vaut
                    // ne rien dire que répartir au hasard.
                    montantRegle: g.factures.length === 1
                        ? Math.min(g.creditReglements, f.debit) : null,
                    // Ce qu'un avoir a effacé sur cette facture : sur un groupe
                    // à facture unique, c'est exact ; à plusieurs, ce n'est pas
                    // attribuable et mieux vaut ne rien dire.
                    montantAvoir: g.factures.length === 1
                        ? Math.min(g.creditAvoirs, f.debit) : null,
                    datePaiement: g.parAvoir ? null : g.dateReglement,
                    dateAvoir: g.parAvoir ? g.dateAvoir : null,
                    resteGroupe: g.reste,
                    nbFacturesGroupe: g.factures.length,
                    avoirs: g.avoirs.map(a => a.numero).filter(Boolean),
                });
            }
        }

        // Les dates connues d'une facture valent pour toutes ses écritures.
        for (const g of groupes.values()) {
            for (const liste of [g.factures, g.reglements, g.avoirs, g.autres || []]) {
                for (const l of liste) {
                    const k = l.numero ? I.factureKey(l.numero) : null;
                    const e = k ? datesParNumero.get(k) : null;
                    if (!e) continue;
                    if (!l.dateDebutFormation && e.debut) l.dateDebutFormation = e.debut;
                    if (!l.dateFinFormation && e.fin) l.dateFinFormation = e.fin;
                    if (!l.dateFacturation && e.facture) l.dateFacturation = e.facture;
                }
            }
        }

        return { lignes: resultats, groupes: [...groupes.values()], ignorees, datesParNumero,
                 apprisTiers: unanimes(apprisTiers, o.rules), apprisComptes: unanimes(apprisComptes, o.rules),
                 prelevements, numerosExtraits, comptable: true };
    }

    // ──────────────────────────────────────────────
    //  4. Lecture simple
    // ──────────────────────────────────────────────

    /**
     * Fichier « une ligne par facture réglée » : un numéro, une date.
     *
     * Conservée pour les extraits pointés à la main, qui n'ont ni lettrage ni
     * colonnes débit/crédit.
     */
    function lireSimple(rows, entetes) {
        const cols = entetes.map(h => ({ id: h, title: h }));
        const map = I.autoMapColumns(cols);
        const colNum = map.numero, colDate = map.datePaiement || map.dateFacture, colMt = map.montant;
        if (!colNum || !colDate) {
            return { lignes: [], groupes: [], ignorees: rows.length, comptable: false,
                     erreur: 'Colonnes « numéro de facture » et « date de règlement » introuvables.' };
        }
        const lignes = [];
        for (const r of rows) {
            const numero = String(r[colNum] || '').trim();
            const cle = I.factureKey(numero);
            if (!cle) continue;
            lignes.push({
                numero, cle,
                datePaiement: R.parseDate(r[colDate]),
                montantRegle: colMt ? I.parseMontant(r[colMt]) : null,
                // Un fichier de règlements pointés ne liste que des factures
                // soldées : c'est sa raison d'être.
                soldee: true, parAvoir: false, montant: null,
                dateFacture: null, dateEcheance: null, avoirs: [],
            });
        }
        return { lignes, groupes: [], ignorees: rows.length - lignes.length,
                 prelevements: new Map(), comptable: false };
    }

    /**
     * Lit un grand livre, comptable ou simple.
     *
     * @param {Array<Object>} rows  lignes telles que lues du CSV / XLSX
     */
    function lire(rows, opts) {
        if (!rows || !rows.length) {
            return { lignes: [], groupes: [], ignorees: 0, comptable: false, mapping: {}, entetes: [] };
        }
        const entetes = Object.keys(rows[0]);
        const mapping = detecterColonnes(entetes);
        const res = estComptable(mapping)
            ? lireComptable(rows, mapping, opts) : lireSimple(rows, entetes);
        return { ...res, mapping, entetes, nbLignes: rows.length,
                 stats: statistiques(res, rows.length) };
    }

    function statistiques(res, nbLignes) {
        const l = res.lignes;
        const soldees = l.filter(x => x.soldee);
        return {
            nbLignes,
            nbFactures: l.length,
            nbSoldees: soldees.length,
            nbSoldeesParReglement: soldees.filter(x => !x.parAvoir).length,
            nbSoldeesParAvoir: soldees.filter(x => x.parAvoir).length,
            nbOuvertes: l.length - soldees.length,
            // Le reste d'un groupe appartient au groupe, pas à chacune de ses
            // factures : le sommer par facture le comptait autant de fois qu'il
            // y en avait, et affichait des milliards sur un extrait réel.
            eurosOuverts: (res.groupes || []).reduce(
                (s, g) => s + (g.soldee ? 0 : Math.max(0, g.debit - g.credit)), 0),
            nbGroupes: res.groupes.length,
            nbSansDate: soldees.filter(x => !x.parAvoir && !x.datePaiement).length,
            ignorees: res.ignorees,
            numerosExtraits: res.numerosExtraits || 0,
            comptable: !!res.comptable,
        };
    }

    // ──────────────────────────────────────────────
    //  5. Balance âgée comptable
    // ──────────────────────────────────────────────

    /**
     * Ce qui reste dû d'après le grand livre.
     *
     * Une facture est ouverte quand son groupe de lettrage ne se solde pas —
     * ou qu'elle n'est pas lettrée du tout, ce qui est le cas d'un extrait
     * « non lettré » où figurent précisément les créances vivantes. Le reste
     * dû est alors le solde du groupe.
     *
     * Les écritures sans numéro de facture ne disparaissent pas pour autant :
     * un acompte encaissé d'avance, un écart de règlement, tout crédit non
     * rattaché pèse sur le solde du compte. Ils sont regroupés sous le compte
     * client, sans numéro — sinon le total comptable ne se retrouve pas.
     */

    /**
     * Une facture du grand livre, sous la forme que la classification attend.
     *
     * Le même objet sert aux créances encore ouvertes et à l'inventaire complet
     * des factures : seule la part restant due change.
     */
    function ligneFacture(g, f, resteDu) {
        return {
            numero: f.numero, cle: I.factureKey(f.numero),
            qualif: f.qualif || g.qualif || '',
            identifiantTiers: g.identifiantTiers || '',
            siren: g.siren || '',
            compte: g.compte, tiers: g.tiers, lettre: g.lettre,
            montant: f.debit,
            resteDu,
            // La date de la facturation prime sur la date
            // comptable : c'est elle qui date la créance.
            dateFacture: f.dateFacturation || f.date,
            // La date de facture de la facturation — la colonne AQ du classeur.
            // C'est elle qui décide de la refacturation après formation et qui
            // sert de base à l'alternance corporate ; la date comptable, non.
            dateFactureFacturation: f.dateFacturation || null,
            dateEcheance: f.dateEcheance || null,
            // La colonne AA de votre fichier, gardée intacte. Le recalcul
            // écrase « dateEcheance » : sans cette copie, l'auditeur lit la
            // date retenue sans jamais pouvoir lire celle que le grand livre
            // portait, et ne peut donc pas vérifier qu'on l'a bien écartée.
            dateEcheanceLivre: f.dateEcheance || null,
            dateEcheanceRepli: f.dateEcheanceRepli || null,
            echeance1Source: f.echeance1Source || null,
            echeance1Jours: f.echeance1Jours || 0,
            // Les dates de formation ne se propagent pas d'une
            // ligne à l'autre : un lettrage réunit plusieurs
            // factures du même client, aux formations différentes.
            // Les emprunter au groupe donnait à quatre factures la
            // même fin de formation, et donc la même échéance.
            dateDebutFormation: f.dateDebutFormation || null,
            dateFinFormation: f.dateFinFormation || null,
            mandatEtatFichier: f.mandatEtat || '',
            ancien: f.ancien && (f.ancien.numero || f.ancien.tiers || f.ancien.compte)
                ? f.ancien : (g.ancien || null),
            libelle: f.libelle || '',
            journal: f.journal || '',
            // Une facture Filiz est une alternance : le numéro le
            // dit — « FCT-FILIZ-DST-2025-276 ».
            filiz: /filiz/i.test((f.numero || '') + ' ' + (f.libelle || '')),
            sansNumero: false,
            // Tout ce que votre ligne portait et que l'application n'utilise
            // pas pour calculer. Il était lu, rangé dans « brut », puis
            // abandonné ici : quinze de vos colonnes n'atteignaient jamais la
            // créance, et la balance âgée ne pouvait pas les rendre.
            brut: f.brut || null,
        };
    }

    /**
     * Ce que le grand livre sait des prélèvements du compte, posé sur chaque
     * créance.
     *
     * Le mandat appartient au client, pas à la facture : dès qu'une écriture
     * du compte porte un identifiant de mandat, le client est prélevé, et
     * toutes ses factures arrivent à échéance à la fin de la formation — c'est
     * la deuxième branche de votre colonne AC. Le montant « paid_out » est
     * celui de votre colonne AS, mais lu au grand livre plutôt que dans un
     * export GoCardless : ce sont les mêmes prélèvements, du côté comptable.
     */
    function poserPrelevements(liste, prelevements) {
        if (!prelevements || !prelevements.size) return liste;
        for (const c of liste) {
            const p = prelevements.get(c.compte);
            if (!p) continue;
            c.mandatGclLivre = p.mandats.size > 0;
            c.mandatsLivre = [...p.mandats].join(' · ');
            c.preleveLivre = p.paidOut;
            c.nbPrelevementsLivre = p.nbPaidOut;
            c.rejetsLivre = p.rejets;
            c.nbRejetsLivre = p.nbRejets;
            c.versementsLivre = [...p.versements].join(' · ');
            // Vos deux colonnes, remplies là où elles étaient vides. Ce que
            // vous avez saisi n'est jamais écrasé : l'origine le dit, ligne par
            // ligne, pour que la différence se voie.
            c.origineMandat = c.mandatEtatFichier ? 'Votre colonne'
                : (c.mandatGclLivre ? 'Grand livre (libellé de l’écriture)' : '');
            if (!c.mandatEtatFichier && c.mandatGclLivre) {
                c.mandatEtatFichier = 'actif — ' + p.mandats.size
                    + (p.mandats.size > 1 ? ' mandats cités' : ' mandat cité') + ' au grand livre';
            }
            c.mandatPaidLivre = p.paidOut;
        }
        return liste;
    }

    /**
     * Les références de versement GoCardless citées par le grand livre.
     *
     * Elles servent à savoir quel virement reçu a été ventilé en comptabilité
     * et lequel ne l'a pas encore été.
     */
    function referencesVersement(lu) {
        const out = new Set();
        for (const p of ((lu && lu.prelevements) || new Map()).values()) {
            for (const r of p.versements) out.add(String(r).trim().toUpperCase());
        }
        return out;
    }

    /**
     * Ce que chaque facture d'un lot doit vraiment, et ce qui ne se rattache
     * à aucune d'elles.
     *
     * Sa règle du 20/10/2026 : « d'abord suivre les noms ». Une facture doit
     * son débit, moins les règlements et avoirs qui NOMMENT son numéro. Ce qui
     * ne nomme aucune facture du lot n'est pas étalé : il ressort à part.
     *
     * Le total est conservé par construction — chaque ligne du lot est comptée
     * une fois et une seule, du côté où elle tombe.
     */
    /**
     * L'imputation des règlements sur les factures qu'ils nomment.
     *
     * Pose sur chaque écriture au crédit qui nomme PLUSIEURS factures :
     *   `imputations`  — [{ cle, numero, montant, motif }], ce qu'elle paie ;
     *   `resteImpute`  — ce qui n'a pu être imputé sur aucune facture nommée ;
     *   `numeroAvant`  — le numéro qu'elle portait, si l'imputation en change.
     *
     * Le numéro retenu devient celui de la facture qui reçoit la plus grosse
     * part : tout l'aval — « Facture rattachée », la créance d'une ligne, le
     * rapprochement — continue de lire UN numéro, et lit le bon.
     *
     * La règle elle-même est écrite en toutes lettres à l'appel, dans
     * `lireComptable`.
     */
    function imputer(groupes) {
        for (const g of groupes.values()) {
            // UN LOT SANS LIGNE DE FACTURE NE S'IMPUTE PAS, et c'est voulu :
            // il n'y a rien au débit à solder. `creancesOuvertes` y fait déjà
            // « une créance par facture citée » (sa règle du 16/10/2026), et
            // chaque écriture n'entre que dans la créance du numéro qu'elle
            // porte. C'est cette ligne-ci, et elle seule, qui garantit qu'une
            // écriture n'y soit jamais comptée dans deux créances à la fois.
            if (!g.factures.length) continue;

            // Les factures du lot, une entrée par numéro : la même facture
            // passée en deux fois n'est qu'une dette.
            const fac = new Map();
            for (const f of g.factures) {
                const k = I.factureKey(f.numero);
                if (!k) continue;
                if (!fac.has(k)) fac.set(k, { numero: f.numero, debit: 0, date: null });
                const e = fac.get(k);
                e.debit += f.debit;
                if (f.date && (!e.date || f.date < e.date)) e.date = f.date;
            }
            if (!fac.size) continue;

            // Ce que chaque facture doit encore, au fil de l'imputation.
            const reste = new Map();
            for (const [k, e] of fac) reste.set(k, e.debit);

            // OÙ LA RÈGLE A CHERCHÉ, dit en face de la colonne « Let. ».
            //
            // Deux mots essayés, deux refusés : « sous la même lettre de
            // lettrage c'est pas compréhensible », puis « parmi les écritures
            // que la comptabilité a pointées avec elle ne veut rien dire »
            // (21/10/2026). Pointer, c'est mettre deux écritures EN FACE l'une
            // de l'autre : c'est ce que dit la phrase, sans nommer le
            // mécanisme. Là où rien n'est pointé, il n'y a pas de vis-à-vis,
            // et la phrase le dit autrement — l'affirmer serait annoncer un
            // rapprochement qui n'a pas eu lieu.
            const ou = (g.lettre && g.lettre !== POOL_NON_LETTRE)
                ? 'en face de cette écriture'
                : 'parmi les écritures non pointées de ce compte';

            // Les factures que la ligne nomme — son numéro retenu compris, car
            // il peut venir d'une colonne et non du libellé — réduites à celles
            // du lot. Un numéro d'avoir ne désigne pas une facture à payer.
            const nommees = l => {
                const vus = new Set(), out = [];
                const ajoute = n => {
                    if (!n || EST_AVOIR.test(n)) return;
                    const k = I.factureKey(n);
                    if (!k || vus.has(k) || !fac.has(k)) return;
                    vus.add(k); out.push(k);
                };
                ajoute(l.numero);
                for (const n of (l.citees || [])) ajoute(n);
                return out;
            };
            // Combien de factures la ligne nomme EN TOUT, du lot ou non : c'est
            // ce qui dit s'il y a quelque chose à arbitrer. Une ligne qui n'en
            // nomme qu'une n'arbitre rien, même si son montant la dépasse.
            const combien = l => {
                const vus = new Set();
                for (const n of [l.numero].concat(l.citees || []))
                    if (n && !EST_AVOIR.test(n)) { const k = I.factureKey(n); if (k) vus.add(k); }
                return vus.size;
            };

            // 2. LES AVOIRS D'ABORD : on n'impute pas sur une facture annulée.
            //
            // Un avoir porte SON numéro — « AVR-2512-02297 » — jamais celui de
            // la facture qu'il annule : chercher sa facture par son numéro à
            // lui ne trouve jamais rien, et cette étape ne faisait rien du
            // tout. C'est le libellé qui nomme la facture annulée : « AVOIR
            // AVR-2512-02297 ANNULATION FACT-2504-09118 ». Sur l'extrait du
            // jour un seul avoir est dans ce cas (5 365,00 €) ; la garantie
            // qu'elle a demandée le 21/10/2026 doit tenir quand même.
            for (const l of g.avoirs) {
                const cand = nommees(l);
                if (!cand.length) continue;
                const m = (l.credit || 0) - (l.debit || 0);
                if (m <= TOLERANCE) continue;
                // Même ordre qu'un règlement, et le même plafond : un avoir
                // plus gros que la facture qu'il annule laisse un reste, il ne
                // la pousse pas en négatif.
                const ordre = cand.slice().sort((x, y) => {
                    const dx = fac.get(x).date ? +fac.get(x).date : 0;
                    const dy = fac.get(y).date ? +fac.get(y).date : 0;
                    return dx - dy || (fac.get(x).numero < fac.get(y).numero ? -1 : 1);
                });
                let libre = m;
                const parts = [];
                for (const k of ordre) {
                    if (libre <= TOLERANCE) break;
                    const du = reste.get(k);
                    if (du <= TOLERANCE) continue;
                    const q = Math.min(libre, du);
                    reste.set(k, du - q);
                    libre -= q;
                    parts.push({ cle: k, montant: q, motif: 'avoir imputé sur la facture qu’il annule' });
                }
                // Le numéro d'un avoir est son identité : il ne se remplace
                // pas par celui de la facture, sans quoi la ligne cesserait
                // d'être un avoir pour tout l'aval.
                poser(l, parts, libre, fac, parts.length > 0, true);
            }

            const differes = [];
            for (const l of g.reglements.concat(g.autres)) {
                const m = (l.credit || 0) - (l.debit || 0);
                const cand = nommees(l);
                if (!cand.length) continue;
                // Une seule facture nommée, ou une écriture au débit : rien à
                // arbitrer, l'imputation est entière — comme auparavant.
                if (combien(l) < 2 || m <= TOLERANCE) {
                    poser(l, [{ cle: cand[0], montant: m, motif: 'seule facture nommée ' + ou }],
                          0, fac, false);
                    reste.set(cand[0], reste.get(cand[0]) - m);
                    continue;
                }
                differes.push({ l, m, cand });
            }
            if (!differes.length) continue;

            // 3. LE MONTANT EXACT D'ABORD — toutes écritures confondues.
            const exacte = x => {
                const e = x.cand.filter(k => Math.abs(reste.get(k) - x.m) < 0.005);
                return e.length === 1 ? e[0] : null;
            };
            differes.sort((a, b) => {
                const ea = exacte(a) ? 0 : 1, eb = exacte(b) ? 0 : 1;
                if (ea !== eb) return ea - eb;
                return (a.l.date ? +a.l.date : 0) - (b.l.date ? +b.l.date : 0);
            });

            for (const x of differes) {
                const e = exacte(x);
                if (e) {
                    reste.set(e, reste.get(e) - x.m);
                    poser(x.l, [{ cle: e, montant: x.m, motif: 'montant exact de son reste dû' }], 0, fac, true);
                    continue;
                }
                // 4. DE LA PLUS ANCIENNE À LA PLUS RÉCENTE, à concurrence du
                //    reste dû. À date égale, le numéro tranche : l'ordre doit
                //    être le même d'une construction à l'autre.
                const ordre = x.cand.slice().sort((a, b) => {
                    const da = fac.get(a).date ? +fac.get(a).date : 0;
                    const db = fac.get(b).date ? +fac.get(b).date : 0;
                    return da - db || (fac.get(a).numero < fac.get(b).numero ? -1 : 1);
                });
                let libre = x.m;
                const parts = [];
                for (const k of ordre) {
                    if (libre <= TOLERANCE) break;
                    const du = reste.get(k);
                    if (du <= TOLERANCE) continue;
                    const p = Math.min(libre, du);
                    reste.set(k, du - p);
                    libre -= p;
                    parts.push({ cle: k, montant: p,
                                 // Dire « de la plus ancienne à la plus récente »
                                 // quand il n'y avait qu'une candidate annoncerait
                                 // un choix qui n'a pas eu lieu.
                                 motif: x.cand.length > 1
                                     ? 'de la plus ancienne à la plus récente, à concurrence de son reste dû'
                                     : 'seule facture nommée ' + ou });
                }
                // 5. LE RESTE N'EST JAMAIS FORCÉ.
                poser(x.l, parts, libre, fac, true);
            }
        }
    }

    /**
     * Pose l'imputation sur la ligne, et lui donne le numéro de sa plus grosse part.
     *
     * `arbitre` dit s'il y avait un choix à faire. Une écriture qui ne nommait
     * qu'une facture n'arbitre rien : elle est imputée comme toujours, et la
     * colonne publiée reste muette — sinon 2 868 lignes afficheraient « seule
     * facture du lot que la ligne nomme », ce qui n'apprend rien à personne.
     */
    function poser(l, parts, reste, fac, arbitre, garderNumero) {
        l.imputations = parts.map(p => ({ ...p, numero: fac.get(p.cle).numero }));
        // LE MÊME SEUIL QUE CELUI QUI RAMASSE. `partsDuLot` ne reverse le reste
        // en écriture visible qu'au-delà de TOLERANCE ; le poser dès 0,005 €
        // laissait un centime dans l'intervalle, posé sur la ligne et ramassé
        // par personne — Σ parts + Σ anonymes cessait d'égaler le solde du lot.
        l.resteImpute = reste > TOLERANCE ? reste : 0;
        l.imputationArbitree = !!arbitre;
        if (!parts.length || garderNumero) return;
        const gros = parts.slice().sort((a, b) => Math.abs(b.montant) - Math.abs(a.montant))[0];
        const num = fac.get(gros.cle).numero;
        // « FA_550_3161 correspond à FA-550-3161 », 20/10/2026 : la graphie ne
        // fait pas deux factures. Comparer les chaînes annonçait un changement
        // d'imputation sur 150 lignes Stripe qui n'en changeaient pas.
        if (num && I.factureKey(num) !== I.factureKey(l.numero || '')) {
            // La trace de ce qu'elle portait : sa règle du 20/10/2026 veut
            // qu'un numéro affiché se relise. Le libellé d'origine ne bouge
            // pas, et la colonne dira pourquoi le numéro retenu a changé.
            l.numeroAvant = l.numero || '';
            l.numero = num;
        }
    }

    function partsDuLot(g, soldee) {
        const parts = new Map(), anonymes = [];
        // CE QUE CHAQUE FACTURE A VRAIMENT REÇU, séparé par nature. Jusqu'ici
        // l'export rendait à chaque facture d'un pointage le crédit du
        // pointage ENTIER : chez 4110ALLI00200, quatre factures annonçaient
        // chacune « réglé 6 480,20 € », le total des quatre. 1 910 factures
        // (8 335 648,75 €) se disaient « Partiellement réglée » alors que
        // l'imputation ne leur avait rien donné. Maintenant que l'imputation
        // sait qui reçoit quoi, chaque facture le dit pour elle-même.
        const recu = new Map();
        if (soldee) {
            for (const f of g.factures) { parts.set(f, 0); recu.set(f, { regle: 0, avoir: 0 }); }
            return { parts, anonymes, recu };
        }
        const parFacture = new Map(), sansCle = [];
        for (const f of g.factures) {
            const k = I.factureKey(f.numero);
            if (!k) { sansCle.push(f); continue; }
            if (!parFacture.has(k)) parFacture.set(k, { lignes: [], credit: 0, regle: 0, avoir: 0 });
            parFacture.get(k).lignes.push(f);
        }
        for (const l of g.reglements.concat(g.avoirs, g.autres)) {
            // L'IMPUTATION POSÉE À LA LECTURE FAIT FOI. Une écriture qui paie
            // plusieurs factures se répartit entre elles ; ce qu'elle n'a pu
            // imputer sur aucune reste visible, en une écriture à part et pour
            // ce montant-là seulement — pas pour la ligne entière.
            // `imputations` vide n'est PAS une absence de décision : c'est
            // la décision qu'aucune facture nommée ne pouvait rien recevoir —
            // toutes déjà soldées. Le montant entier reste alors en l'air, et
            // le tester sur sa longueur l'aurait reversé sur son numéro.
            if (l.imputations) {
                for (const p of l.imputations) {
                    if (!parFacture.has(p.cle)) continue;
                    const x = parFacture.get(p.cle);
                    x.credit += p.montant;
                    if (l.nature === 'avoir' || EST_AVOIR.test(l.numero || '')) x.avoir += p.montant;
                    else x.regle += p.montant;
                }
                // Le reste non imputé est un crédit qui n'a trouvé personne :
                // il pèse sur le compte avec le signe d'un crédit.
                if (l.resteImpute > TOLERANCE) anonymes.push({ ligne: l, net: -l.resteImpute });
                continue;
            }
            const k = l.numero ? I.factureKey(l.numero) : '';
            if (k && parFacture.has(k)) {
                const x = parFacture.get(k), net = (l.credit || 0) - (l.debit || 0);
                x.credit += net;
                if (EST_AVOIR.test(l.numero || '')) x.avoir += net; else x.regle += net;
            }
            else anonymes.push({ ligne: l, net: (l.debit || 0) - (l.credit || 0) });
        }
        for (const [, x] of parFacture) {
            const debit = x.lignes.reduce((s, f) => s + f.debit, 0);
            const net = debit - x.credit;
            // Plusieurs lignes au débit pour un même numéro : c'est la même
            // facture passée en plusieurs fois, son reste dû se partage entre
            // elles au prorata de leur débit.
            for (const f of x.lignes) {
                const q = debit ? (f.debit / debit) : 1;
                parts.set(f, debit ? net * q : net);
                recu.set(f, { regle: x.regle * q, avoir: x.avoir * q });
            }
        }
        // Une facture dont le numéro n'est pas exploitable ne peut rien
        // recevoir de nommé : elle porte son débit, et ce qui la visait est
        // resté anonyme, donc visible à côté.
        for (const f of sansCle) { parts.set(f, f.debit); recu.set(f, { regle: 0, avoir: 0 }); }
        return { parts, anonymes, recu };
    }

    function creancesOuvertes(lu) {
        const ouvertes = [];
        for (const g of lu.groupes) {
            if (g.soldee) continue;
            const reste = g.debit - g.credit;
            if (Math.abs(reste) < TOLERANCE) continue;

            if (g.factures.length) {
                // CHAQUE FACTURE PORTE CE QU'ELLE DOIT VRAIMENT.
                //
                // Sa règle du 20/10/2026 : « d'abord suivre les noms ». Le
                // solde du lot était étalé sur ses factures au prorata de leur
                // montant : cela conservait le total mais inventait le détail.
                // Chez Bernadin MEL, deux factures de 5 990 € portaient
                // 1 418,72 € chacune alors que treize règlements nommaient la
                // seconde et aucun la première.
                //
                // On suit donc le numéro que chaque ligne porte, et ce qui ne
                // nomme aucune facture DU LOT fait sa propre écriture, visible,
                // au lieu d'être étalé sur des factures désignées au hasard.
                const { parts, anonymes } = partsDuLot(g, false);
                for (const f of g.factures) ouvertes.push(ligneFacture(g, f, parts.get(f) || 0));
                // Ce que rien ne nomme : une écriture, une créance, sa date.
                // Et ce qu'un règlement n'a pas pu imputer : la même chose,
                // pour la seule part restée en l'air.
                for (const { ligne: l, net } of anonymes) {
                    if (Math.abs(net) < TOLERANCE) continue;
                    const repli = repliDerniere([l]);
                    ouvertes.push({
                        qualif: g.qualif || '', identifiantTiers: g.identifiantTiers || '',
                        siren: g.siren || '', compte: g.compte, tiers: g.tiers,
                        lettre: g.lettre, montant: null, dateEcheance: null,
                        ...datesFormation([l]),
                        mandatEtatFichier: g.mandatEtat || '',
                        ancien: g.ancien || null, journal: '',
                        sansNumero: true, numero: '', cle: null, resteDu: net,
                        // Le document que CETTE écriture nomme — un avoir, une
                        // facture absente du lot. Il ne lui donne pas d'identité
                        // (deux créances du même lot porteraient la même clé, et
                        // le reste dû serait compté deux fois) ; il lui donne
                        // seulement de quoi aller chercher SES dates chez la
                        // facturation. Sans lui, l'écriture retombait sur la
                        // facture du lot — celle d'une autre formation.
                        // LE RELIQUAT NE SE DATE PAS SUR LA FACTURE QU'IL
                        // VIENT DE SOLDER. `cleDocument` sert à aller chercher
                        // les dates du document que CETTE écriture nomme ; or
                        // le reliquat est précisément la part qui n'est PAS
                        // allée sur cette facture-là — elle ne doit plus rien.
                        // Il appartient à une facture nommée hors du lot, dont
                        // on ne sait pas laquelle : il se date donc sur sa
                        // propre ligne, échéance 1, comme toute écriture qui ne
                        // peut rien emprunter à personne.
                        cleDocument: (l.resteImpute > TOLERANCE || !l.numero)
                            ? null : I.factureKey(l.numero),
                        numeroDocument: l.resteImpute > TOLERANCE ? '' : (l.numero || ''),
                        dateFacture: l.date || null,
                        dateEcheanceRepli: repli.date, echeance1Source: repli.source,
                        echeance1Jours: repli.jours || 0,
                        libelle: l.libelle || libelleRepresentatif(g),
                        filiz: /filiz/i.test((l.libelle || '') + ' ' + (libelleRepresentatif(g) || '')),
                        brutLigne: l.brut || null,
                    });
                }
            } else {
                // UNE CRÉANCE PAR FACTURE CITÉE.
                //
                // Sa règle, le 16/10/2026 : « une créance par facture ». Un lot
                // sans ligne de facture n'est pas pour autant une dette unique :
                // ses virements nomment souvent la facture qu'ils règlent —
                // « … PAYOUT … FACT-2506-10079 ». Chaque numéro cité fait donc
                // sa propre créance, avec les seules écritures qui le citent,
                // et prend les dates de SA facture chez la facturation : le
                // barème du dispositif s'y applique comme sur une vraie
                // facture. Ce que rien ne nomme reste à part, en un solde de
                // compte, daté par les règles comme auparavant.
                //
                // Le total est conservé : les écritures du lot sont réparties,
                // aucune n'est comptée deux fois ni oubliée.
                const parNumero = new Map(), orphelines = [];
                for (const l of g.reglements.concat(g.avoirs, g.autres)) {
                    const k = l.numero ? I.factureKey(l.numero) : '';
                    if (!k) { orphelines.push(l); continue; }
                    let x = parNumero.get(k);
                    if (!x) { x = { numero: l.numero, lignes: [] }; parNumero.set(k, x); }
                    x.lignes.push(l);
                }
                const socle = {
                    qualif: g.qualif || '',
                    identifiantTiers: g.identifiantTiers || '',
                    siren: g.siren || '',
                    compte: g.compte, tiers: g.tiers, lettre: g.lettre,
                    montant: null,
                    dateEcheance: null,
                    mandatEtatFichier: g.mandatEtat || '',
                    ancien: g.ancien || null,
                    journal: '',
                    sansNumero: true,
                };
                // Chaque facture nommée par les écritures du lot.
                for (const [k, x] of parNumero) {
                    const net = x.lignes.reduce((s, l) => s + (l.debit || 0) - (l.credit || 0), 0);
                    if (Math.abs(net) < TOLERANCE) continue;
                    const repli = repliDerniere(x.lignes);
                    ouvertes.push({
                        ...socle,
                        ...datesFormation(x.lignes),
                        numero: x.numero, cle: k,
                        // Elle porte un numéro : ce n'est pas un solde de
                        // compte, et son calcul ne doit pas se présenter
                        // comme tel.
                        sansNumero: false,
                        resteDu: net,
                        dateFacture: derniereDate(x.lignes),
                        dateEcheanceRepli: repli.date,
                        echeance1Source: repli.source,
                        echeance1Jours: repli.jours || 0,
                        libelle: (x.lignes[0] && x.lignes[0].libelle) || libelleRepresentatif(g),
                        filiz: /filiz/i.test(x.numero + ' ' + ((x.lignes[0] && x.lignes[0].libelle) || '')),
                        citee: true,
                    });
                }
                // Ce qu'aucune facture ne nomme : UNE CRÉANCE PAR ÉCRITURE.
                //
                // Sa règle, le 16/10/2026 : « il ne faut pas regarder un lot,
                // chaque ligne est indépendante ». Une écriture qui ne cite
                // aucune facture se datait sur la plus récente de son lot : les
                // 86 écritures du compte Pôle emploi, étalées de 2021 à 2023,
                // partageaient toutes l'échéance du 27/10/2023 et paraissaient
                // deux ans plus jeunes que les premières ne le sont. Chacune
                // porte désormais sa propre date, et son échéance sort des
                // règles appliquées à elle seule.
                for (const l of orphelines) {
                    const net = (l.debit || 0) - (l.credit || 0);
                    if (Math.abs(net) < TOLERANCE) continue;
                    const repli = repliDerniere([l]);
                    ouvertes.push({
                        ...socle,
                        ...datesFormation([l]),
                        numero: '', cle: null,
                        resteDu: net,
                        dateFacture: l.date || null,
                        dateEcheanceRepli: repli.date,
                        echeance1Source: repli.source,
                        echeance1Jours: repli.jours || 0,
                        libelle: l.libelle || libelleRepresentatif(g),
                        filiz: /filiz/i.test((l.libelle || '') + ' ' + (libelleRepresentatif(g) || '')),
                        // Le lien vers SA ligne : c'est par lui que le détail
                        // retrouve la créance de chaque écriture, maintenant
                        // qu'un lot en compte plusieurs.
                        brutLigne: l.brut || null,
                    });
                }
            }
        }
        return poserPrelevements(ouvertes, lu.prelevements);
    }

    /**
     * Toutes les factures du grand livre, soldées comprises.
     *
     * La balance âgée ne montre que ce qui reste dû ; l'export, lui, doit
     * pouvoir rendre compte de chaque facture — ce qu'elle est devenue, sous
     * quel dispositif elle a été classée, et à quelle date elle était exigible.
     * Le sort du groupe de lettrage le dit : soldée par un règlement, effacée
     * par un avoir, ou encore ouverte.
     */
    function facturesToutes(lu) {
        const out = [];
        for (const g of (lu.groupes || [])) {
            if (!g.factures.length) continue;
            // Le même partage que creancesOuvertes : on suit les noms. Sans
            // cela l'export annoncerait un reste dû que la balance contredit.
            // Un lot qui s'équilibre ne doit rien, même si le lettrage n'est
            // pas formellement « soldé » : la balance l'ignore, l'export doit
            // dire la même chose. Chez 4110CMIM00100, trois factures de
            // 17 865 € sont annulées par trois avoirs qui portent leur propre
            // numéro ; sans cette égalité, l'export publiait les trois
            // factures entières et les avoirs nulle part.
            const resteLot = g.soldee ? 0 : (g.debit - g.credit);
            const { parts, recu } = partsDuLot(g, g.soldee || Math.abs(resteLot) < TOLERANCE);
            for (const f of g.factures) {
                const l = ligneFacture(g, f, parts.get(f) || 0);
                // CE QU'ELLE A REÇU, ELLE, et non ce que son pointage a reçu.
                // « Réglé » et « Avoir » rendaient à chaque facture le crédit
                // du pointage entier : les sommer sur un pointage multipliait
                // son crédit par le nombre de ses factures. Et le statut
                // annonçait « Partiellement réglée » à 1 910 factures
                // (8 335 648,75 €) auxquelles rien n'avait été imputé, parce
                // qu'un règlement avait touché une AUTRE facture du même
                // pointage. Les trois se lisent désormais sur la facture.
                const r = recu.get(f) || { regle: 0, avoir: 0 };
                l.statut = g.soldee
                    ? (g.parAvoir ? 'Soldée par un avoir' : 'Soldée par règlement')
                    : (Math.abs(resteLot) < TOLERANCE ? 'Lettrage équilibré'
                        : (r.regle > TOLERANCE ? 'Partiellement réglée' : 'Ouverte'));
                l.dateReglement = g.dateReglement || null;
                l.dateAvoir = g.dateAvoir || null;
                l.regle = r.regle || 0;
                l.avoir = r.avoir || 0;
                out.push(l);
            }
        }
        return poserPrelevements(out, lu.prelevements);
    }

    // Un groupe sans facture n'a pas de libellé unique : on retient celui de
    // l'écriture la plus récente, c'est lui qui décrit l'opération en cours.
    function libelleRepresentatif(g) {
        const lignes = g.reglements.concat(g.avoirs, g.factures)
            .filter(l => l.libelle);
        if (!lignes.length) return '';
        return lignes.reduce(
            (max, l) => (l.date && (!max.date || l.date > max.date)) ? l : max, lignes[0]).libelle;
    }

    function derniereDate(lignes) {
        return lignes.reduce((max, l) => (l.date && (!max || l.date > max)) ? l.date : max, null);
    }

    /**
     * L'échéance de dernier recours portée par la plus récente de ces
     * écritures — celle-là même dont `derniereDate` retient la date.
     *
     * Les deux doivent désigner la même ligne : sans quoi la créance serait
     * datée par une écriture et son échéance par une autre, et l'auditeur ne
     * pourrait pas refaire le chemin.
     */
    /**
     * Les dates de formation que portent CES écritures-là.
     *
     * « Pour les type de financement tu peux voir sur d'autre ligne du mm
     * compte etc.. mais pour les date d'echeance il faut etre précis et ne
     * récup que les infos de la ligne » — 20/10/2026. Le classement peut se
     * déduire du voisinage ; la date, jamais.
     *
     * ligneFacture() applique déjà cette règle aux factures. Les créances sans
     * facture — un avoir, un règlement qui cite un numéro, un solde de compte —
     * prenaient encore les dates DU LOT : la première écriture du lettrage qui
     * en portait les donnait à toutes les autres. Sur 404 écritures d'avoir,
     * 192 étaient ainsi datées sur la formation d'une facture voisine.
     */
    function datesFormation(lignes) {
        const liste = lignes || [];
        const debut = liste.find(l => l && l.dateDebutFormation);
        const fin = liste.find(l => l && l.dateFinFormation);
        return {
            dateDebutFormation: debut ? debut.dateDebutFormation : null,
            dateFinFormation: fin ? fin.dateFinFormation : null,
        };
    }

    function repliDerniere(lignes) {
        let choisie = null;
        for (const l of lignes) {
            if (!l.date) continue;
            if (!choisie || l.date > choisie.date) choisie = l;
        }
        if (!choisie) return { date: null, source: null };
        return {
            date: choisie.dateEcheanceRepli || choisie.date || null,
            // La ligne choisie n'a pas de repli : sa date vient du grand
            // livre. On le dit — « date comptable » — et motifEcheance1() sait
            // la nommer. Elle la rangeait avec l'enregistrement, qui est une
            // tout autre date.
            source: choisie.dateEcheanceRepli ? (choisie.echeance1Source || null) : 'date comptable',
            // Le délai suit la ligne qui a donné la date, comme la source :
            // les trois se lisent ensemble ou ne veulent rien dire.
            jours: choisie.dateEcheanceRepli ? (choisie.echeance1Jours || 0) : 0,
        };
    }

    /**
     * Attribue un type de financement à une créance du grand livre.
     *
     * Le grand livre ne connaît pas les dispositifs : il ne porte qu'un compte
     * et un numéro. La classification se fait donc par recoupement, du plus sûr
     * au moins sûr, et **ce qui n'est pas sûr n'est pas deviné** — il part dans
     * « À classer », où il se voit et se corrige, plutôt que de fausser
     * silencieusement une catégorie.
     *
     * @param {Object} sources
     *   - factures : les factures Monday (financement établi par les règles)
     *   - sellsy   : lignes de l'export Sellsy (Type de client)
     *   - rules    : règles d'échéance, pour la reconnaissance des libellés
     */
    /**
     * Ce que le libellé du compte dit à lui seul.
     *
     * Mesuré sur l'ancien grand livre classé : ces motifs couvrent 44 % des
     * lignes sans rien d'autre. Les comptes collectifs se nomment eux-mêmes
     * — « B2c - reglement direct », « Clients b2c - cpf », « Clients - Alma » —
     * et les institutionnels portent leur dispositif dans leur raison sociale.
     *
     * L'ordre compte : les libellés qui se nomment passent avant les motifs
     * généraux, sinon « Clients b2c - cpf » serait capté par « b2c ».
     */
    const MOTIFS_COMPTE = [
        // Comptes collectifs, qui annoncent leur dispositif
        { libelle: 'Le compte dit « B2C » et « CPF »', motif: /\bb2c\b.*\bcpf\b|\bcpf\b.*\bb2c\b/, fin: 'CPF' },
        { libelle: 'Le compte dit « B2C » et « AIF »', motif: /\bb2c\b.*\baif\b/, fin: 'AIF' },
        { libelle: 'Le compte dit « B2C » et « Région »', motif: /\bb2c\b.*\bregion\b/, fin: 'REGION' },
        { libelle: 'Le compte dit « B2C » et « règlement direct » ou « Alma »', motif: /\bb2c\b.*(reglement direct|alma)/, fin: 'BTC_PERSO' },
        { libelle: 'Le client est Alma', motif: /^clients? - alma\b|\balma\b/, fin: 'BTC_PERSO' },
        { libelle: 'GoCardless ou Stripe : le client paie lui-même',
          motif: /gocardless|\bgcl\b|\bstripe\b/, fin: 'BTC_PERSO' },
        // Des clients que vous avez nommés vous-même
        { libelle: 'CIMES — corporate, alternance si la facture est une Filiz',
          motif: /\bcimes\b/, fin: 'CORPORATE', arbitrage: 'corporate' },
        { libelle: 'Mosef', motif: /\bmosef\b/, fin: 'BTC_ENTREPRISE' },
        // Institutionnels
        { libelle: 'Caisse des Dépôts, CDC, Mon Compte Formation, EDOF', motif: /caisse des depots|caisse des depot|\bcdc\b|mon compte formation|\bedof\b/, fin: 'CPF' },
        { libelle: 'Transitions Pro, Fongecif, ATpro', motif: /transitions? pro|fongecif|\batpro\b/, fin: 'TRANSITION' },
        { libelle: 'Agefiph', motif: /\bagefiph\b/, fin: 'AGEFIPH' },
        // UNE RÉGION EST UNE COLLECTIVITÉ, PAS UN ADJECTIF.
        //
        // « FACT-2502-08204 et du B2C entreprise en région ?? », puis
        // « regarde bien ! », le 14/12/2026. Le motif acceptait « régional »
        // partout, et il avait été élargi exprès pour « Conseil régional
        // d'Île-de-France » — 120 685 €. Mais l'adjectif appartient aussi à
        // des organismes qui ne sont pas des Régions : la DREAL, l'Inserm,
        // un centre hospitalier régional, la Chambre de métiers DE RÉGION,
        // ENEDIS Direction Régionale — et « France Travail - Direction
        // régionale Grand Est », que ce motif volait à France Travail parce
        // qu'il passe avant lui.
        //
        // Une Région, c'est le nom qui COMMENCE par là : « Région
        // Normandie », « Conseil régional de la Guadeloupe ». Un nom qui
        // porte « régional » en son milieu désigne le service régional de
        // quelqu'un d'autre, et c'est ce quelqu'un d'autre qui paie.
        { libelle: 'Le client est une Région',
          motif: /^region\b|^conseil regional\b|\bconseil regional d/, fin: 'REGION' },
        // France Travail : le type est POEI, la sous-catégorie s'arbitre.
        // « je t'avais dit que AIF = commence par DR et moins que 7000€ »,
        // 14/12/2026. La règle était écrite — le seuil de 7 000 €, plus bas —
        // mais le motif exigeait le mot « pôle » : « DR Centre Val de Loire »
        // lui échappait, et ses cinq lignes finissaient en financement
        // personnel faute d'être reconnues comme France Travail. Une
        // Direction Régionale, c'est France Travail : les 22 que porte le
        // grand livre le sont toutes.
        { libelle: 'Pôle emploi, France Travail', motif: /pole emploi|pole emploie|france travail|^dr\b/, fin: 'AIF', arbitrage: 'poleEmploi' },
        // OPCO : la sous-catégorie s'arbitre entre OPCO et OPCO - Alternance.
        // Les onze OPCO issus de la réforme de 2019 : AFDAS, AKTO, Atlas,
        // Constructys, OCAPIAT, OPCO 2i, OPCO EP, OPCO Mobilités, OPCO Santé,
        // Uniformation, L'Opcommerce. « OPCO » suffit pour ceux qui le portent
        // dans leur nom ; les autres sont nommés un par un.
        //
        // Les anciens noms comptent autant : le grand livre en garde la trace
        // sur les factures d'avant la réforme, et un OPCA d'hier reste l'OPCO
        // d'aujourd'hui — Fafih et Opcalia sont devenus AKTO, Fafiec est
        // devenu Atlas, Intergros L'Opcommerce, l'ANFA Mobilités.
        { libelle: 'Un OPCO (les 11, plus les anciens OPCA : Fafih, Opcalia, Agefos, Forco, Fafiec…)',
          motif: /\bopco\b|opco\s*2\s*i|opco2i|\bakto\b|\bafdas\b|\batlas\b|uniformation|ocapiat|constructys|intergros|\banfa\b|opcommerce|\bfafih\b|opcalia|\bagefos\b|\bforco\b|opcalim|\bfafsea\b|\bfafiec\b|opcabaia|\bfaf\.?tt\b|\buniformation\b|\bopcaim\b/,
          fin: 'OPCO', arbitrage: 'opco' },
        // Le secteur public : communes, mairies, métropoles, ministères,
        // hôpitaux publics, établissements et instituts nationaux, missions
        // locales, chambres de métiers. Ce sont vos ETAT — ceux dont la facture
        // se dépose sur Chorus Pro, le plus souvent en fin de formation, ce qui
        // est précisément pourquoi leur échéance court depuis la fin de
        // formation et non depuis la date de facture.
        //
        // Cette règle vient après les dispositifs nommés : un Conseil régional
        // finance une Région, la Caisse des Dépôts un CPF, France Travail une
        // POEI. Une commune qui achète une formation pour ses agents, elle,
        // n'entre dans aucun dispositif : c'est l'État qui paie.
        { libelle: 'Le secteur public : commune, mairie, métropole, ministère, hôpital, institut national',
          motif: /\bcommune\b|communaute (de communes|d agglomeration)|\bmairie\b|\bmarie de [a-z]|\bville de [a-z]|\bmetropole\b|ministere|\bprefecture\b|\brectorat\b|\bacademie de\b|conseil departemental|\bdepartement de\b|etablissement public|\bcentre hospitalier\b|\bchu\b|\bccas\b|\bcias\b|\bsdis\b|institut national|\binserm\b|\bcnrs\b|\bonisep\b|mission locale|chambre de metiers|services de l etat|centre scientifique et technique/,
          fin: 'ETAT' },
        // Les entités du groupe sont de l'interco. « Interne - DST Allemagne »
        // est la sous-catégorie de la seule filiale allemande : elle se nomme,
        // les autres non.
        // La filiale allemande du groupe. « GmbH » seul ne suffit pas : c'est
        // la forme juridique de toutes les sociétés allemandes, et elle rangeait
        // Allianz Global Investors et Allianz Technology dans l'interco du
        // groupe. Il faut le nom du groupe avec.
        { libelle: 'DST Allemagne (DataScientest GmbH)',
          motif: /dst (germany|allemagne)|datascientest (germany|allemagne)|(dst|datascientest)[^a-z]*gmbh/,
          fin: 'DST_ALLEMAGNE' },
        { libelle: 'Une autre entité du groupe (DST Espagne, UK, Inc)', motif: /\bdst\b|datascientest (spain|espagne|uk|inc)/, fin: 'INTERCO' },
    ];

    /**
     * Ce que chaque règle livrée avec l'application a réellement classé.
     *
     * Ces règles ne sont pas cachées : ce sont celles dont nous avons convenu
     * — Alma, la Caisse des Dépôts, Pôle emploi, les OPCO, les entités du
     * groupe. Elles s'appliquent au libellé du compte client, et elles se
     * lisent ici avec leur rendement, comme les règles écrites à la main.
     * La première qui répond l'emporte, d'où le comptage par premier motif.
     */
    function porteeDesMotifs(creances) {
        const compte = MOTIFS_COMPTE.map(() => ({ nb: 0, euros: 0 }));
        for (const c of (creances || [])) {
            const t = R.norm(c.tiers || ''), cp = R.norm(c.compte || '');
            const i = MOTIFS_COMPTE.findIndex(m => m.motif.test(t) || m.motif.test(cp));
            if (i < 0) continue;
            compte[i].nb++;
            compte[i].euros += c.resteDu || 0;
        }
        return MOTIFS_COMPTE.map((m, i) => ({
            libelle: m.libelle, financement: m.fin, arbitrage: m.arbitrage || null,
            nb: compte[i].nb, euros: compte[i].euros,
        }));
    }

    /**
     * Ce nom est-il celui d'une entreprise ou d'une institution ?
     *
     * Le grand livre ne dit pas qui paie. Mais « ING BANK N.V Succursale »,
     * « Safran c/o safran finance services », « INFOVISTA HOLDING » ou
     * « Conseil régional d'Île-de-France » ne sont pas des particuliers, et les
     * laisser en « à classer » aux côtés de vraies inconnues n'aide personne.
     * Le sens unique est important : ces motifs prouvent qu'il s'agit d'une
     * personne morale ; leur absence ne prouve rien — beaucoup d'entreprises
     * n'ont ni forme juridique ni mot repérable dans leur raison sociale.
     */
    const MOTIFS_ENTREPRISE = new RegExp([
        // Formes juridiques françaises et étrangères
        '\\b(sas|sasu|sarl|eurl|sci|scic|scop|snc|sem|spl|gie|gip|sca|scs)\\b',
        '\\b(sa|se|nv|bv|ag|kg|oy|ab|as|aps|spa|srl|sl|plc|ltd|llc|inc|corp|gmbh|ug|pte|pty)\\b',
        // Ce qui nomme une organisation
        'holding|groupe|group\\b|societe|\\bste\\b|compagnie|\\bcie\\b|entreprise|etablissement',
        'association|federation|fondation|syndicat|mutuelle|cooperative|\\bcci\\b|chambre de',
        'banque|\\bbank\\b|assurance|assurances|credit |finance|financement|factor',
        'conseil regional|conseil departemental|region |departement de|commune de|mairie|prefecture',
        'ministere|universite|academie|rectorat|\\bcnrs\\b|\\binserm\\b|\\bcea\\b|hopital|chu |clinique',
        'institut|laboratoire|agence |cabinet |consulting|conseil en|technologies|solutions|systems',
        'services|industries|international|distribution|logistique|transports|immobilier|energie',
        'succursale|filiale|\\bc\\/o\\b|pour le compte de',
    ].join('|'), 'i');

    // Les canaux de paiement qui n'existent que pour les particuliers.
    const PAIEMENT_PERSO = /gocardless|\bgcl\b|\bstripe\b|receipt |txn_|\bpayout\b/;

    /** Le nom désigne-t-il une personne morale ? */
    function estEntreprise(nom) {
        const n = R.norm(nom);
        return !!n && MOTIFS_ENTREPRISE.test(n);
    }

    /** Le motif de libellé qui a reconnu ce client, pour pouvoir le citer. */
    function motifDuLibelle(c) {
        const m = financementDuLibelle(c.tiers) || financementDuLibelle(c.compte);
        return m ? m.libelle : '';
    }

    /** Le financement que le libellé du compte désigne, s'il en désigne un. */
    function financementDuLibelle(libelle) {
        const n = R.norm(libelle || '');
        if (!n) return null;
        for (const m of MOTIFS_COMPTE) if (m.motif.test(n)) return m;
        return null;
    }


    /**
     * Les arbitrages que le libellé seul ne tranche pas.
     *
     * Trois familles, et une règle métier pour chacune :
     *  · France Travail — POEI quand le montant dépasse le seuil, AIF sinon,
     *    sauf si le dispositif est nommé quelque part : l'explicite l'emporte ;
     *  · OPCO — alternance dès que la facture est une Filiz, sinon ce que dit
     *    la facturation, et à défaut alternance ;
     *  · le type de client d'un OPCO ou de l'État — B2C-Entreprise par défaut,
     *    B2B seulement si la facturation le dit.
     */
    const SEUIL_POEI = 7000;

    /**
     * LE NUMÉRO DE L'ANCIEN GRAND LIVRE NOMME SON DISPOSITIF.
     *
     * « on utilise la règle AIF/POEI que lorsque tu ne sais pas c'est quoi la
     * ligne ; s'il y a un n° de facture tu sais c'est quoi ; si c'est juste un
     * paiement sans aucune info tu fais la règle », le 14/12/2026. Le seuil de
     * 7 000 € est donc un DERNIER recours, pas un arbitre : il ne départage
     * que ce qui ne porte aucune marque.
     *
     * Or ces numéros-là se nomment — FA-AIF-0000108, FA-POEI-0000163,
     * FA-TRAN-0105, FA-REG-…, FA-AGEPH-… — exactement comme FA-880 et
     * FCT-FILIZ : « la marque est dans sa numérotation, et sa numérotation ne
     * se trompe pas ». Huit lignes opposaient le numéro au montant — six
     * POEI de 6 400 à 6 800 €, deux AIF de 8 480 et 8 995 € : c'est le numéro
     * qui dit vrai.
     *
     * Seuls les préfixes réellement portés par le grand livre sont reconnus,
     * et seulement en tête de numéro : « FA-771 », « FACT-2405 » et « DV- »
     * n'en nomment aucun.
     */
    const dispositifDuNumero = numero => {
        const m = String(numero || '').trim()
            .match(/^fa[-_ ]?(poei|aif|cpf|transition|trans|tran|regions?|reg|agefiph|ageph)[-_ ]/i);
        if (!m) return null;
        const t = m[1].toLowerCase();
        return t === 'poei' ? 'POEI' : t === 'aif' ? 'AIF' : t === 'cpf' ? 'CPF'
            : t.startsWith('tran') ? 'TRANSITION'
            : t.startsWith('reg') ? 'REGION' : 'AGEFIPH';
    };

    /**
     * La facture est-elle une alternance ?
     *
     * Deux façons de le savoir, celles que vous employez : le numéro de
     * facture quand c'est une Filiz, et le champ personnalisé de Sellsy quand
     * c'est une « FACT-… ». Le second n'existe que si votre export porte la
     * colonne ; sans elle, seul le numéro parle.
     */
    function estAlternance(creance, o) {
        if (!creance) return false;
        if (creance.filiz) return true;
        const s = o && o.alternanceSellsy;
        if (!s || !s.size) return false;
        return !!(creance.cle && s.has(creance.cle));
    }

    function arbitrer(nom, creance, o) {
        // Ce que la facturation dit de cette facture, et à défaut de ce client :
        // les deux index sont passés par classer(), qui les a construits.
        const dit = c => (c && c.cle && o.parCleSellsy) ? o.parCleSellsy.get(c.cle) : null;
        // Le « Type de client » tel que la facturation l'écrit, sans passer par
        // la détection de dispositif : « POEI » et « B2C » ne se ramènent pas
        // au même financement, mais ils tranchent l'un comme l'autre.
        const dutBrut = c => (c && c.cle && o.brutSellsy ? o.brutSellsy.get(c.cle) : null)
            || (c && c.typeClientSellsy) || '';
        const ditDuClient = c => {
            const m = (c && o.parNomSellsy) ? o.parNomSellsy.get(R.norm(c.tiers || '')) : null;
            if (!m || !m.size) return null;
            // L'unanimité, pas la majorité : dès que la facturation range ce
            // client sous deux financements, elle ne tranche plus rien pour
            // les factures qu'elle n'a pas nommées elle-même.
            return m.size === 1 ? [...m.keys()][0] : null;
        };
        const explicite = R.detectFinancement(creance.qualif, o.rules);

        if (nom === 'poleEmploi') {
            // Le dispositif nommé fait foi, où qu'il soit écrit.
            if (explicite === 'POEI' || explicite === 'AIF') return explicite;
            // Et il est écrit dans le numéro quand la facture vient de
            // l'ancien grand livre : « s'il y a un n° de facture tu sais
            // c'est quoi », 14/12/2026.
            // Une facture sortie du grand livre laisse un solde SANS numéro
            // à lui : le numéro qu'elle portait est alors dans numeroDocument,
            // le document que CETTE écriture nomme. Sans cette lecture, le
            // crédit de 8 995 € qui porte FA-AIF-0000166 repartait en POEI par
            // le seul montant — contre sa règle : « s'il y a un n° de facture
            // tu sais c'est quoi », confirmée le 16/12/2026. Douze créances
            // France Travail étaient dans ce cas, dans les deux sens : six AIF
            // de 8 080 à 10 990 € rangées en POEI, trois POEI de 6 800 à
            // 6 982 € rangées en AIF.
            const duNumero = dispositifDuNumero(creance.numero)
                          || dispositifDuNumero(creance.numeroDocument);
            if (duNumero === 'POEI' || duNumero === 'AIF') return duNumero;
            const parFacture = dit(creance) || ditDuClient(creance);
            if (parFacture === 'POEI' || parFacture === 'AIF') return parFacture;

            // C'est la facturation qui tranche, et elle le fait presque
            // toujours. Sur les 424 factures France Travail que votre ancien
            // grand livre a classées, le « Type de client » de Sellsy dit
            // « POEI » 269 fois — dont 266 sont bien des POEI — et « B2C »
            // 140 fois, dont 140 sont des AIF, sans une exception. C'est le
            // dispositif même : la POEI passe par l'employeur, l'AIF est une
            // aide accordée à la personne.
            const brut = R.norm(dutBrut(creance) || '');
            if (brut) {
                if (/poei/.test(brut)) return 'POEI';
                if (/\baif\b/.test(brut)) return 'AIF';
                // Un particulier chez France Travail, c'est une AIF.
                if (/b2c|btc|perso/.test(brut)) return 'AIF';
            }

            // À défaut seulement, le montant. Il ne sépare que trois fois sur
            // quatre — une AIF à 8 490 € coexiste avec une POEI à 8 459 € —
            // mais il vaut mieux qu'un tirage au sort.
            const montant = Math.abs(creance.montant != null ? creance.montant : creance.resteDu || 0);
            return montant > SEUIL_POEI ? 'POEI' : 'AIF';
        }

        // Un client corporate dont le dispositif reste à préciser : la facture
        // Filiz en fait une alternance, un type explicite l'emporte sur tout.
        if (nom === 'corporate') {
            if (creance.filiz || estAlternance(creance, o)) return 'CORPORATE_ALTERNANCE';
            if (explicite) return explicite;
            // Plus de repli « Corporate — financement à préciser » : elle n'en
            // veut pas — « je ne veux pas de catégorie tampon ». Sans dispositif
            // nommé, la créance part « À classer » et se complète à la main.
            return dit(creance) || ditDuClient(creance) || null;
        }

        if (nom === 'opco') {
            // Un OPCO finance deux choses très différentes : le plan de
            // développement des compétences — une formation ordinaire, facturée
            // à l'OPCO — et l'alternance, prise en charge au niveau fixé par la
            // branche. Le payeur est le même dans les deux cas : ce n'est donc
            // pas lui qui tranche. Ce qui tranche, c'est la facture.
            //
            // Une Filiz payée par un OPCO donne « Alternance » en type de
            // client et « OPCO - Alternance » en sous-catégorie : votre règle,
            // sans exception. Elle passe avant tout le reste, y compris avant
            // l'ancien grand livre — qui range 59 de ces factures en « OPCO »
            // tout court, une trace ancienne que la règle corrige.
            if (creance.filiz) return 'OPCO_ALTERNANCE';
            // Le champ personnalisé de la facture, quand l'export le porte :
            // c'est lui qui dit l'alternance sur une facture « FACT-… », comme
            // le numéro Filiz la dit sur les autres.
            if (estAlternance(creance, o)) return 'OPCO_ALTERNANCE';
            if (explicite === 'OPCO' || explicite === 'OPCO_ALTERNANCE') return explicite;
            const parFacture = dit(creance) || ditDuClient(creance);
            if (parFacture === 'OPCO' || parFacture === 'OPCO_ALTERNANCE') return parFacture;
            // Ce que la facturation écrit en clair. « Alternance » ne se trouve
            // que sur des alternances — 47 fois sur 47 dans votre ancien grand
            // livre, jamais sur un plan de développement. À l'inverse « B2B »
            // désigne un plan 21 fois sur 23.
            const brut = R.norm(dutBrut(creance) || '');
            if (/alternance|apprenti|professionnalisation/.test(brut)) return 'OPCO_ALTERNANCE';
            if (/b2b|entreprise/.test(brut)) return 'OPCO';
            if (parFacture === 'ALTERNANCE' || parFacture === 'CORPORATE_ALTERNANCE') return 'OPCO_ALTERNANCE';
            // Et à défaut de tout, l'OPCO simple : c'est le cas le plus
            // fréquent quand rien ne dit « alternance ».
            return 'OPCO';
        }
        return null;
    }

    /**
     * Le type de client d'une créance : celui de sa sous-catégorie, sauf quand
     * la facturation en désigne un autre parmi ceux que la règle admet.
     */
    function typeDeClient(financement, o) {
        return R.categorieDe(financement, o && o.rules);
    }

    function indexerClassification(sources) {
        const o = sources || {};
        const parCle = new Map();       // numéro de facture Monday → financement
        const parSellsy = new Map();    // numéro de facture Sellsy → financement
        const parCompte = new Map();    // compte client → { fin: nb }
        const parTiers = new Map();     // identifiant du tiers → { fin: nb }
        // Un même client vit sous plusieurs comptes — « Noous finance » en a
        // deux, « ING BANK » aussi. Le nom les réunit là où le numéro les
        // sépare : ce qui a été classé d'un côté vaut de l'autre.
        const parNom = new Map();       // nom du client normalisé → { fin: nb }

        const compter = (carte, cle, fin) => {
            if (!cle || !fin) return;
            let m = carte.get(cle);
            if (!m) { m = new Map(); carte.set(cle, m); }
            m.set(fin, (m.get(fin) || 0) + 1);
        };
        const noter = (compte, fin, tiers, nom) => {
            compter(parCompte, compte, fin);
            compter(parTiers, tiers, fin);
            const n = R.norm(nom || '');
            if (n.length >= 4) compter(parNom, n, fin);
        };

        // 1. Monday : le financement y est établi par les règles métier.
        for (const f of (o.factures || [])) {
            if (f.cle && f.financement && f.financement !== 'CORPORATE') parCle.set(f.cle, f.financement);
        }
        // 2. Sellsy : « Type de client » nomme le dispositif pour toutes les
        //    factures émises, y compris celles que Monday ne suit pas.
        //    Elle vient après le référentiel qualifié, qui est du travail
        //    validé à la main : Sellsy décrit un client, le référentiel tranche
        //    une facture.
        for (const l of (o.sellsy || [])) {
            // Un champ personnalisé qui nomme le dispositif passe devant le
            // « Type de client » : il est écrit facture par facture, là où le
            // type décrit le client.
            let fin = R.detectFinancement(l.financementPersonnalise, o.rules)
                || R.detectFinancement(l.typeClient, o.rules);
            if (!fin) continue;
            // « Alternance » tout court ne dit pas qui paie. Chez une
            // entreprise — Safran, Bosch, Worldline, la MGEN — c'est une
            // Corporate - Alternance : votre ancien grand livre les range ainsi
            // 27 fois sur 27. L'OPCO, lui, est reconnu à son nom et n'arrive
            // pas jusqu'ici.
            if (fin === 'ALTERNANCE' && estEntreprise(l.client)) fin = 'CORPORATE_ALTERNANCE';
            for (const k of [l.cle, l.cleZoho]) {
                if (k && !parCle.has(k) && !parSellsy.has(k)) parSellsy.set(k, fin);
            }
        }
        // Le même travail, mais par nom de client : une créance dont le numéro
        // de facture ne se retrouve pas chez Sellsy y retrouve souvent son
        // client, et la facturation sait de quel type d'entreprise il s'agit.
        // C'est ce qui distingue « Corporate — financement à préciser » d'un
        // vrai B2B ou d'un B2C-Entreprise.
        const parNomSellsy = new Map();
        for (const l of (o.sellsy || [])) {
            const fin = R.detectFinancement(l.typeClient, o.rules);
            const n = R.norm(l.client || '');
            // Trois lettres suffisent à nommer une entreprise : « LHH » était
            // écartée par un minimum de quatre caractères, et ses 6 000 €
            // partaient en « À classer » alors que la facturation la connaît.
            if (!fin || n.length < 3) continue;
            let m = parNomSellsy.get(n);
            if (!m) { m = new Map(); parNomSellsy.set(n, m); }
            m.set(fin, (m.get(fin) || 0) + 1);
        }

        // Le statut que la facturation donne à la facture — « Payée »,
        // « Envoyée », « Annulée ». Votre colonne AW le cherche de la même
        // façon ; l'application l'a sous la main dès que Sellsy est chargé.
        const statutsSellsy = new Map();
        for (const l of (o.sellsy || [])) {
            const st = l.statutLabel || l.statut || '';
            if (!st) continue;
            for (const k of [l.cle, l.cleZoho]) if (k && !statutsSellsy.has(k)) statutsSellsy.set(k, st);
        }

        // Le « Type de client » brut de la facturation, pour les arbitrages
        // qui ne peuvent pas se satisfaire d'un financement déduit.
        const brutSellsy = new Map();
        // Les dates de formation : c'est la facturation qui les porte, et ce
        // sont elles qui font l'échéance. Sans elles, la balance âgée vieillit
        // sur la date de facture, qui ne dit rien du dispositif.
        const datesSellsy = new Map();
        // Les dates de formation que portent les factures Monday.
        //
        // Monday ne servait qu'à établir le financement d'une créance, jamais à
        // la dater — alors que ses tableaux portent « Début de service » et
        // « Fin de service ». Pour l'alternance, c'est le seul chemin : les
        // factures « FCT-FILIZ-… » sont émises par Filiz et n'existent pas dans
        // Sellsy, qui ne peut donc rien en dire. C'est aussi par là que le
        // fichier du financeur atteint la balance âgée comptable : il complète
        // Monday, et Monday complète la créance.
        const datesMonday = new Map();
        for (const f of (o.factures || [])) {
            if (!f.cle) continue;
            if (!f.dateDebutFormation && !f.dateFinFormation && !f.dateFacture) continue;
            if (datesMonday.has(f.cle)) continue;
            datesMonday.set(f.cle, {
                debut: f.dateDebutFormation || null,
                fin: f.dateFinFormation || null,
                facture: f.dateFacture || null,
            });
        }
        // Les factures que le champ personnalisé de Sellsy déclare en
        // alternance. C'est la source la plus sûre pour les factures « FACT-… »,
        // là où le numéro Filiz le dit pour les autres.
        const alternanceSellsy = new Set();
        for (const l of (o.sellsy || [])) {
            if (!l.alternance) continue;
            for (const k of [l.cle, l.cleZoho]) if (k) alternanceSellsy.add(k);
        }
        for (const l of (o.sellsy || [])) {
            // Deux clés pour la même facture : son numéro Sellsy, et son numéro
            // Zoho quand elle en a un. Les factures « FA-… » ne sont plus
            // émises mais vivent encore au grand livre, et c'est par là qu'on
            // retrouve leurs dates de formation.
            const cles = [l.cle, l.cleZoho].filter(Boolean);
            if (!cles.length) continue;
            const dates = (l.dateDebutService || l.dateFinService || l.dateFacture
                           || l.dateEcheance || l.email) ? {
                debut: l.dateDebutService || null,
                fin: l.dateFinService || null,
                facture: l.dateFacture || null,
                // L'échéance que porte la facturation : la première branche de
                // la colonne AA du classeur.
                echeance: l.dateEcheance || null,
                client: l.client || '',
                email: l.email || '',
            } : null;
            for (const k of cles) {
                if (l.typeClient && !brutSellsy.has(k)) brutSellsy.set(k, l.typeClient);
                if (!dates) continue;
                const prec = datesSellsy.get(k);
                if (!prec) { datesSellsy.set(k, { ...dates, _le: l.dateFacture || null }); continue; }
                // UN NUMÉRO ZOHO PEUT DÉSIGNER PLUSIEURS FACTURES SELLSY.
                //
                // « la facture d'origine a été modifiée par un avoir — ok,
                // prends la règle qu'il y avait dans l'ancienne balance âgée »,
                // 14/12/2026.
                //
                // Quand une facture est annulée par un avoir puis réémise, la
                // nouvelle garde le numéro Zoho de l'ancienne. Obami-n'galou
                // Gisèle en a trois : FACT-2405-01967 du 31/01/2024 (8 458 €),
                // annulée par AVR-2609-03338, réémise en FACT-2609-16133 du
                // 17/09/2026 (7 980 €), annulée par AVR-2610-03456, réémise en
                // FACT-2610-16380 du 13/10/2026 (8 458,80 €). L'écriture du
                // grand livre fait 8 458,00 € : c'est l'originale.
                //
                // Le code gardait la PREMIÈRE ligne rencontrée dans l'export,
                // dont l'ordre ne veut rien dire. Il a pris le 13/10/2026 —
                // postérieur de trois mois et demi à l'arrêté du 30/06 — et la
                // règle « facture émise après la fin de formation » a daté la
                // créance au 12/12/2026 : non échue, donc pas provisionnée.
                // 8 458 € de provision perdus sur une seule facture.
                //
                // La règle de l'ancienne balance âgée est celle de la facture
                // d'ORIGINE : la plus ancienne. Ses dates passent devant celles
                // de ses réémissions ; les autres continuent de combler ce
                // qu'elle laisse vide. Mesuré le 14/12/2026 : 167 numéros Zoho
                // sont portés par plusieurs factures Sellsy, 488 factures en
                // tout, dont FA-TRAN-0113 à lui seul vingt fois.
                const plusAncienne = dates.facture && (!prec._le || dates.facture < prec._le);
                if (plusAncienne) {
                    prec._le = dates.facture;
                    for (const champ of ['debut', 'fin', 'facture', 'echeance'])
                        if (dates[champ]) prec[champ] = dates[champ];
                }
                // Deux sources pour la même facture : Sellsy et Zoho. Aucune
                // ne remplace l'autre, chacune comble ce que l'autre laisse
                // vide — c'est la cascade de votre classeur, qui cherche
                // l'e-mail dans Sellsy!F, puis Sellsy!L, puis Zoho!L. Sans ce
                // complément, une ligne Sellsy sans e-mail bloquait celui de
                // Zoho, et le mandat de prélèvement restait introuvable.
                for (const champ of Object.keys(dates)) {
                    if (!prec[champ] && dates[champ]) prec[champ] = dates[champ];
                }
            }
        }
        // Les clients sous mandat de prélèvement : chez eux l'argent est appelé
        // à la fin de la formation, sans délai de paiement.
        // L'e-mail est la clé sûre — c'est celle du classeur de trésorerie — le
        // nom ne sert qu'à défaut, car il s'écrit de dix façons d'un fichier à
        // l'autre. Le préfixe « @ » évite qu'un nom et un e-mail se confondent.
        const mandats = new Map();
        for (const m of (o.mandats || [])) {
            const v = { etat: m.etatMandat || '', preleve: m.montantPreleve || 0,
                        nb: m.nbPrelevements || 0, cles: new Set() };
            if (m.email) mandats.set('@' + String(m.email).trim().toLowerCase(), v);
            const nom = R.norm(m.client || m.nom || '');
            if (nom && !mandats.has(nom)) mandats.set(nom, v);
            // GoCardless écrit « DIAW Mouhamed », le grand livre « Mouhamed
            // Diaw » : le même client, l'ordre du nom et du prénom en moins.
            // Une clé aux mots TRIÉS les réunit. Elle ne confond personne :
            // sur les 1 545 tiers du grand livre, aucune n'en désigne deux —
            // vérifié, et à condition de garder tous les mots, car jeter les
            // plus courts fondrait « ALLIANZ I.A.R.D » dans « ALLIANZ ».
            const trie = nom.split(/\s+/).filter(Boolean).sort().join(' ');
            if (trie && trie !== nom && !mandats.has('~' + trie)) mandats.set('~' + trie, v);
            // Le numéro de facture d'abord : c'est le seul des trois
            // rapprochements qu'elle a nommés qui ne confonde pas deux
            // homonymes, et l'export GoCardless le porte sur ses
            // prélèvements. Un e-mail ou un nom désignent le client ; un
            // numéro désigne la créance.
            for (const f of (m.factures || [])) {
                const k = f ? '#' + I.factureKey(f) : '';
                if (k.length > 1) { v.cles.add(k); if (!mandats.has(k)) mandats.set(k, v); }
            }
        }
        // Les factures que ses balances âgées remises aux commissaires
        // connaissent, pour savoir si l'absence d'un mandat sur l'une d'elles
        // est un silence ou une décision. Voir « LE MANDAT EST NOMMÉ FACTURE
        // PAR FACTURE » plus bas.
        const connues = new Set();
        for (const f of (o.facturesConnues || [])) {
            const k = f ? I.factureKey(f) : ''; if (k) connues.add(k);
        }
        return { parCle, parSellsy, parCompte, parTiers, parNom, parNomSellsy, brutSellsy,
                 datesSellsy, datesMonday, statutsSellsy, alternanceSellsy, mandats,
                 connues, noter };
    }

    /**
     * Classe les créances, puis propage par compte client.
     *
     * Un compte client dont toutes les factures connues relèvent du même
     * dispositif désigne ce dispositif pour ses factures inconnues : c'est la
     * classification que porte l'historique du grand livre. Un compte partagé
     * entre plusieurs dispositifs ne tranche rien — ses inconnues restent à
     * classer.
     */
    /**
     * « Alternance » tout court n'est pas un dispositif : sa règle du
     * 15/10/2026 veut qu'on le dispatche entre OPCO, Corporate et Perso selon
     * qui paie. Posé ici, au niveau du module, parce que trois chemins en ont
     * besoin : le classement des créances, celui des écritures héritées, et le
     * recalcul qui suit un reclassement à la main.
     */
    function dispatcherAlternance(c, fin) {
        if (fin !== 'ALTERNANCE') return fin;
        const paye = financementDuLibelle(c.tiers) || financementDuLibelle(c.compte);
        if (paye && (paye.fin === 'OPCO' || paye.fin === 'OPCO_ALTERNANCE')) return 'OPCO_ALTERNANCE';
        return (estEntreprise(c.tiers) || String(c.siren || '').trim())
            ? 'CORPORATE_ALTERNANCE' : 'PERSO_ALTERNANCE';
    }

    // Un mandat ne décide de l'échéance que s'il vient de votre colonne, pas
    // d'une devinette sur le libellé.
    const mandatDecide = c => !!c.mandatEtatFichier
        && c.origineMandat !== 'Grand livre (libellé de l’écriture)';

    /**
     * Les cinq champs qui datent une créance, pour un dispositif donné.
     *
     * Extrait de poser() pour qu'un reclassement à la main emprunte EXACTEMENT
     * le même chemin : sa décision du 20/10/2026, « il faut recalculer ». Sans
     * cela, une créance passée en POEI gardait la date calculée sous son
     * ancien dispositif — trois lignes Randstad et France Travail portaient
     * « fin de formation + 30 j » là où le barème POEI dit + 60.
     */
    // UN AVOIR GARDE SA PROPRE DATE.
    //
    // « garder la sienne, comme ce qui etait fait pour la balance agé que je
    // t'ai donné », 14/12/2026.
    //
    // Le mandat de prélèvement est une exception faite aux FACTURES : chez un
    // client prélevé l'argent est appelé automatiquement, donc la facture est
    // due trente jours après la fin de la formation. Un avoir n'est pas
    // appelé : il ne se prélève pas, il s'impute. Le classeur qu'elle a remis
    // aux commissaires ne laissait donc jamais le mandat dater un avoir — il
    // les datait tous au barème de leur dispositif.
    //
    // Mesuré sur l'arrêté du 30/06 : trois avoirs y perdaient leur
    // antériorité, re-datés « fin de formation + 30 j » et rendus jeunes —
    // AVR-2605-02982 (Marwan Zein, 10 791 € au crédit, son classeur le range
    // en 6 à 12 mois, la chaîne en 0 à 3), AVR-2509-01956 (Gilles Affaton,
    // 149 €, 12 à 18 mois) et AVR-2601-02452 (Dabé Koffi, 200 €, 4 à 6 mois).
    // Ensemble, 4 490 € de provision qui manquaient.
    //
    // Le mandat reste lu et reste affiché : le client EST prélevé. Il ne date
    // simplement plus un avoir.
    // Une créance « solde de lot » ne porte pas de numéro : son identité
    // serait celle d'une voisine. Le document qu'elle nomme, lui, est écrit —
    // c'est par là qu'elle va chercher ses dates de formation, et c'est par là
    // qu'on sait que ce reliquat EST un avoir. Sans cette lecture,
    // AVR-2605-02982 restait daté par le mandat de sa facture.
    const estAvoir = c => String(c && c.nature) === 'avoir'
        || EST_AVOIR.test(String((c && c.numero) || ''))
        || EST_AVOIR.test(String((c && c.numeroDocument) || ''));

    /**
     * « Financement personnel » porté par une personne morale : corrigé.
     *
     * Le nom de la raison sociale ou un SIREN renseigné suffisent à l'établir.
     * Perso-Alternance n'est pas touchée : « elle ne vaut que là où elle a été
     * posée à la main dans l'ancien grand livre ».
     */
    function redresserPersonneMorale(c, fin, origine) {
        if (fin !== 'BTC_PERSO' || !c) return fin;
        if (c.complement && c.complement.dispositif) return fin;
        if (/\bmain\b|d[ée]cision/i.test(String(origine || ''))) return fin;
        const morale = estEntreprise(c.tiers) || estEntreprise(c.compte)
            || !!String(c.siren || '').trim();
        return morale ? 'BTC_ENTREPRISE' : fin;
    }

    function datation(c, fin, o) {
        const ech = R.computeEcheance(
            { ...c, financement: fin, dateEcheanceSource: null,
              mandatGocardless: c.mandatGocardless || mandatDecide(c),
              dateEcheanceComptable: c.dateEcheanceLivre || null,
              dateEcheanceRepli: c.dateEcheanceRepli || c.dateEcheance || null,
              echeance1Jours: c.echeance1Jours || 0 },
            { rules: o.rules, prefereEcheanceMonday: false, grandLivre: true });
        const pose = c.complement && c.complement.echeance ? c.complement : null;
        const repliSeul = !pose && !ech.date && c.dateEcheance;
        return {
            dateEcheance: pose ? pose.echeance : (ech.date || c.dateEcheance || null),
            echeanceBase: pose ? 'saisieManuelle' : ech.baseUtilisee,
            echeanceOrigine: pose ? 'Saisie à la main'
                : (ech.origine || (repliSeul ? 'Grand livre' : null)),
            echeanceMotif: pose ? (pose.note || 'échéance posée à la main')
                : (ech.motif
                    || (repliSeul
                        ? 'aucun barème applicable — '
                          + R.motifEcheance1(c.echeance1Source, c.echeance1Jours || 0)
                        : null)
                    || (ech.origine === 'Grand livre' && c.echeance1Source
                        ? R.motifEcheance1(c.echeance1Source, c.echeance1Jours || 0)
                        : null)),
            echeanceJours: pose ? 0 : (ech.jours == null ? null : ech.jours),
        };
    }

    /**
     * Une créance reclassée à la main reprend la date que SON nouveau barème
     * lui donne. Rien d'autre ne bouge : ni son reste dû, ni son lettrage.
     */
    function redater(c, fin, o) {
        const f = dispatcherAlternance(c, fin);
        return { ...c, financement: f, typeClient: typeDeClient(f, o), ...datation(c, f, o),
                 dateEcheanceGrandLivre: c.dateEcheanceLivre || null };
    }

    function classer(ouvertes, sources) {
        const o = sources || {};
        const idx = indexerClassification(o);
        const ref = o.referentiel || {};

        // La qualification que porte le fichier courant n'est pas une
        // référence : sur l'extrait de septembre, elle venait d'une ancienne
        // balance collée à côté, et ne valait donc que pour la période
        // précédente. Elle est retenue — elle a le mérite d'exister — mais
        // derrière les sources qui font foi, et son origine est nommée pour
        // qu'elle se vérifie.
        // Ce que porte le fichier courant, et ce que portaient les fichiers
        // précédents, sont de même nature : lus, non vérifiés.
        const propre = c => (c.qualif ? R.detectFinancement(c.qualif, o.rules) : null)
            || entree(c, 'fichier');
        // Le référentiel, lui, ne fait foi que pour ce qui y a été validé à la
        // main : c'est le travail déjà fait qui se réutilise. Ce qu'un fichier
        // y a seulement déposé reste marqué comme tel et passe bien plus bas —
        // une colonne de qualification collée d'un ancien tableau n'est pas une
        // référence, elle est une piste.
        const entree = (c, source) => {
            const v = c.cle ? ref[c.cle] : null;
            if (!v) return null;
            // Format historique : une simple chaîne, qui valait pour du validé.
            const src = typeof v === 'string' ? 'valide' : (v.source || 'valide');
            const fin = typeof v === 'string' ? v : v.fin;
            return src === source ? (fin || null) : null;
        };
        const duReferentiel = c => entree(c, 'valide');
        // Ce que vous avez complété à la main sur cette créance : une date de
        // formation qui manquait, ou, en dernier recours, une échéance posée
        // directement.
        //
        // Une date de formation n'est pas une échéance : c'est un fait sur la
        // formation, et c'est VOTRE règle de dispositif qui décide ensuite
        // quoi en faire. La compléter rend donc son barème applicable, au lieu
        // de le contourner — c'est la façon dont il faut combler un trou.
        // L'échéance posée à la main, elle, court-circuite la règle : elle
        // reste possible pour les lignes qu'aucune formation ne date, mais
        // elle est nommée comme telle dans la justification.
        const complement = c => {
            const v = c.cle ? ref[c.cle] : null;
            if (!v || typeof v === 'string') return null;
            if ((v.source || 'valide') !== 'valide') return null;
            if (!v.debutFormation && !v.finFormation && !v.echeance) return null;
            return {
                debut: v.debutFormation ? R.parseDate(v.debutFormation) : null,
                fin: v.finFormation ? R.parseDate(v.finFormation) : null,
                echeance: v.echeance ? R.parseDate(v.echeance) : null,
                note: v.note || '',
                le: v.le || '',
            };
        };
        // Le libellé du compte, seul ou presque : « B2c - cpf », « CAISSE DES
        // DEPOTS », « DR Pôle Emploi Occitanie ». Il couvre à lui seul 44 %
        // des lignes de l'ancien grand livre classé.
        // Les arbitrages ont besoin de ce que sait la facturation : le type
        // porté par la facture, et à défaut celui du client.
        const oArb = Object.assign({}, o, {
            parCleSellsy: idx.parSellsy, parNomSellsy: idx.parNomSellsy,
            brutSellsy: idx.brutSellsy, alternanceSellsy: idx.alternanceSellsy });
        const duLibelle = c => {
            const m = financementDuLibelle(c.tiers) || financementDuLibelle(c.compte);
            if (!m) return null;
            return m.arbitrage ? (arbitrer(m.arbitrage, c, oArb) || m.fin) : m.fin;
        };

        // Les règles écrites à la main passent juste après ce qui est établi
        // facture par facture : elles sont délibérées, mais un rapprochement
        // nominatif reste plus précis qu'un motif.
        // Le mandat qui décide de l'échéance est le vôtre : votre colonne
        // d'extrait, ou l'export GoCardless retrouvé par l'e-mail. Un mandat
        // simplement CITÉ dans le libellé d'une écriture ne décide de rien.
        //
        // Le commentaire d'à côté l'annonçait déjà — « montrés et exportés,
        // sans changer l'échéance » — mais le code faisait l'inverse : il
        // recopiait le mandat deviné dans mandatEtatFichier, et la branche
        // prioritaire « mandat en place → échéance = fin de formation, sans
        // délai » se déclenchait. 409 créances étaient redatées ainsi, dont
        // 370 avancées, alors que votre colonne de mandat est vide sur la
        // totalité de l'extrait. Les rapprocher de votre classeur en gagne 187.
        const mandatQuiDecide = c => !!c.mandatEtatFichier
            && c.origineMandat !== 'Grand livre (libellé de l’écriture)';

        const desRegles = c => {
            const hit = financementParRegles(c, o.regles);
            return hit ? hit : null;
        };

        // Apprentissage : ce que chaque compte et chaque tiers contiennent de
        // déjà classé, quelle qu'en soit la source.
        for (const c of ouvertes) {
            const parRegle = desRegles(c);
            const fin = (c.cle ? idx.parCle.get(c.cle) : null) || duReferentiel(c)
                || (parRegle && parRegle.financement)
                || (c.cle ? idx.parSellsy.get(c.cle) : null) || propre(c);
            if (fin) idx.noter(c.compte, fin, c.identifiantTiers, c.tiers);
        }
        for (const l of (o.historique || [])) {
            const fin = l.cle ? idx.parCle.get(l.cle) : null;
            if (fin) idx.noter(l.compte, fin, l.identifiantTiers, l.tiers);
        }

        // Ce qu'un client a déjà été classé ailleurs vaut pour le reste de ses
        // créances : c'est la règle, l'exception étant le compte réellement
        // partagé entre deux dispositifs. Et il faut l'unanimité : un seul
        // financement connu sur le compte tranche pour ses lignes muettes ;
        // dès qu'il y en a deux, le compte est justement l'exception, et rien
        // n'est décidé — la ligne part « à compléter » plutôt qu'au dispositif
        // le plus fréquent, qui la contredirait une fois sur quatre.
        const dominant = (carte, cle) => {
            const m = cle ? carte.get(cle) : null;
            if (!m || !m.size) return null;
            return m.size === 1 ? [...m.keys()][0] : null;
        };
        const unique = dominant;

        // Le type de client de la facturation voyage avec la créance : c'est
        // lui qui arbitre entre B2C-Entreprise et B2B sur un OPCO ou l'État.
        const avecSellsy = c => {
            // Un solde de compte n'a pas de clé à lui, mais il peut citer une
            // facture : elle sert alors de clé pour aller chercher les dates.
            // « Pour les date d'echeance il faut etre précis et ne récup que
            // les infos de la ligne » — 20/10/2026. Une créance sans identité
            // de facture peut tout de même NOMMER un document : c'est le cas
            // d'un avoir, et c'est son document à elle. Elle va donc y chercher
            // ses dates, et nulle part ailleurs.
            const cle = c.cle || c.cleDocument || null;
            const d = cle ? idx.datesSellsy.get(cle) : null;
            const type = cle ? idx.brutSellsy.get(cle) : null;
            // Ce que Monday sait de la formation. Sur l'alternance, c'est la
            // seule source : les factures « FCT-FILIZ-… » ne passent pas par
            // Sellsy. Elle ne remplit que les vides, après l'extrait et après
            // la facturation.
            const m = cle ? idx.datesMonday.get(cle) : null;
            // Ce que vous avez complété à la main sur cette créance.
            const comp = complement(c);
            // Même sans rien trouver à la facturation, l'échéance doit suivre
            // la colonne AA jusqu'au bout : la date lue dans le libellé, puis
            // la date de l'écriture, puis l'enregistrement en dernier recours
            // (22/10/2026). Sortir ici privait d'échéance mille
            // sept cents créances sur un extrait sans colonne d'échéance.
            // LE MANDAT SE CHERCHE AVANT TOUT LE RESTE.
            //
            // Il se cherchait APRÈS ce raccourci : une créance que Sellsy ne
            // connaît pas — un vieux numéro Zoho, un solde de compte — sortait
            // d'ici sans qu'on ait seulement regardé si son client est
            // prélevé. Or le mandat appartient au CLIENT, pas à la facture :
            // il se lit sur son nom, et le nom, le grand livre le porte.
            // Mesuré : 480 créances que l'export GoCardless connaît n'étaient
            // pas reconnues, dont une facture dont la date change vraiment.
            const email = (d && d.email) ? '@' + d.email : '';
            // LES DEUX NOMS, celui de la facturation ET celui du grand livre.
            // Le code ne tentait que le premier : Sellsy écrit « Mme Kessie
            // Raissa Kuyo » là où GoCardless et le grand livre écrivent
            // « Kessie Raissa Kuyo », et la civilité suffisait à perdre le
            // mandat. Les deux désignent le même client, et c'est au client
            // qu'appartient le mandat.
            //
            // Pour chacun, la graphie telle quelle puis ses mots TRIÉS : deux
            // clients s'appelaient à l'envers d'un fichier à l'autre
            // (« DIAW Mouhamed » / « Mouhamed Diaw »). Le tri ne confond
            // personne — sur les 1 545 tiers du grand livre, aucune clé triée
            // n'en désigne deux.
            const noms = [];
            for (const n of [(d && d.client) || '', c.tiers || '']) {
                const v = R.norm(n);
                if (!v || noms.includes(v)) continue;
                noms.push(v);
                const t = v.split(/\s+/).filter(Boolean).sort().join(' ');
                if (t !== v) noms.push('~' + t);
            }
            // Le numéro de facture passe devant l'e-mail et les noms : il
            // désigne la créance elle-même, là où les autres ne désignent que
            // le client.
            //
            // LE NUMÉRO QUE PORTE LA LIGNE COMPTE AUTANT QUE LA CLÉ.
            //
            // Une créance dont la clé est positionnelle — un solde de lot, une
            // ligne d'un compte collectif — nomme quand même sa facture, et
            // mandats.json la connaît par ce numéro-là : l'entrée des comptes
            // collectifs n'a ni e-mail ni nom, elle n'a que des numéros.
            // Mesuré au 30/06 : quatre-vingt-une créances que ses balances
            // remises datent « Rang 2 · mandat » sortaient au barème faute de
            // chercher ce numéro, dont FA-550-3268 qui déplace vraiment la
            // provision. Et aucune créance ne prend le mandat qu'elles ne lui
            // donnent pas : vérifié, zéro sur dix-neuf mille.
            const sonNumero = I.factureKey(c.numero || c.numeroDocument || '');
            const parCle = (c.cle && idx.mandats.get('#' + c.cle)) || null;
            const parNum = (sonNumero && idx.mandats.get('#' + sonNumero)) || null;
            let gcl = parCle || parNum || (email && idx.mandats.get(email)) || null;
            const parSonNumero = !!(parCle || parNum);
            if (!gcl) for (const n of noms) { gcl = idx.mandats.get(n); if (gcl) break; }
            // ── LE MANDAT EST NOMMÉ FACTURE PAR FACTURE ──
            //
            // « garder la sienne, comme ce qui etait fait pour la balance agé
            // que je t'ai donné », 14/12/2026. « Nan je ne veux pas d'écart »,
            // le même jour.
            //
            // mandats.json ne dit pas seulement QUI est prélevé : il dit SUR
            // QUELLES FACTURES, parce qu'il a été reconstitué des balances
            // âgées remises aux commissaires, ligne par ligne. Le mandat était
            // pourtant appliqué au CLIENT tout entier dès que son nom
            // correspondait — et une créance que ses balances connaissent
            // SANS mandat se retrouvait datée « fin de formation + 30 j »
            // alors qu'elle était au barème dans ce qu'elle a remis.
            //
            // Vérifié sur les six clients dont un avoir diverge au 30/06, six
            // fois sur six : Marwan Zein ne porte que FACT-2511-12286, Gilles
            // Affaton que FACT-2505-09504, Dabé Koffi que FACT-2512-12788— et
            // leurs avoirs sont au barème dans sa balance ; Bernadin MEL porte
            // AVR-2507-01717, Faez Bouzomita CN-01254, Moulay-Driss MAATADIRI
            // CN-00834 — et ces trois avoirs-là y sont sous mandat.
            //
            // Le refus ne vaut que pour une facture que ses classeurs
            // CONNAISSENT : une facture émise depuis, qu'ils n'ont jamais vue,
            // garde le mandat de son client. Sans cette garde, toute la
            // facturation postérieure au 30/09 le perdrait.
            if (gcl && !parSonNumero && gcl.cles && gcl.cles.size && sonNumero
                && !gcl.cles.has('#' + sonNumero) && idx.connues.has(sonNumero)) gcl = null;
            const sousMandat = !!(gcl && gcl.etat) || mandatQuiDecide(c);

            if (!d && !type) {
                // Monday peut malgré tout porter les dates de formation : les
                // abandonner ici, c'était renoncer à dater toute l'alternance.
                const comp0 = comp;
                // ── UNE CRÉANCE SANS AUCUNE BASE PREND CELLE DE LA FACTURE
                //    QU'ELLE NOMME ──
                //
                // « nan je ne veux pas d'écart », 14/12/2026.
                //
                // Une créance qui n'a ni clé de facture, ni Monday, ni
                // complément, ni la moindre date à elle se datait sur sa propre
                // écriture — « Rang 4 · base manquante » — alors qu'elle NOMME
                // une facture dont la facturation connaît les dates. Son
                // classeur du 30/06 la range au barème du dispositif sur le
                // début de formation de cette facture-là.
                //
                // Le secours ne s'ouvre QUE là où il n'y a rien d'autre : une
                // créance qui porte la moindre base garde la sienne, et les
                // dates du libellé de pièce restent écartées. Mesuré au 30/06 :
                // une seule créance en profite, le solde du lot « a » du compte
                // 411C0008512019 (Steven Francois), 53,08 € de provision.
                const rienPourDater = !m && !comp0 && !c.dateDebutFormation
                    && !c.dateFinFormation && !c.dateFactureFacturation;
                const dNomme = (rienPourDater && sonNumero)
                    ? (idx.datesSellsy.get(sonNumero) || null) : null;
                const base = {
                    ...c,
                    ...((m || comp0 || dNomme) ? {
                        dateDebutFormation: (comp0 && comp0.debut) || c.dateDebutFormation
                            || (m ? m.debut : null) || (dNomme ? dNomme.debut : null) || null,
                        dateFinFormation: (comp0 && comp0.fin) || c.dateFinFormation
                            || (m ? m.fin : null) || (dNomme ? dNomme.fin : null) || null,
                        dateFactureFacturation: c.dateFactureFacturation
                            || (m ? m.facture : null) || (dNomme ? dNomme.facture : null) || null,
                        complement: comp0 || null,
                    } : {}),
                    mandatGocardless: sousMandat,
                    mandatGcl: gcl ? gcl.etat : (c.mandatGcl || ''),
                    preleveGcl: gcl ? gcl.preleve : (c.preleveGcl || 0),
                    nbPrelevementsGcl: gcl ? gcl.nb : (c.nbPrelevementsGcl || 0),
                };
                return base.dateEcheance ? base
                    : { ...base, dateEcheance: echeanceDuRepli(base) };
            }
            return {
                ...c,
                typeClientSellsy: type || c.typeClientSellsy,
                statutSellsy: (c.cle ? idx.statutsSellsy.get(c.cle) : '') || c.statutSellsy || '',
                // Les colonnes AO, AP et AQ du classeur sont cette recherche-là :
                // le numéro de facture dans la base Sellsy, puis dans celle de
                // Zoho. L'extrait les porte déjà calculées — ce sont elles qui
                // font foi, pour que la balance se recoupe avec le classeur.
                // La facturation ne complète que ce que l'extrait ignore et que
                // l'échéance comptable ne rattrape pas.
                // Les dates de formation viennent toujours de la facturation
                // quand l'extrait ne les porte pas.
                //
                // Elles étaient reprises à une condition : que la créance n'ait
                // pas déjà d'échéance comptable. L'idée était de ne pas
                // contredire l'extrait ; l'effet était de jeter la seule
                // donnée qui permette d'appliquer vos règles. Sur les 145
                // créances AIF ouvertes, deux seulement avaient une fin de
                // formation — alors que Sellsy la porte pour 134 d'entre
                // elles. La règle « fin de formation + 60 » ne pouvait donc
                // pas s'appliquer, et l'échéance retombait sur celle du grand
                // livre, qui ne sait rien du dispositif.
                //
                // Une date de formation n'est pas une échéance concurrente :
                // c'est un fait sur la formation. Elle est reprise, et c'est
                // la règle du dispositif qui décide ensuite quoi en faire.
                // Ce que vous avez complété à la main passe devant tout le
                // reste : c'est du travail déjà fait, pas une déduction.
                dateDebutFormation: (comp && comp.debut) || c.dateDebutFormation
                    || (d ? d.debut : null) || (m ? m.debut : null) || null,
                dateFinFormation: (comp && comp.fin) || c.dateFinFormation
                    || (d ? d.fin : null) || (m ? m.fin : null) || null,
                complement: comp || null,
                dateFactureFacturation: c.dateFactureFacturation || (d ? d.facture : null) || (m ? m.facture : null) || null,
                // AA : l'échéance du grand livre, sinon le repli — la date lue
                // dans le libellé, sinon celle de l'écriture, sinon
                // l'enregistrement — avec le délai qu'il porte : trente jours
                // sur une facture datée de sa colonne « Date », 22/10/2026.
                //
                // L'échéance que porte l'export de facturation a été retirée de
                // cette liste. Elle s'y glissait en deuxième position et servait
                // ensuite de base de calcul — c'est-à-dire qu'une date trouvée
                // dans un fichier se substituait au recalcul, exactement ce que
                // votre règle interdit. Sellsy reste la source des dates de
                // FORMATION, qui sont des faits ; son échéance à elle, non.
                dateEcheance: c.dateEcheance || echeanceDuRepli(c) || null,
                // Le mandat change la règle d'échéance ; le montant prélevé dit
                // ce qui est déjà rentré par ce canal, rejets exclus.
                // Le mandat qui décide de l'échéance est celui que vous
                // retenez : l'export GoCardless retrouvé par l'e-mail, ou la
                // colonne de mandat de votre extrait.
                //
                // Le grand livre en connaît d'autres — il cite l'identifiant du
                // mandat dans le libellé de 1 316 écritures — mais les prendre
                // pour argent comptant éloigne la balance de votre classeur :
                // la concordance d'échéance tombe de 96 % à 92 %. Ils sont donc
                // montrés et exportés, sans changer l'échéance : c'est à vous
                // de trancher, pas à l'application de décider en silence.
                mandatGocardless: sousMandat,
                etatMandat: gcl ? gcl.etat : '',
                montantPreleve: (gcl && gcl.preleve) || c.preleveLivre || 0,
                nbPrelevements: (gcl && gcl.nb) || c.nbPrelevementsLivre || 0,
            };
        };

        // L'échéance se recalcule sur la règle du dispositif, comme dans le
        // classeur de trésorerie : le grand livre porte une date d'échéance,
        // mais elle vient de la facturation et ignore le dispositif. Elle reste
        // le dernier recours, quand aucune date de formation n'est connue.
        // La preuve : ce qui, concrètement, a décidé du classement. Sans elle,
        // « Ancien grand livre (identifiant du tiers) » ne se vérifie pas —
        // avec elle, on lit la valeur qui a été reprise.
        const poser = (c, fin, origine, preuve) => {
            // Le dispatch de l'alternance et la datation sont posés au niveau
            // du module : le reclassement à la main emprunte le même chemin.
            fin = dispatcherAlternance(c, fin);
            // UNE ENTREPRISE NE SE FINANCE PAS ELLE-MÊME.
            //
            // « fais en sorte que l'on retombe sur les bons éléments »,
            // 14/12/2026.
            //
            // « Financement personnel » veut dire que l'apprenant paie de sa
            // poche : l'argent est appelé au démarrage, sans délai, et la
            // provision court au taux du particulier. Une SAS, un cabinet de
            // conseil, une banque ne sont jamais dans ce cas — quand une
            // entreprise paie la formation d'un salarié, c'est « B2C -
            // Entreprise », et c'est ce que porte la balance âgée remise aux
            // commissaires.
            //
            // Le classement venait du type de client de la facturation, et
            // « il peut y avoir des erreurs sur Sellsy » (21/10/2026). Mesuré
            // sur l'arrêté du 30/06 : 25 créances, 12 761,53 € de reste dû —
            // Arthur hunt consulting, HILLROM SAS, Primonial Ingénierie,
            // LHH Altedia, Arena, TEREOS PARTICIPATIONS, UMANITY — toutes
            // rangées en « B2C - Entreprise » dans son classeur.
            //
            // Ce que vous avez posé à la main passe devant : un complément ou
            // une décision enregistrée n'est jamais redressé.
            fin = redresserPersonneMorale(c, fin, origine);
            return {
                ...c, financement: fin, origineClassement: origine,
                preuveClassement: preuve == null ? '' : String(preuve),
                typeClient: typeDeClient(fin, o),
                ...datation(c, fin, o),
                // L'échéance que portait le grand livre, avant tout recalcul.
                dateEcheanceGrandLivre: c.dateEcheanceLivre || null,
                // La trace de ce que vous avez complété : le jour, la note, et
                // ce qui a été fourni. Sans elle, l'auditeur voit une date
                // sortie de nulle part.
                complementLe: c.complement ? (c.complement.le || '') : '',
                complementNote: c.complement ? (c.complement.note || '') : '',
                complementQuoi: c.complement
                    ? [c.complement.debut ? 'début de formation' : null,
                       c.complement.fin ? 'fin de formation' : null,
                       c.complement.echeance ? 'échéance' : null].filter(Boolean).join(', ')
                    : '',
            };
        };

        // Ce qu'une balance déjà classée a appris, rapporté sur la nouvelle.
        //
        // Elle entre par la porte de « l'ancien grand livre » : c'est la même
        // nature de source — du classement que vous avez fait — et elle prend
        // donc le même rang dans la cascade, le numéro de facture d'abord,
        // puis l'identifiant du tiers, puis le compte. Rien n'écrase ce que
        // l'extrait courant porte déjà : on ne comble que les vides.
        const appris = o.appris || null;
        const reporter = c => {
            if (!appris) return c;
            const a = { ...(c.ancien || {}) };
            let touche = false;
            if (!a.numero && c.cle && appris.factures && appris.factures[c.cle]) {
                a.numero = appris.factures[c.cle]; touche = true;
            }
            if (!a.tiers && c.identifiantTiers && appris.tiers && appris.tiers[c.identifiantTiers]) {
                a.tiers = appris.tiers[c.identifiantTiers].qualif; touche = true;
            }
            if (!a.compte && c.compte && appris.comptes && appris.comptes[c.compte]) {
                a.compte = appris.comptes[c.compte].qualif; touche = true;
            }
            return touche ? { ...c, ancien: a } : c;
        };

        return ouvertes.map(brut => {
            const c = reporter(avecSellsy(brut));
            // Vos lignes d'abord.
            //
            // « Tu dois prendre mes lignes comme base si je les ai déjà
            // rangées. » La facture Monday passait devant le référentiel
            // qualifié et devant votre colonne de classement : une créance que
            // vous aviez rangée à la main pouvait être reclassée par une
            // déduction de l'application. L'ordre est inversé — d'abord ce que
            // vous avez tranché sur cette créance-là, ensuite seulement ce que
            // l'application sait en déduire.
            const parAncien = quoi => {
                const v = c.ancien ? c.ancien[quoi] : '';
                return v ? R.detectFinancement(v, o.rules) : null;
            };
            const refFin = duReferentiel(c);
            if (refFin) return poser(c, refFin, 'Référentiel qualifié', 'Validé à la main sur ' + (c.numero || ''));
            // Une facture « FA-880 » est une alternance : la marque est dans sa
            // numérotation, et sa numérotation ne se trompe pas. Comme pour
            // Filiz, les autres sources ne servent plus qu'à choisir LAQUELLE —
            // OPCO, Corporate ou Perso — sans pouvoir la faire sortir de
            // l'alternance : une photo de septembre ou un type de client Sellsy
            // ne pèsent pas contre le numéro que la facture porte.
            if (/^fa-?880/i.test(String(c.numero || '').trim())) {
                const dit = parAncien('numero')
                    || (c.cle ? idx.parCle.get(c.cle) : null)
                    || (c.qualif ? R.detectFinancement(c.qualif, o.rules) : null)
                    || parAncien('tiers') || parAncien('compte');
                // Laquelle des trois ? Le payeur tranche, comme pour Filiz :
                // une alternance réglée par un OPCO est une OPCO - Alternance.
                // « Alternance » tout court n'est pas une sous-catégorie —
                // elle le dit le 15/10/2026 — donc à défaut la créance part
                // « à compléter » plutôt que dans un fourre-tout.
                const paye880 = financementDuLibelle(c.tiers) || financementDuLibelle(c.compte);
                const fin = (dit === 'OPCO' || dit === 'OPCO_ALTERNANCE') ? 'OPCO_ALTERNANCE'
                    : (dit === 'PERSO_ALTERNANCE' || dit === 'CORPORATE_ALTERNANCE') ? dit
                    : (paye880 && (paye880.fin === 'OPCO' || paye880.fin === 'OPCO_ALTERNANCE'))
                        ? 'OPCO_ALTERNANCE' : 'ALTERNANCE';
                return poser(c, fin, 'Numéro FA-880 (alternance)',
                    (c.numero || '') + (dit ? ' · précisée par : ' + dit
                        : (paye880 ? ' · payée par un OPCO : ' + (c.tiers || c.compte) : '')));
            }
            // Une facture Filiz est une alternance, sans exception, et cela
            // passe AVANT tout le reste. « Filiz c'est de l'alternance, c'est
            // sûr, c'est une loi prioritaire », le 15/10/2026 : la marque est
            // dans le numéro même — « FCT-FILIZ-DST-2025-276 ».
            //
            // La règle vivait plus bas, après la facture Monday et après vos
            // règles de libellé : l'une et l'autre pouvaient donc sortir une
            // Filiz de l'alternance. Les sources qui restent ne servent qu'à
            // choisir LAQUELLE — celle d'un OPCO, celle facturée à l'entreprise,
            // ou celle que le salarié paie — sans pouvoir la faire sortir.
            if (c.filiz) {
                const dit = parAncien('numero') || parAncien('tiers') || parAncien('compte');
                // Qui paie tranche quand l'ancien grand livre se tait : une
                // alternance réglée par un OPCO est une OPCO - Alternance, une
                // alternance facturée à l'entreprise est une Corporate.
                // Sanofi, Safran et la SNCF paient les leurs directement ;
                // AKTO, Atlas et OPCO 2i paient les leurs. Sur un extrait brut,
                // sans vos colonnes, c'est la seule chose qui le dise — et sans
                // elle 165 alternances d'OPCO passaient pour des Corporate.
                const paye = financementDuLibelle(c.tiers) || financementDuLibelle(c.compte);
                const parPayeur = paye && (paye.fin === 'OPCO' || paye.fin === 'OPCO_ALTERNANCE')
                    ? 'OPCO_ALTERNANCE' : null;
                const fin = (dit === 'OPCO' || dit === 'OPCO_ALTERNANCE') ? 'OPCO_ALTERNANCE'
                    : (dit === 'PERSO_ALTERNANCE' || dit === 'CORPORATE_ALTERNANCE') ? dit
                    : parPayeur || 'CORPORATE_ALTERNANCE';
                return poser(c, fin, 'Facture Filiz : alternance',
                    (c.numero || 'mention « Filiz »')
                    + (dit ? ' · ancien grand livre : ' + nomDuFinancement(dit, o.rules)
                           : (parPayeur ? ' · payée par un OPCO : ' + (c.tiers || c.compte) : '')));
            }
            // LE NUMÉRO NOMME SON DISPOSITIF — comme FA-880, comme Filiz.
            //
            // « s'il y a un n° de facture tu sais c'est quoi », 14/12/2026.
            // FA-AIF-…, FA-POEI-…, FA-TRAN-…, FA-REG-…, FA-AGEPH- : la marque
            // est dans la numérotation de l'ancien grand livre, et elle vaut
            // ici ce qu'elle vaut pour une Filiz.
            const nommeParLeNumero = dispositifDuNumero(c.numero);
            if (nommeParLeNumero) return poser(c, nommeParLeNumero,
                'Numéro de facture (ancien grand livre)',
                (c.numero || '') + ' : ' + nomDuFinancement(nommeParLeNumero, o.rules));
            // Votre colonne de classement, sur cette facture précise : c'est du
            // travail déjà fait, pas une déduction.
            const ancienNumDAbord = parAncien('numero');
            if (ancienNumDAbord && !c.filiz) {
                return poser(c, ancienNumDAbord, 'Ancien grand livre (n° de facture)',
                    nomDuFinancement(c.ancien.numero, o.rules));
            }
            const direct = c.cle ? idx.parCle.get(c.cle) : null;
            if (direct) return poser(c, direct, 'Facture', 'Facture Monday ' + (c.numero || ''));
            const parRegle = desRegles(c);
            if (parRegle) return poser(c, parRegle.financement, 'Règle : ' + etiquetteRegle(parRegle.regle),
                etiquetteRegle(parRegle.regle));
            // Les deux autres recherches de vos formules — l'identifiant du
            // tiers désigne un client, le compte une famille de clients. Moins
            // précises que le numéro de facture, elles restent après les règles.
            const ancienNum = parAncien('numero');
            if (ancienNum) return poser(c, ancienNum, 'Ancien grand livre (n° de facture)',
                nomDuFinancement(c.ancien.numero, o.rules));
            const ancienTiers = parAncien('tiers');
            if (ancienTiers) return poser(c, ancienTiers, 'Ancien grand livre (identifiant du tiers)',
                nomDuFinancement(c.ancien.tiers, o.rules));
            const ancienCompte = parAncien('compte');
            if (ancienCompte) return poser(c, ancienCompte, 'Ancien grand livre (compte client)',
                nomDuFinancement(c.ancien.compte, o.rules));
            const libelle = duLibelle(c);
            if (libelle) return poser(c, libelle, 'Libellé du compte', motifDuLibelle(c));
            // Un règlement passé par GoCardless ou Stripe est un paiement de
            // particulier : ces canaux ne servent qu'au financement personnel.
            // Le libellé de l'écriture le dit — « VIR SEPA RECU /FRM … »,
            // « Charge: Receipt: … » — même quand le compte ne dit rien.
            if (PAIEMENT_PERSO.test(R.norm(c.libelle || ''))) {
                return poser(c, 'BTC_PERSO', 'Réglée par GoCardless ou Stripe',
                    (R.norm(c.libelle || '').match(PAIEMENT_PERSO) || [''])[0]);
            }
            // « B2C » TOUT SEUL N'EST PAS UN DISPOSITIF, C'EST UN PÉRIMÈTRE.
            //
            // « le B2C de sellsy peut etre aif, transition pro, region, cpf,
            // financement perso, agefiph — si tu ecarte ttes les autres
            // possibilités tu peux laisser B2C », le 14/12/2026.
            //
            // La colonne « Type de client » de Sellsy porte « B2C » sur 12 534
            // factures : c'est la valeur la plus fréquente du fichier, et elle
            // dit seulement que le client est un particulier. Le dispositif,
            // lui, reste à trouver parmi les six. Lue comme une réponse, elle
            // passait devant la colonne de sous-catégorie du grand livre et
            // devant les autres factures du même compte — c'est-à-dire devant
            // ce qui, précisément, aurait pu nommer le CPF ou la Transition
            // Pro. Elle ne tranche donc plus qu'en DERNIER, par élimination.
            //
            // Une valeur explicite — « B2C - Entreprise », « POEI »,
            // « Alternance », « B2B », « Interne » — garde son rang : elle, elle
            // répond.
            const brutSellsy = (c.cle ? idx.brutSellsy.get(c.cle) : '') || '';
            const b2cNu = /^(b2c|btc)$/.test(R.norm(brutSellsy));
            const sellsy = c.cle ? idx.parSellsy.get(c.cle) : null;
            if (sellsy && !b2cNu) return poser(c, sellsy, 'Type de client (facturation)', brutSellsy);
            // La facture n'est pas chez Sellsy, mais le client y est : son type
            // vaut pour cette créance-là aussi.
            const sellsyNom = dominant(idx.parNomSellsy, R.norm(c.tiers || ''));
            if (sellsyNom && !(b2cNu && sellsyNom === 'BTC_PERSO'))
                return poser(c, sellsyNom, 'Type de client (même client chez Sellsy)', c.tiers || '');
            const fichier = propre(c);
            if (fichier) return poser(c, fichier, 'Héritée du fichier (à vérifier)', c.qualif || '');
            // Un compte qui porte un SIREN est une entreprise immatriculée :
            // sur les 303 comptes du référentiel qui en ont un, 3 seulement
            // relèvent du financement personnel. Le déduire par propagation
            // serait donc faux 99 fois sur 100. L'inverse ne vaut pas : le
            // SIREN n'est renseigné que sur un compte sur cinq, son absence ne
            // prouve rien.
            const immatricule = !!String(c.siren == null ? '' : c.siren).trim();
            const pasPerso = f => (immatricule && (f === 'BTC_PERSO' || f === 'PERSO_ALTERNANCE')) ? null : f;
            const tiers = pasPerso(dominant(idx.parTiers, c.identifiantTiers));
            if (tiers) return poser(c, tiers, 'Identifiant du tiers', c.identifiantTiers || '');
            const compte = pasPerso(dominant(idx.parCompte, c.compte));
            if (compte) return poser(c, compte, 'Compte client', c.compte || '');
            // Le même client sous un autre numéro de compte : le nom le
            // rattrape. C'est le cas des entreprises qui reviennent, classées
            // une fois, non classées ailleurs.
            const nom = pasPerso(dominant(idx.parNom, R.norm(c.tiers || '')));
            if (nom) return poser(c, nom, 'Même client, classé ailleurs', c.tiers || '');
            // Rien n'a nommé le dispositif. Mais le nom dit au moins à qui l'on
            // a affaire : « ING BANK N.V », « INFOVISTA HOLDING », « Conseil
            // régional d'Île-de-France » sont des personnes morales. Le
            // dispositif reste à préciser — c'est le sens de « Corporate —
            // financement à préciser » — mais la créance n'est plus une
            // inconnue complète, et elle se range avec ses semblables.
            // Un numéro de devis — « DV-003356 » — est une vente à une
            // entreprise : c'est sa règle, et elle ne vaut que PAR DÉFAUT,
            // c'est-à-dire quand rien de plus sûr n'a parlé. Sur un compte
            // d'OPCO, le libellé du compte a déjà répondu plus haut, et c'est
            // bien lui qui fait foi : « nan nan, c'est bien OPCO pour le DV »,
            // 27/10/2026. Le devis ne parle donc que lorsque personne d'autre
            // n'a parlé.
            if (/^dv[-_.\s]?\d/i.test(String(c.numero || '').trim())) {
                return poser(c, 'BTC_ENTREPRISE', 'Numéro de devis (B2C - Entreprise par défaut)',
                    c.numero || '');
            }
            // Le « B2C » nu de Sellsy, enfin : plus rien n'a nommé le CPF, l'AIF,
            // la Transition Pro, la Région ni l'Agefiph. Les autres possibilités
            // du périmètre sont écartées, il reste le financement personnel —
            // et l'origine le dit, pour qu'on sache que c'est une élimination
            // et non une preuve.
            if (sellsy && b2cNu) return poser(c, sellsy,
                'Type de client (facturation) — par élimination',
                brutSellsy + ' : ni CPF, ni AIF, ni Transition Pro, ni Région, ni Agefiph');
            // Un nom d'entreprise ne dit pas qui finance la formation : il
            // ouvrait une catégorie tampon qu'elle refuse. La créance part
            // « À classer » plutôt que dans un fourre-tout.
            // Rien n'a nommé le dispositif : la créance part « À classer ».
            // Elle garde pourtant la date que la ligne portait — et cette
            // sortie, qui ne passe pas par `poser`, la laissait sans origine ni
            // délai : 142 lignes datées sans qu'on sache d'où. Ce qu'on retient
            // se dit, même quand on ne sait pas classer.
            //
            // Et ce qu'on retient ici, c'est le repli : la dernière date du
            // libellé, sinon la date de l'écriture, sinon l'enregistrement.
            // L'annoncer « échéance portée par
            // le grand livre » démentait le motif écrit juste à côté, sur
            // vingt-trois lignes.
            return { ...c, financement: null, typeClient: null,
                origineClassement: null, preuveClassement: '',
                echeanceBase: c.dateEcheance ? 'echeance1' : '',
                echeanceOrigine: c.dateEcheance ? 'Règle' : '',
                echeanceMotif: c.dateEcheance
                    ? 'dispositif à qualifier — '
                      + R.motifEcheance1(c.echeance1Source, c.echeance1Jours || 0)
                    : '',
                echeanceJours: c.dateEcheance ? (c.echeance1Jours || 0) : null,
                dateEcheanceGrandLivre: c.dateEcheanceLivre || null };
        });
    }

    /**
     * Le classement des écritures, règlements compris.
     *
     * Une facture classée classe tout ce qui la solde : son règlement, son
     * avoir, son rejet. C'est la demande du suivi de trésorerie — savoir de
     * quel dispositif vient l'argent qui rentre, et pas seulement celui qui est
     * dû. La propagation se fait par groupe de lettrage : dans un groupe, les
     * écritures se répondent, donc elles relèvent du même dispositif.
     *
     * Ce qui n'a pas de facture dans son groupe ne peut pas hériter : ce sont
     * les **règlements non rattachés**, et ils sont rendus à part pour être
     * pointés à la main plutôt que classés au hasard.
     *
     * @returns {{lignes:Array, orphelins:Array, stats:Object}}
     */
    /**
     * Les écritures à plat, avec la clé de leur groupe de lettrage.
     *
     * Conservées telles quelles d'un import à l'autre : le classement, lui, se
     * rejoue à chaque recalcul, puisqu'il dépend de Monday et de Sellsy qui
     * bougent. C'est la seule forme du grand livre qui tienne dans le stockage
     * du navigateur sans y remettre le fichier entier.
     */
    function ecrituresAPlat(lu) {
        const out = [];
        const prel = lu.prelevements || new Map();
        // Ce que le compte du client dit du prélèvement, reporté sur chacune de
        // ses écritures : le mandat appartient au client, pas à l'écriture, et
        // c'est ainsi que votre colonne « État du mandat » se lit.
        const duCompte = compte => {
            const p = prel.get(compte);
            if (!p || !p.mandats.size) return null;
            return {
                etat: 'actif — ' + p.mandats.size
                    + (p.mandats.size > 1 ? ' mandats cités' : ' mandat cité') + ' au grand livre',
                mandats: [...p.mandats].join(' · '),
                paid: p.paidOut, nbPaid: p.nbPaidOut,
                rejets: p.rejets, nbRejets: p.nbRejets,
                versements: [...p.versements].join(' · '),
            };
        };
        for (const g of (lu.groupes || [])) {
            const nature = [['facture', g.factures], ['reglement', g.reglements],
                            ['avoir', g.avoirs], ['autre', g.autres || []]];
            for (const [quoi, liste] of nature) {
                for (const l of liste) out.push({
                    nature: quoi, cleGroupe: g.cle, numero: l.numero, date: l.date,
                    dateSource: l.dateSource || '',
                    libelle: l.libelle, journal: l.journal, debit: l.debit, credit: l.credit,
                    compte: g.compte, tiers: g.tiers, lettre: g.lettre,
                    identifiantTiers: g.identifiantTiers || '',
                    siren: g.siren || '',
                    brut: l.brut || null,
                    gclCompte: duCompte(g.compte),
                    dateFacturation: l.dateFacturation || null,
                    // Ce que la ligne porte en propre, pour que le grand livre
                    // exporté se relise sans le fichier d'origine.
                    dateEcheanceFichier: l.dateEcheanceFichier || l.dateEcheance || null,
                    dateEcheanceRepli: l.dateEcheanceRepli || null,
                    echeance1Source: l.echeance1Source || null,
                    echeance1Jours: l.echeance1Jours || 0,
                    dateDebutFormation: l.dateDebutFormation || null,
                    dateFinFormation: l.dateFinFormation || null,
                    ancien: l.ancien || null,
                    qualif: l.qualif || '',
                    // L'imputation, telle que la lecture l'a posée : de quoi
                    // écrire sur la ligne QUELLES factures elle paie, pour
                    // combien, et ce qu'elle laisse en l'air.
                    citees: l.citees || [],
                    imputations: l.imputations || null,
                    imputationArbitree: !!l.imputationArbitree,
                    resteImpute: l.resteImpute || 0,
                    numeroAvant: l.numeroAvant || '',
                });
            }
        }
        return out;
    }

    /**
     * Les rapprochements possibles entre un paiement et les factures ouvertes.
     *
     * Le lettrage comptable dit ce qui est déjà pointé ; ce qui reste dans le
     * pool non lettré d'un compte ne l'est pas, par principe — cinq mille trois
     * cents lignes sur l'extrait de septembre. Pour chacune, on cherche la
     * contrepartie, du plus sûr au plus incertain :
     *
     *  1. le numéro de facture cité dans le libellé — une preuve, pas un indice ;
     *  2. le montant exact sur le même compte — un virement solde une facture ;
     *  3. le montant exact chez le même client, sous un autre compte ;
     *  4. la somme de deux ou trois factures du compte ;
     *  5. un montant plus petit que le reste dû d'une facture : un acompte.
     *
     * Rien n'est pointé automatiquement : c'est une liste de propositions, avec
     * la raison de chacune, pour que le pointage se fasse à l'œil mais vite.
     */
    function propositionsRapprochement(paiements, creances, o) {
        const TOL = 0.01;
        // LA FACTURE QU'UN AVOIR ANNULE EST ÉCRITE, ON N'A PAS À LA DEVINER.
        //
        // 10/11/2026 : « AVR-2610-03491 a une proposition de rapprochement
        // autre que sa facture parente FACT-2603-14125, comment cela se fait,
        // un export d'avoir a bien été déposé pourtant ».
        //
        // L'export des avoirs porte une colonne « Facture parente ». La balance
        // la lisait déjà — pour donner à l'avoir les dates de formation de la
        // facture qu'il annule — mais jamais pour le rapprochement, qui se
        // calculait sur le libellé puis, à défaut, sur le montant. Or le
        // libellé d'un avoir ne nomme que l'avoir : « Avoir DR Pôle Emploi
        // Ile-de-France - AVR-2610-03491 (label généré) ». Le repli sur le
        // montant prenait donc la main, et sur un compte France Travail où des
        // dizaines de factures POEI font 7 900,20 €, il désignait toujours la
        // même : 118 avoirs pour 663 840 € tombaient à côté, et cinquante
        // autres (192 073 €) ne recevaient aucune proposition alors que leur
        // parente était connue.
        const parenteDeLAvoir = (o && o.parenteDeLAvoir) || null;
        const parCompte = new Map(), parNom = new Map(), parCle = new Map();
        for (const c of (creances || [])) {
            if (!(c.resteDu > TOL)) continue;
            if (c.compte) {
                if (!parCompte.has(c.compte)) parCompte.set(c.compte, []);
                parCompte.get(c.compte).push(c);
            }
            const n = R.norm(c.tiers || '');
            if (n.length > 3) {
                if (!parNom.has(n)) parNom.set(n, []);
                parNom.get(n).push(c);
            }
            if (c.cle && !parCle.has(c.cle)) parCle.set(c.cle, c);
        }
        for (const liste of parCompte.values()) liste.sort((a, b) => b.resteDu - a.resteDu);

        // La recherche de combinaisons est bornée : au-delà d'une vingtaine de
        // factures ouvertes sur un compte, les sommes possibles se comptent par
        // milliers et n'apprennent plus rien.
        const MAX_COMBI = 20;
        const combinaison = (liste, m) => {
            const n = Math.min(liste.length, MAX_COMBI);
            for (let i = 0; i < n; i++) {
                for (let j = i + 1; j < n; j++) {
                    if (Math.abs(liste[i].resteDu + liste[j].resteDu - m) < TOL) return [liste[i], liste[j]];
                    for (let k = j + 1; k < n; k++) {
                        if (Math.abs(liste[i].resteDu + liste[j].resteDu + liste[k].resteDu - m) < TOL) {
                            return [liste[i], liste[j], liste[k]];
                        }
                    }
                }
            }
            return null;
        };

        return (paiements || []).map(o => {
            const m = o.credit || 0;
            const surLeCompte = parCompte.get(o.compte) || [];
            // LE NUMÉRO DE LA LIGNE D'ABORD, LE LIBELLÉ ENSUITE.
            //
            // L'ordre était l'inverse, et il a cessé d'être anodin : depuis que
            // l'imputation arbitre entre les factures qu'une écriture nomme —
            // avoirs écartés, seules les factures de son lettrage retenues,
            // plafond au reste dû — `o.numero` est le fruit d'une décision,
            // alors que relire le libellé reprend bêtement le premier numéro
            // rencontré. Proposer un rapprochement sur une facture que
            // l'imputation vient d'écarter, c'est se contredire d'une colonne
            // à l'autre. Le libellé ne sert plus que là où aucun numéro n'a
            // été retenu.
            const cite = (o.numero || '') || numeroDepuisTexte(o.libelle || '');
            const parNumero = cite ? parCle.get(I.factureKey(cite)) : null;
            const exact = surLeCompte.find(c => Math.abs(c.resteDu - m) < TOL);
            const ailleurs = (parNom.get(R.norm(o.tiers || '')) || [])
                .filter(c => c.compte !== o.compte);
            const exactAilleurs = ailleurs.find(c => Math.abs(c.resteDu - m) < TOL);
            const combi = (m > TOL && surLeCompte.length > 1) ? combinaison(surLeCompte, m) : null;
            const partiel = surLeCompte.find(c => c.resteDu > m + TOL);

            // Combien de factures du compte portent EXACTEMENT ce montant ?
            // « c pas une fiabilité forte », 10/11/2026 : désigner la première
            // venue quand quarante se valent n'est pas un rapprochement, c'est
            // un tirage au sort — et l'annoncer « forte » le maquille en preuve.
            const memeMontant = surLeCompte.filter(c => Math.abs(c.resteDu - m) < TOL);
            const memeMontantAilleurs = ailleurs.filter(c => Math.abs(c.resteDu - m) < TOL);

            let proposition = null, raison = '', force = '';
            // LA PARENTE PASSE AVANT TOUT, 10/11/2026 : « oui tu pose ».
            // Elle ne se calcule pas, elle se lit — c'est la seule preuve du
            // lot, et elle interdit par construction qu'un avoir se rapproche
            // d'une autre facture, ou de lui-même.
            const laParente = (parenteDeLAvoir && o && o.numero)
                ? parenteDeLAvoir.get(I.factureKey(o.numero)) : null;
            const creanceParente = laParente ? parCle.get(I.factureKey(laParente)) : null;
            if (creanceParente) {
                proposition = [creanceParente];
                raison = 'L’export des avoirs nomme la facture annulée : ' + laParente;
                force = 'certaine';
            }
            // LA PARENTE EST CONNUE MAIS SOLDÉE : ON NE PROPOSE RIEN D'AUTRE.
            //
            // Quarante-six avoirs tombaient encore à côté après la règle du
            // dessus, et tous pour la même raison : la facture qu'ils annulent
            // n'est plus une créance ouverte — des FACT-2405-… de mai 2024,
            // réglées ou soldées depuis. Faute de parente à proposer, le moteur
            // reprenait sa descente et nommait une autre facture du même
            // montant, ce qui est exactement le défaut qu'on vient de corriger.
            // Quand la parente est écrite et qu'elle est soldée, il n'y a rien
            // à rapprocher, et c'est cela qu'il faut dire.
            else if (laParente) {
                raison = 'L’export des avoirs nomme la facture annulée (' + laParente
                    + '), mais elle n’est plus une créance ouverte : rien à rapprocher';
            }
            else if (parNumero) {
                // Citer un numéro ne suffit pas : un report à nouveau de
                // 40 194 € citait une facture de 5 742 €. Le montant décide du
                // degré de certitude.
                const reste = parNumero.resteDu;
                proposition = [parNumero];
                // LE NUMÉRO SE NOMME. « Ce justificatif n'est pas suffisant
                // pour croiser avec une facture précise, il faudrait que tu
                // précises que le numéro de facture est dans le libellé »,
                // 22/10/2026 : « ce numéro » obligeait à relire le libellé pour
                // savoir lequel. La preuve, c'est le numéro écrit.
                const nom = parNumero.numero || cite;
                if (Math.abs(reste - m) < TOL) { raison = 'Le libellé de la ligne cite ' + nom + ', et le montant correspond à son reste dû'; force = 'certaine'; }
                else if (m < reste - TOL) { raison = 'Le libellé de la ligne cite ' + nom + ' : règlement partiel'; force = 'forte'; }
                else { raison = 'Le libellé de la ligne cite ' + nom + ', mais le montant dépasse son reste dû'; force = 'à vérifier'; }
            }
            // Les trois propositions suivantes ne reposent sur AUCUN numéro :
            // le dire est la moitié du justificatif, puisque c'est ce qui les
            // sépare d'une preuve.
            // UNE SEULE candidate au même montant : le rapprochement se tient.
            // PLUSIEURS : aucune ne se désigne, et on ne désigne donc personne.
            // Nommer la première du lot donnait toujours la même facture à tous
            // les avoirs d'un même montant — treize avoirs de 7 980 € pointaient
            // sur FACT-2509-11515, onze de 7 900,20 € sur FACT-2511-12355.
            else if (exact && memeMontant.length === 1) { proposition = [exact]; raison = 'Aucun numéro de facture dans le libellé — rapprochée sur le montant : la seule facture du compte à ce montant'; force = 'forte'; }
            else if (exactAilleurs && memeMontantAilleurs.length === 1 && !memeMontant.length) { proposition = [exactAilleurs]; raison = 'Aucun numéro de facture dans le libellé — rapprochée sur le montant : la seule facture du client à ce montant, sous un autre compte'; force = 'forte'; }
            else if (combi) {
                proposition = combi;
                // « Il faut qu'il y ait une raison pour cette proposition »,
                // 22/10/2026. « Somme de 3 factures du compte » dit ce qu'on a
                // fait, pas pourquoi ces trois-là : c'est l'addition qui le
                // dit, et elle s'écrit.
                const euros = n => (Math.round(n * 100) / 100)
                    .toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                raison = 'Aucun numéro de facture dans le libellé — ces ' + combi.length
                    + ' factures du compte sont les seules dont la somme '
                    + 'fasse le montant du règlement : '
                    + combi.map(c => euros(c.resteDu)).join(' + ') + ' = ' + euros(m) + ' €';
                force = 'probable';
            }
            else if (partiel) {
                proposition = [partiel];
                raison = 'Aucun numéro de facture dans le libellé — le compte porte une facture plus grosse : acompte possible';
                force = 'à vérifier';
            }
            // Le dire plutôt que de se taire : « plusieurs factures de ce
            // montant » est une information, et c'est elle qui appelle l'œil.
            else if (memeMontant.length > 1) {
                raison = 'Aucun numéro de facture dans le libellé, et le compte porte '
                    + memeMontant.length + ' factures de ce même montant : aucune ne peut être désignée';
            }
            else if (memeMontantAilleurs.length > 1) {
                raison = 'Aucun numéro de facture dans le libellé, et ce client porte '
                    + memeMontantAilleurs.length + ' factures de ce même montant sous d’autres comptes : '
                    + 'aucune ne peut être désignée';
            }
            else if (surLeCompte.length) { raison = 'Créances ouvertes sur le compte, aucune ne correspond'; }
            else { raison = 'Aucune créance ouverte sur ce compte'; }

            return {
                ...o,
                proposition, raison, force,
                exact: proposition && proposition.length === 1 ? proposition[0] : null,
                nbOuvertes: surLeCompte.length,
                eurosOuverts: surLeCompte.reduce((a, c) => a + c.resteDu, 0),
                candidates: surLeCompte.slice(0, 5),
            };
        });
    }

    /**
     * L'état du pointage, mois par mois.
     *
     * Un stock de paiements non rapprochés ne se juge pas à son montant seul :
     * il faut savoir s'il grossit ou s'il fond, et par rapport à quoi. Chaque
     * mois est donc rapporté au total des règlements du mois — en nombre et en
     * montant — et comparé au mois précédent.
     */
    function pointageParMois(lignes) {
        const mois = new Map();
        for (const l of (lignes || [])) {
            if (l.nature !== 'reglement' && l.nature !== 'avoir') continue;
            if (!l.date) continue;
            const mk = R.monthKey(l.date);
            let m = mois.get(mk);
            if (!m) { m = { mois: mk, nb: 0, euros: 0, nbNonPointes: 0, eurosNonPointes: 0 }; mois.set(mk, m); }
            m.nb++;
            m.euros += l.credit || 0;
            if (l.lettre === POOL_NON_LETTRE) { m.nbNonPointes++; m.eurosNonPointes += l.credit || 0; }
        }
        const out = [...mois.values()].sort((a, b) => a.mois < b.mois ? -1 : 1);
        let prec = null;
        for (const m of out) {
            m.tauxNb = m.nb ? (m.nbNonPointes / m.nb) * 100 : 0;
            m.tauxEuros = m.euros ? (m.eurosNonPointes / m.euros) * 100 : 0;
            m.varNb = prec ? m.nbNonPointes - prec.nbNonPointes : null;
            m.varEuros = prec ? m.eurosNonPointes - prec.eurosNonPointes : null;
            m.varTaux = prec ? m.tauxEuros - prec.tauxEuros : null;
            prec = m;
        }
        return out;
    }

    /**
     * Le suivi des lignes non clôturées, dans la forme de la balance âgée.
     *
     * Même lecture que la balance âgée du grand livre — une ligne par
     * sous-catégorie, une colonne par tranche d'ancienneté — mais appliquée
     * aux règlements que rien ne rapproche encore d'une facture.
     *
     * L'ancienneté n'est pas celle d'une échéance : un règlement n'est dû à
     * personne, il est déjà là. C'est le temps qu'il passe sans être pointé
     * qui compte, et il court depuis la date de l'écriture. Un encaissement
     * de la semaine dernière n'a rien d'inquiétant ; le même, vieux de deux
     * ans, dit qu'une facture est peut-être soldée sans que la balance âgée
     * le sache — et qu'elle y traîne pour rien.
     *
     * @param {Array} nonPointes  les règlements et avoirs non lettrés
     * @param {Date}  dateRef     la date d'arrêté
     */
    function pointageParFinancement(nonPointes, dateRef) {
        const ref = dateRef || new Date();
        const lignes = new Map();
        const vide = cle => {
            const o = { cle, nb: 0, euros: 0, sansDate: 0, plusAncien: null, lignes: [] };
            for (const b of R.AGING_BUCKETS) o[b.key] = 0;
            return o;
        };
        for (const l of (nonPointes || [])) {
            const cle = l.financement || A_CLASSER;
            let o = lignes.get(cle);
            if (!o) { o = vide(cle); lignes.set(cle, o); }
            const montant = (l.credit || 0) - (l.debit || 0);
            o.nb++; o.euros += montant; o.lignes.push(l);
            if (!l.date) { o.sansDate += montant; continue; }
            if (!o.plusAncien || l.date < o.plusAncien) o.plusAncien = l.date;
            const age = R.diffDays(ref, l.date);
            const b = R.bucketFor(age) || R.AGING_BUCKETS[1];
            o[b.key] += montant;
        }
        return [...lignes.values()].sort((a, b) => Math.abs(b.euros) - Math.abs(a.euros));
    }

    function classerEcritures(lignesAPlat, creances, soldees, sources) {
        // Le financement retenu par groupe, depuis les créances déjà classées.
        const parGroupe = new Map();
        for (const c of (creances || [])) {
            if (!c.financement || !c.compte) continue;
            const cle = c.compte + '|' + (c.lettre || POOL_NON_LETTRE);
            if (!parGroupe.has(cle)) parGroupe.set(cle, c);
        }

        // Les avoirs de chaque lettrage : votre colonne AU va les chercher dans
        // les bases Sellsy et Zoho ; le grand livre les a sous la main.
        const avoirsParGroupe = new Map();
        for (const l of (lignesAPlat || [])) {
            if (l.nature !== 'avoir' || !l.numero) continue;
            const e = avoirsParGroupe.get(l.cleGroupe);
            avoirsParGroupe.set(l.cleGroupe, e ? (e + ' / ' + l.numero) : l.numero);
        }

        // Ce que le rapprochement sait, au-delà du lettrage.
        //
        // Un règlement peut citer sa facture dans le libellé sans être lettré
        // avec elle : le rapprochement est bon, la comptabilité ne l'a pas
        // encore acté. Cette facture-là fait foi — son dispositif et son
        // échéance sont ceux du règlement.
        const parFacture = new Map();
        for (const c of (creances || [])) {
            if (!c.cle || !c.financement) continue;
            if (!parFacture.has(c.cle)) parFacture.set(c.cle, c);
        }
        // Et à défaut de facture nommée, le compte client : quand toutes ses
        // factures connues relèvent du même dispositif, ses règlements en
        // relèvent aussi. C'est le classement, pas l'échéance : sans facture
        // désignée, aucune date n'est due.
        // « tu ne peux pas voir avec les éléments du mm compte ? », 14/12/2026,
        // sur Unité Consulting : le compte porte DEUX lignes, 2 400 € au crédit
        // sur DV-003144 — rangée en B2C - Entreprise — et 2 400 € au débit sans
        // numéro, qui sortait « à classer ». Elle a raison, et le défaut tenait
        // à deux choses, toutes deux ici.
        //
        // La première est une affirmation fausse, et c'est la plus grave :
        // le justificatif disait « toutes les factures connues de 411… » alors
        // que la règle ne regarde QUE les factures non soldées. Allianz
        // Technology portait ainsi « financement unanime du compte » en B2B sur
        // 14 376 € de lignes, quand son compte porte aussi FACT-2502-08455 en
        // B2C - Entreprise — soldée, donc invisible à la règle. Une colonne
        // d'audit qui affirme avoir tout regardé alors qu'elle n'a vu qu'une
        // partie n'est pas auditable. Le périmètre ne change pas — « c'est une
        // balance âgée, cela ne prend que les factures non soldées ou
        // partiellement soldées », 14/12/2026 — c'est la phrase qui le dit.
        //
        // La seconde : le seuil de deux. Un compte qui ne connaît QU'UNE
        // facture n'était pas réputé unanime, alors qu'une facture sur une
        // est l'unanimité même. Le seuil servait à se garder d'un compte trop
        // peu connu ; il écartait en fait les comptes les plus simples — ceux
        // d'une seule affaire, où la contrepartie saute aux yeux.
        //
        // La règle d'unanimité, elle, ne bouge pas : au premier désaccord entre
        // deux factures du compte, il n'enseigne toujours rien.
        const parCompteUnanime = (() => {
            const compte = new Map();
            const noter = c => {
                if (!c || !c.financement || !c.compte) return;
                const m = compte.get(c.compte) || new Map();
                m.set(c.financement, (m.get(c.financement) || 0) + 1);
                compte.set(c.compte, m);
            };
            for (const c of (creances || [])) noter(c);
            const out = new Map();
            for (const [k, m] of compte) {
                let tete = null, teteNb = 0, total = 0;
                for (const [f, n] of m) { total += n; if (n > teteNb) { teteNb = n; tete = f; } }
                // Même règle ici : l'unanimité, pas la majorité.
                if (total >= 1 && teteNb === total) out.set(k, tete);
            }
            return out;
        })();

        // Les factures des lots soldés, classées à part. Elles ne servent qu'à
        // justifier des écritures qu'aucune créance ouverte ne couvre : elles
        // sont donc consultées en dernier, après le numéro cité et le lettrage,
        // et ne déplacent aucune ligne déjà rattachée.
        const parFactureSoldee = new Map(), parGroupeSoldee = new Map();
        for (const c of (soldees || [])) {
            if (!c.compte) continue;
            if (c.cle && !parFactureSoldee.has(c.cle)) parFactureSoldee.set(c.cle, c);
            const cle = c.compte + '|' + (c.lettre || POOL_NON_LETTRE);
            if (!parGroupeSoldee.has(cle)) parGroupeSoldee.set(cle, c);
        }

        // Ce que la FACTURATION sait du numéro cité par la ligne.
        //
        // Une écriture peut citer une facture que Sellsy connaît parfaitement
        // sans qu'aucune créance n'en soit née : il suffit que son lot se solde
        // à zéro. Chez Benoit PAVIE, Pennylane a interverti les deux numéros —
        // le crédit porte celui de la facture et s'intitule « Avoir », le débit
        // celui de l'avoir et s'intitule « Facture » — le lot tombe à zéro,
        // aucune créance n'en sort, et l'écriture finissait « dispositif à
        // qualifier » alors que Sellsy répond « B2C ». La facturation est donc
        // interrogée en dernier, après la créance et la facture soldée.
        // Ce que ses balances âgées déjà publiées enseignent, par identifiant
        // de tiers et par compte. Les créances le recevaient depuis le
        // 14/12/2026, les écritures non.
        const appris = (sources && sources.appris) || null;
        const parSellsy = new Map(), brutSellsyEcr = new Map(),
              parNomSellsyEcr = new Map(), alternanceEcr = new Set();
        for (const l of ((sources && sources.sellsy) || [])) {
            for (const k of [l.cle, l.cleZoho])
                if (k && l.typeClient && !brutSellsyEcr.has(k)) brutSellsyEcr.set(k, l.typeClient);
            if (l.alternance) for (const k of [l.cle, l.cleZoho]) if (k) alternanceEcr.add(k);
            const fin = R.detectFinancement(l.typeClient, sources.rules);
            if (!fin) continue;
            for (const k of [l.cle, l.cleZoho]) if (k && !parSellsy.has(k)) parSellsy.set(k, fin);
            const n = R.norm(l.client || '');
            if (n.length < 3) continue;
            let m = parNomSellsyEcr.get(n);
            if (!m) { m = new Map(); parNomSellsyEcr.set(n, m); }
            m.set(fin, (m.get(fin) || 0) + 1);
        }
        // Les arbitrages — France Travail, OPCO, Corporate — ont besoin de ce
        // que sait la facturation. Même objet que pour les créances, construit
        // à partir des mêmes sources : la règle doit être LA MÊME des deux
        // côtés, pas une imitation.
        const oArbEcr = { rules: (sources && sources.rules) || null,
                          parCleSellsy: parSellsy, brutSellsy: brutSellsyEcr,
                          parNomSellsy: parNomSellsyEcr, alternanceSellsy: alternanceEcr };
        // LA RÈGLE DU COMPTE, ÉCRITE UNE SEULE FOIS.
        //
        // « à part le numérotage il y a des règles ! », 14/12/2026. Elle sert
        // désormais DEUX fois — avant le pool non lettré, et en dernier
        // recours — et il n'en existe qu'une seule rédaction : deux copies
        // auraient divergé au premier correctif.
        const regleDuCompte = l => {
            const m = financementDuLibelle(l.tiers) || financementDuLibelle(l.compte);
            if (!m) return null;
            const commeUneCreance = {
                cle: l.numero ? I.factureKey(l.numero) : null,
                numero: l.numero || '', libelle: l.libelle || '',
                tiers: l.tiers || '', compte: l.compte || '', qualif: '',
                filiz: /filiz/i.test((l.numero || '') + ' ' + (l.libelle || '')),
                montant: Math.abs((l.debit || 0) - (l.credit || 0)),
                resteDu: Math.abs((l.debit || 0) - (l.credit || 0)) };
            const fin = m.arbitrage
                ? (arbitrer(m.arbitrage, commeUneCreance, oArbEcr) || m.fin)
                : m.fin;
            if (!fin) return null;
            return { financement: fin, typeClient: null,
                origineClassement: 'Libellé du compte client',
                preuveClassement: m.libelle
                    + (m.arbitrage && Math.abs((l.debit || 0) - (l.credit || 0)) > SEUIL_POEI
                        ? ' · au-dessus de 7 000 €' : ''),
                dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: '' };
        };
        // Et ce que la facturation sait des DATES du document, par son numéro.
        //
        // Le repêchage ci-dessous donnait le dispositif et refusait la date :
        // quinze écritures d'un lot parfaitement équilibré — un crédit numéroté
        // face à un débit « Report à nouveau » sans numéro — affichaient leur
        // échéance 1 alors que la facturation date leur facture. Le dispositif
        // sans la date, c'est un barème qu'on ne peut pas appliquer.
        const datesEcr = new Map();
        const poserDate = (k, debut, fin, facture) => {
            if (!k || (!debut && !fin && !facture)) return;
            const e = datesEcr.get(k) || {};
            if (debut && !e.debut) e.debut = debut;
            if (fin && !e.fin) e.fin = fin;
            if (facture && !e.facture) e.facture = facture;
            datesEcr.set(k, e);
        };
        for (const l of ((sources && sources.sellsy) || []))
            for (const k of [l.cle, l.cleZoho])
                poserDate(k, l.dateDebutService, l.dateFinService, l.dateFacture);
        // Les mêmes sources que pour une créance : le financeur, l'ancienne
        // balance, et les avoirs datés par la facture qu'ils annulent.
        for (const f of ((sources && sources.factures) || []))
            poserDate(f.cle, f.dateDebutFormation, f.dateFinFormation, f.dateFacture);

        const lignes = [], orphelins = [];
        const NATURES = { facture: 'factures', reglement: 'reglements', avoir: 'avoirs', autre: 'autres' };
        const stats = { factures: 0, reglements: 0, avoirs: 0, autres: 0,
                        classees: 0, orphelines: 0, eurosOrphelins: 0,
                        reglementsClasses: 0, reglementsOrphelins: 0, eurosReglementsOrphelins: 0 };

        for (const l of (lignesAPlat || [])) {
            // La facture que la ligne NOMME passe d'abord : c'est la sienne.
            //
            // Elle venait en second, après le groupe de lettrage. Or dans le
            // pool non lettré d'un compte, toutes les écritures partagent une
            // seule clé de groupe, et le groupe ne retient que la première
            // créance rencontrée : 2 585 lignes de facture recevaient ainsi la
            // date d'échéance d'une AUTRE facture du même client — alors que
            // leur propre échéance existait et différait 2 487 fois — et 611
            // règlements et avoirs citaient une facture qu'on ne regardait pas.
            // Le lettrage reste la réponse quand la ligne ne nomme personne.
            let source = null;
            if (l.numero) {
                const f = parFacture.get(I.factureKey(l.numero));
                if (f) source = { ...f, origineClassement: 'Facture citée par la ligne',
                                  preuveClassement: l.numero };
            }
            // LA RÈGLE DU CLIENT PASSE AVANT LE POOL NON LETTRÉ.
            //
            // « à part le numérotage il y a des règles ! », 14/12/2026. Elles
            // étaient bien écrites, et le client était reconnu 66 fois sur
            // 68 : c'est l'ORDRE qui les perdait. Dans le pool non lettré
            // d'un compte, toutes les écritures partagent une seule clé de
            // groupe, et le groupe ne retient que la PREMIÈRE créance
            // rencontrée. Soixante et une lignes France Travail prenaient
            // ainsi le dispositif d'une facture voisine — FA-POEI-0000163
            // classée AIF — alors que leur compte nomme le financeur et que
            // sa règle du 21/10/2026 tranche : au-dessus de 7 000 €, une
            // POEI ; en deçà, une AIF.
            //
            // Un vrai lettrage, lui, reste plus fort : ses lignes sont la
            // même opération. Seul le pool cède — il n'est pas un lettrage,
            // il est ce qui reste quand il n'y en a pas.
            //
            // Et la règle ne prend que le DISPOSITIF : la date, le lot garde
            // la sienne. Le dispositif sans la date, c'est un barème qu'on ne
            // peut pas appliquer.
            if (!source && l.lettre === POOL_NON_LETTRE) {
                const r = regleDuCompte(l);
                if (r) {
                    const duPool = parGroupe.get(l.cleGroupe);
                    source = duPool
                        ? { ...duPool, financement: r.financement,
                            origineClassement: r.origineClassement,
                            preuveClassement: r.preuveClassement }
                        : r;
                }
            }
            if (!source) source = parGroupe.get(l.cleGroupe);
            // Un lot entièrement soldé n'a plus de créance ouverte — la balance
            // âgée l'ignore à bon droit, mais ses écritures restaient sans
            // classement ni date : 312 lignes, une facture et son avoir à
            // chaque fois. La facture soldée porte pourtant son dispositif et
            // son échéance ; elles se relisent sur elle, par le même chemin que
            // pour une créance ouverte. Rien n'entre ainsi dans la balance :
            // ces lignes ne pèsent plus rien, elles se justifient seulement.
            if (!source && parFactureSoldee.size) {
                if (l.numero) {
                    const f = parFactureSoldee.get(I.factureKey(l.numero));
                    if (f) source = { ...f, origineClassement: 'Facture citée par la ligne',
                                      preuveClassement: l.numero };
                }
                if (!source) source = parGroupeSoldee.get(l.cleGroupe);
            }
            // CE QUE SES PROPRES BALANCES ONT DÉJÀ CLASSÉ — ICI AUSSI.
            //
            // « prk il y en a encore 93 et non 5 ? », 14/12/2026. Les créances
            // profitaient de l'apprentissage fait sur les balances âgées déjà
            // publiées, les ÉCRITURES non : classerEcritures ne le recevait
            // même pas. Quatre-vingt-dix écritures sortaient donc « type de
            // financement à qualifier » alors que le client porte son
            // dispositif dans ses huit arrêtés — un report à nouveau sans
            // numéro sur un compte dont toutes les factures sont B2B.
            //
            // La place est la même que pour une créance : AVANT la facturation.
            // « il peut y avoir des erreurs sur sellsy, c l'ancien gd livre et ce
            // que je met à la main qui fait foi en cas de doute », 14/12/2026 —
            // et c'est déjà l'ordre de la cascade des créances, où l'ancien grand
            // livre parle avant Sellsy. Sur les écritures, Sellsy passait devant :
            // une erreur de facturation l'emportait sur ce qu'elle avait elle-même
            // posé dans ses balances. Elle ne comble toujours qu'un vide : une
            // écriture déjà classée par sa facture ou son lettrage ne bouge pas.
            if (!source && appris) {
                const idT = String(l.identifiantTiers || '').trim();
                const cpt = String(l.compte || '').trim();
                const parT = (appris.tiers || {})[idT], parC = (appris.comptes || {})[cpt];
                // unanimes() rend l'ÉTIQUETTE — « B2B » — pas la clé interne :
                // la même conversion que pour une créance, sinon le dispositif
                // ne se reconnaît pas et la ligne repart « à qualifier ».
                const dit = R.detectFinancement((parT || parC || {}).qualif || '', sources.rules);
                if (dit) source = { financement: dit, typeClient: null,
                    origineClassement: 'Appris de vos balances publiées',
                    preuveClassement: (parT ? 'identifiant du tiers ' + idT : 'compte ' + cpt)
                        + ' · ' + ((parT || parC).nb || 0) + ' lignes déjà classées, toutes d’accord',
                    dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: '' };
            }
            // « B2C » tout seul attend son tour ici aussi — voir la règle du
            // 14/12/2026 plus haut. Sur une écriture, il passait encore plus
            // haut que sur une créance : devant le lot lettré, devant le
            // libellé du compte client et devant ce que ses balances publiées
            // enseignent. Autant de sources qui, elles, savent nommer le CPF.
            const b2cNuEcr = l.numero
                && /^(b2c|btc)$/.test(R.norm(brutSellsyEcr.get(I.factureKey(l.numero)) || ''));
            if (!source && l.numero && parSellsy.size && !b2cNuEcr) {
                const fin = parSellsy.get(I.factureKey(l.numero));
                if (fin) {
                    // Les dates de SON document, et le barème de SON dispositif.
                    const d = datesEcr.get(I.factureKey(l.numero)) || {};
                    const base = { ...l, financement: fin,
                                   dateDebutFormation: d.debut || null,
                                   dateFinFormation: d.fin || null,
                                   dateFactureFacturation: d.facture || null };
                    const ech = (d.debut || d.fin || d.facture)
                        ? datation(base, fin, { rules: sources.rules }) : null;
                    source = { financement: fin, typeClient: null,
                               origineClassement: 'Type de client (facturation)',
                               preuveClassement: l.numero,
                               dateDebutFormation: d.debut || null,
                               dateFinFormation: d.fin || null,
                               dateFactureFacturation: d.facture || null,
                               dateEcheance: null, echeanceBase: '', echeanceMotif: '',
                               ...(ech || {}),
                               numero: l.numero };
                }
            }
            // Un règlement sans facture dans son lettrage, mais qui cite une
            // facture Filiz, relève de l'alternance comme elle.
            if (!source && /filiz/i.test((l.numero || '') + ' ' + (l.libelle || ''))) {
                source = { financement: 'CORPORATE_ALTERNANCE', typeClient: null,
                           origineClassement: 'Facture Filiz : alternance',
                           preuveClassement: l.numero || 'mention « Filiz »',
                           dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: l.numero || '' };
            }
            // Un numéro « FA-880 » vaut alternance, ici aussi : l'écriture
            // suit la facture qu'elle porte.
            // Le test porte sur le DISPOSITIF, pas sur sa catégorie : les
            // catégories sont à elle et elle les a refondues le 16/10/2026 —
            // l'alternance se répartit désormais entre Corporate, Étatique et
            // Financement personnel. Un test sur la catégorie aurait écrasé
            // sans bruit le classement d'une facture déjà en alternance.
            if (/^fa-?880/i.test(String(l.numero || '').trim())
                && !(source && ALTERNANCES.has(source.financement))) {
                source = { financement: 'ALTERNANCE', typeClient: null,
                           origineClassement: 'Numéro FA-880 (alternance)',
                           preuveClassement: l.numero,
                           dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: l.numero };
            }
            // Un numéro de devis vaut B2C - Entreprise par défaut, ici aussi.
            // Par DÉFAUT : sur un compte d'OPCO, le libellé du compte a déjà
            // répondu plus haut — « nan nan, c'est bien OPCO pour le DV »,
            // 27/10/2026.
            if (!source && /^dv[-_.\s]?\d/i.test(String(l.numero || '').trim())) {
                source = { financement: 'BTC_ENTREPRISE', typeClient: null,
                           origineClassement: 'Numéro de devis (B2C - Entreprise par défaut)',
                           preuveClassement: l.numero,
                           dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: l.numero };
            }
            // Enfin le compte client, quand il ne connaît qu'un dispositif.
            // Le classement suit ; l'échéance, non — aucune facture n'est
            // désignée, il n'y a donc pas de date à laquelle ce règlement
            // aurait été dû.
            if (!source) {
                const fin = parCompteUnanime.get(l.compte);
                if (fin) source = { financement: fin, typeClient: null,
                                    origineClassement: 'Financement unanime du compte client',
                                    preuveClassement: 'toutes les factures non soldées de '
                                        + (l.compte || ''),
                                    dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: '' };
            }
            // LE LIBELLÉ DU COMPTE NOMME LE FINANCEUR — ICI AUSSI.
            //
            // « Tu n'as pas besoin de moi pour classer la majorité des lignes,
            // regarde bien », 27/10/2026. Elle a raison, et le défaut est
            // structurel : « DR Pôle Emploi Occitanie », « AKTO »,
            // « Transitions Pro Pays de la Loire » sont lus pour les CRÉANCES
            // — duLibelle, MOTIFS_COMPTE — et ne l'ont jamais été pour les
            // écritures. Un encaissement sans facture sur un compte France
            // Travail finissait donc « à qualifier » alors que son compte dit
            // le financeur et que SA règle du 21/10/2026 — au-dessus de
            // 7 000 €, une POEI — dit le dispositif.
            //
            // Ce n'est pas une règle nouvelle : c'est la sienne, portée là où
            // elle manquait, avec le même arbitrage et le même objet de
            // facturation. Et elle passe APRÈS tout le reste : une ligne déjà
            // classée par sa facture, son lettrage ou son compte ne bouge pas.
            if (!source) {
                const m = financementDuLibelle(l.tiers) || financementDuLibelle(l.compte);
                if (m) {
                    const commeUneCreance = {
                        cle: l.numero ? I.factureKey(l.numero) : null,
                        numero: l.numero || '', libelle: l.libelle || '',
                        tiers: l.tiers || '', compte: l.compte || '', qualif: '',
                        filiz: /filiz/i.test((l.numero || '') + ' ' + (l.libelle || '')),
                        montant: Math.abs((l.debit || 0) - (l.credit || 0)),
                        resteDu: Math.abs((l.debit || 0) - (l.credit || 0)) };
                    const fin = m.arbitrage
                        ? (arbitrer(m.arbitrage, commeUneCreance, oArbEcr) || m.fin)
                        : m.fin;
                    if (fin) source = { financement: fin, typeClient: null,
                        origineClassement: 'Libellé du compte client',
                        preuveClassement: m.libelle
                            + (m.arbitrage && Math.abs((l.debit || 0) - (l.credit || 0)) > SEUIL_POEI
                                ? ' · au-dessus de 7 000 €' : ''),
                        dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: '' };
                }
            }
            // Un règlement passé par GoCardless ou Stripe est un paiement de
            // particulier : ces canaux ne servent qu'au financement personnel.
            // La règle existait pour les créances, pas pour les écritures.
            if (!source && PAIEMENT_PERSO.test(R.norm(l.libelle || ''))) {
                source = { financement: 'BTC_PERSO', typeClient: null,
                    origineClassement: 'Réglée par GoCardless ou Stripe',
                    preuveClassement: (R.norm(l.libelle || '').match(PAIEMENT_PERSO) || [''])[0],
                    dateEcheance: null, echeanceBase: '', echeanceMotif: '', numero: '' };
            }
            // Le « B2C » nu de la facturation, en dernier : par élimination.
            if (!source && b2cNuEcr) {
                const fin = parSellsy.get(I.factureKey(l.numero));
                if (fin) {
                    const d = datesEcr.get(I.factureKey(l.numero)) || {};
                    const base = { ...l, financement: fin,
                                   dateDebutFormation: d.debut || null,
                                   dateFinFormation: d.fin || null,
                                   dateFactureFacturation: d.facture || null };
                    const ech = (d.debut || d.fin || d.facture)
                        ? datation(base, fin, { rules: sources.rules }) : null;
                    source = { financement: fin, typeClient: null,
                               origineClassement: 'Type de client (facturation) — par élimination',
                               preuveClassement: l.numero
                                   + ' · ni CPF, ni AIF, ni Transition Pro, ni Région, ni Agefiph',
                               dateDebutFormation: d.debut || null,
                               dateFinFormation: d.fin || null,
                               dateFactureFacturation: d.facture || null,
                               dateEcheance: null, echeanceBase: '', echeanceMotif: '',
                               ...(ech || {}),
                               numero: l.numero };
                }
            }
            // LE NUMÉRO DE LA LIGNE PRIME SUR TOUT HÉRITAGE — PAS SUR SA DATE.
            //
            // « s'il y a un n° de facture tu sais c'est quoi ; si c'est juste
            // un paiement sans aucune info tu fais la règle », 14/12/2026.
            // Une ligne qui porte FA-POEI-0000163 ne peut pas finir en AIF
            // parce qu'une voisine du même pool l'était. La date, elle, reste
            // celle que son lot lui donne : le numéro dit le dispositif, pas
            // l'échéance.
            if (l.numero) {
                const nomme = dispositifDuNumero(l.numero);
                if (nomme && (!source || source.financement !== nomme)) {
                    source = source
                        ? { ...source, financement: nomme,
                            origineClassement: 'Numéro de facture (ancien grand livre)',
                            preuveClassement: l.numero }
                        : { financement: nomme, typeClient: null,
                            origineClassement: 'Numéro de facture (ancien grand livre)',
                            preuveClassement: l.numero,
                            dateEcheance: null, echeanceBase: '', echeanceMotif: '',
                            numero: '' };
                }
            }
            stats[NATURES[l.nature] || 'autres']++;
            const encaissement = l.nature === 'reglement' || l.nature === 'avoir';
            // « Alternance » tout court n'est pas un dispositif — sa règle du
            // 15/10/2026 : « il faut les dispatcher entre OPCO alternance,
            // corporate alternance, perso alternance ». Les créances passent
            // par poser(), qui le fait ; les écritures qui HÉRITENT d'une
            // facture, non — quatre règlements FA-880 du compte Stripe
            // portaient donc « Alternance » en face d'un type de client vide,
            // puisque ce mot ne correspond à aucun de ses trois types.
            const finHerite = (() => {
                const f = source ? source.financement : null;
                if (f !== 'ALTERNANCE') return f;
                const paye = financementDuLibelle(l.tiers) || financementDuLibelle(l.compte);
                if (paye && (paye.fin === 'OPCO' || paye.fin === 'OPCO_ALTERNANCE')) return 'OPCO_ALTERNANCE';
                return (estEntreprise(l.tiers) || String(l.siren || '').trim())
                    ? 'CORPORATE_ALTERNANCE' : 'PERSO_ALTERNANCE';
            })();
            // Trente-trois lignes ne relèvent d'aucune facture : ni créance
            // ouverte ni facture soldée ne peut les dater. Elles se datent
            // alors elles-mêmes, par l'échéance 1.
            const seDateSeule = (!source || !source.dateEcheance) && !!l.dateEcheanceRepli;
            // UN ENCAISSEMENT PORTE SA PROPRE DATE.
            //
            // « Un paiement n'a pas la mm date que la facture » (20/10/2026),
            // et « oui il faut régler un paiement de sa propre date ». Un
            // règlement affichait l'échéance de la facture qu'il solde : un
            // virement SEPA de la Caisse des Dépôts paraissait en retard de
            // 432 jours alors que l'argent était rentré. Sa date à lui, c'est
            // sa date d'écriture — celle que le grand livre porte, déjà
            // corrigée pour les reports à nouveau, où elle se lit dans le
            // libellé de ligne.
            //
            // L'avoir n'est pas concerné : il annule une facture, et il prend
            // les dates de celle qu'il annule — sa règle du même jour.
            const dateDeSoi = l.nature === 'reglement' && l.date ? l.date : null;
            // MAIS UN AVOIR NE SE PRÉLÈVE PAS.
            //
            // « garder la sienne, comme ce qui etait fait pour la balance agé
            // que je t'ai donné », 14/12/2026.
            //
            // L'avoir garde bien les dates de la facture qu'il annule — sa
            // règle du 20/10/2026, juste au-dessus. Ce qu'il ne garde pas,
            // c'est l'exception faite aux clients prélevés : le mandat appelle
            // l'argent d'une facture, il n'appelle rien d'un avoir. Le classeur
            // remis aux commissaires datait donc les avoirs au barème de leur
            // dispositif, jamais « fin de formation + 30 j ».
            //
            // Seule cette exception-là est défaite, et seulement quand c'est
            // elle qui a daté la facture : la date est alors recalculée sur les
            // dates de la facture, rang 1 et rang 3 compris, par le même
            // chemin que tout le reste. Trois avoirs sur l'arrêté du 30/06 —
            // AVR-2605-02982 (Marwan Zein, 10 791 € au crédit, rendu « 0 à
            // 3 mois » là où son classeur dit « 6 à 12 »), AVR-2509-01956
            // (Gilles Affaton, 149 €) et AVR-2601-02452 (Dabé Koffi, 200 €).
            const sousMandat = source
                && source.echeanceMotif === 'Mandat de prélèvement en place';
            const avoirRedate = (l.nature === 'avoir' && sousMandat)
                ? datation({ ...source, nature: 'avoir',
                             numero: l.numero || source.numero || '' },
                           finHerite, { rules: sources.rules })
                : null;
            const ligne = {
                ...l,
                financement: finHerite,
                // Un type de financement entraîne toujours son type de client :
                // c'est le barème qui les relie, pas l'écriture. Les sources
                // héritées d'une facture ne portaient pas le type, et quatorze
                // lignes affichaient « B2C-Perso » en face d'une colonne vide.
                typeClient: source
                    ? (typeDeClient(finHerite, sources) || source.typeClient || null)
                    : null,
                // Une origine qui appartient à la LIGNE se dit telle quelle ;
                // seules celles qui viennent d'une créance voisine se
                // réécrivent en « hérité ». Le libellé du compte et le canal
                // de paiement sont des preuves de la ligne elle-même : sans
                // cette liste, 243 écritures annonçaient « hérité de la
                // facture du même lettrage » alors que leur justificatif
                // disait « Pôle emploi, France Travail · au-dessus de
                // 7 000 € » ou « payout ». « Ma balance âgée doit être
                // auditable » : l'origine doit nommer ce qui a vraiment
                // classé la ligne.
                origineClassement: source
                    ? (l.nature === 'facture' ? source.origineClassement
                        : ORIGINES_DE_LA_LIGNE.has(source.origineClassement)
                            ? source.origineClassement
                            : (l.lettre && l.lettre !== POOL_NON_LETTRE
                               ? HERITE_LETTRAGE : HERITE_POOL))
                    : null,
                // La preuve et l'échéance de la créance du même lettrage : le
                // grand livre exporté doit pouvoir se relire seul.
                preuveClassement: source ? (source.preuveClassement || '') : '',
                // Ce que la facturation et GoCardless disent de la facture :
                // vos colonnes AS, AT et AW, remplies depuis les exports plutôt
                // que laissées vides.
                statutSellsy: source ? (source.statutSellsy || '') : '',
                etatMandat: source ? (source.etatMandat || '') : '',
                montantPreleve: source ? (source.montantPreleve || 0) : 0,
                avoirsDuGroupe: avoirsParGroupe.get(l.cleGroupe) || '',
                // Trente-trois lignes ne relèvent d'aucune facture : un crédit
                // et le débit qui l'annule, dans un lot qui ne porte aucun
                // numéro. Ni créance ouverte ni facture soldée ne peut donc les
                // dater. Votre règle vaut quand même — à défaut de tout, on
                // prend l'échéance 1 : la dernière date du libellé, sinon la
                // date de l'écriture, sinon l'enregistrement — et le délai que
                // la ligne porte. Elle est portée par la ligne elle-même, et
                // le motif dit d'où elle vient : rien n'est ni inventé ni muet.
                dateEcheance: dateDeSoi
                    || (avoirRedate && avoirRedate.dateEcheance)
                    || (source && source.dateEcheance) || echeanceDuRepli(l) || null,
                // Quand la ligne se date elle-même, ce qui l'a datée se dit :
                // la base retenue est l'échéance 1 — dernière date du libellé,
                // sinon la date de l'écriture, sinon l'enregistrement — et le
                // délai est celui que porte la ligne : trente jours sur une
                // facture datée de sa colonne « Date » depuis le 22/10/2026,
                // zéro partout ailleurs.
                // Les laisser vides faisait trente-trois lignes datées dont
                // « Base de calcul retenue » et « Date de la base retenue »
                // étaient muettes, et dont « Détail du calcul » ne montrait
                // qu'une date sans sa justification.
                echeanceBase: dateDeSoi ? 'dateReglement'
                    : (avoirRedate ? avoirRedate.echeanceBase
                       : (source && source.echeanceBase)
                       || (seDateSeule ? 'echeance1' : '')),
                echeanceMotif: dateDeSoi
                    ? 'encaissement daté ' + nomDeLaDate(l.dateSource)
                    : avoirRedate ? avoirRedate.echeanceMotif
                    : ((source && source.echeanceMotif)
                       // La phrase doit tenir en face de la colonne « Let. ».
                       // Les dix-sept lignes concernées sont TOUTES dans le pool
                       // non lettré d'un compte : leur dire « dans le lettrage »
                       // les démentait d'une colonne à l'autre, exactement comme
                       // « hérité du même lettrage » le faisait avant elles.
                       || (seDateSeule
                           ? 'aucune facture au débit '
                             + (l.lettre && l.lettre !== POOL_NON_LETTRE
                                 ? 'en face de cette écriture'
                                 : 'parmi les écritures non pointées de ce compte')
                             + ' — échéance de la ligne elle-même'
                           : '')),
                // De quoi justifier la date sur la ligne elle-même, sans avoir
                // à remonter à la créance : le délai réellement appliqué,
                // l'échéance que portait le grand livre, et l'origine.
                // Le repli porte un délai depuis le 22/10/2026 : l'annoncer à
                // zéro faisait mentir « base + délai = échéance » de trente
                // jours sur les factures qui se datent elles-mêmes.
                echeanceJours: dateDeSoi ? 0
                    : avoirRedate ? avoirRedate.echeanceJours
                    : (source && source.echeanceJours != null
                       ? source.echeanceJours
                       : (seDateSeule ? (l.echeance1Jours || 0) : null)),
                // Le repli EST la règle d'échéance 1, pas une date que le grand
                // livre portait : ces lignes n'en portent aucune. L'annoncer
                // « échéance reprise du grand livre » démentait le motif écrit
                // juste à côté — même correction qu'au classement « à qualifier ».
                echeanceOrigine: dateDeSoi ? 'Règle'
                    : avoirRedate ? avoirRedate.echeanceOrigine
                    : ((source && source.echeanceOrigine)
                       || (seDateSeule ? 'Règle' : '')),
                dateEcheanceGrandLivre: source ? (source.dateEcheanceGrandLivre || null) : null,
                echeance1Source: source ? (source.echeance1Source || '') : (l.echeance1Source || ''),
                echeance1Jours: source ? (source.echeance1Jours || 0) : (l.echeance1Jours || 0),
                dateFactureFacturationSource: source ? (source.dateFactureFacturation || null) : null,
                dateDebutFormationSource: source ? (source.dateDebutFormation || null) : null,
                dateFinFormationSource: source ? (source.dateFinFormation || null) : null,
                complementLe: source ? (source.complementLe || '') : '',
                numeroFacture: source ? (source.numero || '') : '',
            };
            if (ligne.financement) {
                stats.classees++;
                if (encaissement) stats.reglementsClasses++;
            } else {
                stats.orphelines++;
                stats.eurosOrphelins += (l.credit || 0) - (l.debit || 0);
                // Un règlement sans facture identifiable : c'est là que le
                // pointage manuel a quelque chose à faire.
                if (encaissement) {
                    stats.reglementsOrphelins++;
                    stats.eurosReglementsOrphelins += (l.credit || 0) - (l.debit || 0);
                    orphelins.push(ligne);
                }
            }
            lignes.push(ligne);
        }

        // UN LOT LETTRÉ EST UN SEUL ÉVÉNEMENT.
        //
        // « Comment se fait-il que je doive classer des lignes alors qu'avant
        // que je te donne le grand livre entier je n'en avais aucune à
        // classer ? Les seules lignes que j'ai ajoutées sont lettrées »,
        // 27/10/2026. Elle a raison sur les deux points, et la réponse est
        // dans le lot : sur 90 des 108 écritures qui restaient, le lot ne
        // contenait AUCUNE facture. Il est fait d'un à-nouveau et d'une OD,
        // d'un avoir et de son encaissement, d'un rejet bancaire et du
        // virement qui le reprend — la facture d'origine est antérieure à
        // l'exercice et ne figure pas dans l'extrait.
        //
        // Le rang du lettrage exigeait une facture AU DÉBIT. Un avoir classé,
        // ou une ligne de banque qui cite sa facture, ne comptaient pas : la
        // ligne d'en face restait « à qualifier » en face d'une contrepartie
        // parfaitement classée. C'est ce qu'elle voyait, et c'était un défaut
        // du moteur, pas de ses données.
        //
        // Un lot lettré est pourtant un seul événement : ce qui y est classé
        // classe le reste — à condition que tout y soit d'accord. L'unanimité,
        // pas la majorité, comme partout ailleurs. Mesuré sur la balance du
        // 27/10/2026 : 47 écritures classées, et pas un seul lot en désaccord.
        //
        // Le classement seulement : sans facture désignée, aucune date n'est
        // due, et l'échéance reste celle que la ligne se donne.
        {
            const parLot = new Map();
            for (const x of lignes) {
                if (!x.lettre || x.lettre === POOL_NON_LETTRE) continue;
                const k = (x.compte || '') + '|' + x.lettre;
                let e = parLot.get(k);
                if (!e) { e = { fins: new Set(), muettes: [] }; parLot.set(k, e); }
                if (x.financement) e.fins.add(x.financement); else e.muettes.push(x);
            }
            for (const e of parLot.values()) {
                if (e.fins.size !== 1 || !e.muettes.length) continue;
                const fin = [...e.fins][0];
                for (const x of e.muettes) {
                    x.financement = fin;
                    x.typeClient = typeDeClient(fin, sources) || x.typeClient || null;
                    x.origineClassement = 'Lot lettré : ses lignes classées sont unanimes';
                    x.preuveClassement = 'lot « ' + x.lettre + ' » du compte '
                        + (x.compte || '') + ' : '
                        + nomDuFinancement(fin, sources && sources.rules);
                }
            }
            // Les compteurs se refont sur le résultat, plutôt que de se
            // corriger à la main : une ligne qui cesse d'être orpheline doit
            // disparaître de la liste des orphelines comme de son total.
            orphelins.length = 0;
            stats.classees = 0; stats.orphelines = 0; stats.eurosOrphelins = 0;
            stats.reglementsClasses = 0; stats.reglementsOrphelins = 0;
            stats.eurosReglementsOrphelins = 0;
            for (const x of lignes) {
                const enc = x.nature === 'reglement' || x.nature === 'avoir';
                if (x.financement) { stats.classees++; if (enc) stats.reglementsClasses++; }
                else {
                    stats.orphelines++;
                    stats.eurosOrphelins += (x.credit || 0) - (x.debit || 0);
                    if (enc) {
                        stats.reglementsOrphelins++;
                        stats.eurosReglementsOrphelins += (x.credit || 0) - (x.debit || 0);
                        orphelins.push(x);
                    }
                }
            }
        }
        orphelins.sort((a, b) => (b.credit || 0) - (a.credit || 0));
        // Ce que la comptabilité tient pour non pointé : tout règlement ou
        // avoir resté dans le pool non lettré de son compte. Le classement par
        // dispositif peut être connu — le pool porte une créance — mais la
        // ligne n'est rapprochée d'aucune facture.
        const nonPointes = lignes
            .filter(l => (l.nature === 'reglement' || l.nature === 'avoir')
                && l.lettre === POOL_NON_LETTRE)
            .sort((a, b) => (b.credit || 0) - (a.credit || 0));
        stats.nonPointes = nonPointes.length;
        stats.eurosNonPointes = nonPointes.reduce((a, l) => a + (l.credit || 0), 0);
        return { lignes, orphelins, nonPointes, stats };
    }

    const A_CLASSER = '__A_CLASSER__';

    // ──────────────────────────────────────────────
    //  Règles de classement écrites à la main
    // ──────────────────────────────────────────────

    /**
     * Champs sur lesquels une règle peut porter.
     *
     * Le libellé est le plus riche — c'est là que figurent « ALMA », « CPF »,
     * le nom du dossier — mais aussi le plus bruyant ; le compte et
     * l'identifiant du tiers sont sûrs mais ne valent que pour un client.
     */
    const CHAMPS_REGLE = [
        { cle: 'tiers',   label: 'Nom du client',        valeur: c => c.tiers },
        { cle: 'compte',  label: 'N° de compte',         valeur: c => c.compte },
        { cle: 'idTiers', label: 'Identifiant du tiers', valeur: c => c.identifiantTiers },
        { cle: 'numero',  label: 'N° de facture',        valeur: c => c.numero },
        { cle: 'libelle', label: 'Libellé de l’écriture', valeur: c => c.libelle },
    ];

    const OPERATEURS = [
        { cle: 'contient',   label: 'contient',       test: (v, m) => v.includes(m) },
        { cle: 'commence',   label: 'commence par',   test: (v, m) => v.startsWith(m) },
        { cle: 'finit',      label: 'finit par',      test: (v, m) => v.endsWith(m) },
        { cle: 'egal',       label: 'est exactement', test: (v, m) => v === m },
    ];

    /**
     * Une règle s'applique-t-elle à cette créance ?
     *
     * La comparaison passe par la normalisation maison : sans accents, sans
     * ponctuation, en minuscules. « Clients - Alma » trouve « alma », et une
     * règle écrite en majuscules marche aussi.
     */
    function regleCorrespond(regle, creance) {
        const champ = CHAMPS_REGLE.find(c => c.cle === regle.champ);
        const op = OPERATEURS.find(o => o.cle === regle.operateur);
        if (!champ || !op || !regle.valeur) return false;
        const v = R.norm(champ.valeur(creance) || '');
        const m = R.norm(regle.valeur);
        return !!v && !!m && op.test(v, m);
    }

    /**
     * Le financement qu'imposent les règles écrites, s'il y en a un.
     *
     * L'ordre de la liste fait la priorité : la première règle qui correspond
     * l'emporte, comme dans un jeu de règles de classement bancaire. Une règle
     * plus précise se place donc au-dessus.
     */
    function financementParRegles(creance, regles) {
        for (const r of (regles || [])) {
            if (r.actif === false) continue;
            if (regleCorrespond(r, creance)) return { financement: r.financement, regle: r };
        }
        return null;
    }

    /** Combien de créances chaque règle toucherait, pour l'écrire en connaissance de cause. */
    function porteeDesRegles(creances, regles) {
        return (regles || []).map(r => {
            const touchees = (creances || []).filter(c => regleCorrespond(r, c));
            return { regle: r, nb: touchees.length, euros: touchees.reduce((s, c) => s + (c.resteDu || 0), 0) };
        });
    }


    /**
     * Balance âgée comptable : le reste dû ventilé par financement et par
     * ancienneté, dans la présentation du tableau de trésorerie.
     *
     * L'ancienneté se compte sur la date d'échéance quand le grand livre la
     * porte, à défaut sur la date de facture — une créance sans aucune des deux
     * ne peut pas être vieillie et rejoint « Non échu », faute de mieux, mais
     * elle est comptée à part.
     */
    function balanceAgee(creances, dateRef, rules, niveau) {
        const ref = dateRef || R.stripTime(new Date());
        const parCategorie = niveau === 'categorie';
        const lignes = new Map();
        let sansDate = 0;

        for (const c of creances) {
            // Deux lectures du même reste dû : par financement — le détail —
            // ou par catégorie de client, le niveau du tableau de trésorerie.
            const cle = !c.financement ? A_CLASSER
                : parCategorie ? R.categorieDe(c.financement, rules) : c.financement;
            let l = lignes.get(cle);
            if (!l) {
                l = { financement: parCategorie ? null : c.financement, cle,
                      label: !c.financement ? 'À classer'
                          : parCategorie ? cle : R.getRule(c.financement, rules).label,
                      total: 0, echu: 0, nonEchu: 0, nb: 0, crediteur: 0, nbCrediteur: 0,
                      sansDate: 0, nbSansDate: 0,
                      // « Une créance c'est là il y a une facture, qu'elle ait
                      // des paiements ou pas » — « pas d'avoir par contre »,
                      // 21/10/2026. Trois compteurs, donc : les factures, qui
                      // seules font les créances ; les avoirs ; et ce qui ne
                      // porte aucun numéro — acompte, écart de règlement,
                      // encaissement que rien ne rattache. Les trois lignes
                      // existent dans la balance et pèsent leur montant ; une
                      // seule des trois se compte en créances.
                      nbFactures: 0, nbAvoirs: 0, nbSansFacture: 0,
                      buckets: {}, creances: [] };
                for (const b of R.AGING_BUCKETS) l.buckets[b.key] = 0;
                lignes.set(cle, l);
            }
            // La balance âgée ne compte pas que des factures : elle porte tout
            // ce qui n'est pas pointé, ou ne l'est que partiellement — les
            // règlements non lettrés compris. Un solde créditeur est donc une
            // ligne de la balance comme une autre, et il vieillit comme les
            // autres, à sa date.
            //
            // Il en a longtemps été sorti — compté dans le total, mais dans
            // aucune tranche. Le total d'une ligne s'en trouvait rabaissé sous
            // la somme de ses tranches, et le « total échu » pouvait dépasser
            // le « restant dû » : B2C-Perso affichait 2 254 726 € dus pour
            // 2 429 359 € échus, ce qui ne veut rien dire. Remis dans les
            // tranches, il y entre en négatif — comme dans votre classeur, où
            // le compte 4110AFFA00100 figure à −149 €, échu — et l'égalité
            // « restant dû = somme des tranches » se rétablit d'elle-même.
            if (c.resteDu < 0) { l.crediteur += c.resteDu; l.nbCrediteur++; }

            const base = c.dateEcheance || c.dateFacture;
            if (!base) sansDate++;
            const retard = base ? R.diffDays(ref, base) : 0;
            const bucket = R.bucketFor(retard) || R.AGING_BUCKETS[0];

            l.nb++;
            if (c.sansNumero) l.nbSansFacture++;
            else if (EST_AVOIR.test(String(c.numero || ''))) l.nbAvoirs++;
            else l.nbFactures++;
            l.total += c.resteDu;

            // Une créance sans la moindre date — ni échéance, ni date de
            // facture — prenait un retard de zéro jour, tombait dans la tranche
            // la plus récente et se comptait en « non échu ». Elle avait donc
            // une ancienneté que rien ne soutient. Elle compte dans le total,
            // mais dans aucune tranche : la dater reviendrait à inventer une
            // règle, et vos règles font seules autorité.
            if (!base) {
                l.sansDate += c.resteDu;
                l.nbSansDate++;
                l.creances.push({ ...c, retardJours: null, bucket: 'sansDate' });
                continue;
            }

            l.buckets[bucket.key] += c.resteDu;
            if (retard > 0) l.echu += c.resteDu; else l.nonEchu += c.resteDu;
            l.creances.push({ ...c, retardJours: retard, bucket: bucket.key });
        }

        const rows = [...lignes.values()].sort((a, b) => {
            // « À classer » ferme la marche : c'est un reste, pas une catégorie.
            if (a.cle === A_CLASSER) return 1;
            if (b.cle === A_CLASSER) return -1;
            return b.total - a.total;
        });

        const total = { label: 'TOTAL', cle: '__TOTAL__', total: 0, echu: 0, nonEchu: 0, nb: 0,
                        crediteur: 0, nbCrediteur: 0, sansDate: 0, nbSansDate: 0,
                        nbFactures: 0, nbAvoirs: 0, nbSansFacture: 0, buckets: {} };
        for (const b of R.AGING_BUCKETS) total.buckets[b.key] = 0;
        for (const r of rows) {
            total.total += r.total; total.echu += r.echu; total.nonEchu += r.nonEchu; total.nb += r.nb;
            total.crediteur += r.crediteur; total.nbCrediteur += r.nbCrediteur;
            total.sansDate += r.sansDate; total.nbSansDate += r.nbSansDate;
            total.nbFactures += r.nbFactures; total.nbAvoirs += r.nbAvoirs;
            total.nbSansFacture += r.nbSansFacture;
            for (const b of R.AGING_BUCKETS) total.buckets[b.key] += r.buckets[b.key];
        }

        // Le solde comptable, c'est la balance âgée elle-même : elle porte tout
        // le non pointé et le partiellement pointé, crédits compris.
        total.soldeComptable = total.total;
        return { rows, total, sansDate, dateRef: ref,
                 nbAClasser: (lignes.get(A_CLASSER) || { nb: 0 }).nb,
                 eurosAClasser: (lignes.get(A_CLASSER) || { total: 0 }).total };
    }

    /**
     * Confronte la balance âgée Monday et la balance âgée comptable.
     *
     * Les deux ne peuvent pas coïncider exactement — Monday suit un circuit,
     * la comptabilité tient un compte — mais l'écart par financement dit où
     * regarder : un dispositif très au-dessus côté comptable signale des
     * factures absentes du circuit, l'inverse des règlements non lettrés.
     */
    function comparer(balanceGL, agingMonday, rules) {
        const parFin = new Map();
        const ligne = (cle, label) => {
            let l = parFin.get(cle);
            if (!l) { l = { cle, label, monday: 0, grandLivre: 0, nbMonday: 0, nbGL: 0, nbLignesGL: 0 }; parFin.set(cle, l); }
            return l;
        };
        // CE QUI SE COMPTE DE PART ET D'AUTRE : DES FACTURES.
        //
        // Monday compte des factures non réglées. La balance comptable, elle,
        // porte trois sortes de lignes : les factures, les avoirs, et ce qui
        // n'a aucun numéro — acomptes, écarts de règlement, encaissements que
        // rien ne rattache. Le total de ses lignes vaut deux fois et demie son
        // nombre de créances : 12 801 contre 5 047 sur le grand livre déposé.
        // La colonne « Nb » opposait donc 12 801 à un nombre de factures, et
        // l'encart annonçait « 12 801 créances » là où la balance publiée en
        // compte 5 047.
        //
        // « Une créance c'est là où il y a une facture, qu'elle ait des
        // paiements ou pas » — « pas d'avoir par contre ». C'est ce compte-là
        // qui se confronte. Le nombre de lignes reste donné à côté, car c'est
        // lui qui dit l'ampleur de ce que la comptabilité porte en plus.
        for (const r of balanceGL.rows) {
            const l = ligne(r.cle, r.label);
            l.grandLivre += r.total;
            l.nbGL += (r.nbFactures != null ? r.nbFactures : r.nb);
            l.nbLignesGL += r.nb;
        }
        for (const m of agingMonday) {
            const cle = m.cle || m.key || m.financement;
            const l = ligne(cle, m.label || R.getRule(cle, rules).label);
            l.monday += m.total || 0;
            l.nbMonday += m.nb || 0;
        }
        const rows = [...parFin.values()].map(l => ({
            ...l, ecart: l.grandLivre - l.monday,
            ecartRelatif: l.monday ? (l.grandLivre - l.monday) / l.monday * 100 : null,
        })).sort((a, b) => Math.abs(b.ecart) - Math.abs(a.ecart));

        const total = rows.reduce((t, r) => ({
            monday: t.monday + r.monday, grandLivre: t.grandLivre + r.grandLivre,
            nbMonday: t.nbMonday + r.nbMonday, nbGL: t.nbGL + r.nbGL,
            nbLignesGL: t.nbLignesGL + r.nbLignesGL,
        }), { monday: 0, grandLivre: 0, nbMonday: 0, nbGL: 0, nbLignesGL: 0 });
        total.ecart = total.grandLivre - total.monday;
        total.ecartRelatif = total.monday ? total.ecart / total.monday * 100 : null;
        return { rows, total };
    }

    /**
     * Dictionnaire des qualifications portées par un extrait.
     *
     * Une fois qu'un mois a été qualifié à la main, ce travail ne doit plus
     * être refait : les correspondances numéro → financement sont conservées et
     * resservent aux extraits suivants, où les mêmes factures reviennent.
     *
     * @returns {Object} clé de facture → clé de financement
     */
    /**
     * Ne retenir d'un compte ou d'un tiers que ce qui fait consensus.
     *
     * Votre règle, telle que vous l'avez corrigée : « il faut qu'il y ait
     * 100 % ». Un compte n'apprend son dispositif à ses lignes muettes que si
     * toutes ses factures connues disent la même chose. Partagé entre deux
     * dispositifs, il n'apprend rien, et c'est voulu : mieux vaut une ligne à
     * compléter qu'une ligne mal classée.
     */
    function unanimes(carte, rules) {
        const out = {};
        for (const [cle, m] of carte) {
            // Deux orthographes du même dispositif ne sont pas deux avis.
            // Sa feuille écrit « Transition Pro » 479 fois et « Transition pro »
            // 138 fois : comptées à part, un compte qui porte les deux tombait
            // sous l'unanimité et perdait sa catégorie apprise, alors
            // que ses lignes disent toutes la même chose. Le vote se fait donc
            // sur le dispositif reconnu, et l'étiquette retenue est la forme la
            // plus fréquente — celle que l'auditeur relira dans sa feuille.
            const parFin = new Map();
            for (const [q, n] of m) {
                const k = R.detectFinancement(q, rules) || R.norm(q);
                const e = parFin.get(k) || { nb: 0, formes: new Map() };
                e.nb += n;
                e.formes.set(q, (e.formes.get(q) || 0) + n);
                parFin.set(k, e);
            }
            let total = 0, tete = null, teteNb = 0;
            for (const [, e] of parFin) {
                total += e.nb;
                if (e.nb > teteNb) {
                    teteNb = e.nb;
                    tete = [...e.formes].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
                }
            }
            // Plus de raccourci de majorité. Votre règle d'origine admettait
            // 90 % : neuf factures d'un compte en CPF suffisaient à ranger la
            // dixième en CPF, alors même qu'elle disait autre chose. Vous l'avez
            // retirée — « il ne faut pas faire ce raccourci ». Un compte ou un
            // tiers n'enseigne donc son dispositif que si TOUTES ses factures
            // le disent. Au premier désaccord, il n'apprend rien, et la ligne
            // part « à compléter » : une ligne à classer vaut mieux qu'une
            // ligne mal classée.
            if (total && teteNb === total) out[cle] = { qualif: tete, nb: total, part: 1 };
        }
        return out;
    }

    function referentielDepuis(lignes, rules) {
        const ref = {};
        for (const l of (lignes || [])) {
            if (!l.cle || !l.qualif) continue;
            const fin = R.detectFinancement(l.qualif, rules);
            // Marquée « fichier » : c'est une qualification lue, pas validée.
            // Promue « valide » seulement quand elle est confirmée à la main
            // depuis « Les créances à classer ».
            if (fin) ref[l.cle] = { fin, source: 'fichier' };
        }
        return ref;
    }

    /** Le financement porté par une entrée de référentiel, quel qu'en soit le format. */
    function financementDuReferentiel(v) {
        if (!v) return null;
        return typeof v === 'string' ? v : (v.fin || null);
    }

    /** Une règle en une ligne lisible : « Nom du client contient alma ». */
    function etiquetteRegle(r) {
        const champ = CHAMPS_REGLE.find(c => c.cle === r.champ);
        const op = OPERATEURS.find(o => o.cle === r.operateur);
        return `${(champ || {}).label || r.champ} ${(op || {}).label || r.operateur} « ${r.valeur} »`;
    }


    /**
     * La répartition au prorata.
     *
     * Sa règle, le 16/10/2026 : « les paiements que l'on ne sait pas où
     * classer, j'aimerais que tu les classes au prorata dans chaque type de
     * financement, sans qu'il y ait des lignes des deux côtés. Exemple :
     * Stellantis, 5 factures B2B, 4 B2C-Entreprise ; les paiements qu'on
     * n'arrive pas à classer, s'il y en a 9, on va classer environ 5/9 côté
     * B2B, en terme de montant. »
     *
     * Une écriture qui ne nomme aucune facture, sur un compte qui en porte
     * plusieurs types, héritait du financement de la première facture de son
     * lot. Sur un compte à un seul type c'est juste ; sur un compte mixte,
     * c'est arbitraire — les huit règlements de la DR Pôle Emploi Ile-de-France
     * étaient tous rangés en AIF alors que le compte porte 210 factures POEI
     * sur 256.
     *
     *  1. La clé est le NOMBRE de factures de chaque type sur le compte.
     *  2. La cible de chaque type est sa part du montant total à répartir.
     *  3. Les lignes sont prises de la plus grosse à la plus petite et
     *     attribuées ENTIÈRES au type dont il manque le plus, en euros, pour
     *     atteindre sa cible. Aucune ligne n'est coupée entre deux types :
     *     c'est ce qu'elle demande par « sans lignes des deux côtés ».
     *  4. À égalité, le type qui porte le plus de factures, puis l'ordre
     *     alphabétique. La même balance donne deux fois le même résultat.
     *
     * Sur un compte à un seul type de financement, rien ne change.
     *
     * Ce que la règle NE fait PAS : elle ne touche pas au reste dû des
     * créances d'un lot qui contient des factures. Celui-là est déjà réparti
     * sur ces factures au prorata de leur MONTANT — la seule répartition qui
     * laisse chaque facture avec un reste dû cohérent avec son débit. Elle ne
     * change donc que deux choses : le type de financement affiché sur une
     * écriture non numérotée, et celui d'une créance « solde de compte », qui
     * n'a aucune facture à qui se raccrocher.
     */
    // Un type de financement dans lequel le prorata a le droit d'envoyer de
    // l'argent. « Alternance » tout court n'en est pas un — elle l'a dit le
    // 15/10/2026 — et un dispositif non qualifié non plus. Un compte dont les
    // factures en portent un ne se répartit pas du tout : on ne choisit pas
    // entre un type valide et un fourre-tout, on laisse le classement en place
    // et on le dit.
    const HORS_PRORATA = new Set(['ALTERNANCE', 'INCONNU', '']);

    // Les dispositifs d'alternance, quelle que soit la catégorie qui les
    // porte. Ils changent de catégorie quand elle refond son classement ;
    // leurs clés, non.
    // Les classements qu'une écriture tient d'elle-même, et non d'une créance
    // voisine : ils survivent tels quels à l'export.
    const ORIGINES_DE_LA_LIGNE = new Set([
        'Facture citée par la ligne',
        'Financement unanime du compte client',
        'Facture Filiz : alternance',
        'Libellé du compte client',
        'Réglée par GoCardless ou Stripe',
        // Ces deux-là sont des preuves de la ligne elle-même — son identifiant
        // de tiers, son compte, le numéro qu'elle porte — et non d'une créance
        // voisine. Sans cette ligne, elles se réécrivaient en « hérité de la
        // facture du même lettrage » : la colonne d'audit nommait alors une
        // facture qui n'avait rien classé, et l'apprentissage fait sur ses
        // propres balances devenait invisible dans l'export.
        'Appris de vos balances publiées',
        'Type de client (facturation) — par élimination',
        // Et la contrepartie : elle se lit sur le COMPTE de la ligne et sur son
        // montant, pas sur une facture. « mm si elles sannulent il faut les
        // classer », 14/12/2026 — la preuve qui le dit doit tenir dans la
        // colonne d'audit, sinon la page nomme une facture qui n'a rien classé.
        'Contrepartie exacte sur le même compte',
        'Contrepartie exacte, à plusieurs lignes, sur le même compte',
        // Le numéro est porté par la ligne elle-même : il ne vient d'aucune
        // créance voisine.
        'Numéro de facture (ancien grand livre)',
    ]);
    const ALTERNANCES = new Set(['ALTERNANCE', 'CORPORATE_ALTERNANCE',
                                 'OPCO_ALTERNANCE', 'PERSO_ALTERNANCE']);

    /**
     * Le CLIENT d'une écriture, par-delà ses comptes.
     *
     * Sa décision du 20/10/2026 : le prorata se lit par client, pas par compte.
     * Stellantis en est la raison — quatre comptes, chacun pur à l'intérieur
     * (deux en B2C-Entreprise, un en B2B, un sans facture), donc un prorata par
     * compte ne voyait jamais qu'il est mixte, et 143 109 € de règlements sans
     * numéro prenaient le type de la première facture venue.
     *
     * Le SIREN prime et ne se discute pas : deux SIREN différents ne sont
     * JAMAIS le même client, quoi que disent les noms — « ENGIE » et
     * « ENGIE SA » en portent deux, « KOBA » aussi, à un chiffre près. Un
     * compte sans SIREN rejoint un SIREN seulement si son nom, débarrassé de
     * sa forme juridique et d'un numéro d'ordre final, n'en désigne qu'un.
     * Sinon il reste seul : mieux vaut un client de trop qu'une fusion fausse.
     */
    function nomSouple(nom) {
        return String(nom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
            .replace(/\b(SASU|SARL|EURL|SNC|SCA|SAS|SA|SE)\b/g, ' ')
            .replace(/\s+\d{1,3}$/, '').replace(/\s+/g, '');
    }
    function clientDeLigne(lignes) {
        const sirensDuNom = new Map();
        for (const l of (lignes || [])) {
            const n = nomSouple(l.tiers); if (!n) continue;
            const s = String(l.siren || '').replace(/\D/g, ''); if (s.length < 9) continue;
            if (!sirensDuNom.has(n)) sirensDuNom.set(n, new Set());
            sirensDuNom.get(n).add(s);
        }
        return l => {
            const s = String(l.siren || '').replace(/\D/g, '');
            if (s.length >= 9) return 'SIREN:' + s;
            const n = nomSouple(l.tiers);
            if (n) {
                const ss = sirensDuNom.get(n);
                if (ss && ss.size === 1) return 'SIREN:' + [...ss][0];
                return 'NOM:' + n;
            }
            return 'CPT:' + (l.compte || '');
        };
    }

    function cleDuCompte(lignes) {
        // Les factures de chaque CLIENT, comptées par type de financement, et
        // l'encours qu'elles portent — il sert à départager deux types à
        // égalité, plutôt que l'ordre alphabétique : sur une clé 4/4,
        // l'alphabet décidait du plus gros règlement du client.
        const client = clientDeLigne(lignes);
        const parCompte = new Map(), nomDuClient = new Map();
        for (const l of (lignes || [])) {
            if (l.nature !== 'facture' || !l.compte || !l.financement) continue;
            const cli = client(l);
            if (!nomDuClient.has(cli)) nomDuClient.set(cli, l.tiers || l.compte || '');
            let g = parCompte.get(cli);
            if (!g) { g = new Map(); parCompte.set(cli, g); }
            const x = g.get(l.financement) || { nb: 0, euros: 0 };
            x.nb++; x.euros += Math.abs(l.debit || 0);
            g.set(l.financement, x);
        }
        const out = new Map(), ecartes = [];
        out.client = client;
        out.nom = nomDuClient;
        for (const [compte, g] of parCompte) {
            if (g.size < 2) continue;
            const mauvais = [...g.keys()].filter(f => HORS_PRORATA.has(f));
            if (mauvais.length) { ecartes.push({ compte, types: mauvais }); continue; }
            const total = [...g.values()].reduce((a, b) => a + b.nb, 0);
            const ordre = [...g].sort((a, b) => b[1].nb - a[1].nb
                || b[1].euros - a[1].euros || (a[0] < b[0] ? -1 : 1));
            // Sa règle du 20/10/2026 : « moins que 5 % on ne partage pas ».
            // Un dispositif qui ne pèse pas 5 % des factures du compte n'est pas
            // servi du tout. Sur le compte Stripe — 476 Financement personnel,
            // 1 B2C-Entreprise, 1 Perso-Alternance — deux parts de 0,2 % se
            // faisaient servir par des lignes entières, parce qu'une ligne ne se
            // coupe pas en deux : 43 règlements partaient dans un dispositif que
            // deux factures sur 478 justifiaient. Les parts retenues sont
            // renormalisées entre elles, sans quoi la masse ne serait pas servie.
            const SEUIL = 0.05;
            let gardes = ordre.filter(([, x]) => x.nb / total >= SEUIL);
            if (!gardes.length) gardes = ordre.slice(0, 1);
            const ecartesSeuil = ordre.filter(([f]) => !gardes.some(([k]) => k === f))
                .map(([fin, x]) => ({ fin, nb: x.nb, part: x.nb / total }));
            const base = gardes.reduce((a, [, x]) => a + x.nb, 0) || 1;
            // Quand un seul dispositif passe le seuil, il n'y a plus d'arbitrage
            // mais il y a toujours un classement à faire : TOUTES les lignes lui
            // reviennent. Écarter le compte les laisserait sur le dispositif
            // minoritaire dont elles ont hérité — l'inverse de ce que le seuil
            // cherche à obtenir.
            out.set(compte, {
                total,
                sousSeuil: ecartesSeuil,
                parts: gardes.map(([fin, x]) => ({ fin, nb: x.nb, euros: x.euros, part: x.nb / base })),
            });
        }
        out.ecartes = ecartes;
        return out;
    }

    // Le type qui doit recevoir la prochaine ligne : celui dont il manque le
    // plus, en euros, pour atteindre sa cible.
    function quiRecoit(cle, pose, masse) {
        let choisi = null, manque = -Infinity;
        for (const p of cle.parts) {
            const q = p.part * masse - (pose.get(p.fin) || 0);
            if (q > manque + 1e-9) { manque = q; choisi = p.fin; }
        }
        return choisi || (cle.parts[0] && cle.parts[0].fin) || null;
    }

    // Ce qui a décidé cette ligne : la clé en toutes lettres, la part visée, et
    // la part réellement obtenue. Les deux diffèrent dès qu'une ligne est trop
    // grosse pour tenir dans la part de son type — et une ligne ne se coupe
    // pas en deux, c'est sa règle. Le dire est le seul moyen qu'un écart ne
    // passe pas pour une erreur de calcul.
    function phraseDeLaCle(cle, compte, fin, pose, masse, o) {
        const p = cle.parts.find(x => x.fin === fin);
        const obtenue = masse > 0 ? (pose.get(fin) || 0) / masse : 0;
        const visee = p ? p.part : 0;
        // Le dispositif se nomme ici comme la colonne « Type de financement »
        // le nomme sur la même ligne. Une clé que le référentiel ne connaît pas
        // reste écrite telle quelle : getRule rendrait sa règle de repli, qui
        // renommerait la preuve en silence.
        const liste = (o && o.rules) || null;
        const nom = k => {
            const r = liste ? liste.find(x => x && x.key === k) : null;
            return (r && r.label) || k;
        };
        let t = cle.parts.map(x => x.nb + ' ' + nom(x.fin)).join(' · ')
            + ' — ' + cle.total + ' factures du client ' + (compte || '')
            + ' · part visée pour ' + nom(fin) + ' : ' + Math.round(visee * 100) + ' %';
        if (Math.abs(obtenue - visee) >= 0.01) {
            t += ' · part obtenue : ' + Math.round(obtenue * 100) + ' %'
               + ' (les lignes ne se coupent pas en deux)';
        }
        return t;
    }

    /**
     * Répartit les écritures non numérotées d'un compte mixte, et les créances
     * « solde de compte » qui n'ont aucune facture. Modifie sur place et rend
     * le compte rendu de ce qui a bougé.
     */
    /**
     * France Travail : le montant tranche, pas le prorata.
     *
     * « Pour les paiements AIF et POEI, au lieu de faire un prorata on va
     * garder la règle de la facturation : chaque paiement au-dessus de 7 000 €
     * est de la POEI », 21/10/2026. C'est la règle que la facturation applique
     * déjà aux créances France Travail (SEUIL_POEI, plus haut) : la POEI passe
     * par l'employeur, l'AIF est une aide accordée à la personne, et les
     * montants s'en ressentent.
     *
     * Elle remplace le prorata partout où le choix se fait entre ces deux
     * dispositifs, et nulle part ailleurs. AIF et POEI partagent le même
     * barème — fin de formation + 60 j — et la même famille de provision :
     * ce classement ne déplace donc ni une date ni un euro de provision, il
     * dit seulement de quel dispositif relève l'encaissement.
     */
    const AIF_POEI = new Set(['AIF', 'POEI']);
    const seulementAifPoei = cle => {
        const fins = (cle.parts || []).map(p => p.fin).filter(Boolean);
        return fins.length > 0 && fins.every(f => AIF_POEI.has(f));
    };
    // « On ne répartit au prorata que les lignes que l'on ne sait pas classer »,
    // « c'est sa décision qui prime » — 20/10/2026. Ce qu'elle a tranché à la
    // main, repris de ses balances remises aux commissaires ou décidé sur le
    // client EST classé : ni le prorata ni la règle du montant ne repassent
    // derrière. Le commentaire de la chaîne l'annonçait déjà ; le code, lui,
    // appelait le prorata APRÈS les compléments et réécrivait par-dessus — son
    // complément « AIF » du 14/12/2026 sur le crédit FA-AIF-0000166 repartait
    // en POEI à chaque construction, sans un mot.
    const A_LA_MAIN = /^(Complété à la main|Décision à la main|Repris de la balance âgée)/;
    const aLaMain = o => A_LA_MAIN.test(String((o && o.origineClassement) || ''));
    const ORIGINE_MONTANT = 'Montant du règlement (règle France Travail)';
    const parLeMontant = montant => Math.abs(montant || 0) > SEUIL_POEI ? 'POEI' : 'AIF';
    const preuveDuMontant = montant => Math.abs(montant || 0) > SEUIL_POEI
        ? 'Règle de la facturation France Travail : au-dessus de 7 000 €, une POEI'
        : 'Règle de la facturation France Travail : 7 000 € ou moins, une AIF';

    function repartirAuProrata(lignes, creances, o) {
        const cles = cleDuCompte(lignes);
        const bilan = { comptes: 0, lignes: 0, lignesChangees: 0, euros: 0,
                        creances: 0, creancesChangees: 0, eurosCreances: 0,
                        montant: 0, montantChangees: 0,
                        ecartes: cles.ecartes || [] };

        // La règle France Travail vaut aussi HORS prorata. Sur un compte à
        // dispositif unique — 411C000194049, cent une écritures toutes AIF —
        // le prorata n'a rien à départager, et l'encaissement tenait son
        // dispositif d'une facture voisine non lettrée. « Oui étends la règle
        // aux 12 autres », 21/10/2026 : ce qui vaut par le montant ne doit pas
        // valoir par coïncidence.
        //
        // Même porte d'entrée que le prorata : l'écriture ne nomme aucune
        // facture et n'est pas lettrée. Nommée ou lettrée, son classement est
        // prouvé et rien ne le remplace.
        const parMontantSeul = (objet, montant, poser) => {
            if (objet.numero) return false;
            if (aLaMain(objet)) return false;
            // Le numéro que l'écriture nomme dit le dispositif : le seuil des
            // 7 000 € ne départage que ce qui ne porte aucune marque.
            if (AIF_POEI.has(dispositifDuNumero(objet.numeroDocument))) return false;
            if (objet.lettre && objet.lettre !== POOL_NON_LETTRE) return false;
            if (!AIF_POEI.has(objet.financement)) return false;
            if (objet.origineClassement === ORIGINE_MONTANT) return false;
            const fin = parLeMontant(montant);
            bilan.montant++;
            if (objet.financement !== fin) { bilan.montantChangees++; poser(fin); }
            objet.financement = fin;
            objet.typeClient = typeDeClient(fin, o) || objet.typeClient || null;
            objet.origineClassement = ORIGINE_MONTANT;
            objet.preuveClassement = preuveDuMontant(montant);
            return true;
        };
        const passeDuMontant = () => {
            for (const l of (lignes || [])) {
                if (l.nature !== 'reglement' && l.nature !== 'avoir') continue;
                parMontantSeul(l, Math.abs(l.debit || 0) + Math.abs(l.credit || 0),
                               fin => Object.assign(l, datation(l, fin, o)));
            }
            for (const c of (creances || [])) {
                if (c.cle) continue;
                parMontantSeul(c, Math.abs(c.resteDu || 0),
                               fin => Object.assign(c, datation(c, fin, o)));
            }
        };

        if (!cles.size) { passeDuMontant(); return bilan; }

        // ── les écritures ──
        const parCompte = new Map();
        for (const l of (lignes || [])) {
            if (l.nature !== 'reglement' && l.nature !== 'avoir') continue;
            // « On ne répartit au prorata que les lignes que l'on ne sait pas
            // classer » — sa règle du 20/10/2026. Deux conditions, et rien
            // d'autre ne décide :
            //
            //   — la ligne ne nomme aucune facture. Si elle en nomme une, elle
            //     prend son dispositif, point ;
            //   — elle n'est pas lettrée. Un lettrage la rattache à une facture
            //     précise : son classement est connu, pas emprunté. Huit
            //     écritures lettrées, 180 935 € dont 120 879 € chez OPCO ATLAS,
            //     étaient réparties alors que leur lettrage disait déjà d'où
            //     elles venaient.
            //
            // Ne restent que les écritures du pool non lettré, dont le
            // classement n'est qu'un emprunt à une facture du même compte
            // choisie sans preuve. L'étiquette d'origine ne décide pas : une
            // ligne héritée d'une facture Filiz n'est pas mieux classée pour
            // autant si rien ne la lie à cette facture.
            if (l.numero) continue;
            if (aLaMain(l)) continue;
            if (l.lettre && l.lettre !== POOL_NON_LETTRE) continue;
            const cli = cles.client(l);
            if (!cles.has(cli)) continue;
            if (!parCompte.has(cli)) parCompte.set(cli, []);
            parCompte.get(cli).push(l);
        }
        for (const [compte, liste] of parCompte) {
            const cle = cles.get(compte);
            const mt = l => Math.abs(l.debit || 0) + Math.abs(l.credit || 0);
            const masse = liste.reduce((s, l) => s + mt(l), 0);
            if (!(masse > 0)) continue;
            bilan.comptes++;
            const pose = new Map(cle.parts.map(p => [p.fin, 0]));
            // Le tri par montant décroissant, puis par clé de ligne : deux
            // lignes du même montant doivent se ranger dans le même ordre
            // d'un mois sur l'autre, sinon le classement danserait tout seul.
            const tri = liste.slice().sort((a, b) => mt(b) - mt(a)
                || (String(a.cleGroupe || '') + a.date < String(b.cleGroupe || '') + b.date ? -1 : 1));
            // Deux passes : on attribue d'abord TOUTES les lignes, puis on
            // écrit la preuve. La part obtenue ne se connaît qu'à la fin —
            // l'écrire au fil de l'eau faisait dire « part obtenue : 19 % » à
            // une ligne dont le type finissait à 82 %.
            const parMontant = seulementAifPoei(cle);
            const choix = new Map();
            for (const l of tri) {
                if (parMontant) { choix.set(l, parLeMontant(mt(l))); continue; }
                const fin = quiRecoit(cle, pose, masse);
                if (!fin) continue;
                pose.set(fin, (pose.get(fin) || 0) + mt(l));
                choix.set(l, fin);
            }
            for (const [l, fin] of choix) {
                bilan.lignes++;
                if (parMontant) { bilan.montant++; if (l.financement !== fin) bilan.montantChangees++; }
                if (l.financement !== fin) { bilan.lignesChangees++; bilan.euros += mt(l);
                    // Un reclassement change le barème, donc la date : la même
                    // règle que pour un reclassement à la main. Sans cela une
                    // écriture France Travail passée en AIF gardait « fin de
                    // formation + 30 j » quand le barème AIF dit + 60.
                    Object.assign(l, datation(l, fin, o)); }
                l.financement = fin;
                l.typeClient = typeDeClient(fin, o) || l.typeClient || null;
                l.origineClassement = parMontant ? ORIGINE_MONTANT
                    : 'Réparti au prorata des factures du client';
                l.preuveClassement = parMontant ? preuveDuMontant(mt(l))
                    : phraseDeLaCle(cle, cles.nom.get(compte) || compte, fin, pose, masse, o);
            }
        }

        // ── les créances « solde de compte » : aucune facture dans le lot ──
        const parCompteC = new Map();
        for (const c of (creances || [])) {
            if (c.numero || c.cle) continue;
            if (aLaMain(c)) continue;
            // Même raison : un solde dont l'écriture nomme une FA-AIF- ou une
            // FA-POEI- est classé, il n'y a rien à répartir ni à arbitrer.
            if (AIF_POEI.has(dispositifDuNumero(c.numeroDocument))) continue;
            // Même règle pour les soldes de compte : lettré, donc classé.
            if (c.lettre && c.lettre !== POOL_NON_LETTRE) continue;
            const cli = cles.client(c);
            if (!cles.has(cli)) continue;
            if (!parCompteC.has(cli)) parCompteC.set(cli, []);
            parCompteC.get(cli).push(c);
        }
        for (const [compte, liste] of parCompteC) {
            const cle = cles.get(compte);
            const masse = liste.reduce((s, c) => s + Math.abs(c.resteDu || 0), 0);
            if (!(masse > 0)) continue;
            const pose = new Map(cle.parts.map(p => [p.fin, 0]));
            const tri = liste.slice().sort((a, b) => Math.abs(b.resteDu || 0) - Math.abs(a.resteDu || 0)
                || (String(a.lettre || '') < String(b.lettre || '') ? -1 : 1));
            const parMontant = seulementAifPoei(cle);
            const choix = new Map();
            for (const c of tri) {
                if (parMontant) { choix.set(c, parLeMontant(c.resteDu)); continue; }
                const fin = quiRecoit(cle, pose, masse);
                if (!fin) continue;
                pose.set(fin, (pose.get(fin) || 0) + Math.abs(c.resteDu || 0));
                choix.set(c, fin);
            }
            for (const [c, fin] of choix) {
                bilan.creances++;
                if (parMontant) { bilan.montant++; if (c.financement !== fin) bilan.montantChangees++; }
                if (c.financement !== fin) {
                    bilan.creancesChangees++;
                    bilan.eurosCreances += Math.abs(c.resteDu || 0);
                }
                Object.assign(c, datation(c, fin, o));
                c.financement = fin;
                c.typeClient = typeDeClient(fin, o) || c.typeClient || null;
                c.origineClassement = parMontant ? ORIGINE_MONTANT
                    : 'Réparti au prorata des factures du client';
                c.preuveClassement = parMontant ? preuveDuMontant(c.resteDu)
                    : phraseDeLaCle(cle, cles.nom.get(compte) || compte, fin, pose, masse, o);
            }
        }
        // En dernier, pour que ce qui est annoncé soit ce qui est appliqué : le
        // prorata ne réécrit pas par-dessus.
        passeDuMontant();
        return bilan;
    }

    global.LioraGrandLivre = {
        referentielDepuis, financementDuReferentiel, CHAMPS_REGLE, OPERATEURS, porteeDesMotifs,
        // La règle d'unanimité est exposée pour que l'apprentissage puisse se
        // faire sur les balances âgées déjà publiées sans la recopier ailleurs :
        // « d'une balance âgée à l'autre on doit pouvoir garder les règles posées
        // pour les clients », 14/12/2026. Une seule écriture de la règle, un seul
        // endroit où la corriger.
        unanimes,
        estEntreprise,
        regleCorrespond, financementParRegles, porteeDesRegles, etiquetteRegle,
        A_CLASSER, POOL_NON_LETTRE, MOTIFS_NUMERO, numeroDepuisTexte,
        creancesOuvertes, facturesToutes, referencesVersement, classer, classerEcritures, propositionsRapprochement,
        repartirAuProrata, cleDuCompte, redater,
        pointageParMois, pointageParFinancement, ecrituresAPlat, balanceAgee, comparer,
        dateDepuisTexte,
        MOTIFS_COMPTE, financementDuLibelle, typeDeClient, SEUIL_POEI,
        COLONNES, TOLERANCE, EST_FACTURE, EST_AVOIR, nomDeLaDate, echeanceDuRepli,
        detecterColonnes, estComptable, lettreDe, lire, lireComptable, lireSimple,
    };
})(window);
