/* ==========================================================
   Liora — Suivi Recouvrement
   app.js — Orchestration : état, chargement, filtres, rendu

   v2.31.0 — 2 septembre 2026
   ========================================================== */

(function () {
    'use strict';

    // Version de l'application, affichée dans la barre supérieure et dans
    // l'onglet Données. Elle figure ainsi sur toute capture d'écran, ce qui
    // évite d'avoir à deviner quelle version tourne quand un chiffre surprend.
    const VERSION = '4.0.0';
    const VERSION_DATE = '24 octobre 2026';

    const R = window.LioraRules;
    const PR = window.LioraPrelevements;
    const S = window.LioraStore;
    const M = window.LioraMonday;
    const I = window.LioraIngest;
    const X = window.LioraMetrics;
    const U = window.LioraUI;
    const SE = window.LioraSellsy;
    const Z = window.LioraZoho;
    const API = window.LioraAPI;

    /**
     * La facturation, Sellsy d'abord puis la table Zoho figée.
     *
     * Zoho n'émet plus rien : ses factures sont closes et embarquées dans
     * l'application, il n'y a donc rien à recharger. Elles passent après
     * l'export Sellsy, qui est la source vivante : sur un numéro connu des
     * deux, c'est Sellsy qui l'emporte.
     */
    function lignesFacturation() {
        const vivant = (state.sellsy && state.sellsy.lignes) || [];
        return Z ? vivant.concat(Z.lignes()) : vivant;
    }
    const GL = window.LioraGrandLivre;
    const { $, $$ } = U;

    // ══════════════════════════════════════════════
    //  État
    // ══════════════════════════════════════════════

    const state = {
        factures: [],          // factures consolidées + enrichies
        brutes: [],            // factures avant consolidation (pour ré-enrichir)
        boards: [],            // [{ id, name, role, perimetre, source, financementDefaut, actif, itemsCount, columns, mapping }]
        rules: R.DEFAULT_ECHEANCE_RULES.map(r => ({ ...r })),
        // Financements corrigés à la main, par numéro de facture : { cle: 'B2B' }
        financementsManuels: {},
        grandLivre: [],
        imports: [],
        // L'arrêté des données déposées à côté de la page : { le, a }.
        arreteDepose: null,

        // Contrôle d'exhaustivité Sellsy ↔ Monday
        sellsy: { lignes: [], mapping: {}, entetes: [], ignorees: 0, nomFichier: null, date: null },
        sellsyResultat: null,
        // Le fichier du financeur — Filiz, Transition Pro, OPCO — qui porte les
        // dates de formation absentes des tableaux d'alternance.
        dossiers: { lignes: [], mapping: {}, colonnes: [], ignorees: 0, nomFichier: null, date: null },
        dossiersStats: null,
        glLecture: null,
        glOuvertes: [],
        // Correspondances numéro de facture → financement, apprises des
        // extraits déjà qualifiés. C'est l'ancien grand livre classé qui fait
        // foi : une fois ce travail fait, il ne se refait plus.
        qualifRef: {},
        // Ce qu'une balance déjà classée a appris, au-delà des factures :
        // le dispositif d'un compte client et celui d'un identifiant de tiers.
        // Quatre lignes sur dix n'ont pas de numéro de facture — règlements,
        // avoirs, soldes de compte — et c'est par là qu'elles se retrouvent.
        glAppris: { factures: {}, tiers: {}, comptes: {} },
        // Règles de classement écrites à la main : « le libellé contient ALMA
        // → financement personnel ». Elles valent pour tous les extraits.
        reglesClassement: [],
        glCreances: [],
        glToutes: [],       // toutes les factures du grand livre, soldées comprises
        // Les écritures du grand livre à plat, gardées pour que le classement
        // descende sur les règlements et que les non rattachés se pointent.
        glLignes: [],
        glEcritures: null,
        glBalance: null,
        glComparaison: null,

        // Prélèvements GoCardless
        gcl: { paiements: [], clients: [], mandats: [], abonnements: [], versements: [],
               fichiers: [], unite: null },
        derniereActualisation: null,
        chargementEnCours: false,
        progression: null,       // { fait, total, nom, lignes } pendant un chargement
        apprenants: [],
        gclOrphelins: 0,
        token: '',
        compte: null,

        options: {
            masquerTechnique: true,
            payeesHorsPortefeuille: false,
            montantsExacts: true,         // balances âgées : à l'euro, pas en k€
            // « On ne met pas de date arbitraire » vaut aussi pour un seuil :
            // 360 jours est la frontière « plus de douze mois » de la balance
            // âgée, au jour près, et il se règle ici.
            seuilBadDebtJours: 360,
            actualisationAuto: 30,        // minutes, 0 = désactivée
            actualiserAuDemarrage: true,
        },

        filtres: {
            mois: null,                    // Set|null
            baseMois: 'echeance',
            perimetre: 'Tous',
            sources: new Set(['recouvrement', 'adv', 'opco', 'b2c']),
            financements: null,
            etats: null,
            boards: null,
            bucket: null,
            client: null,
            etapes: null,
            qualif: null,
            // Les créances annulées par un avoir : hors du portefeuille par
            // défaut, puisque rien n'est rentré et que rien n'est à relancer.
            inclureAvoirs: false,
            // Les factures que Sellsy connaît et que Monday ignore. Hors du
            // portefeuille par défaut : elles ne viennent pas du circuit, et
            // les faire entrer change tous les totaux — ce doit être un choix.
            inclureSellsyManquantes: false,
            sansEcheance: false,     // n'afficher que les créances non datées
            recherche: '',
            retardMin: null,
            retardMax: null,
            dateRef: R.stripTime(new Date()),
        },

        ui: {
            uniteMois: 'euros',
            uniteHeat: 'euros',
            uniteRecup: 'euros',
            repartitionDims: 'perimetre,financement',
            fluxUnite: 'euros',
            treemapDim: 'financement',
            dsoMethode: 'countback',
            histoUnite: 'euros',
            repartitionOuverts: new Set(),
            agingDim: 'financement',
            agingSource: 'monday',
            pointageNiveau: 'financement',
            glNiveau: 'financement',
            page: 1,
            pageSize: 50,
            tri: { key: 'retardJours', sens: 'desc' },
            triFin: { key: 'eurEnRetard', sens: 'desc' },
            mappingBoardId: null,
            onglet: 'dashboard',
            rangUnite: 'nb',
            prlvEtat: '',
            prlvFenetre: 0,
            prlvRecherche: '',
            triPrlv: { key: 'montantEchoue', sens: 'desc' },
            evoCatUnite: 'nb',
            cmpBase: 'precedent',
            cmpCatBase: 'precedent',
            evoDetail: false,
            reglOrigine: 'recouvrement',
            topClients: 'gros',           // ou 'degrades'
            badDebtFin: null,             // dispositif isolé sur la courbe de bad debt
            finDetail: null,
            sellsyVue: 'absentes',
            sellsyPortee: 'traiter',
            sellsyPage: 1,
            triSellsy: { key: 'montant', sens: 'desc' },
            // Fenêtre des graphiques mensuels : l'historique remonte à 2021,
            // mais deux ans suffisent à lire une tendance sans écraser l'axe.
            fenetreMois: 24,
        },

        moisDispo: [],
    };

    window.__recouvrement = state;   // utile pour le débogage

    // ══════════════════════════════════════════════
    //  Les dates du grand livre, écrites puis relues
    // ══════════════════════════════════════════════
    //
    // UNE DATE EST UN JOUR, PAS UN INSTANT.
    //
    // Les dates du moteur sont des minuits LOCAUX : le 22 octobre, c'est le
    // 22 octobre à 0 h chez vous. Enregistrées par toISOString(), elles
    // devenaient l'instant universel correspondant — « 2026-10-21T22:00:00Z »
    // pour le 22 octobre à Paris. R.parseDate, qui lit les quatre premiers
    // chiffres d'une chaîne comme une date, les relisait alors au 21.
    //
    // Toutes les dates du grand livre reculaient ainsi d'un jour à chaque
    // passage par le stockage : sur le grand livre déposé, 25 602 dates de
    // créance sur 25 602. L'ancienneté, le partage échu / non échu et donc la
    // confrontation avec Monday s'en trouvaient décalés d'une journée.
    //
    // On écrit désormais le jour lui-même. Les instantanés enregistrés avant
    // cette correction gardent l'ancienne forme : elle est reconnue et relue à
    // l'heure locale, pour qu'un classeur ouvert avant ne demande pas de
    // réimporter le grand livre.
    const jourISO = d => (d instanceof Date && !isNaN(d))
        ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
            + '-' + String(d.getDate()).padStart(2, '0')
        : null;
    /**
     * La date à laquelle la balance comptable est arrêtée.
     *
     * C'est celle du grand livre déposé, relevée une fois pour toutes au
     * dépôt. Tant qu'aucun grand livre n'est chargé, la date du jour fait
     * l'affaire : il n'y a rien à vieillir.
     */
    const dateArreteGL = () => {
        const d = state.glLecture && state.glLecture.arrete;
        return (d && R.parseDate(d)) || state.filtres.dateRef || R.stripTime(new Date());
    };

    const dateStockee = v => {
        if (!v) return null;
        if (v instanceof Date) return R.parseDate(v);
        const s = String(v);
        // « 2026-10-21T22:00:00.000Z » : un instant, à ramener à son jour local.
        return /^\d{4}-\d{2}-\d{2}T/.test(s) ? R.parseDate(new Date(s)) : R.parseDate(s);
    };


    // ══════════════════════════════════════════════
    //  Démarrage
    // ══════════════════════════════════════════════

    /**
     * La page affichée est-elle celle qui est installée sur le poste ?
     *
     * Sans réponse à cette question, une mise à jour peut sembler installée
     * sans l'être : les fichiers sont bien remplacés, mais le navigateur
     * continue de servir l'ancienne page depuis son cache, parfois des
     * heures durant. Le bandeau le dit, et propose de charger la bonne.
     */
    async function verifierPageAJour() {
        // Republier un artefact sert la nouvelle version à tous : il n'y a
        // pas de page périmée à détecter, et rien à retélécharger.
        return;
        let installee;
        try {
            const r = await fetch('index.html', { cache: 'no-store' });
            if (!r.ok) return;
            installee = ((await r.text()).match(/app\.js\?v=([0-9.]+)/) || [])[1];
        } catch {
            return;   // ouverte en file:// : il n'y a rien à relire
        }
        if (!installee || installee === VERSION) return;

        const bandeau = document.createElement('div');
        bandeau.className = 'bandeau-version';
        bandeau.innerHTML = '<span>Vous utilisez la version <strong>' + U.escapeHtml(VERSION)
            + '</strong> alors que la <strong>' + U.escapeHtml(installee) + '</strong> est installée '
            + 'sur ce poste : votre navigateur ressert la page depuis son cache.</span>';
        const bouton = document.createElement('button');
        bouton.className = 'btn btn-primary btn-sm';
        bouton.textContent = 'Charger la ' + installee;
        // Une adresse jamais vue ne peut pas venir du cache. L'origine ne
        // change pas : le jeton Monday et les données chargées restent en place.
        bouton.addEventListener('click', () => {
            location.replace('index.html?maj=' + new Date().getTime());
        });
        bandeau.appendChild(bouton);
        document.body.insertBefore(bandeau, document.body.firstChild);
    }

    async function boot() {
        U.initChartDefaults();
        $$('#brand-version').forEach(el => {
            el.textContent = 'v' + VERSION;
            el.title = 'Version ' + VERSION + ' — ' + VERSION_DATE;
        });

        // Le navigateur peut resservir un app.js d'une version antérieure : les
        // fichiers portent donc leur version dans leur adresse, et l'on vérifie
        // ici que la page et le script viennent bien de la même. Sans ce
        // contrôle, une mise à jour pouvait sembler installée sans l'être.
        const marque = (document.querySelector('script[src*="app.js"]') || {}).src || '';
        const versionPage = (marque.match(/[?&]v=([0-9.]+)/) || [])[1];
        if (versionPage && versionPage !== VERSION) {
            U.toast(`Cette page charge la version ${VERSION} alors qu'elle attend la ${versionPage} : `
                + 'votre navigateur ressert d\'anciens fichiers. Faites Ctrl + F5 pour forcer le rechargement.',
                'error', 15000);
        }
        // Ce contrôle-là ne voit pas le cas le plus traître : index.html
        // lui-même resservi depuis le cache. La page demande alors
        // app.js?v=2.57.0, le navigateur la lui sert depuis le cache aussi,
        // les deux versions concordent — et l'application tourne sur une
        // version périmée sans que rien ne le signale, alors que les
        // nouveaux fichiers sont bien sur le disque. On va donc relire
        // index.html sur le disque, en court-circuitant le cache.
        verifierPageAJour();
        brancherEvenements();
        brancherLotsTuiles();

        const [token, boards, rules, options, imports, gl, factures, finManuels] = await Promise.all([
            S.get(S.KEYS.settings, {}).then(s => (s && s.token) || ''),
            S.get(S.KEYS.boards, []),
            S.get(S.KEYS.rules, null),
            S.get(S.KEYS.settings, {}),
            S.get(S.KEYS.imports, []),
            S.get(S.KEYS.grandLivre, []),
            S.get(S.KEYS.factures, []),
            S.get(S.KEYS.finManuels, {}),
        ]);
        state.financementsManuels = finManuels || {};

        state.token = token || '';
        state.boards = boards || [];
        state.imports = imports || [];
        state.grandLivre = gl || [];
        if (rules && rules.length) state.rules = rules;
        // La règle du 14/12/2026 passe aussi sur une copie enregistrée dans le navigateur : la bascule du
        // B2C - Entreprise au 30/10/2026 s'y ajoute. Un B2B laissé à 30 jours par la version publiée quelques minutes
        // ce jour-là revient aux 60 jours confirmés.
        (state.rules || []).forEach(r => {
            const d = R.DEFAULT_ECHEANCE_RULES.find(x => x.key === r.key); if (!d) return;
            if (r.key === 'BTC_ENTREPRISE' && !r.bascule && d.bascule) { r.bascule = { ...d.bascule }; r.note = d.note; }
            if (r.key === 'B2B' && r.base === 'dateFinFormation' && +r.jours === 30) { r.jours = d.jours; r.note = d.note; }
            // Transition Pro, 14/12/2026 : fin de formation + 30 jours. Une copie restée à l'ancien délai de 60 jours suit.
            if (r.key === 'TRANSITION' && r.base === 'dateFinFormation' && +r.jours === 60) { r.jours = d.jours; r.note = d.note; }
        });
        if (options && options.options) Object.assign(state.options, options.options);

        // LE JEU DE DÉMONSTRATION SE RECONNAÎT À SES TABLEAUX.
        //
        // Inutile de persister un drapeau de plus : les tableaux inventés
        // portent « Démonstration » comme espace de travail, et eux sont
        // enregistrés. Au rechargement, le bandeau revient donc tout seul —
        // c'est précisément ce qui manquait, puisque le message d'alerte, lui,
        // ne revenait pas.
        state.demo = (state.boards || []).length > 0
            && state.boards.every(b => b.workspace === 'Démonstration');


        if (state.token) {
            $('#monday-token').value = state.token;
            $('#settings-token').value = state.token;
        }
        appliquerOptionsAuxCases();
        // Les actes ont été branchés avant cette relecture : leur état
        // enregistré n'est connu que maintenant.
        appliquerActes();

        // L'aide reste activée d'une session à l'autre
        try {
            if (await S.get('rec_aide', false)) {
                document.body.classList.add('aide');
                $('#btn-aide').classList.add('actif');
            }
        } catch { /* ignore */ }

        avertirProtocoleFichier();

        try {
            const gcl = await S.get(S.KEYS.gocardless, null);
            // Un export de versements seul est légitime : il ne parle d'aucun
            // apprenant, mais il dit ce qui est arrivé en banque.
            if (gcl && ((gcl.paiements && gcl.paiements.length)
                        || (gcl.versements && gcl.versements.length))) {
                state.gcl.paiements = (gcl.paiements || []).map(revivreGcl);
                state.gcl.clients = (gcl.clients || []).map(revivreGcl);
                state.gcl.mandats = (gcl.mandats || []).map(revivreGcl);
                state.gcl.abonnements = (gcl.abonnements || []).map(revivreGcl);
                state.gcl.versements = (gcl.versements || []).map(revivreGcl);
                state.gcl.fichiers = gcl.fichiers || [];
                recalculerPrelevements();
            }
        } catch (e) { console.warn('[Recouvrement] Rechargement GoCardless impossible', e); }

        try {
            state.glLecture = await S.get('rec_gl_lecture', null);
            state.glOuvertes = (await S.get('rec_gl_ouvertes', [])) || [];
            state.glToutes = (await S.get('rec_gl_factures', [])) || [];
            state.qualifRef = (await S.get('rec_qualif_ref', {})) || {};
            state.glAppris = (await S.get('rec_gl_appris', null))
                || { factures: {}, tiers: {}, comptes: {} };
            state.reglesClassement = (await S.get('rec_regles_classement', [])) || [];
            state.glLignes = ((await S.get('rec_gl_lignes', [])) || [])
                .map(l => ({ ...l, date: dateStockee(l.date) }));
        } catch { /* ignore */ }

        try {
            const sellsy = revivreSellsy(await S.get(S.KEYS.sellsy, null));
            if (sellsy && sellsy.lignes.length) state.sellsy = sellsy;
        } catch (e) { console.warn('[Recouvrement] Rechargement Sellsy impossible', e); }

        try {
            const dossiers = revivreDossiers(await S.get(S.KEYS.dossiers, null));
            if (dossiers && dossiers.lignes.length) state.dossiers = dossiers;
        } catch (e) { console.warn('[Recouvrement] Rechargement des dossiers impossible', e); }

        const brutes = (factures || []).map(revivre);
        if (brutes.length) state.brutes = brutes;

        try {
            const iso = await S.get('rec_derniere_actualisation', null);
            if (iso) state.derniereActualisation = new Date(iso);
        } catch { /* ignore */ }

        reprendreAPI();
        proposerReprise();
        programmerActualisation();
        // Rafraîchit l'ancienneté affichée sans solliciter Monday
        setInterval(majIndicateurActualisation, 60000);

        await chargerDonneesDuJour();
        await chargerSellsyPublie();
        await chargerGrandLivrePublie();
    }

    /**
     * LE GRAND LIVRE CLIENTS, RELU CHAQUE JOUR DANS PENNYLANE.
     *
     * « actualise la balance agé avec pennylane de manière automatique ds
     * l'onglet », 22/12/2026. La tâche du matin relit les comptes 411 et
     * dépose donnees/grand-livre.json : les mêmes colonnes qu'un export du
     * grand livre, qui entrent par la même porte qu'un fichier déposé. Un
     * import fait à la main après le relevé n'est pas écrasé.
     */
    async function chargerGrandLivrePublie() {
        let fiche, pub;
        try {
            const r = await fetch('donnees/grand-livre-releve.json', { cache: 'no-store' });
            if (!r.ok) return;
            fiche = await r.json();
        } catch { return; }
        if (!fiche || !fiche.releve) return;
        const avant = state.glLecture;
        if (avant && avant.releve === fiche.releve) return;
        if (avant && !avant.releve && avant.charge && new Date(avant.charge) >= new Date(fiche.releve)) return;
        try {
            const r = await fetch('donnees/grand-livre.json', { cache: 'no-store' });
            if (!r.ok) return;
            pub = await r.json();
        } catch { return; }
        if (!pub || !Array.isArray(pub.rows) || !pub.rows.length || !pub.releve) return;
        const jour = new Date(pub.releve).toLocaleDateString('fr-FR');
        await importerGrandLivre({ name: 'Pennylane (relevé du ' + jour + ')', rows: pub.rows });
        if (state.glLecture && state.glLecture !== avant) {
            state.glLecture.releve = pub.releve;
            try { await S.set('rec_gl_lecture', state.glLecture); } catch { /* ignore */ }
            if (state.ui && state.ui.agingSource === 'gl') rendreAgingSource();
        }
    }

    /**
     * LES DONNÉES DU JOUR, DÉPOSÉES À CÔTÉ DE LA PAGE.
     *
     * La page publiée s'ouvrait vide : tout vivait dans le stockage du
     * navigateur, et il fallait redéposer ses exports sur chaque appareil. Une
     * tâche programmée lit Monday chaque matin et dépose le résultat à côté de
     * la page, avec la date et l'heure de l'arrêté.
     *
     * Au démarrage, la page va le chercher. Trois prudences : elle ne fait
     * rien si quelque chose est déjà chargé — sans quoi elle écraserait ce que
     * l'utilisatrice vient d'importer elle-même —, l'absence du fichier est un
     * cas normal et non une panne, et un fichier manquant dans la liste
     * n'interrompt pas les autres : mieux vaut huit tableaux sur neuf, en le
     * disant, que rien du tout.
     */
    const CLE_ARRETE_SERVI = 'rec_arrete_servi';

    async function chargerDonneesDuJour() {

        // ON NE DEMANDE PAS UN FICHIER QU'ON SAIT ABSENT.
        //
        // L'application locale n'a pas de données déposées à côté d'elle, et le
        // petit serveur de poste répondait 404 sans refermer la requête : la
        // page restait indéfiniment « en cours de chargement » pour le
        // navigateur. Un drapeau posé par la construction dit s'il y a quelque
        // chose à chercher. Sans lui, on ne demande rien.
        if (!window.LIORA_DONNEES_DU_JOUR) return false;

        // Et même alors, une requête qui ne revient pas ne doit pas retenir la
        // page : elle s'interrompt d'elle-même.
        const minuteur = (ms) => {
            const a = new AbortController();
            setTimeout(() => a.abort(), ms);
            return a.signal;
        };

        let manifeste = null;
        try {
            const r = await fetch('donnees/du-jour.json', { cache: 'no-store', signal: minuteur(10000) });
            if (!r.ok) return false;
            manifeste = await r.json();
        } catch { return false; }
        const liste = manifeste && Array.isArray(manifeste.fichiers) ? manifeste.fichiers : [];
        if (!liste.length) return false;

        // ══════════════════════════════════════════════
        //  CE QUI EST DÉPOSÉ À CÔTÉ DE LA PAGE FAIT LOI
        // ══════════════════════════════════════════════
        //
        // Le garde-fou disait : « ne rien faire si quelque chose est déjà
        // chargé ». Or l'import enregistre les créances dans le navigateur.
        // Dès la seconde visite elles étaient donc restaurées, la condition
        // se déclenchait, et la page servait sa copie — indéfiniment. Les
        // actualisations publiées toutes les heures n'atteignaient jamais
        // personne, et rien ne le disait : la page s'ouvrait pleine, juste
        // avec les chiffres d'un autre jour. Un grand livre déposé suffisait
        // aussi à bloquer, alors qu'il ne concurrence pas les données Monday.
        //
        // On compare donc l'arrêté déposé à celui déjà servi ici. Identique :
        // la copie du navigateur est à jour, on n'y touche pas. Différent :
        // l'arrêté déposé gagne, et remplace les neuf tableaux — le grand
        // livre, lui, reste en place et se recale dessus.
        const arreteDepose = (manifeste.arreteLe || '') + ' ' + (manifeste.arreteA || '');

        // L'ARRÊTÉ SE LIT EN HAUT À DROITE, QU'ON RECHARGE OU NON.
        //
        // L'emplacement existait déjà, mais il affichait l'âge de la dernière
        // actualisation Monday — qui n'a jamais lieu sur la page publiée,
        // faute de jeton. Il restait donc vide, et rien ne disait de quand
        // dataient les chiffres. C'est pourtant la première question qu'on se
        // pose devant une balance. On le pose ici, avant même de décider s'il
        // faut recharger : la copie servie porte le même arrêté que le dépôt.
        state.arreteDepose = { le: manifeste.arreteLe || '', a: manifeste.arreteA || '' };
        majIndicateurActualisation();
        let arreteServi = null;
        try { arreteServi = await S.get(CLE_ARRETE_SERVI, null); } catch { arreteServi = null; }
        const dejaCharge = state.brutes.length || (state.glOuvertes || []).length;
        if (dejaCharge && arreteServi === arreteDepose) return false;

        montrerEcran('loading');
        statut('Lecture des données Monday' + (manifeste.arreteLe ? ' du ' + manifeste.arreteLe : ''));

        const fichiers = [], manquants = [];
        for (const nom of liste) {
            try {
                const rep = await fetch('donnees/' + encodeURIComponent(nom), { cache: 'no-store', signal: minuteur(60000) });
                if (!rep.ok) { manquants.push(nom); continue; }
                fichiers.push(new File([await rep.blob()], nom, { type: 'text/csv' }));
            } catch { manquants.push(nom); }
        }
        if (!fichiers.length) { montrerEcran('welcome'); return false; }

        await importerFichiers(fichiers);

        // LES TABLEAUX FANTÔMES, RENOMMÉS CHEZ MONDAY.
        //
        // « 2.3. Financement pôle emploi : AIF - POEI » est devenu « … AIF /
        // POEI ». L'ancienne fiche restait dans le navigateur, cochée et sans
        // une seule facture, et la page annonçait en rouge 889 factures
        // manquantes qui étaient là, sous le nouveau nom. Un dépôt complet
        // dit quels tableaux existent : ceux qu'il ne nomme pas et qui ne
        // portent aucune facture n'ont plus de raison d'être.
        if (!manquants.length) {
            const vivants = new Set(state.brutes.map(f => f.board));
            const fantomes = state.boards.filter(b => !vivants.has(b.name));
            if (fantomes.length) {
                state.boards = state.boards.filter(b => vivants.has(b.name));
                await sauverBoards();
                console.info('[Recouvrement] tableaux fantômes retirés : '
                    + fantomes.map(b => b.name).join(', '));
            }
        }

        // L'arrêté servi n'est inscrit qu'une fois l'import passé : un
        // chargement interrompu doit être repris à la prochaine ouverture.
        try { await S.set(CLE_ARRETE_SERVI, arreteDepose); } catch { /* le stockage peut refuser */ }

        // La date d'arrêté est une mesure, pas une décoration : tout le retard
        // se compte à partir d'elle. Elle se pose donc dans le filtre qui la
        // porte déjà, et non dans un coin de l'écran.
        if (manifeste.arreteLe && /^\d{4}-\d{2}-\d{2}$/.test(manifeste.arreteLe)) {
            const champ = $('#date-ref');
            if (champ && champ.value !== manifeste.arreteLe) {
                champ.value = manifeste.arreteLe;
                champ.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }

        const quand = manifeste.arreteA
            ? manifeste.arreteLe + ' à ' + manifeste.arreteA
            : (manifeste.arreteLe || 'ce jour');
        U.toast('Données Monday arrêtées au ' + quand
            + (manquants.length ? ' — ' + manquants.length + ' tableau(x) manquant(s) : ' + manquants.join(', ') : ''),
            manquants.length ? 'error' : 'info', manquants.length ? 15000 : 8000);
        return true;
    }

    /**
     * Le bouton de reprise doit apparaître dès qu'une donnée est enregistrée,
     * factures ou prélèvements : n'avoir chargé que des exports GoCardless ne
     * doit pas laisser bloqué sur l'écran d'accueil.
     *
     * Le grand livre comptait pour rien dans ce compte. Un classeur où seul un
     * grand livre avait été déposé rouvrait donc sur l'écran d'accueil, sans
     * rien à reprendre : les créances étaient bien enregistrées, mais aucun
     * chemin n'y menait, et il fallait redéposer le fichier. Il compte
     * désormais comme les autres.
     */
    function proposerReprise() {
        const btn = $('#btn-open-saved');
        if (!btn) return;
        const nbF = state.brutes.length;
        const nbA = state.apprenants.length;
        const nbGL = (state.glOuvertes || []).length;
        if (!nbF && !nbA && !nbGL) { btn.hidden = true; return; }

        const morceaux = [];
        if (nbF) morceaux.push(`${U.nombre(nbF)} factures`);
        if (nbA) morceaux.push(`${U.nombre(nbA)} apprenants`);
        if (nbGL) morceaux.push(`${U.nombre(nbGL)} créances comptables`);
        btn.innerHTML = `Reprendre les données enregistrées (${morceaux.join(' · ')})`;
        btn.hidden = false;
    }

    /**
     * Ouverte en double-clic (file://), la page fonctionne entièrement — sauf
     * l'appel à l'API Monday, que le navigateur refuse depuis une origine
     * locale. On le dit avant que l'utilisatrice ne bute sur l'erreur.
     */
    function avertirProtocoleFichier() {
        if (location.protocol !== 'file:') return;
        const message = 'Page ouverte depuis un fichier : l\'import Excel / CSV '
            + 'fonctionne, mais la connexion à Monday sera refusée par le navigateur. '
            + 'Pour l\'activer, lancez « Lancer Suivi Recouvrement » '
            + '(.bat sous Windows, .command sur Mac) au lieu d\'ouvrir index.html.';
        [$('#monday-status'), $('#settings-monday-status')].forEach(el => {
            if (el) { el.className = 'connect-status pending'; el.textContent = message; }
        });
    }

    /** Les dates perdent leur type au passage par IndexedDB → reconstruction. */
    const CHAMPS_DATE = ['dateFacture', 'dateDebutFormation', 'dateFinFormation',
        'dateEcheanceSource', 'datePaiement', 'dateControlePaiement'];

    function revivre(f) {
        const o = { ...f };
        for (const c of CHAMPS_DATE) o[c] = o[c] ? R.parseDate(o[c]) : null;
        return o;
    }

    /** Les objets Date ne survivent pas toujours au clonage structuré → sérialisation ISO. */
    function serialiser(f) {
        const o = {};
        for (const k of Object.keys(f)) {
            const v = f[k];
            if (v instanceof Date) o[k] = isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
            else if (v instanceof Set) o[k] = [...v];
            else if (k === 'bucket' && v) o[k] = null;      // recalculé
            else o[k] = v;
        }
        return o;
    }

    // ══════════════════════════════════════════════
    //  Pipeline de calcul
    // ══════════════════════════════════════════════

    /**
     * Des factures Sellsy que Monday ignore, en factures du portefeuille.
     *
     * Ce que Sellsy donne : le numéro, le client, le montant, le reste dû, le
     * statut, la date de facture. Ce qu'il ne donne pas : les dates de début
     * et de fin de formation, sur lesquelles reposent vos règles d'échéance.
     *
     * L'échéance est donc cherchée dans cet ordre, et pas autrement :
     *   1. vos règles, si le dispositif est identifiable et qu'une date le
     *      permet — en pratique la date de facture, quand la règle s'y adosse ;
     *   2. l'échéance que porte le grand livre, quand la facture y figure :
     *      elle vient de votre classeur de trésorerie, pas d'une saisie ;
     *   3. rien. La facture est alors « à qualifier », comme toute créance que
     *      les règles ne savent pas dater.
     *
     * La colonne « échéance » de Sellsy n'est pas reprise : c'est une saisie,
     * au même titre que celle de Monday, et vous avez demandé que seules vos
     * règles fassent foi. Elle reste lisible dans l'onglet Contrôle Sellsy.
     */
    function facturesDepuisSellsy(absentes) {
        // L'échéance comptable, quand le grand livre connaît la facture.
        const parNumero = new Map();
        for (const l of (state.glToutes || [])) {
            if (l.cle && l.dateEcheance) parNumero.set(l.cle, l.dateEcheance);
        }
        return absentes.map(l => {
            const fin = l.financement || R.detectFinancement(
                [l.alternance, l.financementBrut, l.client, l.numero].filter(Boolean).join(' ')) || null;
            return {
                id: 'sellsy:' + l.cle,
                itemId: 'sellsy:' + l.cle,
                boardId: 'sellsy:absentes',
                board: 'Sellsy — absente de Monday',
                role: 'sellsy',
                perimetre: R.perimetreDepuisTexte(l.client || '') || 'Inconnu',
                source: 'sellsy',
                groupe: 'Absente de Monday',
                groupeOrigine: '',
                cle: l.cle,
                cleManuelle: l.cle,
                numero: l.numero,
                client: l.client || '—',
                montant: l.montant || 0,
                resteDu: l.resteDu,
                financement: fin,
                dateFacture: l.dateFacture || null,
                dateDebutFormation: null,
                dateFinFormation: null,
                // La saisie Sellsy n'est pas une règle : elle n'entre pas dans
                // le calcul, seule l'échéance comptable sert de repli.
                dateEcheanceSource: null,
                dateEcheanceComptable: parNumero.get(l.cle) || null,
                datePaiement: l.datePaiement || null,
                paye: !!l.paye,
                originePaiement: l.paye ? 'Sellsy' : null,
                statut: l.statutLabel || '',
                proprietaire: '—',
                presenceTableaux: ['Sellsy — absente de Monday'],
                presenceRoles: ['sellsy'],
                doublon: false,
                // De quoi la reconnaître partout où elle apparaît.
                venueDeSellsy: true,
                qualifs: {},
            };
        });
    }

    /** Consolide, enrichit et rafraîchit toute l'interface. */
    function recalculer(options) {
        const o = options || {};

        // Les lignes des tableaux de sous-éléments ne sont pas des factures.
        // Elles portent le nom du sous-élément en guise de numéro — « Subitem »
        // — et se rapprochaient donc entre elles, apparaissant comme un doublon
        // à sept exemplaires. Elles sont écartées avant toute consolidation,
        // même si un chargement antérieur les a laissées en cache.
        const ignorees = state.brutes.filter(f => f.role === 'ignore');
        state.nbLignesIgnorees = ignorees.length;
        const retenues = ignorees.length
            ? state.brutes.filter(f => f.role !== 'ignore')
            : state.brutes;

        let consolidees = I.consolider(retenues);

        // Les factures que Sellsy connaît et que Monday n'a jamais reprises.
        //
        // L'import Monday a commencé en cours de route : les factures déjà
        // réglées à ce moment-là n'y sont jamais entrées. Elles manquent donc
        // au total facturé comme à l'encaissé, et les taux du tableau de bord
        // portent sur un portefeuille amputé. Les inclure les rétablit, à
        // partir de ce que dit Sellsy et de rien d'autre.
        //
        // Elles sont ajoutées après la consolidation, jamais avant : ce sont
        // par définition des factures qu'aucun numéro Monday ne rejoint, et
        // les faire passer par le rapprochement ne pourrait que créer des
        // doublons avec les lignes déjà consolidées.
        state.nbSellsyInjectees = 0;
        if (state.filtres.inclureSellsyManquantes && state.sellsyResultat
            && state.sellsyResultat.absentes.length) {
            const ajoutees = facturesDepuisSellsy(state.sellsyResultat.absentes);
            state.nbSellsyInjectees = ajoutees.length;
            consolidees = consolidees.concat(ajoutees);
        }
        state.glStats = state.grandLivre.length
            ? I.appliquerGrandLivre(consolidees, state.grandLivre)
            : null;

        // L'export Sellsy comble les vides de Monday — montants à zéro, dates
        // de facture absentes — avant tout calcul d'échéance, qui en dépend.
        // La table Zoho figée compte comme une source de facturation : les
        // factures « FA-… » qu'elle porte n'existent plus ailleurs.
        const facturation = lignesFacturation();
        state.sellsyStats = facturation.length
            ? I.appliquerSellsy(consolidees, facturation)
            : null;

        // Le fichier du financeur — Filiz, Transition Pro — n'apporte que les
        // dates de formation qui manquent à Monday, et seulement là où elles
        // manquent. Il passe après Sellsy, qui reste la source de référence,
        // et avant le calcul : ce sont vos règles qui en tirent l'échéance.
        state.dossiersStats = (state.dossiers && state.dossiers.lignes.length)
            ? I.appliquerDossiers(consolidees, state.dossiers.lignes)
            : null;

        I.enrichir(consolidees, {
            dateRef: state.filtres.dateRef,
            rules: state.rules,
            financementsManuels: state.financementsManuels,
        });

        if (state.options.payeesHorsPortefeuille) consolidees = consolidees.filter(f => !f.paye);

        state.factures = consolidees;
        // Le contrôle Sellsy se lit sur les factures fraîchement consolidées :
        // un rechargement de Monday doit refermer les écarts qu'il a corrigés.
        recalculerSellsy();
        recalculerBalanceGL();
        majMoisDisponibles(o.conserverPeriode);
        rendreTout();
    }

    function majMoisDisponibles(conserver) {
        const champ = state.filtres.baseMois === 'facture' ? 'moisFacture'
            : state.filtres.baseMois === 'paiement' ? 'moisPaiement' : 'moisEcheance';
        state.moisDispo = [...new Set(state.factures.map(f => f[champ]).filter(Boolean))].sort();

        if (!conserver) state.filtres.mois = null;
        else if (state.filtres.mois) {
            // Retirer les mois qui n'existent plus, et surtout ajouter ceux qui
            // apparaissent : une facture émise dans un mois non sélectionné
            // n'aurait sinon jamais surgi après une actualisation, et l'on
            // aurait cru que l'application ne se mettait pas à jour.
            const valides = new Set(state.moisDispo);
            const connus = state.moisConnus || new Set();
            const nouveaux = state.moisDispo.filter(m => !connus.has(m));
            state.filtres.mois = new Set([
                ...[...state.filtres.mois].filter(m => valides.has(m)),
                ...nouveaux,
            ]);
            if (state.filtres.mois.size === state.moisDispo.length) state.filtres.mois = null;
        }
        state.moisConnus = new Set(state.moisDispo);
        rendreBoutonsMois();
    }

    /** Factures après application de tous les filtres actifs. */
    function facturesFiltrees() {
        return X.filtrer(state.factures, {
            ...state.filtres,
            masquerTechnique: state.options.masquerTechnique,
        });
    }

    // ══════════════════════════════════════════════
    //  Barre de filtres
    // ══════════════════════════════════════════════

    // ══════════════════════════════════════════════
    //  Les déroulés de la barre de filtres
    // ══════════════════════════════════════════════
    //
    // Quatre filtres partageaient la barre en rangées de puces : le
    // financement en occupait une à lui seul, 1 376 px de large, et l'étape du
    // circuit 889. Il fallait descendre de 569 px — 63 % d'un écran de 900 —
    // avant de lire le premier chiffre. Ils tiennent maintenant dans un bouton
    // qui porte déjà ce qu'il vaut, et la barre tient sur une ligne.
    //
    // UNE SEULE MÉCANIQUE, BRANCHÉE QUATRE FOIS. Les différences se disent en
    // configuration : coche carrée pour un choix multiple, ronde pour un choix
    // unique ; un champ de recherche quand la liste est longue ; des actions
    // en tête quand il y a un geste d'ensemble à offrir.
    //
    // LE PANNEAU EST EN POSITION ABSOLUE, et ce n'est pas un détail : la barre
    // est collante et sa hauteur est mesurée dans --filters-h. Un panneau qui
    // pousserait le contenu ferait sauter la page à chaque ouverture.
    //
    // Tous les écouteurs posés ici le sont sur des éléments déjà trouvés,
    // derrière une garde. Aucun $('#id').addEventListener nu n'est ajouté :
    // c'est ce qui rend ces blocs retirables plus tard sans vider l'écran.
    let DD_OUVERT = null;

    function fermerDeroules(sauf) {
        for (const dd of $$('.dd')) {
            if (dd === sauf) continue;
            const p = dd.querySelector('.dd-panneau'), b = dd.querySelector('.dd-btn');
            if (p) p.hidden = true;
            if (b) b.setAttribute('aria-expanded', 'false');
            dd.classList.remove('ouvert');
        }
        if (sauf !== DD_OUVERT) DD_OUVERT = sauf || null;
    }

    /**
     * @param {object} o
     *   id        l'identifiant du conteneur .dd
     *   multi     vrai pour un choix multiple (coche carrée)
     *   resume    () => le texte que porte le bouton fermé
     *   options   () => [{ cle, label, coche, detail, titre }]
     *   choisir   cle => void — pose le filtre ; le panneau reste ouvert
     *   actions   { nom: () => void } — les boutons data-action du panneau
     *   recherche vrai si le panneau porte un champ de filtrage
     */
    function brancherDeroule(o) {
        const dd = $('#' + o.id);
        if (!dd) return null;
        const bouton = dd.querySelector('.dd-btn');
        const panneau = dd.querySelector('.dd-panneau');
        const resume = dd.querySelector('.dd-resume');
        const liste = dd.querySelector('.dd-options') || panneau;
        const recherche = dd.querySelector('.dd-recherche');
        if (!bouton || !panneau) return null;

        const majResume = () => { if (resume) resume.textContent = o.resume(); };

        function peindre() {
            if (!o.options) return;
            const filtre = (recherche && recherche.value || '').trim().toLowerCase();
            liste.innerHTML = '';
            const opts = o.options().filter(x =>
                !filtre || String(x.label || '').toLowerCase().includes(filtre));
            if (!opts.length) {
                liste.innerHTML = '<span class="fv-hint">Rien à cette recherche.</span>';
                return;
            }
            for (const x of opts) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'dd-option' + (x.coche ? ' coche' : '');
                b.setAttribute('role', 'option');
                b.setAttribute('aria-selected', x.coche ? 'true' : 'false');
                if (x.titre) b.title = x.titre;
                b.innerHTML = '<span class="dd-marque" aria-hidden="true"></span>'
                    + '<span class="dd-libelle"></span>'
                    + (x.detail ? '<span class="dd-detail"></span>' : '');
                b.querySelector('.dd-libelle').textContent = x.label;
                if (x.detail) b.querySelector('.dd-detail').textContent = x.detail;
                b.addEventListener('click', e => {
                    e.stopPropagation();
                    o.choisir(x.cle);
                    peindre();          // la liste se met à jour SANS se refermer
                    majResume();
                });
                liste.appendChild(b);
            }
        }

        function ouvrir(oui) {
            if (oui) fermerDeroules(dd);
            panneau.hidden = !oui;
            dd.classList.toggle('ouvert', oui);
            bouton.setAttribute('aria-expanded', oui ? 'true' : 'false');
            DD_OUVERT = oui ? dd : null;
            if (!oui) return;
            // Au bord droit de l'écran, le panneau s'aligne sur la droite du
            // bouton plutôt que de sortir de la fenêtre.
            dd.classList.remove('dd-droite');
            const r = panneau.getBoundingClientRect();
            if (r.right > window.innerWidth - 8) dd.classList.add('dd-droite');
            if (recherche) { recherche.value = ''; peindre(); recherche.focus(); }
        }

        bouton.addEventListener('click', e => {
            e.stopPropagation();
            const ouvert = !panneau.hidden;
            if (!ouvert) peindre();
            ouvrir(!ouvert);
        });
        // POINTERDOWN, PAS SEULEMENT CLICK.
        //
        // La fermeture au clic ailleurs écoute « pointerdown », qui part AVANT
        // « click ». Arrêter la propagation du seul click laissait donc le
        // panneau se refermer sous le doigt : on ne pouvait cocher qu'un mois,
        // puis il fallait rouvrir. Les deux événements sont arrêtés.
        panneau.addEventListener('pointerdown', e => e.stopPropagation());
        panneau.addEventListener('click', e => e.stopPropagation());
        bouton.addEventListener('pointerdown', e => e.stopPropagation());
        if (recherche) recherche.addEventListener('input', peindre);

        for (const b of dd.querySelectorAll('.dd-actions [data-action]')) {
            b.addEventListener('click', e => {
                e.stopPropagation();
                const f = o.actions && o.actions[b.dataset.action];
                if (f) { f(); peindre(); majResume(); }
            });
        }

        majResume();
        return { peindre, majResume, ouvrir, dd };
    }

    // Un clic ailleurs, ou Échap, referme. L'écouteur est posé sur le document
    // et ne cherche aucun identifiant : il ne peut rien casser.
    document.addEventListener('pointerdown', () => { if (DD_OUVERT) fermerDeroules(null); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && DD_OUVERT) fermerDeroules(null); });

    const LIB_BASE = { echeance: 'Échéance', facture: 'Facture', paiement: 'Paiement' };
    let DD = {};

    function brancherDeroulesFiltres() {
        DD.periode = brancherDeroule({
            id: 'dd-periode',
            resume: texteResumePeriode,
            actions: {
                tous:  () => { state.filtres.mois = null; apresPeriode(); },
                aucun: () => { state.filtres.mois = new Set(); apresPeriode(); },
                douze: () => { state.filtres.mois = new Set(state.moisDispo.slice(-12)); apresPeriode(); },
                courant:   () => poserMois(0),
                precedent: () => poserMois(1),
            },
        });

        DD.baseMois = brancherDeroule({
            id: 'dd-base-mois',
            resume: () => LIB_BASE[state.filtres.baseMois] || 'Échéance',
            options: () => ['echeance', 'facture', 'paiement'].map(k =>
                ({ cle: k, label: LIB_BASE[k], coche: state.filtres.baseMois === k })),
            choisir: k => {
                state.filtres.baseMois = k;
                majSegments();
                majMoisDisponibles(false);   // la liste des mois dépend de cette base
                state.ui.page = 1;
                rendreTout();
            },
        });

        DD.avoirs = brancherDeroule({
            id: 'dd-avoirs',
            resume: () => state.filtres.inclureAvoirs ? 'Incluses' : 'Exclues',
            options: () => [
                { cle: 'exclure', label: 'Exclues',  coche: !state.filtres.inclureAvoirs,
                  titre: 'Les taux disent ce que le recouvrement a réellement encaissé.' },
                { cle: 'inclure', label: 'Incluses', coche: !!state.filtres.inclureAvoirs,
                  titre: 'Le portefeuille se lit tel qu’il a été facturé.' },
            ],
            choisir: k => {
                state.filtres.inclureAvoirs = k === 'inclure';
                majSegments();
                state.ui.page = 1;
                rendreTout();
            },
        });

        DD.financements = brancherDeroule({
            id: 'dd-financements', multi: true,
            resume: () => {
                const sel = state.filtres.financements;
                if (!sel || !sel.size) return 'Tous les dispositifs';
                const noms = [...sel].map(k => R.getRule(k, state.rules).label);
                return noms.length <= 2 ? noms.join(', ') : noms.length + ' dispositifs';
            },
            options: () => {
                const sel = state.filtres.financements;
                return (state.rules || []).filter(r => r && r.key).map(r => ({
                    cle: r.key, label: r.label || r.key,
                    coche: !!(sel && sel.has(r.key)),
                    titre: r.note || '',
                }));
            },
            choisir: k => {
                const f = state.filtres;
                if (!f.financements) f.financements = new Set();
                if (f.financements.has(k)) f.financements.delete(k);
                else f.financements.add(k);
                if (!f.financements.size) f.financements = null;
                state.ui.page = 1;
                rendreTout();
            },
            actions: {
                tous: () => { state.filtres.financements = null; state.ui.page = 1; rendreTout(); },
            },
        });
    }

    /**
     * Le mois en cours, ou l'un des précédents, d'après la DATE D'ARRÊTÉ.
     *
     * Et non d'après aujourd'hui : l'arrêté se recule pour revoir la
     * situation telle qu'elle était, et « mois en cours » doit alors suivre
     * l'arrêté, sinon le raccourci ramènerait un mois hors de la vue.
     *
     * Le mois est posé seulement s'il existe dans la liste disponible — qui
     * dépend elle-même de la base de mois retenue. Sinon on le dit, plutôt
     * que de poser un filtre vide qui mettrait tout l'écran à zéro.
     */
    function poserMois(reculDeMois) {
        const ref = state.filtres.dateRef || new Date();
        const d = new Date(ref.getFullYear(), ref.getMonth() - reculDeMois, 1);
        const mk = R.monthKey(d);
        if (!state.moisDispo.includes(mk)) {
            U.toast(`Aucune facture sur ${U.moisLabel(mk)} pour la base de mois retenue `
                + `(${LIB_BASE[state.filtres.baseMois] || 'Échéance'}).`, 'error');
            return;
        }
        state.filtres.mois = new Set([mk]);
        apresPeriode();
    }

    /** Ce qui suit un changement de période, quel que soit le geste. */
    function apresPeriode() {
        state.ui.page = 1;
        majBoutonsMois();
        rendreTout();
    }

    function rendreBoutonsMois() {
        const c = $('#date-filter-months');
        if (!c) return;
        c.innerHTML = '';
        for (const mk of state.moisDispo) {
            const b = document.createElement('button');
            b.className = 'date-month-btn';
            b.dataset.month = mk;
            b.textContent = U.moisLabel(mk, true);
            if (!state.filtres.mois || state.filtres.mois.has(mk)) b.classList.add('active');
            b.addEventListener('click', () => basculerMois(mk));
            c.appendChild(b);
        }
        if (!state.moisDispo.length) {
            c.innerHTML = '<span class="fv-hint">Aucun mois exploitable — vérifiez les dates dans l\'onglet Data Quality.</span>';
        }
        majResumePeriode();
    }

    /**
     * La période retenue, en une ligne : c'est l'étiquette du déroulé.
     *
     * Le texte et son écriture sont séparés parce que DEUX chemins le
     * réclament — majBoutonsMois quand on coche un mois, et la mécanique du
     * déroulé quand elle rafraîchit l'étiquette. Tant que seul le second
     * savait l'écrire, il écrivait une chaîne vide par-dessus le premier, et
     * l'intervalle disparaissait au clic sur « Tout ».
     */
    function texteResumePeriode() {
        const dispo = state.moisDispo || [];
        if (!dispo.length) return '';
        const sel = state.filtres.mois ? [...state.filtres.mois].sort() : dispo;
        return !state.filtres.mois
            ? `tous les mois (${U.moisLabel(dispo[0], true)} → ${U.moisLabel(dispo[dispo.length - 1], true)})`
            : sel.length === 0 ? 'aucun mois retenu'
            : sel.length === 1 ? U.moisLabel(sel[0])
            : `${U.moisLabel(sel[0], true)} → ${U.moisLabel(sel[sel.length - 1], true)} · ${U.nombre(sel.length)} mois`;
    }

    function majResumePeriode() {
        const el = $('#periode-resume');
        if (el) el.textContent = texteResumePeriode();
    }

    /**
     * L'état des mois, remis à jour SANS reconstruire la liste.
     *
     * basculerMois reconstruisait tous les boutons à chaque clic. Tant que la
     * liste vivait dépliée sous la barre, cela ne se voyait pas ; dans un
     * déroulé, l'élément cliqué disparaît sous le doigt et le panneau se
     * referme — on ne pouvait plus cocher deux mois de suite.
     */
    function majBoutonsMois() {
        for (const b of $$('#date-filter-months .date-month-btn'))
            b.classList.toggle('active',
                !state.filtres.mois || state.filtres.mois.has(b.dataset.month));
        majResumePeriode();
    }

    function basculerMois(mk) {
        const f = state.filtres;
        if (!f.mois) { f.mois = new Set(state.moisDispo); f.mois.delete(mk); }
        else if (f.mois.has(mk)) f.mois.delete(mk);
        else f.mois.add(mk);
        if (f.mois && f.mois.size === state.moisDispo.length) f.mois = null;
        apresPeriode();
    }

    /**
     * Puces de financement.
     *
     * Le filtre existait dans le moteur, atteignable seulement en cliquant une
     * ligne du tableau des catégories : il fallait deviner qu'il était là. Il
     * prend sa place dans la barre de filtres, avec les autres.
     */
    function rendreChipsFinancements() {
        const c = $('#chips-financements');
        if (!c) return;
        const sel = state.filtres.financements;

        // Les dispositifs réellement présents, les plus gros d'abord : une puce
        // pour un financement absent du portefeuille n'apprend rien.
        const compte = new Map();
        for (const f of state.factures) {
            if (f.role === 'technique' || f.groupeTechnique || f.role === 'ignore') continue;
            const k = f.financement || 'INCONNU';
            compte.set(k, (compte.get(k) || 0) + 1);
        }
        const cles = [...compte.keys()].sort((a2, b2) => compte.get(b2) - compte.get(a2));

        // Un nombre fixe de puces ne tient pas compte de la largeur des libellés
        // ni de celle de la fenêtre : « B2C-Entreprise / Corporate Alternance »
        // occupe trois fois « AIF ». On les pose toutes, puis on masque celles
        // qui débordent de la ligne — voir ajusterChipsFinancements.
        const tousVisibles = !!state.ui.finChipsTout;
        const montres = cles;

        c.innerHTML = '';
        for (const k of montres) {
            const regle = R.getRule(k, state.rules);
            const b = document.createElement('button');
            const actif = !sel || !sel.size || sel.has(k);
            b.className = 'chip chip-fin' + (actif ? ' active' : '');
            b.title = regle.note || regle.label;
            b.innerHTML = `${U.escapeHtml(regle.label)}<span class="chip-count">${U.nombre(compte.get(k))}</span>`;
            b.addEventListener('click', () => {
                // Partir de « tout » : le premier clic isole le dispositif
                // choisi, plutôt que de retirer une puce parmi quatorze.
                let set = state.filtres.financements;
                if (!set || !set.size) set = new Set([k]);
                else if (set.has(k)) { set.delete(k); if (!set.size) set = null; }
                else set.add(k);
                state.filtres.financements = set;
                state.ui.page = 1;
                rendreTout();
            });
            c.appendChild(b);
        }

        const plus = document.createElement('button');
        plus.className = 'chip chip-plus';
        plus.dataset.plus = '1';
        plus.textContent = tousVisibles ? '− réduire' : '+ autres';
        plus.addEventListener('click', () => {
            state.ui.finChipsTout = !state.ui.finChipsTout;
            rendreChipsFinancements();
        });
        c.appendChild(plus);

        if (sel && sel.size) {
            const raz = document.createElement('button');
            raz.className = 'chip chip-plus';
            raz.textContent = 'Tous';
            raz.addEventListener('click', () => {
                state.filtres.financements = null; state.ui.page = 1; rendreTout();
            });
            c.appendChild(raz);
        }

        c.classList.toggle('chips-une-ligne', !tousVisibles);
        // Après la mise en page, sans quoi les largeurs ne sont pas connues.
        requestAnimationFrame(ajusterChipsFinancements);
    }

    /**
     * Ne garder qu'une ligne de puces.
     *
     * Le nombre de puces affichables dépend de la longueur des libellés et de
     * la largeur de la fenêtre : il se mesure, il ne se devine pas. Les puces
     * sont posées, puis celles qui débordent de la première ligne sont
     * masquées ; le bouton « + N autres » annonce le reste. Une puce
     * sélectionnée reste visible, sans quoi le filtre actif disparaîtrait.
     */
    function ajusterChipsFinancements() {
        const c = $('#chips-financements');
        if (!c || !c.children.length) return;

        const plus = c.querySelector('[data-plus]');
        const puces = [...c.children].filter(e => e !== plus && !e.classList.contains('chip-plus'));
        puces.forEach(e => { e.hidden = false; });
        if (plus) plus.hidden = true;
        if (state.ui.finChipsTout) return;

        const dispo = c.clientWidth;
        if (!dispo) return;                      // pas encore mis en page

        const style = getComputedStyle(c);
        const espace = parseFloat(style.columnGap || style.gap || '8') || 8;

        // On réserve la place du bouton « + N autres » dès qu'il en faudra un.
        if (plus) { plus.hidden = false; plus.textContent = '+ 0 autres'; }
        const largeurPlus = plus ? plus.getBoundingClientRect().width + espace : 0;

        let cumul = 0, caches = 0, deborde = false;
        for (const e of puces) {
            const l = e.getBoundingClientRect().width;
            const garde = e.classList.contains('active') && state.filtres.financements
                && state.filtres.financements.size;
            const reste = dispo - (deborde ? 0 : largeurPlus);
            if (!deborde && cumul + l <= reste) { cumul += l + espace; continue; }
            if (garde) { cumul += l + espace; continue; }   // le filtre actif reste visible
            deborde = true;
            e.hidden = true; caches++;
        }

        if (plus) {
            plus.hidden = caches === 0;
            plus.textContent = `+ ${U.nombre(caches)} autre${caches > 1 ? 's' : ''}`;
        }
    }

    function rendreChipsSources() {
        const c = $('#chips-sources');
        if (!c) return;
        c.innerHTML = '';
        for (const s of R.SOURCES) {
            const b = document.createElement('button');
            b.className = 'chip' + (state.filtres.sources.has(s.key) ? ' active' : '');
            b.textContent = s.label;
            // Cette rangée comptait les seules factures en retard, quand les
            // puces de financement et d'état, juste au-dessus, comptent tout le
            // portefeuille. Trois rangées, deux définitions : « ADV / Tampon 2 »
            // voisinait avec un sélecteur qui retirait un millier de factures.
            // Les trois disent maintenant la même chose — le nombre de factures
            // portant cette valeur — et le retard passe dans l'infobulle.
            const lot = state.factures.filter(f =>
                !(f.role === 'technique' || f.groupeTechnique || f.role === 'ignore')
                && X.sourceDe(f) === s.key);
            const nRetard = lot.filter(f => f.etat === 'En retard').length;
            b.title = s.hint + ` — ${U.nombre(lot.length)} factures, dont `
                + `${U.nombre(nRetard)} en retard`;
            if (lot.length) {
                b.innerHTML += ` <span class="chip-count">${U.nombre(lot.length)}</span>`;
            }
            b.addEventListener('click', () => {
                const set = state.filtres.sources;
                if (set.has(s.key)) set.delete(s.key); else set.add(s.key);
                if (!set.size) { R.SOURCES.forEach(x => set.add(x.key)); }
                state.ui.page = 1;
                rendreTout();
            });
            c.appendChild(b);
        }
    }

    function rendreChipsEtats() {
        const c = $('#chips-etats');
        if (!c) return;
        // « Annulée par avoir » n'est pas un état du portefeuille : la créance
        // en est sortie. Sa puce se coche donc à part, et elle est éteinte par
        // défaut — sans quoi décocher « En retard » ramènerait au passage les
        // annulées, que personne n'a demandées.
        const ETAT_AVOIR = 'Annulée par avoir';
        const etats = ['En retard', 'Non échue', 'Payée en retard', 'Payée', 'Échéance inconnue'];
        c.innerHTML = '';
        for (const e of etats.concat([ETAT_AVOIR])) {
            const avoir = e === ETAT_AVOIR;
            const b = document.createElement('button');
            const actif = avoir
                ? !!(state.filtres.etats && state.filtres.etats.has(ETAT_AVOIR))
                : (!state.filtres.etats || state.filtres.etats.has(e));
            b.className = 'chip chip-etat ' + U.etatClass(e) + (actif ? ' active' : '');
            b.title = avoir
                ? 'Soldées par un avoir : elles ont quitté le portefeuille et ne comptent '
                  + 'ni dans l’encours ni dans les taux. Cochez pour les faire réapparaître.'
                : '';
            const n = state.factures.filter(f => f.etat === e).length;
            b.innerHTML = U.escapeHtml(e) + (n ? ` <span class="chip-count">${U.nombre(n)}</span>` : '');
            b.addEventListener('click', () => {
                let set = state.filtres.etats;
                if (!set) set = new Set(etats);
                if (set.has(e)) set.delete(e); else set.add(e);
                // Retour au filtre neutre quand la sélection redevient
                // exactement le portefeuille — l'avoir n'en fait pas partie.
                const neutre = set.size === etats.length && etats.every(x => set.has(x));
                state.filtres.etats = (neutre || set.size === 0) ? null : set;
                state.ui.page = 1;
                rendreTout();
            });
            c.appendChild(b);
        }
    }

    function rendreFiltresActifs() {
        const c = $('#active-filters');
        if (!c) return;
        const f = state.filtres;
        const chips = [];
        const add = (label, onRemove) => chips.push({ label, onRemove });

        // Ne figure ici que ce dont la commande n'est PAS visible dans la
        // barre : répéter un contrôle qu'on a sous les yeux fait relire deux
        // fois le même filtre. Le périmètre tient le premier rang — son
        // contrôle est masqué, mais un clic sur une cellule de la treemap le
        // pose encore, et sans cette puce il ne se déferait plus.
        if (f.perimetre !== 'Tous') add('Périmètre : ' + f.perimetre, () => { f.perimetre = 'Tous'; majSegments(); });
        if (f.bucket) add('Antériorité : ' + (R.AGING_BUCKETS.find(b => b.key === f.bucket) || {}).label, () => { f.bucket = null; });
        if (f.retardMin != null || f.retardMax != null) {
            const t = X.TRANCHES_RETARD.find(x => x.min === f.retardMin && x.max === f.retardMax);
            add('Retard : ' + (t ? t.label : `${f.retardMin ?? 0} → ${f.retardMax ?? '∞'} j`),
                () => { f.retardMin = null; f.retardMax = null; });
        }
        if (f.client) add('Client : ' + f.client, () => { f.client = null; });
        if (f.qualif) add(`${f.qualif.nom} : ${f.qualif.valeur}`, () => { f.qualif = null; });
        if (f.etapes && f.etapes.size) {
            const noms = [...f.etapes].map(k => (R.ETAPES.find(e => e.key === k) || {}).label || k);
            add('Étape : ' + noms.join(', '), () => { f.etapes = null; });
        }
        if (f.boards && f.boards.size) add('Tableau : ' + [...f.boards].join(', '), () => { f.boards = null; });
        if (f.etats && f.etats.size) add('État : ' + [...f.etats].join(', '), () => { f.etats = null; rendreChipsEtats(); });
        if (f.inclureSellsyManquantes) {
            add('Absentes de Monday incluses', () => {
                f.inclureSellsyManquantes = false;
                recalculer({ conserverPeriode: true });
            });
        }

        if (!chips.length) { c.classList.add('hidden'); c.innerHTML = ''; return; }
        c.classList.remove('hidden');
        c.innerHTML = chips.map((ch, i) =>
            `<span class="filter-chip">${U.escapeHtml(ch.label)}<button data-i="${i}" title="Retirer">×</button></span>`
        // « Tout retirer » doublonnait « Réinitialiser », posé juste avant
        // dans la même barre : deux boutons côte à côte pour le même geste.
        ).join('');

        $$('.filter-chip button', c).forEach(b => b.addEventListener('click', () => {
            chips[+b.dataset.i].onRemove();
            state.ui.page = 1;
            rendreTout();
        }));
    }

    function reinitialiserFiltres() {
        const f = state.filtres;
        f.mois = null; f.perimetre = 'Tous'; f.financements = null; f.etats = null;
        f.boards = null; f.bucket = null; f.client = null; f.recherche = '';
        f.retardMin = null; f.retardMax = null; f.etapes = null; f.qualif = null;
        f.sansEcheance = false;
        f.sources = new Set(['recouvrement', 'adv', 'opco', 'b2c']);
        $('#search-input').value = '';
        state.ui.page = 1;
        majSegments();
        rendreBoutonsMois();
        rendreTout();
    }

    /**
     * Le filtre des absentes de Sellsy ne s'affiche qu'une fois l'export
     * chargé : sans lui, il n'y a rien à inclure et le choix n'a pas de sens.
     * Le compte est dit dans le libellé, parce qu'il change tous les totaux.
     */
    function majFiltreSellsyManquantes() {
        const bloc = $('#filter-block-sellsy-manquantes');
        if (!bloc) return;
        // Une fois incluses, ces factures ne sont plus absentes de Monday : le
        // contrôle Sellsy les retrouve dans le portefeuille et n'en compte plus
        // aucune. Le bouton disparaissait alors, et il n'y avait plus moyen de
        // revenir en arrière. On compte donc celles qu'on a injectées quand
        // l'option est active.
        const n = state.filtres.inclureSellsyManquantes
            ? (state.nbSellsyInjectees || 0)
            : ((state.sellsyResultat && state.sellsyResultat.absentes.length) || 0);
        bloc.hidden = !n;
        const btn = $('#seg-sellsy-manquantes .seg-btn[data-sellsym="inclure"]');
        if (btn) btn.textContent = n ? `Incluses (${U.nombre(n)})` : 'Incluses';
        $$('#seg-sellsy-manquantes .seg-btn').forEach(x =>
            x.classList.toggle('active',
                (x.dataset.sellsym === 'inclure') === !!state.filtres.inclureSellsyManquantes));
    }

    /**
     * L'étiquette de chaque déroulé fermé.
     *
     * Un déroulé fermé doit dire ce qu'il vaut, sinon il cache le filtre au
     * lieu de le ranger. Cette fonction suit majSegments : partout où les
     * anciens segments se mettaient à jour, les boutons le font aussi.
     */
    function majDeroules() {
        for (const k of Object.keys(DD)) if (DD[k] && DD[k].majResume) DD[k].majResume();
        majResumePeriode();
    }

    function majSegments() {
        $$('#seg-perimetre .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.perimetre === state.filtres.perimetre));
        $$('#seg-base-mois .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.base === state.filtres.baseMois));
        majFiltreSellsyManquantes();
        $$('#seg-avoirs .seg-btn').forEach(b =>
            b.classList.toggle('active',
                (b.dataset.avoirs === 'inclure') === !!state.filtres.inclureAvoirs));
        majDeroules();
    }

    function appliquerOptionsAuxCases() {
        $('#opt-masquer-technique').checked = state.options.masquerTechnique;
        const seuil = $('#opt-seuil-bad-debt');
        if (seuil) seuil.value = String(state.options.seuilBadDebtJours || 360);
        $('#opt-payees-hors-portefeuille').checked = state.options.payeesHorsPortefeuille;
        $('#opt-actualisation-auto').value = String(state.options.actualisationAuto);
        $('#opt-actualiser-demarrage').checked = state.options.actualiserAuDemarrage;
    }

    // ══════════════════════════════════════════════
    //  Rendu global
    // ══════════════════════════════════════════════

    function rendreTout() {
        majBandeauDemo();
        const data = facturesFiltrees();
        // Les puces de financement et d'étape du circuit ont laissé la place
        // à un déroulé et à rien du tout. Les deux fonctions sortent sur leur
        // garde de nullité ; ce qui doit encore se mettre à jour, ce sont les
        // étiquettes des déroulés.
        rendreChipsSources();
        rendreChipsFinancements();
        majDeroules();
        rendreChipsEtats();
        majFiltreSellsyManquantes();
        rendreFiltresActifs();
        majBadgesPeriode(data);

        switch (state.ui.onglet) {
            case 'dashboard':    rendreDashboard(data); break;
        // Le pilotage lit la COMPTABILITÉ, pas les factures Monday : il ne
        // reçoit donc pas `data`, et il se rend depuis son propre relevé.
        case 'pilotage':     if (window.LioraPilotage) window.LioraPilotage.rendre(); break;
        // L'opérationnel lit les factures Monday, comme le reste : il reçoit
        // donc `data`, filtré par la barre du haut.
        // L'opérationnel montre TOUTES les factures des tableaux Monday des non payées : celles annulées par un avoir,
        // encore présentes dans Monday, y sont donc toujours (étape « Corriger »), quel que soit le filtre du haut.
        case 'operationnel': if (window.LioraOperationnel) window.LioraOperationnel.rendre(
            X.filtrer(state.factures, { ...state.filtres, inclureAvoirs: true, masquerTechnique: state.options.masquerTechnique })); break;
            case 'aging':        rendreAging(data); rendreAgingSource(); rendreBoutonsPrecision(); break;
            case 'financements': rendreFinancements(data); break;
            case 'factures':     rendreFactures(data); break;
            case 'prelevements': rendrePrelevements(); break;
            case 'sellsy':       rendreSellsy(); break;
            case 'filiz':        if (window.LioraFiliz) window.LioraFiliz.rendre(); break;
            case 'quality':      rendreQualite(data); break;
            case 'donnees':      rendreDonnees(); break;
        }
    }

    function majBadgesPeriode(data) {
        const mois = state.filtres.mois ? [...state.filtres.mois].sort() : state.moisDispo;
        const txt = mois.length
            ? (mois.length === 1 ? U.moisLabel(mois[0]) : U.moisLabel(mois[0]) + ' → ' + U.moisLabel(mois[mois.length - 1]))
            : 'Aucune période';
        const compl = ` · ${U.nombre(data.length)} factures · arrêté au ${U.dateFR(state.filtres.dateRef)}`;
        ['#period-badge', '#aging-badge', '#fin-badge', '#factures-badge', '#quality-badge'].forEach(sel => {
            const el = $(sel); if (el) el.textContent = txt + compl;
        });
    }

    // ══════════════════════════════════════════════
    //  Onglet : Tableau de bord
    // ══════════════════════════════════════════════

    /**
     * Chaque indicateur du tableau de bord s'ouvre sur ses factures.
     *
     * « À chaque fois qu'il y a un nombre de factures, je dois pouvoir savoir
     * de quelles factures il s'agit. » Les tuiles du haut donnaient huit
     * chiffres et aucune porte d'entrée ; il fallait deviner quel filtre du
     * tableau des factures reproduisait le même périmètre — et se tromper ne
     * se voyait pas.
     */
    const LOTS_KPI = {
        total:        { titre: 'Total facturé',
                        filtre: () => true,
                        note: 'Toutes les factures de la vue, réglées ou non.' },
        encaisse:     { titre: 'Encaissé',
                        filtre: f => f.paye,
                        note: 'Les factures réglées, à la date d’arrêté.' },
        encours:      { titre: 'Reste à encaisser',
                        filtre: f => !f.paye,
                        note: 'Les factures non réglées, échues ou non.' },
        enRecouvrement: { titre: 'En recouvrement',
                        filtre: f => f.etat === 'En retard',
                        note: 'Échues à la date d’arrêté et toujours pas encaissées : '
                            + 'l’argent à aller chercher.' },
        impayees:     { titre: 'Factures impayées',
                        filtre: f => f.etat === 'En retard',
                        note: 'Les factures sur lesquelles se calcule le retard moyen.' },
        retardVieux:  { titre: 'Impayées de plus de six mois',
                        filtre: f => f.etat === 'En retard' && f.retardJours > 180,
                        note: 'Échues depuis plus de six mois à la date d’arrêté et toujours pas '
                            + 'encaissées — même borne que la tranche « 6 à 12 mois » de la balance âgée.' },
        payeesRetard: { titre: 'Payées en retard',
                        filtre: f => f.etat === 'Payée en retard',
                        note: 'Réglées, mais après leur échéance : le retard a été subi.' },
    };

    function brancherKPIs() {
        $$('[data-kpi]').forEach(carte => {
            if (carte.__branche) return;
            carte.__branche = true;
            carte.addEventListener('click', () => {
                const lot = LOTS_KPI[carte.dataset.kpi];
                if (!lot) return;
                const items = (state.dernieresFactures || []).filter(lot.filtre);
                montrerFacturesListe(lot.titre, items, lot.note,
                    { onExport: rows => exporterFacturesSimple(rows, lot.titre) });
            });
        });
    }

    /**
     * « ajoute la comparaison aussi sur les autres vignettes du tableau de
     * bord ». Le tableau de bord est rendu une première fois sur la période
     * comparée (même période décalée, voir comparaisonPortefeuille), on relève
     * le chiffre principal de chaque vignette, puis il est rendu sur la période
     * retenue et chaque vignette reçoit une ligne « Exercice précédent : … »
     * avec l'écart. Une vignette dont le chiffre n'est pas un nombre n'a pas
     * d'écart, seulement la valeur comparée.
     */
    let CMP_PASSE = false;
    // « lorsque je clique sur un montant, pourcentage de comparaison, j'ai une
    // explication de cette évolution et comment ça a été calculé » : chaque
    // écart du tableau de bord garde son explication, un clic l'ouvre.
    let EXPL_TB = [];
    function boutonExpl(txt, titre, html) {
        EXPL_TB.push({ titre, html: '<div class="expl-cmp">' + html + '</div>' });
        return '<button type="button" class="pil-lien" data-tb-expl="' + (EXPL_TB.length - 1) + '" title="Comprendre cette évolution">' + U.escapeHtml(txt) + '</button>';
    }
    document.addEventListener('click', ev => {
        const b = ev.target.closest && ev.target.closest('[data-tb-expl]');
        if (!b) return;
        ev.preventDefault(); ev.stopPropagation();
        const x = EXPL_TB[+b.dataset.tbExpl]; if (!x) return;
        U.modal(x.titre, x.html, [{ label: 'Fermer', primary: true }]);
    }, true);
    function principeCmp(c) {
        const base = { echeance: 'mois d’échéance', facture: 'mois de facture', paiement: 'mois de paiement' }[state.filtres.baseMois] || 'mois';
        return '<p><b>Ce qu’on compare :</b> la période retenue (' + U.escapeHtml(c.libCourant) + ') à la même période décalée : ' + U.escapeHtml(c.lib)
            + ', avec les mêmes filtres. Les factures sont rangées par ' + base + '. Celles de la période comparée sont lues telles qu’on les connaît aujourd’hui '
            + '(une facture payée depuis compte comme payée).</p>';
    }
    function rendreDashboard(data) {
        const c = CMP_PASSE ? null : comparaisonPortefeuille();
        const tab = document.getElementById('tab-dashboard');
        if (tab) tab.querySelectorAll('.dash-cmp').forEach(e => e.remove());
        if (!CMP_PASSE) EXPL_TB = [];
        if (!c || !tab) { rendreDashboardSeul(data); return; }
        const releve = () => [...tab.querySelectorAll('.kpi-value')].map((e, i) =>
            ({ cle: e.id || ('#' + i), texte: e.textContent.replace(/\s+/g, ' ').trim() }));
        let avant = [];
        CMP_PASSE = true;
        try { rendreDashboardSeul(c.data2); avant = releve(); }
        catch (e) { avant = []; }
        finally { CMP_PASSE = false; }
        const parCle = new Map(avant.map(o => [o.cle, o.texte]));
        rendreDashboardSeul(data);
        const nombre = t => { const m = String(t).replace(/[\s\u202f\u00a0]/g, '').replace(',', '.').match(/[+−-]?\d+(\.\d+)?/);
            return m ? parseFloat(m[0].replace('−', '-')) : null; };
        const unite = t => /€/.test(t) ? '€' : /%/.test(t) ? '%' : /\bj\b|jours?/.test(t) ? 'j' : '';
        releve().forEach((o, i) => {
            const prec = parCle.get(o.cle);
            if (prec == null) return;
            const el = tab.querySelectorAll('.kpi-value')[i];
            const hote = el && (el.closest('.kpi-card') || el.parentElement);
            if (!hote) return;
            const a = nombre(o.texte), b = nombre(prec), u = unite(o.texte);
            let ecart = '';
            if (a != null && b != null && u === unite(prec)) {
                const d = a - b;
                const fmt = u === '€' ? U.euros(Math.abs(d)) : u === '%' ? Math.abs(d).toFixed(1).replace('.', ',') + ' pt'
                    : u === 'j' ? Math.round(Math.abs(d)) + ' j' : U.nombre(Math.abs(d));
                ecart = Math.abs(d) < (u === '%' ? 0.05 : 0.5) ? '=' : (d > 0 ? '+' : '−') + fmt;
            }
            const s = document.createElement('span');
            s.className = 'op-cmp dash-cmp';
            const lab = (hote.querySelector('.kpi-label') || {}).textContent || 'Indicateur';
            const def = (hote.querySelector('.aide-ligne') || {}).textContent || '';
            const html = principeCmp(c)
                + (def ? '<p><b>L’indicateur :</b> ' + U.escapeHtml(def.trim()) + '</p>' : '')
                + '<p><b>Maintenant</b> (' + U.escapeHtml(c.libCourant) + ') : ' + U.escapeHtml(o.texte) + '.</p>'
                + '<p><b>Avant</b>, ' + U.escapeHtml(c.lib) + ' : ' + U.escapeHtml(prec) + '.</p>'
                + (ecart ? '<p><b>Calcul :</b> ' + U.escapeHtml(o.texte) + ' − ' + U.escapeHtml(prec) + ' = ' + U.escapeHtml(ecart)
                    + (u === '%' ? ' (deux pourcentages soustraits : l’écart se dit en points)' : '') + '.</p>' : '')
                + '<p class="expl-exemple">' + (u === '%' ? 'Exemple : si 45 € sur 100 € d’encours sont échus depuis plus de 120 jours, le taux est 45 %. S’il était de 25 % un an plus tôt, l’écart est 45 − 25 = +20 points (et non +80 %, qui serait la hausse relative).' : u === 'j' ? 'Exemple : 3 factures, A payée 30 jours après l’échéance, B 200 jours, C 200 jours → (30 + 200 + 200) ÷ 3 = 143 jours. Si la même période un an plus tôt donnait 178 jours, l’écart est 143 − 178 = −35 jours : on encaisse plus vite.' : 'Exemple : 13 M€ aujourd’hui contre 17 M€ sur la période comparée → 13 − 17 = −4 M€. Le signe dit le sens : − = moins qu’avant, + = plus qu’avant.') + '</p>';
            s.innerHTML = U.escapeHtml(c.lib) + ' : ' + U.escapeHtml(prec) + ' '
                + boutonExpl(ecart || 'pourquoi ?', lab.trim() + (ecart ? ' : ' + ecart : ''), html);
            hote.appendChild(s);
        });
    }

    function rendreDashboardSeul(data) {
        const v = X.vueEnsemble(data, state.filtres.dateRef);
        // Les factures de la vue courante, pour les tuiles qui s'ouvrent.
        state.dernieresFactures = data;
        brancherKPIs();

        // ── KPIs ──
        $('#kpi-total-euros').textContent = U.euros(v.totalEuros);
        $('#kpi-total-sub').textContent = `${U.nombre(v.total)} factures`;

        $('#kpi-encaisse').textContent = U.euros(v.eurosPayees);
        $('#kpi-encaisse-sub').textContent =
            `${U.nombre(v.nbPayees)} factures réglées · ${U.pourcent(X.pct(v.eurosPayees, v.totalEuros))} du facturé`;

        // Le chiffre qu'elle pilote : « Reste à encaisser » comprend le non
        // échu, donc il ne le disait pas. Les trois grandeurs tiennent dans
        // une seule tuile — montant, nombre, part — là où le tableau de bord
        // en occupait trois.
        $('#kpi-recouvrement').textContent = U.euros(v.eurosEnRetard);
        $('#kpi-recouvrement-sub').textContent =
            `${U.nombre(v.nbEnRetard)} factures · ${U.pourcent(v.tauxEuros, 1)} du facturé`;

        $('#kpi-encours').textContent = U.euros(v.encoursTotal);
        // La lecture trésorerie : de ce qu'il reste à rentrer, quelle part est
        // déjà en retard. C'est le pourcentage auquel on s'attend spontanément
        // en lisant « Reste à encaisser », et il n'est pas le même que le taux
        // de recouvrement, calculé lui sur le total facturé.
        // Une seule part, et c'est celle que la bande « Où en est le
        // portefeuille » ne donne pas : le pas-encore-échu et le sans-échéance
        // y sont déjà deux tuiles, mais aucune ne rapporte le retard à
        // l'ENCOURS. C'est pourtant le pourcentage auquel on s'attend en
        // lisant « Reste à encaisser », et il n'est pas celui du facturé.
        $('#kpi-encours-sub').textContent =
            `${U.pourcent(X.pct(v.eurosEnRetard, v.encoursTotal))} déjà en retard`;
        $('#kpi-encours-sub').title =
            `${U.euros(v.eurosEnRetard)} en retard sur ${U.euros(v.encoursTotal)} à encaisser. `
            + `Le détail du reste — non échu, sans échéance calculable — se lit sur la bande `
            + `« Où en est le portefeuille », juste en dessous.`;

        $('#kpi-retard-moyen').textContent = U.jours(v.retardMoyen);
        // « C'est tiré par quelques vieux dossiers » est la première objection
        // qu'on oppose à un retard moyen élevé. La médiane y répond, mais
        // seulement si on sait la lire : au-dessus de la moyenne, la moitié des
        // factures est encore plus en retard que la moyenne ne le dit — ce
        // n'est pas la queue de la distribution, c'est le gros du stock.
        const mediane = v.retardMedian;
        $('#kpi-retard-moyen-sub').innerHTML = mediane != null
            ? `médiane ${U.escapeHtml(U.jours(mediane))} · max ${U.escapeHtml(U.jours(v.retardMax))}`
              + (mediane >= v.retardMoyen
                  ? `<span class="cell-mini">la médiane dépasse la moyenne : la moitié des factures `
                    + `est plus en retard que ça — ce n'est pas quelques vieux dossiers, c'est le gros du stock</span>`
                  : `<span class="cell-mini">la médiane est sous la moyenne : quelques créances très `
                    + `anciennes tirent la moyenne vers le haut</span>`)
            : '';

        $('#kpi-retard-pondere').textContent = U.jours(v.retardMoyenPondere);

        $('#kpi-retard-paiement').textContent = U.jours(v.retardMoyenPaiement);
        $('#kpi-delai-paiement-sub').textContent = v.delaiPaiementMoyen != null
            ? `délai facture → règlement : ${U.jours(v.delaiPaiementMoyen)}` : '';

        rendreRecuperation(v);
        rendreNoteperimetre(data, v);
        rendreMotifs(data);

        rendreRepartition(data);

        // ── Acte I : la variation du mois, puis ce qui attend depuis un an ──
        rendreCarteCircuit(data);
        rendreLigneFlux(data);
        rendreBadDebt(data);

        // ── Graphique mensuel ──
        const rows = X.parMois(data, state.filtres.baseMois);
        rendreChartMois(rows);
        rendreComparaisonCategorie(data);

        rendreChartFlux(data);
        rendreChartRetardEvolution(data);

        // ── Acte III : la troisième tuile, et les écarts au dernier mois clos ──
        rendreRetardTuiles(data, v);
        rendreChartHistoRetards(data);
        rendreTreemap(data);

        // ── Financement / balance âgée ──
        const fins = X.parFinancement(data, state.rules, state.filtres.dateRef);
        rendreRetardFinancements(fins, data);
        rendreBasculeRentree(fins);

        // ── Heatmap mois × financement ──
        // Le détail de la courbe : replié tant qu'on ne l'a pas demandé.
        const detail = $('#evo-detail');
        if (detail) detail.hidden = !state.ui.evoDetail;
        if (state.ui.evoDetail) {
            rendreHeatmap(X.croiseMoisFinancement(data, state.filtres.baseMois, state.rules,
                                                  state.filtres.dateRef));
        }
        rendreChartEvoCategorie(data);
        rendreQualifB2C(data);
        // ── Acte II : quand les clients payent ──
        rendreEncaissements(data);
        rendreReglementsEcheance(data);
        rendreEcartEcheance(v);
        rendrePartApres(data);
        rendreReglementsOrigine(data);


        // ── Classements ──
        rendreClientsAAppeler(data, X.topClients(data, 12));
        rendreEcheancesARisque(data);
        rendreRetardDouteux(data);
    }

    /**
     * Répartition du portefeuille entier, factures échues et non échues
     * confondues : ce qui est rentré seul, ce qui est rentré après relance, ce
     * qui est bloqué, et ce qui reste à venir. Les tuiles totalisent 100 %.
     *
     * La quatrième tuile sert la lecture trésorerie : sans elle, on ne voyait
     * pas les encaissements attendus.
     *
     * La lecture « par le processus » — d'après le groupe Monday d'origine du
     * règlement — reste calculée et figure dans l'export Excel, mais n'est pas
     * affichée ici : sa base diffère et prêtait à confusion.
     */
    /**
     * « j'aimerais la comparaison par rapport à l'exercice précédent des
     * factures réglées avant l'échéance ». Le filtre « Comparaison » de la
     * barre du haut décale la période retenue : N-1 = la même période un an
     * plus tôt (l'exercice courant devient l'exercice précédent), M-1 = un
     * mois plus tôt. Les autres filtres restent les mêmes. Les factures de la
     * période comparée sont lues telles qu'on les connaît aujourd'hui.
     */
    function comparaisonPortefeuille() {
        if (CMP_PASSE) return null;
        const sel = document.getElementById('op-comparaison');
        if (sel && !sel.__tableauDeBord) {
            sel.__tableauDeBord = true;
            sel.addEventListener('change', () => { if (state.ui.onglet === 'dashboard') rendreTout(); });
        }
        const mode = sel ? sel.value : '';
        if (!mode) return null;
        const dec = { 'M-1': 1, 'M-2': 2, 'M-3': 3, 'A-1': 12, 'A-2': 24, 'A-3': 36 }[mode];
        const mois = state.filtres.mois;
        if (!dec || !mois || !(mois.size || mois.length)) return null;
        const decale = k => { const [y, m] = String(k).split('-').map(Number); const t = y * 12 + (m - 1) - dec;
            return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0'); };
        const liste = [...mois].sort();
        const mois2 = new Set(liste.map(decale));
        const data2 = X.filtrer(state.factures, { ...state.filtres, mois: mois2, masquerTechnique: state.options.masquerTechnique });
        const moisFR = k => { const [y, m] = k.split('-'); return ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'][+m - 1] + ' ' + y; };
        const l2 = [...mois2].sort();
        const per = document.getElementById('v3-periode');
        const plage = l2.length === 1 ? moisFR(l2[0]) : moisFR(l2[0]) + ' – ' + moisFR(l2[l2.length - 1]);
        const lib = (mode === 'A-1' && per && per.value === 'exercice') ? 'Exercice précédent (' + plage + ')' : plage;
        const libCourant = liste.length === 1 ? moisFR(liste[0]) : moisFR(liste[0]) + ' – ' + moisFR(liste[liste.length - 1]);
        return { v: X.vueEnsemble(data2, state.filtres.dateRef), lib, data2, libCourant };
    }

    function rendreRecuperation(v) {
        const el = $('#recup-grid');
        if (!el) return;
        const eur = state.ui.uniteRecup === 'euros';
        const val = (e, n) => eur ? U.euros(e) : U.nombre(n);
        const pct = (a, b) => (b > 0 ? (a / b) * 100 : 0);
        const CMPP = comparaisonPortefeuille();
        // Ligne de comparaison sous une tuile : la part et la valeur de la
        // période comparée, puis l'écart en points.
        const ligneCmp = (taux, f) => {
            if (!CMPP) return '';
            const w = CMPP.v; const t2 = f.taux(w), v2 = f.val(w);
            const d = taux - t2;
            const ecart = Math.abs(d) < 0.05 ? '=' : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1).replace('.', ',') + ' pt';
            const html = principeCmp(CMPP)
                + `<p><b>L’indicateur :</b> part du portefeuille de la période (${eur ? 'en euros' : 'en nombre de factures'}) ${U.escapeHtml(f.def)}.</p>`
                + `<p><b>Maintenant</b> (${U.escapeHtml(CMPP.libCourant)}) : ${f.val(v)} sur ${eur ? U.euros(v.totalEuros) : U.nombre(v.total)} = ${U.pourcent(taux, 1)}.</p>`
                + `<p><b>Avant</b>, ${U.escapeHtml(CMPP.lib)} : ${v2} sur ${eur ? U.euros(w.totalEuros) : U.nombre(w.total)} = ${U.pourcent(t2, 1)}.</p>`
                + `<p><b>Calcul :</b> ${U.pourcent(taux, 1)} − ${U.pourcent(t2, 1)} = ${ecart} (deux pourcentages soustraits : l’écart se dit en points).</p>`
                + `<p class="expl-exemple">Exemple : sur 100 € facturés, 41 € réglés avant l’échéance = 41 %. Sur la période comparée, 22 € sur 100 € = 22 %. L’écart est 41 − 22 = +19 points (et non +86 %, qui serait la hausse relative).</p>`;
            return `<span class="op-cmp">${U.escapeHtml(CMPP.lib)} : ${U.pourcent(t2, 0)} · ${v2} ${boutonExpl(ecart, f.titre + ' : ' + ecart, html)}</span>`;
        };
        const DEFS = {
            eurosRegleATemps: ['Réglé avant l’échéance', 'payée au plus tard le jour de l’échéance'],
            eurosPayeesRetard: ['Récupéré par le recouvrement', 'payée après l’échéance'],
            eurosEnRetard: ['Reste à recouvrer', 'échue et toujours impayée'],
            eurosNonEchuesFacture: ['Pas encore échu', 'pas encore arrivée à échéance'],
        };
        const cmpDe = (tauxE, e, n) => ({ taux: w => eur ? w[tauxE] : pct(w[n], w.total), val: w => val(w[e], w[n]),
            titre: (DEFS[e] || [''])[0], def: 'dont la facture est ' + ((DEFS[e] || ['', ''])[1]) });

        const tuile = (o) => `
            <${o.etats ? 'button' : 'div'} class="recup-card${o.muted ? ' recup-muted' : ''}"
                ${o.etats ? `data-etats="${U.escapeHtml(o.etats.join('|'))}" title="Voir ces factures"` : ''}>
                <span class="recup-bar" style="background:${o.couleur}"></span>
                <span class="recup-taux">${U.pourcent(o.taux, 0)}</span>
                <span class="recup-label">${U.escapeHtml(o.label)}</span>
                <span class="recup-value">${o.valeur}</span>
                <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
                ${o.cmp ? ligneCmp(o.taux, o.cmp) : ''}
            </${o.etats ? 'button' : 'div'}>`;

        el.innerHTML = [
            tuile({
                couleur: U.couleurs.paye,
                taux: eur ? v.tauxPortefeuilleRegleATemps : pct(v.nbRegleATemps, v.total),
                etats: ['Payée'],
                label: "Réglé avant l'échéance", cmp: cmpDe('tauxPortefeuilleRegleATemps', 'eurosRegleATemps', 'nbRegleATemps'),
                valeur: val(v.eurosRegleATemps, v.nbRegleATemps),
                sub: "rentré tout seul, sans jamais tomber en recouvrement",
            }),
            tuile({
                couleur: U.couleurs.payeRetard,
                taux: eur ? v.tauxPortefeuilleRegleRetard : pct(v.nbPayeesRetard, v.total),
                etats: ['Payée en retard'],
                // « Réglé en recouvrement » et « % en recouvrement » voisinaient
                // sur le même écran sans compter la même chose : l'un est la
                // part du portefeuille récupérée après coup, l'autre la part du
                // facturé encore en retard. Le mot ne sert plus qu'une fois.
                label: 'Récupéré par le recouvrement', cmp: cmpDe('tauxPortefeuilleRegleRetard', 'eurosPayeesRetard', 'nbPayeesRetard'),
                valeur: val(v.eurosPayeesRetard, v.nbPayeesRetard),
                sub: "réglé après l'échéance, donc allé le chercher",
            }),
            tuile({
                couleur: U.couleurs.retard,
                taux: eur ? v.tauxPortefeuilleEnRetard : pct(v.nbEnRetard, v.total),
                etats: ['En retard'],
                label: 'Reste à recouvrer', cmp: cmpDe('tauxPortefeuilleEnRetard', 'eurosEnRetard', 'nbEnRetard'),
                valeur: val(v.eurosEnRetard, v.nbEnRetard),
                sub: 'en recouvrement à ce jour, toujours impayé',
            }),
            tuile({
                couleur: U.couleurs.nonEchue,
                taux: eur ? v.tauxPortefeuilleNonEchu : pct(v.nbNonEchues, v.total),
                etats: ['Non échue'],
                label: 'Pas encore échu', cmp: cmpDe('tauxPortefeuilleNonEchu', 'eurosNonEchuesFacture', 'nbNonEchues'),
                valeur: val(v.eurosNonEchuesFacture, v.nbNonEchues),
                sub: 'facturé, échéance à venir — encaissements attendus',
            }),
            v.nbSansEcheance ? tuile({
                couleur: U.couleurs.inconnu, muted: true,
                taux: eur ? v.tauxPortefeuilleSansEcheance : pct(v.nbSansEcheance, v.total),
                etats: ['Échéance inconnue'],
                label: 'Échéance inconnue',
                valeur: val(v.eurosSansEcheance, v.nbSansEcheance),
                sub: 'dates manquantes dans Monday — hors de tous les taux',
            }) : '',
        ].join('');

        // Un clic ouvre la répartition par financement plutôt que la liste
        // brute : le chiffre global ne dit pas de quels dispositifs il est
        // fait, et c'est la première question qu'on se pose devant une tuile.
        $$('[data-etats]', el).forEach(b => b.addEventListener('click', () => {
            const etats = b.dataset.etats.split('|');
            const titre = $('.recup-label', b).textContent.trim();
            rendreApresClic(() => montrerRepartitionEtat(etats, titre));
        }));
    }

    /**
     * Répartition d'un état du portefeuille par type de financement.
     *
     * « 42 % réglé en recouvrement » ne dit pas si l'effort a porté sur du CPF
     * ou du B2B. Chaque ligne reste cliquable pour descendre aux factures.
     */
    function montrerRepartitionEtat(etats, titre) {
        const jeu = new Set(etats);
        const lignes = facturesFiltrees().filter(f => jeu.has(f.etat));
        const eur = state.ui.uniteRecup === 'euros';

        const parFin = new Map();
        for (const f of lignes) {
            const cle = f.financement || 'INCONNU';
            let l = parFin.get(cle);
            if (!l) {
                l = { cle, label: R.getRule(cle, state.rules).label, nb: 0, euros: 0, encours: 0 };
                parFin.set(cle, l);
            }
            l.nb++;
            l.euros += f.montant || 0;
            l.encours += f.encours || 0;
        }
        const rows = [...parFin.values()].sort((a, b) => (eur ? b.euros - a.euros : b.nb - a.nb));
        const totalNb = X.sum(rows, r => r.nb), totalEur = X.sum(rows, r => r.euros);

        const corps = U.table([
            { key: 'label', label: 'Financement' },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
            { key: 'euros', label: 'Montant', align: 'right', format: U.euros },
            { key: 'part', label: 'Part', align: 'right',
              format: (v, r) => U.barre(eur ? r.euros : r.nb, eur ? totalEur : totalNb, U.couleurs.accent)
                + ' ' + U.pourcent(eur
                    ? (totalEur ? r.euros / totalEur * 100 : null)
                    : (totalNb ? r.nb / totalNb * 100 : null), 1) },
        ], rows, {
            vide: 'Aucune facture dans cet état.',
            total: { label: 'Total', nb: U.nombre(totalNb), euros: U.euros(totalEur) },
            onRowClick: true,
        });

        const el = U.modal(`${titre} — ${U.nombre(totalNb)} factures · ${U.euros(totalEur)}`, corps,
            [{ label: 'Exporter cette répartition', close: false,
               // La bande annonce un chemin vers les factures « export
               // compris » : laisser la promesse sur un chemin qui n'en a pas
               // ferait mentir l'auditabilité.
               onClick: () => exporterFacturesSimple(lignes, titre) },
             { label: 'Voir toutes les factures', onClick: () => {
                state.filtres.etats = new Set(etats);
                state.filtres.financements = null;
                state.ui.page = 1;
                ouvrirOnglet('factures');
            } }, { label: 'Fermer', primary: true }]);

        U.bindTable(el, rows, {
            onRowClick: r => {
                state.filtres.etats = new Set(etats);
                state.filtres.financements = new Set([r.cle]);
                state.ui.page = 1;
                U.closeModal();
                ouvrirOnglet('factures');
            },
        });
    }

    /**
     * Ce que Monday annonce et que l'application n'a pas reçu.
     *
     * L'API ne dit pas quelles lignes manquent — seulement combien. La seule
     * source capable de les nommer est la facturation : une facture émise dans
     * Sellsy ou Zoho et absente de Monday est identifiée par son numéro. Le
     * clic renvoie donc là où la réponse existe, plutôt que d'afficher un
     * nombre sans suite.
     */
    function montrerManquantes(nomBoard) {
        const b = state.boards.find(x => x.name === nomBoard);
        if (!b) return;
        const nb = Math.max(0, (b.itemsCount || 0) - (b.charge || 0));
        const aLaFacturation = !!(state.sellsyResultat && state.sellsyResultat.absentes.length);

        U.modal(`${nomBoard} — ${U.nombre(nb)} lignes annoncées mais non reçues`, `
            <p>Monday annonce <strong>${U.nombre(b.itemsCount || 0)} éléments</strong> sur ce tableau ;
            l'application en a reçu <strong>${U.nombre(b.charge || 0)}</strong>. L'écart vient presque
            toujours d'un chargement interrompu — connexion coupée, session expirée, limite d'API
            atteinte.</p>
            <p><strong>L'API Monday ne dit pas lesquelles manquent</strong>, seulement combien. Deux
            façons de le savoir :</p>
            <ul>
                <li><strong>Recharger le tableau</strong> — le plus simple : si l'écart disparaît,
                    il s'agissait bien d'un chargement incomplet.</li>
                <li><strong>Le contrôle de facturation</strong> — Sellsy et Zoho savent quelles
                    factures existent. L'onglet <em>Contrôle Sellsy</em> nomme celles qui ne sont sur
                    aucun tableau Monday${aLaFacturation
                        ? `, et il en a déjà trouvé <strong>${U.nombre(state.sellsyResultat.absentes.length)}</strong>`
                        : ' — chargez-y vos exports de facturation'}.</li>
            </ul>`,
            [
                { label: 'Recharger les tableaux', onClick: () => chargerBoardsActifs() },
                { label: 'Voir les factures absentes', onClick: () => {
                    state.ui.sellsyVue = 'absentes';
                    ouvrirOnglet('sellsy');
                } },
                { label: 'Fermer', primary: true },
            ]);
    }

    /** Rappels métier contextuels (OPCO sans recouvrement, retards côté ADV). */
    /**
     * Pourquoi ce n'est pas payé.
     *
     * Chaque tableau porte sa colonne de qualification, et ce n'est pas la
     * même d'un tableau à l'autre : l'ADV suit les « Problématique pré
     * relance », le recouvrement la « Qualification recouvrement avec
     * basculement », le financement personnel la « Qualification Générale »,
     * le CPF la « Compta Qualification ». Elles disent toutes la même chose
     * sous des noms différents — ce qui bloque l'encaissement.
     *
     * Le tableau les réunit sous un seul motif et répond à la question que la
     * balance âgée ne pose pas : non pas combien ni depuis quand, mais
     * pourquoi. Échu et non échu séparés, parce qu'un blocage sur une facture
     * pas encore exigible n'a pas la même urgence.
     */
    const MOTIF_AUCUN = '__aucun__';
    const MOTIF_SANS_COLONNE = '__sans_colonne__';

    /**
     * La qualification, colonne par colonne.
     *
     * Vous n'avez pas une colonne de qualification mais quatre, une par
     * tableau, et chacune a ses propres étiquettes : le recouvrement compte une
     * vingtaine de valeurs dans « Qualification recouvrement avec
     * basculement », le CPF en a d'autres dans « Compta Qualification ». Les
     * fondre en une seule liste faisait perdre l'essentiel — la répartition à
     * l'intérieur d'un tableau. On les sépare donc, et chaque colonne reçoit
     * son camembert.
     *
     * Les factures sans qualification restent dans le camembert de leur
     * tableau : ce sont elles qu'il faut voir, pas elles qu'il faut cacher.
     */
    function repartitionMotifs(ouvertes, reste) {
        // Quelle colonne chaque tableau utilise-t-il ? Les factures qualifiées
        // le disent ; les autres héritent de la colonne dominante de leur
        // tableau, faute de quoi elles n'appartiendraient à aucun camembert.
        const parTableau = new Map();
        for (const f of ouvertes) {
            if (!f.motifColonne) continue;
            const b = f.board || '—';
            let m = parTableau.get(b);
            if (!m) { m = new Map(); parTableau.set(b, m); }
            m.set(f.motifColonne, (m.get(f.motifColonne) || 0) + 1);
        }
        const dominante = b => {
            const m = parTableau.get(b);
            return m ? [...m.entries()].sort((x, y) => y[1] - x[1])[0][0] : null;
        };

        const par = new Map();
        for (const f of ouvertes) {
            const col = f.motifColonne || dominante(f.board) || MOTIF_SANS_COLONNE;
            let g = par.get(col);
            if (!g) {
                g = { colonne: col, tableaux: new Set(), nb: 0, total: 0, echu: 0,
                      nonEchu: 0, qualifie: 0, cats: new Map() };
                par.set(col, g);
            }
            g.tableaux.add(f.board || '—');
            const v = reste(f);
            const enRetard = (f.retardJours || 0) > 0;
            g.nb++; g.total += v;
            if (enRetard) g.echu += v; else g.nonEchu += v;

            const cle = (f.motif || '').trim() || MOTIF_AUCUN;
            if (cle !== MOTIF_AUCUN) g.qualifie += v;
            let c = g.cats.get(cle);
            if (!c) {
                c = { motif: cle, colonne: col, nb: 0, nbEchu: 0, total: 0,
                      echu: 0, nonEchu: 0, plusAncienne: null, items: [] };
                g.cats.set(cle, c);
            }
            // Les factures elles-mêmes : un pourcentage qu'on ne peut pas
            // ouvrir ne se vérifie pas, et « 74,6 % sans motif » appelle
            // immédiatement la question « lesquelles ? ».
            c.items.push(f);
            c.nb++; c.total += v;
            if (enRetard) { c.echu += v; c.nbEchu++; } else c.nonEchu += v;
            const d = f.dateEcheance || f.dateFacture;
            if (d && (!c.plusAncienne || d < c.plusAncienne)) c.plusAncienne = d;
        }

        const groupes = [...par.values()].map(g => {
            const cats = [...g.cats.values()].sort((a, b) => b.total - a.total);
            // Le pourcentage se lit sur le montant : deux petites factures
            // « Perdu » ne pèsent pas comme un impayé à 200 000 €.
            for (const c of cats) {
                c.part = g.total ? c.total / g.total * 100 : 0;
                c.partNb = g.nb ? c.nb / g.nb * 100 : 0;
            }
            return Object.assign(g, { cats, tableaux: [...g.tableaux].sort() });
        }).sort((a, b) => b.total - a.total);
        return groupes;
    }

    /**
     * Les factures derrière une part de camembert.
     *
     * « 74,6 % sans motif » appelle immédiatement « lesquelles ? », et un
     * pourcentage qu'on ne peut pas ouvrir ne se vérifie pas. La part se
     * clique donc, dans le disque comme dans la légende, et rend la liste —
     * triée par montant, avec l'échéance et le retard, et l'export pour la
     * transmettre.
     */
    function montrerFacturesMotif(groupe, part) {
        if (!part || !part.items || !part.items.length) {
            U.toast('Aucune facture dans cette part.', 'error');
            return;
        }
        montrerFacturesListe(part.label, part.items,
            `${U.escapeHtml(libelleColonneMotif(groupe.colonne))} · `
            + `${U.escapeHtml(groupe.tableaux.join(', '))}. `
            + `${U.pourcent(part.part)} du reste à encaisser de cette colonne.`
            + (part.autres
                ? ` Cette part réunit les catégories au-delà des neuf premières : `
                  + `${U.escapeHtml(part.autres.join(', '))}.`
                : ''),
            { colonnesSup: part.autres ? [
                  { key: 'motif', label: 'Catégorie',
                    format: v => `<span class="pill">${U.escapeHtml(v || '—')}</span>` },
              ] : [],
              onExport: rows => exporterFacturesMotif(groupe, part, rows) });
    }

    /**
     * Une liste de factures, ouverte depuis un chiffre.
     *
     * Le même écran sert partout où un montant agrégé se clique : une part de
     * camembert, une tranche de balance âgée, une ligne de motif. Les
     * colonnes sont celles qu'on veut voir en sortant d'un total — reste dû,
     * échéance, retard — et une ligne mène à la fiche, où se lit la règle qui
     * a servi à calculer l'échéance.
     */
    function montrerFacturesListe(titre, items, contexte, opts) {
        const o = opts || {};
        if (!items || !items.length) { U.toast('Aucune facture ici.', 'error'); return; }
        const reste = f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0);
        const rows = items.slice().sort((a, b) => reste(b) - reste(a));
        const total = X.sum(rows, reste);

        const corps = (contexte ? `<p class="fv-hint">${contexte}</p>` : '')
            + U.table([
                { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                { key: 'client', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: reste, label: 'Reste dû', align: 'right', format: U.euros },
                { key: 'dateEcheance', label: 'Échéance', align: 'center',
                  format: v => v ? U.dateFR(v) : '<span class="pill pill-muted">à qualifier</span>' },
                { key: 'retardJours', label: 'Retard', align: 'right', format: U.pastilleRetard },
                // Le classement se survole : sa source y est écrite, et un
                // signal approximatif se signale plutôt que de se taire.
                { key: 'financement', label: 'Financement',
                  format: (v, r) => `<span title="${U.escapeHtml(r.origineFinancement
                        || 'Origine du classement inconnue')}"`
                    + `${r.financementFiable === false ? ' class="fin-approx"' : ''}>`
                    + `${U.escapeHtml(v ? R.getRule(v, state.rules).label : '—')}</span>` },
                { key: 'groupe', label: 'Groupe Monday', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            ].concat(o.colonnesSup || []), rows.slice(0, 2000), { vide: 'Aucune facture.', onRowClick: true })
            + (rows.length > 2000
                ? `<p class="fv-hint">2 000 premières sur ${U.nombre(rows.length)} — l'export les donne toutes.</p>`
                : '');

        const actions = [];
        if (o.onExport) {
            actions.push({ label: 'Exporter ces factures', close: false,
                           onClick: () => o.onExport(rows) });
        }
        if (o.onFiltrer) {
            actions.push({ label: o.labelFiltre || 'Filtrer le tableau sur cette sélection',
                           onClick: () => o.onFiltrer() });
        }
        actions.push({ label: 'Fermer', primary: true });
        const el = U.modal(`${titre} — ${U.nombre(rows.length)} factures · ${U.euros(total)}`,
            corps, actions, { large: true });
        // Une ligne mène à la fiche : c'est là que se lisent les dates et la
        // règle qui a servi à calculer l'échéance.
        U.bindTable(el, rows.slice(0, 2000), {
            onRowClick: f => { U.closeModal(); ouvrirFiche(f); },
        });
    }

    /** La liste d'une part de camembert, en Excel. */
    function exporterFacturesMotif(groupe, part, rows) {
        const reste = f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(f => ({
            'Facture': f.numero, 'Client': f.client,
            'Motif': part.label,
            'Colonne de qualification': libelleColonneMotif(groupe.colonne),
            'Tableau': f.board || '', 'Groupe': f.groupe || f.groupeOrigine || '',
            'Financement': f.financement ? R.getRule(f.financement, state.rules).label : '',
            'Montant': arrondi(f.montant || 0),
            'Reste dû': arrondi(reste(f)),
            'Date de facture': f.dateFacture ? U.dateFR(f.dateFacture) : '',
            'Échéance': f.dateEcheance ? U.dateFR(f.dateEcheance) : 'à qualifier',
            'Jours de retard': f.retardJours == null ? '' : f.retardJours,
            'État': f.etat || '',
        }))), 'Factures');
        const nom = String(part.label).replace(/[^\w\u00C0-\u024F-]+/g, '_').slice(0, 40);
        XLSX.writeFile(wb, `Motif_${nom}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    /** Le libellé d'une catégorie de motif, en clair. */
    function libelleMotif(m) {
        if (m === MOTIF_AUCUN) return 'Aucun motif renseigné';
        return m;
    }

    /** Le nom d'une colonne de qualification, en clair. */
    function libelleColonneMotif(c) {
        if (c === MOTIF_SANS_COLONNE) return 'Tableaux sans colonne de qualification';
        return c;
    }

    /**
     * Un camembert par colonne de qualification, avec le pourcentage de
     * chaque catégorie.
     *
     * Au-delà de dix parts un camembert ne se lit plus : les petites
     * catégories sont réunies sous « Autres », et la légende à côté donne le
     * détail complet, part par part, en pourcentage et en euros.
     */
    function rendreCamembertsMotifs(groupes, suffixe, financements) {
        const hote = $('#motifs-colonnes' + suffixe);
        if (!hote) return;
        if (!financements) {
            hote.innerHTML = '<p class="fv-hint">Cliquez sur un type de financement pour voir '
                + 'la répartition de ses motifs, colonne de qualification par colonne '
                + 'de qualification.</p>';
            return;
        }
        // Un camembert entièrement gris ne dit rien de plus que la ligne
        // « Aucun motif renseigné » du tableau. Les tableaux sans colonne de
        // qualification restent comptés, mais ne prennent plus un bloc à eux.
        groupes = groupes.filter(g => g.colonne !== MOTIF_SANS_COLONNE);
        if (!groupes.length) {
            // Tous les dispositifs n'ont pas de colonne de qualification, et
            // c'est normal : le financement personnel, le CPF et l'entreprise
            // en ont une, les financements publics n'en ont pas. Le dire évite
            // de chercher un camembert qui n'a pas lieu d'être.
            hote.innerHTML = `<p class="fv-hint">Pas de camembert pour `
                + `<strong>${U.escapeHtml(financements.join(', '))}</strong> : les tableaux qui portent `
                + `ce dispositif n'ont pas de colonne de qualification. Ce n'est pas une donnée manquante, `
                + `c'est que la question ne s'y pose pas — seuls le financement personnel, le CPF et `
                + `l'entreprise (ADV et recouvrement) en tiennent une.</p>`;
            return;
        }

        const MAX_PARTS = 9;
        const prepares = groupes.map((g, i) => {
            const visibles = g.cats.slice(0, MAX_PARTS);
            const reste = g.cats.slice(MAX_PARTS);
            const parts = visibles.map((c, k) => ({
                label: libelleMotif(c.motif), total: c.total, nb: c.nb, part: c.part,
                items: c.items,
                couleur: c.motif === MOTIF_AUCUN ? U.couleurs.inconnu : U.palette[k % U.palette.length],
            }));
            if (reste.length) {
                const total = reste.reduce((a, c) => a + c.total, 0);
                parts.push({
                    label: `Autres (${reste.length} catégories)`, total,
                    nb: reste.reduce((a, c) => a + c.nb, 0),
                    part: g.total ? total / g.total * 100 : 0,
                    items: reste.flatMap(c => c.items),
                    couleur: 'rgba(139,146,165,0.45)',
                    // « Autres » n'est pas un motif : c'est le reste de la
                    // liste, réuni pour que le disque reste lisible. Les
                    // catégories qu'il contient sont nommées ici, faute de
                    // quoi la part la plus grosse est parfois la moins claire.
                    autres: reste.map(c => libelleMotif(c.motif)),
                });
            }
            return { g, parts, id: 'motifs-pie' + suffixe + '-' + i };
        });

        const entete = `<p class="fv-hint">Répartition des motifs sur `
            + `<strong>${U.escapeHtml(financements.join(', '))}</strong>. `
            + `Le pourcentage se lit sur le montant, pas sur le nombre de factures.</p>`;
        hote.innerHTML = entete + prepares.map(({ g, parts, id }) => {
            const sans = g.cats.find(c => c.motif === MOTIF_AUCUN);
            const tauxQualif = g.total ? g.qualifie / g.total * 100 : 0;
            const legende = parts.map((p, k) => `
                <li class="motifs-legende-ligne" data-part="${k}" data-pie="${id}"
                    title="Voir les ${U.nombre(p.nb)} factures">
                    <span class="motifs-puce" style="background:${p.couleur}"></span>
                    <span class="motifs-legende-nom">${U.escapeHtml(p.label)}</span>
                    <span class="motifs-legende-part">${U.pourcent(p.part)}</span>
                    <span class="motifs-legende-euros">${U.euros(p.total)}</span>
                    <span class="motifs-legende-nb">${U.nombre(p.nb)} fact.</span>
                </li>`).join('');
            return `
            <section class="motifs-colonne">
                <header class="motifs-colonne-tete">
                    <h4>${U.escapeHtml(libelleColonneMotif(g.colonne))}</h4>
                    <span class="cell-mini">${U.escapeHtml(g.tableaux.join(' · '))}</span>
                    <span class="motifs-colonne-chiffres">
                        <strong>${U.euros(g.total)}</strong> · ${U.nombre(g.nb)} factures ouvertes ·
                        ${U.pourcent(tauxQualif, 0)} qualifiés${sans
                            ? ` · ${U.nombre(sans.nb)} sans motif (${U.euros(sans.total)})` : ''}
                    </span>
                </header>
                <div class="motifs-colonne-corps">
                    <div class="motifs-pie"><canvas id="${id}"></canvas></div>
                    <ol class="motifs-legende">${legende}</ol>
                </div>
            </section>`;
        }).join('');

        for (const { g, parts, id } of prepares) {
            $$(`[data-pie="${id}"]`, hote).forEach(li => li.addEventListener('click', () => {
                montrerFacturesMotif(g, parts[+li.dataset.part]);
            }));
            U.chart(id, {
                type: 'doughnut',
                data: {
                    labels: parts.map(p => p.label),
                    datasets: [{
                        data: parts.map(p => Math.round(p.total)),
                        backgroundColor: parts.map(p => p.couleur),
                        borderColor: 'rgba(11,14,26,0.9)', borderWidth: 2,
                    }],
                },
                options: {
                    cutout: '58%',
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                label: ctx => {
                                    const p = parts[ctx.dataIndex];
                                    return `${U.pourcent(p.part)} · ${U.euros(p.total)} · ${U.nombre(p.nb)} factures`;
                                },
                                footer: () => 'Cliquez pour voir les factures',
                            },
                        },
                    },
                    onClick: (evt, els) => {
                        if (els.length) montrerFacturesMotif(g, parts[els[0].index]);
                    },
                },
            });
        }
    }

    function rendreMotifs(data) {
        // Le tableau de bord et la balance âgée montrent le même tableau : la
        // question « pourquoi ce n'est pas payé » se pose aux deux endroits.
        const tables = [$('#motifs-table'), $('#motifs-table-2')].filter(Boolean);
        const notes = [$('#motifs-note'), $('#motifs-note-2')].filter(Boolean);
        if (!tables.length || !notes.length) return;
        const el = { set innerHTML(v) { tables.forEach(x => { x.innerHTML = v; }); } };
        const note = { set innerHTML(v) { notes.forEach(x => { x.innerHTML = v; }); },
                       set textContent(v) { notes.forEach(x => { x.textContent = v; }); } };
        // Le montant qui reste à encaisser, sur la même base que le reste du
        // tableau de bord : le reste dû quand Monday le porte, le montant de la
        // facture sinon — beaucoup de tableaux ne renseignent pas le premier.
        const ouvertes = (data || []).filter(f => !f.paye);
        const reste = f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0);
        const par = new Map();
        for (const f of ouvertes) {
            const cle = (f.motif || '').trim() || MOTIF_AUCUN;
            let o = par.get(cle);
            if (!o) {
                o = { motif: cle, colonnes: new Set(), nb: 0, total: 0, echu: 0, nonEchu: 0,
                      nbEchu: 0, plusAncienne: null, items: [] };
                par.set(cle, o);
            }
            o.items.push(f);
            if (f.motifColonne) o.colonnes.add(f.motifColonne);
            o.nb++; o.total += reste(f);
            const enRetard = (f.retardJours || 0) > 0;
            if (enRetard) { o.echu += reste(f); o.nbEchu++; }
            else o.nonEchu += reste(f);
            const d = f.dateEcheance || f.dateFacture;
            if (d && (!o.plusAncienne || d < o.plusAncienne)) o.plusAncienne = d;
        }
        const rows = [...par.values()].sort((a, b) => b.total - a.total);
        state.motifsRows = rows;
        // Une colonne de qualification par tableau, un camembert par colonne.
        //
        // Les camemberts ne s'affichent que sur un financement choisi. Sur le
        // portefeuille entier, ils tiennent la moitié de l'écran pour dire ce
        // que le tableau dit déjà — et la répartition des motifs ne se lit de
        // toute façon pas de la même façon d'un dispositif à l'autre.
        const groupes = repartitionMotifs(ouvertes, reste);
        state.motifsParColonne = groupes;
        const sel = state.filtres.financements;
        const financements = (sel && sel.size)
            ? [...sel].map(k => R.getRule(k, state.rules).label)
            : null;
        rendreCamembertsMotifs(financements ? groupes : [], '', financements);
        rendreCamembertsMotifs(financements ? groupes : [], '-2', financements);

        const total = rows.reduce((a, r) => ({
            nb: a.nb + r.nb, total: a.total + r.total, echu: a.echu + r.echu, nonEchu: a.nonEchu + r.nonEchu,
        }), { nb: 0, total: 0, echu: 0, nonEchu: 0 });
        const sans = par.get(MOTIF_AUCUN);
        const renseigne = total.total - (sans ? sans.total : 0);

        if (!rows.length) { note.textContent = ''; el.innerHTML = ''; return; }
        note.innerHTML = 'Le motif vient de vos colonnes de qualification, quelle que soit celle que '
            + 'le tableau utilise — <em>Problématique pré-relance</em> à l\'ADV, <em>Qualification '
            + 'recouvrement avec basculement</em> au recouvrement, <em>Qualification Générale</em> en '
            + 'financement personnel, <em>Compta Qualification</em> au CPF. Quand une facture en porte '
            + 'plusieurs, la plus avancée dans le circuit l\'emporte. '
            + `<strong>${U.euros(renseigne)}</strong> sur ${U.euros(total.total)} sont qualifiés `
            + `(${U.pourcent(total.total ? renseigne / total.total * 100 : 0, 0)})`
            + (sans ? ` — il reste ${U.nombre(sans.nb)} factures sans motif, ${U.euros(sans.total)}.` : '.')
            + ' Cliquez sur un type de financement pour voir la répartition en camembert, '
            + 'colonne par colonne.';

        el.innerHTML = U.table([
            { key: 'motif', label: 'Pourquoi', format: (v, r) => v === MOTIF_AUCUN
                ? '<span class="pill pill-muted">Aucun motif renseigné</span>'
                : `<span class="pill">${U.escapeHtml(v)}</span>`
                  + `<span class="cell-mini">${U.escapeHtml([...r.colonnes].join(' · '))}</span>` },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
            { key: 'total', label: 'Reste dû', align: 'right',
              format: v => `<strong>${U.euros(v)}</strong>` },
            { key: 'echu', label: 'Dont échu', align: 'right',
              format: (v, r) => v
                ? `${U.euros(v)}<span class="cell-mini">${U.nombre(r.nbEchu)} facture${r.nbEchu > 1 ? 's' : ''}</span>`
                : '<span class="ag-zero">·</span>' },
            { key: 'nonEchu', label: 'Non échu', align: 'right',
              format: v => v ? U.euros(v) : '<span class="ag-zero">·</span>' },
            { key: 'plusAncienne', label: 'La plus ancienne', align: 'center', format: U.dateFR },
        ], rows, {
            vide: 'Aucune facture ouverte.',
            onRowClick: true,
            total: { motif: '<strong>Total</strong>', nb: `<strong>${U.nombre(total.nb)}</strong>`,
                     total: `<strong>${U.euros(total.total)}</strong>`,
                     echu: U.euros(total.echu), nonEchu: U.euros(total.nonEchu) },
        });

        // Une ligne du tableau se lit comme une part de camembert : elle mène
        // aux factures. La question « lesquelles ? » suit immédiatement le
        // pourcentage, et y répondre ne doit pas demander un détour.
        tables.forEach(t => U.bindTable(t, rows, {
            onRowClick: r => montrerFacturesMotif(
                { colonne: [...r.colonnes].join(' · ') || MOTIF_SANS_COLONNE,
                  tableaux: [...new Set(r.items.map(f => f.board || '—'))].sort(),
                  total: total.total },
                { label: libelleMotif(r.motif), items: r.items,
                  part: total.total ? r.total / total.total * 100 : 0 }),
        }));
    }

    /** Les motifs, en Excel, avec le détail des factures de chacun. */
    function exporterMotifs() {
        const rows = state.motifsRows || [];
        if (!rows.length) { U.toast('Aucun motif à exporter.', 'error'); return; }
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => ({
            'Pourquoi': libelleMotif(r.motif),
            'Colonnes d’origine': [...r.colonnes].join(' · '),
            'Factures': r.nb,
            'Reste dû': arrondi(r.total),
            'Dont échu': arrondi(r.echu),
            'Factures échues': r.nbEchu,
            'Non échu': arrondi(r.nonEchu),
            'La plus ancienne': r.plusAncienne ? U.dateFR(r.plusAncienne) : '',
        }))), 'Pourquoi');

        // Le détail colonne par colonne, dans l'ordre des camemberts : c'est
        // sous cette forme que la répartition se discute avec chaque tableau.
        const parColonne = [];
        for (const g of (state.motifsParColonne || [])) {
            for (const c of g.cats) {
                parColonne.push({
                    'Colonne de qualification': libelleColonneMotif(g.colonne),
                    'Tableaux': g.tableaux.join(' · '),
                    'Catégorie': libelleMotif(c.motif),
                    'Factures': c.nb,
                    'Part des factures': Math.round(c.partNb * 10) / 10,
                    'Reste dû': arrondi(c.total),
                    'Part du montant': Math.round(c.part * 10) / 10,
                    'Dont échu': arrondi(c.echu),
                    'Non échu': arrondi(c.nonEchu),
                    'La plus ancienne': c.plusAncienne ? U.dateFR(c.plusAncienne) : '',
                });
            }
        }
        if (parColonne.length) {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(parColonne), 'Par colonne');
        }

        const reste = f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0);
        const detail = (state.factures || []).filter(f => !f.paye).map(f => ({
            'Facture': f.numero, 'Client': f.client,
            'Financement': f.financement ? R.getRule(f.financement, state.rules).label : '',
            'Reste dû': arrondi(reste(f)),
            'Échéance': f.dateEcheance ? U.dateFR(f.dateEcheance) : '',
            'Jours de retard': f.retardJours == null ? '' : f.retardJours,
            'Échu': (f.retardJours || 0) > 0 ? 'oui' : 'non',
            'Pourquoi': f.motif || '',
            'Colonne d’origine': f.motifColonne || '',
            'Tableau': f.board || '', 'Étape': f.etapeLabel || '',
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Détail');
        XLSX.writeFile(wb, `Pourquoi_impaye_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }


    /**
     * Pourquoi l'écran est vide.
     *
     * Un tableau de bord entièrement à zéro se lit comme une application en
     * panne. Il n'en est presque jamais une : c'est un filtre qui a tout
     * écarté, et la seule question utile est lequel. On reprend donc le
     * portefeuille entier, on relâche les filtres un par un, et on nomme
     * celui qui retient les factures manquantes — avec le bouton qui le
     * défait.
     *
     * Le cas le plus traître est ailleurs. Les factures que Sellsy connaît et
     * que Monday ignore ne sont pas filtrées : tant que « Factures Sellsy —
     * manquantes sur Monday » reste sur « Exclues », elles ne sont JAMAIS
     * entrées dans les données. Aucune recherche ne peut les trouver, et
     * l'écran ne disait pas qu'elles existaient. On les interroge donc
     * séparément, là où elles vivent.
     */
    function diagnosticVide(data) {
        if (data && data.length) return null;
        const f = state.filtres;
        const toutes = state.factures || [];
        const sr = state.sellsyResultat;
        const absentes = (sr && sr.absentes) || [];
        const horsPerimetre = (sr && sr.horsPerimetre) || [];
        if (!toutes.length && !absentes.length) return null;

        const base = () => Object.assign({}, f, { masquerTechnique: state.options.masquerTechnique });
        const compter = (modif) => X.filtrer(toutes, Object.assign(base(), modif)).length;

        // Chaque filtre, avec de quoi le relâcher et de quoi le défaire.
        const LEVIERS = [
            { label: 'Période', actif: !!f.mois, neutre: { mois: null },
              defaire: () => { f.mois = null; rendreBoutonsMois(); } },
            { label: 'Financement', actif: !!(f.financements && f.financements.size),
              neutre: { financements: null }, defaire: () => { f.financements = null; } },
            { label: 'État', actif: !!(f.etats && f.etats.size), neutre: { etats: null },
              defaire: () => { f.etats = null; } },
            { label: 'Périmètre', actif: f.perimetre && f.perimetre !== 'Tous',
              neutre: { perimetre: 'Tous' }, defaire: () => { f.perimetre = 'Tous'; } },
            { label: 'Client', actif: !!f.client, neutre: { client: null },
              defaire: () => { f.client = null; } },
            { label: 'Tableau', actif: !!(f.boards && f.boards.size), neutre: { boards: null },
              defaire: () => { f.boards = null; } },
            { label: 'Étape du circuit', actif: !!(f.etapes && f.etapes.size), neutre: { etapes: null },
              defaire: () => { f.etapes = null; } },
            { label: 'Antériorité', actif: !!f.bucket, neutre: { bucket: null },
              defaire: () => { f.bucket = null; } },
            { label: 'Tranche de retard', actif: f.retardMin != null || f.retardMax != null,
              neutre: { retardMin: null, retardMax: null },
              defaire: () => { f.retardMin = null; f.retardMax = null; } },
            { label: 'Qualification', actif: !!f.qualif, neutre: { qualif: null },
              defaire: () => { f.qualif = null; } },
            { label: 'Source du circuit', actif: !!(f.sources && f.sources.size < R.SOURCES.length),
              neutre: { sources: null },
              defaire: () => { f.sources = new Set(R.SOURCES.map(x => x.key)); } },
            { label: 'Factures annulées par avoir', actif: !f.inclureAvoirs,
              neutre: { inclureAvoirs: true }, defaire: () => { f.inclureAvoirs = true; } },
            { label: 'Sans échéance seulement', actif: !!f.sansEcheance,
              neutre: { sansEcheance: false }, defaire: () => { f.sansEcheance = false; } },
        ].filter(l => l.actif);

        // La recherche est tenue à part des autres leviers : la relâcher rouvre
        // toujours l'écran, et « relâchez la recherche » n'apprend rien à
        // quelqu'un qui vient de chercher. On lève donc TOUS les autres
        // filtres en gardant le terme, pour savoir d'abord où il existe.
        const recherche = f.recherche || '';
        const toutNeutre = Object.assign({}, ...LEVIERS.map(l => l.neutre));
        const q = R.norm(recherche);
        const dansSellsy = q
            ? absentes.filter(l => R.norm([l.numero, l.client].join(' ')).includes(q)).length
            : 0;
        const dansHorsPerimetre = q
            ? horsPerimetre.filter(l => R.norm([l.numero, l.client].join(' ')).includes(q)).length
            : 0;

        const parts = [];
        let action = null;
        let sansFiltres = 0;

        // Celui des autres filtres qui, relâché seul, rouvre l'écran.
        const coupables = LEVIERS
            .map(l => ({ l, n: compter(l.neutre) }))
            .filter(x => x.n > 0)
            .sort((a, b) => b.n - a.n);

        // `quoi` est l'amorce de phrase ; vide, la fonction annonce elle-même
        // le nombre, pour ne pas l'imprimer deux fois.
        const nommerCoupables = (quoi) => {
            if (coupables.length) {
                const c = coupables[0];
                parts.push(`${quoi ? quoi + ' ' : ''}<strong>${U.nombre(c.n)}${quoi ? '' : ' factures'}</strong> reviennent en relâchant `
                    + `« ${U.escapeHtml(c.l.label)} » — c'est ce filtre-là qui vide l'écran.`);
                if (coupables.length > 1) {
                    parts.push('Les autres filtres qui y suffiraient : '
                        + coupables.slice(1, 4).map(x => `${U.escapeHtml(x.l.label)} (${U.nombre(x.n)})`).join(', ')
                        + '.');
                }
                action = { label: `Relâcher « ${c.l.label} »`, fn: () => {
                    c.l.defaire(); majSegments(); state.ui.page = 1; rendreTout();
                } };
            } else {
                parts.push(`${quoi ? quoi + ' ' : '<strong>' + U.nombre(sansFiltres) + ' factures</strong> '}reviennent en relâchant tous les filtres à la fois : aucun `
                    + `ne suffit seul, c'est leur combinaison qui ne laisse rien passer.`);
                action = { label: 'Tout retirer', fn: () => reinitialiserFiltres() };
            }
        };

        if (recherche) {
            // Le terme existe-t-il dans le portefeuille, tous autres filtres levés ?
            const dansPortefeuille = compter(toutNeutre);
            if (dansPortefeuille > 0) {
                nommerCoupables(`<strong>${U.nombre(dansPortefeuille)} factures</strong> portent ce `
                    + `nom dans les données chargées, mais aucune ne passe les filtres en cours ;`);
            } else if (dansSellsy > 0) {
                parts.push(`<strong>${U.nombre(dansSellsy)} factures Sellsy</strong> portent ce nom, `
                    + `mais aucune n'existe dans Monday : elles ne sont pas dans les données tant que `
                    + `« Factures Sellsy — manquantes sur Monday » reste sur « Exclues ». `
                    + `Aucune recherche ne peut les atteindre d'ici.`);
                action = { label: `Inclure les factures Sellsy manquantes`, fn: () => {
                    f.inclureSellsyManquantes = true;
                    recalculer({ conserverPeriode: true });
                } };
            } else if (dansHorsPerimetre > 0) {
                parts.push(`${U.nombre(dansHorsPerimetre)} lignes de l'export Sellsy portent ce nom, `
                    + `mais hors du périmètre attendu de l'export : elles ne sont reprises nulle part. `
                    + `Le détail est dans l'onglet Contrôle Sellsy.`);
                action = { label: 'Ouvrir le contrôle Sellsy', fn: () => ouvrirOnglet('sellsy') };
            } else {
                parts.push(`Aucune facture ne porte ce nom, ni dans les tableaux Monday chargés, `
                    + `ni dans l'export Sellsy.`);
                const voisins = clientsVoisins(q, toutes, absentes, horsPerimetre);
                if (voisins.length) {
                    parts.push('Clients au nom proche : '
                        + voisins.map(v => `<strong>${U.escapeHtml(v.nom)}</strong> `
                            + `(${U.nombre(v.nb)} factures)`).join(', ')
                        + '. Cliquez pour reprendre la recherche sur le premier.');
                    action = { label: `Chercher « ${voisins[0].nom} »`, fn: () => {
                        f.recherche = voisins[0].nom;
                        const e = $('#search-input'); if (e) e.value = voisins[0].nom;
                        state.ui.page = 1;
                        rendreTout();
                    } };
                } else {
                    parts.push('Aucun nom de client ne s’en approche non plus : il n’est '
                        + 'probablement pas dans les sources chargées.');
                }
            }
            // Même quand le terme a été trouvé ailleurs, le dire s'il existe
            // AUSSI hors du portefeuille : les deux populations sont réelles.
            if (dansPortefeuille > 0 && dansSellsy > 0) {
                parts.push(`${U.nombre(dansSellsy)} autres factures Sellsy portent ce nom sans `
                    + `exister dans Monday ; elles restent hors du portefeuille.`);
            }
        } else {
            sansFiltres = compter(toutNeutre);
            if (!sansFiltres) return null;
            nommerCoupables('');
        }

        if (!parts.length) return null;
        return {
            ton: 'danger',
            titre: recherche
                ? `« ${recherche} » ne ressort nulle part sur ce périmètre`
                : 'Aucune facture sur ce périmètre — tous les chiffres sont à zéro',
            // Tout ce qui vient des données — nom de client, libellé de filtre —
            // est déjà passé par U.escapeHtml dans les phrases ci-dessus.
            html: true,
            texte: parts.join(' '),
            action,
        };
    }

    /**
     * Les noms de clients les plus proches d'un terme introuvable.
     *
     * Comparaison par trigrammes : « stelantis » et « stellantis » partagent
     * l'essentiel de leurs triplets de lettres, là où une comparaison exacte
     * ne dit rien. C'est le seul moyen de distinguer « ce client n'existe
     * pas » de « ce client est enregistré autrement » — et les deux appellent
     * un geste différent.
     */
    function clientsVoisins(q, toutes, absentes, horsPerimetre) {
        const trigrammes = (s) => {
            const t = ' ' + R.norm(s) + ' ';
            const out = new Set();
            for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
            return out;
        };
        const G = trigrammes(q);
        if (!G.size) return [];
        const compte = new Map();
        const ajouter = (nom) => {
            if (!nom || nom === '—') return;
            compte.set(nom, (compte.get(nom) || 0) + 1);
        };
        for (const x of toutes) ajouter(x.client);
        for (const l of absentes) ajouter(l.client);
        for (const l of horsPerimetre) ajouter(l.client);

        return [...compte.entries()]
            .map(([nom, nb]) => {
                const B = trigrammes(nom);
                let commun = 0;
                for (const g of G) if (B.has(g)) commun++;
                return { nom, nb, score: commun / (G.size + B.size - commun) };
            })
            .filter(v => v.score >= 0.25)
            .sort((a, b) => b.score - a.score)
            .slice(0, 5);
    }

    /**
     * Le bandeau du jeu de démonstration.
     *
     * Un message de sept secondes ne suffit pas à dire qu'un portefeuille
     * entier est inventé : il s'efface, et au rechargement il ne revient
     * même pas. On lisait donc des chiffres fictifs en les croyant siens —
     * et c'est le seul défaut d'auditabilité qui porte, non sur un chiffre,
     * mais sur la provenance de tous les autres.
     */
    function majBandeauDemo() {
        const el = $('#bandeau-demo');
        if (!el) return;
        el.hidden = !state.demo;
        if (!state.demo) {
            $$('#brand-version').forEach(v => {
                v.classList.remove('marque-demo');
                if (v.parentElement) v.parentElement.classList.remove('brand-demo');
                v.removeAttribute('title');
                if (v.dataset.versionAvant != null) v.textContent = v.dataset.versionAvant;
            });
            return;
        }
        // ET UNE MARQUE DANS LA BARRE DE NAVIGATION, QUI ELLE RESTE À L'ÉCRAN.
        //
        // Le bandeau est posé en tête du contenu : il défile donc avec lui, et
        // au premier mouvement de molette on ne sait plus à qui appartiennent
        // les chiffres qu'on lit. La barre, elle, est collante. La pastille y
        // remplace le numéro de version tant que le jeu est chargé.
        // La pastille se range SOUS le titre, elle ne se pose pas à côté.
        //
        // « DÉMONSTRATION » fait 113 px là où « v4.0.0 » en faisait 34. Posée en
        // ligne, elle ajoutait 79 px à une barre qui n'avait que 29 px de marge à
        // 1920 : l'écran prenait 50 px de défilement latéral. Sous le titre, elle
        // ne coûte plus un pixel de large — « Suivi Recouvrement » est déjà plus
        // large qu'elle — et reste tout aussi visible.
        $$('#brand-version').forEach(el => {
            if (el.dataset.versionAvant == null) el.dataset.versionAvant = el.textContent;
            el.textContent = 'DÉMONSTRATION';
            el.classList.add('marque-demo');
            el.title = 'Jeu de démonstration — aucune de ces factures n’est réelle';
            if (el.parentElement) el.parentElement.classList.add('brand-demo');
        });

        const t = $('#bandeau-demo-texte');
        if (t) {
            t.innerHTML = `Ces <strong>${U.nombre((state.factures || []).length)} factures sont `
                + `inventées</strong> : elles ne viennent ni de Monday, ni de votre facturation. `
                + `Aucun chiffre de cet écran ne concerne votre portefeuille.`;
        }
    }

    function rendreNoteperimetre(data, v) {
        const el = $('#scope-note');
        if (!el) return;
        const notes = [];

        // L'écran vide a son hôte à lui, tout en haut : sous les tuiles, son
        // explication arrive après les zéros qu'elle explique.
        const vide = diagnosticVide(data);
        ecrireNotes($('#ecran-vide'), vide ? [vide] : []);

        // Avant toute lecture métier : le portefeuille est-il complet ? Un
        // tableau coché mais vide de données rend tous les chiffres faux sans
        // qu'aucun d'eux n'ait l'air anormal — sur un chargement interrompu,
        // seul le premier tableau était arrivé, et le tableau de bord
        // présentait un neuvième du portefeuille comme s'il était entier.
        // UN TABLEAU CHARGÉ À MOITIÉ NE SE VOYAIT PAS.
        //
        // L'écart entre le nombre que Monday annonce et le nombre reçu était
        // calculé, mais seulement dans l'onglet Data Quality. Un tableau
        // arrivé aux trois quarts laissait donc tous les chiffres du tableau
        // de bord porter sur une partie du portefeuille, sans un mot. C'est
        // la définition même d'une alarme : ce que vous lisez est partiel.
        const partiels = (state.boards || []).filter(b => b.actif
            && b.role !== 'technique' && b.role !== 'ignore'
            && !b.erreurChargement
            && b.itemsCount != null && b.charge != null
            && b.charge > 0 && b.charge < b.itemsCount);
        if (partiels.length) {
            const manque = X.sum(partiels, b => b.itemsCount - b.charge);
            const annonce = X.sum(partiels, b => b.itemsCount);
            notes.push({
                ton: 'danger',
                html: true,
                titre: `${U.nombre(manque)} lignes annoncées par Monday ne sont pas arrivées`
                    + ` — tous les chiffres portent sur une partie du portefeuille`,
                texte: partiels.map(b => `<strong>${U.escapeHtml(b.name)}</strong> : `
                        + `${U.nombre(b.charge)} reçues sur ${U.nombre(b.itemsCount)}`).join(' · ')
                    + `. Soit ${U.pourcent(X.pct(manque, annonce), 1)} du total annoncé. `
                    + `L'écart vient presque toujours d'un chargement interrompu — connexion, `
                    + `session expirée, limite d'API. L'API Monday ne dit pas LESQUELLES manquent, `
                    + `seulement combien : le contrôle de facturation, lui, les nomme.`,
                action: { label: 'Recharger les tableaux', fn: () => chargerBoardsActifs() },
            });
        }

        const presents = new Set(state.factures.map(f => f.board));
        const vides = state.boards.filter(b => b.actif && b.role !== 'technique' && b.role !== 'ignore'
            && !presents.has(b.name));
        if (vides.length && state.boards.some(b => presents.has(b.name))) {
            const attendues = X.sum(vides, b => b.itemsCount || 0);
            notes.push({
                ton: 'danger',
                titre: `${U.nombre(vides.length)} tableau${vides.length > 1 ? 'x' : ''} coché${vides.length > 1 ? 's' : ''} `
                    + `mais vide${vides.length > 1 ? 's' : ''} — tous les chiffres portent sur une partie du portefeuille`,
                texte: (attendues ? `${U.nombre(attendues)} factures y sont annoncées par Monday et ne sont pas là. ` : '')
                    + `${vides.map(b => b.name).join(', ')}. Un chargement interrompu — connexion, session `
                    + `expirée, limite d'API — laisse ce genre de trou sans rien afficher d'anormal.`,
                action: { label: 'Recharger les tableaux', fn: () => chargerBoardsActifs() },
            });
        }

        // Le filtre « Étape du circuit » écarte aussi les factures déjà réglées
        // dont l'origine est ailleurs : le tableau des factures payées conserve
        // le groupe d'où venait chaque facture, et une facture réglée qui n'est
        // jamais passée par l'étape retenue sort du périmètre. D'où un « réglé »
        // presque vide et un flux sans encaissements, sans que rien ne le dise.
        const toutesEtapes = R.SOURCES.length;
        const retenues = state.filtres.sources ? state.filtres.sources.size : toutesEtapes;
        if (retenues < toutesEtapes) {
            const complet = X.filtrer(state.factures, {
                ...state.filtres, sources: null,
                masquerTechnique: state.options.masquerTechnique,
            });
            const exclusReglees = complet.filter(f => f.paye).length - data.filter(f => f.paye).length;
            if (exclusReglees > 0) {
                const noms = [...state.filtres.sources]
                    .map(k => (R.SOURCES.find(x => x.key === k) || {}).label || k).join(', ');
                notes.push({
                    ton: 'info',
                    titre: `${U.nombre(exclusReglees)} factures déjà réglées sont exclues par le filtre d'étape`,
                    texte: `Vous ne regardez que « ${noms} ». Une facture réglée reste rattachée à `
                        + `l'étape d'où elle venait : celles passées par une autre étape sortent du `
                        + `périmètre, ce qui vide les indicateurs de règlement et le flux des `
                        + `encaissements. Rallumez les autres étapes pour voir tout ce qui est rentré.`,
                    action: { label: 'Toutes les étapes', fn: () => {
                        state.filtres.sources = new Set(R.SOURCES.map(x => x.key));
                        state.ui.page = 1;
                        rendreTout();
                    } },
                });
            }
        }

        // Elles ne sont plus dans `data` — elles ont quitté le portefeuille —
        // mais elles ne doivent pas disparaître sans un mot : c'est du chiffre
        // d'affaires annulé, pas du chiffre d'affaires encaissé.
        const annulees = state.factures.filter(f => f.etat === 'Annulée par avoir');
        if (annulees.length) {
            notes.push({
                ton: 'info',
                titre: `${U.nombre(annulees.length)} factures annulées par avoir, hors portefeuille`,
                texte: `${U.euros(X.sum(annulees, f => f.montant))} de factures que le grand livre solde `
                    + `par un avoir : la créance a disparu sans qu'un euro rentre. Elles ne sont ni à `
                    + `relancer ni encaissées, donc elles ne comptent ni dans l'encours, ni dans les `
                    + `taux de recouvrement, ni dans la balance âgée.`,
                action: { label: 'Voir ces factures', fn: () => {
                    state.filtres.etats = new Set(['Annulée par avoir']);
                    state.ui.page = 1;
                    ouvrirOnglet('factures');
                } },
            });
        }

        // Le filtre d'état rend certaines tuiles tautologiques : avec « En
        // retard » seul, « Encaissé » vaut nécessairement zéro et « % en
        // recouvrement » nécessairement cent. Le dire, plutôt que de laisser
        // lire un portefeuille entièrement impayé là où il ne s'agit que d'une
        // vue filtrée.
        const etatsFiltres = state.filtres.etats;
        if (etatsFiltres && etatsFiltres.size) {
            const REGLES = ['Payée', 'Payée en retard'];
            const NON_ECHUES = ['Non échue'];
            const sansRegle = REGLES.every(e => !etatsFiltres.has(e));
            const sansNonEchue = NON_ECHUES.every(e => !etatsFiltres.has(e));
            if (sansRegle || sansNonEchue) {
                const complet = X.filtrer(state.factures, {
                    ...state.filtres, etats: null,
                    masquerTechnique: state.options.masquerTechnique,
                });
                const cachees = complet.length - data.length;
                const reglees = complet.filter(f => f.paye).length;
                const nonEchues = complet.filter(f => f.etat === 'Non échue').length;
                const noms = [...etatsFiltres].join(', ');
                notes.push({
                    ton: 'info',
                    titre: `Vous ne regardez que « ${noms} » — ${U.nombre(cachees)} factures sont hors de cette vue`,
                    texte: `Le périmètre complet en compte ${U.nombre(complet.length)}, dont `
                        + `${U.nombre(reglees)} réglées et ${U.nombre(nonEchues)} pas encore échues. `
                        + (sansRegle ? `Aucune facture réglée ne passe ce filtre : « Encaissé » vaut donc `
                            + `nécessairement zéro et « % en recouvrement » cent pour cent — ce n'est pas `
                            + `un constat, c'est le filtre. ` : '')
                        + (sansNonEchue ? `Les factures pas encore échues en sont exclues aussi : le nombre `
                            + `d'impayés affiché est celui des seules créances déjà exigibles. ` : '')
                        + `Retirez le filtre d'état pour voir le portefeuille entier.`,
                    action: { label: 'Tous les états', fn: () => {
                        state.filtres.etats = null;
                        state.ui.page = 1;
                        rendreTout();
                    } },
                });
            }
        }

        // LA BANNIÈRE ADV A QUITTÉ LE PREMIER COUP D'ŒIL.
        //
        // Elle énonçait un fait de portefeuille, vrai en permanence, qui
        // n'invalide aucun chiffre affiché : sa place n'est pas au-dessus de
        // tout. Elle est devenue la carte « Où en est le retard de … », qui
        // ne s'écrit qu'une fois entrée dans un dispositif — et qui dit en
        // plus où se trouve le reste du retard, pas seulement la part ADV.

        const opcoRetard = data.filter(f => f.etat === 'En retard' && (f.role === 'opco' || f.financement === 'OPCO'));
        if (opcoRetard.length) {
            notes.push({
                ton: 'info',
                titre: `${U.nombre(opcoRetard.length)} factures OPCO en retard`,
                texte: `${U.euros(X.sum(opcoRetard, x => x.montant))} de factures. Pas de recouvrement OPCO : suivi du retard uniquement — décochez « OPCO » pour les exclure des indicateurs.`,
                // Un jeu de sources vide vaut « aucun filtre » : retirer la
                // dernière source affichait tout le portefeuille au lieu d'en
                // retirer les OPCO. On nomme alors explicitement les autres.
                action: { label: 'Exclure les OPCO', fn: () => {
                    const s = state.filtres.sources;
                    s.delete('opco');
                    if (!s.size) state.filtres.sources = new Set(
                        R.SOURCES.map(x => x.key).filter(k => k !== 'opco'));
                    state.ui.page = 1;
                    rendreTout();
                } },
            });
        }

        if (v.nbSansEcheance) {
            notes.push({
                ton: 'danger',
                titre: `${U.nombre(v.nbSansEcheance)} factures sans échéance calculable`,
                texte: `${U.euros(v.eurosSansEcheance)} exclus des taux de recouvrement, faute de date de facture ou de fin de formation.`,
                action: { label: 'Voir le détail', fn: () => ouvrirOnglet('quality') },
            });
        }

        ecrireNotes(el, notes);
    }

    /**
     * Écrit une liste de bannières dans un hôte.
     *
     * Une bannière peut porter de la mise en forme, à condition d'avoir
     * échappé elle-même ce qui vient des données : c'est ce que son drapeau
     * html déclare. Sans lui, tout est échappé.
     */
    function ecrireNotes(el, notes) {
        if (!el) return;
        if (!notes.length) { el.innerHTML = ''; el.classList.add('hidden'); return; }
        el.classList.remove('hidden');
        el.innerHTML = notes.map((n, i) => `
            <div class="note note-${n.ton}">
                <div class="note-body">
                    <strong>${U.escapeHtml(n.titre)}</strong>
                    <span>${n.html ? n.texte : U.escapeHtml(n.texte)}</span>
                </div>
                ${n.action ? `<button class="btn btn-ghost btn-sm" data-note="${i}">${U.escapeHtml(n.action.label)}</button>` : ''}
            </div>`).join('');
        $$('[data-note]', el).forEach(b => b.addEventListener('click', () => notes[+b.dataset.note].action.fn()));
    }

    // ── Répartition des montants (arbre dépliable) ──

    /** Dimensions disponibles pour l'arbre de répartition. */
    const DIMENSIONS = {
        perimetre:   { key: 'perimetre',   titre: 'Périmètre',   fn: f => f.perimetre || '—' },
        financement: { key: 'financement', titre: 'Financement', fn: f => f.financement || 'INCONNU',
                       labelFn: k => R.getRule(k, state.rules).label },
        board:       { key: 'board',       titre: 'Tableau',     fn: f => f.board || '—' },
        groupe:      { key: 'groupe',      titre: 'Groupe',      fn: f => f.groupe || f.groupeOrigine || '—' },
        mois:        { key: 'mois',        titre: 'Mois',        fn: f => f.moisEcheance || '—',
                       labelFn: k => (k === '—' ? 'Échéance inconnue' : U.moisLabel(k)) },
        client:      { key: 'client',      titre: 'Client',      fn: f => f.client || '—' },
        proprietaire:{ key: 'proprietaire', titre: 'Propriétaire', fn: f => f.proprietaire || '—' },
        // « Étape » ne se lit pas dans le groupe Monday mais dans la colonne
        // « Qualification recouvrement avec basculement », que l'équipe
        // renseigne dossier par dossier. Le groupe reste disponible sous sa
        // propre dimension : les deux ne disent pas la même chose.
        etape:       { key: 'etape',       titre: 'Qualification recouvrement',
                       fn: f => f.qualifBascule || f.qualifRecouvrement || '(non qualifiée)' },
    };

    function rendreRepartition(data) {
        const el = $('#repartition-table');
        if (!el) return;

        const dims = state.ui.repartitionDims.split(',').map(k => DIMENSIONS[k]).filter(Boolean);
        const arbre = X.repartitionMontants(data, dims);
        const totalGeneral = X.agreger(data);

        // « Comment ça se fait, aucun % hors recouvrement ? »
        //
        // Parce que la vue ne contient que des factures en retard : le partage
        // est alors vrai mais vide de sens — 100 % d'un côté, rien de l'autre,
        // par construction du filtre et non par état du portefeuille. Le dire
        // vaut mieux que laisser chercher.
        const noteRep = $('#repartition-note');
        if (noteRep) {
            const seulEnRetard = totalGeneral.nb && !totalGeneral.nbHorsRecouvrement;
            const seulHors = totalGeneral.nb && !totalGeneral.nbEnRecouvrement;
            noteRep.innerHTML = seulEnRetard
                ? '<strong>Un filtre ne laisse que des factures en retard :</strong> le partage affiche '
                  + '100 % de ce côté par construction, et rien en face. Retirez le filtre d’état pour '
                  + 'retrouver les deux colonnes.'
                : seulHors
                    ? '<strong>Un filtre écarte toutes les factures en retard :</strong> la colonne '
                      + '« échu et impayé » est vide par construction.'
                    : '';
        }

        // Aplatit l'arbre en lignes, en respectant les nœuds dépliés
        const lignes = [];
        (function parcourir(noeuds, niveau) {
            for (const n of noeuds) {
                const ouvert = state.ui.repartitionOuverts.has(n.chemin);
                lignes.push({ ...n, niveau, ouvert, feuille: !n.enfants.length });
                if (ouvert && n.enfants.length) parcourir(n.enfants, niveau + 1);
            }
        })(arbre, 0);

        const maxTotal = Math.max(1, ...arbre.map(n => n.total));

        const detailHors = n => `Réglé ${U.euros(n.eurRegle)} (${U.nombre(n.nbRegle)}) · `
            + `Non échu ${U.euros(n.eurNonEchu)} (${U.nombre(n.nbNonEchu)})`
            + (n.eurSansEcheance ? ` · Échéance inconnue ${U.euros(n.eurSansEcheance)} (${U.nombre(n.nbSansEcheance)})` : '');

        const cols = [
            {
                key: 'label', label: dims.map(d => d.titre).join(' › '), sortable: false,
                format: (v, r) => {
                    const fleche = r.feuille
                        ? '<span class="tree-spacer"></span>'
                        : `<button class="tree-toggle" data-chemin="${U.escapeHtml(r.chemin)}" title="${r.ouvert ? 'Replier' : 'Déplier'}">${r.ouvert ? '▾' : '▸'}</button>`;
                    return `<span class="tree-cell tree-n${r.niveau}">${fleche}`
                        + `<span class="tree-label" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span></span>`;
                },
            },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
            {
                key: 'total', label: 'Montant total', align: 'right',
                format: (v, r) => `${U.euros(v)} ${U.barre(v, maxTotal, 'rgba(99,102,241,0.5)')}`,
            },
            {
                key: 'eurHorsRecouvrement', label: 'Pas en retard', align: 'right',
                title: 'Réglé, non échu, ou échéance non calculable — passez la souris pour le détail',
                format: (v, r) => `<span title="${U.escapeHtml(detailHors(r))}">${U.euros(v)}<span class="cell-mini">${U.nombre(r.nbHorsRecouvrement)} fact.</span></span>`,
            },
            {
                key: 'eurEnRecouvrement', label: 'Échu et impayé', align: 'right',
                title: 'Échues à la date d’arrêté et toujours pas encaissées',
                format: (v, r) => v
                    ? `<span class="cell-danger" title="Reste dû : ${U.euros(r.encoursEnRecouvrement)}">${U.euros(v)}<span class="cell-mini">${U.nombre(r.nbEnRecouvrement)} fact.</span></span>`
                    : '<span class="ag-zero">—</span>',
            },
            {
                key: 'tauxEur', label: '% échu impayé', align: 'right',
                format: (v, r) => `<span class="taux-cell">${U.pourcent(v, 1)}${U.barre(v, 100, U.couleurs.retard)}</span>`,
            },
            { key: 'retardMoyen', label: 'Retard moyen', align: 'right', format: U.jours },
        ];

        const total = {
            label: '<strong>Total général</strong>',
            nb: U.nombre(totalGeneral.nb),
            total: U.euros(totalGeneral.total),
            eurHorsRecouvrement: U.euros(totalGeneral.eurHorsRecouvrement),
            eurEnRecouvrement: U.euros(totalGeneral.eurEnRecouvrement),
            tauxEur: U.pourcent(totalGeneral.tauxEur, 1),
            retardMoyen: U.jours(totalGeneral.retardMoyen),
        };

        el.innerHTML = U.table(cols, lignes, {
            vide: 'Aucune facture sur ce périmètre.', total, onRowClick: true,
            rowClass: r => 'tree-row tree-row-n' + r.niveau,
        });

        // Le clic sur la flèche déplie ; le clic sur la ligne ouvre les factures.
        $$('.tree-toggle', el).forEach(btn => btn.addEventListener('click', ev => {
            ev.stopPropagation();
            const c = btn.dataset.chemin;
            const set = state.ui.repartitionOuverts;
            if (set.has(c)) set.delete(c); else set.add(c);
            rendreRepartition(facturesFiltrees());
        }));

        U.bindTable(el, lignes, { onRowClick: n => appliquerFiltreNoeud(n) });
    }

    /** Traduit un nœud de l'arbre en filtres, puis bascule sur les factures. */
    function appliquerFiltreNoeud(noeud) {
        const f = state.filtres;
        // Le chemin porte toutes les dimensions du nœud et de ses parents
        for (const segment of noeud.chemin.split('›')) {
            const i = segment.indexOf(':');
            const dim = segment.slice(0, i), cle = segment.slice(i + 1);
            switch (dim) {
                case 'perimetre':   f.perimetre = cle; break;
                case 'financement': f.financements = new Set([cle]); break;
                case 'board':       f.boards = new Set([cle]); break;
                case 'client':      f.client = cle; break;
                case 'mois':        if (cle !== '—') { f.mois = new Set([cle]); rendreBoutonsMois(); } break;
                case 'etape':       f.etapes = new Set([cle]); break;
                case 'groupe':      f.recherche = cle; $('#search-input').value = cle; break;
            }
        }
        majSegments();
        state.ui.page = 1;
        ouvrirOnglet('factures');
    }

    /**
     * Ne garder que la fin d'une série mensuelle.
     *
     * L'historique remonte à décembre 2021, mais les trois premières années ne
     * portent presque rien : cinquante-sept colonnes dont la moitié est vide
     * écrasent la période qui compte et rendent l'axe illisible. La fenêtre est
     * réglable au-dessus de chaque graphique, et « Tout » reste disponible.
     */
    function derniersMois(rows) {
        const n = state.ui.fenetreMois;
        if (!n || rows.length <= n) return rows;
        return rows.slice(rows.length - n);
    }

    /**
     * Actes repliables du tableau de bord.
     *
     * Le classement en quatre temps avait remis les blocs dans le bon ordre,
     * sans rien retirer : sept écrans de défilement, dont deux pour les
     * tendances de fond — la partie la moins consultée occupait la plus grande
     * place. Les deux derniers actes s'ouvrent donc à la demande, et le choix
     * est mémorisé. Rien n'est perdu, la page s'ouvre courte.
     */
    /**
     * L'état d'ouverture des actes, lu au moment où l'on en a besoin.
     *
     * Surtout pas capturé : brancherActes tourne avant que les réglages ne
     * soient relus du disque, et la relecture remplace l'objet. Une référence
     * prise trop tôt devient orpheline — les clics y écrivent, la sauvegarde
     * sérialise l'autre, et le choix n'est ni enregistré ni retrouvé.
     */
    function etatsActes() {
        // Le tableau de bord a été réécrit en quatre actes : un repli mémorisé
        // portait sur un découpage qui n'existe plus. Les valeurs par défaut
        // sont donc reposées une fois, et seulement une.
        if (state.options.acteRecit !== 4) {
            state.options.acteRecit = 4;
            state.options.actesOuverts = { 1: true, 2: true, 3: true, 4: false };
        }
        return state.options.actesOuverts || (state.options.actesOuverts = {});
    }

    /** Porte l'état enregistré à l'écran. Appelé aussi après la relecture. */
    function appliquerActes() {
        const etats = etatsActes();
        $$('[data-acte-toggle]').forEach(btn => {
            const num = btn.dataset.acteToggle;
            const corps = $(`[data-acte-corps="${num}"]`);
            if (!corps || etats[num] == null) return;
            const ouvert = !!etats[num];
            corps.hidden = !ouvert;
            btn.textContent = ouvert ? 'Replier' : 'Déplier';
            btn.setAttribute('aria-expanded', ouvert ? 'true' : 'false');
        });
    }

    function brancherActes() {
        appliquerActes();
        $$('[data-acte-toggle]').forEach(btn => {
            const num = btn.dataset.acteToggle;
            const corps = $(`[data-acte-corps="${num}"]`);
            if (!corps) return;

            btn.addEventListener('click', () => {
                const ouvert = corps.hidden;
                corps.hidden = !ouvert;
                btn.textContent = ouvert ? 'Replier' : 'Déplier';
                btn.setAttribute('aria-expanded', ouvert ? 'true' : 'false');
                etatsActes()[num] = ouvert;
                sauverReglages();
                // Les graphiques d'un acte replié n'ont pas de taille : ils se
                // dessinent de travers si on ne les redessine pas à l'ouverture.
                if (ouvert) rendreTout();
            });
        });
    }

    /**
     * Redessiner après un clic sur un graphique.
     *
     * Chart.js poursuit son traitement d'événement après avoir appelé le
     * gestionnaire : détruire la toile dans la foulée le laisse travailler sur
     * un objet disparu (« Cannot read properties of undefined »). On lui rend
     * la main avant de reconstruire.
     */
    function rendreApresClic(action) {
        setTimeout(() => { if (action) action(); rendreTout(); }, 0);
    }

    /** Sélecteur de fenêtre, partagé par les graphiques mensuels. */
    function brancherFenetreMois() {
        $$('[data-fenetre]').forEach(b => {
            b.classList.toggle('active', String(state.ui.fenetreMois || '') === b.dataset.fenetre);
            b.addEventListener('click', () => {
                state.ui.fenetreMois = b.dataset.fenetre ? +b.dataset.fenetre : null;
                rendreTout();
            });
        });
    }

    function rendreChartMois(toutesLesLignes) {
        // Un seul axe : les deux courbes de pourcentage vivaient sur un second
        // axe à droite, dont l'alignement avec les barres était arbitraire. Le
        // taux se lit désormais sur la courbe dédiée par catégorie, et ce
        // graphique ne répond plus qu'à une question : que sont devenues les
        // factures échues de chaque mois ?
        const rows = derniersMois(toutesLesLignes);
        const eur = state.ui.uniteMois === 'euros';
        const labels = rows.map(r => U.moisLabel(r.mois, true));
        const fmt = eur ? U.eurosCourt : U.nombre;

        const jeu = (label, cle, couleur) => ({
            label, backgroundColor: couleur, borderRadius: 3, stack: 'a',
            data: rows.map(r => r[(eur ? 'eur' : 'nb') + cle]),
            yAxisID: 'y',
        });

        U.chart('chart-mois', {
            type: 'bar',
            data: {
                labels,
                datasets: [
                    jeu('Payée à temps', 'PayeeATemps', U.couleurs.paye),
                    jeu('Payée en retard', 'PayeeRetard', U.couleurs.payeRetard),
                    jeu('En retard (impayée)', 'EnRetard', U.couleurs.retard),
                    jeu('Non échue', 'NonEchue', U.couleurs.nonEchue),
                    jeu('Échéance inconnue', 'SansEcheance', U.couleurs.inconnu),
                ],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { stacked: true, grid: { display: false } },
                    y: { stacked: true, grid: U.grille, ticks: { callback: v => fmt(v) } },
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: ctx => `${ctx.dataset.label} : `
                                + (eur ? U.euros(ctx.parsed.y) : U.nombre(ctx.parsed.y) + ' factures'),
                            afterBody: items => {
                                const r = rows[items[0].dataIndex];
                                if (!r) return '';
                                return ['', `${U.pourcent(eur ? r.tauxEur : r.tauxNb)} en retard`,
                                    `Retard moyen : ${U.jours(r.retardMoyen)}`];
                            },
                        },
                    },
                },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const mk = rows[els[0].index].mois;
                    state.filtres.mois = new Set([mk]);
                    state.ui.page = 1;
                    rendreBoutonsMois();
                    rendreApresClic();
                },
            },
        });
    }

    /**
     * Flux mensuel : barres entrées / sorties de part et d'autre de zéro,
     * courbe du stock impayé à la fin de chaque mois. C'est le pendant du
     * « solde cumulé » de Suivi Cash : gagne-t-on ou perd-on du terrain ?
     */
    function rendreChartFlux(data) {
        const eur = state.ui.fluxUnite === 'euros';
        const toutes = X.fluxRecouvrement(data, state.moisDispo, state.filtres.dateRef);
        if (!toutes.length) { U.chart('chart-flux', videConfig('Aucun mois exploitable')); return; }
        // La courbe de stock vivait sur un second axe, à une échelle six fois
        // supérieure à celle des barres : l'alignement des deux était arbitraire
        // et suggérait des rapprochements que les chiffres ne disent pas. Le
        // stock se lit sur le KPI « Montant en retard » et dans la balance âgée ;
        // ce graphique ne répond plus qu'à une question : ce mois-ci, ai-je
        // gagné ou perdu du terrain ?
        const rows = derniersMois(toutes);

        const champ = (base) => eur ? 'eur' + base : 'nb' + base;
        const fmt = eur ? U.eurosCourt : U.nombre;

        U.chart('chart-flux', {
            type: 'bar',
            data: {
                labels: rows.map(r => U.moisLabel(r.mois, true)),
                datasets: [
                    {
                        label: 'Tombées en retard (au-dessus de zéro)', order: 2,
                        data: rows.map(r => r[champ('Entrees')]),
                        backgroundColor: 'rgba(239, 68, 68, 0.75)', borderRadius: 3,
                    },
                    {
                        label: 'Rentrées, encaissées (en dessous)', order: 2,
                        data: rows.map(r => -r[champ('Sorties')]),
                        backgroundColor: 'rgba(132, 204, 22, 0.75)', borderRadius: 3,
                    },
                ],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { grid: { display: false } },
                    // Les valeurs sous zéro s'affichent sans signe — une sortie
                    // n'est pas une perte — mais l'axe semblait alors remonter
                    // après zéro. La direction est donc portée par la LÉGENDE :
                    // un titre d'axe vertical serait tourné de quatre-vingt-dix
                    // degrés, donc illisible là où il faut qu'on le lise.
                    y: { grid: U.grille, ticks: { callback: v => fmt(Math.abs(v)) } },
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: ctx => `${ctx.dataset.label} : ${fmt(Math.abs(ctx.parsed.y))}`,
                            afterBody: items => {
                                const r = rows[items[0].dataIndex];
                                if (!r) return '';
                                const v = eur ? r.variation : r.nbEntrees - r.nbSorties;
                                return ['', v > 0
                                    ? `Le retard a augmenté de ${fmt(v)} ce mois-ci`
                                    : `Le retard a reculé de ${fmt(-v)} ce mois-ci`,
                                    `Montant en retard à fin de mois : ${fmt(r[champ('Stock')])}`];
                            },
                        },
                    },
                },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    state.filtres.mois = new Set([rows[els[0].index].mois]);
                    state.ui.page = 1;
                    rendreBoutonsMois();
                    rendreApresClic();
                },
            },
        });
    }

    /**
     * Le retard des factures impayées, moyen et médian.
     *
     * Une troisième courbe, l'écart au règlement, y figurait : elle porte sur
     * une autre population — les factures encaissées dans le mois — et sautait
     * de vingt à quatre cents jours d'un mois à l'autre selon les quelques
     * vieilles créances soldées. Trois lectures sur un même axe pour deux
     * populations différentes, c'était la confusion assurée ; elle est retirée,
     * le KPI « Retard moyen au paiement » la donne déjà.
     */
    /**
     * Ce qui fait monter les courbes d'historique sans que rien ne se dégrade.
     *
     * Le stock impayé de chaque fin de mois se reconstitue à partir du
     * portefeuille d'aujourd'hui : une facture y figure si elle était échue à
     * cette date et pas encore réglée à cette date. Encore faut-il savoir
     * QUAND elle a été réglée. Une facture marquée payée mais sans date de
     * règlement ne peut pas sortir du stock : elle y reste à toutes les fins
     * de mois suivantes et vieillit d'un jour par jour. Le retard moyen monte
     * alors mécaniquement, et le DSO avec lui, sans qu'un seul règlement ait
     * pris du retard.
     *
     * Le nombre est donc affiché sous les deux courbes, quand il n'est pas
     * nul : c'est la seule façon de savoir si l'on regarde une dégradation ou
     * un trou de saisie.
     */
    function noteHistoriqueIncomplet(data) {
        const sansDate = (data || []).filter(f => f.paye === true && !f.datePaiementEffective
            && f.dateEcheance);
        if (!sansDate.length) return '';
        const euros = X.sum(sansDate, f => f.montant || 0);
        return `<strong>Attention à la lecture :</strong> ${U.nombre(sansDate.length)} factures `
            + `(${U.euros(euros)}) sont marquées payées sans date de règlement. `
            + 'Faute de savoir quand elles sont rentrées, elles comptent comme impayées à '
            + 'chaque fin de mois et vieillissent d’un jour par jour : elles font monter '
            + 'cette courbe sans qu’aucun règlement n’ait pris de retard. '
            + 'Renseigner la date d’encaissement sur ces factures redresse la courbe.';
    }

    function rendreChartRetardEvolution(data) {
        const note = $('#retard-evolution-note');
        if (note) note.innerHTML = noteHistoriqueIncomplet(data);
        const toutes = X.fluxRecouvrement(data, state.moisDispo, state.filtres.dateRef);
        if (!toutes.length) { U.chart('chart-retard-evolution', videConfig('Aucun mois exploitable')); return; }
        const rows = derniersMois(toutes);

        const ligne = (label, cle, couleur, dash) => ({
            label,
            data: rows.map(r => r[cle]),
            borderColor: couleur,
            backgroundColor: couleur,
            borderWidth: 2.5,
            borderDash: dash || [],
            tension: 0.3,
            pointRadius: 2,
            pointHoverRadius: 5,
            spanGaps: true,
        });

        U.chart('chart-retard-evolution', {
            type: 'line',
            data: {
                labels: rows.map(r => U.moisLabel(r.mois, true)),
                datasets: [
                    ligne('Retard moyen', 'retardMoyenStock', U.couleurs.retard),
                    ligne('Retard médian', 'retardMedianStock', U.couleurs.payeRetard, [5, 4]),
                ],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { grid: { display: false } },
                    y: { grid: U.grille, ticks: { callback: v => v + ' j' } },
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: ctx => `${ctx.dataset.label} : ${ctx.parsed.y == null ? '—' : U.jours(ctx.parsed.y)}`,
                            afterBody: items => {
                                const r = rows[items[0].dataIndex];
                                return r ? ['', `${U.nombre(r.nbStock)} factures impayées · ${U.eurosCourt(r.eurStock)}`] : '';
                            },
                        },
                    },
                },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    state.filtres.mois = new Set([rows[els[0].index].mois]);
                    state.ui.page = 1;
                    rendreBoutonsMois();
                    rendreApresClic();
                },
            },
        });
    }


    const treemapPalette = [
        '#1e2a5e', '#2a3a80', '#3b4fa0', '#4f62b8', '#6474cc', '#7c8ae0',
        '#D9532E', '#A86A06', '#1D7F55', '#2B5DB8', '#7B4DB3', '#0E6F9E',
        '#A33C86', '#0A8F82', '#B8352A', '#C2410C', '#2B5DB8', '#A33C86',
    ];

    function rendreTreemap(data) {
        const dim = DIMENSIONS[state.ui.treemapDim] || DIMENSIONS.financement;
        const enRetard = data.filter(f => f.etat === 'En retard');
        const groupes = X.parDimension(enRetard, dim.fn, dim.labelFn, f => f.montant).slice(0, 24);

        // UNE CARTE QUI DIT SUR QUOI ELLE PORTE.
        //
        // Posée sous « Le détail de la bad debt », elle se lisait comme un
        // détail de celle-ci : « je veux que cela soit aussi pas pour la bad
        // debt mais aussi tt les factures en recouvrement », 27/10/2026. Elle
        // portait déjà tout le retard — la bad debt n'en fait qu'une part —
        // mais rien dans la carte ne le disait. Elle l'écrit maintenant, avec
        // la part que la bad debt y occupe : la question ne se repose pas.
        const assiette = $('#treemap-assiette');
        if (assiette) {
            const S = seuilBadDebt();
            const vieilles = enRetard.filter(f => f.retardJours != null && f.retardJours > S);
            const eurRetard = X.sum(enRetard, f => f.montant);
            const eurVieilles = X.sum(vieilles, f => f.montant);
            assiette.innerHTML = enRetard.length
                ? `<strong>Toutes les factures en retard</strong> à la date d'arrêté : `
                  + `${U.nombre(enRetard.length)} factures, ${U.euros(eurRetard)}. `
                  + `Ce qui attend depuis plus de ${U.jours(S)} en représente `
                  + `${U.pourcent(X.pct(eurVieilles, eurRetard), 0)} — `
                  + `${U.nombre(vieilles.length)} factures, ${U.euros(eurVieilles)}.`
                : '';
        }

        if (!groupes.length) { U.chart('chart-treemap', videConfig('Aucune facture en retard')); return; }

        const total = X.sum(groupes, g => g.valeur);
        const couleurs = {};
        groupes.forEach((g, i) => { couleurs[g.label] = treemapPalette[i % treemapPalette.length]; });

        const config = {
            type: 'treemap',
            data: {
                datasets: [{
                    tree: groupes.map(g => ({ label: g.label, value: g.valeur, nb: g.nb, retard: g.retardMoyen })),
                    key: 'value',
                    groups: ['label'],
                    backgroundColor: c => (c.raw && c.raw._data) ? (couleurs[c.raw._data.label] || '#2B5DB8') : 'transparent',
                    borderColor: '#1E1C1A',
                    borderWidth: 3,
                    spacing: 2,
                    labels: {
                        display: true, align: 'center', position: 'middle', overflow: 'fit',
                        color: '#ffffff', font: { size: 12, weight: '700', family: 'Inter' },
                        formatter: c => {
                            const d = c.raw && c.raw._data;
                            if (!d) return '';
                            const part = total > 0 ? (c.raw.v / total) * 100 : 0;
                            return [d.label, U.eurosCourt(c.raw.v), U.pourcent(part, 1)];
                        },
                    },
                }],
            },
            options: {
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            title: items => (items[0] && items[0].raw._data && items[0].raw._data.label) || '',
                            label: item => {
                                const d = item.raw._data;
                                const part = total > 0 ? (item.raw.v / total) * 100 : 0;
                                const lignes = [`${U.euros(item.raw.v)} (${U.pourcent(part, 1)})`];
                                // `groups: ['label']` fait reconstruire l'objet par
                                // le greffon : _data ne porte plus que la clé de
                                // regroupement, et nb comme retard y étaient perdus.
                                // On les reprend donc à la source.
                                const g = groupes.find(x => x.label === (d && d.label));
                                if (g) {
                                    lignes.push(`${U.nombre(g.nb)} factures`
                                        + (g.retardMoyen != null
                                            ? ` · retard moyen ${U.jours(g.retardMoyen)}` : ''));
                                }
                                return lignes;
                            },
                        },
                    },
                },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const ctx = els[0].element.$context;
                    const label = ctx && ctx.raw && ctx.raw._data && ctx.raw._data.label;
                    if (!label) return;
                    const g = groupes.find(x => x.label === label);
                    if (!g) return;
                    // Sur la dimension financement, le clic ouvre le détail du
                    // dispositif — tableau, puis groupe, puis qualification. Le
                    // filtre reste accessible, dans le pied de la fenêtre.
                    if (state.ui.treemapDim === 'financement') { montrerDetailFinancement(g.cle); return; }
                    filtrerParDimension(state.ui.treemapDim, g.cle);
                },
            },
        };

        // Repli en barres horizontales si le plugin treemap n'est pas chargé.
        try {
            U.chart('chart-treemap', config);
        } catch (e) {
            console.warn('[Recouvrement] Treemap indisponible, repli en barres', e);
            U.chart('chart-treemap', {
                type: 'bar',
                data: {
                    labels: groupes.map(g => g.label),
                    datasets: [{
                        data: groupes.map(g => g.valeur),
                        backgroundColor: groupes.map((_, i) => treemapPalette[i % treemapPalette.length]),
                        borderRadius: 4,
                    }],
                },
                options: {
                    indexAxis: 'y',
                    scales: { x: { grid: U.grille, ticks: { callback: v => U.eurosCourt(v) } }, y: { grid: { display: false } } },
                    plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => U.euros(c.parsed.x) } } },
                },
            });
        }
    }

    /** Pose le filtre correspondant à une dimension puis rafraîchit. */

    /**
     * Les créances anciennes finissent-elles par rentrer ?
     *
     * Le graphique juxtaposait deux séries que rien ne rend comparables :
     * l'une porte sur des factures encore dues, dont le retard court toujours,
     * l'autre sur des factures réglées, dont le retard est définitif. Deux
     * hauteurs côte à côte, deux significations, aucune lecture possible.
     *
     * La question tient en une phrase — parmi les factures ayant atteint tel
     * niveau d'ancienneté, quelle part a fini par rentrer ? — donc en une seule
     * série : la composition de chaque tranche, ramenée à cent pour cent.
     */
    function rendreChartHistoRetards(data) {
        const eur = state.ui.histoUnite === 'euros';
        const rows = X.histogrammeRetards(data);
        const total = X.sum(rows, r => (eur ? r.eurImpayees + r.eurPayees : r.nbImpayees + r.nbPayees));
        if (!total) { U.chart('chart-histo-retards', videConfig('Aucun retard sur ce périmètre')); return; }

        const val = (r, quoi) => eur ? r['eur' + quoi] : r['nb' + quoi];
        const somme = r => val(r, 'Impayees') + val(r, 'Payees');
        const part = (r, quoi) => somme(r) ? (val(r, quoi) / somme(r)) * 100 : 0;

        U.chart('chart-histo-retards', {
            type: 'bar',
            data: {
                labels: rows.map(r => r.label),
                datasets: [
                    {
                        label: 'A fini par rentrer',
                        data: rows.map(r => part(r, 'Payees')),
                        backgroundColor: U.couleurs.paye, borderRadius: 3, stack: 'a',
                    },
                    {
                        label: 'Toujours dû',
                        data: rows.map(r => part(r, 'Impayees')),
                        backgroundColor: U.couleurs.retard, borderRadius: 3, stack: 'a',
                    },
                ],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { stacked: true, grid: { display: false },
                         title: { display: true, text: "Retard atteint par la facture" } },
                    y: { stacked: true, min: 0, max: 100, grid: U.grille,
                         ticks: { callback: v => v + ' %' } },
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: ctx => {
                                const r = rows[ctx.dataIndex];
                                const quoi = ctx.datasetIndex === 0 ? 'Payees' : 'Impayees';
                                return `${ctx.dataset.label} : ${U.pourcent(part(r, quoi), 0)}`
                                    + ` — ${eur ? U.euros(val(r, quoi)) : U.nombre(val(r, quoi)) + ' factures'}`;
                            },
                            afterBody: items => {
                                const r = rows[items[0].dataIndex];
                                if (!r) return '';
                                return ['',
                                    `${eur ? U.euros(somme(r)) : U.nombre(somme(r)) + ' factures'} ont atteint ce retard`,
                                    `soit ${U.pourcent((somme(r) / total) * 100, 0)} de l'ensemble des retards`,
                                    '', 'Cliquez pour ouvrir cette tranche'];
                            },
                        },
                    },
                },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const t = rows[els[0].index];
                    state.filtres.retardMin = t.min;
                    state.filtres.retardMax = t.max;
                    state.ui.page = 1;
                    rendreApresClic(() => ouvrirOnglet('factures'));
                },
            },
        });
    }

    /** Pose le filtre correspondant à une dimension puis rafraîchit. */
    function filtrerParDimension(dim, cle) {
        const f = state.filtres;
        switch (dim) {
            case 'financement': f.financements = new Set([cle]); break;
            case 'client':      f.client = cle; break;
            case 'board':       f.boards = new Set([cle]); break;
            case 'perimetre':   f.perimetre = cle; majSegments(); break;
            case 'etape':       f.etapes = new Set([cle]); break;
            case 'groupe':
            case 'proprietaire':
                f.recherche = cle; $('#search-input').value = cle; break;
            default: return;
        }
        state.ui.page = 1;
        rendreTout();
    }

    // ══════════════════════════════════════════════
    //  LE DÉTAIL D'UN FINANCEMENT
    // ══════════════════════════════════════════════

    /**
     * Où se loge le retard d'un dispositif : tableau, puis groupe, puis
     * qualification.
     *
     * « lorsque l'on clique sur un des financements cela doit nous amener à
     *   une page avec le % de ce financement en retard par tableau, puis par
     *   groupe […] puis les groupes sont des fois qualifiés avec une
     *   qualification », 26/10/2026.
     *
     * Trois étages, toujours dans le même sens. Un dispositif se partage entre
     * les tableaux Monday ; un tableau entre ses groupes ; un groupe entre les
     * valeurs de la colonne qui le qualifie. Cette colonne n'est pas la même
     * d'un tableau à l'autre — « Problématique pré-échéance » à l'ADV,
     * « Groupe / Qualification » au CPF, « Statut Créance » au financement
     * personnel : elle est choisie sur les factures du groupe, la plus
     * renseignée d'abord, et reste changeable à la main.
     *
     * DEUX POURCENTAGES, QUI NE DISENT PAS LA MÊME CHOSE :
     *   · la PART DU RETARD — combien de ce qui est en retard sur le dispositif
     *     est porté ici. Les lignes font 100 %.
     *   · le TAUX DE RETARD — combien de ce qui est suivi ici est en retard.
     * Un petit groupe entièrement en retard affiche 2 % de part et 100 % de
     * taux. Les confondre fait rater le second, qui est celui qui alerte.
     *
     * La lecture suit les filtres de la barre : ce qui s'ouvre est le détail
     * de ce qui était affiché, pas celui de tout le portefeuille.
     */

    /**
     * L'ORDRE DU CHOIX : D'ABORD CE QUI RÉPOND À « POURQUOI CE N'EST PAS PAYÉ ».
     *
     * Classées au seul remplissage, « Basculements » — qui dit quel service
     * tient la facture, et qui est renseignée sur les 385 lignes de l'ADV —
     * passait devant « Problématique Pré-échéance », qui dit ce qui bloque.
     * Les deux sont utiles, mais une seule est une réponse. À remplissage
     * égal, c'est donc le titre qui tranche, et l'autre reste à un clic.
     */
    const RANGS_QUALIF = [
        { motif: /problematique/, rang: 3 },
        { motif: /qualification|qualif/, rang: 2 },
        { motif: /basculement/, rang: 0 },
    ];

    function rangQualif(nom) {
        const n = R.norm(nom || '');
        for (const r of RANGS_QUALIF) if (r.motif.test(n)) return r.rang;
        return 1;
    }

    /** Les colonnes de qualification que portent ces factures, la plus parlante d'abord. */
    function colonnesQualifDe(items) {
        const m = new Map();
        for (const f of items) {
            const q = f.qualifs || {};
            for (const nom of Object.keys(q)) {
                const val = String(q[nom] == null ? '' : q[nom]).trim();
                // Une date n'est pas une qualification. Monday en fait des
                // colonnes à choix comme les autres, mais un jour de calendrier
                // ne répond pas à « pourquoi ce n'est pas payé ».
                if (!val || R.parseDate(val)) continue;
                m.set(nom, (m.get(nom) || 0) + 1);
            }
        }
        return [...m.entries()].map(([nom, nb]) => ({ nom, nb, rang: rangQualif(nom) }))
            .sort((a, b) => b.rang - a.rang || b.nb - a.nb || a.nom.localeCompare(b.nom));
    }

    function montrerDetailFinancement(finKey) {
        const regle = R.getRule(finKey, state.rules);
        const base = (state.dernieresFactures || [])
            .filter(f => (f.financement || 'INCONNU') === finKey);
        if (!base.length) {
            U.toast('Aucune facture sur ce dispositif avec les filtres en cours.', 'error');
            return;
        }

        const DIM_BOARD = { titre: 'Tableau', pluriel: 'tableaux',
                            fn: f => f.board || '— hors tableau' };
        const DIM_GROUPE = { titre: 'Groupe', pluriel: 'groupes',
                             fn: f => f.groupe || f.groupeOrigine || '— sans groupe' };

        // Le chemin parcouru, relu depuis la base à chaque rendu : un retour en
        // arrière n'a rien à défaire, il raccourcit le chemin.
        const chemin = [];
        let colonne = null;

        const itemsCourants = () =>
            chemin.reduce((items, e) => items.filter(f => e.fn(f) === e.valeur), base);

        function repartir(items, fn) {
            const m = new Map();
            for (const f of items) {
                const v = fn(f);
                let g = m.get(v);
                if (!g) {
                    g = { valeur: v, items: [], nb: 0, euros: 0, nbRetard: 0, eurRetard: 0, jours: [] };
                    m.set(v, g);
                }
                g.items.push(f); g.nb++; g.euros += f.montant || 0;
                if (f.etat === 'En retard') {
                    g.nbRetard++; g.eurRetard += f.montant || 0;
                    if (f.retardJours != null) g.jours.push(f.retardJours);
                }
            }
            const lignes = [...m.values()];
            const totalRetard = X.sum(lignes, g => g.eurRetard);
            for (const g of lignes) {
                g.partRetard = X.pct(g.eurRetard, totalRetard);
                g.tauxRetard = X.pct(g.eurRetard, g.euros);
                g.retardMoyen = g.jours.length
                    ? Math.round(g.jours.reduce((s, j) => s + j, 0) / g.jours.length) : null;
            }
            return lignes.sort((a, b) => b.eurRetard - a.eurRetard || b.euros - a.euros);
        }

        function listeDe(titre, items, contexte) {
            montrerFacturesListe(titre, items, contexte,
                { onExport: rows => exporterFacturesSimple(rows, titre) });
        }

        function rendre() {
            const items = itemsCourants();
            const enRetard = items.filter(f => f.etat === 'En retard');
            const eurRetard = X.sum(enRetard, f => f.montant);
            const eurTotal = X.sum(items, f => f.montant);
            const niveau = chemin.length === 0 ? DIM_BOARD : chemin.length === 1 ? DIM_GROUPE : null;

            // Au troisième étage, la dimension est la colonne de qualification
            // du tableau. Elle se recalcule sur les factures du groupe : si
            // celle qui était retenue n'y est plus renseignée, la plus remplie
            // prend sa place plutôt que de rendre un tableau vide.
            const dispo = niveau ? [] : colonnesQualifDe(items);
            if (!niveau) {
                if (!dispo.length) colonne = null;
                else if (!dispo.some(c => c.nom === colonne)) colonne = dispo[0].nom;
            }
            const dim = niveau || (colonne
                ? { titre: 'Qualification — ' + colonne, pluriel: 'qualifications',
                    fn: f => String((f.qualifs || {})[colonne] || '').trim() || '(non qualifiée)' }
                : null);

            const fil = ['<button class="cell-lien" data-remonter="0">'
                         + U.escapeHtml(regle.label) + '</button>']
                .concat(chemin.map((e, i) =>
                    ` <span class="fv-hint">›</span> <button class="cell-lien" data-remonter="${i + 1}">`
                    + `${U.escapeHtml(e.valeur)}</button>`))
                .join('');

            const entete = `<p class="fv-hint">${fil}</p>`
                + `<p class="fv-hint">${U.nombre(items.length)} factures · ${U.euros(eurTotal)} suivis ici, `
                + `dont <strong>${U.euros(eurRetard)}</strong> en retard `
                + `(${U.pourcent(X.pct(eurRetard, eurTotal), 1)} du montant, `
                + `${U.nombre(enRetard.length)} factures). `
                + `Lecture sur les filtres en cours.</p>`;

            let corps;
            let lignes = [];
            if (!dim) {
                // Sa colonne de qualification, ce tableau ne l'a pas — ou
                // personne ne l'a renseignée sur ce groupe. Le dire vaut mieux
                // qu'un tableau vide, qui se lirait comme « rien à signaler ».
                corps = entete
                    + '<p class="carte-vide">Aucune colonne de qualification renseignée sur ce groupe. '
                    + 'Le détail s\'arrête ici : ouvrez les factures pour voir ligne à ligne.</p>';
            } else {
                lignes = repartir(items, dim.fn);
                const max = Math.max(...lignes.map(l => l.eurRetard), 1);
                const choix = (!niveau && dispo.length > 1)
                    ? '<p class="fv-hint">Colonne qui qualifie : '
                      + dispo.map(c => `<button class="cell-lien${c.nom === colonne ? ' actif' : ''}" `
                          + `data-colonne="${U.escapeHtml(c.nom)}">${U.escapeHtml(c.nom)}`
                          + `<span class="cell-mini">${U.nombre(c.nb)} renseignées</span></button>`).join(' ')
                      + '</p>'
                    : '';
                corps = entete + choix + U.table([
                    { key: 'valeur', label: dim.titre,
                      format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span>` },
                    { key: 'eurRetard', label: 'En retard', align: 'right',
                      format: (v, r) => `${U.eurosCourt(v)} ${U.barre(v, max, U.couleurs.retard)}`
                          + `<span class="cell-mini">${U.nombre(r.nbRetard)} factures</span>` },
                    { key: 'partRetard', label: 'Part du retard', align: 'right',
                      title: 'Part du retard du dispositif portée ici — les lignes font 100 %',
                      format: v => U.pourcent(v, 1) },
                    { key: 'tauxRetard', label: 'Taux de retard', align: 'right',
                      title: 'Part de ce qui est suivi ici qui est en retard, en euros',
                      format: v => `<span class="${v >= 50 ? 'cell-danger' : ''}">${U.pourcent(v, 0)}</span>` },
                    { key: 'retardMoyen', label: 'Retard moyen', align: 'right', format: U.jours },
                    { key: 'nb', label: 'Factures', align: 'right',
                      // Un nombre de factures doit toujours pouvoir s'ouvrir :
                      // c'est la règle de cet écran depuis le premier jour.
                      format: (v, r) => `<button class="cell-lien" data-liste="${lignes.indexOf(r)}">${U.nombre(v)}</button>` },
                ], lignes, {
                    vide: 'Aucune facture ici.', onRowClick: true,
                    total: { valeur: 'Total', eurRetard: U.euros(eurRetard),
                             partRetard: '100 %', nb: U.nombre(items.length) },
                });
            }

            const titre = `${regle.label}${chemin.length ? ' — ' + chemin[chemin.length - 1].valeur : ''}`;
            const el = U.modal(titre, corps, [
                { label: `Voir les ${U.nombre(items.length)} factures`, close: false,
                  onClick: () => listeDe(titre, items, 'Toutes les factures de ce niveau, filtres en cours compris.') },
                { label: 'Filtrer l’écran sur ce dispositif',
                  onClick: () => { filtrerParDimension('financement', finKey); } },
                { label: 'Fermer', primary: true },
            ], { large: true });

            $$('[data-remonter]', el).forEach(b => b.addEventListener('click', (ev) => {
                ev.stopPropagation();
                chemin.length = +b.dataset.remonter;
                rendre();
            }));
            $$('[data-colonne]', el).forEach(b => b.addEventListener('click', (ev) => {
                ev.stopPropagation();
                colonne = b.dataset.colonne;
                rendre();
            }));
            $$('[data-liste]', el).forEach(b => b.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const l = lignes[+b.dataset.liste];
                if (l) listeDe(`${titre} — ${l.valeur}`, l.items, `${dim.titre} : ${l.valeur}.`);
            }));
            U.bindTable(el, lignes, { onRowClick: l => {
                // Au dernier étage il n'y a plus de sous-ensemble à montrer :
                // la ligne mène aux factures elles-mêmes.
                if (!niveau) { listeDe(`${titre} — ${l.valeur}`, l.items, `${dim.titre} : ${l.valeur}.`); return; }
                chemin.push({ titre: dim.titre, valeur: l.valeur, fn: dim.fn });
                rendre();
            } });
        }

        rendre();
    }



    /**
     * Le mois écoulé, catégorie par catégorie, comparé au précédent.
     *
     * « Combien de factures sont passées en recouvrement ce mois, dans quelle
     * catégorie, et de combien cela a-t-il bougé » n'avait pas de réponse
     * directe : la comparaison mensuelle est globale, et le détail par
     * catégorie ne donnait qu'un niveau, jamais une variation.
     */
    function rendreComparaisonCategorie(data) {
        const el = $('#cmp-categorie');
        const titre = $('#cmpcat-titre');
        if (!el) return;
        const base = state.ui.cmpCatBase || 'precedent';
        $$('#seg-cmpcat-base .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.base === base));

        const c = X.comparaisonParCategorie(data, R.monthKey(state.filtres.dateRef), base,
                                            state.rules, state.filtres.dateRef);
        if (!c) {
            el.innerHTML = '<p class="fv-hint">Deux mois échus au minimum sont nécessaires.</p>';
            if (titre) titre.textContent = '';
            return;
        }
        if (c.indisponible) {
            el.innerHTML = `<p class="fv-hint">${U.moisLabel(c.moisCible)} n'est pas dans l'historique
                chargé : la comparaison d'une année sur l'autre n'est pas possible.</p>`;
            if (titre) titre.textContent = '';
            return;
        }
        if (titre) {
            titre.innerHTML = `<strong>${U.escapeHtml(U.moisLabel(c.mois))}</strong> comparé à `
                + `<strong>${U.escapeHtml(U.moisLabel(c.moisPrec))}</strong>`
                + (base === 'annee' ? ' — un an plus tôt' : '');
        }

        // Un écart se lit d'abord par son signe : le vert et le rouge doivent
        // dire « mieux » et « moins bien », pas « plus » et « moins ». Sur le
        // retard et le délai, une hausse est une mauvaise nouvelle.
        const fleche = (d, fmt, inverse) => {
            if (d == null || Math.round(d * 10) === 0) return '<span class="ag-zero">=</span>';
            const bon = inverse ? d < 0 : d > 0;
            const signe = d > 0 ? '+' : '−';
            return `<span class="${bon ? 'cell-ok' : 'cell-danger'}">${signe}${fmt(Math.abs(d))}</span>`;
        };
        const ouvrir = (titreListe, items, contexte) => () => montrerFacturesListe(
            titreListe, items, contexte,
            { colonnesSup: [
                { key: 'etat', label: 'État',
                  format: v => `<span class="pill ${U.etatClass(v)}">${U.escapeHtml(v || '—')}</span>` },
              ],
              onExport: rows2 => exporterFacturesSimple(rows2, titreListe) });

        const lignes = c.lignes.concat([c.total]);
        el.innerHTML = U.table([
            { key: 'categorie', label: 'Catégorie',
              format: (v, r) => r.categorie === 'Toutes catégories'
                  ? `<strong>${U.escapeHtml(v)}</strong>` : U.escapeHtml(v) },
            { key: r => r.cur.nb, label: 'Factures échues', align: 'right',
              title: 'Factures dont l’échéance tombe dans le mois',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-cmpcat="cohorte" data-cat="${U.escapeHtml(r.categorie)}">${U.nombre(v)}</button>`
                    + `<span class="cell-mini">${U.euros(r.cur.euros)}</span>`
                  : '<span class="ag-zero">·</span>' },
            { key: r => r.cur.nbRecouv, label: 'En recouvrement', align: 'right',
              title: 'Factures du mois qui sont ou ont été en retard',
              format: (v, r) => (v
                  ? `<button class="lien-cellule" data-cmpcat="recouv" data-cat="${U.escapeHtml(r.categorie)}"><strong>${U.nombre(v)}</strong></button>`
                  : '<strong>0</strong>')
                  + `<span class="cell-mini">${U.euros(r.cur.eurRecouv)}</span>` },
            { key: r => r.dNbRecouv, label: 'Écart', align: 'right',
              title: 'Par rapport au mois de comparaison — moins, c’est mieux',
              format: (v, r) => fleche(v, x => U.nombre(x), true)
                  + `<span class="cell-mini">${r.prec.nbRecouv ? U.nombre(r.prec.nbRecouv) + ' avant' : ''}</span>` },
            { key: r => r.cur.tauxATemps, label: 'Réglé à l’heure', align: 'right',
              title: 'Part des factures du mois réglées sans jamais dépasser leur échéance',
              format: v => v == null ? '<span class="ag-zero">·</span>' : U.pourcent(v, 0) },
            { key: r => r.dTauxATemps, label: 'Écart', align: 'right',
              title: 'En points de pourcentage — plus, c’est mieux',
              format: v => fleche(v, x => `${Math.round(x)} pts`) },
            { key: r => r.cur.retardMoyen, label: 'Retard moyen', align: 'right',
              title: 'Sur les seules factures du mois passées en recouvrement',
              format: v => v == null ? '<span class="ag-zero">·</span>' : U.jours(v) },
            { key: r => r.dRetardMoyen, label: 'Écart', align: 'right',
              format: v => fleche(v, x => U.jours(x), true) },
            { key: r => r.cur.delaiReglement, label: 'Délai règlement', align: 'right',
              title: 'Facture → encaissement, en moyenne, sur les factures réglées du mois',
              format: v => v == null ? '<span class="ag-zero">·</span>' : U.jours(v) },
            { key: r => r.dDelai, label: 'Écart', align: 'right',
              format: v => fleche(v, x => U.jours(x), true) },
        ], lignes, { vide: 'Aucune catégorie sur ces deux mois.',
                     rowClass: r => r.categorie === 'Toutes catégories' ? 'ligne-total' : '' });

        el.addEventListener('click', e => {
            const b = e.target.closest('[data-cmpcat]');
            if (!b) return;
            const l = lignes.find(x => x.categorie === b.dataset.cat);
            if (!l) return;
            const recouv = b.dataset.cmpcat === 'recouv';
            const items = recouv
                ? l.cur.items.filter(x => x.etat === 'En retard' || x.etat === 'Payée en retard')
                : l.cur.items;
            ouvrir(`${l.categorie} — ${U.moisLabel(c.mois)}`
                   + (recouv ? ' — passées en recouvrement' : ' — factures échues'),
                   items,
                   recouv
                       ? 'Factures dont l’échéance tombe dans le mois et qui sont ou ont été en retard.'
                       : 'Toutes les factures dont l’échéance tombe dans le mois.')();
        });
    }




    /** Les factures d'une tranche d'ancienneté, et de quoi filtrer dessus. */
    function montrerFacturesBucket(b) {
        montrerFacturesListe(b.label, b.items || [],
            `Tranche d'ancienneté « ${U.escapeHtml(b.label)} » — `
            + `${U.pourcent(b.partEuros)} du reste à encaisser, `
            + `${U.pourcent(b.partNb)} des factures non réglées.`,
            {
                onExport: rows => exporterFacturesSimple(rows, 'Tranche_' + b.label),
                labelFiltre: 'Filtrer le tableau sur cette tranche',
                onFiltrer: () => {
                    state.filtres.bucket = b.key;
                    state.ui.page = 1;
                    rendreApresClic();
                },
            });
    }

    // UNE DATE ÉCRITE EN TEXTE SE TRIE COMME DU TEXTE, 10/11/2026 : « je n'arrive
    // pas à trier comme il faut ds l'export ».
    //
    // La colonne Échéance sortait en chaînes « 04/11/2026 », et Excel les range
    // par ordre alphabétique : le 03/12/2025 passait avant le 04/11/2026, parce
    // que « 03 » vient avant « 04 ». Aucun tri chronologique n'était possible, et
    // rien ne le disait — une colonne de dates mal triée ressemble à une colonne
    // de dates.
    //
    // On pose donc la vraie date dans la cellule. SheetJS en fait un numéro de
    // série, qu'Excel trie chronologiquement — mais il l'affiche à l'américaine
    // (« 11/4/26 »), et c'est ce format-là qu'il faut corriger après coup :
    // json_to_sheet ne prend pas de format. Une cellule sans date garde son
    // « à compléter » et se range à part, ce qui est le bon comportement.
    //
    // Mesuré avant d'écrire : texte → type « s », non triable ; vraie date →
    // type « n » à 46330, affichée 04/11/2026, et aucun jour ne se décale.
    function datesTriables(feuille) {
        for (const adr of Object.keys(feuille)) {
            if (adr[0] === '!') continue;
            const c = feuille[adr];
            // Seule une date reçoit un format de json_to_sheet : un montant n'en
            // a aucun. C'est donc à cela qu'on la reconnaît, sans se fier au nom
            // de la colonne.
            if (c && c.t === 'n' && typeof c.z === 'string' && /[dmy]/i.test(c.z)) c.z = 'dd/mm/yyyy';
        }
        return feuille;
    }

    /** Une liste de factures en Excel, sans contexte particulier. */
    function exporterFacturesSimple(rows, nom) {
        const reste = f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, datesTriables(XLSX.utils.json_to_sheet(rows.map(f => ({
            'Facture': f.numero, 'Client': f.client,
            'Tableau': f.board || '', 'Groupe': f.groupe || f.groupeOrigine || '',
            'Financement': f.financement ? R.getRule(f.financement, state.rules).label : '',
            'Montant': arrondi(f.montant || 0),
            'Reste dû': arrondi(reste(f)),
            'Date de facture': f.dateFacture || '',
            // LES DATES DE FORMATION, 10/11/2026 : « j'aimerais une colonne début
            // et fin de formation, échéance ds l'export ».
            //
            // Elles se placent JUSTE AVANT l'échéance, dans l'ordre du calcul :
            // c'est d'elles que l'échéance se déduit — fin de formation + 60
            // jours sur la plupart des dispositifs, début de formation sur le
            // financement personnel. Les lire côte à côte, c'est pouvoir refaire
            // le calcul de tête, ce qu'une colonne d'échéance seule ne permet pas.
            //
            // Une date absente le dit : c'est précisément quand la formation
            // n'est pas datée que l'échéance se replie sur le libellé de la
            // ligne, et une cellule vide laisserait croire à un oubli de l'export.
            'Début de formation': f.dateDebutFormation || 'à compléter',
            'Fin de formation': f.dateFinFormation || 'à compléter',
            'Échéance': f.dateEcheance || 'à qualifier',
            'Jours de retard': f.retardJours == null ? '' : f.retardJours,
            'État': f.etat || '',
            'Pourquoi': f.motif || '',
        })))), 'Factures');
        const fichier = String(nom).replace(/[^\w\u00C0-\u024F-]+/g, '_').slice(0, 50);
        XLSX.writeFile(wb, `${fichier}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    function videConfig(message) {
        return {
            type: 'bar',
            data: { labels: [message], datasets: [{ data: [0], backgroundColor: 'transparent' }] },
            options: { plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { display: false }, y: { display: false } } },
        };
    }

    /** Heatmap mois × financement du taux de retard. */

    // ══════════════════════════════════════════════
    //  Les qualifications du portefeuille B2C
    // ══════════════════════════════════════════════

    /**
     * Les quatre colonnes de qualification que porte le suivi B2C.
     *
     * Elles ne sont pas des champs de l'application : ce sont des listes de
     * choix tenues dans Monday, et c'est là que se lit le travail — pourquoi
     * une créance est bloquée, où elle en est, ce qu'en dit l'ADV. Le nom
     * exact varie d'un tableau à l'autre ; la reconnaissance se fait donc sur
     * un libellé normalisé.
     */
    const QUALIFS_B2C = [
        { cle: 'qualification generale',     titre: 'Qualification Générale' },
        { cle: 'statut creance',             titre: 'Statut créance' },
        { cle: 'groupe',                     titre: 'Groupe' },
        { cle: 'qualification recouvrement', titre: 'Qualification recouvrement' },
    ];

    /**
     * Répartition d'une colonne de qualification.
     *
     * Trois choses par valeur, parce que le nombre seul ne dit rien : combien
     * de factures et pour quel montant, ce qui en est déjà rentré — les mêmes
     * colonnes existent sur le tableau des factures payées, donc la part
     * réglée se lit —, et l'évolution des six derniers mois.
     */
    function repartitionQualif(data, cle, mois) {
        const champMois = state.filtres.baseMois === 'facture' ? 'moisFacture'
            : state.filtres.baseMois === 'paiement' ? 'moisPaiement' : 'moisEcheance';
        const index = new Map(mois.map((m, i) => [m, i]));
        const trouve = new Map();
        let nb = 0, euros = 0, sans = 0, sansEuros = 0;
        for (const f of data) {
            let v = null;
            for (const [k, val] of Object.entries(f.qualifs || {})) {
                if (R.norm(k) === cle) { v = val; break; }
            }
            // Une colonne de même nom peut porter une date sur un autre
            // tableau : « Fri Nov 20 2026 » n'est pas une qualification.
            if (typeof v === 'string' && /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4}/.test(v)) v = null;
            if (v == null || v === '') { sans++; sansEuros += f.montant || 0; continue; }
            let e = trouve.get(v);
            if (!e) { e = { label: v, nb: 0, euros: 0, nbPayees: 0, eurosPayees: 0,
                            serie: mois.map(() => 0), serieEuros: mois.map(() => 0) }; trouve.set(v, e); }
            e.nb++; e.euros += f.montant || 0;
            if (f.paye) { e.nbPayees++; e.eurosPayees += f.montant || 0; }
            const i = index.get(f[champMois]);
            if (i != null) { e.serie[i]++; e.serieEuros[i] += f.montant || 0; }
            nb++; euros += f.montant || 0;
        }
        return { lignes: [...trouve.values()], nb, euros, sans, sansEuros };
    }

    /** Les n derniers mois, celui de la date d'arrêté compris. */
    function derniersMoisSerie(n) {
        const d = state.filtres.dateRef || new Date();
        const out = [];
        for (let i = n - 1; i >= 0; i--) out.push(R.monthKey(new Date(d.getFullYear(), d.getMonth() - i, 1)));
        return out;
    }

    /** Une courbe de six points, en SVG, sans dépendance ni instance de graphique. */
    function etincelle(serie, couleur) {
        const max = Math.max(...serie, 1);
        const L = 92, H = 24, pas = serie.length > 1 ? L / (serie.length - 1) : 0;
        const pts = serie.map((v, i) => `${(i * pas).toFixed(1)},${(H - 2 - (v / max) * (H - 5)).toFixed(1)}`);
        const dernier = pts[pts.length - 1].split(',');
        return `<svg class="etincelle" viewBox="0 0 ${L} ${H}" width="${L}" height="${H}" aria-hidden="true">
            <polyline points="${pts.join(' ')}" fill="none" stroke="${couleur}" stroke-width="1.6"
                      stroke-linejoin="round" stroke-linecap="round" opacity=".85"></polyline>
            <circle cx="${dernier[0]}" cy="${dernier[1]}" r="2.2" fill="${couleur}"></circle>
        </svg>`;
    }

    /**
     * Les quatre colonnes de qualification, en classement plutôt qu'en camembert.
     *
     * Un camembert dit une part et rien d'autre. Ce qui se demande ici, c'est
     * combien, pour quel montant, ce qui est déjà rentré et si cela monte ou
     * descend — quatre lectures qu'une ligne porte sans peine : une barre pour
     * le poids, un fond vert pour la part encaissée, une courbe de six mois
     * pour la tendance, une pastille pour l'écart au mois précédent.
     */
    function rendreQualifB2C(data) {
        const bloc = $('#qualif-b2c');
        if (!bloc) return;
        const actif = state.filtres.perimetre === 'B2C';
        bloc.hidden = !actif;
        if (!actif) return;

        const unite = state.ui.qualifUnite || 'nb';
        $$('#seg-qualif-unite .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.unite === unite));
        const eur = unite === 'euros';
        const mois = derniersMoisSerie(12);
        const baseLabel = state.filtres.baseMois === 'facture' ? 'de facture'
            : state.filtres.baseMois === 'paiement' ? 'de paiement' : 'd’échéance';

        // Tout doit se lire sans mode d'emploi : chaque colonne porte son
        // titre, et la phrase d'aide dit en français ce que montre chaque
        // partie de la ligne.
        const hint = $('#qualif-b2c-hint');
        if (hint) hint.innerHTML = `Ces quatre colonnes viennent de Monday. Chaque ligne est une réponse
            possible, et vous montre combien de factures la portent.
            <span class="qualif-legende"><span class="pastille pastille-verte"></span> déjà payées
            <span class="pastille pastille-rouge"></span> encore dues</span>
            La courbe suit les 12 derniers mois (mois ${baseLabel}) et la flèche compare
            les 3 derniers mois aux 3 mois d'avant : rouge = il y en a plus qu'avant,
            vert = il y en a moins.`;

        const grille = $('#qualif-b2c-grid');
        grille.innerHTML = QUALIFS_B2C.map((q, i) => `
            <div class="chart-card qualif-card">
                <div class="chart-header"><h3>${U.escapeHtml(q.titre)}</h3></div>
                <span class="fv-hint" id="qualif-hint-${i}"></span>
                <div id="qualif-liste-${i}"></div>
            </div>`).join('');

        QUALIFS_B2C.forEach((q, i) => {
            const r = repartitionQualif(data, q.cle, mois);
            const sous = $('#qualif-hint-' + i);
            const liste = $('#qualif-liste-' + i);
            if (!r.lignes.length) {
                if (sous) sous.textContent = 'Cette colonne n’est renseignée sur aucune facture du périmètre.';
                liste.innerHTML = '<p class="qualif-vide">Aucune valeur</p>';
                return;
            }
            const valeur = l => eur ? l.euros : l.nb;
            const payee = l => eur ? l.eurosPayees : l.nbPayees;
            const tri = r.lignes.slice().sort((a, b) => valeur(b) - valeur(a));
            const gardees = tri.slice(0, 8);
            const reste = tri.slice(8);
            if (reste.length) gardees.push({
                label: `Autres (${reste.length} valeurs)`,
                nb: X.sum(reste, l => l.nb), euros: X.sum(reste, l => l.euros),
                nbPayees: X.sum(reste, l => l.nbPayees), eurosPayees: X.sum(reste, l => l.eurosPayees),
                serie: mois.map((_, k) => X.sum(reste, l => l.serie[k])),
                serieEuros: mois.map((_, k) => X.sum(reste, l => l.serieEuros[k])),
            });

            const total = eur ? r.euros : r.nb;
            const max = Math.max(...gardees.map(valeur), 1);
            if (sous) sous.textContent = `${U.nombre(r.nb)} factures renseignées`
                + (eur ? ` · ${U.euros(r.euros)}` : '')
                + (r.sans ? ` · ${U.nombre(r.sans)} sans valeur` : '');

            const entete = `<div class="qualif-ligne qualif-entete">
                <span>Réponse</span>
                <span>Poids · vert = payé</span>
                <span class="qualif-val">${eur ? 'Montant' : 'Factures'}</span>
                <span>12 derniers mois</span>
                <span class="qualif-ecart">Évolution</span>
            </div>`;
            liste.innerHTML = entete + gardees.map(l => {
                const v = valeur(l), p = payee(l);
                const part = total ? (v / total) * 100 : 0;
                const partPayee = v ? (p / v) * 100 : 0;
                const serie = eur ? l.serieEuros : l.serie;
                // Un mois contre le précédent ne dit rien à ce niveau de
                // détail : une valeur de qualification porte quelques factures
                // par mois, et l'écart n'est que du bruit. Trois mois contre
                // les trois d'avant tiennent debout.
                const somme = (a, b) => serie.slice(a, b).reduce((x, y) => x + y, 0);
                const ecart = somme(serie.length - 3) - somme(serie.length - 6, serie.length - 3);
                const sens = ecart > 0 ? 'hausse' : ecart < 0 ? 'baisse' : 'stable';
                const fleche = ecart > 0 ? '▲' : ecart < 0 ? '▼' : '=';
                const chiffre = eur ? U.eurosCourt(Math.abs(ecart)) : U.nombre(Math.abs(ecart));
                return `<div class="qualif-ligne" title="${U.escapeHtml(l.label)} — ${U.nombre(l.nb)} factures · ${U.euros(l.euros)} · ${U.nombre(l.nbPayees)} déjà encaissées · ${U.nombre(l.nb - l.nbPayees)} encore dues">
                    <span class="qualif-nom">${U.escapeHtml(l.label)}</span>
                    <span class="qualif-barre">
                        <span class="qualif-barre-fond" style="width:${(v / max) * 100}%">
                            <span class="qualif-barre-paye" style="width:${partPayee}%"></span>
                        </span>
                    </span>
                    <span class="qualif-val">${eur ? U.eurosCourt(v) : U.nombre(v)}
                        <span class="qualif-part">${U.pourcent(part, 0)}</span></span>
                    ${etincelle(serie, ecart >= 0 ? U.couleurs.retard : U.couleurs.paye)}
                    <span class="qualif-ecart qualif-${sens}">${fleche} ${ecart === 0 ? '—' : chiffre}</span>
                </div>`;
            }).join('');
        });
    }

    /**
     * Ce que le recouvrement fait rentrer — et ce qui rentre sans lui.
     *
     * Deux populations de factures réglées : celles qui ont demandé une relance
     * et celles qui sont rentrées seules. La bascule passe de l'une à l'autre,
     * sur la même mise en page, pour qu'elles se comparent d'un coup d'œil.
     */
    /**
     * La lecture par processus, au pied de l'acte II.
     *
     * Elle découpe l'encaissé d'après le groupe Monday d'ORIGINE du
     * règlement — par quel chemin l'argent est rentré — et non d'après une
     * date. C'est une distinction de processus, pas de délai : passer ou non
     * par le recouvrement ne dit rien de la ponctualité. Elle est donc repliée
     * sous l'acte, et non mêlée à la partition par échéance qui l'ouvre.
     */
    function rendreReglementsOrigine(data) {
        const hote = $('#regl-origine-kpi');
        if (!hote) return;
        const origine = state.ui.reglOrigine || 'recouvrement';
        const r = X.reglementsParOrigine(data, origine, state.rules);
        const viaRecouv = origine === 'recouvrement';


        const enRetard = data.filter(f => f.etat === 'En retard');
        const enCours = { nb: enRetard.length, euros: X.sum(enRetard, f => f.montant) };


        // Chaque tuile dit sur quoi elle est calculée : sans cela, « 416 payées
        // avant échéance » parmi des factures passées en recouvrement se lit
        // comme une contradiction, alors que c'est un signal — voir plus bas.
        hote.innerHTML = [
            tuileDetail(U.nombre(r.nb), viaRecouv ? 'Factures récupérées' : 'Réglées hors recouvrement',
                U.euros(r.euros), viaRecouv ? U.couleurs.payeRetard : U.couleurs.paye,
                viaRecouv ? 'encaissées après être passées par le tableau de recouvrement'
                          : 'encaissées sans jamais y entrer', 'toutes'),
            // « Part des règlements · 45,5 % · 37,8 % en nombre · part de cette
            // population dans tout ce qui a été encaissé » : trois chiffres et
            // pas une phrase qui dise part de quoi. La tuile nomme maintenant
            // le total sur lequel le pourcentage est pris, et se lit d'un trait.
            tuileLot(U.pourcent(r.partEuros, 1),
                viaRecouv ? 'De l’encaissé est passé par le recouvrement'
                          : 'De l’encaissé n’est jamais passé par le recouvrement',
                `${U.euros(r.euros)} sur ${U.euros(r.eurosBase)} encaissés`, U.couleurs.indigo,
                `soit ${U.nombre(r.nb)} factures sur ${U.nombre(r.nbBase)} réglées `
                + `(${U.pourcent(r.partNb, 1)})`,
                r.factures,
                viaRecouv ? 'Encaissé via le recouvrement' : 'Encaissé hors recouvrement'),
            // La question posée à chaque fois : passer par le recouvrement ou
            // non ne dit rien du délai. Les deux sont donc affichés côte à côte.
            tuileDetail(U.nombre(r.nb - r.nbEnRetard), 'Payées avant échéance',
                U.euros(Math.max(0, r.euros - r.eurosEnRetard)), U.couleurs.paye,
                viaRecouv ? 'réglées avant leur date d’échéance calculée — cliquez pour les voir'
                          : 'réglées dans les délais, sans relance', 'avant'),
            tuileDetail(U.nombre(r.nbEnRetard), 'Payées après échéance',
                U.euros(r.eurosEnRetard), U.couleurs.retard,
                'réglées après leur date d’échéance calculée', 'apres'),
            tuileLot(U.jours(r.retardMoyen), 'Retard moyen des retardataires',
                r.delaiMoyen != null ? `délai facture → règlement : ${U.jours(r.delaiMoyen)}` : '—',
                U.couleurs.nonEchue,
                'moyenne du seul groupe payé en retard, pas de l’ensemble',
                (r.factures || []).filter(f => f.etat === 'Payée en retard'),
                'Les factures du retard moyen'),
        ].join('');


        // Chaque tuile ouvre sa population : un chiffre qu'on ne peut pas
        // ouvrir ne se vérifie pas.
        $$('[data-regl]', hote).forEach(el => el.addEventListener('click', () => {
            rendreApresClic(() => montrerReglements(r, el.dataset.regl, viaRecouv));
        }));


    }

    /**
     * Variation du taux de recouvrement, une courbe par type de financement.
     *
     * La carte thermique dit l'état mois par mois ; elle dit mal le sens de la
     * pente. C'est pourtant la question — quelles catégories se dégradent ?
     */
    /**
     * Quels dispositifs se dégradent, mois après mois.
     *
     * DES COURBES, ET RIEN QUE DES COURBES. Un point isolé — un mois
     * mesurable entouré de deux mois qui ne le sont pas — se lisait comme
     * une erreur de données. Il n'est plus tracé : seuls les tronçons d'au
     * moins deux mois voisins font une ligne. Rien n'est perdu pour autant,
     * et c'est la condition : tout ce qui n'est pas tracé est compté, nommé
     * et ouvrable sous le graphique.
     *
     * La courbe n'interpole jamais : un trait coupé est un trait coupé.
     */
    function rendreChartEvoCategorie(data) {
        const eur = state.ui.evoCatUnite === 'euros';
        const { mois, series, moisEnCours, ecartees } = X.evolutionParFinancement(
            data, state.filtres.baseMois, state.rules, null, state.filtres.dateRef);

        if (!mois.length || !series.length) {
            U.chart('chart-evo-categorie', videConfig('Pas assez de factures échues pour tracer une évolution'));
            const vide = $('#evo-cat-note');
            if (vide) vide.innerHTML = '';
            return;
        }

        // Un tronçon est une suite d'au moins deux mois voisins mesurables.
        // Les points qui n'en font pas partie sont retirés du TRACÉ — jamais
        // du décompte, qui les reprend juste en dessous.
        // Trois mois, et non deux : un segment de deux points flottant
        // entre deux trous se lit comme une erreur plutôt que comme une
        // tendance. Ce qui n'est pas tracé reste compté juste en dessous.
        const MIN_TRONCON = 3;
        const orphelins = [];
        const tracable = (s2) => {
            const brut = eur ? s2.pointsEur : s2.pointsNb;
            const garde = brut.map((v, i) => {
                if (v == null) return null;
                const avant = i > 0 && brut[i - 1] != null;
                const apres = i < brut.length - 1 && brut[i + 1] != null;
                if (avant || apres) return v;
                orphelins.push({ cle: s2.cle, label: s2.label, mois: mois[i],
                                 nb: s2.cohortes[i] || 0 });
                return null;
            });
            return { serie: s2, points: garde, nb: garde.filter(v => v != null).length };
        };

        const candidates = series.map(tracable);
        const tracees = candidates.filter(c => c.nb >= MIN_TRONCON)
            .sort((a, b) => b.serie.eurRetard - a.serie.eurRetard);
        // Au-delà de huit courbes, plus rien ne se distingue. Les suivantes
        // ne sont pas effacées en silence : elles sont nommées sous le
        // graphique, avec ce qu'elles pèsent.
        const MAX_COURBES = 8;
        const dessinees = tracees.slice(0, MAX_COURBES);
        const nonDessinees = tracees.slice(MAX_COURBES)
            .concat(candidates.filter(c => c.nb < MIN_TRONCON));

        rendreNoteEvoCategorie({ mois, moisEnCours, ecartees, orphelins, nonDessinees, data });

        if (!dessinees.length) {
            U.chart('chart-evo-categorie', videConfig(
                'Aucun dispositif n’a deux mois voisins mesurables sur ce périmètre'));
            return;
        }

        U.chart('chart-evo-categorie', {
            type: 'line',
            data: {
                labels: mois.map(m => U.moisLabel(m, true)),
                datasets: dessinees.map((c, i) => ({
                    label: c.serie.label,
                    data: c.points,
                    borderColor: U.palette[i % U.palette.length],
                    backgroundColor: U.palette[i % U.palette.length],
                    // Aucun lissage : une courbe de Bézier dessine, ENTRE deux
                    // mois mesurés, des valeurs que personne n'a constatées, et
                    // elle dépasse les points qu'elle relie. Des segments droits
                    // ne disent que ce qui a été mesuré.
                    borderWidth: 2.2, tension: 0, spanGaps: false,
                    // Aucun marqueur : la ligne porte la lecture, et des
                    // pastilles sur chaque mois redonnaient l'aspect semé de
                    // points qu'on vient de retirer. Le survol les rappelle.
                    pointRadius: 0, pointHoverRadius: 5, pointHitRadius: 12,
                })),
            },
            options: {
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                scales: {
                    y: { grid: U.grille, min: 0, max: 100, ticks: { callback: v => v + ' %' } },
                    x: { grid: { display: false } },
                },
                plugins: {
                    legend: { position: 'bottom', labels: { boxWidth: 10, usePointStyle: true } },
                    tooltip: {
                        callbacks: {
                            label: ctx => {
                                const c = dessinees[ctx.datasetIndex];
                                if (ctx.parsed.y == null) return null;
                                return `${c.serie.label} : ${U.pourcent(ctx.parsed.y, 1)}`
                                    + ` (${U.nombre(c.serie.cohortes[ctx.dataIndex])} factures échues)`;
                            },
                            afterBody: () => ['', 'Cliquez un point pour ouvrir ses factures'],
                        },
                    },
                },
                // Un point ouvre les factures de sa cohorte : le mois et le
                // dispositif sur lesquels le taux a été calculé, et rien
                // d'autre. Le détail mois par mois se replie à part.
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const c = dessinees[els[0].datasetIndex];
                    const mk = mois[els[0].index];
                    const items = (data || []).filter(f =>
                        (f.financement || 'INCONNU') === c.serie.cle
                        && f[state.filtres.baseMois === 'facture' ? 'moisFacture'
                            : state.filtres.baseMois === 'paiement' ? 'moisPaiement' : 'moisEcheance'] === mk
                        && f.dateEcheance && f.dateEcheance <= (state.filtres.dateRef || new Date()));
                    rendreApresClic(() => montrerFacturesListe(
                        `${c.serie.label} — ${U.moisLabel(mk)}`, items,
                        'Les factures échues de ce mois pour ce dispositif : celles sur lesquelles '
                        + 'le taux du point a été calculé.',
                        { onExport: rows => exporterFacturesSimple(rows, `${c.serie.label} ${mk}`) }));
                },
            },
        });
    }

    /**
     * Ce que la courbe ne trace pas, et pourquoi.
     *
     * Sept règles écartaient des factures et une seule était avouée ; les
     * avouer toutes valait un paragraphe de quatre lignes au-dessus du
     * graphique — honnête, et illisible. Le compte tient donc en une ligne,
     * et le motif de chaque lot se déplie pour qui veut le lire. Chaque lot
     * s'ouvre sur ses factures : un trou qu'on ne peut pas ouvrir se lit
     * comme une facture perdue.
     */
    function rendreNoteEvoCategorie(o) {
        const note = $('#evo-cat-note');
        if (!note) return;
        const e = o.ecartees || {};
        const lignes = [];
        const lots = [];
        let nbEcartees = 0;

        const ajouter = (lot, phrase, cle) => {
            if (!lot || !lot.nb) return;
            nbEcartees += lot.nb;
            lots.push({ cle, titre: phrase, items: lot.items });
            lignes.push(`<li><button class="cell-lien" data-evo="${cle}">${U.nombre(lot.nb)} factures</button>`
                + ` (${U.euros(lot.euros)}) ${phrase}.</li>`);
        };

        ajouter(e.immatures, `dont le mois d'échéance n'est pas encore échu à `
            + `${Math.round((e.completude || 0.8) * 100)} %`, 'immatures');
        ajouter(e.souscohorte, `dont le dispositif compte moins de ${U.nombre(e.seuil || 5)} factures `
            + `échues ce mois-là — un taux sur si peu ne se lit pas`, 'souscohorte');
        ajouter(e.sansEcheance, `sans échéance calculable, qui n'entrent dans aucun taux`, 'sansEcheance');
        ajouter(e.horsSerie, `sur les mois coupés en fin de série`, 'horsSerie');

        if (o.orphelins && o.orphelins.length) {
            const n = X.sum(o.orphelins, x => x.nb);
            nbEcartees += n;
            lignes.push(`<li>${U.nombre(n)} factures sur ${U.nombre(o.orphelins.length)} mois isolés — `
                + `un mois mesurable sans mois voisin mesurable ne fait pas une courbe `
                + `(${o.orphelins.slice(0, 3).map(x => U.escapeHtml(x.label) + ' en '
                    + U.escapeHtml(U.moisLabel(x.mois, true))).join(', ')}`
                + `${o.orphelins.length > 3 ? '…' : ''}).</li>`);
        }
        if (o.nonDessinees && o.nonDessinees.length) {
            lignes.push(`<li>${U.nombre(o.nonDessinees.length)} dispositifs non tracés, faute de deux mois `
                + `voisins mesurables ou parce que la carte en porte déjà huit : `
                + `${o.nonDessinees.slice(0, 5).map(c => U.escapeHtml(c.serie.label)).join(', ')}`
                + `${o.nonDessinees.length > 5 ? '…' : ''} — ${U.euros(X.sum(o.nonDessinees, c => c.serie.eurRetard))} `
                + `de retard au total.</li>`);
        }
        if (o.moisEnCours) {
            lignes.push(`<li>La série s'arrête à ${U.escapeHtml(U.moisLabel(o.mois[o.mois.length - 1]))} : `
                + `${o.moisEnCours === 1 ? `le mois suivant n'est pas` : `les ${U.nombre(o.moisEnCours)} mois suivants ne sont pas`}`
                + ` échus aux quatre cinquièmes.</li>`);
        }

        if (!lignes.length) {
            note.innerHTML = '<span class="fv-hint">Tous les dispositifs et tous les mois mesurables '
                + 'sont tracés.</span>';
            return;
        }

        const resume = [
            nbEcartees ? `${U.nombre(nbEcartees)} factures` : null,
            (o.nonDessinees && o.nonDessinees.length)
                ? `${U.nombre(o.nonDessinees.length)} dispositifs` : null,
        ].filter(Boolean).join(' et ');

        note.innerHTML = `<details class="bloc-repli bloc-reserve">
            <summary>Ce qui n'est pas tracé — ${resume}</summary>
            <ul class="liste-reserve">${lignes.join('')}</ul>
        </details>`;

        $$('[data-evo]', note).forEach(b => b.addEventListener('click', (ev) => {
            ev.preventDefault();
            const l = lots.find(x => x.cle === b.dataset.evo);
            if (!l || !l.items.length) return;
            rendreApresClic(() => montrerFacturesListe(
                'Factures hors du tracé', l.items, l.titre,
                { onExport: rows => exporterFacturesSimple(rows, 'Hors du trace') }));
        }));
    }

    function rendreHeatmap(croise) {
        const el = $('#heatmap-mois-financement');
        const eur = state.ui.uniteHeat === 'euros';
        if (!croise.mois.length || !croise.fins.length) {
            el.innerHTML = '<p class="fv-hint">Pas assez de données pour le croisement.</p>';
            return;
        }

        const couleurCase = t => {
            if (t == null) return 'background:transparent;color:var(--text-muted)';
            const p = Math.max(0, Math.min(100, t)) / 100;
            const alpha = 0.12 + p * 0.78;
            return `background:rgba(239,68,68,${alpha.toFixed(2)});color:${p > 0.45 ? '#fff' : 'var(--text-primary)'}`;
        };

        let h = '<table class="heatmap"><thead><tr><th class="hm-corner">Financement</th>';
        for (const m of croise.mois) h += `<th>${U.escapeHtml(U.moisLabel(m, true))}</th>`;
        h += '<th class="hm-total">Total</th></tr></thead><tbody>';

        for (const fin of croise.fins) {
            let totNum = 0, totDen = 0;
            let cells = '';
            for (const m of croise.mois) {
                const c = croise.cell(m, fin);
                if (!c || (eur ? c.eurAssiette : c.nbAssiette) === 0) {
                    cells += '<td class="hm-empty">·</td>';
                    continue;
                }
                const num = eur ? c.eurRetard : c.nbRetard;
                const den = eur ? c.eurAssiette : c.nbAssiette;
                totNum += num; totDen += den;
                const t = den > 0 ? (num / den) * 100 : null;
                const detail = eur
                    ? `${U.eurosCourt(num)} en retard sur ${U.eurosCourt(den)} échus`
                    : `${c.nbRetard} en retard sur ${c.nbAssiette} échues`;
                cells += `<td style="${couleurCase(t)}" title="${U.escapeHtml(U.moisLabel(m) + ' — ' + croise.labels[fin] + ' : ' + detail)}"
                          data-mois="${m}" data-fin="${U.escapeHtml(fin)}" class="hm-cell">${t == null ? '·' : Math.round(t) + '%'}</td>`;
            }
            const tTot = totDen > 0 ? (totNum / totDen) * 100 : null;
            h += `<tr><th class="hm-row-label" data-fin="${U.escapeHtml(fin)}">${U.escapeHtml(croise.labels[fin] || fin)}</th>${cells}`
               + `<td class="hm-total" style="${couleurCase(tTot)}">${tTot == null ? '·' : Math.round(tTot) + '%'}</td></tr>`;
        }
        h += '</tbody></table>';
        el.innerHTML = h;

        $$('.hm-cell', el).forEach(td => td.addEventListener('click', () => {
            state.filtres.mois = new Set([td.dataset.mois]);
            state.filtres.financements = new Set([td.dataset.fin]);
            state.ui.page = 1;
            rendreBoutonsMois();
            rendreTout();
        }));
        $$('.hm-row-label', el).forEach(th => th.addEventListener('click', () => {
            state.filtres.financements = new Set([th.dataset.fin]);
            state.ui.page = 1;
            rendreTout();
        }));
    }

    // ══════════════════════════════════════════════
    //  ACTE I — Où en est l'argent qu'on me doit
    // ══════════════════════════════════════════════

    /**
     * Les mois d'échéance présents dans la vue.
     *
     * state.moisDispo change de nature quand elle bascule « Mois basé sur »
     * vers la date de facture ou la date de paiement. Les séries bâties sur
     * l'échéance — le flux, la bad debt — s'en trouveraient trouées sans que
     * rien à l'écran ne le dise. Elles prennent donc leur liste ici.
     */
    const moisEcheanceDispo = (data) =>
        [...new Set((data || []).map(f => f.moisEcheance).filter(Boolean))].sort();

    /** Le seuil de bad debt, réglable dans les Réglages. */
    const seuilBadDebt = () => {
        const v = state.options.seuilBadDebtJours;
        return (v == null || !(v > 0)) ? 360 : v;
    };


    /**
     * Où en est le retard d'un dispositif dans le circuit.
     *
     * Une facture échue qui n'est jamais sortie de l'ADV n'a personne pour
     * la relancer : elle n'est pas « en recouvrement », elle attend sans que
     * quiconque s'en occupe. C'est la question que pose cette carte, et elle
     * ne se pose qu'une fois qu'on est entré dans un dispositif — au premier
     * coup d'œil, elle ne ferait qu'encombrer.
     *
     * Le rôle est celui du TABLEAU où la facture se trouve, et non une
     * déduction : « tampon » est le transit entre ADV et recouvrement, donc
     * compté avec l'ADV — la facture n'a pas encore d'interlocuteur.
     */
    function rendreCarteCircuit(data) {
        const hote = $('#carte-circuit');
        if (!hote) return;
        const sel = state.filtres.financements;
        // « En profondeur » : un dispositif et un seul.
        if (!sel || sel.size !== 1) { hote.innerHTML = ''; return; }
        const cle = [...sel][0];
        const regle = R.getRule(cle, state.rules);

        const enRetard = (data || []).filter(f => f.etat === 'En retard');
        if (!enRetard.length) {
            hote.innerHTML = `<div class="charts-grid"><div class="chart-card chart-wide">
                <div class="chart-header"><h3>Où en est le retard de ${U.escapeHtml(regle.label)}</h3></div>
                <p class="carte-vide">Aucune facture en retard sur ce dispositif : rien à placer
                dans le circuit.</p></div></div>`;
            return;
        }

        const COTES = [
            { cle: 'adv', label: 'Encore côté ADV', roles: ['adv', 'tampon'],
              couleur: U.couleurs.retard,
              quoi: 'Échues et impayées, mais jamais passées en recouvrement : personne ne les relance.' },
            { cle: 'recouvrement', label: 'En recouvrement', roles: ['recouvrement'],
              couleur: U.couleurs.payeRetard,
              quoi: 'Prises en charge par le circuit de relance.' },
            { cle: 'opco', label: 'Côté OPCO', roles: ['opco'], couleur: U.couleurs.nonEchue,
              quoi: 'Pas de recouvrement OPCO : suivi du retard uniquement.' },
            { cle: 'b2c', label: 'Côté B2C', roles: ['b2c'], couleur: U.couleurs.indigo,
              quoi: 'Suivies sur les tableaux du portefeuille B2C.' },
        ];
        const vus = new Set();
        const lots = COTES.map(c => {
            const items = enRetard.filter(f => c.roles.includes(f.role));
            items.forEach(f => vus.add(f));
            return Object.assign({}, c, { items, nb: items.length,
                euros: X.sum(items, f => f.montant || 0) });
        });
        // Le reste, nommé plutôt que tu : factures payées d'origine, tableaux
        // sans rôle reconnu, factures venues de Sellsy seules.
        const reste = enRetard.filter(f => !vus.has(f));
        if (reste.length) {
            lots.push({ cle: 'autre', label: 'Hors des tableaux de circuit',
                roles: [], couleur: '#78736C', items: reste, nb: reste.length,
                euros: X.sum(reste, f => f.montant || 0),
                quoi: 'Factures dont le tableau d’origine ne porte aucun rôle de circuit — '
                    + 'y compris celles que seul Sellsy connaît.' });
        }

        const total = X.sum(lots, l => l.euros);
        const adv = lots[0];
        const presents = lots.filter(l => l.nb);

        hote.innerHTML = `<div class="charts-grid"><div class="chart-card chart-wide">
            <div class="chart-header"><h3>Où en est le retard de ${U.escapeHtml(regle.label)}</h3></div>
            <span class="fv-hint">${adv.nb
                ? `<strong>${U.nombre(adv.nb)} factures en retard (${U.euros(adv.euros)}) n'ont jamais `
                  + `quitté l'ADV</strong> : elles dépassent l'échéance sans être passées en `
                  + `recouvrement, donc sans que personne ne les relance. C'est le premier geste `
                  + `à faire sur ce dispositif.`
                : `Tout ce qui est en retard sur ce dispositif est pris en charge : aucune facture `
                  + `échue n'est restée côté ADV.`}</span>
            <div class="barre-parts">${presents.map(l =>
                `<button data-circuit="${l.cle}" style="background:${l.couleur};flex:${l.euros}"
                         title="${U.escapeHtml(l.label)} — ${U.escapeHtml(l.quoi)}">`
                + (X.pct(l.euros, total) >= 8 ? U.pourcent(X.pct(l.euros, total), 0) : '')
                + '</button>').join('')}</div>
            <div class="barre-legende">${presents.map(l =>
                `<span><span class="pastille" style="background:${l.couleur}"></span>`
                + `${U.escapeHtml(l.label)} — <b>${U.euros(l.euros)}</b> · ${U.nombre(l.nb)} factures · `
                + `${U.pourcent(X.pct(l.euros, total), 1)}</span>`).join('')}</div>
            <div class="mini-table-wrap" id="circuit-table"></div>
        </div></div>`;

        const max = Math.max(...presents.map(l => l.euros), 1);
        $('#circuit-table', hote).innerHTML = U.table([
            { key: 'label', label: 'Où elle se trouve' },
            { key: 'euros', label: 'Montant en retard', align: 'right',
              format: (v, r) => `${U.euros(v)} ${U.barre(v, max, r.couleur)}` },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
            { key: 'retardMoyen', label: 'Retard moyen', align: 'right',
              format: v => v == null ? '—' : U.jours(v) },
            { key: 'quoi', label: 'Ce que cela veut dire' },
        ], presents.map(l => Object.assign({}, l, {
            retardMoyen: X.moyenne(l.items.map(f => f.retardJours).filter(v => v != null)),
        })), {
            vide: '', onRowClick: true,
            total: { label: 'Total en retard', euros: U.euros(total),
                     nb: U.nombre(X.sum(presents, l => l.nb)) },
        });

        const ouvrir = (c) => {
            const l = lots.find(x => x.cle === c);
            if (!l || !l.nb) return;
            rendreApresClic(() => montrerFacturesListe(
                `${regle.label} — ${l.label.toLowerCase()}`, l.items, l.quoi, {
                    colonnesSup: [{ key: 'board', label: 'Tableau',
                        format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` }],
                    onExport: rows => exporterFacturesSimple(rows, `${regle.label} ${l.label}`),
                }));
        };
        $$('[data-circuit]', hote).forEach(b => b.addEventListener('click', () => ouvrir(b.dataset.circuit)));
        U.bindTable($('#circuit-table', hote), presents, { onRowClick: l => ouvrir(l.cle) });
    }

    /**
     * La variation du mois, en une phrase chiffrée.
     *
     * Le nombre ET le montant, parce que « tant de factures tombées en
     * recouvrement » et « tant d'euros » ne se déduisent pas l'un de l'autre.
     * Les deux compteurs s'ouvrent sur leurs factures : un chiffre qu'on ne
     * peut pas ouvrir ne se vérifie pas.
     */
    function rendreLigneFlux(data) {
        const el = $('#ligne-flux');
        if (!el) return;
        const flux = X.fluxRecouvrement(data, moisEcheanceDispo(data), state.filtres.dateRef);
        const bandeau = $('#flux-mois');
        if (!flux.length) {
            el.innerHTML = '<span class="flux-vide">Aucun mois d’échéance exploitable sur ce périmètre.</span>';
            if (bandeau) bandeau.textContent = '';
            return;
        }
        const d = flux[flux.length - 1];
        const p = flux.length > 1 ? flux[flux.length - 2] : null;
        if (bandeau) {
            bandeau.textContent = `${U.moisLabel(d.mois)} — arrêté au ${U.dateFR(d.fin)}`;
        }

        const delta = p ? d.eurStock - p.eurStock : null;
        const deltaNb = p ? d.nbStock - p.nbStock : null;
        const sens = delta == null ? '' : delta > 0 ? 'flux-hausse' : delta < 0 ? 'flux-baisse' : '';
        const phrase = [
            `<button class="flux-lien" data-flux="entrees">${U.nombre(d.nbEntrees)} factures</button>`,
            `sont tombées en recouvrement ce mois-ci, pour <strong>${U.euros(d.eurEntrees)}</strong> ;`,
            `<button class="flux-lien" data-flux="sorties">${U.nombre(d.nbSorties)}</button>`,
            `en sont sorties, pour <strong>${U.euros(d.eurSorties)}</strong>.`,
        ];
        if (delta == null) {
            phrase.push(`Le stock s'établit à <strong>${U.euros(d.eurStock)}</strong> `
                + `sur ${U.nombre(d.nbStock)} factures.`);
        } else if (delta === 0) {
            phrase.push(`Le stock n'a pas bougé : <strong>${U.euros(d.eurStock)}</strong>.`);
        } else {
            phrase.push(`Le stock a <span class="${sens}">${delta > 0 ? 'monté' : 'baissé'} de `
                + `${U.euros(Math.abs(delta))}</span>`
                + (deltaNb ? ` (${deltaNb > 0 ? '+' : '−'}${U.nombre(Math.abs(deltaNb))} factures)` : '')
                + ` depuis ${U.moisLabel(p.mois)}, à <strong>${U.euros(d.eurStock)}</strong>.`);
        }
        el.innerHTML = phrase.join(' ');

        $$('.flux-lien', el).forEach(b => b.addEventListener('click', () => {
            const quoi = b.dataset.flux;
            const items = quoi === 'entrees' ? d.entrees : d.sorties;
            const titre = quoi === 'entrees'
                ? `Tombées en recouvrement en ${U.moisLabel(d.mois)}`
                : `Sorties du recouvrement en ${U.moisLabel(d.mois)}`;
            const contexte = quoi === 'entrees'
                ? "Échues dans le mois et non réglées à leur échéance. Une facture réglée avant son "
                  + "échéance n'y figure pas : elle n'est jamais entrée en retard."
                : "Encaissées dans le mois, après leur échéance. C'est ce que le recouvrement a "
                  + 'fait rentrer.';
            rendreApresClic(() => montrerFacturesListe(titre, items, contexte,
                { onExport: rows => exporterFacturesSimple(rows, titre) }));
        }));
    }

    /**
     * La bad debt : deux tuiles jumelles, une note, et le détail replié.
     *
     * La part affichée rapporte le MONTANT FACTURÉ de ces créances au reste à
     * encaisser, qui se somme lui aussi sur le montant facturé. Rapporter le
     * reste dû à l'encours total mêlerait deux grandeurs de nature différente.
     */
    function rendreBadDebt(data) {
        const hote = $('#bad-debt-kpi');
        if (!hote) return;
        const S = seuilBadDebt();
        const v = X.vueEnsemble(data, state.filtres.dateRef);
        const bd = X.badDebt(data, S);
        const rec = X.recuperationAuDela(data, S);
        const mois = Math.round(S / 30);

        const titre = $('#bad-debt-titre');
        if (titre) titre.textContent = `Ce qui attend depuis plus de ${U.nombre(mois)} mois`;
        const seuil = $('#bad-debt-seuil');
        if (seuil) {
            seuil.textContent = `seuil : ${U.nombre(S)} jours d'échéance dépassée, soit ${mois} mois`
                + ' — réglable dans Données › Options de calcul';
        }

        const tuile = (o) => `
            <${o.items && o.items.length ? 'button' : 'div'} class="kpi-card${o.items && o.items.length ? ' kpi-cliquable' : ''}"
                ${o.items && o.items.length ? `data-bd="${o.cle}" title="Voir ces factures"` : ''}>
                <div class="kpi-icon ${o.icone}">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                </div>
                <div class="kpi-data">
                    <span class="kpi-label">${U.escapeHtml(o.label)}</span>
                    <span class="kpi-value">${o.valeur}</span>
                    <span class="kpi-sub">${o.sub}</span>
                    <span class="kpi-seuil">${o.seuil}</span>
                </div>
            </${o.items && o.items.length ? 'button' : 'div'}>`;

        hote.innerHTML = [
            tuile({
                cle: 'bad', icone: 'kpi-red', items: bd.items,
                label: `Créances de plus de ${mois} mois`,
                valeur: U.euros(bd.euros),
                sub: `${U.nombre(bd.nb)} factures · ${U.pourcent(X.pct(bd.euros, v.encoursTotal), 1)} `
                    + `du reste à encaisser · reste réellement dû ${U.euros(bd.resteDuBD)}`,
                seuil: `échues depuis plus de ${U.nombre(S)} jours à la date d'arrêté`
                    + (bd.nbQualifiees
                        ? ` · dont ${U.nombre(bd.nbQualifiees)} déjà en contentieux ou en perte `
                          + `(${U.euros(bd.eurQualifiees)})`
                        : ' · aucune n’est encore en contentieux ni en perte'),
            }),
            tuile({
                cle: 'rec', icone: 'kpi-green', items: rec.recuperees,
                label: `Ce qui finit par rentrer au-delà de ${mois} mois`,
                valeur: rec.nbRec + rec.nbImp ? U.pourcent(rec.taux, 1) : '—',
                sub: rec.nbRec + rec.nbImp
                    ? `${U.euros(rec.eurRec)} rentrés contre ${U.euros(rec.eurImp)} encore dus · `
                      + `${U.pourcent(rec.tauxNb, 1)} en nombre (${U.nombre(rec.nbRec)} sur `
                      + `${U.nombre(rec.nbRec + rec.nbImp)})`
                    : 'aucune créance n’a dépassé ce seuil sur ce périmètre',
                seuil: 'part, en euros, des créances ayant dépassé le seuil qui ont été encaissées',
            }),
        ].join('');

        $$('[data-bd]', hote).forEach(b => b.addEventListener('click', () => {
            const bad = b.dataset.bd === 'bad';
            const items = bad ? bd.items : rec.recuperees;
            const titre = bad ? `Créances de plus de ${mois} mois`
                              : `Récupérées au-delà de ${mois} mois`;
            rendreApresClic(() => montrerFacturesListe(titre, items,
                bad ? `Échues depuis plus de ${U.nombre(S)} jours et toujours pas encaissées.`
                    : `Encaissées alors que l'échéance était dépassée de plus de ${U.nombre(S)} jours.`,
                { onExport: rows => exporterFacturesSimple(rows, titre) }));
        }));

        // La note dit pourquoi la tuile et le dernier point de la courbe ne
        // tombent pas sur le même chiffre : la tuile se lit sur l'état
        // d'aujourd'hui, le point recule dans le temps et se lit donc sur la
        // date de règlement. L'écart est exactement cette population-là.
        const note = $('#bad-debt-note');
        if (note) note.innerHTML = noteHistoriqueIncomplet(data)
            || '<strong>Toutes les factures réglées portent leur date de règlement :</strong> la '
               + 'tuile ci-dessus et le dernier point de la courbe du détail tombent donc sur le '
               + 'même chiffre.';

        rendreBadDebtDetail(data, S, bd);
    }

    /** Le détail replié : par dispositif sur les cinq tranches, puis la courbe. */
    function rendreBadDebtDetail(data, S, bd) {
        const el = $('#bad-debt-table');
        if (!el) return;
        // Les tranches au-delà du SEUIL, et non d'un 360 écrit en dur : à
        // 6 mois, les créances de 181 à 360 jours comptaient dans le total
        // sans tomber dans aucune colonne — un chiffre qu'on ne pouvait
        // ouvrir nulle part.
        const TRANCHES = R.AGING_BUCKETS.filter(b => b.min > S);
        const par = new Map();
        for (const f of bd.items) {
            const cle = f.financement || 'INCONNU';
            let l = par.get(cle);
            if (!l) {
                l = { cle, label: R.getRule(cle, state.rules).label, items: [],
                      nb: 0, euros: 0, resteDu: 0, nbQualif: 0, eurQualif: 0 };
                TRANCHES.forEach(t => { l['nb_' + t.key] = 0; l['eur_' + t.key] = 0; l['items_' + t.key] = []; });
                par.set(cle, l);
            }
            l.items.push(f); l.nb++; l.euros += f.montant || 0; l.resteDu += f.encours || 0;
            if (f.etape === 'CONTENTIEUX' || f.etape === 'PERTE') { l.nbQualif++; l.eurQualif += f.montant || 0; }
            const t = f.bucket;
            if (t && TRANCHES.some(x => x.key === t.key)) {
                l['nb_' + t.key]++; l['eur_' + t.key] += f.montant || 0; l['items_' + t.key].push(f);
            }
        }
        const rows = [...par.values()].sort((a, b) => b.euros - a.euros);
        const cellule = (cle) => ({
            key: 'eur_' + cle, label: (R.AGING_BUCKETS.find(b => b.key === cle) || {}).label,
            align: 'right',
            format: (v, r) => v
                ? `<button class="cell-lien" data-tranche="${cle}" data-fin="${U.escapeHtml(r.cle)}">`
                  + `${U.eurosCourt(v)}<span class="cell-mini">${U.nombre(r['nb_' + cle])} fact.</span></button>`
                : '<span class="ag-zero">·</span>',
        });

        const note = $('#bad-debt-detail-note');
        if (note) {
            note.innerHTML = `Les cinq tranches au-delà de douze mois. Leur somme vaut exactement le `
                + `montant de la tuile, parce que la tranche « 12 à 18 mois » commence à 361 jours et `
                + `que le seuil est à ${U.nombre(S)}`
                + (S === 360 ? '' : ' — en déplaçant le seuil, les deux cessent de coïncider')
                + `. La colonne <strong>déjà qualifié</strong> dit ce qui est parti en contentieux ou `
                + `en perte : une décision ne se prend pas sans le savoir.`;
        }

        el.innerHTML = U.table([
            { key: 'label', label: 'Type de financement' },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
            { key: 'euros', label: 'Montant facturé', align: 'right', format: U.euros },
            { key: 'resteDu', label: 'Reste dû', align: 'right', format: U.euros },
            { key: 'eurQualif', label: 'Déjà qualifié', align: 'right',
              title: 'Déjà en contentieux ou en perte',
              format: (v, r) => v ? `${U.eurosCourt(v)}<span class="cell-mini">${U.nombre(r.nbQualif)} fact.</span>`
                                  : '<span class="ag-zero">·</span>' },
        ].concat(TRANCHES.map(t => cellule(t.key))), rows, {
            vide: `Aucune créance au-delà de ${U.nombre(S)} jours sur ce périmètre.`,
            total: {
                label: 'Total général', nb: U.nombre(bd.nb), euros: U.euros(bd.euros),
                resteDu: U.euros(bd.resteDuBD), eurQualif: U.euros(bd.eurQualifiees),
            },
        });

        $$('.cell-lien', el).forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const r = rows.find(x => x.cle === b.dataset.fin);
            if (!r) return;
            const items = r['items_' + b.dataset.tranche];
            const tr = R.AGING_BUCKETS.find(x => x.key === b.dataset.tranche);
            rendreApresClic(() => montrerFacturesListe(
                `${r.label} — ${tr ? tr.label : ''}`, items,
                'Créances échues depuis cette tranche d’ancienneté et toujours pas encaissées.',
                { onExport: rows2 => exporterFacturesSimple(rows2, `${r.label} ${tr ? tr.label : ''}`) }));
        }));

        // Une ligne cliquée recalcule la courbe sur ce dispositif seul.
        U.bindTable(el, rows, { onRowClick: r => {
            state.ui.badDebtFin = state.ui.badDebtFin === r.cle ? null : r.cle;
            rendreCourbeBadDebt(data, S);
        } });
        rendreCourbeBadDebt(data, S);
    }

    function rendreCourbeBadDebt(data, S) {
        const fin = state.ui.badDebtFin;
        const jeu = fin ? data.filter(f => (f.financement || 'INCONNU') === fin) : data;
        const serie = derniersMois(X.badDebtParMois(jeu, moisEcheanceDispo(jeu), S, state.filtres.dateRef));
        if (!serie.length) { U.chart('chart-bad-debt', videConfig('Aucun mois exploitable')); return; }
        const titre = fin
            ? `${R.getRule(fin, state.rules).label} — cliquez à nouveau la ligne pour revenir à tout`
            : 'Tous dispositifs — cliquez une ligne du tableau pour en isoler un';
        U.chart('chart-bad-debt', {
            type: 'line',
            data: {
                labels: serie.map(r => U.moisLabel(r.mois, true)),
                datasets: [{
                    label: 'Échu depuis plus de ' + U.nombre(S) + ' jours',
                    data: serie.map(r => r.euros),
                    borderColor: U.couleurs.retard, backgroundColor: 'rgba(244,116,88,.14)',
                    fill: true, tension: .25, pointRadius: 3,
                }],
            },
            options: {
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const pt = serie[els[0].index];
                    rendreApresClic(() => montrerFacturesListe(
                        `Bad debt à fin ${U.moisLabel(pt.mois)}`, pt.items,
                        `Échues depuis plus de ${U.nombre(S)} jours au ${U.dateFR(pt.fin)}, et non `
                        + 'réglées à cette date-là.',
                        { onExport: rows => exporterFacturesSimple(rows, 'Bad debt ' + pt.mois) }));
                },
                scales: {
                    x: { grid: { display: false }, title: { display: true, text: titre } },
                    y: { grid: U.grille, ticks: { callback: v => U.eurosCourt(v) } },
                },
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: {
                        label: ctx => U.euros(ctx.parsed.y),
                        afterBody: it => {
                            const p = serie[it[0].dataIndex];
                            return ['', `${U.nombre(p.nb)} factures`,
                                `soit ${U.pourcent(X.pct(p.euros, p.eurStock), 1)} du stock impayé du mois`];
                        },
                    } },
                },
            },
        });
    }

    // ══════════════════════════════════════════════
    //  ACTE II — Quand mes clients payent
    // ══════════════════════════════════════════════

    /**
     * La partition de l'encaissé, en QUATRE parts et non en deux.
     *
     * L'état « Payée » est posé par défaut quand la date de règlement manque :
     * une partition à deux termes range donc dans « avant l'échéance » des
     * factures dont rien ne l'atteste. C'est une catégorie tampon déguisée.
     * Les deux dernières parts la défont, et elles s'ouvrent : ce sont les
     * deux files de travail que cet acte crée.
     */
    function rendreEncaissements(data) {
        const hote = $('#regl-kpi');
        if (!hote) return;
        const payees = data.filter(f => f.paye);
        const lots = {
            avant: payees.filter(f => f.retardJours != null && f.retardJours <= 0),
            apres: payees.filter(f => f.etat === 'Payée en retard'),
            sansEch: payees.filter(f => !f.dateEcheance),
            sansDate: payees.filter(f => f.dateEcheance && !f.datePaiementEffective),
        };
        const eur = o => X.sum(o, f => f.montant || 0);
        const total = eur(payees);
        const parts = [
            { cle: 'avant', label: "Réglées avant l'échéance", couleur: U.couleurs.paye,
              aide: "L'argent est arrivé au plus tard le jour de l'échéance." },
            { cle: 'apres', label: "Réglées après l'échéance", couleur: U.couleurs.payeRetard,
              aide: "L'argent est arrivé après la date : le retard a été subi, il est rentré depuis." },
            { cle: 'sansEch', label: 'Réglées sans échéance calculable', couleur: U.couleurs.nonEchue,
              aide: "Aucune règle de délai n'a pu dater ces factures : on ne peut rien dire de leur ponctualité." },
            { cle: 'sansDate', label: 'Réglées sans date de règlement connue', couleur: '#78736C',
              aide: "L'échéance est connue, mais pas la date d'encaissement : la ponctualité n'est pas mesurable." },
        ].map(p => Object.assign(p, {
            items: lots[p.cle], nb: lots[p.cle].length, euros: eur(lots[p.cle]),
            part: X.pct(eur(lots[p.cle]), total),
        }));

        const titre = $('#regl-titre');
        if (titre) titre.textContent = "Comment l'encaissé est arrivé";
        const hint = $('#regl-hint');
        if (hint) {
            hint.innerHTML = `Dénominateur : <strong>l'encaissé</strong>, soit ${U.euros(total)} sur `
                + `${U.nombre(payees.length)} factures réglées, au montant facturé — et non le `
                + `portefeuille du premier acte. Les quatre parts s'excluent et totalisent 100 %. `
                + `Base de mois retenue par le filtre : `
                + `<strong>${U.escapeHtml(libelleBaseMois())}</strong>.`;
        }

        if (!total) {
            hote.innerHTML = '<p class="carte-vide">Aucune facture réglée sur ce périmètre : '
                + 'il n’y a rien à répartir.</p>';
            return;
        }

        hote.innerHTML =
            '<div class="barre-parts">'
            + parts.filter(p => p.euros > 0).map(p =>
                `<button data-part="${p.cle}" style="background:${p.couleur};flex:${p.euros}"
                         title="${U.escapeHtml(p.label)} — ${U.escapeHtml(p.aide)}">`
                + (p.part >= 7 ? U.pourcent(p.part, 0) : '') + '</button>').join('')
            + '</div>'
            + '<div class="barre-legende">'
            + parts.map(p => `<span><span class="pastille" style="background:${p.couleur}"></span>`
                + `${U.escapeHtml(p.label)} — <b>${U.euros(p.euros)}</b> · ${U.nombre(p.nb)} factures · `
                + `${U.pourcent(p.part, 1)}</span>`).join('')
            + '</div>';

        $$('[data-part]', hote).forEach(b => b.addEventListener('click', () => {
            const p = parts.find(x => x.cle === b.dataset.part);
            if (!p) return;
            rendreApresClic(() => montrerFacturesListe(p.label, p.items, p.aide,
                { onExport: rows => exporterFacturesSimple(rows, p.label) }));
        }));

        const note = $('#regl-note');
        if (note) {
            const aQualifier = parts[2].nb + parts[3].nb;
            note.hidden = !aQualifier;
            note.innerHTML = aQualifier
                ? `<p><strong>${U.nombre(aQualifier)} factures réglées (${U.euros(parts[2].euros + parts[3].euros)}) `
                  + `ne se mesurent pas.</strong> ${U.nombre(parts[2].nb)} n'ont pas d'échéance calculable, `
                  + `${U.nombre(parts[3].nb)} n'ont pas de date de règlement. Elles ne sont pas rangées `
                  + `d'office du côté des bons payeurs : les deux parts s'ouvrent, et c'est la seule `
                  + `file de travail que ce bloc crée.</p>`
                : '';
        }
    }

    /** Le libellé de la base de mois retenue par le filtre. */
    function libelleBaseMois() {
        return ({ echeance: "date d'échéance", facture: 'date de facture', paiement: 'date de paiement' })[
            state.filtres.baseMois] || "date d'échéance";
    }

    /**
     * Avant ou après l'échéance, par type de financement.
     *
     * Le terme accordé est la note de la règle du dispositif : c'est la seule
     * référence qui existe, et c'est la colonne voisine de l'écart constaté
     * qui tranche entre relancer plus tôt et renégocier. L'écart médian porte
     * son effectif, parce qu'il n'est pas celui de la ligne : une facture
     * réglée sans date de règlement ne s'y mesure pas.
     */
    function rendreReglementsEcheance(data) {
        const el = $('#regl-financements');
        if (!el) return;
        const rows = X.reglementsParEcheance(data, state.rules);
        const v = X.vueEnsemble(data, state.filtres.dateRef);
        const lien = (cle, champNb, champEur, items) => (vEur, r) => {
            const nb = r[champNb];
            if (!nb) return '<span class="ag-zero">·</span>';
            return `<button class="cell-lien" data-rg="${cle}" data-fin="${U.escapeHtml(r.cle)}">`
                + `${U.eurosCourt(vEur)}<span class="cell-mini">${U.nombre(nb)} fact.</span></button>`;
        };

        el.innerHTML = U.table([
            { key: 'label', label: 'Financement' },
            // C'est la référence que l'écart voisin met à l'épreuve : la
            // couper à trois mots lui ôterait sa raison d'être.
            { key: 'terme', label: 'Terme accordé',
              title: 'La règle de délai du dispositif, telle qu’elle est écrite',
              format: v2 => `<span class="cell-terme">${U.escapeHtml(v2 || '—')}</span>` },
            { key: 'eurAvant', label: 'Avant échéance', align: 'right', format: lien('avant', 'nbAvant') },
            { key: 'eurApres', label: 'Après échéance', align: 'right', format: lien('apres', 'nbApres') },
            { key: 'eurSansEcheanceReglees', label: 'Sans échéance', align: 'right',
              title: 'Réglées, mais aucune règle n’a pu dater la facture',
              format: lien('sansEch', 'nbSansEcheanceReglees') },
            { key: 'eurSansDateReglement', label: 'Sans date', align: 'right',
              title: 'Échéance connue, date d’encaissement absente : la ponctualité n’est pas mesurable',
              format: lien('sansDate', 'nbSansDateReglement') },
            { key: 'partApresEur', label: '% après', align: 'right',
              title: 'Part, en euros, du mesurable qui est arrivé après l’échéance',
              format: (v2, r) => (r.nbAvant + r.nbApres)
                  ? `<span class="${v2 > 50 ? 'cell-danger' : ''}">${U.pourcent(v2, 1)}</span>`
                  : '<span class="ag-zero">·</span>' },
            { key: 'ecartMedian', label: 'Écart médian', align: 'right',
              title: 'Négatif : payé avant l’échéance. Positif : après.',
              format: (v2, r) => v2 == null ? '<span class="ag-zero">·</span>'
                  : `<span class="${v2 > 0 ? 'cell-danger' : ''}">${v2 > 0 ? '+' : ''}${U.jours(v2)}`
                    + `</span><span class="cell-mini">sur ${U.nombre(r.nbEcarts)} mesurables</span>` },
            { key: 'nbTotal', label: 'Réglées', align: 'right', format: U.nombre },
        ], rows, {
            vide: 'Aucune facture réglée sur ce périmètre.',
            // Le filet : la somme des lignes retombe sur l'encaissé du premier
            // acte, aux deux grandeurs près. Si elle n'y retombe pas, c'est
            // qu'une facture est comptée deux fois.
            // Le corps écrit « · » pour un zéro ; le pied écrivait « 0 € ».
            // Deux conventions pour la même valeur dans le même tableau se
            // lisent comme deux choses différentes.
            total: (() => {
                const z = (n) => n ? U.euros(n) : '<span class="ag-zero">·</span>';
                return {
                    label: 'Total général',
                    eurAvant: z(X.sum(rows, r => r.eurAvant)),
                    eurApres: z(X.sum(rows, r => r.eurApres)),
                    eurSansEcheanceReglees: z(X.sum(rows, r => r.eurSansEcheanceReglees)),
                    eurSansDateReglement: z(X.sum(rows, r => r.eurSansDateReglement)),
                    nbTotal: `${U.nombre(v.nbPayees)} · ${U.euros(v.eurosPayees)}`,
                };
            })(),
        });

        $$('.cell-lien', el).forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const r = rows.find(x => x.cle === b.dataset.fin);
            if (!r) return;
            const lots = { avant: ['avant', "Réglées avant l'échéance"],
                           apres: ['apres', "Réglées après l'échéance"],
                           sansEch: ['sansEch', 'Réglées sans échéance calculable'],
                           sansDate: ['sansDate', 'Réglées sans date de règlement'] };
            const [champ, titre] = lots[b.dataset.rg];
            rendreApresClic(() => montrerFacturesListe(`${r.label} — ${titre.toLowerCase()}`, r[champ],
                `Terme accordé par la règle du dispositif : ${r.terme || 'non renseigné'}.`,
                { onExport: rows2 => exporterFacturesSimple(rows2, `${r.label} ${titre}`) }));
        }));
        U.bindTable(el, rows, { onRowClick: r => {
            state.filtres.financements = new Set([r.cle]);
            state.ui.page = 1;
            ouvrirOnglet('factures');
        } });
    }

    /** L'écart à l'échéance : la médiane à côté de la moyenne, et son effectif. */
    function rendreEcartEcheance(v) {
        const el = $('#ecart-echeance-kpi');
        if (!el) return;
        const med = v.ecartEcheanceMedian, moy = v.ecartEcheanceMoyen;
        const phrase = med == null
            ? 'Aucune facture réglée ne porte à la fois une échéance et une date de règlement.'
            : med > 0
                ? `la moitié de ce qui rentre arrive plus de ${U.jours(med)} après l'échéance`
                : med < 0
                    ? `la moitié de ce qui rentre arrive plus de ${U.jours(-med)} avant l'échéance`
                    : "la moitié de ce qui rentre arrive le jour même de l'échéance";
        el.innerHTML = `
            <div class="kpi-card">
                <div class="kpi-icon ${med != null && med > 0 ? 'kpi-red' : 'kpi-green'}">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="2" x2="12" y2="22"/><polyline points="7 7 12 2 17 7"/></svg>
                </div>
                <div class="kpi-data">
                    <span class="kpi-label">Écart à l'échéance</span>
                    <span class="kpi-value">${med == null ? '—' : (med > 0 ? '+' : '') + U.jours(med)}</span>
                    <span class="kpi-sub">médiane · moyenne ${moy == null ? '—' : (moy > 0 ? '+' : '') + U.jours(moy)}
                        · sur ${U.nombre(v.nbEcartMesurable)} factures mesurables</span>
                    <span class="kpi-seuil">objectif : zéro jour — ${U.escapeHtml(phrase)}</span>
                </div>
            </div>`;
    }

    /**
     * Ce qui bascule en recouvrement, et ce qui en revient.
     *
     * Deux taux par dispositif, sur la même assiette échue : la bascule est la
     * part du facturé échu qui a connu du retard ; la rentrée est la part de
     * ce retard qui a fini par être encaissée. Son dénominateur est exactement
     * le numérateur de la bascule — les deux barres sont donc cohérentes par
     * construction.
     */
    function rendreBasculeRentree(fins) {
        const MIN = 5;
        const rows = (fins || []).filter(r => r.nbAssiette >= MIN)
            .map(r => Object.assign({}, r, {
                rentree: X.pct(r.eurPayeeRetard, r.eurPayeeRetard + r.eurEnRetard),
            }))
            .sort((a, b) => b.tauxCohorteEur - a.tauxCohorteEur)
            .slice(0, 12);
        if (!rows.length) {
            U.chart('chart-bascule-rentree', videConfig(
                `Aucun dispositif n'atteint ${MIN} factures échues sur ce périmètre`));
            return;
        }
        U.chart('chart-bascule-rentree', {
            type: 'bar',
            data: {
                labels: rows.map(r => r.label),
                datasets: [
                    // Rouge pour la mauvaise nouvelle, vert pour la bonne : les
                    // deux teintes chaudes d'avant se ressemblaient trop pour
                    // qu'on sache, d'un coup d'œil, laquelle on souhaite longue.
                    { label: 'Tombe en retard', data: rows.map(r => r.tauxCohorteEur),
                      backgroundColor: U.couleurs.retard, borderRadius: 3 },
                    { label: 'Finit quand même par rentrer', data: rows.map(r => r.rentree),
                      backgroundColor: U.couleurs.paye, borderRadius: 3 },
                ],
            },
            options: {
                maintainAspectRatio: false, indexAxis: 'y',
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const r = rows[els[0].index];
                    const bascule = els[0].datasetIndex === 0;
                    const items = bascule
                        ? r.items.filter(f => f.etat === 'En retard' || f.etat === 'Payée en retard')
                        : r.items.filter(f => f.etat === 'Payée en retard');
                    rendreApresClic(() => montrerFacturesListe(
                        `${r.label} — ${bascule ? 'passées par le retard' : 'revenues du retard'}`,
                        items,
                        bascule ? "Factures échues qui ont connu du retard, réglées depuis ou non."
                                : 'Factures échues en retard qui ont fini par être encaissées.',
                        { onExport: rows2 => exporterFacturesSimple(rows2, r.label) }));
                },
                scales: {
                    // LES DEUX BARRES N'ONT PAS LE MÊME DÉNOMINATEUR.
                    //
                    // La rouge se calcule sur tout ce qui est arrivé à échéance,
                    // la verte sur les seules retardataires. Partageant un axe,
                    // leurs longueurs s'invitaient à une comparaison qui n'a pas
                    // de sens. L'axe le dit maintenant, et l'infobulle redit à
                    // chaque fois sur quoi le pourcentage est pris.
                    x: { grid: U.grille, max: 100, ticks: { callback: v => v + ' %' },
                         title: { display: true, color: '#78736C',
                             text: 'rouge : sur 100 € arrivés à échéance   ·   '
                                 + 'vert : sur 100 € qui étaient en retard' } },
                    y: { grid: { display: false } },
                },
                plugins: {
                    legend: { position: 'bottom' },
                    tooltip: { callbacks: {
                        label: ctx => `${ctx.dataset.label} : ${U.pourcent(ctx.parsed.x, 1)}`
                            + (ctx.datasetIndex === 0
                                ? ' du montant arrivé à échéance'
                                : ' du montant qui était en retard'),
                        afterBody: it => {
                            const r = rows[it[0].dataIndex];
                            return ['', `${U.nombre(r.nbAssiette)} factures échues`,
                                `${U.nombre(r.nbEnRetard)} encore dues · ${U.nombre(r.nbPayeeRetard)} rentrées`];
                        },
                    } },
                },
            },
        });
    }

    /** La part mensuelle de l'encaissement arrivée après l'échéance. */
    function rendrePartApres(data) {
        const r = X.partApresParMois(data);
        const serie = derniersMois(r.rows);
        const note = $('#part-apres-couverture');
        if (note) {
            note.innerHTML = r.eurTotal
                ? `Couverture : ${U.euros(r.eurDatables)} datables sur ${U.euros(r.eurTotal)} encaissés `
                  + `(${U.pourcent(X.pct(r.eurDatables, r.eurTotal), 1)}). Le reste n'a pas de date de `
                  + `règlement et ne peut pas être placé sur un mois.`
                : '';
        }
        if (!serie.length) { U.chart('chart-regl-mois', videConfig('Aucun règlement daté')); return; }
        U.chart('chart-regl-mois', {
            type: 'line',
            data: {
                labels: serie.map(m => U.moisLabel(m.mois, true)),
                datasets: [{
                    label: "Part arrivée après l'échéance",
                    data: serie.map(m => m.partApres),
                    borderColor: U.couleurs.payeRetard, backgroundColor: 'rgba(234,179,8,.14)',
                    fill: true, tension: .25, pointRadius: 3,
                }],
            },
            options: {
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                onClick: (evt, els) => {
                    if (!els.length) return;
                    const m = serie[els[0].index];
                    rendreApresClic(() => montrerFacturesListe(
                        `Encaissé en ${U.moisLabel(m.mois)}`, m.items,
                        `${U.nombre(m.nbApres)} factures sur ${U.nombre(m.nbAvant + m.nbApres)} sont `
                        + `arrivées après leur échéance.`,
                        { onExport: rows => exporterFacturesSimple(rows, 'Encaissé ' + m.mois) }));
                },
                scales: {
                    x: { grid: { display: false } },
                    y: { grid: U.grille, max: 100, ticks: { callback: v => v + ' %' } },
                },
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: {
                        label: ctx => U.pourcent(ctx.parsed.y, 1) + ' après échéance',
                        afterBody: it => {
                            const m = serie[it[0].dataIndex];
                            return ['', `${U.euros(m.eurApres)} après · ${U.euros(m.eurAvant)} avant`,
                                `${U.nombre(m.nbApres + m.nbAvant)} factures datées`];
                        },
                    } },
                },
            },
        });
    }

    // ══════════════════════════════════════════════
    //  ACTE III — Depuis combien de temps j'attends
    // ══════════════════════════════════════════════

    /**
     * La troisième tuile de l'acte, et les deux écarts au dernier mois clos.
     *
     * Les deux écarts sont lus DES DEUX CÔTÉS sur la même définition — celle
     * du flux — et jamais entre un point de flux et une tuile d'état : le
     * stock du flux tient pour impayée toute facture marquée payée sans date
     * de règlement, et comparer deux définitions différentes serait la
     * catégorie tampon déguisée en variation.
     */
    function rendreRetardTuiles(data, v) {
        const flux = X.fluxRecouvrement(data, moisEcheanceDispo(data), state.filtres.dateRef);
        const clos = flux.filter(r => X.moisComplet(r.mois, state.filtres.dateRef));
        const avant = clos.length > 1 ? clos[clos.length - 2] : null;
        const dernier = clos.length ? clos[clos.length - 1] : null;

        const ecart = (sel, valeur, unite) => {
            const el = $(sel);
            if (!el) return;
            if (valeur == null) { el.textContent = ''; return; }
            const signe = valeur > 0 ? '+' : valeur < 0 ? '−' : '';
            const classe = valeur > 0 ? 'flux-hausse' : valeur < 0 ? 'flux-baisse' : '';
            el.innerHTML = `<span class="${classe}">${signe}${unite(Math.abs(valeur))}</span>`
                + ` ${U.escapeHtml(entreLesDeux)}`;
        };

        const dRetard = (avant && dernier && avant.retardMoyenStock != null && dernier.retardMoyenStock != null)
            ? dernier.retardMoyenStock - avant.retardMoyenStock : null;
        const partVieux = r => (r && r.eurStock > 0) ? (r.eurStockVieux / r.eurStock) * 100 : null;
        const dPartVieux = (partVieux(dernier) != null && partVieux(avant) != null)
            ? partVieux(dernier) - partVieux(avant) : null;

        // Le sous-titre du retard moyen porte déjà médiane et max : l'écart
        // au mois clos s'y ajoute plutôt que de l'écraser.
        // « de août » ne s'écrit pas : un mois qui commence par une voyelle
        // prend l'élision, et avril, août et octobre sont dans ce cas.
        const depuis = (m) => {
            const t = U.moisLabel(m, true);
            return (/^[aeiouéè]/i.test(t) ? "d'" : 'de ') + t;
        };
        const entreLesDeux = (avant && dernier)
            ? `${depuis(avant.mois)} à ${U.moisLabel(dernier.mois, true)}`
            : '';
        const sub = $('#kpi-retard-moyen-sub');
        if (sub && dRetard != null) {
            const ecartTexte = ` · <span class="${dRetard > 0 ? 'flux-hausse' : 'flux-baisse'}">`
                + `${dRetard > 0 ? '+' : '−'}${U.jours(Math.abs(dRetard))}</span>`
                + ` ${U.escapeHtml(entreLesDeux)}`;
            // Le sous-titre se termine par une phrase d'explication en bloc :
            // ajouté après elle, l'écart tomberait à la ligne, loin du chiffre
            // qu'il commente. Il se glisse donc juste avant.
            const i = sub.innerHTML.indexOf('<span class="cell-mini"');
            sub.innerHTML = i === -1 ? sub.innerHTML + ecartTexte
                : sub.innerHTML.slice(0, i) + ecartTexte + sub.innerHTML.slice(i);
        }

        const el = $('#kpi-vieux');
        if (el) {
            el.textContent = U.euros(v.eurosEnRetardVieux);
            const s = $('#kpi-vieux-sub');
            if (s) {
                s.innerHTML = `${U.nombre(v.nbEnRetardVieux)} factures · `
                    + `${U.pourcent(v.tauxEnRetardVieux, 1)} du montant en retard`
                    // Un écart entre deux pourcentages se compte en POINTS :
                    // l'écrire « % » laisserait croire à une variation relative.
                    + (dPartVieux != null
                        ? ` · <span class="${dPartVieux > 0 ? 'flux-hausse' : 'flux-baisse'}">`
                          + `${dPartVieux > 0 ? '+' : '−'}${Math.abs(dPartVieux).toFixed(1).replace('.', ',')} `
                          + `point${Math.abs(dPartVieux) >= 2 ? 's' : ''} de part</span> `
                          + `${U.escapeHtml(entreLesDeux)}`
                        : '')
                    + (v.nbEnRetardVieuxQualifie
                        ? ` · dont ${U.nombre(v.nbEnRetardVieuxQualifie)} en contentieux ou en perte`
                        : '');
            }
        }
        rendreFranchissements(avant, dernier);
    }

    /** Les créances qui ont franchi les six mois depuis le dernier arrêté clos. */
    function rendreFranchissements(avant, dernier) {
        const el = $('#franchissements');
        if (!el) return;
        if (!avant || !dernier) {
            el.innerHTML = '<p class="carte-vide">Il faut deux mois clos pour dire ce qui vient de '
                + 'franchir le seuil ; l’historique chargé n’en compte pas assez.</p>';
            return;
        }
        const vus = new Set(avant.stock.filter(f => R.diffDays(avant.fin, f.dateEcheance) > 180));
        const entrants = dernier.stock.filter(f =>
            R.diffDays(dernier.fin, f.dateEcheance) > 180 && !vus.has(f));
        if (!entrants.length) {
            el.innerHTML = `<p class="carte-vide">Aucune créance n’a franchi les six mois entre `
                + `${U.escapeHtml(U.moisLabel(avant.mois))} et ${U.escapeHtml(U.moisLabel(dernier.mois))}.</p>`;
            return;
        }
        const rows = entrants.slice().sort((a, b) => (b.montant || 0) - (a.montant || 0));
        el.innerHTML = `<p class="fv-hint">${U.nombre(rows.length)} créances `
            + `(${U.euros(X.sum(rows, f => f.montant))}) ont franchi les six mois entre `
            + `${U.escapeHtml(U.moisLabel(avant.mois))} et ${U.escapeHtml(U.moisLabel(dernier.mois))}.</p>`
            + U.table([
                { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                { key: 'client', label: 'Client', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'montant', label: 'Montant', align: 'right', format: U.euros },
                { key: 'dateEcheance', label: 'Échéance', align: 'center', format: v => v ? U.dateFR(v) : '—' },
                { key: 'retardJours', label: 'Retard', align: 'right', format: U.pastilleRetard },
                // Le classement se survole : sa source y est écrite, et un
                // signal approximatif se signale plutôt que de se taire.
                { key: 'financement', label: 'Financement',
                  format: (v, r) => `<span title="${U.escapeHtml(r.origineFinancement
                        || 'Origine du classement inconnue')}"`
                    + `${r.financementFiable === false ? ' class="fin-approx"' : ''}>`
                    + `${U.escapeHtml(v ? R.getRule(v, state.rules).label : '—')}</span>` },
            ], rows.slice(0, 25), { vide: '', onRowClick: true })
            + (rows.length > 25 ? `<p class="fv-hint">25 premières sur ${U.nombre(rows.length)}.</p>` : '');
        U.bindTable(el, rows.slice(0, 25), { onRowClick: f => ouvrirFiche(f) });
    }

    /** Le retard par type de financement — l'axe de travail déclaré. */
    function rendreRetardFinancements(fins, data) {
        const el = $('#retard-financements');
        if (!el) return;
        const vieux = new Map();
        for (const f of data) {
            if (f.etat !== 'En retard' || !(f.retardJours > 180)) continue;
            const c = f.financement || 'INCONNU';
            const o = vieux.get(c) || { nb: 0, euros: 0, items: [] };
            o.nb++; o.euros += f.montant || 0; o.items.push(f);
            vieux.set(c, o);
        }
        const rows = (fins || []).filter(r => r.nbEnRetard)
            .map(r => {
                const o = vieux.get(r.key) || { nb: 0, euros: 0, items: [] };
                return Object.assign({}, r, {
                    nbVieux: o.nb, eurVieux: o.euros, itemsVieux: o.items,
                    partVieux: X.pct(o.euros, r.eurEnRetard),
                });
            })
            .sort((a, b) => b.eurEnRetard - a.eurEnRetard);
        if (!rows.length) {
            el.innerHTML = '<p class="carte-vide">Aucune facture en retard sur ce périmètre.</p>';
            return;
        }
        const max = Math.max(...rows.map(r => r.eurEnRetard));
        el.innerHTML = U.table([
            { key: 'label', label: 'Type de financement' },
            { key: 'eurEnRetard', label: 'Encore dû, en retard', align: 'right',
              format: (v, r) => `${U.eurosCourt(v)} ${U.barre(v, max, U.couleurs.retard)}`
                  + `<span class="cell-mini">${U.nombre(r.nbEnRetard)} factures</span>` },
            { key: 'retardMoyen', label: 'Retard moyen', align: 'right', format: U.jours },
            { key: 'retardMoyenPondere', label: 'Pondéré €', align: 'right',
              title: 'Chaque facture pèse à hauteur de son montant : au-dessus du retard moyen, ce sont les grosses qui traînent',
              format: (v, r) => v == null ? '—'
                  : `<span class="${(r.retardMoyen != null && v > r.retardMoyen + 15) ? 'cell-danger' : ''}">${U.jours(v)}</span>` },
            { key: 'eurVieux', label: 'Plus de six mois', align: 'right',
              format: (v, r) => v
                  ? `<button class="cell-lien" data-vieux="${U.escapeHtml(r.key)}">${U.eurosCourt(v)}`
                    + `<span class="cell-mini">${U.pourcent(r.partVieux, 0)} · ${U.nombre(r.nbVieux)} fact.</span></button>`
                  : '<span class="ag-zero">·</span>' },
        ], rows, { vide: '', onRowClick: true,
            total: { label: 'Total général',
                     eurEnRetard: U.euros(X.sum(rows, r => r.eurEnRetard)),
                     eurVieux: U.euros(X.sum(rows, r => r.eurVieux)) } });

        $$('.cell-lien', el).forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const r = rows.find(x => x.key === b.dataset.vieux);
            if (!r) return;
            rendreApresClic(() => montrerFacturesListe(
                `${r.label} — plus de six mois d'attente`, r.itemsVieux,
                'Échues depuis plus de 180 jours à la date d’arrêté et toujours pas encaissées.',
                { onExport: rows2 => exporterFacturesSimple(rows2, r.label) }));
        }));
        // La ligne ouvre le détail du dispositif plutôt que de filtrer l'écran :
        // « lorsque l'on clique sur un des financements cela doit nous amener à
        // une page avec le % de ce financement en retard par tableau ». Le
        // filtre n'est pas perdu — il est dans le pied de la fenêtre, et le
        // sélecteur « Financement » de la barre le pose toujours.
        U.bindTable(el, rows, { onRowClick: r => montrerDetailFinancement(r.key) });
    }

    // ══════════════════════════════════════════════
    //  ACTE IV — Ce qui change l'ordre de mes appels
    // ══════════════════════════════════════════════

    /**
     * Les clients à appeler, en deux lectures.
     *
     * Les plus gros, et ceux qui payaient il y a trois mois et ne payent plus.
     * Les deux tiennent six lignes, pour que la bascule ne change pas la
     * hauteur de la carte. Le nombre de clients suivis est écrit dans tous les
     * cas : sans lui, un tableau vide se lit comme une mesure en panne au lieu
     * de « aucun décrochage ».
     */
    function rendreClientsAAppeler(data, rowsTop) {
        const el = $('#top-clients');
        if (!el) return;
        const vue = state.ui.topClients === 'degrades' ? 'degrades' : 'gros';
        const titre = $('#top-clients-titre');
        const note = $('#top-clients-note');

        if (vue === 'gros') {
            if (titre) titre.textContent = 'Les clients à appeler — les plus gros';
            if (note) {
                note.innerHTML = 'Classés par montant encore dû et en retard. Cliquez une ligne pour '
                    + 'filtrer tout l’écran sur ce client ; cliquez le nombre de factures pour les voir.';
            }
            const rows = (rowsTop || []).slice(0, 6);
            if (!rows.length) {
                el.innerHTML = '<p class="carte-vide">Aucune facture en retard sur ce périmètre.</p>';
                return;
            }
            const max = rows[0].euros;
            el.innerHTML = U.table([
                { key: 'client', label: 'Client' },
                { key: 'euros', label: 'Montant en retard', align: 'right',
                  format: v => `${U.euros(v)} ${U.barre(v, max, U.couleurs.retard)}` },
                { key: 'nb', label: 'Nb', align: 'right',
                  format: (v, r) => `<button class="cell-lien" data-client="${U.escapeHtml(r.client)}">${U.nombre(v)}</button>` },
                { key: 'retardMoyen', label: 'Retard moyen', align: 'right', format: U.jours },
                { key: 'plusVieille', label: 'Plus ancien', align: 'right', format: v => U.pastilleRetard(v) },
            ], rows, { vide: '', onRowClick: true });
            // Le clic de ligne est déjà pris par le filtre client : la cellule
            // du nombre est donc un bouton, et il intercepte avant de retomber
            // dessus. Sans cela, le nombre serait un compteur sans chemin.
            $$('.cell-lien', el).forEach(b => b.addEventListener('click', (e) => {
                e.stopPropagation();
                const nom = b.dataset.client;
                const items = (state.dernieresFactures || [])
                    .filter(f => f.client === nom && f.etat === 'En retard');
                rendreApresClic(() => montrerFacturesListe(`${nom} — factures en retard`, items,
                    'Échues à la date d’arrêté et toujours pas encaissées.',
                    { onExport: rows2 => exporterFacturesSimple(rows2, nom) }));
            }));
            U.bindTable(el, rows, { onRowClick: r => {
                state.filtres.client = r.client; state.ui.page = 1; rendreTout();
            } });
            return;
        }

        // Seconde lecture : ceux qui se dégradent.
        const c = X.clientsQuiChangent(data, state.filtres.dateRef, 3, -15);
        const fen = (m) => m.length ? `${U.moisLabel(m[m.length - 1], true)} → ${U.moisLabel(m[0], true)}` : '—';
        if (titre) titre.textContent = 'Les clients à appeler — ceux qui se dégradent';
        if (note) {
            note.innerHTML = `Deux fenêtres de trois mois d'échéance comparées : `
                + `<strong>${U.escapeHtml(fen(c.moisRecents))}</strong> contre `
                + `<strong>${U.escapeHtml(fen(c.moisPrecedents))}</strong>. `
                + `${U.nombre(c.nbSuivis)} clients ont au moins trois factures dans chacune des deux `
                + `et peuvent donc être comparés ; ${U.nombre(c.nbRedresses)} se sont redressés.`;
        }
        if (!c.degrades.length) {
            el.innerHTML = `<p class="carte-vide">Aucun décrochage : sur les ${U.nombre(c.nbSuivis)} `
                + `clients comparables, aucun n'a perdu plus de quinze points de ponctualité.</p>`;
            return;
        }
        const rows = c.degrades.slice(0, 6);
        el.innerHTML = U.table([
            { key: 'client', label: 'Client' },
            { key: 'dTauxATemps', label: 'Ponctualité', align: 'right',
              title: 'Part des factures réglées avant échéance, récemment contre avant',
              format: (v, r) => `<span class="cell-danger">${U.pourcent(v, 0)}</span>`
                  + `<span class="cell-mini">${U.pourcent(r.tauxPrecedent, 0)} → ${U.pourcent(r.tauxRecent, 0)}</span>` },
            { key: 'dRetardMoyen', label: 'Retard moyen', align: 'right',
              format: v => v == null ? '—'
                  : `<span class="${v > 0 ? 'cell-danger' : ''}">${v > 0 ? '+' : ''}${U.jours(v)}</span>` },
            { key: 'eurEnJeu', label: 'En jeu', align: 'right',
              title: 'Montant encore dû et en retard sur la fenêtre récente',
              format: (v, r) => v
                  ? `<button class="cell-lien" data-deg="${U.escapeHtml(r.client)}">${U.euros(v)}</button>`
                  : '<span class="ag-zero">·</span>' },
            { key: 'nbRecent', label: 'Factures', align: 'right',
              format: (v, r) => `${U.nombre(v)}<span class="cell-mini">contre ${U.nombre(r.nbPrecedent)} avant</span>` },
        ], rows, { vide: '', onRowClick: true });
        $$('.cell-lien', el).forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const l = rows.find(x => x.client === b.dataset.deg);
            if (!l) return;
            const items = l.itemsRecent.filter(f => f.etat === 'En retard');
            rendreApresClic(() => montrerFacturesListe(`${l.client} — en jeu sur la fenêtre récente`,
                items, 'Échues sur les trois derniers mois d’échéance et toujours pas encaissées.',
                { onExport: rows2 => exporterFacturesSimple(rows2, l.client) }));
        }));
        U.bindTable(el, rows, { onRowClick: r => {
            state.filtres.client = r.client; state.ui.page = 1; rendreTout();
        } });
    }

    /** Ce qui tombe à échéance chez des clients déjà en défaut. */
    function rendreEcheancesARisque(data) {
        const hote = $('#risque-kpi');
        if (!hote) return;
        const r = X.echeancesARisque(data, state.filtres.dateRef, 30);
        const note = $('#risque-note');
        if (note) {
            const combien = !r.nb ? 'Aucune'
                : r.nb === r.nbAVenir ? 'Toutes'
                : U.nombre(r.nb);
            note.innerHTML = r.nbAVenir
                ? `${U.nombre(r.nbAVenir)} factures (${U.euros(r.eurosAVenir)}) tombent à échéance d'ici `
                  + `le ${U.dateFR(r.borne)}. ${combien} `
                  + (r.nb ? `sont chez ${U.nombre(r.nbClients)} clients qui doivent déjà `
                            + `${U.euros(r.eurosDejaDus)}.`
                          : "n'est chez un client déjà en défaut : rien à relancer par anticipation.")
                : 'Aucune facture ne tombe à échéance dans les trente prochains jours sur ce périmètre.';
        }
        hote.innerHTML = `
            <div class="kpi-card${r.nb ? ' kpi-cliquable' : ''}"${r.nb ? ' data-risque="1" title="Voir ces factures"' : ''}>
                <div class="kpi-icon ${r.nb ? 'kpi-amber' : 'kpi-green'}">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                </div>
                <div class="kpi-data">
                    <span class="kpi-label">À relancer avant l'échéance</span>
                    <span class="kpi-value">${U.euros(r.euros)}</span>
                    <span class="kpi-sub">${U.nombre(r.nb)} factures · ${U.pourcent(r.part, 0)} de ce qui tombe d'ici trente jours</span>
                    <span class="kpi-seuil">chez ${U.nombre(r.nbClients)} clients qui doivent déjà ${U.euros(r.eurosDejaDus)}</span>
                </div>
            </div>`;
        $$('[data-risque]', hote).forEach(b => b.addEventListener('click', () => {
            rendreApresClic(() => montrerFacturesListe('À relancer avant l’échéance', r.items,
                'Non encore échues, mais chez un client qui a déjà des factures en retard.',
                { onExport: rows => exporterFacturesSimple(rows, 'Échéances à risque') }));
        }));

        const tbl = $('#risque-financements');
        if (!tbl) return;
        if (!r.nb) { tbl.innerHTML = ''; return; }
        const rows = X.parDimension(r.items, f => f.financement || 'INCONNU',
            k => R.getRule(k, state.rules).label);
        // parDimension nomme sa somme `valeur`, et non `euros` : lire le
        // mauvais champ laissait la colonne entière à « — ».
        const max = rows.length ? Math.max(...rows.map(x => x.valeur)) : 0;
        tbl.innerHTML = U.table([
            { key: 'label', label: 'Type de financement' },
            { key: 'valeur', label: 'Montant', align: 'right',
              format: v => `${U.euros(v)} ${U.barre(v, max, U.couleurs.nonEchue)}` },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
        ], rows, { vide: '', total: { label: 'Total', valeur: U.euros(r.euros), nb: U.nombre(r.nb) } });
    }

    /**
     * Du retard qui n'est peut-être pas du retard.
     *
     * La frontière avec le premier acte : là une créance compromise, ici une
     * donnée incertaine. Celle-ci se corrige dans Monday, pas en justice.
     */
    function rendreRetardDouteux(data) {
        const el = $('#douteux-motifs');
        if (!el) return;
        const r = X.retardDouteux(data);
        if (!r.nb) {
            el.innerHTML = '<p class="carte-vide">Aucun des retards en cours n’est rendu douteux par '
                + 'la donnée : pas de règlement signalé sans ligne, pas d’échéance divergente, '
                + 'pas de dispositif manquant.</p>';
            return;
        }
        el.innerHTML = `<p class="fv-hint">${U.nombre(r.nb)} factures (${U.euros(r.euros)}, `
            + `${U.pourcent(r.part, 1)} du montant en retard) portent au moins un de ces trois signes. `
            + `Une même facture peut en porter deux : le total ne la compte qu'une fois.</p>`
            + '<div class="recup-grid">'
            + r.motifs.map((m, i) => `
                <${m.nb ? 'button' : 'div'} class="recup-card${m.nb ? '' : ' recup-muted'}"
                    ${m.nb ? `data-motif="${i}" title="Voir ces factures"` : ''}>
                    <span class="recup-bar" style="background:${m.nb ? U.couleurs.nonEchue : 'var(--border-color)'}"></span>
                    <span class="recup-taux">${m.nb ? U.nombre(m.nb) : '—'}</span>
                    <span class="recup-label">${U.escapeHtml(m.geste)}</span>
                    <span class="recup-value">${m.nb ? U.euros(m.euros) : 'aucune'}</span>
                    <span class="recup-sub">${U.escapeHtml(m.label)}</span>
                </${m.nb ? 'button' : 'div'}>`).join('')
            + '</div>';

        $$('[data-motif]', el).forEach(b => b.addEventListener('click', () => {
            const m = r.motifs[+b.dataset.motif];
            if (!m || !m.items.length) return;
            // Les colonnes de vérification : on ne tranche pas sans voir ce
            // qui a servi à poser le doute.
            const sup = {
                SIGNAL: [{ key: 'motifSignalPaiement', label: 'Signal' }],
                ECHEANCE: [
                    { key: 'dateEcheanceSource', label: 'Échéance Monday', align: 'center',
                      format: v => v ? U.dateFR(v) : '—' },
                    { key: 'echeanceBase', label: 'Base du calcul', align: 'center',
                      format: v => v ? U.dateFR(v) : '—' },
                    { key: 'echeanceOrigine', label: 'Origine', format: v => U.escapeHtml(v || '—') },
                ],
                FINANCEMENT: [
                    { key: 'echeanceOrigine', label: "D'où vient l'échéance", format: v => U.escapeHtml(v || '—') },
                    { key: 'echeanceBase', label: 'Base du calcul', align: 'center',
                      format: v => v ? U.dateFR(v) : '—' },
                ],
            }[m.code] || [];
            rendreApresClic(() => montrerFacturesListe(m.geste, m.items, m.label, {
                colonnesSup: sup,
                onExport: rows => exporterFacturesSimple(rows, m.geste),
                onFiltrer: () => ouvrirOnglet('quality'),
                labelFiltre: 'Ouvrir la qualité des données',
            }));
        }));
    }

    function rendreTopClients(rows) {
        const el = $('#top-clients');
        const max = rows.length ? rows[0].euros : 0;
        const html = U.table([
            { key: 'client', label: 'Client' },
            { key: 'euros', label: 'Montant en retard', align: 'right', format: (v) => `${U.euros(v)} ${U.barre(v, max, U.couleurs.retard)}` },
            { key: 'nb', label: 'Nb', align: 'right', format: U.nombre },
            { key: 'retardMoyen', label: 'Retard moyen', align: 'right', format: U.jours },
            { key: 'plusVieille', label: 'Plus ancien', align: 'right', format: v => U.pastilleRetard(v) },
        ], rows, { vide: 'Aucune facture en retard sur ce périmètre.', onRowClick: true });
        el.innerHTML = html;
        U.bindTable(el, rows, { onRowClick: r => { state.filtres.client = r.client; state.ui.page = 1; rendreTout(); } });
    }

    function rendreParTableau(rows) {
        const el = $('#par-tableau');
        // Un tableau qui n'a jamais connu de retard, ni subi ni en cours, n'a
        // rien à faire dans cette liste. Mais le tableau des factures payées
        // en a connu, lui : simplement, ses factures sont rentrées depuis. Les
        // compter à zéro revenait à effacer de la statistique tout le retard
        // déjà subi — c'est-à-dire la matière même du recouvrement.
        const muets = rows.filter(r => !r.nbRetard && !r.nbPayeRetard);
        rows = rows.filter(r => r.nbRetard || r.nbPayeRetard);

        const max = rows.length ? Math.max(...rows.map(r => Math.max(r.eurRetard, r.eurPayeRetard))) : 0;
        el.innerHTML = (muets.length
            ? `<p class="fv-hint">${U.nombre(muets.length)} tableau${muets.length > 1 ? 'x' : ''} `
              + `sans aucun retard, subi ou en cours, ${muets.length > 1 ? 'ne sont' : 'n’est'} pas listé`
              + `${muets.length > 1 ? 's' : ''} : ${U.escapeHtml(muets.map(r => r.board).join(', '))}.</p>`
            : '') + U.table([
            { key: 'board', label: 'Tableau' },
            { key: 'role', label: 'Rôle', format: v => `<span class="pill pill-role">${U.escapeHtml(R.ROLE_LABELS[v] || v || '—')}</span>` },
            { key: 'eurRetard', label: 'Encore dû, en retard', align: 'right',
              title: 'Échu et toujours pas encaissé, à la date d’arrêté',
              format: (v, r) => v
                  ? `${U.eurosCourt(v)} ${U.barre(v, max, U.couleurs.retard)}`
                    + `<span class="cell-mini">${U.nombre(r.nbRetard)} factures</span>`
                  : '<span class="ag-zero">·</span>' },
            { key: 'eurPayeRetard', label: 'Déjà payé, mais en retard', align: 'right',
              title: 'Encaissé après l’échéance : le retard a été subi, il est rentré depuis',
              format: (v, r) => v
                  ? `${U.eurosCourt(v)} ${U.barre(v, max, U.couleurs.payeRetard)}`
                    + `<span class="cell-mini">${U.nombre(r.nbPayeRetard)} factures · `
                    + `${U.jours(r.retardMoyenPaye)} en moyenne</span>`
                  : '<span class="ag-zero">·</span>' },
            { key: 'tauxTouche', label: '% touché par le retard', align: 'right',
              title: 'Part des factures du tableau qui ont connu du retard, payées ou non',
              format: (v, r) => `${U.pourcent(v, 0)}<span class="cell-mini">${U.nombre(r.nbTouche)} sur ${U.nombre(r.nb)}</span>` },
        ], rows, { vide: 'Aucun tableau chargé.', onRowClick: true });
        U.bindTable(el, rows, { onRowClick: r => { state.filtres.boards = new Set([r.board]); state.ui.page = 1; rendreTout(); } });
    }

    // ══════════════════════════════════════════════
    //  Onglet : Balance âgée
    // ══════════════════════════════════════════════

    /**
     * Ce qu'il faut retenir de la balance âgée, en cinq nombres.
     *
     * Les dix tranches disent tout, mais aucune ne répond seule aux questions
     * qu'on se pose : combien nous doit-on, combien est déjà en retard,
     * combien traîne depuis plus d'un an. La dernière demandait d'additionner
     * cinq tranches de tête — « 12 à 18 mois » plus « 18 à 24 » plus « 24 à
     * 36 » plus « 36 à 48 » plus « au-delà ». Elle est calculée ici.
     *
     * Chaque nombre porte son dénominateur : un pourcentage dont on ignore de
     * quoi il est la part ne se vérifie pas et ne se décide pas.
     */
    function rendreSyntheseAgee(buckets, totalEuros, data) {
        const el = $('#aging-synthese');
        if (!el) return;
        // Chaque tuile porte ses factures, pas seulement un total : c'est
        // elles qu'on veut voir en cliquant.
        //
        // Les créances non datées sont rangées dans « non échu » par la
        // balance âgée — faute d'ancienneté, c'est la seule tranche qui
        // n'affirme rien. Mais ce n'est pas la même chose, et elles ont leur
        // propre tuile : on les distingue ici sur la seule question qui les
        // sépare, l'existence d'une date d'échéance.
        const parCle = Object.fromEntries(buckets.map(b => [b.key, b]));
        const lotDe = cles => cles.flatMap(k => (parCle[k] && parCle[k].items) || []);
        const resteDe = f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0);
        // Ce qui reste à encaisser, comme dans l'onglet Opérationnel : le reste dû quand il est connu, sinon le montant.
        const totalise = items => ({ items, nb: items.length, euros: X.sum(items, f => (f.resteDu != null && isFinite(f.resteDu)) ? f.resteDu : (f.montant || 0)) });

        const VIEUX = ['m12_18', 'm18_24', 'm24_36', 'm36_48', 'm48p'];
        const nonEchuBrut = lotDe(['nonEchu']);
        const sansEcheance = totalise(nonEchuBrut.filter(f => !f.dateEcheance));
        const nonEchu = totalise(nonEchuBrut.filter(f => f.dateEcheance));
        const plusDunAn = totalise(lotDe(VIEUX));
        const tout = totalise(buckets.flatMap(b => b.items || []));
        const echu = totalise(lotDe(buckets.map(b => b.key).filter(k => k !== 'nonEchu')));
        const nbTotal = tout.nb;
        const part = v => U.pourcent(totalEuros ? v / totalEuros * 100 : 0, 1);

        // Chaque tuile s'ouvre sur ses factures : un nombre de factures qu'on
        // ne peut pas ouvrir ne se vérifie pas.
        const lots = [];
        const tuile = (t, euros, nb, phrase, couleur, items) => {
            const i = lots.push({ titre: t, items: items || [] }) - 1;
            return `
            <button class="synth-card" data-synth="${i}" title="Voir les ${U.nombre(nb)} factures">
                <span class="synth-bar" style="background:${couleur}"></span>
                <span class="synth-label">${U.escapeHtml(t)}</span>
                <span class="synth-value">${U.euros(euros)}</span>
                <span class="synth-sub">${U.nombre(nb)} factures</span>
                <span class="synth-phrase">${phrase}</span>
            </button>`;
        };

        el.innerHTML = '<div class="synth-grid">'
            + tuile('Reste à encaisser', totalEuros, nbTotal,
                'tout ce qui n’est pas encore rentré, à la date d’arrêté',
                U.couleurs.indigo, tout.items)
            + tuile('Déjà échu', echu.euros, echu.nb,
                `<strong>${part(echu.euros)}</strong> du reste à encaisser — exigible, non payé`,
                U.couleurs.retard, echu.items)
            + tuile('Depuis plus d’un an', plusDunAn.euros, plusDunAn.nb,
                `<strong>${part(plusDunAn.euros)}</strong> du reste à encaisser — `
                + 'les cinq tranches au-delà de 12 mois réunies',
                '#8E2A21', plusDunAn.items)
            + tuile('Non échu', nonEchu.euros, nonEchu.nb,
                `<strong>${part(nonEchu.euros)}</strong> du reste à encaisser — pas encore exigible`,
                U.couleurs.nonEchue, nonEchu.items)
            + (sansEcheance.nb
                ? tuile('Sans échéance', sansEcheance.euros, sansEcheance.nb,
                    `<strong>${part(sansEcheance.euros)}</strong> du reste à encaisser — `
                    + 'ni en retard ni non échu tant que la date manque',
                    U.couleurs.inconnu, sansEcheance.items)
                : '')
            + '</div>';

        $$('[data-synth]', el).forEach(b => b.addEventListener('click', () => {
            const lot = lots[+b.dataset.synth];
            if (!lot) return;
            montrerFacturesListe(lot.titre, lot.items,
                `${U.escapeHtml(lot.titre)} — ${part(X.sum(lot.items, resteDe))} `
                + 'du reste à encaisser.',
                { onExport: rows => exporterFacturesSimple(rows, lot.titre) });
        }));
    }

    function rendreAging(data) {
        rendreReglesGL();
        rendreMotifs(data);
        const buckets = X.balanceAgee(data);
        const totalEuros = X.sum(buckets, b => b.euros);

        rendreSyntheseAgee(buckets, totalEuros, data);

        $('#bucket-cards').innerHTML = buckets.map(b => `
            <button class="bucket-card${state.filtres.bucket === b.key ? ' selected' : ''}" data-bucket="${b.key}">
                <span class="bucket-bar" style="background:${b.couleur}"></span>
                <span class="bucket-label">${U.escapeHtml(b.label)}</span>
                <span class="bucket-value">${U.euros(b.euros)}</span>
                <span class="bucket-sub">${U.nombre(b.nb)} factures · ${U.pourcent(b.partEuros, 0)}</span>
            </button>`).join('')
            + `<div class="bucket-card bucket-total">
                 <span class="bucket-label">Reste à encaisser</span>
                 <span class="bucket-value">${U.euros(totalEuros)}</span>
                 <span class="bucket-sub">${U.nombre(X.sum(buckets, b => b.nb))} factures non réglées</span>
               </div>`;

        // La tuile ouvre ses factures ; le filtre reste à un clic de là, dans
        // la modale. Un nombre de factures qu'on ne peut pas ouvrir ne se
        // vérifie pas — c'est vrai de toutes les tuiles de cet écran.
        $$('#bucket-cards [data-bucket]').forEach(el => el.addEventListener('click', () => {
            const b = buckets.find(x => x.key === el.dataset.bucket);
            if (b) montrerFacturesBucket(b);
        }));

        rendreAgingTable(data);
        rendreAgingParMois(data);
    }

    /**
     * Le format des cellules de balance âgée.
     *
     * Arrondi, un tableau de dix colonnes se lit d'un coup d'œil ; à l'euro,
     * il se recoupe avec la comptabilité. Les deux servent, à des moments
     * différents — le choix se fait donc, et il se conserve.
     */
    /**
     * Combien de lignes du grand livre chaque dispositif porte.
     *
     * « Nb » compte les créances ; une créance n'est pas une ligne. Une facture
     * réglée en trois fois en occupe quatre, et c'est ce nombre-là qu'on
     * retrouve en filtrant le grand livre.
     */
    function compterLignesGL() {
        const par = new Map();
        const e = state.glEcritures;
        if (!e) return par;
        const niveau = state.ui.glNiveau || 'financement';
        for (const l of e.lignes) {
            const cle = !l.financement ? GL.A_CLASSER
                : niveau === 'categorie' ? R.categorieDe(l.financement, state.rules) : l.financement;
            par.set(cle, (par.get(cle) || 0) + 1);
        }
        return par;
    }

    function fmtAg(v) {
        return state.options.montantsExacts ? U.euros(v) : U.eurosCourt(v);
    }

    /** Le bouton qui bascule d'un format à l'autre, sur les deux balances. */
    function rendreBoutonsPrecision() {
        const exact = !!state.options.montantsExacts;
        for (const id of ['#btn-aging-precision', '#btn-aging-gl-precision']) {
            const b = $(id);
            if (!b) continue;
            b.textContent = exact ? 'Montants arrondis' : 'Montants exacts';
            b.title = exact
                ? 'Revenir aux montants arrondis (k€ et M€), plus rapides à lire'
                : 'Afficher chaque montant à l’euro près, comme en comptabilité';
            b.classList.toggle('active', exact);
        }
    }

    function rendreAgingTable(data) {
        const dim = state.ui.agingDim;
        const dimFn = {
            financement: f => f.financement || 'INCONNU',
            board: f => f.board,
            client: f => f.client,
            proprietaire: f => f.proprietaire,
        }[dim];
        const labelFn = dim === 'financement' ? (k => R.getRule(k, state.rules).label) : (k => k);

        let rows = X.balanceAgeeParDimension(data, dimFn, labelFn);
        if (dim === 'client' || dim === 'proprietaire') rows = rows.slice(0, 40);

        const cols = [
            { key: 'label', label: dim === 'financement' ? 'Financement' : dim === 'board' ? 'Tableau' : dim === 'client' ? 'Client' : 'Propriétaire' },
            // Le montant en retard d'abord : c'est la question posée à cette
            // page. Le détail par tranche vient après, il dit depuis quand.
            { key: 'echu', label: 'Montant en retard', align: 'right',
              title: 'Factures échues et toujours impayées — toutes les tranches sauf « non échu »',
              format: (v, r) => v ? `<strong>${fmtAg(v)}</strong><span class="cell-mini">${U.nombre(r.echuNb)} en retard</span>`
                                  : '<span class="ag-zero">·</span>',
              cls: () => 'ag-total' },
            // Chaque case s'ouvre sur ses factures. C'est la case qu'on
            // regarde en se demandant « lesquelles ? » — pas la ligne.
            ...R.AGING_BUCKETS.map(b => ({
                key: b.key, label: b.label, align: 'right',
                format: (v, row) => v
                    ? `<button class="ag-cell lien-cellule" data-case="${U.escapeHtml(row.key)}"`
                      + ` data-tranche="${b.key}"`
                      + ` title="Voir les ${row[b.key + '_nb']} factures">${fmtAg(v)}</button>`
                    : '<span class="ag-zero">·</span>',
                cls: () => 'ag-col',
            })),
            { key: 'total', label: 'Restant dû', align: 'right',
              title: 'Échu + non échu + sans date — le solde du compte client. '
                   + 'Les règlements non lettrés y sont, en négatif, dans la tranche de leur date.',
              format: U.euros, cls: () => 'ag-total' },
            // Deux comptages, et ils ne disent pas la même chose : sous le
            // montant en retard, les factures échues et impayées ; ici, toutes
            // les factures non réglées de la ligne, échues et non échues. Les
            // nommer « factures » toutes les deux laissait croire à une
            // incohérence là où il n'y a qu'une différence de périmètre.
            { key: 'nb', label: 'Factures non réglées', align: 'right',
              title: 'Toutes les factures non réglées de cette ligne, échues comme non échues. '
                   + 'Le compte sous « Montant en retard » ne retient que les échues.',
              format: (v, r) => `${U.nombre(v)}<span class="cell-mini">dont ${U.nombre(r.echuNb)} en retard</span>` },
        ];

        const total = { label: 'Total général', total: U.euros(X.sum(rows, r => r.total)),
            nb: `${U.nombre(X.sum(rows, r => r.nb))}`
                + `<span class="cell-mini">dont ${U.nombre(X.sum(rows, r => r.echuNb))} en retard</span>`,
            echu: `<strong>${fmtAg(X.sum(rows, r => r.echu))}</strong>`
                + `<span class="cell-mini">${U.nombre(X.sum(rows, r => r.echuNb))} en retard</span>` };
        for (const b of R.AGING_BUCKETS) total[b.key] = fmtAg(X.sum(rows, r => r[b.key]));

        const el = $('#aging-table');
        el.innerHTML = U.table(cols, rows, { vide: 'Aucun encours non réglé.', total, onRowClick: true });
        el.addEventListener('click', e => {
            const c = e.target.closest('[data-case]');
            if (!c) return;
            // Le clic sur une case ne doit pas déclencher aussi le filtre de
            // la ligne : les deux gestes ne demandent pas la même chose.
            e.stopPropagation();
            const row = rows.find(r => String(r.key) === c.dataset.case);
            const tranche = R.AGING_BUCKETS.find(b => b.key === c.dataset.tranche);
            if (!row || !tranche) return;
            const items = (row.itemsParTranche || {})[tranche.key] || [];
            montrerFacturesListe(`${row.label} — ${tranche.label}`, items,
                `${U.escapeHtml(row.label)}, tranche « ${U.escapeHtml(tranche.label)} ».`,
                { onExport: r2 => exporterFacturesSimple(r2, row.label + '_' + tranche.label) });
        });
        U.bindTable(el, rows, {
            onRowClick: r => {
                // La ligne des échéances manquantes n'est pas un dispositif :
                // on filtre sur ce qui la définit, l'absence de date.
                if (r.sansEcheance) {
                    state.filtres.sansEcheance = true;
                    state.ui.page = 1;
                    ouvrirOnglet('factures');
                    rendreTout();
                    return;
                }
                if (dim === 'financement') state.filtres.financements = new Set([r.key]);
                else if (dim === 'board') state.filtres.boards = new Set([r.key]);
                else if (dim === 'client') state.filtres.client = r.key;
                state.ui.page = 1;
                ouvrirOnglet('factures');
            },
        });
    }

    function rendreAgingParMois(data) {
        const nonPayees = data.filter(f => !f.paye && f.dateEcheance);
        const mois = [...new Set(nonPayees.map(f => f.moisEcheance))].sort();
        if (!mois.length) { U.chart('chart-aging-mois', videConfig('Aucun encours')); return; }

        const datasets = R.AGING_BUCKETS.map(b => ({
            label: b.label,
            backgroundColor: b.couleur,
            borderRadius: 3,
            data: mois.map(m => X.sum(nonPayees.filter(f => f.moisEcheance === m && f.bucket && f.bucket.key === b.key), f => f.montant)),
        }));

        U.chart('chart-aging-mois', {
            type: 'bar',
            data: { labels: mois.map(m => U.moisLabel(m, true)), datasets },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { stacked: true, grid: { display: false } },
                    y: { stacked: true, grid: U.grille, ticks: { callback: v => U.eurosCourt(v) } },
                },
                plugins: {
                    tooltip: { callbacks: { label: ctx => `${ctx.dataset.label} : ${U.euros(ctx.parsed.y)}` } },
                },
            },
        });
    }

    // ══════════════════════════════════════════════
    //  Balance âgée comptable et confrontation
    // ══════════════════════════════════════════════

    /**
     * Reconstitue la balance âgée du grand livre.
     *
     * Elle ne dépend pas des filtres de la barre : c'est la photographie du
     * compte client, et un filtre y ferait disparaître des créances que la
     * comptabilité, elle, continue de porter. Seule la date d'arrêté compte.
     */
    /**
     * Les sources du classement, rassemblées.
     *
     * La balance les utilise à chaque recalcul, l'export s'en sert pour
     * reclasser l'inventaire complet des factures : une seule définition, donc
     * les deux disent la même chose.
     */
    function optionsClassement() {
        return {
            referentiel: state.qualifRef,
            appris: state.glAppris,
            regles: state.reglesClassement,
            // Les mandats de prélèvement, ramenés au nom du client : chez un
            // client sous mandat l'argent est appelé, donc l'échéance est la
            // fin de la formation, sans délai de paiement.
            mandats: clientsGocardless(),
            // LE GRAND LIVRE SE CLASSE SEUL.
            //
            // Le portefeuille sert ici de calendrier, pas de classeur. Ses
            // dates de formation manquent souvent à la comptabilité et sont la
            // seule façon de dater certaines créances : elles passent.
            //
            // Son dispositif, lui, ne passe plus. Il était consulté au rang
            // « Facture » — devant vos règles, devant l'ancien grand livre,
            // devant le libellé — et dictait le classement de 3 159 créances.
            // Confronter ensuite les deux balances revenait à comparer le
            // portefeuille à lui-même : un désaccord de classement ne pouvait
            // plus apparaître, puisqu'il avait été effacé avant la comparaison.
            //
            // Le grand livre se classe donc par ce qu'il porte — son numéro de
            // facture, la facturation, l'ancien grand livre, vos règles — et la
            // confrontation redevient un contrôle. C'est aussi ce que fait la
            // page publiée.
            factures: (state.factures || []).map(f => ({
                cle: f.cle, numero: f.numero,
                dateDebutFormation: f.dateDebutFormation,
                dateFinFormation: f.dateFinFormation,
                dateFacture: f.dateFacture,
            })),
            sellsy: lignesFacturation(),
            historique: state.grandLivre,
            rules: state.rules,
        };
    }

    function recalculerBalanceGL() {
        const ouvertes = (state.glOuvertes || []).map(c => ({
            ...c,
            dateFacture: dateStockee(c.dateFacture),
            dateEcheance: dateStockee(c.dateEcheance),
        }));
        if (!ouvertes.length) {
            state.glCreances = [];
            state.glEcritures = null;
            state.glProrata = null;
            state.glBalance = null;
            state.glComparaison = null;
            return;
        }

        const classees = GL.classer(ouvertes, optionsClassement());
        state.glCreances = classees;
        // Les factures dont le lot est entièrement soldé ne sont plus des
        // créances : la balance âgée les ignore. Leurs écritures, elles,
        // restent dans le grand livre et doivent se justifier — elles sont donc
        // classées à part, uniquement pour leur rendre leur dispositif et leur
        // échéance. Aucun euro n'entre par là dans la balance.
        const soldees = GL.classer((state.glToutes || [])
            .filter(c => c.statut && c.statut !== 'Ouverte' && c.statut !== 'Partiellement réglée')
            .map(c => ({
                ...c,
                dateFacture: dateStockee(c.dateFacture),
                dateEcheance: dateStockee(c.dateEcheance),
            })), optionsClassement());
        // Le classement descend sur les écritures : une facture classée classe
        // son règlement et son avoir. Ce qui n'a pas de facture dans son
        // lettrage ressort à part, pour être pointé à la main.
        // Les dates que le portefeuille connaît descendent aussi sur les
        // écritures. Elles entraient dans le classement des créances et pas
        // dans celui des écritures : une facture d'alternance dont seul
        // Monday porte les dates de formation voyait sa créance datée au
        // barème et son règlement daté autrement.
        const opts = optionsClassement() || {};
        state.glEcritures = (state.glLignes && state.glLignes.length)
            ? GL.classerEcritures(state.glLignes, classees, soldees,
                { sellsy: opts.sellsy, rules: state.rules, factures: opts.factures })
            : null;

        // LA RÉPARTITION AU PRORATA, COMME DANS LA BALANCE PUBLIÉE.
        //
        // « On ne répartit au prorata que les lignes que l'on ne sait pas
        // classer. » Un encaissement qui ne nomme aucune facture et n'est pas
        // lettré n'a pas de dispositif à lui : il en emprunte un à une facture
        // voisine du même compte, choisie sans preuve. La répartition le
        // ventile sur les dispositifs réellement facturés au client, au
        // prorata de ce qu'ils pèsent, et tranche entre AIF et POEI au montant
        // quand le compte est France Travail.
        //
        // L'appel était présent dans la construction de la balance publiée et
        // absent ici. Le total ne s'en trouvait pas changé — la répartition
        // reclasse, elle ne crée ni ne détruit — mais la ventilation, si :
        // 222 780 € se rangeaient sous un dispositif différent de part et
        // d'autre. Or la confrontation avec Monday se fait dispositif par
        // dispositif ; elle comparait donc deux ventilations qui n'avaient pas
        // été établies de la même façon. La mesure est refaite à chaque essai
        // par balance-agee/essais/casappliprorata.js.
        //
        // La répartition modifie les créances sur place : sa place est entre
        // le classement des écritures et la balance âgée, exactement comme
        // dans la construction de la page.
        state.glProrata = GL.repartirAuProrata(
            (state.glEcritures && (state.glEcritures.lignes || state.glEcritures)) || [],
            classees, { rules: state.rules });

        state.glBalance = GL.balanceAgee(classees, dateArreteGL(), state.rules,
            state.ui.glNiveau || 'financement');

        // La confrontation se fait sur le portefeuille Monday non réglé, sans
        // filtre non plus : comparer une vue filtrée à un compte complet
        // n'aurait aucun sens.
        //
        // LES DEUX CÔTÉS SE RANGENT AU MÊME NIVEAU.
        //
        // La balance comptable se lit par dispositif ou par catégorie de
        // client, au choix. Le portefeuille Monday, lui, était toujours rangé
        // par dispositif : passer la balance en catégories n'opposait plus que
        // des clés étrangères l'une à l'autre — « Étatique » d'un côté, « CPF »
        // de l'autre — et chaque ligne affichait un écart de 100 %.
        const parCategorie = (state.ui.glNiveau || 'financement') === 'categorie';
        const monday = X.balanceAgeeParDimension(
            state.factures,
            f => !f.financement ? 'INCONNU'
                : parCategorie ? R.categorieDe(f.financement, state.rules) : f.financement,
            k => (parCategorie || k === 'INCONNU') ? k : R.getRule(k, state.rules).label,
            // DEUX FOIS LA MÊME GRANDEUR.
            //
            // La comptabilité additionne des restes dus. Le portefeuille
            // additionnait des montants de facture : une facture de 10 000 €
            // réglée à moitié pesait 10 000 € d'un côté et 5 000 € de l'autre,
            // et l'écart affiché imputait la différence à des règlements non
            // lettrés. L'encours — ce qui reste dû sur la facture — est le
            // pendant exact du reste dû comptable, et c'est d'ailleurs le nom
            // que l'écran donne déjà à cette colonne.
            //
            // Et les factures sans date d'échéance restent dans leur
            // dispositif, comme leurs homologues comptables : les mettre à
            // part d'un seul côté vidait chaque ligne d'une partie de son
            // encours.
            { montant: f => (f.encours != null ? f.encours : f.montant),
              isolerSansEcheance: false });
        state.glComparaison = GL.comparer(state.glBalance,
            monday.map(m => ({ cle: m.key, label: m.label, total: m.total, nb: m.nb })), state.rules);
    }

    /**
     * Les clients GoCardless, avec leur mandat et ce qui a réellement été
     * prélevé chez eux.
     *
     * Le classeur de trésorerie fait deux calculs sur ces fichiers : l'état du
     * mandat — qui change la règle d'échéance — et la somme des prélèvements
     * effectivement sortis, statut « paid_out ». Un prélèvement rejeté n'est
     * pas de l'argent rentré, et ne compte donc pas.
     */
    function clientsGocardless() {
        const g = state.gcl || {};
        if (!g.clients || !g.clients.length) return [];
        const parId = new Map(g.clients.map(c => [c.id, c]));
        const mandatParId = new Map((g.mandats || []).map(m => [m.id, m]));

        // Le client d'un paiement, directement ou par son mandat.
        const clientDe = p => {
            if (p.clientId && parId.has(p.clientId)) return p.clientId;
            const m = p.mandatId ? mandatParId.get(p.mandatId) : null;
            return (m && m.clientId) || null;
        };

        const paye = new Map(), nbPaye = new Map();
        for (const p of (g.paiements || [])) {
            if (String(p.statutBrut || '').trim().toLowerCase() !== 'paid_out') continue;
            const id = clientDe(p);
            if (!id) continue;
            paye.set(id, (paye.get(id) || 0) + (p.montant || 0));
            nbPaye.set(id, (nbPaye.get(id) || 0) + 1);
        }
        const etat = new Map();
        for (const m of (g.mandats || [])) {
            if (m.clientId && !etat.has(m.clientId)) etat.set(m.clientId, m.statut || 'actif');
        }

        const out = [];
        for (const c of g.clients) {
            const nom = c.nomComplet || [c.prenom, c.nom].filter(Boolean).join(' ').trim();
            if (!nom && !c.email) continue;
            out.push({
                client: nom, email: c.email || '',
                etatMandat: etat.get(c.id) || '',
                montantPreleve: paye.get(c.id) || 0,
                nbPrelevements: nbPaye.get(c.id) || 0,
            });
        }
        return out;
    }

    function rendreAgingSource() {
        const src = state.ui.agingSource;
        $$('#seg-aging-source .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.source === src));
        $('#aging-monday').hidden = src !== 'monday';
        $('#aging-gl').hidden = src !== 'gl';
        $('#aging-comparaison').hidden = src !== 'comparaison';
        const pt = $('#aging-pointage');
        if (pt) pt.hidden = src !== 'pointage';

        const charge = !!(state.glBalance && state.glBalance.rows.length);
        const hint = $('#aging-source-hint');
        hint.textContent = src === 'monday'
            ? "Ce que le circuit Monday porte comme encours, filtres de la barre appliqués"
            : src === 'gl'
                ? "Le solde des comptes clients, sans filtre : la comptabilité ne connaît pas le circuit"
                : src === 'pointage'
                    ? "L'argent rentré qu'aucune facture ne rapproche encore, et ce qu'on peut lettrer"
                    : "Les deux côte à côte, sans filtre";

        if (src === 'gl') {
            $('#aging-gl-vide').hidden = charge;
            $('#aging-gl-contenu').hidden = !charge;
            if (charge) rendreBalanceGL();
        } else if (src === 'comparaison') {
            rendreComparaisonAging();
        } else if (src === 'pointage') {
            // Le pointage vit du grand livre : sans lui, il n'a rien à montrer.
            const aGL = !!state.glEcritures;
            const vide = $('#pointage-vide'), contenu = $('#pointage-contenu');
            if (vide) vide.hidden = aGL;
            if (contenu) contenu.hidden = !aGL;
            if (aGL) { rendreSourceGL(); rendreOrphelins(); }
        }
    }

    /**
     * D'où viennent ces chiffres, et de quand ils datent.
     *
     * Un grand livre se dépose à la main : rien ne dit qu'il est récent, et
     * une balance âgée lue sur un extrait d'il y a trois semaines se trompe
     * sans prévenir. La ligne nomme le fichier, l'heure à laquelle il a été
     * chargé, et le nombre d'écritures lues — de quoi savoir en un coup d'œil
     * si ce qu'on regarde est à jour.
     */
    function rendreSourceGL() {
        const g = state.glLecture;
        const txt = !g ? ''
            : `<strong>${U.escapeHtml(g.fichier || 'grand livre')}</strong>`
              + (g.charge ? ` · chargé ${quandFichier(g.charge)}` : '')
              + ` · ${U.nombre(g.nbLignes || 0)} écritures lues`
              + ` · balance arrêtée au ${U.dateFR(dateArreteGL())}`
              + (g.arrete ? ' — la dernière écriture du fichier' : '');
        for (const id of ['#gl-source', '#pointage-source']) {
            const el = $(id);
            if (el) el.innerHTML = txt;
        }
    }

    /** « aujourd'hui à 14:32 », « hier à 09:10 », « le 03/09/2026 à 17:45 ». */
    function quandFichier(iso) {
        const d = new Date(iso);
        if (isNaN(d)) return '';
        const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const jour = R.stripTime(d).getTime();
        const auj = R.stripTime(new Date()).getTime();
        const ecart = Math.round((auj - jour) / 86400000);
        const quand = ecart === 0 ? "aujourd'hui" : ecart === 1 ? 'hier'
            : ecart < 7 ? `il y a ${ecart} jours` : 'le ' + U.dateFR(d);
        // Au-delà d'une semaine, le dire : un extrait qui traîne fausse la
        // balance sans que rien ne le signale.
        return quand + ' à ' + heure + (ecart >= 7 ? ' — pensez à le remettre à jour' : '');
    }

    /** Les colonnes d'ancienneté, de la plus ancienne à la plus récente. */
    function colonnesAnciennete() {
        return R.AGING_BUCKETS.slice().reverse();
    }

    /**
     * Les règles, rappelées au-dessus du tableau qu'elles produisent.
     *
     * Une balance âgée ne se lit pas sans savoir sur quelle date chaque
     * échéance a été calculée, ni comment le financement a été attribué. Le
     * bloc est replié par défaut : présent quand on en a besoin, discret sinon.
     */
    function rendreReglesGL() {
        // Deux emplacements : au-dessus des trois balances, et dans le détail
        // du grand livre. Le même contenu, écrit une fois.
        const cibles = [$('#aging-regles-corps'), $('#aging-gl-regles-corps')].filter(Boolean);
        if (!cibles.length) return;
        const el = { set innerHTML(v) { cibles.forEach(x => { x.innerHTML = v; }); } };
        const libelle = { dateFacture: 'date de facture', dateDebutFormation: 'début de formation',
            dateFinFormation: 'fin de formation' };
        const regles = state.rules.filter(r => r.key !== 'INCONNU');

        el.innerHTML = `
            <p class="fv-hint">Ces règles sont modifiables dans l'onglet Données → « Règles d'échéance ».</p>
            ${U.table([
                { key: 'label', label: 'Financement' },
                { key: 'categorie', label: 'Catégorie' },
                { key: 'base', label: 'Échéance calculée sur' },
                { key: 'perimetre', label: 'Périmètre' },
            ], regles.map(r => ({
                label: r.label,
                categorie: R.categorieDe(r.key, state.rules),
                base: (libelle[r.base] || r.base) + (r.jours ? ` + ${r.jours} j` : ' (sans délai)')
                    + (r.plafondDebutFormation ? ', plafonné à début de formation + ' + r.jours + ' j' : '')
                    // Le délai de repli était tu : « à défaut date de facture »
                    // se lisait « date de facture, sans délai », alors que la
                    // règle ajoute bien ses 60 jours. Le nombre s'affiche.
                    + (r.fallback
                        ? ` — à défaut ${libelle[r.fallback] || r.fallback}`
                          + ((r.fallbackJours != null ? r.fallbackJours : r.jours)
                              ? ` + ${r.fallbackJours != null ? r.fallbackJours : r.jours} j`
                              : ' (sans délai)')
                        : ''),
                perimetre: r.perimetre,
            })), { vide: 'Aucune règle.' })}
            <p class="fv-hint"><strong>Classement d'une créance du grand livre</strong>, du plus sûr au moins
            sûr — le premier qui répond gagne : ① la facture Monday de même numéro ; ② le référentiel des
            qualifications déjà validées, c'est-à-dire l'ancien grand livre classé ; ③ <strong>vos règles
            de classement</strong>, dans l'ordre où vous les avez écrites ; ④ le « Type de client » de la
            facturation (Sellsy) ; ⑤ la qualification portée par le fichier, à vérifier ; ⑥ l'identifiant
            du tiers, puis ⑦ le numéro de compte, à condition qu'un seul financement y soit connu.
            Sinon : <em>À classer</em>.</p>`;
    }

    function rendreBalanceGL() {
        const b = state.glBalance;
        const parCat = state.ui.glNiveau === 'categorie';
        $$('#seg-gl-niveau .seg-btn').forEach(x =>
            x.classList.toggle('active', x.dataset.niveau === (state.ui.glNiveau || 'financement')));
        const t = $('#aging-gl-titre');
        if (t) t.textContent = parCat
            ? 'Reste dû comptable par type de client et par ancienneté'
            : 'Reste dû comptable par sous-catégorie et par ancienneté';
        rendreReglesGL();

        // Ce qui est réellement dû : le solde des comptes, débarrassé des
        // positions créditrices qui ne sont pas des créances.
        const du = b.total.total - (b.total.crediteur || 0);
        $('#aging-gl-kpi').innerHTML = [
            { couleur: U.couleurs.retard, valeur: U.euros(b.total.total),
              label: 'Reste dû au grand livre', detail: `${U.nombre(b.total.nb)} créances`,
              sub: 'solde des comptes clients, hors filtres' },
            // Le rapport se prend sur ce qui est dû, non sur le solde : un
            // compte créditeur abaisse le solde sans rien retirer aux arriérés,
            // et le taux dépassait alors cent pour cent.
            { couleur: U.couleurs.payeRetard, valeur: U.euros(b.total.echu),
              label: 'Dont échu',
              detail: U.pourcent(du ? b.total.echu / du * 100 : null, 0) + ' de ce qui est dû',
              sub: 'exigible à la date d’arrêté' },
            { couleur: U.couleurs.nonEchue, valeur: U.euros(b.total.nonEchu),
              label: 'Non échu',
              detail: U.pourcent(du ? b.total.nonEchu / du * 100 : null, 0) + ' de ce qui est dû',
              sub: 'pas encore exigible' },
            { couleur: U.couleurs.inconnu, valeur: U.euros(b.eurosAClasser || 0),
              label: 'À classer', detail: `${U.nombre(b.nbAClasser || 0)} créances`,
              sub: 'aucun recoupement concluant' },
        ].map(o => `
            <div class="recup-card">
                <span class="recup-bar" style="background:${o.couleur}"></span>
                <span class="recup-taux">${o.valeur}</span>
                <span class="recup-label">${U.escapeHtml(o.label)}</span>
                <span class="recup-value">${o.detail}</span>
                <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
            </div>`).join('');

        const notes = [];
        const origines = {};
        for (const c of (state.glCreances || [])) {
            const k = c.origineClassement || 'Non classé';
            origines[k] = (origines[k] || 0) + 1;
        }
        notes.push('Financement recoupé depuis : '
            + Object.entries(origines).map(([k, n]) => `${k} — ${U.nombre(n)}`).join(' · ') + '.');
        const nRef = Object.keys(state.qualifRef || {}).length;
        if (nRef) notes.push(`Le référentiel retient ${U.nombre(nRef)} correspondances numéro → financement, `
            + `apprises des extraits déjà qualifiés. Chargez l'ancien grand livre classé pour l'enrichir : `
            + `ce travail ne se refait plus ensuite.`);
        if (b.sansDate)
            notes.push(`${U.nombre(b.sansDate)} créances n'ont ni date d'échéance ni date de facture `
                + `dans le grand livre : leur ancienneté n'est pas calculable, elles sont comptées en non échu.`);
        if (b.total.nbCrediteur)
            notes.push(`${U.nombre(b.total.nbCrediteur)} comptes présentent un solde créditeur `
                + `(${U.euros(b.total.crediteur)}) : acompte encaissé d'avance, trop-perçu ou avoir non `
                + `imputé. C'est de l'argent déjà reçu, pas une créance à vieillir — il compte dans le `
                + `total, qui reste le solde des comptes clients, mais il a sa propre colonne pour ne `
                + `pas effacer des arriérés bien réels dans les tranches d'ancienneté.`);
        const sansNum = (state.glCreances || []).filter(c => c.sansNumero).length;
        if (sansNum)
            notes.push(`${U.nombre(sansNum)} écritures ne portent pas de numéro de facture — acomptes, `
                + `écarts de règlement. Elles pèsent sur le solde du compte et sont conservées pour que `
                + `le total comptable se retrouve.`);
        $('#aging-gl-notes').innerHTML = notes.map(n => `<p>${n}</p>`).join('');

        const buckets = colonnesAnciennete();
        const cols = [
            { key: 'label', label: parCat ? 'Type de client' : 'Sous-catégorie' },
            // « Total échu » se lisait comme le total de la ligne : ce n'en
            // est qu'une part, celle qui est en retard. Le mot « total » est
            // réservé à la dernière colonne, qui l'est vraiment.
            { key: 'echu', label: 'Échu', align: 'right',
              title: 'La part en retard : la somme des tranches d’ancienneté ci-contre, '
                   + 'sans le non échu ni le solde créditeur',
              format: v => v ? `<strong>${fmtAg(v)}</strong>` : '<span class="ag-zero">·</span>',
              cls: () => 'ag-total' },
            ...buckets.map(bk => ({
                key: bk.key, label: bk.label, align: 'right',
                format: (v, row) => v ? `<span class="ag-cell">${fmtAg(v)}</span>` : '<span class="ag-zero">·</span>',
                cls: () => 'ag-col',
            })),
            { key: 'crediteur', label: 'dont créditeur', align: 'right',
              title: 'Acomptes, trop-perçus, règlements et avoirs non encore imputés. '
                   + 'Ils sont déjà compris dans les tranches et dans le restant dû, en négatif : '
                   + 'cette colonne les rappelle, elle ne s’ajoute pas.',
              format: v => v ? `<span class="ag-cell">${fmtAg(v)}</span>` : '<span class="ag-zero">·</span>',
              cls: () => 'ag-col' },
            // Ni échéance ni date de facture : aucune ancienneté ne peut être
            // affirmée. Ces créances se comptaient auparavant en « non échu »
            // avec un retard de zéro jour, ce qui leur inventait une date.
            { key: 'sansDate', label: 'Sans date', align: 'right',
              title: 'Ni date d’échéance, ni date de facture : aucune ancienneté ne peut être '
                   + 'affirmée. Ces créances comptent dans le total, mais dans aucune tranche — '
                   + 'et pas non plus en « non échu ».',
              format: v => v ? `<span class="ag-cell cell-danger">${fmtAg(v)}</span>` : '<span class="ag-zero">·</span>',
              cls: () => 'ag-col' },
            { key: 'total', label: 'Total', align: 'right', format: U.euros, cls: () => 'ag-total' },
            { key: 'nb', label: 'Créances', align: 'right',
              title: 'Créances ouvertes : les factures, et les soldes sans facture (acomptes, écarts de règlement)',
              format: (v, r) => `${U.nombre(v)}<span class="cell-mini">${U.nombre(r.nbFactures)} facture${r.nbFactures > 1 ? 's' : ''}${
                  r.nbSansFacture ? ' · ' + U.nombre(r.nbSansFacture) + ' sans facture' : ''}</span>` },
            { key: 'nbLignes', label: 'Lignes du grand livre', align: 'right',
              title: 'Toutes les écritures de ce dispositif : factures, règlements, avoirs et autres',
              format: v => v ? U.nombre(v) : '<span class="ag-zero">·</span>' },
        ];
        const lignesParFin = compterLignesGL();
        const rows = b.rows.map(r => ({ ...r, ...r.buckets,
            nbLignes: lignesParFin.get(r.cle) || lignesParFin.get(r.financement) || 0 }));
        const total = { label: 'TOTAL', echu: fmtAg(b.total.echu),
            crediteur: fmtAg(b.total.crediteur),
            sansDate: fmtAg(b.total.sansDate || 0),
            total: U.euros(b.total.total),
            nb: `${U.nombre(b.total.nb)}<span class="cell-mini">${U.nombre(b.total.nbFactures)} factures`
                + `${b.total.nbSansFacture ? ' · ' + U.nombre(b.total.nbSansFacture) + ' sans facture' : ''}</span>`,
            nbLignes: U.nombre(X.sum(rows, r => r.nbLignes)) };
        for (const bk of buckets) total[bk.key] = fmtAg(b.total.buckets[bk.key]);

        const el = $('#aging-gl-table');
        el.innerHTML = U.table(cols, rows, { vide: 'Aucune créance ouverte au grand livre.', total,
            onRowClick: true, rowClass: r => r.cle === GL.A_CLASSER ? 'ligne-a-classer' : '' });
        U.bindTable(el, rows, { onRowClick: r => montrerCreancesGL(r) });

        // L'addition, écrite. La colonne « Échu » n'est pas le total d'une
        // ligne et la ligne TOTAL semblait donc fausse : elle tombe juste, à
        // condition de savoir ce qui s'additionne.
        const somme = $('#aging-gl-somme');
        if (somme) {
            const sd = b.total.sansDate || 0;
            const cred = b.total.crediteur || 0;
            const ecart = b.total.total - (b.total.echu + b.total.nonEchu + sd);
            somme.innerHTML = `Comment se lit la ligne TOTAL : `
                + `<strong>${U.euros(b.total.echu)}</strong> échu`
                + `<span class="somme-signe">+</span><strong>${U.euros(b.total.nonEchu)}</strong> non échu`
                + (sd ? `<span class="somme-signe">+</span><strong>${U.euros(sd)}</strong> sans date`
                      + ` (${U.nombre(b.total.nbSansDate)} lignes)` : '')
                + `<span class="somme-signe">=</span><strong>${U.euros(b.total.total)}</strong>, `
                + `le solde des comptes clients, sur ${U.nombre(b.total.nb)} lignes.`
                // Ce que la balance contient vraiment : pas seulement des
                // factures. Sans cette phrase, une tranche négative passe pour
                // une erreur alors que c'est un règlement qui n'a pas encore
                // trouvé sa facture.
                + ` <br>Elle porte tout ce qui n'est pas pointé, ou ne l'est que partiellement :`
                + ` les factures, mais aussi les règlements et les avoirs non lettrés.`
                + (cred
                    ? ` Ces derniers pèsent <strong>${U.euros(Math.abs(cred))}</strong> sur `
                      + `${U.nombre(b.total.nbCrediteur)} lignes, et entrent <strong>en négatif</strong> `
                      + `dans la tranche de leur date — une tranche négative n'est donc pas une erreur.`
                    : '')
                + (Math.abs(ecart) > 1
                    ? ` <span class="cell-danger">Écart inexpliqué de ${U.euros(ecart)} — à signaler.</span>`
                    : '');
        }

        rendreSourceGL();
        rendreActionsGL();
        rendreOrphelins();
        rendreReglesClassement();
        rendreAClasser();
    }

    /**
     * Le classeur que la comptable ouvre pour lettrer.
     *
     * Une feuille par niveau de confiance, du sûr au douteux, et rien d'autre
     * à faire que de lire de gauche à droite : le repère de l'écriture, le
     * règlement, la facture qu'il solde, et ce qu'il en reste après lettrage.
     * Une cinquième feuille porte ce que l'application ne sait pas rapprocher
     * — ne rien en dire reviendrait à le cacher.
     *
     * Rien n'est lettré automatiquement : c'est une proposition, pas une
     * écriture.
     */
    function exporterPourCompta() {
        const e = state.glEcritures;
        if (!e) { U.toast('Chargez le grand livre pour préparer le classeur.', 'error'); return; }
        const nonPointes = e.nonPointes || e.orphelins || [];
        if (!nonPointes.length) { U.toast('Aucun règlement non pointé.', 'info'); return; }

        const avec = rapprochementsPossibles(nonPointes);
        const NIVEAUX = [
            { force: 'certaine', feuille: 'A - certaine', consigne: 'Lettrer',
              texte: 'Le libellé du règlement cite le numéro de facture ET le montant tombe juste. '
                   + 'Rien à vérifier.' },
            { force: 'forte', feuille: 'B - forte', consigne: 'Lettrer après un coup d’œil',
              texte: 'Soit le libellé cite le numéro et le règlement est partiel, soit le montant '
                   + 'tombe juste sur le même compte.' },
            { force: 'probable', feuille: 'C - probable', consigne: 'À confirmer',
              texte: 'Le montant reçu est la somme de plusieurs factures du compte.' },
            { force: 'à vérifier', feuille: 'D - a verifier', consigne: 'Ne rien lettrer sans regarder',
              texte: 'Acompte possible, ou montant qui dépasse le reste dû de la facture.' },
        ];
        const ligne = (l, consigne) => {
            const reste = l.proposition
                ? l.proposition.reduce((a, x) => a + (x.resteDu || 0), 0) : null;
            const f = l.proposition ? l.proposition[0] : null;
            return {
                'À faire': consigne,
                'Confiance': l.force || '',
                'Pourquoi ce rapprochement': l.raison || '',
                '— LE RÈGLEMENT —': '',
                'À chercher dans Pennylane': cleDeRecherche(l),
                'Date du règlement': l.date ? U.dateFR(l.date) : '',
                'N° de pièce': (l.brut && l.brut.numeroPiece) || '',
                'Journal': l.journal || '',
                'Compte client': l.compte || '',
                'Client': l.tiers || '',
                'Libellé de l’écriture': l.libelle || '',
                'Montant reçu': arrondi(l.credit || 0),
                'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
                '— LA FACTURE À LETTRER —': '',
                'N° de facture': l.proposition
                    ? l.proposition.map(x => x.numero || 'sans n°').join(' + ') : '',
                'Date de facture': f && f.dateFacture ? U.dateFR(f.dateFacture) : '',
                'Échéance': f && f.dateEcheance ? U.dateFR(f.dateEcheance) : '',
                'Financement': f && f.financement ? R.getRule(f.financement, state.rules).label : '',
                'Montant de la facture': f ? arrondi(f.montant || 0) : '',
                'Restant dû avant lettrage': reste == null ? '' : arrondi(reste),
                'RESTE APRÈS LETTRAGE': reste == null ? '' : arrondi(reste - (l.credit || 0)),
                'Compte de la facture': f ? f.compte : '',
                '— POUR AIDER —': '',
                'Créances ouvertes sur ce compte': l.nbOuvertes || 0,
                'Reste dû sur ce compte': arrondi(l.eurosOuverts || 0),
                'Créances les plus proches': (l.candidates || [])
                    .map(c => (c.numero || 'sans n°') + ' : ' + Math.round(c.resteDu) + ' €').join(' · '),
            };
        };

        const wb = XLSX.utils.book_new();
        const somme = l => Math.round(l.reduce((a, x) => a + (x.credit || 0), 0));
        const parNiveau = NIVEAUX.map(n => ({
            ...n, lignes: avec.filter(l => l.force === n.force && l.proposition && l.proposition.length),
        }));
        const sans = avec.filter(l => !l.proposition || !l.proposition.length);

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
            { 'Lecture': 'Chaque ligne est un règlement du grand livre qu’aucune facture ne rapproche '
                + 'encore, en face de la facture qu’il solde selon toute vraisemblance.' },
            { 'Lecture': 'Les feuilles vont du plus sûr au plus douteux. Commencez par A.' },
            ...parNiveau.map(n => ({ 'Lecture': `${n.feuille} — ${n.texte} `
                + `${U.nombre(n.lignes.length)} lignes, ${U.nombre(somme(n.lignes))} €. À faire : ${n.consigne}.` })),
            { 'Lecture': `E - sans proposition — l’application ne trouve aucune contrepartie. `
                + `${U.nombre(sans.length)} lignes, ${U.nombre(somme(sans))} €. La colonne « Pourquoi » `
                + `dit ce qui a été cherché.` },
            { 'Lecture': '' },
            { 'Lecture': 'La colonne « À chercher dans Pennylane » donne la chaîne à coller dans la '
                + 'recherche pour tomber sur l’écriture.' },
            { 'Lecture': '« RESTE APRÈS LETTRAGE » à zéro : la facture se solde entièrement et sort de '
                + 'la balance âgée. Un reste positif : il manque encore de l’argent sur cette facture.' },
            { 'Lecture': 'Rien n’est lettré automatiquement. Ce classeur propose, la comptabilité décide.' },
            { 'Lecture': `Arrêté au ${U.dateFR(state.filtres.dateRef)} · grand livre : `
                + `${(state.glLecture && state.glLecture.fichier) || 'non nommé'}.` },
        ]), 'Comment lire');

        for (const n of parNiveau) {
            if (!n.lignes.length) continue;
            XLSX.utils.book_append_sheet(wb,
                XLSX.utils.json_to_sheet(n.lignes.map(l => ligne(l, n.consigne))), n.feuille);
        }
        if (sans.length) {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sans.map(l => {
                const o = ligne(l, /Aucune créance ouverte/.test(l.raison || '')
                    ? 'Chercher ailleurs — autre compte, avance, doublon'
                    : 'Regarder les créances du compte');
                o['Pourquoi ce rapprochement'] = l.raison || 'Aucune contrepartie trouvée';
                return o;
            })), 'E - sans proposition');
        }
        const nom = `Rapprochements_a_lettrer_${new Date().toISOString().slice(0, 10)}.xlsx`;
        XLSX.writeFile(wb, nom);
        U.toast(`${U.nombre(avec.length)} règlements exportés — ${nom}`, 'success', 8000);
    }

    /**
     * Les paiements à pointer, seuls, en un clic.
     *
     * Le classeur complet les contient déjà, mais treize feuilles pour une
     * liste que l'on veut pointer ligne à ligne, c'est un détour. Chaque
     * règlement y porte le financement de sa contrepartie probable, faute
     * d'en avoir un à lui.
     */
    function exporterOrphelins() {
        const e = state.glEcritures;
        if (!e) { U.toast('Rechargez le grand livre pour exporter les paiements à pointer.', 'error'); return; }
        const aPointer = rapprochementsPossibles(e.nonPointes || e.orphelins);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            aPointer.length ? aPointer.map(l => ({
                'Date': l.date ? U.dateFR(l.date) : '',
                'N° de compte': l.compte, 'Client': l.tiers,
                'Libellé': l.libelle, 'Journal': l.journal, 'Lettrage': l.lettre,
                'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
                'Montant': Math.round((l.credit || 0) * 100) / 100,
                'Facture de même montant': l.exact ? (l.exact.numero || '(sans numéro)') : '',
                'Financement de cette facture': l.exact && l.exact.financement
                    ? R.getRule(l.exact.financement, state.rules).label : '',
                'Créances ouvertes du compte': l.nbOuvertes,
                'Reste dû du compte': Math.round((l.eurosOuverts || 0) * 100) / 100,
                'Candidates': l.candidates.map(c => (c.numero || '(sans n°)')
                    + ' ' + Math.round(c.resteDu) + ' €').join(' | '),
            })) : [{ 'Date': 'Tous les règlements sont rattachés à une facture' }]),
            'Paiements à pointer');
        // Et, en regard, tous les règlements avec le financement dont ils héritent.
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            e.lignes.filter(l => l.nature === 'reglement' || l.nature === 'avoir').map(l => ({
                'Date': l.date ? U.dateFR(l.date) : '',
                'N° de compte': l.compte, 'Client': l.tiers,
                'Libellé': l.libelle, 'Lettrage': l.lettre,
                'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
                'Montant': Math.round((l.credit || 0) * 100) / 100,
                'Financement': l.financement ? R.getRule(l.financement, state.rules).label : 'Non rattaché',
                'Type de client': l.typeClient || '',
                'Classé par': l.origineClassement || '',
            }))), 'Tous les règlements');
        XLSX.writeFile(wb, `Paiements_a_pointer_${new Date().toISOString().slice(0, 10)}.xlsx`);
        U.toast(`${U.nombre(aPointer.length)} paiements à pointer exportés.`, 'success');
    }

    /** Les créances à classer, telles qu'elles sont à l'écran. */
    function exporterAClasser() {
        const toutes = creancesAClasser();
        if (!toutes.length) { U.toast('Toutes les créances ont trouvé un financement.', 'info'); return; }
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            groupesAClasser(toutes).map(g => ({
                'Client': g.tiers, 'N° de compte': g.compte,
                'Créances': g.nb, 'Dont sans numéro': g.sansNumero,
                'Reste dû': Math.round(g.resteDu * 100) / 100,
                'Plus ancienne échéance': g.plusAncienne ? U.dateFR(g.plusAncienne) : '',
            }))), 'Par compte');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            toutes.map(c => ({
                'N° de facture': c.numero || '', 'Client': c.tiers, 'N° de compte': c.compte,
                'Financement': c.financement ? R.getRule(c.financement, state.rules).label : 'À classer',
                'Identifiant du tiers': c.identifiantTiers || '',
                'Libellé': c.libelle || '',
                'Reste dû': Math.round((c.resteDu || 0) * 100) / 100,
                'Date de facture': c.dateFacture ? U.dateFR(c.dateFacture) : '',
                'Échéance': c.dateEcheance ? U.dateFR(c.dateEcheance) : '',
            }))), 'Ligne à ligne');
        XLSX.writeFile(wb, `Creances_a_classer_${new Date().toISOString().slice(0, 10)}.xlsx`);
        U.toast(`${U.nombre(toutes.length)} créances à classer exportées.`, 'success');
    }

    /**
     * Tout ce qu'il y a à faire sur le grand livre, en haut de l'écran.
     *
     * Les boutons vivaient dans l'en-tête de leur tableau, sous six rangées de
     * filtres : ils n'étaient jamais vus. Ils sont désormais réunis là où le
     * regard tombe, avec le compte de ce qui les attend, et chacun conduit à
     * sa section.
     */
    function rendreActionsGL() {
        const el = $('#gl-actions');
        if (!el) return;
        const e = state.glEcritures;
        const nbPointer = e ? (e.orphelins || []).length : 0;
        const nbClasser = creancesAClasser().length;
        const nbRegles = (state.reglesClassement || []).length;
        const exact = !!state.options.montantsExacts;
        el.innerHTML = `
            <span class="gl-actions-titre">À faire</span>
            <button class="btn btn-secondary btn-sm" data-vers="#sec-pointage">Pointer les paiements
                <span class="compteur">${U.nombre(nbPointer)}</span></button>
            <button class="btn btn-secondary btn-sm" data-vers="#sec-aclasser">Classer les créances
                <span class="compteur">${U.nombre(nbClasser)}</span></button>
            <button class="btn btn-ghost btn-sm" data-vers="#sec-regles">Mes règles
                <span class="compteur">${U.nombre(nbRegles)}</span></button>
            <span style="margin-left:auto"></span>
            <button class="btn btn-ghost btn-sm" id="gl-actions-precision">${
                exact ? 'Montants arrondis' : 'Montants à l’euro'}</button>
            <button class="btn btn-primary btn-sm" id="gl-actions-export">Exporter le grand livre (Excel)</button>`;

        $$('[data-vers]', el).forEach(b => b.addEventListener('click', () => {
            const cible = $(b.dataset.vers);
            if (cible) cible.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }));
        $('#gl-actions-precision', el).addEventListener('click', async () => {
            state.options.montantsExacts = !state.options.montantsExacts;
            await sauverReglages();
            rendreTout();
        });
        $('#gl-actions-export', el).addEventListener('click', exporterBalanceGL);
    }

    /**
     * Ce qui pourrait expliquer un paiement non pointé.
     *
     * Un règlement orphelin se pointe contre les créances encore ouvertes du
     * même compte. Le montant identique est l'indice le plus fort — un
     * virement solde presque toujours une facture entière — et vient donc en
     * premier ; à défaut, les créances ouvertes du compte sont listées pour
     * que le rapprochement se fasse à l'œil.
     */
    /**
     * L'état du pointage : où en est le stock, et dans quel sens il va.
     *
     * Un montant non rapproché ne veut rien dire seul. Rapporté au total des
     * règlements du mois, il dit si le pointage suit ; comparé au mois
     * précédent, il dit s'il progresse.
     */
    /**
     * Le suivi des lignes non clôturées, dans la forme de la balance âgée.
     *
     * C'est la même lecture que la balance âgée du grand livre — une ligne par
     * sous-catégorie, une colonne par tranche d'ancienneté — mais tournée vers
     * l'argent déjà rentré que rien ne rapproche. Elle répond à une question
     * que la balance âgée ne pose pas : depuis combien de temps cet
     * encaissement attend-il d'être pointé, et sur quel dispositif ?
     */
    /**
     * La clé à coller dans une recherche pour retrouver l'écriture.
     *
     * Le numéro de pièce est le repère le plus court et le plus sûr : c'est
     * lui que Pennylane affiche. À défaut, le numéro de facture cité, puis le
     * couple compte + montant, qui ne laisse jamais bredouille.
     */
    function cleDeRecherche(l) {
        const b = l.brut || {};
        // Le numéro de facture cité d'abord : c'est le repère le plus parlant.
        if (l.numero) return l.numero;
        // Le numéro de pièce ensuite — sauf sur un report à nouveau, où la
        // même pièce couvre des milliers d'écritures et ne repère rien.
        if (b.numeroPiece && !/^an/i.test(String(l.journal || ''))) return b.numeroPiece;
        // À défaut, le compte et le montant : ce couple ne laisse jamais
        // bredouille, même sur un report.
        const mt = Math.round(Math.abs(l.credit || l.debit || 0));
        return ((l.compte || '') + ' ' + mt).trim();
    }

    /**
     * Les colonnes du pointage : d'abord retrouver la ligne, ensuite décider.
     *
     * L'ordre n'est pas décoratif. On cherche l'écriture dans la comptabilité
     * (la clé, la date, la pièce, le journal), on la reconnaît (le client, le
     * libellé, le montant), puis on lit ce que l'application propose et
     * pourquoi. Sans le repère en tête, la liste est belle et inutilisable.
     */
    function colonnesPointage() {
        const pastille = f => ({ certaine: 'pill-ok', forte: 'pill-ok', probable: 'pill-soft',
                                 'à vérifier': 'pill-warn' })[f] || 'pill-muted';
        return [
            { key: c => cleDeRecherche(c), label: 'À chercher',
              title: 'Collez cette clé dans la recherche de Pennylane pour tomber sur l’écriture.',
              format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
            { key: 'date', label: 'Date', align: 'center', format: U.dateFR },
            { key: c => (c.brut && c.brut.numeroPiece) || '', label: 'N° de pièce',
              format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
            { key: 'journal', label: 'Journal', align: 'center',
              format: v => U.escapeHtml(v || '—') },
            { key: 'compte', label: 'Compte client',
              format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
            { key: 'tiers', label: 'Client',
              format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            { key: 'libelle', label: 'Libellé de l’écriture',
              format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            { key: 'credit', label: 'Montant reçu', align: 'right', format: U.euros },
            { key: 'nature', label: 'Nature', align: 'center',
              format: v => v === 'avoir' ? '<span class="pill pill-muted">avoir</span>'
                                         : '<span class="pill">règlement</span>' },
            { key: 'force', label: 'Confiance', align: 'center', format: (v, r) => v
                ? `<span class="pill ${pastille(v)}">${U.escapeHtml(v)}</span>`
                : '<span class="ag-zero">·</span>' },
            { key: c => c.proposition ? c.proposition.map(x => x.numero || 'sans n°').join(' + ') : '',
              label: 'Facture proposée', sortable: false,
              format: (v, r) => r.proposition
                ? `<span class="mono">${U.escapeHtml(v)}</span>`
                  + `<span class="cell-mini">reste après lettrage : ${U.euros(
                      r.proposition.reduce((a, x) => a + (x.resteDu || 0), 0) - (r.credit || 0))}</span>`
                : '<span class="ag-zero">·</span>' },
            { key: 'raison', label: 'Pourquoi', sortable: false,
              format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
        ];
    }

    /**
     * Le suivi complet des lignes non clôturées, en Excel.
     *
     * Trois feuilles : la synthèse par sous-catégorie et par ancienneté, la
     * même par catégorie, et le détail ligne à ligne avec le repère de chaque
     * écriture et la contrepartie proposée. C'est la balance âgée de ce qui
     * est rentré sans rien solder.
     */
    function exporterSuiviPointage() {
        const e = state.glEcritures;
        const nonPointes = (e && (e.nonPointes || e.orphelins)) || [];
        if (!nonPointes.length) { U.toast('Aucune ligne non pointée à exporter.', 'error'); return; }
        const brut = GL.pointageParFinancement(nonPointes, state.filtres.dateRef);
        const synthese = rows => rows.map(r => {
            const o = { 'Sous-catégorie': libellePointage(r), 'Lignes': r.nb,
                        'Montant non pointé': arrondi(r.euros) };
            for (const b of R.AGING_BUCKETS.slice().reverse()) {
                o[b.key === 'nonEchu' ? 'Du jour' : b.label] = arrondi(r[b.key] || 0);
            }
            o['La plus ancienne'] = r.plusAncien ? U.dateFR(r.plusAncien) : '';
            return o;
        });
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
            { 'Lecture': "Le suivi des règlements et avoirs qu'aucune facture ne rapproche encore — "
                + "l'argent est rentré, mais il ne solde rien dans la balance âgée." },
            { 'Lecture': "Même forme que la balance âgée du grand livre : une ligne par sous-catégorie, "
                + "une colonne par tranche d'ancienneté." },
            { 'Lecture': "L'ancienneté n'est pas celle d'une échéance — un règlement n'est dû à personne. "
                + "C'est le temps qu'il passe sans être pointé, depuis la date de l'écriture." },
            { 'Lecture': "La feuille « Détail » donne chaque ligne avec sa clé de recherche Pennylane, "
                + "son numéro de pièce, son journal, et la facture que l'application propose." },
            { 'Lecture': "Arrêté au " + U.dateFR(state.filtres.dateRef) + "." },
        ]), 'Comment lire');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(synthese(brut)), 'Par sous-catégorie');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            synthese(regrouperPointage(brut)).map(o => {
                const c = { 'Catégorie': o['Sous-catégorie'], ...o };
                delete c['Sous-catégorie'];
                return c;
            })), 'Par catégorie');
        const avec = rapprochementsPossibles(nonPointes);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(avec.map(l => ({
            'À chercher dans Pennylane': cleDeRecherche(l),
            'Date de l’écriture': l.date ? U.dateFR(l.date) : '',
            'N° de pièce': (l.brut && l.brut.numeroPiece) || '',
            'Journal': l.journal || '',
            'Compte client': l.compte || '',
            'Client': l.tiers || '',
            'Libellé de l’écriture': l.libelle || '',
            'Montant reçu': arrondi(l.credit || 0),
            'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
            'Sous-catégorie': l.financement ? R.getRule(l.financement, state.rules).label : 'À classer',
            'Catégorie': l.financement ? R.categorieDe(l.financement, state.rules) : 'À classer',
            'Jours sans pointage': l.date ? R.diffDays(state.filtres.dateRef, l.date) : '',
            'Tranche': l.date ? ((R.bucketFor(R.diffDays(state.filtres.dateRef, l.date)) || {}).label || '') : '',
            'Confiance': l.force || '',
            'Facture proposée': l.proposition ? l.proposition.map(x => x.numero || 'sans n°').join(' + ') : '',
            'Restant dû de la facture': l.proposition
                ? arrondi(l.proposition.reduce((a, x) => a + (x.resteDu || 0), 0)) : '',
            'Reste après lettrage': l.proposition
                ? arrondi(l.proposition.reduce((a, x) => a + (x.resteDu || 0), 0) - (l.credit || 0)) : '',
            'Pourquoi': l.raison || '',
            'Créances ouvertes sur le compte': l.nbOuvertes || 0,
            'Créances les plus proches': (l.candidates || [])
                .map(c => (c.numero || 'sans n°') + ' : ' + Math.round(c.resteDu) + ' €').join(' · '),
        }))), 'Détail');
        const nom = `Suivi_lignes_non_cloturees_${new Date().toISOString().slice(0, 10)}.xlsx`;
        XLSX.writeFile(wb, nom);
        U.toast(`${U.nombre(nonPointes.length)} lignes exportées — ${nom}`, 'success', 7000);
    }

    /** Les lignes d'un dispositif, en Excel, avec les mêmes repères. */
    function exporterPointage(row, avec) {
        const lignes = (avec || []).map(l => ({
            'À chercher dans Pennylane': cleDeRecherche(l),
            'Date de l’écriture': l.date ? U.dateFR(l.date) : '',
            'N° de pièce': (l.brut && l.brut.numeroPiece) || '',
            'Journal': l.journal || '',
            'Compte client': l.compte || '',
            'Client': l.tiers || '',
            'Libellé de l’écriture': l.libelle || '',
            'Montant reçu': arrondi(l.credit || 0),
            'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
            'Lettrage': l.lettre === GL.POOL_NON_LETTRE ? 'non lettré' : (l.lettre || ''),
            'Sous-catégorie': l.financement ? R.getRule(l.financement, state.rules).label : 'À classer',
            'Jours sans pointage': l.date ? R.diffDays(state.filtres.dateRef, l.date) : '',
            'Confiance': l.force || '',
            'Facture proposée': l.proposition ? l.proposition.map(x => x.numero || 'sans n°').join(' + ') : '',
            'Restant dû de la facture': l.proposition
                ? arrondi(l.proposition.reduce((a, x) => a + (x.resteDu || 0), 0)) : '',
            'Reste après lettrage': l.proposition
                ? arrondi(l.proposition.reduce((a, x) => a + (x.resteDu || 0), 0) - (l.credit || 0)) : '',
            'Pourquoi': l.raison || '',
            'Créances ouvertes sur le compte': l.nbOuvertes || 0,
            'Reste dû sur le compte': arrondi(l.eurosOuverts || 0),
            'Créances les plus proches': (l.candidates || [])
                .map(c => (c.numero || 'sans n°') + ' : ' + Math.round(c.resteDu) + ' €').join(' · '),
        }));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lignes), 'À pointer');
        const nom = (libellePointage(row) || 'pointage').replace(/[^\w -]+/g, '').slice(0, 24);
        XLSX.writeFile(wb, `Pointage_${nom}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    function rendrePointageParFinancement(e) {
        const el = $('#gl-pointage-financement');
        if (!el) return;
        const nonPointes = (e && (e.nonPointes || e.orphelins)) || [];
        if (!nonPointes.length) { el.innerHTML = ''; return; }

        const niveau = state.ui.pointageNiveau || 'financement';
        $$('#seg-pointage-niveau .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.niveau === niveau));

        const brut = GL.pointageParFinancement(nonPointes, state.filtres.dateRef);
        // Le regroupement par catégorie se fait sur le même calcul : une
        // sous-catégorie appartient à une catégorie, la somme suit.
        const rows = niveau === 'categorie' ? regrouperPointage(brut) : brut;
        state.pointageRows = rows;

        const cols = [
            { key: 'cle', label: niveau === 'categorie' ? 'Catégorie' : 'Sous-catégorie',
              format: (v, r) => `<span class="pill">${U.escapeHtml(libellePointage(r))}</span>` },
            { key: 'nb', label: 'Lignes', align: 'right', format: U.nombre },
            { key: 'euros', label: 'Montant non pointé', align: 'right',
              format: v => `<strong>${fmtAg(v)}</strong>` },
        ];
        // Les tranches, de la plus ancienne à la plus récente, comme la
        // balance âgée : ce qui traîne se lit à gauche.
        const tranches = R.AGING_BUCKETS.slice().reverse();
        for (const b of tranches) {
            cols.push({ key: b.key,
                // « Non échu » n'a pas de sens pour un règlement : il n'est dû
                // à personne. Cette colonne-là, c'est l'écriture du jour même.
                label: b.key === 'nonEchu' ? 'Du jour' : b.label, align: 'right',
                title: b.key === 'nonEchu' ? 'Écritures passées aujourd’hui'
                                           : 'Sans pointage depuis ' + b.label,
                format: v => v ? fmtAg(v) : '<span class="ag-zero">·</span>' });
        }
        cols.push({ key: 'plusAncien', label: 'La plus ancienne', align: 'center',
            format: v => v ? U.dateFR(v) : '—' });

        const total = { cle: 'TOTAL', nb: 0, euros: 0, plusAncien: null };
        for (const b of R.AGING_BUCKETS) total[b.key] = 0;
        for (const r of rows) {
            total.nb += r.nb; total.euros += r.euros;
            for (const b of R.AGING_BUCKETS) total[b.key] += r[b.key] || 0;
            if (r.plusAncien && (!total.plusAncien || r.plusAncien < total.plusAncien)) {
                total.plusAncien = r.plusAncien;
            }
        }
        const pied = { cle: '<strong>Total</strong>', nb: `<strong>${U.nombre(total.nb)}</strong>`,
                       euros: `<strong>${fmtAg(total.euros)}</strong>`,
                       plusAncien: total.plusAncien ? U.dateFR(total.plusAncien) : '' };
        for (const b of R.AGING_BUCKETS) pied[b.key] = total[b.key] ? fmtAg(total[b.key]) : '';

        el.innerHTML = U.table(cols, rows, {
            vide: 'Toutes les écritures sont pointées.',
            total: pied,
            onRowClick: true,
        });
        el.querySelectorAll('tbody tr[data-row]').forEach(tr => {
            tr.style.cursor = 'pointer';
            tr.addEventListener('click', () => montrerLignesPointage(rows[+tr.dataset.row]));
        });
    }

    /** Le libellé d'une ligne du suivi : le dispositif, ou « À classer ». */
    function libellePointage(r) {
        if (!r || !r.cle || r.cle === GL.A_CLASSER) return 'À classer';
        if (r.categorie) return r.cle;
        return R.getRule(r.cle, state.rules).label;
    }

    /** Les sous-catégories, remontées à leur catégorie. */
    function regrouperPointage(rows) {
        const par = new Map();
        for (const r of rows) {
            const cat = (r.cle && r.cle !== GL.A_CLASSER)
                ? R.categorieDe(r.cle, state.rules) : 'À classer';
            let o = par.get(cat);
            if (!o) {
                o = { cle: cat, categorie: true, nb: 0, euros: 0, sansDate: 0, plusAncien: null, lignes: [] };
                for (const b of R.AGING_BUCKETS) o[b.key] = 0;
                par.set(cat, o);
            }
            o.nb += r.nb; o.euros += r.euros; o.sansDate += r.sansDate;
            o.lignes = o.lignes.concat(r.lignes);
            for (const b of R.AGING_BUCKETS) o[b.key] += r[b.key] || 0;
            if (r.plusAncien && (!o.plusAncien || r.plusAncien < o.plusAncien)) o.plusAncien = r.plusAncien;
        }
        return [...par.values()].sort((a, b) => Math.abs(b.euros) - Math.abs(a.euros));
    }

    /**
     * Les règlements d'une ligne du suivi, avec de quoi les retrouver.
     *
     * Retrouver une écriture dans Pennylane demande son repère exact : le
     * numéro de pièce, le journal, la date, le compte. Ils sont tous là, et la
     * colonne « À chercher » donne la chaîne à coller dans la recherche.
     */
    function montrerLignesPointage(row) {
        if (!row) return;
        const lignes = (row.lignes || []).slice()
            .sort((a, b) => Math.abs(b.credit || 0) - Math.abs(a.credit || 0));
        const avec = rapprochementsPossibles(lignes);
        const corps = U.table(colonnesPointage(), avec.slice(0, 2000),
            { vide: 'Aucune écriture.' });
        const titre = libellePointage(row) + ' — ' + U.euros(row.euros)
            + ' sur ' + U.nombre(row.nb) + ' lignes non pointées';
        U.modal(titre,
            (avec.length > 2000
                ? `<p class="fv-hint">2 000 premières lignes affichées sur ${U.nombre(avec.length)} — l'export les donne toutes.</p>`
                : '')
            + corps,
            [{ label: 'Exporter ces lignes', close: false,
               onClick: () => exporterPointage(row, avec) },
             { label: 'Fermer', primary: true }], { large: true });
    }

    function rendrePointageParMois(e) {
        const kpi = $('#gl-pointage-kpi'), tab = $('#gl-pointage-mois');
        if (!kpi || !tab) return;
        const rows = GL.pointageParMois(e.lignes || []);
        if (!rows.length) { kpi.innerHTML = ''; tab.innerHTML = ''; return; }

        const total = rows.reduce((a, m) => ({
            nb: a.nb + m.nb, euros: a.euros + m.euros,
            nbNonPointes: a.nbNonPointes + m.nbNonPointes,
            eurosNonPointes: a.eurosNonPointes + m.eurosNonPointes,
        }), { nb: 0, euros: 0, nbNonPointes: 0, eurosNonPointes: 0 });

        // Les douze derniers mois documentés : au-delà, la tendance se lit dans
        // le tableau, pas dans une tuile.
        const recents = rows.slice(-12);
        const dernier = recents[recents.length - 1] || {};
        const avant = recents[recents.length - 2] || null;
        const fleche = v => v == null ? '' : (v > 0 ? '▲ ' : v < 0 ? '▼ ' : '= ');

        kpi.innerHTML = [
            tuileDetail(U.euros(total.eurosNonPointes), 'Montant non rapproché',
                `${U.nombre(total.nbNonPointes)} règlements et avoirs`, U.couleurs.retard,
                'restés dans le pool non lettré de leur compte'),
            tuileDetail(U.pourcent(total.euros ? total.eurosNonPointes / total.euros * 100 : 0, 1),
                'Part de ce qui rentre', `${U.pourcent(total.nb ? total.nbNonPointes / total.nb * 100 : 0, 1)} en nombre`,
                U.couleurs.indigo, 'sur l’ensemble des règlements du grand livre'),
            tuileDetail(fleche(dernier.varEuros) + U.euros(Math.abs(dernier.varEuros || 0)),
                `Variation sur ${U.moisLabel(dernier.mois, true)}`,
                (dernier.varNb == null ? '—' : fleche(dernier.varNb) + U.nombre(Math.abs(dernier.varNb)) + ' règlements'),
                (dernier.varEuros || 0) > 0 ? U.couleurs.retard : U.couleurs.paye,
                avant ? `par rapport à ${U.moisLabel(avant.mois, true)}` : 'premier mois documenté'),
            tuileDetail(U.euros(dernier.eurosNonPointes || 0), `Non rapproché sur ${U.moisLabel(dernier.mois, true)}`,
                `${U.nombre(dernier.nbNonPointes || 0)} sur ${U.nombre(dernier.nb || 0)} règlements · `
                + U.pourcent(dernier.tauxEuros || 0, 1), U.couleurs.nonEchue,
                'le mois le plus récent du grand livre'),
        ].join('');

        const ecart = (v, fmt) => v == null ? '<span class="ag-zero">·</span>'
            : `<span class="${v > 0 ? 'cmp-mauvais' : v < 0 ? 'cmp-bon' : ''}">${fleche(v)}${fmt(Math.abs(v))}</span>`;
        tab.innerHTML = U.table([
            { key: 'mois', label: 'Mois', format: v => U.moisLabel(v, true) },
            { key: 'nb', label: 'Règlements', align: 'right', format: U.nombre },
            { key: 'nbNonPointes', label: 'Dont non rapprochés', align: 'right', format: U.nombre },
            { key: 'euros', label: 'Montant reçu', align: 'right', format: fmtAg },
            { key: 'eurosNonPointes', label: 'Montant non rapproché', align: 'right',
              format: v => `<strong>${fmtAg(v)}</strong>` },
            { key: 'tauxEuros', label: 'Part non rapprochée', align: 'right',
              format: (v, r) => `${U.pourcent(v, 1)}<span class="cell-mini">${U.pourcent(r.tauxNb, 1)} en nombre</span>` },
            { key: 'varEuros', label: 'Variation en montant', align: 'right', sortable: false,
              format: v => ecart(v, x => fmtAg(x)) },
            { key: 'varNb', label: 'Variation en nombre', align: 'right', sortable: false,
              format: v => ecart(v, x => U.nombre(x)) },
        ], rows.slice().reverse(), { vide: 'Aucun règlement daté.' });
    }

    /** Les propositions de rapprochement, calculées par le module comptable. */
    function rapprochementsPossibles(paiements) {
        return GL.propositionsRapprochement(paiements || [], state.glCreances || []);
    }

    /**
     * Les règlements que rien ne rattache.
     *
     * Le classement d'une facture descend sur tout ce qui la solde : son
     * règlement, son avoir, son rejet. Mais un règlement seul dans son
     * lettrage — un acompte, un virement non pointé, un solde de tout compte —
     * n'a aucune facture de qui hériter. Le deviner serait faux ; il est donc
     * montré tel quel, du plus gros au plus petit, pour être pointé.
     */
    function rendreOrphelins() {
        const el = $('#gl-orphelins'), note = $('#gl-orphelins-note');
        if (!el || !note) return;
        const e = state.glEcritures;
        if (!e) {
            note.innerHTML = '<p>Rechargez le grand livre pour voir le détail des écritures : '
                + 'les règlements ne sont conservés que depuis le dernier import.</p>';
            el.innerHTML = '';
            return;
        }
        const st = e.stats;
        const totalRegl = st.reglements + st.avoirs;
        const nonPointes = e.nonPointes || e.orphelins;
        note.innerHTML = `<p>Sur ${U.nombre(totalRegl)} règlements et avoirs du grand livre, `
            + `<strong>${U.nombre(st.nonPointes || 0)}</strong> (${U.euros(st.eurosNonPointes || 0)}) `
            + `sont restés dans le pool non lettré de leur compte : aucune lettre ne les rattache à une `
            + `facture, ils sont donc non pointés. Parmi eux, `
            + `<strong>${U.nombre(st.reglementsOrphelins)}</strong> (${U.euros(st.eurosReglementsOrphelins)}) `
            + `n'ont même aucune facture dans leur pool. Les `
            + `${U.nombre(totalRegl - (st.nonPointes || 0))} autres portent une lettre de lettrage : `
            + `la comptabilité les a rapprochés de la facture qu'ils soldent.</p>`;

        rendrePointageParFinancement(e);
        rendrePointageParMois(e);
        const avecRappro = rapprochementsPossibles(nonPointes);
        const parForce = {};
        for (const o of avecRappro) if (o.force) parForce[o.force] = (parForce[o.force] || 0) + 1;
        const ordre = ['certaine', 'forte', 'probable', 'à vérifier'];
        const trouvees = ordre.filter(f => parForce[f]);
        if (trouvees.length) {
            note.innerHTML += `<p>L'application propose une contrepartie pour `
                + `<strong>${U.nombre(X.sum(trouvees, f => parForce[f]))}</strong> d'entre eux : `
                + trouvees.map(f => `${U.nombre(parForce[f])} ${f}${parForce[f] > 1 ? 's' : ''}`).join(' · ')
                + `. Rien n'est pointé automatiquement — la colonne « Rapprochement proposé » nomme la `
                + `facture et la raison, et l'export en donne la liste entière.</p>`;
        }

        // Les propositions d'abord : c'est là qu'il y a quelque chose à faire.
        const rang = { certaine: 0, forte: 1, probable: 2, 'à vérifier': 3 };
        const liste = avecRappro.slice()
            .sort((a, b) => (rang[a.force] == null ? 9 : rang[a.force]) - (rang[b.force] == null ? 9 : rang[b.force])
                || (b.credit || 0) - (a.credit || 0))
            .slice(0, 2000);
        el.innerHTML = U.table(colonnesPointage(), liste,
            { vide: 'Tous les règlements sont rattachés à une facture.' });
    }

    /**
     * Les créances qu'aucun recoupement n'a su classer, et de quoi les classer.
     *
     * C'est la seule ligne du tableau sur laquelle il y a quelque chose à faire.
     * Les traiter une par une n'est pas tenable à mille lignes : on coche, on
     * choisit un financement, on applique — et le choix rejoint le référentiel,
     * donc il vaut aussi pour les extraits suivants.
     */
    /**
     * Les règles de classement écrites à la main.
     *
     * Le grand livre ne nomme aucun dispositif, et le recoupement automatique
     * n'en retrouve qu'une partie : le reste, il faut le dire. Une règle écrite
     * une fois — « le nom du client contient ALMA » — range d'un coup tout ce
     * qui lui ressemble, dans cet extrait comme dans les prochains.
     *
     * Deux comptages, parce qu'ils ne disent pas la même chose : ce que la
     * règle *reconnaît*, et ce qu'elle *classe* réellement — une créance déjà
     * rattachée à sa facture Monday n'a pas besoin d'elle.
     */
    function rendreReglesLivrees() {
        const el = $('#gl-regles-livrees');
        if (!el) return;
        const portees = GL.porteeDesMotifs(state.glCreances || [])
            .filter(p => p.nb > 0)
            .sort((a, b) => b.nb - a.nb);
        if (!portees.length) { el.innerHTML = ''; return; }
        const nb = X.sum(portees, p => p.nb), euros = X.sum(portees, p => p.euros);
        el.innerHTML = `<p class="aide-bloc">Ces règles sont déjà en place, vous n'avez rien à faire :
            elles lisent le nom du compte client et en déduisent le financement. Elles classent
            aujourd'hui <strong>${U.nombre(nb)} créances</strong> pour ${U.euros(euros)}.
            Vos propres règles, écrites ci-dessous, passent avant elles.</p>`
            + U.table([
                { key: 'libelle', label: 'Quand le compte client dit…' },
                { key: 'financement', label: 'La créance est classée en', format: (v, r) =>
                    `<span class="pill">${U.escapeHtml(R.getRule(v, state.rules).label)}</span>`
                    + (r.arbitrage === 'poleEmploi'
                        ? ' <span class="fv-hint">ou POEI selon le montant</span>'
                        : r.arbitrage === 'opco'
                            ? ' <span class="fv-hint">ou OPCO - Alternance selon la facture</span>' : '') },
                { key: 'nb', label: 'Créances classées', align: 'right', format: U.nombre },
                { key: 'euros', label: 'Reste dû', align: 'right', format: U.euros },
            ], portees, { vide: '' });
    }

    function rendreReglesClassement() {
        rendreReglesLivrees();
        const el = $('#gl-regles-table');
        if (!el) return;
        remplirFormRegle();

        const regles = state.reglesClassement || [];
        const creances = state.glCreances || [];
        const portees = GL.porteeDesRegles(creances, regles);
        // Ce que chaque règle a effectivement classé : l'origine porte son nom.
        const posees = new Map();
        for (const c of creances) {
            const o = c.origineClassement || '';
            if (!o.startsWith('Règle : ')) continue;
            const e = posees.get(o.slice(8)) || { nb: 0, euros: 0 };
            e.nb++; e.euros += c.resteDu || 0;
            posees.set(o.slice(8), e);
        }

        const lignes = regles.map((r, i) => {
            const p = portees[i] || { nb: 0, euros: 0 };
            const q = posees.get(GL.etiquetteRegle(r)) || { nb: 0, euros: 0 };
            return { i, regle: r, nbVus: p.nb, nbPoses: q.nb, eurosPoses: q.euros,
                     financement: r.financement };
        });

        el.innerHTML = U.table([
            { key: 'i', label: 'Ordre', align: 'center', width: '78px', format: v => `
                <span class="regle-ordre">
                    <button class="btn-icone regle-monter" data-i="${v}"${v === 0 ? ' disabled' : ''}
                            title="Monter : la règle sera examinée plus tôt">&#9650;</button>
                    <button class="btn-icone regle-descendre" data-i="${v}"${v === lignes.length - 1 ? ' disabled' : ''}
                            title="Descendre">&#9660;</button>
                </span>` },
            { key: 'regle', label: 'Règle', format: v => U.escapeHtml(GL.etiquetteRegle(v)) },
            { key: 'financement', label: 'Classe en', format: v =>
                `<span class="pill">${U.escapeHtml(R.getRule(v, state.rules).label)}</span>` },
            { key: 'nbVus', label: 'Reconnaît', align: 'right',
              title: 'Créances du grand livre où le motif se retrouve', format: U.nombre },
            { key: 'nbPoses', label: 'Classe', align: 'right',
              title: 'Créances que cette règle a réellement classées — les autres l’étaient déjà par une source plus sûre',
              format: U.nombre },
            { key: 'eurosPoses', label: 'Reste dû classé', align: 'right', format: U.euros },
            { key: '__sup', label: '', align: 'center', width: '40px', format: (v, r) =>
                `<button class="btn-icone regle-supprimer" data-i="${r.i}" title="Supprimer cette règle">&times;</button>` },
        ], lignes, { vide: 'Aucune règle pour l’instant. Écrivez-en une ci-dessus.' });

        $$('.regle-supprimer', el).forEach(b => b.addEventListener('click', () => {
            const r = state.reglesClassement[Number(b.dataset.i)];
            if (!r) return;
            state.reglesClassement.splice(Number(b.dataset.i), 1);
            appliquerReglesClassement(`Règle supprimée : ${GL.etiquetteRegle(r)}.`);
        }));
        const bouger = (i, pas) => {
            const l = state.reglesClassement, j = i + pas;
            if (j < 0 || j >= l.length) return;
            [l[i], l[j]] = [l[j], l[i]];
            appliquerReglesClassement(null);
        };
        $$('.regle-monter', el).forEach(b => b.addEventListener('click', () => bouger(Number(b.dataset.i), -1)));
        $$('.regle-descendre', el).forEach(b => b.addEventListener('click', () => bouger(Number(b.dataset.i), 1)));
    }

    /** Les listes du formulaire, remplies une fois pour toutes. */
    function remplirFormRegle() {
        const champ = $('#gl-regle-champ');
        if (!champ || champ.options.length) return;
        champ.innerHTML = GL.CHAMPS_REGLE
            .map(c => `<option value="${U.escapeHtml(c.cle)}">${U.escapeHtml(c.label)}</option>`).join('');
        $('#gl-regle-op').innerHTML = GL.OPERATEURS
            .map(o => `<option value="${U.escapeHtml(o.cle)}">${U.escapeHtml(o.label)}</option>`).join('');
        $('#gl-regle-fin').innerHTML = '<option value="">Classer en…</option>'
            + state.rules.filter(r => r.key !== 'INCONNU')
                .map(r => `<option value="${U.escapeHtml(r.key)}">${U.escapeHtml(r.label)}</option>`).join('');
    }

    /** La règle en cours d'écriture, telle qu'elle est dans le formulaire. */
    function regleDuFormulaire() {
        return { champ: $('#gl-regle-champ').value, operateur: $('#gl-regle-op').value,
                 valeur: ($('#gl-regle-val').value || '').trim(),
                 financement: $('#gl-regle-fin').value };
    }

    // Les origines de classement qui passent APRÈS les règles écrites : une
    // nouvelle règle les remplace, alors qu'elle s'incline devant les autres.
    const ORIGINES_APRES_REGLES = new Set(['Type de client (facturation)',
        'Héritée du fichier (à vérifier)', 'Identifiant du tiers', 'Compte client']);

    /**
     * L'aperçu, avant d'écrire quoi que ce soit.
     *
     * Une règle trop large se voit à ce compte : « reconnaît 4 210 créances »
     * n'est pas une règle, c'est un accident. Autant le montrer avant.
     */
    function rendreApercuRegle() {
        const el = $('#gl-regle-apercu');
        if (!el) return;
        const r = regleDuFormulaire();
        if (!r.valeur) {
            el.textContent = 'Saisissez le texte à rechercher pour voir ce que la règle toucherait.';
            return;
        }
        const vus = (state.glCreances || []).filter(c => GL.regleCorrespond(r, c));
        if (!vus.length) { el.textContent = 'Aucune créance ne correspond à ce texte pour l’instant.'; return; }
        // Ajoutée en dernier, la règle ne prend que ce qu'aucune source plus
        // sûre — ni facture, ni référentiel, ni règle déjà écrite — ne tient.
        const pris = vus.filter(c => !c.financement || ORIGINES_APRES_REGLES.has(c.origineClassement));
        el.innerHTML = `Cette règle reconnaît <strong>${U.nombre(vus.length)}</strong> créance${vus.length > 1 ? 's' : ''} `
            + `du grand livre et en classerait <strong>${U.nombre(pris.length)}</strong> `
            + `(${U.euros(X.sum(pris, c => c.resteDu))})`
            + (pris.length < vus.length
                ? ` — les ${U.nombre(vus.length - pris.length)} autres sont déjà rattachées à une source plus sûre.`
                : '.');
    }

    /** Enregistre, reclasse, réaffiche. */
    async function appliquerReglesClassement(message) {
        try { await S.set('rec_regles_classement', state.reglesClassement); } catch { /* ignore */ }
        recalculerBalanceGL();
        rendreTout();
        rendreApercuRegle();
        if (message) U.toast(message, 'success', 7000);
    }

    /** Les créances qu'aucun recoupement n'a su classer. */
    /**
     * Ce qu'il reste à compléter, selon ce qu'on cherche à combler.
     *
     * « Sans dispositif » : aucun recoupement n'a trouvé le financement.
     * « Sans date de formation » : le dispositif est connu, mais la date que
     * son barème réclame manque, et l'échéance est retombée sur celle du grand
     * livre. C'est la famille la plus lourde, et c'est une date — pas un
     * classement — qui la débloque.
     */
    function creancesAClasser() {
        const quoi = state.ui.quoiAClasser || 'dispositif';
        const lot = quoi === 'date'
            ? (state.glCreances || []).filter(c => c.financement
                && c.echeanceOrigine === 'Grand livre'
                && !c.complementLe)
            : (state.glCreances || []).filter(c => !c.financement);
        return lot.sort((a, b) => Math.abs(b.resteDu) - Math.abs(a.resteDu));
    }

    /**
     * L'identité d'une créance pour la sélection.
     *
     * Le numéro de facture quand il existe ; sinon ce qui ne bouge pas d'un
     * rendu à l'autre : le compte, la date et le montant. Sans cela une case
     * cochée se décoche au réaffichage.
     */
    function idCreance(c) {
        if (c.cle) return 'f:' + c.cle;
        return 'l:' + (c.compte || '') + '|' + (c.numero || '')
            + '|' + (c.dateFacture ? c.dateFacture.getTime() : '')
            + '|' + Math.round((c.resteDu || 0) * 100);
    }

    /**
     * Le même reste à classer, vu par compte client.
     *
     * Deux cents lignes à cocher une par une ne sont pas un travail ; les
     * mêmes deux cents lignes rangées en quarante clients le sont. Un compte
     * porte presque toujours un seul dispositif, et c'est de toute façon à ce
     * niveau que la règle s'écrira.
     */
    function groupesAClasser(liste) {
        const m = new Map();
        for (const c of liste) {
            const cle = c.compte || ('tiers:' + (c.tiers || '?'));
            let g = m.get(cle);
            if (!g) {
                g = { cle, id: 'g:' + cle, compte: c.compte || '', tiers: c.tiers || '',
                      nb: 0, resteDu: 0, avecNumero: 0, sansNumero: 0,
                      plusAncienne: null, creances: [] };
                m.set(cle, g);
            }
            g.nb++;
            g.resteDu += c.resteDu || 0;
            if (c.cle) g.avecNumero++; else g.sansNumero++;
            if (c.dateEcheance && (!g.plusAncienne || c.dateEcheance < g.plusAncienne)) {
                g.plusAncienne = c.dateEcheance;
            }
            g.creances.push(c);
        }
        return [...m.values()].sort((a, b) => Math.abs(b.resteDu) - Math.abs(a.resteDu));
    }

    /**
     * Les créances à classer, et de quoi les classer.
     *
     * C'est la seule ligne du tableau sur laquelle il y a quelque chose à
     * faire. On coche — un client entier ou une ligne —, on choisit un
     * financement, on applique. Ce qui porte un numéro de facture rejoint le
     * référentiel ; ce qui n'en a pas devient une règle sur son compte. Dans
     * les deux cas le choix est conservé et vaut pour les extraits suivants,
     * et dans les deux cas la case se coche : rien n'est bloqué.
     */
    function rendreAClasser() {
        const el = $('#aging-gl-aclasser');
        if (!el) return;
        const sel = state.ui.selGL || (state.ui.selGL = new Set());
        const vue = state.ui.vueAClasser || 'compte';
        $$('#seg-gl-aclasser .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.vue === vue));
        const quoi = state.ui.quoiAClasser || 'dispositif';
        $$('#seg-gl-quoi .seg-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.quoi === quoi));
        const titre = $('#sec-aclasser-titre'), aide = $('#sec-aclasser-aide');
        if (titre) titre.textContent = quoi === 'date'
            ? 'Les créances sans date de formation' : 'Les créances à classer';
        if (aide) aide.textContent = quoi === 'date'
            ? 'Leur dispositif est connu, mais la date que son barème réclame manque : '
              + 'l’échéance est retombée sur celle du grand livre. Complétez la date, '
              + 'et votre règle s’applique.'
            : 'Aucun recoupement n’a permis de leur attribuer un financement';

        const toutes = creancesAClasser();
        rendreSuggestionsRegles(toutes);

        if (vue === 'compte') {
            const groupes = groupesAClasser(toutes).slice(0, 2000);
            el.innerHTML = U.table([
                { key: '__sel', label: '', align: 'center', width: '34px', sortable: false,
                  format: (v, r) => `<input type="checkbox" class="gl-sel" data-id="${U.escapeHtml(r.id)}"${sel.has(r.id) ? ' checked' : ''}>` },
                { key: 'tiers', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'compte', label: 'Compte', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                { key: 'nb', label: 'Créances', align: 'right', format: U.nombre },
                { key: 'sansNumero', label: 'Sans n°', align: 'right',
                  title: 'Créances sans numéro de facture : elles se classent par une règle sur le compte',
                  format: v => v ? U.nombre(v) : '<span class="ag-zero">·</span>' },
                { key: 'resteDu', label: 'Reste dû', align: 'right', format: U.euros },
                { key: 'plusAncienne', label: 'Plus ancienne échéance', align: 'center', format: U.dateFR },
                { key: '__regle', label: '', align: 'center', width: '110px', sortable: false,
                  format: (v, r) => r.compte
                      ? `<button class="btn btn-ghost btn-xs gl-depuis-ligne" data-champ="compte" data-valeur="${U.escapeHtml(r.compte)}">Écrire une règle</button>`
                      : '' },
            ], groupes, { vide: 'Toutes les créances ont trouvé un financement.' });
            brancherAClasser(el, groupes);
            rendreBarreGL(groupes, 'compte');
            return;
        }

        const lignes = toutes.slice(0, 2000).map(c => ({ ...c, id: idCreance(c) }));
        el.innerHTML = U.table([
            { key: '__sel', label: '', align: 'center', width: '34px', sortable: false,
              format: (v, r) => `<input type="checkbox" class="gl-sel" data-id="${U.escapeHtml(r.id)}"${sel.has(r.id) ? ' checked' : ''}>` },
            { key: 'numero', label: 'Facture', format: v => v ? `<span class="mono">${U.escapeHtml(v)}</span>` : '<span class="pill pill-muted">sans numéro</span>' },
            { key: 'tiers', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            { key: 'compte', label: 'Compte', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
            { key: 'resteDu', label: 'Reste dû', align: 'right', format: U.euros },
            { key: 'dateEcheance', label: 'Échéance', align: 'center', format: U.dateFR },
            { key: 'dateFacture', label: 'Facture', align: 'center', format: U.dateFR },
            { key: '__regle', label: '', align: 'center', width: '110px', sortable: false,
              format: (v, r) => r.tiers
                  ? `<button class="btn btn-ghost btn-xs gl-depuis-ligne" data-champ="tiers" data-valeur="${U.escapeHtml(r.tiers)}">Écrire une règle</button>`
                  : '' },
        ], lignes, { vide: 'Toutes les créances ont trouvé un financement.' });
        brancherAClasser(el, lignes);
        rendreBarreGL(lignes, 'ligne');
    }

    /** Cases à cocher et raccourcis « écrire une règle », dans les deux vues. */
    function brancherAClasser(el, lignes) {
        const sel = state.ui.selGL;
        $$('.gl-sel', el).forEach(c => c.addEventListener('click', ev => {
            ev.stopPropagation();
            if (c.checked) sel.add(c.dataset.id); else sel.delete(c.dataset.id);
            rendreAClasser();
        }));
        $$('.gl-depuis-ligne', el).forEach(b => b.addEventListener('click', ev => {
            ev.stopPropagation();
            const champ = $('#gl-regle-champ'), op = $('#gl-regle-op'), val = $('#gl-regle-val');
            if (!champ || !op || !val) return;
            champ.value = b.dataset.champ;
            op.value = b.dataset.champ === 'compte' ? 'egal' : 'contient';
            val.value = b.dataset.valeur;
            rendreApercuRegle();
            $('#gl-regle-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
            val.focus();
        }));
    }

    /**
     * Ce qu'il resterait à classer, et par quoi commencer.
     *
     * Une table de règles vide n'aide personne : elle demande d'inventer le
     * motif autant que le financement. Les motifs, eux, se lisent dans ce qui
     * reste — un compte dont une partie est déjà classée dit ce que vaut le
     * reste, et un mot qui revient dans trente noms de clients est une règle
     * qui s'ignore. Le financement, lui, ne se devine pas : il se choisit.
     */
    function suggestionsRegles(aClasser) {
        const sug = [];
        const dejaEcrite = r => (state.reglesClassement || [])
            .some(x => GL.etiquetteRegle(x) === GL.etiquetteRegle(r));

        // 1. Les comptes qui portent déjà un financement connu ailleurs.
        const finsParCompte = new Map();
        for (const c of (state.glCreances || [])) {
            if (!c.compte || !c.financement) continue;
            const e = finsParCompte.get(c.compte) || new Set();
            e.add(c.financement);
            finsParCompte.set(c.compte, e);
        }
        const parCompte = new Map();
        for (const c of aClasser) {
            if (!c.compte) continue;
            const e = parCompte.get(c.compte) || { nb: 0, euros: 0, tiers: c.tiers };
            e.nb++; e.euros += c.resteDu || 0;
            parCompte.set(c.compte, e);
        }
        for (const [compte, e] of parCompte) {
            const fins = finsParCompte.get(compte);
            if (!fins || fins.size !== 1) continue;
            const regle = { champ: 'compte', operateur: 'egal', valeur: compte,
                            financement: [...fins][0] };
            if (dejaEcrite(regle)) continue;
            sug.push({ regle, nb: e.nb, euros: e.euros, sur: e.tiers || compte,
                       motif: 'Le reste de ce compte est déjà classé ainsi' });
        }

        return sug.sort((a, b) => Math.abs(b.euros) - Math.abs(a.euros)).slice(0, 10);
    }

    function rendreSuggestionsRegles(aClasser) {
        const el = $('#gl-regles-suggerees');
        if (!el) return;
        const liste = aClasser && aClasser.length ? suggestionsRegles(aClasser) : [];
        if (!liste.length) { el.innerHTML = ''; return; }

        const options = fin => state.rules.filter(r => r.key !== 'INCONNU')
            .map(r => `<option value="${U.escapeHtml(r.key)}"${r.key === fin ? ' selected' : ''}>${U.escapeHtml(r.label)}</option>`).join('');
        el.innerHTML = `
            <p class="aide-bloc">Voici par quoi commencer : les motifs qui couvrent le plus de reste
            à classer. Le financement n'est proposé que lorsqu'il est déjà connu ailleurs —
            sinon, c'est à vous de le choisir.</p>
            <div class="suggestions-regles">`
            + liste.map((s, i) => `
                <div class="suggestion" data-i="${i}">
                    <span class="suggestion-motif">${U.escapeHtml(GL.etiquetteRegle(s.regle))}</span>
                    <span class="fv-hint">${U.nombre(s.nb)} créance${s.nb > 1 ? 's' : ''}
                        · ${U.euros(s.euros)} · ${U.escapeHtml(s.motif)}
                        <br>${U.escapeHtml(s.sur)}</span>
                    <select class="input input-sm suggestion-fin">
                        <option value="">Classer en…</option>${options(s.regle.financement)}
                    </select>
                    <button class="btn btn-secondary btn-sm suggestion-ajouter">Créer la règle</button>
                </div>`).join('')
            + '</div>';

        $$('.suggestion', el).forEach(d => {
            const s = liste[Number(d.dataset.i)];
            $('.suggestion-ajouter', d).addEventListener('click', () => {
                const fin = $('.suggestion-fin', d).value;
                if (!fin) { U.toast('Choisissez le financement à attribuer.', 'error'); return; }
                ajouterRegle({ ...s.regle, financement: fin });
            });
        });
    }

    /** Écrit une règle, l'applique, et dit ce qu'elle a fait. */
    function ajouterRegle(regle) {
        const etiq = GL.etiquetteRegle(regle);
        if ((state.reglesClassement || []).some(x => GL.etiquetteRegle(x) === etiq)) {
            U.toast('Cette règle existe déjà.', 'error'); return false;
        }
        const neuves = (state.glCreances || [])
            .filter(c => !c.financement && GL.regleCorrespond(regle, c)).length;
        state.reglesClassement = (state.reglesClassement || []).concat([regle]);
        appliquerReglesClassement(`${etiq} → ${R.getRule(regle.financement, state.rules).label}. `
            + `${U.nombre(neuves)} créance${neuves > 1 ? 's' : ''} à classer y trouve`
            + `${neuves > 1 ? 'nt' : ''} un financement. La règle est conservée : elle vaudra `
            + `aussi pour les prochains extraits.`);
        return true;
    }

    /**
     * Barre d'action du classement par lot.
     *
     * Elle sait ce qu'elle va faire avant de le faire : combien de créances
     * entrent au référentiel par leur numéro, et combien de règles de compte
     * seront écrites pour celles qui n'en ont pas.
     */
    function rendreBarreGL(lignes, vue) {
        const barre = $('#aging-gl-barre');
        if (!barre) return;
        const sel = state.ui.selGL || new Set();
        if (!lignes.length) { barre.hidden = true; return; }

        const retenues = lignes.filter(l => sel.has(l.id));
        const creances = vue === 'compte'
            ? retenues.flatMap(g => g.creances)
            : retenues;
        const numerotees = creances.filter(c => c.cle);
        const comptes = [...new Set(creances.filter(c => !c.cle && c.compte).map(c => c.compte))];
        const perdues = creances.filter(c => !c.cle && !c.compte).length;

        barre.hidden = false;
        barre.innerHTML = `
            <label class="barre-tout"><input type="checkbox" id="gl-tout"${
                retenues.length === lignes.length ? ' checked' : ''}>
                Tout cocher (${U.nombre(lignes.length)})</label>
            <span class="barre-info">${U.nombre(creances.length)} créance${creances.length > 1 ? 's' : ''} `
            + `· ${U.euros(X.sum(creances, c => c.resteDu))}`
            + (comptes.length ? ` · dont ${U.nombre(creances.length - numerotees.length)} sans numéro `
                + `→ ${U.nombre(comptes.length)} règle${comptes.length > 1 ? 's' : ''} de compte` : '')
            + (perdues ? ` · ${U.nombre(perdues)} sans numéro ni compte, impossibles à mémoriser` : '')
            + `</span>
            ${(state.ui.quoiAClasser || 'dispositif') === 'date' ? `
            <label class="barre-champ">Fin de formation
                <input type="date" id="gl-fin-formation" class="input input-sm"></label>
            <label class="barre-champ">Début de formation
                <input type="date" id="gl-debut-formation" class="input input-sm"></label>
            <label class="barre-champ" title="Dernier recours : une date posée ici court-circuite votre barème. Préférez compléter la fin de formation.">Échéance, à défaut
                <input type="date" id="gl-echeance" class="input input-sm"></label>
            <input type="text" id="gl-note" class="input input-sm" placeholder="Note (facultatif)" maxlength="120">
            <button class="btn btn-primary btn-sm" id="gl-completer"${creances.length ? '' : ' disabled'}>Compléter</button>`
            : `
            <select id="gl-fin" class="input input-sm"${creances.length ? '' : ' disabled'}>
                <option value="">Classer en…</option>
                ${state.rules.filter(r => r.key !== 'INCONNU')
                    .map(r => `<option value="${U.escapeHtml(r.key)}">${U.escapeHtml(r.label)}</option>`).join('')}
            </select>
            <button class="btn btn-primary btn-sm" id="gl-appliquer"${creances.length ? '' : ' disabled'}>Appliquer</button>`}`;

        $('#gl-tout', barre).addEventListener('change', e => {
            state.ui.selGL = e.target.checked ? new Set(lignes.map(l => l.id)) : new Set();
            rendreAClasser();
        });
        const btnComp = $('#gl-completer', barre);
        if (btnComp) btnComp.addEventListener('click', async () => {
            const fin = $('#gl-fin-formation', barre).value;
            const debut = $('#gl-debut-formation', barre).value;
            const ech = $('#gl-echeance', barre).value;
            const note = ($('#gl-note', barre).value || '').trim();
            if (!fin && !debut && !ech) {
                U.toast('Renseignez au moins une date.', 'error'); return;
            }
            // Sans numéro de facture, rien à mémoriser : le référentiel est
            // indexé sur la facture, et un solde de compte n'en a pas.
            const sansCle = creances.filter(c => !c.cle).length;
            const le = new Date().toISOString().slice(0, 10);
            for (const c of numerotees) {
                const prec = state.qualifRef[c.cle];
                const base = (prec && typeof prec === 'object') ? prec
                    : (typeof prec === 'string' ? { fin: prec, source: 'valide' } : {});
                state.qualifRef[c.cle] = {
                    ...base,
                    source: 'valide',
                    // Le dispositif déjà connu est conservé : on complète une
                    // date, on ne reclasse pas.
                    fin: base.fin || c.financement || undefined,
                    ...(fin ? { finFormation: fin } : {}),
                    ...(debut ? { debutFormation: debut } : {}),
                    ...(ech ? { echeance: ech } : {}),
                    ...(note ? { note } : {}),
                    le,
                };
            }
            state.ui.selGL = new Set();
            try { await S.set('rec_qualif_ref', state.qualifRef); } catch { /* ignore */ }
            recalculerBalanceGL();
            rendreTout();
            U.toast(`${U.nombre(numerotees.length)} créance${numerotees.length > 1 ? 's' : ''} complétée${numerotees.length > 1 ? 's' : ''}`
                + (ech ? ' — échéance posée à la main, votre barème est court-circuité'
                       : ' — votre barème s’applique maintenant')
                + (sansCle ? `. ${U.nombre(sansCle)} sans numéro de facture n’ont pas pu être mémorisées.` : '.'));
        });
        const btnApp = $('#gl-appliquer', barre);
        if (btnApp) btnApp.addEventListener('click', async () => {
            const fin = $('#gl-fin', barre).value;
            if (!fin) { U.toast('Choisissez un financement.', 'error'); return; }

            // Validé à la main : c'est ce que le référentiel est censé contenir,
            // et c'est ce qui lui donne son rang de source sûre.
            for (const c of numerotees) state.qualifRef[c.cle] = { fin, source: 'valide' };
            // Sans numéro, rien à mettre au référentiel : le compte est la
            // seule identité stable de la créance. Une règle le dit, et elle
            // vaudra aussi pour les extraits suivants.
            let nbRegles = 0;
            for (const compte of comptes) {
                const r = { champ: 'compte', operateur: 'egal', valeur: compte, financement: fin };
                if ((state.reglesClassement || []).some(x => GL.etiquetteRegle(x) === GL.etiquetteRegle(r))) continue;
                state.reglesClassement = (state.reglesClassement || []).concat([r]);
                nbRegles++;
            }
            state.ui.selGL = new Set();
            try { await S.set('rec_qualif_ref', state.qualifRef); } catch { /* ignore */ }
            if (nbRegles) { try { await S.set('rec_regles_classement', state.reglesClassement); } catch { /* ignore */ } }
            recalculerBalanceGL();
            rendreTout();
            U.toast(`${U.nombre(creances.length)} créances classées en `
                + `${R.getRule(fin, state.rules).label}`
                + (nbRegles ? `, dont ${U.nombre(nbRegles)} compte${nbRegles > 1 ? 's' : ''} `
                    + `par une règle` : '')
                + `. Le choix est retenu : il vaudra aussi pour les prochains extraits.`
                + (perdues ? ` ${U.nombre(perdues)} créances sans numéro ni compte n'ont pas pu `
                    + `être mémorisées.` : ''), 'success', 9000);
        });
    }

    /**
     * Ce qu'il y a derrière une ligne de la balance comptable.
     *
     * Trois lectures du même dispositif, parce qu'on n'y cherche pas la même
     * chose : les comptes clients — qui doit, et depuis quand —, les créances
     * une à une, et toutes les écritures du grand livre, factures et
     * règlements confondus. Chacune s'exporte telle qu'elle est à l'écran.
     */
    function montrerCreancesGL(row) {
        const vue = state.ui.vueModaleGL || 'comptes';
        const creances = (row.creances || []).slice()
            .sort((a, b) => Math.abs(b.resteDu) - Math.abs(a.resteDu));
        const cles = new Set(creances.map(c => c.compte).filter(Boolean));
        const ecritures = ((state.glEcritures && state.glEcritures.lignes) || [])
            .filter(l => l.financement === row.financement
                || (!row.financement && cles.has(l.compte) && !l.financement));

        const corps = document.createElement('div');
        const seg = `
            <div class="seg seg-sm modale-seg" id="seg-modale-gl">
                <button class="seg-btn${vue === 'comptes' ? ' active' : ''}" data-vue="comptes">Par compte client</button>
                <button class="seg-btn${vue === 'creances' ? ' active' : ''}" data-vue="creances">Créances (${U.nombre(creances.length)})</button>
                <button class="seg-btn${vue === 'ecritures' ? ' active' : ''}" data-vue="ecritures">Écritures du grand livre (${U.nombre(ecritures.length)})</button>
            </div>`;

        let table = '';
        if (vue === 'comptes') {
            table = U.table(colonnesComptesGL(), comptesDuFinancement(creances),
                { vide: 'Aucun compte.' });
        } else if (vue === 'creances') {
            table = U.table([
                { key: 'numero', label: 'Facture', format: v => v ? `<span class="mono">${U.escapeHtml(v)}</span>` : '<span class="pill pill-muted">sans numéro</span>' },
                { key: 'tiers', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'compte', label: 'Compte', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                { key: 'resteDu', label: 'Reste dû', align: 'right', format: U.euros },
                { key: 'retardJours', label: 'Retard', align: 'right', format: U.pastilleRetard },
                { key: 'dateEcheance', label: 'Échéance', align: 'center', format: U.dateFR },
                { key: 'origineClassement', label: 'Classé par', format: v => U.escapeHtml(v || '—') },
                { key: 'preuveClassement', label: 'Ce qui l’a décidé', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                // La situation GoCardless, à côté de l'échéance qu'elle décide.
                { key: c => c.etatMandat || c.mandatEtatFichier || '', label: 'Mandat',
                  title: "L'état du mandat de prélèvement, et d'où on le tient : votre colonne, "
                       + "l'export GoCardless, ou le libellé de l'écriture au grand livre.",
                  format: (v, c) => v
                    ? `<span class="pill pill-ok" title="${U.escapeHtml(v + ' — ' + (c.origineMandat || 'Export GoCardless')
                        + (c.mandatsLivre ? ' : ' + c.mandatsLivre : ''))}">prélevé</span>`
                    : '<span class="ag-zero">·</span>' },
                { key: c => c.montantPreleve || c.preleveLivre || 0, label: 'Prélevé (paid_out)',
                  align: 'right', title: 'Ce qui est réellement rentré par GoCardless sur ce compte client.',
                  format: v => v ? U.euros(v) : '<span class="ag-zero">·</span>' },
                { key: c => c.rejetsLivre || 0, label: 'Rejets', align: 'right',
                  title: 'Prélèvements rejetés ou contre-passés sur ce compte client.',
                  format: v => v ? `<span class="pill pill-danger">${U.euros(v)}</span>` : '<span class="ag-zero">·</span>' },
            ], creances.slice(0, 2000), { vide: 'Aucune créance.' });
        } else {
            table = U.table([
                { key: 'date', label: 'Date', align: 'center', format: U.dateFR },
                { key: 'journal', label: 'Journal', align: 'center', format: v => U.escapeHtml(v || '—') },
                { key: 'numero', label: 'Pièce', format: v => v ? `<span class="mono">${U.escapeHtml(v)}</span>` : '—' },
                { key: 'tiers', label: 'Client', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'libelle', label: 'Libellé', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'debit', label: 'Débit', align: 'right', format: v => v ? U.euros(v) : '<span class="ag-zero">·</span>' },
                { key: 'credit', label: 'Crédit', align: 'right', format: v => v ? U.euros(v) : '<span class="ag-zero">·</span>' },
                { key: 'lettre', label: 'Lettrage', align: 'center', format: v => v === GL.POOL_NON_LETTRE
                    ? '<span class="pill pill-muted">non lettré</span>' : U.escapeHtml(v || '—') },
                { key: 'nature', label: 'Nature', align: 'center', format: v => ({
                    facture: 'Facture', reglement: 'Règlement', avoir: 'Avoir' })[v] || 'Autre' },
                { key: 'origineClassement', label: 'Classé par', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            ], ecritures.slice(0, 2000), { vide: 'Aucune écriture.' });
        }

        const total = vue === 'ecritures'
            ? `${U.nombre(ecritures.length)} écritures · ${U.euros(X.sum(ecritures, l => (l.debit || 0) - (l.credit || 0)))} de solde`
            : `${U.euros(row.total)} sur ${U.nombre(row.nb)} créances`;
        corps.innerHTML = seg
            + (vue === 'ecritures' && ecritures.length > 2000
                ? `<p class="fv-hint">2 000 premières écritures affichées sur ${U.nombre(ecritures.length)} — l'export les donne toutes.</p>` : '')
            + (vue === 'creances' && creances.length > 2000
                ? `<p class="fv-hint">2 000 premières créances affichées sur ${U.nombre(creances.length)} — l'export les donne toutes.</p>` : '')
            + table;

        const body = U.modal(`${row.label} — ${total}`, corps.innerHTML, [
            { label: 'Exporter cette vue', onClick: () => exporterVueGL(row, vue, creances, ecritures), close: false },
            { label: 'Fermer', primary: true },
        ], { large: true });
        $$('#seg-modale-gl .seg-btn', body).forEach(b => b.addEventListener('click', () => {
            state.ui.vueModaleGL = b.dataset.vue;
            montrerCreancesGL(row);
        }));
    }

    /** Les comptes clients d'un dispositif, avec leur ancienneté. */
    function comptesDuFinancement(creances) {
        const parCompte = new Map();
        for (const c of creances) {
            const cle = c.compte || '(sans compte)';
            let g = parCompte.get(cle);
            if (!g) {
                g = { compte: cle, tiers: c.tiers || '', nb: 0, resteDu: 0, echu: 0,
                      nbFactures: 0, nbSansFacture: 0, nonEchu: 0, sansDate: 0,
                      plusAncienne: null, retardMax: null };
                for (const b of R.AGING_BUCKETS) g[b.key] = 0;
                parCompte.set(cle, g);
            }
            g.nb++;
            if (c.sansNumero) g.nbSansFacture++; else g.nbFactures++;
            g.resteDu += c.resteDu || 0;
            // Sans date, la créance n'est ni échue ni non échue : elle ne peut
            // pas l'être, faute de date. Même règle qu'au niveau du financement.
            if (c.bucket === 'sansDate') g.sansDate += c.resteDu || 0;
            else if ((c.retardJours || 0) > 0) g.echu += c.resteDu || 0;
            else g.nonEchu += c.resteDu || 0;
            if (c.bucket && c.bucket !== 'crediteur' && c.bucket !== 'sansDate') {
                g[c.bucket] = (g[c.bucket] || 0) + (c.resteDu || 0);
            }
            const d = c.dateEcheance || c.dateFacture;
            if (d && (!g.plusAncienne || d < g.plusAncienne)) g.plusAncienne = d;
            if (c.retardJours != null && (g.retardMax == null || c.retardJours > g.retardMax)) {
                g.retardMax = c.retardJours;
            }
        }
        return [...parCompte.values()].sort((a, b) => Math.abs(b.resteDu) - Math.abs(a.resteDu));
    }

    function colonnesComptesGL() {
        return [
            { key: 'tiers', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            { key: 'compte', label: 'Compte', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
            { key: 'nb', label: 'Créances', align: 'right', format: U.nombre },
            { key: 'resteDu', label: 'Reste dû', align: 'right', format: v => `<strong>${U.euros(v)}</strong>` },
            { key: 'echu', label: 'Dont échu', align: 'right', format: U.euros },
            ...R.AGING_BUCKETS.filter(b => b.key !== 'nonEchu').map(b => ({
                key: b.key, label: b.label, align: 'right',
                format: v => v ? U.eurosCourt(v) : '<span class="ag-zero">·</span>', cls: () => 'ag-col',
            })),
            { key: 'retardMax', label: 'Retard max', align: 'right', format: U.pastilleRetard },
            { key: 'plusAncienne', label: 'Plus ancienne échéance', align: 'center', format: U.dateFR },
        ];
    }

    /** L'export de ce que la fenêtre montre, tel quel. */
    function exporterVueGL(row, vue, creances, ecritures) {
        const wb = XLSX.utils.book_new();
        const nom = (row.label || 'financement').replace(/[^\w -]+/g, '').slice(0, 24);
        if (vue === 'ecritures') {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ecritures.map(l => ({
                'Date': l.date ? U.dateFR(l.date) : '', 'Journal': l.journal || '',
                'N° de compte': l.compte, 'Client': l.tiers, 'Pièce': l.numero || '',
                'Libellé': l.libelle || '', 'Lettrage': l.lettre || '',
                'Débit': arrondi(l.debit || 0), 'Crédit': arrondi(l.credit || 0),
                'Nature': ({ facture: 'Facture', reglement: 'Règlement', avoir: 'Avoir' })[l.nature] || 'Autre',
                'Financement': l.financement ? R.getRule(l.financement, state.rules).label : 'À classer',
                'Classé par': l.origineClassement || '', 'Ce qui l’a décidé': l.preuveClassement || '',
                'Échéance retenue': l.dateEcheance ? U.dateFR(l.dateEcheance) : '',
                'Mandat cité par la ligne': (l.brut && l.brut.mandatId) || '',
                'Sort du prélèvement': (l.brut && l.brut.statutPrelevement) || '',
                'Référence du versement reçu': (l.brut && l.brut.refVersement) || '',
                'État du mandat du compte': l.gclCompte ? l.gclCompte.etat : '',
                'Prélevé (paid_out) sur ce compte': l.gclCompte ? arrondi(l.gclCompte.paid) : '',
                'Rejets sur ce compte': l.gclCompte ? arrondi(l.gclCompte.rejets) : '',
            }))), 'Écritures');
        } else if (vue === 'creances') {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(creances.map(c => ({
                'Facture': c.numero || '', 'Client': c.tiers, 'N° de compte': c.compte,
                'Financement': c.financement ? R.getRule(c.financement, state.rules).label : 'À classer',
                'Reste dû': arrondi(c.resteDu), 'Retard (jours)': c.retardJours == null ? '' : c.retardJours,
                'Tranche': ((R.bucketFor(c.retardJours) || {}).label) || '',
                'Échéance': c.dateEcheance ? U.dateFR(c.dateEcheance) : '',
                'Classé par': c.origineClassement || '', 'Ce qui l’a décidé': c.preuveClassement || '',
                'Mandat de prélèvement': c.etatMandat || c.mandatEtatFichier || '',
                'Origine du mandat': c.origineMandat || (c.etatMandat ? 'Export GoCardless' : ''),
                'Mandats cités au grand livre': c.mandatsLivre || '',
                'Prélevé (paid_out)': (c.montantPreleve || c.preleveLivre)
                    ? arrondi(c.montantPreleve || c.preleveLivre) : '',
                'Rejets sur ce compte': c.rejetsLivre ? arrondi(c.rejetsLivre) : '',
                'Versements reçus pour ce compte': c.versementsLivre || '',
            }))), 'Créances');
        } else {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                comptesDuFinancement(creances).map(g => {
                    const o = { 'Client': g.tiers, 'N° de compte': g.compte, 'Créances': g.nb,
                        'Reste dû': arrondi(g.resteDu), 'Dont échu': arrondi(g.echu) };
                    for (const b of R.AGING_BUCKETS) o[b.label] = arrondi(g[b.key] || 0);
                    o['Retard max (jours)'] = g.retardMax == null ? '' : g.retardMax;
                    o['Plus ancienne échéance'] = g.plusAncienne ? U.dateFR(g.plusAncienne) : '';
                    return o;
                })), 'Comptes');
        }
        XLSX.writeFile(wb, `${nom}_${vue}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    function rendreComparaisonAging() {
        const c = state.glComparaison;
        const el = $('#aging-cmp-table');
        if (!c || !c.rows.length) {
            $('#aging-cmp-kpi').innerHTML = '';
            $('#aging-cmp-notes').innerHTML =
                '<p>Chargez un grand livre dans l’onglet Données pour confronter les deux balances.</p>';
            el.innerHTML = '';
            U.chart('chart-aging-cmp', videConfig('Aucun grand livre chargé'));
            return;
        }

        $('#aging-cmp-kpi').innerHTML = [
            { couleur: U.couleurs.indigo, valeur: U.euros(c.total.monday), label: 'Encours Monday',
              detail: `${U.nombre(c.total.nbMonday)} factures non réglées`, sub: 'ce que le circuit porte' },
            { couleur: U.couleurs.accent, valeur: U.euros(c.total.grandLivre), label: 'Reste dû comptable',
              detail: `${U.nombre(c.total.nbGL)} créances`
                  + (c.total.nbLignesGL > c.total.nbGL
                      ? ` · ${U.nombre(c.total.nbLignesGL)} lignes de balance` : ''),
              sub: 'ce que les comptes clients portent' },
            { couleur: c.total.ecart >= 0 ? U.couleurs.retard : U.couleurs.payeRetard,
              valeur: U.euros(c.total.ecart), label: 'Écart',
              detail: U.pourcent(c.total.ecartRelatif, 1) + ' de l’encours Monday',
              sub: c.total.ecart >= 0 ? 'la comptabilité porte davantage' : 'Monday porte davantage' },
        ].map(o => `
            <div class="recup-card">
                <span class="recup-bar" style="background:${o.couleur}"></span>
                <span class="recup-taux">${o.valeur}</span>
                <span class="recup-label">${U.escapeHtml(o.label)}</span>
                <span class="recup-value">${o.detail}</span>
                <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
            </div>`).join('');

        $('#aging-cmp-notes').innerHTML =
            '<p>Un écart positif veut dire que la comptabilité porte plus que le circuit : des factures '
            + 'émises ne sont sur aucun tableau Monday. Un écart négatif veut dire l’inverse : des '
            + 'règlements sont encaissés sans être lettrés, ou des factures Monday n’existent pas en '
            + 'comptabilité. La ligne « À classer » n’a pas d’équivalent Monday par construction.</p>'
            + '<p>Les deux côtés comptent la même chose : des factures non réglées, pour ce qu’il '
            + 'en reste dû. « Nb » est le nombre de factures ; « Lignes » est le nombre de lignes '
            + 'de la balance comptable, avoirs et écritures sans numéro compris — l’écart entre '
            + 'les deux mesure ce que la comptabilité porte au-delà des factures.</p>';

        el.innerHTML = U.table([
            { key: 'label', label: 'Financement' },
            { key: 'monday', label: 'Encours Monday', align: 'right', format: U.euros },
            { key: 'nbMonday', label: 'Nb', align: 'right', format: U.nombre },
            { key: 'grandLivre', label: 'Reste dû comptable', align: 'right', format: U.euros },
            { key: 'nbGL', label: 'Nb', align: 'right', format: U.nombre },
            { key: 'nbLignesGL', label: 'Lignes', align: 'right', format: U.nombre },
            { key: 'ecart', label: 'Écart', align: 'right',
              format: v => `<span class="pill ${Math.abs(v) < 1 ? 'pill-muted' : v > 0 ? 'pill-danger' : 'pill-soft'}">${U.euros(v)}</span>` },
            { key: 'ecartRelatif', label: 'Écart relatif', align: 'right', format: v => U.pourcent(v, 0) },
        ], c.rows, { vide: 'Rien à comparer.', total: {
            label: 'TOTAL', monday: U.euros(c.total.monday), grandLivre: U.euros(c.total.grandLivre),
            nbMonday: U.nombre(c.total.nbMonday), nbGL: U.nombre(c.total.nbGL),
            nbLignesGL: U.nombre(c.total.nbLignesGL),
            ecart: U.euros(c.total.ecart), ecartRelatif: U.pourcent(c.total.ecartRelatif, 0),
        } });

        // Un écart se lit en barres divergentes autour de zéro : le signe est
        // l'information, pas la hauteur absolue.
        const rows = c.rows.filter(r => Math.abs(r.ecart) >= 1).slice(0, 14);
        U.chart('chart-aging-cmp', {
            type: 'bar',
            data: {
                labels: rows.map(r => r.label),
                datasets: [{
                    label: 'Grand livre moins Monday',
                    data: rows.map(r => r.ecart),
                    backgroundColor: rows.map(r => r.ecart > 0 ? U.couleurs.retard : U.couleurs.nonEchue),
                    borderRadius: 3,
                }],
            },
            options: {
                indexAxis: 'y',
                scales: {
                    x: { grid: U.grille, ticks: { callback: v => U.eurosCourt(v) } },
                    y: { grid: { display: false } },
                },
                plugins: { legend: { display: false } },
            },
        });
    }

    /** Export Excel de la balance âgée comptable, dans sa présentation d'écran. */
    /**
     * Export Excel de la balance âgée comptable.
     *
     * Reprend la structure du classeur de trésorerie : une synthèse par
     * catégorie de client, une par financement, une par compte, le détail des
     * créances, ce qui reste à classer, les écritures non rattachées, et la
     * confrontation avec Monday. Les deux synthèses sont recalculées ici quel
     * que soit le niveau affiché à l'écran — un export n'a pas à dépendre de
     * l'onglet ouvert.
     */
    function exporterBalanceGL() {
        if (!state.glBalance || !state.glCreances) return;
        const buckets = colonnesAnciennete();
        const wb = XLSX.utils.book_new();
        const creances = state.glCreances;
        const ref = state.filtres.dateRef;

        // Les lignes du grand livre par dispositif : « Nb » compte des créances,
        // pas des écritures, et les deux se demandent.
        const lignesGL = new Map();
        if (state.glEcritures) {
            for (const l of state.glEcritures.lignes) {
                for (const cle of [l.financement || GL.A_CLASSER,
                                   l.financement ? R.categorieDe(l.financement, state.rules) : GL.A_CLASSER]) {
                    lignesGL.set(cle, (lignesGL.get(cle) || 0) + 1);
                }
            }
        }

        // ── Une ligne de synthèse, dans l'ordre des colonnes du classeur ──
        const ligneSynthese = (r, colonne) => {
            const o = {};
            o[colonne] = r.label;
            o['Restant dû'] = arrondi(r.total);
            o['Échu'] = arrondi(r.echu);
            for (const b of buckets) if (b.key !== 'nonEchu') o[b.label] = arrondi(r.buckets[b.key]);
            o['Non échu'] = arrondi(r.nonEchu);
            o['Solde créditeur'] = arrondi(r.crediteur || 0);
            o['Sans date'] = arrondi(r.sansDate || 0);
            // « Restant dû » est la balance âgée ; « Solde du compte » y ajoute
            // l'argent déjà reçu et non imputé. Les deux colonnes portaient le
            // même chiffre, et le pont avec la comptabilité ne se lisait pas.
            o['Solde du compte'] = arrondi(r.total);
            o['Nb de créances'] = r.nb;
            o['Dont factures'] = r.nbFactures || 0;
            o['Dont soldes sans facture'] = r.nbSansFacture || 0;
            o['Lignes du grand livre'] = lignesGL.get(r.cle) || lignesGL.get(r.financement) || '';
            return o;
        };
        const feuilleSynthese = (niveau, colonne, nom) => {
            const b = GL.balanceAgee(creances, ref, state.rules, niveau);
            const lignes = b.rows.map(r => ligneSynthese(r, colonne));
            lignes.push(ligneSynthese({ ...b.total, label: 'TOTAL' }, colonne));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lignes), nom);
            return b;
        };

        const parCat = feuilleSynthese('categorie', 'Catégorie de client', 'Synthèse catégorie');
        const parFin = feuilleSynthese('financement', 'Financement', 'Synthèse financement');

        // ── Synthèse ──
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
            { Indicateur: 'Arrêté au', Valeur: U.dateFR(ref) },
            { Indicateur: 'Fichier', Valeur: (state.glLecture && state.glLecture.fichier) || '' },
            { Indicateur: 'Écritures lues', Valeur: (state.glLecture && state.glLecture.nbLignes) || '' },
            { Indicateur: 'Créances ouvertes', Valeur: parFin.total.nb },
            { Indicateur: 'Reste dû total', Valeur: arrondi(parFin.total.total) },
            { Indicateur: 'Dont échu', Valeur: arrondi(parFin.total.echu) },
            { Indicateur: 'Non échu', Valeur: arrondi(parFin.total.nonEchu) },
            { Indicateur: 'À classer — nombre', Valeur: parFin.nbAClasser },
            { Indicateur: 'À classer — montant', Valeur: arrondi(parFin.eurosAClasser) },
            { Indicateur: 'Catégories', Valeur: parCat.rows.length },
            { Indicateur: 'Financements', Valeur: parFin.rows.length },
            { Indicateur: 'Version de l\'application', Valeur: VERSION + ' — ' + VERSION_DATE },
        ]), 'Synthèse');

        // ── Par compte client : le niveau où l'on relance ──
        const parCompte = new Map();
        for (const c of creances) {
            const cle = c.compte || '(sans compte)';
            let g = parCompte.get(cle);
            if (!g) {
                g = { compte: cle, tiers: c.tiers || '', nb: 0, total: 0, echu: 0, nonEchu: 0,
                      financements: new Set(), buckets: {} };
                for (const b of buckets) g.buckets[b.key] = 0;
                parCompte.set(cle, g);
            }
            const base = c.dateEcheance || c.dateFacture;
            const retard = base ? R.diffDays(ref, base) : 0;
            const bk = R.bucketFor(retard) || R.AGING_BUCKETS[0];
            g.nb++; g.total += c.resteDu;
            g.buckets[bk.key] += c.resteDu;
            if (retard > 0) g.echu += c.resteDu; else g.nonEchu += c.resteDu;
            if (c.financement) g.financements.add(R.getRule(c.financement, state.rules).label);
        }
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            [...parCompte.values()].sort((a, b) => b.total - a.total).map(g => {
                const o = { 'Clé': (g.compte + ' - ' + (g.tiers || '')).trim().replace(/ -$/, ''),
                    'N° de compte': g.compte, 'Client': g.tiers,
                    'Financements': [...g.financements].join(' / ') || 'À classer',
                    'Restant dû': arrondi(g.total), 'Échu': arrondi(g.echu) };
                for (const b of buckets) if (b.key !== 'nonEchu') o[b.label] = arrondi(g.buckets[b.key]);
                o['Non échu'] = arrondi(g.nonEchu);
                o['Nb'] = g.nb;
                return o;
            })), 'Par compte client');

        // ── Détail des créances ──
        // Comment l'échéance a été obtenue, en français : c'est la question
        // qu'on se pose devant une date qui surprend.
        const BASES = {
            dateFacture: 'date de facture', dateDebutFormation: 'début de formation',
            dateFinFormation: 'fin de formation',
            dateFactureFacturation: 'date de facture de la facturation',
            dateEcheanceComptable: 'échéance portée par le grand livre',
            echeance1: 'dernière date du libellé, sinon la date de l’écriture, sinon l’enregistrement',
            'colonne Monday': 'date d’échéance de Monday',
            saisieManuelle: 'échéance posée à la main',
        };
        // ── La justification de l'échéance, telle qu'un auditeur doit la lire ──
        //
        // L'ancienne version devinait le délai en comparant la base retenue à
        // celle du barème : « si la règle part de la fin de formation et qu'on
        // a bien utilisé la fin de formation, alors le délai est celui du
        // barème ». C'était faux une fois sur deux. Sous mandat de prélèvement
        // la base EST la fin de formation mais le délai est nul — la colonne
        // annonçait « + 60 j ». Sur une refacturation après formation le délai
        // est de soixante jours quel que soit le dispositif — la colonne se
        // taisait. Sur le repli vers l'échéance du grand livre, rien n'est
        // ajouté — la colonne se taisait aussi.
        //
        // Le moteur rend désormais le délai qu'il a réellement appliqué. On
        // l'écrit tel quel, et on n'écrit plus rien quand on ne le sait pas.
        const valeurBase = c => {
            switch (c.echeanceBase) {
                case 'dateFacture': return c.dateFacture || null;
                case 'dateDebutFormation': return c.dateDebutFormation || null;
                case 'dateFinFormation': return c.dateFinFormation || null;
                case 'dateFactureFacturation': return c.dateFactureFacturation || null;
                case 'dateEcheanceComptable': return c.dateEcheanceGrandLivre || c.dateEcheance || null;
                // Le repli manquait : « Base retenue » s'affichait, « Valeur de
                // la base » restait vide, et « Calcul » retombait sur la date
                // nue. Depuis que le repli porte trente jours sur une facture,
                // « base + délai = échéance » n'y était plus vérifiable.
                case 'echeance1': return c.dateEcheanceRepli || c.dateEcheance || null;
                case 'saisieManuelle': return c.dateEcheance || null;
                default: return null;
            }
        };
        const surQuoi = c => {
            if (!c.echeanceBase) return '';
            const nom = BASES[c.echeanceBase] || c.echeanceBase;
            const j = c.echeanceJours;
            return nom + (j ? ` + ${j} j` : (j === 0 ? ' (sans délai)' : ''));
        };
        // Le calcul écrit en toutes lettres : base, valeur, délai, résultat.
        // C'est la ligne que l'auditeur refait de tête.
        const calculEcheance = c => {
            if (!c.dateEcheance) return '';
            // Un solde de compte n'est l'écriture de personne : il est daté par
            // la plus récente des écritures de son compte. La fiche d'une autre
            // écriture du même lot affichait donc une date qui ne venait pas
            // d'elle, sans le dire — on lisait une contradiction là où il n'y
            // avait qu'un raccourci. La ligne qui a daté est nommée.
            // LA BRANCHE QUI A SERVI, NOMMÉE.
            //
            // La phrase affirmait « dernière date du libellé » sur toute
            // écriture sans numéro, quelle que soit la date réellement prise.
            // Depuis le 22/10/2026 la plupart viennent de la colonne « Date »,
            // et les factures y gagnent trente jours : la phrase jurait donc
            // que la date venait d'un libellé qui n'en portait aucune, et
            // l'égalité affichée sautait de trente jours sans les écrire.
            const branche = c => c.echeance1Source === 'libellé' || !c.echeance1Source
                ? 'dernière date du libellé'
                : c.echeance1Source === 'écriture' ? 'date de l’écriture'
                : c.echeance1Source === 'date comptable' ? 'échéance portée par le grand livre'
                : 'date d’enregistrement';
            if (c.sansNumero && c.dateFacture) {
                const j0 = c.echeanceJours || 0;
                return `${branche(c)} de l’écriture du ${U.dateFR(valeurBase(c) || c.dateFacture)}`
                    + `${j0 ? ` + ${j0} j` : ''} = ${U.dateFR(c.dateEcheance)}`;
            }
            const v = valeurBase(c);
            if (!v || !c.echeanceBase) return U.dateFR(c.dateEcheance);
            const nom = c.echeanceBase === 'echeance1' ? branche(c) : (BASES[c.echeanceBase] || c.echeanceBase);
            const j = c.echeanceJours || 0;
            return `${nom} ${U.dateFR(v)}${j ? ` + ${j} j` : ''} = ${U.dateFR(c.dateEcheance)}`;
        };
        // Le barème du dispositif, tel qu'il est écrit dans vos règles — à
        // distinguer de ce qui a été appliqué, les deux pouvant différer.
        const baremeDe = c => {
            if (!c.financement) return '';
            const r = R.getRule(c.financement, state.rules);
            const g = r && r.gl ? r.gl : r;
            if (!g || !g.base) return '';
            return (BASES[g.base] || g.base) + (g.jours ? ` + ${g.jours} j` : ' (sans délai)');
        };
        // Pourquoi le barème n'a pas pu s'appliquer : on nomme la date qui
        // manquait. Dans quatre cas sur cinq c'est la fin de formation.
        const pourquoiPasLeBareme = c => {
            if (c.echeanceOrigine !== 'Grand livre') return '';
            if (!c.financement) return 'aucun dispositif reconnu';
            const r = R.getRule(c.financement, state.rules);
            const g = r && r.gl ? r.gl : r;
            const nom = g && g.base ? (BASES[g.base] || g.base) : 'la base du barème';
            return `${nom} absente — l’échéance du grand livre a servi de repli`;
        };
        // « À compléter » : les lignes dont on n'est pas sûr, pour que vous
        // puissiez les filtrer et les reprendre. Une seule mention par ligne,
        // la plus bloquante d'abord.
        const aCompleter = c => {
            if (!c.financement) return 'à compléter — dispositif à qualifier';
            if (!c.dateEcheance) return 'à compléter — aucune date d’échéance calculable';
            // Ce que vous avez déjà complété n'est plus à compléter : la ligne
            // sort de la liste dès que la date est saisie.
            if (c.echeanceOrigine === 'Saisie à la main') return '';
            if (c.complementLe) return '';
            // Un solde sans facture ne pourra JAMAIS porter de date de
            // formation : aucun barème ne s'y appliquera, et le réclamer serait
            // demander l'impossible. Pour lui, l'échéance 1 EST la règle — par
            // l'une ou l'autre de ses deux branches, sans hiérarchie entre
            // elles. « Par défaut, même pour Alma, il faut prendre la date
            // d'enregistrement » : une règle appliquée n'est pas une lacune.
            //
            // La branche retenue reste écrite sur la ligne — colonne « Branche
            // de l'échéance 1 » et motif — pour que l'auditeur la lise. Tracée,
            // donc ; signalée, non.
            if (c.sansNumero) return '';
            // L'échéance de repli n'est pas un défaut : c'est la deuxième
            // branche de la règle, prévue pour, et elle s'applique dès que le
            // barème n'a pas sa date de formation. La signaler revenait à
            // qualifier de problème le fonctionnement normal du dispositif —
            // 2 422 écritures sur 16 080, qui noyaient les 54 qui demandent
            // vraiment quelque chose.
            //
            // Ce qui l'a produite reste écrit sur la ligne, dans quatre
            // colonnes : « Origine de la date », « Branche de l'échéance 1 »,
            // « Pourquoi pas le barème » et le motif. Tracée, pas signalée.
            if (c.echeanceOrigine === 'Grand livre') return '';
            return '';
        };
        // Une écriture porte les dates de la créance dont elle relève : on les
        // remet en place pour que les mêmes fonctions de justification servent
        // des deux côtés, et disent donc exactement la même chose.
        const ligneSource = l => ({
            ...l,
            dateFactureFacturation: l.dateFactureFacturationSource || l.dateFacturation || null,
            dateDebutFormation: l.dateDebutFormationSource || l.dateDebutFormation || null,
            dateFinFormation: l.dateFinFormationSource || l.dateFinFormation || null,
            sansNumero: !l.numero,
        });
        const ligneCreance = c => {
            const base = c.dateEcheance || c.dateFacture;
            const retard = base ? R.diffDays(ref, base) : null;
            const B = c.brut || {};
            return {
                // En tête de ligne : ce qui reste à trancher. Vous filtrez
                // là-dessus, l'auditeur voit tout de suite ce qui est tenu et
                // ce qui ne l'est pas.
                'À compléter': aCompleter(c),
                'Clé': ((c.compte || '') + ' - ' + (c.tiers || '')).trim().replace(/^- | -$/g, ''),
                'Nature': c.sansNumero
                    ? 'Solde sans facture (acompte, écart de règlement, avoir non imputé)'
                    : 'Facture',
                'Facture': c.numero || '',
                'Client': c.tiers || '',
                'N° de compte': c.compte || '',
                'Identifiant tiers': c.identifiantTiers || '',
                'Lettrage': c.lettre || '',
                'SIREN': c.siren || '',
                'Financement': c.financement ? R.getRule(c.financement, state.rules).label : 'À classer',
                'Catégorie': c.financement ? R.categorieDe(c.financement, state.rules) : 'À classer',
                'Type de client': c.typeClient || '',
                'Classé par': c.origineClassement || '',
                'Ce qui l’a décidé': c.preuveClassement || '',
                'Montant facture': arrondi(c.montant),
                'Restant dû': arrondi(c.resteDu),
                // ── Les deux dates de facture, nommées ──
                // Une seule colonne portait tantôt l'une tantôt l'autre : la
                // date comptable de l'écriture, ou celle de la facturation.
                // Vingt-trois pour cent des lignes affichaient la seconde sans
                // que rien ne le dise. Elles sont désormais séparées, et la
                // colonne « Date de facture retenue » dit laquelle a servi.
                'Date de facture (comptable)': B.dateComptable ? U.dateFR(B.dateComptable)
                    : (c.dateFactureFacturation ? '' : (c.dateFacture ? U.dateFR(c.dateFacture) : '')),
                'Date de facture (facturation)': c.dateFactureFacturation ? U.dateFR(c.dateFactureFacturation) : '',
                'Date de facture retenue': c.dateFacture ? U.dateFR(c.dateFacture) : '',
                'Début de formation': c.dateDebutFormation ? U.dateFR(c.dateDebutFormation) : '',
                'Fin de formation': c.dateFinFormation ? U.dateFR(c.dateFinFormation) : '',

                // ── La justification de l'échéance, de bout en bout ──
                'Échéance du grand livre (avant recalcul)': c.dateEcheanceGrandLivre
                    ? U.dateFR(c.dateEcheanceGrandLivre) : '',
                'Barème du dispositif': baremeDe(c),
                'Base retenue': c.echeanceBase ? (BASES[c.echeanceBase] || c.echeanceBase) : '',
                'Valeur de la base': valeurBase(c) ? U.dateFR(valeurBase(c)) : '',
                'Délai appliqué (jours)': c.echeanceJours == null ? '' : c.echeanceJours,
                'Échéance': c.dateEcheance ? U.dateFR(c.dateEcheance) : '',
                'Calcul': calculEcheance(c),
                'Origine de la date': c.echeanceOrigine || (c.dateEcheance ? '' : 'aucune'),
                'Motif particulier': c.echeanceMotif || '',
                'Pourquoi pas le barème': pourquoiPasLeBareme(c),
                'Complété à la main': c.complementQuoi || '',
                'Complété le': c.complementLe ? U.dateFR(new Date(c.complementLe)) : '',
                'Note de complément': c.complementNote || '',
                'Échéance calculée sur': surQuoi(c)
                    || (c.sansNumero ? 'aucune échéance : l’ancienneté court depuis le dernier mouvement' : ''),
                'Date retenue pour l’ancienneté': (c.dateEcheance || c.dateFacture)
                    ? U.dateFR(c.dateEcheance || c.dateFacture) : '',
                'Libellé de l’écriture': c.libelle || '',

                // ── Vos colonnes de classement, une par une ──
                // La fusion « sous-catégorie sinon type » sert au classement ;
                // ici les six valeurs sont rendues séparément, parce que
                // « B2C » et « CPF » ne disent pas la même chose.
                'Ancien grand livre — par n° de facture': (c.ancien && c.ancien.numero) || '',
                'Ancien grand livre — par identifiant du tiers': (c.ancien && c.ancien.tiers) || '',
                'Ancien grand livre — par n° de compte': (c.ancien && c.ancien.compte) || '',
                'Type de facture (n° de facture → ancien GL)': (c.ancien && c.ancien.numeroType) || '',
                'Sous-type de facture (n° de facture → ancien GL)': (c.ancien && c.ancien.numeroSousType) || '',
                'Type de client (identifiant tiers → ancien GL)': (c.ancien && c.ancien.tiersType) || '',
                'Sous-catégorie (identifiant tiers → ancien GL)': (c.ancien && c.ancien.tiersSousType) || '',
                'Type de client (n° de compte → ancien GL)': (c.ancien && c.ancien.compteType) || '',
                'Sous-catégorie (n° de compte → ancien GL)': (c.ancien && c.ancien.compteSousType) || '',
                'Type de client porté par le fichier': B.typeClientFichier || '',
                'Sous-catégorie portée par le fichier': B.sousCategorieFichier || c.qualif || '',
                'Qualification portée par le fichier': c.qualif || '',
                'Jours de retard': retard == null ? '' : retard,
                'Tranche': ((R.bucketFor(retard) || {}).label) || '',
                // La situation GoCardless de la créance, dite en entier : l'état
                // du mandat, d'où on le tient, ce qui est réellement rentré par
                // ce canal et ce qui a été rejeté.
                'Mandat de prélèvement': c.etatMandat || c.mandatEtatFichier || '',
                'Origine du mandat': c.origineMandat || (c.etatMandat ? 'Export GoCardless' : ''),
                'Mandats cités au grand livre': c.mandatsLivre || '',
                'Prélevé (paid_out)': (c.montantPreleve || c.preleveLivre)
                    ? arrondi(c.montantPreleve || c.preleveLivre) : '',
                'Nb de prélèvements': c.nbPrelevements || c.nbPrelevementsLivre || '',
                'Rejets sur ce compte': c.rejetsLivre ? arrondi(c.rejetsLivre) : '',
                'Nb de rejets': c.nbRejetsLivre || '',
                'Versements reçus pour ce compte': c.versementsLivre || '',
                'Numéro lu dans le libellé': c.numeroExtrait ? 'oui' : '',

                // ── Ce que votre fichier portait, rendu tel quel ──
                // Lu à l'import, rangé de côté, puis abandonné avant d'arriver
                // ici : quinze colonnes n'atteignaient jamais la balance âgée.
                'N° de facture Zoho extrait du libellé': B.numeroZoho || '',
                'Nb jours échus (du fichier)': B.nbJoursEchus == null ? '' : B.nbJoursEchus,
                'Facture postérieure à la fin de formation (fichier)': B.facturePosterieure || '',
                'Mandat GoCardless — montant PAID (fichier)': B.mandatPaid == null ? '' : B.mandatPaid,
                'Mandat GoCardless — état (fichier)': B.mandatEtat || '',
                'N° de l’avoir apparenté': B.avoirApparente || '',
                'Commentaire': B.commentaire || '',
                'Statut Sellsy': B.statutSellsy || '',
                'N° de pièce': B.numeroPiece || '',
                'Libellé de pièce': B.libellePiece || '',
                'Libellé de ligne': B.libelleLigne || '',
                'Journal': c.journal || '',
                'Date d’enregistrement': B.dateEnregistrement ? U.dateFR(B.dateEnregistrement) : '',
                'Auteur': B.auteur || '',
                'Catégories analytiques': B.categories || '',
                'Taux d’attribution TVA': B.tauxTva == null ? '' : B.tauxTva,
                'Devise': B.devise || '',
                'Taux de change': B.tauxChange == null ? '' : B.tauxChange,
                'Débit en devise d’origine': B.debitDevise == null ? '' : B.debitDevise,
                'Crédit en devise d’origine': B.creditDevise == null ? '' : B.creditDevise,
                'Balance (fichier)': B.balance == null ? '' : B.balance,
            };
        };
        // La balance âgée ne compte pas que des factures : les soldes sans
        // facture — acomptes, écarts de règlement, avoirs non imputés — y
        // pèsent aussi, et ils ont droit à la même justification.
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            creances.map(ligneCreance)), 'Créances');

        const aClasser = creances.filter(c => !c.financement);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            aClasser.length ? aClasser.map(ligneCreance)
                : [{ 'Facture': 'Aucune créance à classer' }]), 'À classer');

        // ── La balance âgée détaillée, avec ses groupes déroulants ──
        // Une ligne par financement, et sous elle ses comptes clients, repliés.
        // C'est la forme du classeur de trésorerie : on ouvre CPF et on voit
        // qui doit quoi, et depuis quand.
        {
            const entetes = ['Financement', 'Clé', 'Restant dû', 'Échu']
                .concat(buckets.filter(b => b.key !== 'nonEchu').map(b => b.label))
                .concat(['Non échu', 'Solde créditeur', 'Sans date', 'Solde du compte',
                         'Nb de créances', 'Dont factures',
                         'Dont soldes sans facture', 'Lignes du grand livre',
                         'Retard max (jours)', 'Plus ancienne échéance']);
            const aoa = [entetes];
            const niveaux = [{ level: 0 }];
            const parFin = GL.balanceAgee(creances, ref, state.rules, 'financement');
            const lignesParCompte = new Map();
            if (state.glEcritures) {
                for (const l of state.glEcritures.lignes) {
                    if (!l.compte) continue;
                    lignesParCompte.set(l.compte, (lignesParCompte.get(l.compte) || 0) + 1);
                }
            }
            for (const r of parFin.rows) {
                const ligne = [r.label, '', arrondi(r.total), arrondi(r.echu)]
                    .concat(buckets.filter(b => b.key !== 'nonEchu').map(b => arrondi(r.buckets[b.key])))
                    .concat([arrondi(r.nonEchu), arrondi(r.crediteur || 0), arrondi(r.sansDate || 0),
                        arrondi(r.total), r.nb,
                        r.nbFactures || 0, r.nbSansFacture || 0,
                        lignesGL.get(r.cle) || lignesGL.get(r.financement) || '', '', '']);
                aoa.push(ligne);
                niveaux.push({ level: 0 });
                for (const g of comptesDuFinancement(r.creances || [])) {
                    aoa.push([r.label, (g.compte + ' - ' + (g.tiers || '')).trim().replace(/ -$/, ''),
                        arrondi(g.resteDu), arrondi(g.echu)]
                        .concat(buckets.filter(b => b.key !== 'nonEchu').map(b => arrondi(g[b.key] || 0)))
                        .concat([arrondi(g.nonEchu || 0), arrondi(g.resteDu < 0 ? g.resteDu : 0),
                            arrondi(g.sansDate || 0), arrondi(g.resteDu), g.nb,
                            g.nbFactures || 0, g.nbSansFacture || 0,
                            lignesParCompte.get(g.compte) || '',
                            g.retardMax == null ? '' : g.retardMax,
                            g.plusAncienne ? U.dateFR(g.plusAncienne) : '']));
                    // Repliés à l'ouverture : c'est le « + » à côté du financement.
                    niveaux.push({ level: 1, hidden: true });
                }
            }
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!rows'] = niveaux;
            // Le total du groupe est au-dessus du détail, comme dans votre classeur.
            ws['!outline'] = { above: true };
            ws['!cols'] = entetes.map((h, i) => ({ wch: i === 0 ? 26 : i === 1 ? 46 : 14 }));
            XLSX.utils.book_append_sheet(wb, ws, 'Balance âgée détaillée');
        }

        // ── Toutes les factures du grand livre, soldées comprises ──
        // La balance ne montre que ce qui reste dû ; cette feuille rend compte
        // de chaque facture lue, de ce qu'elle est devenue et de la façon dont
        // son classement et son échéance ont été obtenus.
        if ((state.glToutes || []).length) {
            try {
                const inventaire = state.glToutes.map(c => ({
                    ...c,
                    dateFacture: dateStockee(c.dateFacture),
                    dateEcheance: dateStockee(c.dateEcheance),
                    dateReglement: dateStockee(c.dateReglement),
                    dateAvoir: dateStockee(c.dateAvoir),
                }));
                const toutes = GL.classer(inventaire, optionsClassement());
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                    toutes.map(c => Object.assign({ 'Statut': c.statut || '' }, ligneCreance(c), {
                        'Réglé': arrondi(c.regle || 0),
                        'Avoir': arrondi(c.avoir || 0),
                        'Date du règlement': c.dateReglement ? U.dateFR(c.dateReglement) : '',
                        'Date de l’avoir': c.dateAvoir ? U.dateFR(c.dateAvoir) : '',
                    }))), 'Toutes les factures');
            } catch (e) {
                console.warn('[Recouvrement] Inventaire des factures impossible', e);
            }
        }

        const sansNumero = creances.filter(c => c.sansNumero);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            sansNumero.length ? sansNumero.map(ligneCreance)
                : [{ 'N° de compte': 'Aucune écriture sans numéro' }]), 'Écritures non rattachées');

        // ── Confrontation avec Monday ──
        if (state.glComparaison) {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                state.glComparaison.rows.map(r => ({
                    'Financement': r.label,
                    'Encours Monday': arrondi(r.monday), 'Nb Monday': r.nbMonday,
                    'Reste dû comptable': arrondi(r.grandLivre), 'Nb comptable': r.nbGL,
                    'Lignes comptables': r.nbLignesGL,
                    'Écart': arrondi(r.ecart),
                    'Écart %': r.ecartRelatif == null ? '' : Math.round(r.ecartRelatif),
                })).concat([{
                    'Financement': 'TOTAL',
                    'Encours Monday': arrondi(state.glComparaison.total.monday),
                    'Nb Monday': state.glComparaison.total.nbMonday,
                    'Reste dû comptable': arrondi(state.glComparaison.total.grandLivre),
                    'Nb comptable': state.glComparaison.total.nbGL,
                    'Lignes comptables': state.glComparaison.total.nbLignesGL,
                    'Écart': arrondi(state.glComparaison.total.ecart),
                    'Écart %': state.glComparaison.total.ecartRelatif == null ? ''
                        : Math.round(state.glComparaison.total.ecartRelatif),
                }])), 'Monday vs grand livre');
        }

        // ── Les règles, pour que la balance se relise plus tard ──
        const libelle = { dateFacture: 'date de facture', dateDebutFormation: 'début de formation',
            dateFinFormation: 'fin de formation' };
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            state.rules.filter(r => r.key !== 'INCONNU').map(r => ({
                'Financement': r.label,
                'Catégorie': R.categorieDe(r.key, state.rules),
                'Périmètre': r.perimetre,
                'Échéance calculée sur': (libelle[r.base] || r.base) + (r.jours ? ` + ${r.jours} j` : ''),
                'Plafond début de formation': r.plafondDebutFormation ? 'oui' : '',
                // Le repli porte son délai, comme la base : sans lui, la
                // colonne disait « date de facture » là où la règle calcule
                // date de facture + 60 jours.
                'À défaut': r.fallback
                    ? (libelle[r.fallback] || r.fallback)
                      + ((r.fallbackJours != null ? r.fallbackJours : r.jours)
                          ? ` + ${r.fallbackJours != null ? r.fallbackJours : r.jours} j` : '')
                    : '',
            }))), 'Règles appliquées');

        // ── Le grand livre lui-même, enrichi ──
        // Votre fichier, ligne à ligne, avec les colonnes que l'application a
        // calculées : le dispositif, ce qui l'a décidé, l'échéance retenue et
        // le retard. C'est la forme qui se recoupe avec votre classeur.
        if (state.glEcritures) {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                state.glEcritures.lignes.map(l => {
                    const retard = l.dateEcheance ? R.diffDays(ref, l.dateEcheance) : null;
                    const b = l.brut || {};
                    // Ce que le compte du client dit du prélèvement GoCardless.
                    const gc = l.gclCompte || null;
                    return {
                        'Clé': ((l.compte || '') + ' - ' + (l.tiers || '')).trim().replace(/^- | -$/g, ''),
                        'Solde': arrondi((l.debit || 0) - (l.credit || 0)),
                        'N° de compte': l.compte || '',
                        'Libellé de compte': l.tiers || '',
                        'Date de facture': l.date ? U.dateFR(l.date) : '',
                        'Journal': l.journal || '',
                        'Libellé de pièce': b.libellePiece || l.libelle || '',
                        'Libellé de ligne': b.libelleLigne || '',
                        'N° de pièce': b.numeroPiece || '',
                        'N° de facture': l.numero || '',
                        'Taux d’attribution TVA': b.tauxTva || '',
                        'Let.': l.lettre === GL.POOL_NON_LETTRE ? '' : (l.lettre || ''),
                        'Devise': b.devise || '',
                        'Taux de change': b.tauxChange || '',
                        'Débit': arrondi(l.debit || 0),
                        'Crédit': arrondi(l.credit || 0),
                        'Balance': b.balance || '',
                        'Catégories analytiques': b.categories || '',
                        'Identifiant du tiers': l.identifiantTiers || '',
                        'Tiers': l.tiers || '',
                        'SIREN': l.siren || '',
                        'Date d’enregistrement': b.dateEnregistrement ? U.dateFR(b.dateEnregistrement) : '',
                        'Auteur': b.auteur || '',
                        'Débit en devise d’origine': b.debitDevise || '',
                        'Crédit en devise d’origine': b.creditDevise || '',
                        'Numero de facture zoho extrait du libellé de ligne': b.numeroZoho || '',
                        'Date d’échéance': l.dateEcheanceFichier ? U.dateFR(l.dateEcheanceFichier) : '',
                        'Nb jours échus': b.nbJoursEchus || '',
                        // Vos deux colonnes de travail, recalculées par
                        // l'application : mêmes noms, pour que la feuille
                        // remplace la vôtre sans rien réécrire.
                        'Date d’échéance recalculée': l.dateEcheance ? U.dateFR(l.dateEcheance) : '',
                        'Nb jours échus recalculée': retard == null ? '' : retard,
                        'Nature': { facture: 'Facture', reglement: 'Règlement',
                                    avoir: 'Avoir' }[l.nature] || 'Autre écriture',
                        'Financement': l.financement
                            ? R.getRule(l.financement, state.rules).label : 'À classer',
                        'Catégorie': l.financement
                            ? R.categorieDe(l.financement, state.rules) : 'À classer',
                        'Type de client': l.typeClient || '',
                        'Classé par': l.origineClassement || '',
                        'Ce qui l’a décidé': l.preuveClassement || '',
                        'Facture du lettrage': l.numeroFacture || '',
                        'Échéance calculée sur': l.echeanceBase
                            ? ((BASES[l.echeanceBase] || l.echeanceBase)
                               + (l.echeanceJours ? ` + ${l.echeanceJours} j`
                                  : (l.echeanceJours === 0 ? ' (sans délai)' : ''))) : '',
                        // ── La justification, sur la ligne même ──
                        // L'auditeur refait le calcul sans quitter sa ligne : le
                        // barème du dispositif, la base et sa valeur, le délai
                        // réellement appliqué, et le résultat. Les mêmes
                        // fonctions servent ici et sur la feuille « Créances »,
                        // pour que les deux disent exactement la même chose.
                        'Barème du dispositif': baremeDe(l),
                        'Base retenue': l.echeanceBase ? (BASES[l.echeanceBase] || l.echeanceBase) : '',
                        'Valeur de la base': valeurBase(ligneSource(l))
                            ? U.dateFR(valeurBase(ligneSource(l))) : '',
                        'Délai appliqué (jours)': l.echeanceJours == null ? '' : l.echeanceJours,
                        'Calcul': calculEcheance(ligneSource(l)),
                        'Origine de la date': l.echeanceOrigine || (l.dateEcheance ? '' : 'aucune'),
                        'Pourquoi pas le barème': pourquoiPasLeBareme(l),
                        'À compléter': aCompleter(ligneSource(l)),
                        'Échéance du grand livre (avant recalcul)': l.dateEcheanceGrandLivre
                            ? U.dateFR(l.dateEcheanceGrandLivre) : '',
                        'Motif particulier': l.echeanceMotif || '',
                        'Type de client (fichier)': b.typeClientFichier || '',
                        'Sous catégorie de type de client (fichier)': b.sousCategorieFichier || '',
                        'Ancien grand livre — par n° de facture': (l.ancien && l.ancien.numero) || '',
                        'Ancien grand livre — par identifiant du tiers': (l.ancien && l.ancien.tiers) || '',
                        'Ancien grand livre — par n° de compte': (l.ancien && l.ancien.compte) || '',
                        'Date de debut de formation': l.dateDebutFormation ? U.dateFR(l.dateDebutFormation) : '',
                        'Date de fin de formation': l.dateFinFormation ? U.dateFR(l.dateFinFormation) : '',
                        'Date de facture (facturation)': l.dateFacturation ? U.dateFR(l.dateFacturation) : '',
                        'Date de facture postérieure à la fin de formation': b.facturePosterieure || '',
                        // Là où votre fichier ne porte rien, l'application
                        // remplit depuis les exports : GoCardless, les avoirs du
                        // lettrage, et le statut de la facture chez Sellsy.
                        // Vos deux colonnes. Là où votre fichier les laisse
                        // vides, elles sont remplies depuis ce que le grand
                        // livre dit lui-même du prélèvement ; l'origine, juste
                        // à côté, dit laquelle des deux on lit.
                        'Mandat gocardless - Montant PAID': b.mandatPaid
                            || (gc && gc.paid ? arrondi(gc.paid) : '')
                            || (l.montantPreleve ? arrondi(l.montantPreleve) : ''),
                        'Mandat gocardless - Etat du mandat': b.mandatEtat || l.etatMandat
                            || (gc ? gc.etat : ''),
                        'Origine de l’état du mandat': b.mandatEtat ? 'Votre colonne'
                            : (l.etatMandat ? 'Export GoCardless'
                               : (gc ? 'Grand livre (libellé de l’écriture)' : '')),
                        'N° de l’avoir apparenté': b.avoirApparente || l.avoirsDuGroupe || '',
                        'Commentaire': b.commentaire || '',
                        'Statut sellsy': b.statutSellsy || l.statutSellsy || '',
                        // Ce que la ligne dit elle-même du prélèvement : le
                        // libellé Pennylane porte l'identifiant du mandat, le
                        // sort du prélèvement et la référence du virement reçu.
                        'Mandat cité par la ligne': b.mandatId || '',
                        'Sort du prélèvement': b.statutPrelevement || '',
                        'Référence du versement reçu': b.refVersement || '',
                        // Et ce que le compte du client dit dans son ensemble :
                        // de quoi juger la situation GoCardless d'un coup d'œil,
                        // sans quitter la ligne.
                        'Mandats du compte': gc ? gc.mandats : '',
                        'Prélevé (paid_out) sur ce compte': gc ? arrondi(gc.paid) : '',
                        'Nb de prélèvements encaissés': gc ? gc.nbPaid : '',
                        'Rejets sur ce compte': gc ? arrondi(gc.rejets) : '',
                        'Nb de rejets': gc ? gc.nbRejets : '',
                        'Versements reçus pour ce compte': gc ? gc.versements : '',
                        'Tranche d’ancienneté': ((R.bucketFor(retard) || {}).label) || '',
                    };
                })), 'Grand livre');
        }

        // ── Les règlements : ce qui rentre, et par quel dispositif ──
        if (state.glEcritures) {
            const e = state.glEcritures;
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                e.lignes.filter(l => l.nature === 'reglement' || l.nature === 'avoir').map(l => ({
                    'Date': l.date ? U.dateFR(l.date) : '',
                    'Clé': (l.compte || '') + ' - ' + (l.tiers || ''),
                    'N° de compte': l.compte, 'Client': l.tiers,
                    'Libellé': l.libelle, 'Journal': l.journal, 'Lettrage': l.lettre,
                    'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
                    'Montant': arrondi(l.credit),
                    'Sous-catégorie': l.financement
                        ? R.getRule(l.financement, state.rules).label : 'Non rattaché',
                    'Type de client': l.typeClient || '',
                    'Classé par': l.origineClassement || '',
                }))), 'Règlements');

            const aPointer = rapprochementsPossibles(e.nonPointes || e.orphelins);
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                aPointer.length ? aPointer.map(l => ({
                    'Date': l.date ? U.dateFR(l.date) : '',
                    'Clé': (l.compte || '') + ' - ' + (l.tiers || ''),
                    'N° de compte': l.compte, 'Client': l.tiers,
                    'Libellé': l.libelle, 'Journal': l.journal, 'Lettrage': l.lettre,
                    'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
                    'Montant': arrondi(l.credit),
                    'Facture de même montant': l.exact ? (l.exact.numero || '(sans numéro)') : '',
                    'Sous-catégorie de cette facture': l.exact && l.exact.financement
                        ? R.getRule(l.exact.financement, state.rules).label : '',
                    'Créances ouvertes du compte': l.nbOuvertes,
                    'Reste dû du compte': arrondi(l.eurosOuverts),
                    'Candidates': l.candidates.map(c => (c.numero || '(sans n°)')
                        + ' ' + arrondi(c.resteDu) + ' €').join(' | '),
                })) : [{ 'Date': 'Tous les règlements sont rattachés à une facture' }]),
                'Paiements à pointer');

            // ── L'état du pointage, mois par mois ──
            const pointage = GL.pointageParMois(e.lignes || []);
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                pointage.length ? pointage.map(m => ({
                    'Mois': m.mois,
                    'Règlements et avoirs': m.nb,
                    'Dont non rapprochés': m.nbNonPointes,
                    'Part non rapprochée (nb)': Math.round(m.tauxNb * 10) / 10,
                    'Montant reçu': arrondi(m.euros),
                    'Montant non rapproché': arrondi(m.eurosNonPointes),
                    'Part non rapprochée (€)': Math.round(m.tauxEuros * 10) / 10,
                    'Variation en nombre': m.varNb == null ? '' : m.varNb,
                    'Variation en montant': m.varEuros == null ? '' : arrondi(m.varEuros),
                    'Variation de la part (points)': m.varTaux == null ? '' : Math.round(m.varTaux * 10) / 10,
                })) : [{ 'Mois': 'Aucun règlement daté' }]),
                'Pointage par mois');

            // ── Les propositions de rapprochement, seules et triées ──
            // Ce qui a une contrepartie identifiée, du plus sûr au plus
            // incertain : c'est la feuille sur laquelle pointer.
            const rang = { certaine: 0, forte: 1, probable: 2, 'à vérifier': 3 };
            const props = aPointer.filter(l => l.proposition)
                .sort((a, b) => rang[a.force] - rang[b.force] || (b.credit || 0) - (a.credit || 0));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                props.length ? props.map(l => ({
                    'Confiance': l.force,
                    'Raison': l.raison,
                    'Date du paiement': l.date ? U.dateFR(l.date) : '',
                    'N° de compte': l.compte, 'Client': l.tiers,
                    'Libellé du paiement': l.libelle,
                    'Journal': l.journal,
                    'Montant du paiement': arrondi(l.credit),
                    'Nature': l.nature === 'avoir' ? 'Avoir' : 'Règlement',
                    'Facture(s) proposée(s)': l.proposition.map(c => c.numero || '(sans n°)').join(' + '),
                    'Reste dû de la ou des factures': arrondi(l.proposition.reduce((a, c) => a + c.resteDu, 0)),
                    'Écart': arrondi(l.proposition.reduce((a, c) => a + c.resteDu, 0) - (l.credit || 0)),
                    'Échéance de la facture': l.proposition[0] && l.proposition[0].dateEcheance
                        ? U.dateFR(l.proposition[0].dateEcheance) : '',
                    'Financement de la facture': l.proposition[0] && l.proposition[0].financement
                        ? R.getRule(l.proposition[0].financement, state.rules).label : '',
                    'Compte de la facture': l.proposition[0] ? l.proposition[0].compte : '',
                    'Créances ouvertes du compte': l.nbOuvertes,
                    'Reste dû du compte': arrondi(l.eurosOuverts),
                })) : [{ 'Confiance': 'Aucune proposition : rien à rapprocher' }]),
                'Propositions de rapprochement');
        }

        // ── Vos règles de classement, avec ce qu'elles ont réellement fait ──
        if ((state.reglesClassement || []).length) {
            const portees = GL.porteeDesRegles(creances, state.reglesClassement);
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
                state.reglesClassement.map((r, i) => {
                    const etiq = GL.etiquetteRegle(r);
                    const posees = creances.filter(c => c.origineClassement === 'Règle : ' + etiq);
                    return {
                        'Ordre': i + 1,
                        'Règle': etiq,
                        'Classe en': R.getRule(r.financement, state.rules).label,
                        'Reconnaît': (portees[i] || {}).nb || 0,
                        'Classe': posees.length,
                        'Reste dû classé': arrondi(X.sum(posees, c => c.resteDu)),
                    };
                })), 'Règles de classement');
        }

        XLSX.writeFile(wb, `Balance_agee_grand_livre_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    function arrondi(v) { return v == null ? '' : Math.round(v * 100) / 100; }

    // ══════════════════════════════════════════════
    //  Onglet : Financements
    // ══════════════════════════════════════════════

    function rendreFinancements(data) {
        let rows = X.parFinancement(data, state.rules, state.filtres.dateRef);
        const t = state.ui.triFin;
        rows.sort((a, b) => {
            const va = a[t.key], vb = b[t.key];
            const cmp = (typeof va === 'string')
                ? String(va).localeCompare(String(vb), 'fr')
                : ((va == null ? -Infinity : va) - (vb == null ? -Infinity : vb));
            return t.sens === 'asc' ? cmp : -cmp;
        });

        const maxEur = Math.max(1, ...rows.map(r => r.eurEnRetard));

        // Chaque colonne d'état porte le nombre de factures en gros et le
        // montant en dessous : c'est la question posée — combien, et pour quel
        // montant — et elle se lit sans passer par une info-bulle.
        const cellule = (nb, euros, danger) => nb
            ? `<span class="${danger ? 'cell-danger' : ''}">${U.nombre(nb)}<span class="cell-mini">${U.eurosCourt(euros)}</span></span>`
            : '<span class="ag-zero">—</span>';

        const cols = [
            { key: 'label', label: 'Type de financement', format: (v, r) => `${U.escapeHtml(v)}${r.sansRecouvrement ? ' <span class="pill pill-muted" title="Pas de recouvrement OPCO">hors recouvrement</span>' : ''}` },
            { key: 'nbTotal', label: 'Factures', align: 'right',
              format: (v, r) => `<strong>${U.nombre(v)}</strong><span class="cell-mini">${U.eurosCourt(r.eurTotal)}</span>` },
            { key: 'nbEnRetard', label: 'En retard', align: 'right',
              title: 'Échéance dépassée et facture non réglée',
              format: (v, r) => cellule(v, r.eurEnRetard, true) },
            { key: 'nbNonEchues', label: 'Pas encore échu', align: 'right',
              title: "Facturé, échéance à venir",
              format: (v, r) => cellule(v, r.eurNonEchues) },
            { key: 'nbPayees', label: 'Réglé', align: 'right',
              title: 'Factures réglées, y compris celles dont l\'échéance n\'est pas calculable',
              format: (v, r) => cellule(v, r.eurPayees) },
            { key: 'nbSansEcheance', label: 'Sans échéance', align: 'right',
              title: 'Non réglées et sans échéance calculable — ni en retard, ni à venir : elles sortent de tous les taux',
              format: (v, r) => cellule(v, r.eurSansEcheance) },
            // Le taux était calculé en euros alors que la colonne annonçait
            // « % en retard » à côté de colonnes en nombre : sur un financement
            // dont les montants sont absents, il tombait à 0 % en face de
            // centaines de factures en retard. Le nombre fait foi, les euros
            // sont donnés en dessous.
            { key: 'tauxNb', label: '% en retard', align: 'right',
              title: 'Part des factures en retard, en nombre — le pourcentage en euros est indiqué en dessous',
              format: (v, r) => `<span class="taux-cell">${U.pourcent(v, 1)}${U.barre(v, 100, U.couleurs.retard)}</span>`
                  + `<span class="cell-mini">${r.eurTotal ? U.pourcent(r.tauxEur, 1) + ' en €' : 'montants absents'}</span>` },
            { key: 'retardMoyen', label: 'Retard moyen', align: 'right', format: U.jours },
        ];

        const tot = (cle, cleEur) =>
            `<strong>${U.nombre(X.sum(rows, r => r[cle]))}</strong>`
            + `<span class="cell-mini">${U.eurosCourt(X.sum(rows, r => r[cleEur]))}</span>`;
        const total = {
            label: 'Total',
            nbTotal: tot('nbTotal', 'eurTotal'),
            nbEnRetard: tot('nbEnRetard', 'eurEnRetard'),
            nbNonEchues: tot('nbNonEchues', 'eurNonEchues'),
            nbPayees: tot('nbPayees', 'eurPayees'),
            nbSansEcheance: tot('nbSansEcheance', 'eurSansEcheance'),
        };

        // Les quatre états doivent redonner le nombre total de factures. Le
        // dire, et le vérifier à l'écran, évite d'avoir à refaire l'addition
        // à la main pour savoir si le tableau est juste.
        const ecart = X.sum(rows, r =>
            r.nbTotal - r.nbEnRetard - r.nbNonEchues - r.nbPayees - r.nbSansEcheance);
        const sansMontant = X.sum(rows, r => r.nbSansMontant);
        const note = $('#fin-coherence');
        if (note) {
            const bouts = [];
            bouts.push(ecart === 0
                ? '✓ En retard + Pas encore échu + Réglé + Sans échéance = nombre total de factures, sur chaque ligne.'
                : `⚠ Écart de ${U.nombre(Math.abs(ecart))} factures entre le total et la somme des états — signalez-le.`);
            if (sansMontant) bouts.push(`${U.nombre(sansMontant)} factures sans montant exploitable : elles comptent dans les nombres, pas dans les euros.`);
            note.innerHTML = bouts.join(' ');
            note.className = 'fv-hint' + (ecart === 0 ? '' : ' cell-danger');
        }

        const el = $('#fin-table');
        el.innerHTML = U.table(cols, rows, {
            vide: 'Aucune facture sur ce périmètre.', total, onRowClick: true,
            tri: t, onSort: k => { t.sens = (t.key === k && t.sens === 'desc') ? 'asc' : 'desc'; t.key = k; rendreTout(); },
        });
        U.bindTable(el, rows, {
            onSort: k => { t.sens = (t.key === k && t.sens === 'desc') ? 'asc' : 'desc'; t.key = k; rendreTout(); },
            onRowClick: r => {
                // Entrer dans une catégorie plutôt que sauter aux factures :
                // ses qualifications et ses prélèvements se lisent ici.
                state.ui.finDetail = state.ui.finDetail === r.key ? null : r.key;
                rendreTout();
                const el = $('#fin-detail');
                if (el && !el.hidden) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            },
        });

        rendreDetailFinancement(data, rows);

        // Graphiques
        const top = X.parFinancement(data, state.rules, state.filtres.dateRef).filter(r => r.nbTotal > 0).slice(0, 12);
        U.chart('chart-fin-taux', {
            type: 'bar',
            data: {
                labels: top.map(r => r.label),
                datasets: [
                    { label: "Aujourd'hui : encore en retard", data: top.map(r => r.tauxEur), backgroundColor: U.couleurs.retard, borderRadius: 4 },
                    { label: 'Au fil du temps : a fini en retard', data: top.map(r => r.tauxCohorteEur), backgroundColor: U.couleurs.payeRetard, borderRadius: 4 },
                ],
            },
            options: {
                scales: { x: { grid: { display: false }, ticks: { maxRotation: 45, minRotation: 30 } }, y: { grid: U.grille, ticks: { callback: v => v + ' %' } } },
                plugins: { tooltip: { callbacks: { label: ctx => `${ctx.dataset.label} : ${U.pourcent(ctx.parsed.y)}` } } },
            },
        });

        U.chart('chart-fin-retard', {
            type: 'bar',
            data: {
                labels: top.map(r => r.label),
                datasets: [
                    { label: 'Impayées : attendent depuis', data: top.map(r => r.retardMoyen || 0), backgroundColor: U.couleurs.indigo, borderRadius: 4 },
                    { label: 'Réglées : payées avec ce retard', data: top.map(r => r.retardMoyenPaiement || 0), backgroundColor: U.couleurs.paye, borderRadius: 4 },
                ],
            },
            options: {
                scales: { x: { grid: { display: false }, ticks: { maxRotation: 45, minRotation: 30 } }, y: { grid: U.grille, ticks: { callback: v => v + ' j' } } },
                plugins: { tooltip: { callbacks: { label: ctx => `${ctx.dataset.label} : ${U.jours(ctx.parsed.y)}` } } },
            },
        });

        rendreTableRegles();
    }

    function rendreTableRegles() {
        const baseLabel = { dateFacture: 'Date de facture', dateFinFormation: 'Fin de formation', dateDebutFormation: 'Début de formation' };
        const rows = state.rules.map(r => ({
            ...r,
            baseTxt: baseLabel[r.base] || r.base,
            reglePhrase: `${baseLabel[r.base] || r.base} ${r.jours >= 0 ? '+' : '−'} ${Math.abs(r.jours)} jours`,
            repliTxt: r.fallback ? `${baseLabel[r.fallback] || r.fallback} + ${r.fallbackJours != null ? r.fallbackJours : r.jours} j` : '—',
            nb: state.factures.filter(f => f.financement === r.key).length,
        }));

        const el = $('#rules-table');
        el.innerHTML = U.table([
            { key: 'label', label: 'Type de financement' },
            { key: 'reglePhrase', label: "Règle d'échéance" },
            { key: 'repliTxt', label: 'Repli si date absente' },
            { key: 'perimetre', label: 'Périmètre' },
            { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
            { key: 'note', label: 'Remarque', cls: () => 'cell-note' },
        ], rows, { vide: 'Aucune règle.' });
    }

    // ══════════════════════════════════════════════
    //  Onglet : Factures
    // ══════════════════════════════════════════════

    function rendreFactures(data) {
        const t = state.ui.tri;
        const rows = data.slice().sort((a, b) => {
            let va = a[t.key], vb = b[t.key];
            if (va instanceof Date) va = va.getTime();
            if (vb instanceof Date) vb = vb.getTime();
            let cmp;
            if (typeof va === 'string' || typeof vb === 'string') cmp = String(va || '').localeCompare(String(vb || ''), 'fr');
            else cmp = (va == null ? -Infinity : va) - (vb == null ? -Infinity : vb);
            return t.sens === 'asc' ? cmp : -cmp;
        });

        const pageSize = state.ui.pageSize;
        const nbPages = Math.max(1, Math.ceil(rows.length / pageSize));
        if (state.ui.page > nbPages) state.ui.page = nbPages;
        const debut = (state.ui.page - 1) * pageSize;
        const page = rows.slice(debut, debut + pageSize);

        // L'état et le retard viennent juste après le client : ce sont les deux
        // signaux que la responsable recouvrement lit en premier.
        const sel = state.ui.selection || (state.ui.selection = new Set());
        const cols = [
            // Case de sélection : elle sert à corriger le financement de
            // plusieurs factures d'un coup, sans les ouvrir une par une.
            { key: '__sel', label: '', align: 'center', width: '34px', sortable: false,
              format: (v, r) => `<input type="checkbox" class="fact-sel" data-cle="${U.escapeHtml(r.cleManuelle || '')}"${sel.has(r.cleManuelle) ? ' checked' : ''}>` },
            { key: 'numero', label: 'Facture', format: (v, r) => `<span class="mono">${U.escapeHtml(v || '—')}</span>${r.doublon ? ' <span class="pill pill-muted" title="Présente sur plusieurs tableaux : ' + U.escapeHtml(r.presenceTableaux.join(', ')) + '">×' + r.presenceTableaux.length + '</span>' : ''}` },
            { key: 'client', label: 'Client', format: (v) => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'etat', label: 'État', format: v => `<span class="pill ${U.etatClass(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'retardJours', label: 'Retard', align: 'right', format: v => U.pastilleRetard(v) },
            { key: 'encours', label: 'Reste dû', align: 'right', format: v => v ? U.euros(v) : '—' },
            { key: 'montant', label: 'Montant', align: 'right',
              format: (v, r) => U.euros(v) + (r.montantVientDeSellsy
                ? '<span class="calc-flag calc-gl" title="Montant absent de Monday, repris de l\'export Sellsy">S</span>' : '') },
            {
                key: 'financement', label: 'Financement',
                format: (v, r) => {
                    const l = R.getRule(v, state.rules).label;
                    const marque = r.financementManuel
                        ? ' <span class="pill pill-muted" title="Financement corrigé à la main">✔</span>' : '';
                    return `<span class="cell-clip" title="${U.escapeHtml(l)}">${U.escapeHtml(l)}</span>${marque}`;
                },
            },
            { key: 'dateFacture', label: 'Facture', align: 'center', format: U.dateFR },
            { key: 'dateEcheance', label: 'Échéance', align: 'center', format: (v, r) =>
                `${U.dateFR(v)}` + (r.echeanceOrigine === 'Règle'
                    ? `<span class="calc-flag" title="Calculée par la règle ${U.escapeHtml(r.regleLabel)}">ƒ</span>`
                    : r.echeanceOrigine === 'Sellsy'
                        ? '<span class="calc-flag calc-gl" title="Aucune règle applicable : échéance reprise de l\'export Sellsy">S</span>'
                        : '') },
            {
                key: 'datePaiementEffective', label: 'Paiement', align: 'center',
                format: (v, r) => {
                    if (!v) return '—';
                    let marque = '';
                    if (r.paiementEstime) marque = '<span class="calc-flag" title="Date de contrôle paiement — le règlement réel est antérieur">≈</span>';
                    else if (r.dateVientDuGL) marque = '<span class="calc-flag calc-gl" title="Date issue du grand livre lettré">GL</span>';
                    return U.dateFR(v) + marque;
                },
            },
            { key: 'board', label: 'Tableau', format: (v, r) => `<span class="cell-clip cell-board" title="${U.escapeHtml((v || '') + (r.groupe ? ' — ' + r.groupe : ''))}">${U.escapeHtml(v || '—')}</span>` },
        ];

        const el = $('#factures-table');
        // Deux filtres peuvent s'annuler sans que rien ne le dise : une facture
        // sans échéance n'a pas de mois d'échéance, donc demander « Échéance
        // inconnue » ET une période calculée sur l'échéance ne peut rien
        // donner. Le tableau restait vide et laissait croire qu'il n'y a aucune
        // facture sans échéance.
        const baseMois = state.filtres.baseMois || 'echeance';
        const filtreContradictoire = !page.length
            && state.filtres.mois
            && state.filtres.etats && state.filtres.etats.has('Échéance inconnue')
            && baseMois === 'echeance';
        const vide = filtreContradictoire
            ? 'Aucune facture — et c’est inévitable : une facture sans échéance n’a pas de mois '
              + 'd’échéance, elle ne peut donc tomber dans aucune période calculée sur l’échéance. '
              + 'Cliquez sur « Tout » dans la barre de période, ou basculez « Mois basé sur » '
              + 'vers « Facture », pour les voir.'
            : 'Aucune facture ne correspond aux filtres.';
        el.innerHTML = U.table(cols, page, {
            vide,
            tri: t, onSort: true, onRowClick: true,
            rowClass: r => U.etatClass(r.etat) + '-row',
        });
        U.bindTable(el, page, {
            onSort: k => { t.sens = (t.key === k && t.sens === 'desc') ? 'asc' : 'desc'; t.key = k; rendreTout(); },
            onRowClick: (f, ev) => {
                if (ev && ev.target && ev.target.classList.contains('fact-sel')) return;
                ouvrirFiche(f);
            },
        });

        $$('.fact-sel', el).forEach(c => c.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const cle = c.dataset.cle;
            if (!cle) return;
            if (c.checked) sel.add(cle); else sel.delete(cle);
            rendreBarreSelection(rows);
        }));
        rendreBarreSelection(rows);

        // Pagination
        const p = $('#factures-pagination');
        const totalEuros = X.sum(rows, r => r.montant);
        const totalEncours = X.sum(rows, r => r.encours);
        p.innerHTML = `
            <div class="pagination-info">
                ${U.nombre(rows.length)} factures · ${U.euros(totalEuros)} facturés · ${U.euros(totalEncours)} restant dû
            </div>
            <div class="pagination-controls">
                <button class="btn btn-ghost btn-sm" data-page="1" ${state.ui.page === 1 ? 'disabled' : ''}>«</button>
                <button class="btn btn-ghost btn-sm" data-page="${state.ui.page - 1}" ${state.ui.page === 1 ? 'disabled' : ''}>‹</button>
                <span class="pagination-page">Page ${state.ui.page} / ${nbPages}</span>
                <button class="btn btn-ghost btn-sm" data-page="${state.ui.page + 1}" ${state.ui.page >= nbPages ? 'disabled' : ''}>›</button>
                <button class="btn btn-ghost btn-sm" data-page="${nbPages}" ${state.ui.page >= nbPages ? 'disabled' : ''}>»</button>
            </div>`;
        $$('[data-page]', p).forEach(b => b.addEventListener('click', () => {
            state.ui.page = Math.max(1, Math.min(nbPages, +b.dataset.page));
            rendreTout();
        }));
    }

    /**
     * Détail d'une catégorie de financement.
     *
     * L'onglet Qualifications présentait ces colonnes hors de tout contexte :
     * on y lisait la répartition des problématiques sans savoir de quelle
     * catégorie elles parlaient. Elles ont leur place ici, quand on entre dans
     * une catégorie — avec, pour le financement personnel, les prélèvements
     * GoCardless qui en sont le mode de paiement.
     */
    function rendreDetailFinancement(data, lignes) {
        const el = $('#fin-detail');
        if (!el) return;
        const cle = state.ui.finDetail;
        const ligne = cle && lignes.find(r => r.key === cle);
        if (!ligne) { el.hidden = true; el.innerHTML = ''; return; }

        const lot = data.filter(f => (f.financement || 'INCONNU') === cle);
        const regle = R.getRule(cle, state.rules);
        const douteuses = X.creancesDouteuses(lot);

        // ── Les qualifications de cette catégorie, tableau par tableau ──
        const parTableau = X.qualificationsParTableau(lot, false);
        const blocsQualif = parTableau.map(b => {
            const cartes = b.colonnes.map(c => {
                const r = X.repartitionQualification(lot, c.nom, b.board);
                const barres = r.lignes.slice(0, 8).map((l, i) => `
                    <button class="qualif-barre" data-qnom="${U.escapeHtml(c.nom)}" data-qval="${U.escapeHtml(l.valeur)}">
                        <span class="qualif-barre-tete">
                            <span class="cell-clip" title="${U.escapeHtml(l.valeur)}">${U.escapeHtml(l.valeur)}</span>
                            <strong>${U.nombre(l.nb)}</strong>
                        </span>
                        <span class="qualif-barre-piste">
                            <span class="qualif-barre-jauge" style="width:${Math.max(2, l.partNb)}%;background:${U.palette[i % U.palette.length]}"></span>
                        </span>
                        <span class="qualif-barre-pied">${U.pourcent(l.partNb, 1)} · ${U.euros(l.euros)}${l.nbEnRetard ? ` · ${U.nombre(l.nbEnRetard)} en retard` : ''}</span>
                    </button>`).join('');
                return `<h4 class="qualif-col-titre">${U.escapeHtml(c.nom)}
                            <span class="fv-hint">${U.nombre(r.totalNb)} factures renseignées</span>
                        </h4>
                        <div class="qualif-barres">${barres}</div>`;
            }).join('');
            return `<div class="detail-sous-bloc"><h3>${U.escapeHtml(b.board)}</h3>${cartes}</div>`;
        }).join('');

        // ── Prélèvements, quand la catégorie est payée par mandat ──
        const st = state.apprenants.length ? PR.statistiques(state.apprenants, state.gcl.paiements) : null;
        const parMandat = /perso|personnel/i.test(regle.label);
        const blocPrlv = (parMandat && st) ? `
            <div class="detail-sous-bloc">
                <h3>Prélèvements GoCardless</h3>
                <span class="fv-hint">
                    Le financement personnel se règle par mandat : voici comment ces prélèvements se passent.
                    Ces chiffres portent sur l'ensemble des mandats, non sur les seules factures de la catégorie.
                </span>
                <div class="recup-grid">
                    ${tuileDetail(U.pourcent(st.partSansIncident, 1), 'Apprenants sans incident',
                        `${U.nombre(st.nbSansIncident)} sur ${U.nombre(st.nbApprenants)}`, U.couleurs.paye)}
                    ${tuileDetail(U.pourcent(st.tauxEchecPrelevements, 1), 'Prélèvements rejetés',
                        `${U.nombre(st.nbEchecsPrelevements)} sur ${U.nombre(st.nbPresentes)} présentés`, U.couleurs.retard)}
                    ${tuileDetail(U.pourcent(st.partRattrapes, 1), 'Incidents rattrapés',
                        `${U.nombre(st.nbRattrapes)} sur ${U.nombre(st.nbAvecIncident)} apprenants touchés`, U.couleurs.payeRetard)}
                    ${tuileDetail(U.euros(st.montantARisque), 'Montant à risque',
                        `${U.nombre(st.nbEnDifficulte)} apprenants en difficulté`, U.couleurs.inconnu)}
                </div>
            </div>` : (parMandat ? `
            <div class="detail-sous-bloc">
                <h3>Prélèvements GoCardless</h3>
                <span class="fv-hint">Aucun export GoCardless chargé — l'onglet <em>Prélèvements</em> permet de les déposer.</span>
            </div>` : '');

        el.hidden = false;
        el.innerHTML = `
            <div class="charts-grid"><div class="chart-card chart-wide detail-categorie">
                <div class="chart-header">
                    <h3>${U.escapeHtml(ligne.label)}</h3>
                    <div class="chart-controls">
                        <button class="btn btn-ghost btn-sm" id="fin-detail-retard">Le retard, tableau par tableau</button>
                        <button class="btn btn-ghost btn-sm" id="fin-detail-factures">Voir les factures</button>
                        <button class="btn btn-ghost btn-sm" id="fin-detail-fermer">Fermer</button>
                    </div>
                </div>
                <span class="fv-hint">Règle d'échéance : ${U.escapeHtml(regle.note || '—')}</span>
                <div class="recup-grid">
                    ${tuileLot(U.nombre(ligne.nbTotal), 'Factures', U.euros(ligne.eurTotal),
                        U.couleurs.indigo, '', lot, ligne.label + ' — toutes les factures')}
                    ${tuileLot(U.nombre(ligne.nbEnRetard), 'En retard', U.euros(ligne.eurEnRetard),
                        U.couleurs.retard, '', lot.filter(f => f.etat === 'En retard'),
                        ligne.label + ' — en retard')}
                    ${tuileLot(U.nombre(ligne.nbNonEchues), 'Pas encore échu', U.euros(ligne.eurNonEchues),
                        U.couleurs.nonEchue, '', lot.filter(f => f.etat === 'Non échue'),
                        ligne.label + ' — pas encore échu')}
                    ${tuileLot(U.jours(ligne.retardMoyen), 'Retard moyen',
                        `${U.pourcent(ligne.tauxNb, 1)} des factures en retard`, U.couleurs.payeRetard,
                        '', lot.filter(f => f.etat === 'En retard'),
                        ligne.label + ' — les factures du retard moyen')}
                    ${douteuses.nb
                        ? tuileLot(U.nombre(douteuses.nb), 'Créances douteuses',
                            `${U.euros(douteuses.euros)} — contentieux et pertes`, U.couleurs.inconnu,
                            '', douteuses.items, ligne.label + ' — créances douteuses')
                        : ''}
                </div>
                ${blocsQualif || '<p class="fv-hint">Aucune colonne de qualification sur les tableaux de cette catégorie.</p>'}
                ${blocPrlv}
            </div></div>`;

        $('#fin-detail-fermer').addEventListener('click', () => {
            state.ui.finDetail = null; rendreTout();
        });
        $('#fin-detail-retard').addEventListener('click', () => montrerDetailFinancement(cle));
        $('#fin-detail-factures').addEventListener('click', () => {
            state.filtres.financements = new Set([cle]);
            state.ui.page = 1;
            ouvrirOnglet('factures');
        });
        $$('.qualif-barre', el).forEach(b => b.addEventListener('click', () => {
            state.filtres.financements = new Set([cle]);
            filtrerParQualification(b.dataset.qnom, b.dataset.qval);
        }));
    }

    /**
     * Les factures derrière une tuile de règlement.
     *
     * « 382 payées avant échéance parmi celles passées en recouvrement » est
     * une contradiction apparente : on n'entre en recouvrement qu'une fois
     * échu. Plutôt que de demander de croire l'explication, la liste montre
     * pour chacune la date de facture, l'échéance calculée et le règlement —
     * l'écart entre les trois se lit alors directement.
     */
    function montrerReglements(r, quoi, viaRecouv) {
        const lignes = (r.factures || []).filter(f =>
            quoi === 'toutes' ? true
            : quoi === 'avant' ? !(f.retardJours > 0)
            : f.retardJours > 0);
        const titre = quoi === 'avant' ? 'Payées avant leur échéance'
            : quoi === 'apres' ? 'Payées après leur échéance'
            : (viaRecouv ? 'Factures récupérées' : 'Réglées hors recouvrement');

        const rows = lignes.slice().sort((a, b) => (a.retardJours || 0) - (b.retardJours || 0));
        const corps =
            (quoi === 'avant' && viaRecouv
                ? `<p>Une facture réglée <strong>avant</strong> son échéance calculée n'aurait pas dû
                   entrer en recouvrement. Comparez les trois dates : quand l'échéance calculée tombe
                   après le règlement, c'est que la <strong>date de facture est postérieure</strong> à
                   l'entrée en recouvrement — la facture a été refaite. La colonne « Écart » donne le
                   nombre de jours entre le règlement et l'échéance.</p>`
                : '')
            + U.table([
                { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                { key: 'client', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'financement', label: 'Financement', format: v => U.escapeHtml(R.getRule(v, state.rules).label) },
                { key: 'montant', label: 'Montant', align: 'right', format: U.euros },
                { key: 'dateFacture', label: 'Date de facture', align: 'center', format: U.dateFR },
                { key: 'dateEcheance', label: 'Échéance calculée', align: 'center', format: U.dateFR },
                { key: 'datePaiementEffective', label: 'Règlement', align: 'center', format: U.dateFR },
                { key: 'retardJours', label: 'Écart à l’échéance', align: 'right', format: U.pastilleRetard },
                { key: 'groupeOrigine', label: 'Groupe d’origine', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
            ], rows.slice(0, 2000), { vide: 'Aucune facture.' })
            + (rows.length > 2000 ? `<p class="fv-hint">2 000 premières sur ${U.nombre(rows.length)}.</p>` : '');

        const el = U.modal(`${titre} — ${U.nombre(rows.length)} factures`, corps,
            [{ label: 'Fermer', primary: true }]);
        U.bindTable(el, rows.slice(0, 2000), { onRowClick: f => { U.closeModal(); ouvrirFiche(f); } });
    }

    /**
     * Une tuile qui s'ouvre sur ses factures, où qu'elle soit.
     *
     * « À chaque fois qu'il y a un nombre de factures, je dois pouvoir savoir
     * de quelles factures il s'agit. » Plutôt que de rebrancher chaque écran,
     * la tuile enregistre son lot et porte son numéro ; un seul écouteur,
     * posé une fois sur la page, ouvre la liste. Toute tuile écrite plus tard
     * n'a qu'à passer ses factures pour hériter du même comportement.
     */
    const LOTS_TUILES = [];
    function tuileLot(valeur, label, detail, couleur, sub, items, titre) {
        if (!items || !items.length) return tuileDetail(valeur, label, detail, couleur, sub);
        const i = LOTS_TUILES.push({ titre: titre || label, items }) - 1;
        return `
        <button class="recup-card recup-cliquable" data-lot-tuile="${i}"
                title="Voir les ${U.nombre(items.length)} factures">
            <span class="recup-bar" style="background:${couleur}"></span>
            <span class="recup-taux">${valeur}</span>
            <span class="recup-label">${U.escapeHtml(label)}</span>
            <span class="recup-value">${detail}</span>
            ${sub ? `<span class="recup-sub">${U.escapeHtml(sub)}</span>` : ''}
        </button>`;
    }

    function brancherLotsTuiles() {
        if (document.body.__lotsBranches) return;
        document.body.__lotsBranches = true;
        document.body.addEventListener('click', e => {
            const b = e.target.closest('[data-lot-tuile]');
            if (!b) return;
            const lot = LOTS_TUILES[+b.dataset.lotTuile];
            if (!lot) return;
            montrerFacturesListe(lot.titre, lot.items, '',
                { onExport: rows => exporterFacturesSimple(rows, lot.titre) });
        });
    }

    const tuileDetail = (valeur, label, detail, couleur, sub, cle) => `
        <${cle ? 'button' : 'div'} class="recup-card"${cle ? ` data-regl="${cle}" title="Voir ces factures"` : ''}>
            <span class="recup-bar" style="background:${couleur}"></span>
            <span class="recup-taux">${valeur}</span>
            <span class="recup-label">${U.escapeHtml(label)}</span>
            <span class="recup-value">${detail}</span>
            ${sub ? `<span class="recup-sub">${U.escapeHtml(sub)}</span>` : ''}
        </${cle ? 'button' : 'div'}>`;

    /**
     * Barre d'action de la sélection.
     *
     * Corriger le financement facture par facture n'est pas tenable quand
     * plusieurs centaines sortent en « Corporate — financement à préciser » :
     * on en coche autant qu'on veut, on choisit une fois, et tout est appliqué.
     * La correction est retenue sur le numéro de facture et survit donc au
     * rechargement de Monday.
     */
    function rendreBarreSelection(rowsVisibles) {
        const el = $('#barre-selection');
        if (!el) return;
        const sel = state.ui.selection || new Set();
        if (!sel.size) { el.hidden = true; el.innerHTML = ''; return; }

        const options = state.rules
            .filter(r => r.key !== 'CORPORATE')
            .map(r => `<option value="${U.escapeHtml(r.key)}">${U.escapeHtml(r.label)}</option>`).join('');

        el.hidden = false;
        el.innerHTML = `
            <span class="sel-nb">${U.nombre(sel.size)} facture${sel.size > 1 ? 's' : ''} sélectionnée${sel.size > 1 ? 's' : ''}</span>
            <label class="sel-champ">Financement
                <select class="input input-sm" id="sel-financement">
                    <option value="">— choisir —</option>${options}
                </select>
            </label>
            <button class="btn btn-primary btn-sm" id="sel-appliquer">Appliquer</button>
            <button class="btn btn-ghost btn-sm" id="sel-retirer">Rendre au calcul automatique</button>
            <button class="btn btn-ghost btn-sm" id="sel-tout">Tout sélectionner (${U.nombre(rowsVisibles.length)})</button>
            <button class="btn btn-ghost btn-sm" id="sel-aucun">Désélectionner</button>`;

        $('#sel-appliquer').addEventListener('click', async () => {
            const v = $('#sel-financement').value;
            if (!v) { U.toast('Choisissez un type de financement.', 'error'); return; }
            for (const cle of sel) state.financementsManuels[cle] = v;
            await appliquerFinancementsManuels(sel.size, R.getRule(v, state.rules).label);
        });
        $('#sel-retirer').addEventListener('click', async () => {
            for (const cle of sel) delete state.financementsManuels[cle];
            await appliquerFinancementsManuels(sel.size, null);
        });
        $('#sel-tout').addEventListener('click', () => {
            rowsVisibles.forEach(r => { if (r.cleManuelle) sel.add(r.cleManuelle); });
            rendreTout();
        });
        $('#sel-aucun').addEventListener('click', () => { sel.clear(); rendreTout(); });
    }

    async function appliquerFinancementsManuels(nb, label) {
        await S.set(S.KEYS.finManuels, state.financementsManuels);
        state.ui.selection.clear();
        recalculer({ conserverPeriode: true });
        rendreTout();
        U.toast(label
            ? `${U.nombre(nb)} factures passées en « ${label} ».`
            : `${U.nombre(nb)} factures rendues au calcul automatique.`, 'success');
    }

    /** Fiche détaillée d'une facture, avec la traçabilité du calcul d'échéance. */
    function ouvrirFiche(f) {
        const baseLabel = { dateFacture: 'date de facture', dateFinFormation: 'fin de formation',
            dateDebutFormation: 'début de formation', 'colonne Monday': 'colonne Monday',
            dateEcheanceSellsy: 'échéance portée par la facturation' };
        const ligne = (l, v) => `<div class="fiche-row"><span>${U.escapeHtml(l)}</span><strong>${v}</strong></div>`;

        const explication = f.echeanceOrigine === 'Monday'
            ? "Échéance lue directement dans Monday."
            : f.echeanceOrigine === 'Sellsy'
                ? `Échéance reprise de la facturation : ${U.dateFR(f.dateEcheance)}. `
                  + `La règle de financement n'a pas pu la calculer, faute de date de facture `
                  + `comme de date de fin de formation.`
                : f.echeanceBase
                    ? `Échéance calculée : ${baseLabel[f.echeanceBase] || f.echeanceBase} (${U.dateFR(f[f.echeanceBase])}) + ${R.getRule(f.financement, state.rules).jours} jours.`
                    : "Échéance non calculable : ni date de facture ni date de fin de formation.";

        // Quand la colonne Monday et la règle ne disent pas la même date, il
        // faut le voir. C'est là que les balances âgées divergent, et une
        // facture dont la règle donne le 22 janvier mais dont Monday porte le
        // 1er août ressort non échue alors qu'elle traîne depuis six mois.
        // La date que Monday porte, quand elle n'est pas celle de la règle.
        // Elle n'entre plus dans aucun calcul — vos règles font autorité — mais
        // la voir reste utile : c'est ce qu'un collègue lit dans le tableau, et
        // l'écart explique une discussion avant qu'elle n'ait lieu.
        const ecart = (() => {
            if (!f.dateEcheanceSource) return '';
            if (!f.dateEcheance) {
                return `<p class="fiche-ecart">Monday porte une date d'échéance `
                    + `(${U.dateFR(f.dateEcheanceSource)}), mais elle ne sort d'aucune de vos règles : `
                    + `elle n'est pas reprise. Cette facture est classée « Date d'échéance manquante — `
                    + `à qualifier » tant que les dates de formation manquent.</p>`;
            }
            const jours = R.diffDays(f.dateEcheanceSource, f.dateEcheance);
            if (!jours) return '';
            return `<p class="fiche-ecart">Monday porte une autre date : `
                + `${U.dateFR(f.dateEcheanceSource)}, soit <strong>${U.jours(Math.abs(jours))}</strong> `
                + `d'écart avec celle de la règle. C'est la règle qui compte, ici comme dans la `
                + `balance âgée ; la date de Monday n'est affichée que pour mémoire.</p>`;
        })();

        U.modal(`Facture ${f.numero || '—'}`, `
            <div class="fiche">
                <div class="fiche-head">
                    <span class="pill ${U.etatClass(f.etat)}">${U.escapeHtml(f.etat)}</span>
                    ${U.pastilleRetard(f.retardJours)}
                </div>
                <div class="fiche-grid">
                    ${ligne('Client', U.escapeHtml(f.client))}
                    ${ligne('Type de financement',
                        `<select class="input input-sm" id="fiche-financement">`
                        + `<option value="">— calcul automatique —</option>`
                        + state.rules.filter(r => r.key !== 'CORPORATE')
                            .map(r => `<option value="${U.escapeHtml(r.key)}"${f.financementManuel && r.key === f.financement ? ' selected' : ''}>${U.escapeHtml(r.label)}</option>`).join('')
                        + '</select>'
                        + (f.financementManuel ? '' : ` <span class="fv-hint">déduit : ${U.escapeHtml(R.getRule(f.financement, state.rules).label)}</span>`)
                        + (f.financementBrut ? ` <span class="fv-hint">(« ${U.escapeHtml(f.financementBrut)} »)</span>` : ''))}
                    ${f.origineFinancement ? ligne('Classée d’après',
                        `<span class="${f.financementFiable === false ? 'cell-danger' : ''}">`
                        + `${U.escapeHtml(f.origineFinancement)}</span>`
                        + (f.financementFiable === false
                            ? ` <span class="fv-hint">signal approximatif — à vérifier</span>` : '')) : ''}
                    ${ligne('Montant', U.euros(f.montant, true))}
                    ${(!f.paye && f.encours !== f.montant) ? ligne('Reste dû', U.euros(f.encours, true)) : ''}
                    ${ligne('Date de facture', U.dateFR(f.dateFacture))}
                    ${ligne('Début de formation', U.dateFR(f.dateDebutFormation))}
                    ${ligne('Fin de formation', U.dateFR(f.dateFinFormation))}
                    ${ligne('Échéance retenue', U.dateFR(f.dateEcheance) + ` <span class="fv-hint">(${f.echeanceOrigine || 'non calculée'})</span>`)}
                    ${ligne('Date de paiement', U.dateFR(f.datePaiement))}
                    ${ligne('Date contrôle paiement', U.dateFR(f.dateControlePaiement))}
                    ${f.origineDatePaiement ? ligne('Date retenue pour le retard', U.dateFR(f.datePaiementEffective) + ` <span class="fv-hint">(${U.escapeHtml(f.origineDatePaiement)})</span>`) : ''}
                    ${f.datePaiementMonday ? ligne('Date Monday remplacée', U.dateFR(f.datePaiementMonday)) : ''}
                    ${ligne('Tableau', U.escapeHtml(f.board || '—'))}
                    ${ligne('Groupe', U.escapeHtml(f.groupe || '—'))}
                    ${ligne('Étape', U.escapeHtml(f.etapeLabel || '—'))}
                    ${f.boardOperationnel ? ligne('Encore présente sur', U.escapeHtml(f.boardOperationnel + (f.groupeOperationnel ? ' › ' + f.groupeOperationnel : ''))) : ''}
                    ${ligne("Groupe d'origine (payées)", U.escapeHtml(f.groupeOrigine || '—'))}
                    ${ligne('Propriétaire', U.escapeHtml(f.proprietaire || '—'))}
                    ${ligne('Statut Monday', U.escapeHtml(f.statut || '—'))}
                    ${f.qualifRecouvrement ? ligne('Qualification recouvrement', U.escapeHtml(f.qualifRecouvrement)) : ''}
                    ${f.presenceTableaux && f.presenceTableaux.length > 1 ? ligne('Présente sur', U.escapeHtml(f.presenceTableaux.join(' · '))) : ''}
                </div>
                <div class="fiche-note">
                    <strong>Règle appliquée — ${U.escapeHtml(R.getRule(f.financement, state.rules).label)}</strong>
                    <p>${U.escapeHtml(R.getRule(f.financement, state.rules).note || '')}</p>
                    <p>${U.escapeHtml(explication)}</p>
                    ${ecart}
                </div>
            </div>`, [{ label: 'Fermer', primary: true }]);

        // Le financement se corrige ici pour une facture isolée ; la sélection
        // multiple du tableau sert quand il y en a des centaines.
        const selFin = $('#fiche-financement');
        if (selFin) selFin.addEventListener('change', async () => {
            const cle = f.cleManuelle;
            if (!cle) { U.toast('Cette facture n\'a pas de numéro : la correction ne peut pas être retenue.', 'error'); return; }
            if (selFin.value) state.financementsManuels[cle] = selFin.value;
            else delete state.financementsManuels[cle];
            await S.set(S.KEYS.finManuels, state.financementsManuels);
            recalculer({ conserverPeriode: true });
            rendreTout();
            U.closeModal();
            U.toast(selFin.value
                ? `Facture ${f.numero || ''} passée en « ${R.getRule(selFin.value, state.rules).label} ».`
                : `Facture ${f.numero || ''} rendue au calcul automatique.`, 'success');
        });
    }

    // ══════════════════════════════════════════════
    //  Onglet : Qualifications métier
    // ══════════════════════════════════════════════




    /** Filtre sur une valeur de qualification, via la recherche plein texte. */
    function filtrerParQualification(nom, valeur) {
        state.filtres.qualif = { nom, valeur };
        state.ui.page = 1;
        ouvrirOnglet('factures');
    }

    // ══════════════════════════════════════════════
    //  Onglet : Prélèvements (GoCardless)
    // ══════════════════════════════════════════════

    /** Recalcule les apprenants à partir des exports chargés. */
    /**
     * Reconstruit les apprenants à partir des prélèvements retenus.
     *
     * La fenêtre de période porte sur la date de prélèvement : elle sert à
     * regarder une saison plutôt que tout l'historique. Elle change vraiment ce
     * qui est analysé — un apprenant dont tous les prélèvements sont hors
     * fenêtre disparaît, et la courbe de survie se recalcule sur ce qui reste.
     * La note sous les indicateurs le dit, plutôt que de laisser croire à une
     * simple mise en évidence.
     */
    function recalculerPrelevements() {
        const g = state.gcl;
        if (!g.paiements.length) { state.apprenants = []; state.gclOrphelins = 0; return; }

        if (!g.unite) g.unite = PR.detecterUniteMontant(g.paiements);
        PR.appliquerUnite(g.paiements, g.unite.unite);

        const mois = state.ui.prlvFenetre || 0;
        let retenu = g;
        state.prlvPeriode = null;
        if (mois > 0) {
            const dates = g.paiements.map(p => p.dateEcheance || p.dateCreation).filter(Boolean);
            if (dates.length) {
                const fin = new Date(Math.max(...dates.map(d => +d)));
                const debut = new Date(fin.getFullYear(), fin.getMonth() - (mois - 1), 1);
                const dans = p => {
                    const d = p.dateEcheance || p.dateCreation;
                    return d ? d >= debut : false;
                };
                const paiements = g.paiements.filter(dans);
                retenu = { ...g, paiements };
                state.prlvPeriode = { debut, fin, retenus: paiements.length, total: g.paiements.length };
            }
        }

        // Les prélèvements retenus servent aussi aux statistiques : sans cela
        // le bandeau annonçait 900 prélèvements alors que 290 étaient analysés.
        state.gclRetenus = retenu.paiements;
        const r = PR.construireApprenants(retenu);
        state.apprenants = r.apprenants;
        state.gclOrphelins = r.orphelins;
    }

    function rendrePrelevements() {
        // Deux lectures indépendantes. Les versements disent ce qui est arrivé
        // en banque : ils se lisent sans aucun autre fichier. Le reste — la
        // survie des abonnements, les rejets, les apprenants — demande l'export
        // Payments. Avoir l'un sans l'autre est normal, et l'onglet doit alors
        // montrer ce qu'il a, pas une page vide.
        const versements = state.gcl.versements || [];
        const charge = state.apprenants.length > 0 || versements.length > 0;
        $('#prlv-vide').hidden = charge;
        $('#prlv-contenu').hidden = !charge;
        rendreVersements(versements);
        if (!charge) { $('#prlv-badge').textContent = ''; return; }

        const detail = state.apprenants.length > 0;
        for (const id of ['#prlv-kpi', '#prlv-notes', '#prlv-detail']) {
            const el = $(id);
            if (el) el.hidden = !detail;
        }
        if (!detail) {
            const a = PR.analyserVersements(versements);
            $('#prlv-badge').textContent =
                `${U.nombre(a.nb)} versements reçus · ${U.euros(a.net)}`;
            return;
        }

        const st = PR.statistiques(state.apprenants, state.gclRetenus || state.gcl.paiements);
        $('#prlv-badge').textContent =
            `${U.nombre(st.nbApprenants)} apprenants · ${U.nombre(st.nbPrelevements)} prélèvements`;

        // La fenêtre retenue, dite explicitement : tout ce qui suit ne porte
        // que sur elle, courbe de survie comprise.
        $$('#seg-prlv-fenetre .seg-btn').forEach(x =>
            x.classList.toggle('active', +x.dataset.fenetre === (state.ui.prlvFenetre || 0)));
        const per = $('#prlv-periode');
        if (per) per.textContent = state.prlvPeriode
            ? `Du ${U.dateFR(state.prlvPeriode.debut)} au ${U.dateFR(state.prlvPeriode.fin)} — `
              + `${U.nombre(state.prlvPeriode.retenus)} prélèvements retenus sur `
              + `${U.nombre(state.prlvPeriode.total)}. Un apprenant sans prélèvement dans la fenêtre `
              + `en sort, et la courbe de survie se recalcule sur ce qui reste.`
            : "Tout l'historique disponible";

        rendreKpiPrelevements(st);
        rendreNotesPrelevements(st);
        rendreChartSurvie();
        rendreChartRang();
        rendreChartEchecsMois();
        rendreTableApprenants();
        rendreQualitePrelevements();
    }

    /**
     * Ce que GoCardless a viré en banque.
     *
     * Cette lecture ne dépend d'aucun autre fichier : l'export Payouts se
     * suffit à lui-même, et c'est le seul chiffre que la banque confirme. Il
     * ne faut pas le confondre avec la somme des prélèvements : GoCardless
     * encaisse client par client, retient ses frais, puis vire le net en un
     * seul virement. C'est ce virement-là que la comptabilité doit retrouver.
     */
    function rendreVersements(versements) {
        const bloc = $('#prlv-versements');
        if (!bloc) return;
        bloc.hidden = !(versements && versements.length);
        if (bloc.hidden) return;

        const a = PR.analyserVersements(versements);
        state.versementsAnalyse = a;

        const tuile = o => `
            <div class="recup-card">
                <span class="recup-bar" style="background:${o.couleur}"></span>
                <span class="recup-taux">${o.valeur}</span>
                <span class="recup-label">${U.escapeHtml(o.label)}</span>
                <span class="recup-value">${o.detail}</span>
                <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
            </div>`;

        $('#prlv-vers-kpi').innerHTML = [
            tuile({
                couleur: U.couleurs.paye,
                valeur: U.euros(a.net),
                label: 'Arrivé sur le compte en banque',
                detail: `${U.nombre(a.nb)} virements`,
                sub: 'Net de frais — le montant que la banque a crédité',
            }),
            tuile({
                couleur: U.couleurs.inconnu,
                valeur: U.euros(a.brut),
                label: 'Prélevé aux clients',
                detail: 'avant frais',
                sub: 'La somme des prélèvements encaissés par GoCardless',
            }),
            tuile({
                couleur: U.couleurs.retard,
                valeur: U.euros(a.frais),
                label: 'Gardé par GoCardless',
                detail: U.pourcent(a.tauxFrais * 100, 2) + ' du prélevé',
                sub: 'Frais de transaction et taxe',
            }),
            tuile({
                couleur: U.couleurs.nonEchue,
                valeur: U.nombre(a.parCompte.length),
                label: a.parCompte.length > 1 ? 'Comptes bancaires crédités' : 'Compte bancaire crédité',
                detail: a.premiere ? U.dateFR(a.premiere) + ' → ' + U.dateFR(a.derniere) : '',
                sub: a.parCompte.map(c => `${c.compte} : ${U.euros(c.net)}`).join(' · '),
            }),
        ].join('');

        $('#prlv-vers-aide').innerHTML =
            "<strong>Comment lire ces quatre chiffres.</strong> GoCardless prélève vos clients un par "
            + "un, garde ses frais, puis vous vire le reste en un seul virement — un « versement ». "
            + `Sur toute la période, ${U.euros(a.brut)} ont été prélevés aux clients, `
            + `${U.euros(a.frais)} sont restés chez GoCardless (${U.pourcent(a.tauxFrais * 100, 2)}), et `
            + `${U.euros(a.net)} sont arrivés sur le compte. C'est ce dernier montant, et lui seul, `
            + "que la banque montre : chercher la somme des prélèvements sur le relevé ne donnera "
            + "jamais rien.";

        rendreChartVersements(a);
        rendreRapprochementVersements(versements);
    }

    /** Le net crédité chaque mois, et la part gardée par GoCardless. */
    function rendreChartVersements(a) {
        const mois = a.parMois.filter(m => m.mois !== 'sans date');
        if (!mois.length) { U.chart('chart-versements', videConfig('Aucun versement daté')); return; }
        U.chart('chart-versements', {
            data: {
                labels: mois.map(m => U.moisLabel(m.mois, true)),
                datasets: [
                    { type: 'bar', label: 'Net reçu en banque', yAxisID: 'y',
                      data: mois.map(m => Math.round(m.net)),
                      backgroundColor: U.couleurs.paye, borderRadius: 3 },
                    { type: 'line', label: 'Part gardée par GoCardless', yAxisID: 'y2',
                      data: mois.map(m => (m.brut ? m.frais / m.brut : 0)),
                      borderColor: U.couleurs.retard, backgroundColor: U.couleurs.retard,
                      tension: 0.3, pointRadius: 2, borderWidth: 2 },
                ],
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: { position: 'bottom' },
                    tooltip: {
                        callbacks: {
                            label: c => c.dataset.yAxisID === 'y2'
                                ? 'Frais : ' + U.pourcent(c.parsed.y * 100, 2)
                                : 'Net reçu : ' + U.euros(c.parsed.y),
                        },
                    },
                },
                scales: {
                    y: { beginAtZero: true, ticks: { callback: v => U.euros(v) } },
                    y2: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false },
                          ticks: { callback: v => U.pourcent(v * 100, 1) } },
                },
            },
        });
    }

    /**
     * Quels versements le grand livre a-t-il ventilés ?
     *
     * Pennylane recopie la référence du versement dans le libellé des
     * écritures de prélèvement. Un versement dont la référence ne figure nulle
     * part dans le grand livre chargé n'y a pas été ventilé — sous réserve que
     * le grand livre chargé soit complet, ce que l'extrait des créances
     * ouvertes n'est pas.
     */
    function rendreRapprochementVersements(versements) {
        const note = $('#prlv-vers-rappro');
        const table = $('#prlv-vers-table');
        if (!note || !table) return;
        const refs = state.glLecture ? new Set(state.glLecture.refsVersement || []) : new Set();
        if (!refs.size) {
            note.innerHTML = "Chargez le grand livre dans l'onglet <em>Données</em> pour savoir quels "
                + "de ces virements la comptabilité a déjà ventilés : Pennylane en recopie la "
                + "référence dans le libellé des écritures de prélèvement.";
            table.innerHTML = '';
            return;
        }
        const r = PR.rapprocherVersements(versements, refs);
        note.innerHTML =
            `<strong>${U.nombre(r.nbTrouves)} versements sur ${U.nombre(versements.length)}</strong> `
            + `(${U.pourcent(r.part * 100, 0)}, ${U.euros(r.euroTrouves)}) sont cités par le grand livre chargé. `
            + `Les ${U.nombre(r.nbAbsents)} autres (${U.euros(r.euroAbsents)}) n'y apparaissent pas. `
            + "<em>Attention à la lecture</em> : un extrait limité aux créances ouvertes ne contient "
            + "pas les écritures lettrées, donc une absence n'y prouve pas qu'un virement n'a pas été "
            + "ventilé. Sur un grand livre complet, en revanche, elle le prouve.";
        table.innerHTML = U.table([
            { key: 'reference', label: 'Référence du virement' },
            { key: 'date', label: 'Arrivé en banque' },
            { key: 'net', label: 'Net reçu', align: 'right' },
            { key: 'brut', label: 'Prélevé aux clients', align: 'right' },
            { key: 'frais', label: 'Frais GoCardless', align: 'right' },
            { key: 'compte', label: 'Compte bancaire' },
        ], r.absents.slice(0, 2000).map(v => ({
            reference: v.reference || v.id,
            date: v.dateArrivee ? U.dateFR(v.dateArrivee) : '—',
            net: U.euros(v.montant),
            brut: U.euros(v.montantBrut),
            frais: U.euros(v.frais),
            compte: v.compteBancaire || '—',
        })), { vide: 'Tous les versements sont cités par le grand livre chargé.' });
    }

    function rendreKpiPrelevements(st) {
        const tuile = (o) => `
            <div class="recup-card">
                <span class="recup-bar" style="background:${o.couleur}"></span>
                <span class="recup-taux">${o.valeur}</span>
                <span class="recup-label">${U.escapeHtml(o.label)}</span>
                <span class="recup-value">${o.detail}</span>
                <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
            </div>`;

        $('#prlv-kpi').innerHTML = [
            tuile({
                couleur: U.couleurs.paye,
                valeur: U.pourcent(st.partSansIncident, 0),
                label: 'Abonnements sans incident',
                detail: `${U.nombre(st.nbSansIncident)} sur ${U.nombre(st.nbApprenants)} apprenants`,
                sub: 'aucun prélèvement rejeté',
            }),
            tuile({
                couleur: U.couleurs.retard,
                valeur: U.jours(st.delaiMedianPremierEchec),
                label: 'Avant le premier incident',
                detail: `moyenne ${U.jours(st.delaiMoyenPremierEchec)}`,
                sub: st.rangMedianPremierEchec
                    ? `soit le ${Math.round(st.rangMedianPremierEchec)}ᵉ prélèvement en médiane`
                    : 'délai médian depuis le premier prélèvement',
            }),
            tuile({
                couleur: U.couleurs.payeRetard,
                valeur: U.pourcent(st.tauxEchecPrelevements, 1),
                label: 'Taux de rejet',
                detail: `${U.nombre(st.nbEchecsPrelevements)} rejets sur ${U.nombre(st.nbPresentes)} présentés`,
                sub: `${U.euros(st.montantEchoue)} rejetés`,
            }),
            tuile({
                couleur: U.couleurs.indigo,
                valeur: U.pourcent(st.partRattrapes, 0),
                label: 'Incidents rattrapés',
                detail: `${U.nombre(st.nbRattrapes)} sur ${U.nombre(st.nbAvecIncident)} apprenants touchés`,
                sub: 'repartis sans rejet sur leurs 3 derniers prélèvements',
            }),
            tuile({
                couleur: '#C2410C',
                valeur: U.eurosCourt(st.montantARisque),
                label: 'Montant à risque',
                detail: `${U.nombre(st.nbEnDifficulte)} apprenants en difficulté`,
                sub: 'rejets non rattrapés et prélèvements en cours',
            }),
        ].join('');
    }

    function rendreNotesPrelevements(st) {
        const el = $('#prlv-notes');
        const notes = [];
        const u = state.gcl.unite;

        if (u && !u.sur) notes.push({
            ton: 'warn',
            titre: 'Montants interprétés en centimes',
            texte: `Les montants sont tous entiers et la médiane atteint ${U.nombre(u.mediane)} : ils ont été divisés par 100. `
                + `Si c'était une erreur, les chiffres en euros sont cent fois trop petits.`,
        });

        if (!state.gcl.clients.length) notes.push({
            ton: 'danger',
            titre: "Export Customers absent",
            texte: "Les apprenants sont regroupés sur l'identifiant GoCardless, sans e-mail ni nom : "
                + "une même personne inscrite deux fois compte double.",
        });

        if (!state.gcl.abonnements.length) notes.push({
            ton: 'info',
            titre: "Export Subscriptions absent",
            texte: "Les abonnements sont déduits des prélèvements. Le nombre d'échéances prévues et "
                + "les dates de début officielles manquent.",
        });

        if (!notes.length) { el.innerHTML = ''; el.classList.add('hidden'); return; }
        el.classList.remove('hidden');
        el.innerHTML = notes.map(n => `
            <div class="note note-${n.ton}">
                <div class="note-body"><strong>${U.escapeHtml(n.titre)}</strong><span>${U.escapeHtml(n.texte)}</span></div>
            </div>`).join('');
    }

    function rendreChartSurvie() {
        const points = PR.survie(state.apprenants, 24);
        U.chart('chart-survie', {
            type: 'line',
            data: {
                labels: points.map(p => 'M+' + p.mois),
                datasets: [{
                    label: 'Apprenants sans aucun incident',
                    data: points.map(p => p.survie),
                    borderColor: U.couleurs.paye,
                    backgroundColor: 'rgba(132, 204, 22, 0.12)',
                    borderWidth: 2.5, tension: 0.25, fill: true,
                    pointRadius: 2, pointHoverRadius: 5,
                }],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { grid: { display: false }, title: { display: true, text: 'Mois depuis le premier prélèvement' } },
                    y: { grid: U.grille, min: 0, max: 100, ticks: { callback: v => v + ' %' } },
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: ctx => `${U.pourcent(ctx.parsed.y)} sans incident`,
                            afterBody: items => {
                                const p = points[items[0].dataIndex];
                                return p ? ['', `${U.nombre(p.aRisque)} apprenants encore observés`,
                                    p.evenements ? `${U.nombre(p.evenements)} premiers rejets ce mois-là` : 'aucun nouveau rejet'] : '';
                            },
                        },
                    },
                },
            },
        });
    }

    function rendreChartRang() {
        const eur = state.ui.rangUnite === 'euros';
        const rows = PR.distributionRang(state.apprenants, 12);
        // Deux couleurs, donc deux séries nommées : le rouge des trois premiers
        // rangs signalait la rupture précoce, mais rien ne le disait — une
        // couleur qui porte du sens sans légende ne se lit pas.
        const PRECOCE = 3;
        const valeur = r => (eur ? r.euros : r.nb);
        U.chart('chart-rang', {
            type: 'bar',
            data: {
                labels: rows.map(r => r.rang),
                datasets: [
                    {
                        label: `Rupture précoce — dès les ${PRECOCE} premiers prélèvements`,
                        data: rows.map((r, i) => i < PRECOCE ? valeur(r) : null),
                        backgroundColor: U.couleurs.retard, borderRadius: 3, stack: 'a',
                    },
                    {
                        label: 'Rupture plus tardive',
                        data: rows.map((r, i) => i < PRECOCE ? null : valeur(r)),
                        backgroundColor: U.couleurs.payeRetard, borderRadius: 3, stack: 'a',
                    },
                ],
            },
            options: {
                scales: {
                    x: { stacked: true, grid: { display: false }, title: { display: true, text: 'Rang du prélèvement rejeté' } },
                    y: { stacked: true, grid: U.grille, ticks: { callback: v => eur ? U.eurosCourt(v) : U.nombre(v) } },
                },
                plugins: {
                    legend: { display: true },
                    tooltip: {
                        callbacks: {
                            label: ctx => {
                                const r = rows[ctx.dataIndex];
                                return eur ? U.euros(r.euros) : `${U.nombre(r.nb)} apprenants`;
                            },
                        },
                    },
                },
            },
        });
    }


    function rendreChartEchecsMois() {
        const rows = PR.echecsParMois(state.gcl.paiements);
        if (!rows.length) { U.chart('chart-echecs-mois', videConfig('Aucun prélèvement daté')); return; }
        U.chart('chart-echecs-mois', {
            type: 'bar',
            data: {
                labels: rows.map(r => U.moisLabel(r.mois, true)),
                datasets: [
                    {
                        label: 'Encaissés', order: 2, stack: 'a',
                        data: rows.map(r => r.nb - r.nbEchecs),
                        backgroundColor: U.couleurs.paye, borderRadius: 3,
                    },
                    {
                        label: 'Rejetés', order: 2, stack: 'a',
                        data: rows.map(r => r.nbEchecs),
                        backgroundColor: U.couleurs.retard, borderRadius: 3,
                    },
                    {
                        type: 'line', label: 'Taux de rejet', yAxisID: 'y1', order: 0,
                        data: rows.map(r => r.taux),
                        borderColor: U.couleurs.accent, borderWidth: 2.5,
                        tension: 0.3, pointRadius: 2, pointHoverRadius: 5,
                    },
                ],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { stacked: true, grid: { display: false } },
                    y: { stacked: true, grid: U.grille, ticks: { callback: v => U.nombre(v) } },
                    y1: { position: 'right', min: 0, grid: { display: false }, ticks: { callback: v => v + ' %' } },
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: ctx => ctx.dataset.yAxisID === 'y1'
                                ? `Taux de rejet : ${U.pourcent(ctx.parsed.y)}`
                                : `${ctx.dataset.label} : ${U.nombre(ctx.parsed.y)}`,
                            afterBody: items => {
                                const r = rows[items[0].dataIndex];
                                return r ? ['', `${U.euros(r.eurEchecs)} rejetés sur ${U.euros(r.euros)} présentés`] : '';
                            },
                        },
                    },
                },
            },
        });
    }

    function rendreTableApprenants() {
        const q = R.norm(state.ui.prlvRecherche);
        let rows = state.apprenants.filter(a => {
            if (state.ui.prlvEtat && a.etat !== state.ui.prlvEtat) return false;
            if (q && !R.norm(a.nom + ' ' + a.email).includes(q)) return false;
            return true;
        });

        const t = state.ui.triPrlv;
        rows = rows.slice().sort((a, b) => {
            const va = a[t.key], vb = b[t.key];
            const cmp = (typeof va === 'string' || typeof vb === 'string')
                ? String(va || '').localeCompare(String(vb || ''), 'fr')
                : ((va == null ? -Infinity : va) - (vb == null ? -Infinity : vb));
            return t.sens === 'asc' ? cmp : -cmp;
        }).slice(0, 2000);

        const classeEtat = e => e === 'Sans incident' ? 'st-paye'
            : e === 'Incident rattrapé' ? 'st-paye-retard'
            : e === 'En difficulté' ? 'st-retard' : 'st-inconnu';

        const el = $('#prlv-table');
        el.innerHTML = U.table([
            { key: 'nom', label: 'Apprenant', format: (v, r) => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(r.email || v)}">${U.escapeHtml(v)}</span>${r.identifieParNom ? ' <span class="pill pill-muted" title="Sans e-mail : identifié par son nom">?</span>' : ''}` },
            { key: 'etat', label: 'État', format: v => `<span class="pill ${classeEtat(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'nbPresentes', label: 'Prélèvements', align: 'right', format: U.nombre },
            { key: 'nbEchecs', label: 'Rejets', align: 'right', format: (v) => v ? `<span class="cell-danger">${U.nombre(v)}</span>` : '—' },
            { key: 'tauxEchec', label: '% rejet', align: 'right', format: v => U.pourcent(v, 0) },
            { key: 'rangPremierEchec', label: '1er rejet au n°', align: 'right', format: v => v == null ? '—' : U.nombre(v) },
            { key: 'delaiPremierEchec', label: 'Après', align: 'right', format: v => v == null ? '—' : U.jours(v) },
            { key: 'montantEncaisse', label: 'Encaissé', align: 'right', format: v => U.euros(v) },
            { key: 'montantEchoue', label: 'Rejeté', align: 'right', format: v => v ? `<span class="cell-danger">${U.euros(v)}</span>` : '—' },
            { key: 'datePremier', label: 'Depuis', align: 'center', format: U.dateFR },
        ], rows, {
            vide: 'Aucun apprenant pour ce filtre.',
            tri: t, onSort: true, onRowClick: true,
        });
        U.bindTable(el, rows, {
            onSort: k => { t.sens = (t.key === k && t.sens === 'desc') ? 'asc' : 'desc'; t.key = k; rendrePrelevements(); },
            onRowClick: ouvrirFicheApprenant,
        });
    }

    /** Échéancier complet d'un apprenant, prélèvement par prélèvement. */
    function ouvrirFicheApprenant(a) {
        const lignes = a.echeancier.map(p => `
            <tr>
                <td>${U.dateFR(p.dateEcheance)}</td>
                <td class="ta-r">${U.euros(p.montant, true)}</td>
                <td><span class="pill ${p.statut === 'succes' ? 'st-paye' : p.statut === 'echec' ? 'st-retard' : 'st-non-echue'}">${U.escapeHtml(PR.LIBELLE_STATUT[p.statut])}</span></td>
                <td class="cell-note">${U.escapeHtml(p.motifEchec || '')}</td>
            </tr>`).join('');

        U.modal(a.nom + (a.email ? ` — ${a.email}` : ''), `
            <div class="fiche">
                <div class="fiche-head">
                    <span class="pill ${a.etat === 'Sans incident' ? 'st-paye' : a.etat === 'En difficulté' ? 'st-retard' : 'st-paye-retard'}">${U.escapeHtml(a.etat)}</span>
                    <span class="pill pill-muted">${U.nombre(a.nbPresentes)} prélèvements présentés</span>
                    ${a.nbEchecs ? `<span class="pill pill-danger">${U.nombre(a.nbEchecs)} rejets</span>` : ''}
                </div>
                <div class="fiche-grid">
                    <div class="fiche-row"><span>Encaissé</span><strong>${U.euros(a.montantEncaisse, true)}</strong></div>
                    <div class="fiche-row"><span>Rejeté</span><strong>${U.euros(a.montantEchoue, true)}</strong></div>
                    <div class="fiche-row"><span>Premier prélèvement</span><strong>${U.dateFR(a.datePremier)}</strong></div>
                    <div class="fiche-row"><span>Dernier prélèvement</span><strong>${U.dateFR(a.dateDernier)}</strong></div>
                    ${a.datePremierEchec ? `<div class="fiche-row"><span>Premier rejet</span><strong>${U.dateFR(a.datePremierEchec)} — ${U.nombre(a.rangPremierEchec)}ᵉ prélèvement</strong></div>` : ''}
                    ${a.delaiPremierEchec != null ? `<div class="fiche-row"><span>Délai avant le premier rejet</span><strong>${U.jours(a.delaiPremierEchec)}</strong></div>` : ''}
                    ${a.motifs.length ? `<div class="fiche-row"><span>Motifs</span><strong>${U.escapeHtml(a.motifs.join(', '))}</strong></div>` : ''}
                </div>
                <h4 class="fiche-soustitre">Échéancier</h4>
                <table class="data-table"><thead><tr><th>Échéance</th><th class="ta-r">Montant</th><th>Statut</th><th>Motif</th></tr></thead>
                <tbody>${lignes}</tbody></table>
            </div>`, [{ label: 'Fermer', primary: true }]);
    }

    function rendreQualitePrelevements() {
        const anomalies = PR.qualite(state.apprenants, state.gclOrphelins,
            !!(state.gcl.clients && state.gcl.clients.length));
        const el = $('#prlv-qualite');
        if (!anomalies.length) {
            el.innerHTML = '<div class="note note-ok"><div class="note-body"><strong>Rien à signaler</strong>'
                + '<span>Chaque prélèvement est rattaché à un apprenant identifié par son e-mail.</span></div></div>';
            return;
        }
        el.innerHTML = anomalies.map(a => `
            <div class="quality-item quality-${a.gravite}">
                <div class="quality-head">
                    <span class="quality-dot"></span>
                    <div class="quality-title"><strong>${U.escapeHtml(a.titre)}</strong><span>${U.nombre(a.nb)}</span></div>
                </div>
                <p class="quality-advice">${U.escapeHtml(a.conseil)}</p>
            </div>`).join('');
    }

    // ══════════════════════════════════════════════
    //  Onglet : Contrôle Sellsy
    // ══════════════════════════════════════════════

    /**
     * Confronte l'export Sellsy aux factures Monday.
     *
     * Le contrôle porte sur la totalité des factures Monday, sans les filtres de
     * la barre : une facture manquante ne peut pas être retrouvée par un filtre
     * qui, par construction, ne connaît que ce qui est déjà là.
     */
    function recalculerSellsy() {
        state.sellsyResultat = state.sellsy.lignes.length
            ? SE.rapprocher(state.sellsy.lignes, state.factures) : null;
    }

    /**
     * Sans facture Monday chargée, le rapprochement déclarerait tout l'export
     * manquant : ce n'est pas un constat, c'est l'absence de l'un des deux
     * termes de la comparaison. Le dire plutôt que d'afficher un faux contrôle.
     */
    function sellsyPretAComparer() {
        return state.factures.length > 0;
    }

    let introSellsyOrigine = null;

    function rendreSellsy() {
        const charge = !!(state.sellsyResultat && state.sellsy.lignes.length) && sellsyPretAComparer();
        $('#sellsy-vide').hidden = charge;
        $('#sellsy-contenu').hidden = !charge;
        const titre = $('#sellsy-vide h3'), intro = $('#sellsy-vide p');
        if (introSellsyOrigine == null) introSellsyOrigine = intro.innerHTML;
        if (state.sellsy.lignes.length && !sellsyPretAComparer()) {
            titre.textContent = 'Export Sellsy chargé, mais aucune facture Monday';
            intro.textContent = `${U.nombre(state.sellsy.lignes.length)} factures Sellsy sont en mémoire. `
                + `Chargez les tableaux Monday depuis l'onglet Données : sans eux, la comparaison `
                + `déclarerait tout l'export manquant.`;
        } else if (!charge) {
            titre.textContent = 'Aucun export Sellsy chargé';
            intro.innerHTML = introSellsyOrigine;
        }
        if (!charge) { $('#sellsy-badge').textContent = ''; return; }

        const res = state.sellsyResultat, st = res.stats;
        $('#sellsy-badge').textContent = `${U.nombre(st.nbSellsy)} factures Sellsy · `
            + `${U.nombre(state.factures.length)} factures Monday`
            + (state.sellsy.nomFichier ? ' · ' + state.sellsy.nomFichier : '');

        rendreKpiSellsy(st);
        rendreNotesSellsy(res);
        rendreChartSellsyMois(res);
        rendreRepartitionSellsy(res);
        rendreTableSellsy(res);
    }

    function rendreKpiSellsy(st) {
        const tuile = (o) => `
            <div class="recup-card">
                <span class="recup-bar" style="background:${o.couleur}"></span>
                <span class="recup-taux">${o.valeur}</span>
                <span class="recup-label">${U.escapeHtml(o.label)}</span>
                <span class="recup-value">${o.detail}</span>
                <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
            </div>`;

        $('#sellsy-kpi').innerHTML = [
            tuile({
                couleur: U.couleurs.paye,
                valeur: U.pourcent(st.tauxCouverture, 1),
                label: 'Factures Sellsy suivies dans Monday',
                detail: `${U.nombre(st.nbAttendues - st.nbAbsentes)} sur ${U.nombre(st.nbAttendues)}`,
                sub: 'hors brouillons, avoirs et factures annulées',
            }),
            tuile({
                couleur: U.couleurs.retard,
                valeur: U.nombre(st.nbAbsentes),
                label: 'Factures absentes de Monday',
                detail: U.euros(st.eurosAbsentes) + ' facturés',
                sub: 'émises dans Sellsy, suivies par personne',
            }),
            tuile({
                couleur: U.couleurs.accent,
                valeur: U.euros(st.eurosAbsentesDues),
                label: 'Encore à encaisser parmi les absentes',
                detail: `${U.nombre(st.nbAbsentesImpayees)} non réglées · ${U.nombre(st.nbAbsentesPayees)} déjà réglées`,
                sub: 'le montant qui échappe au recouvrement',
            }),
            tuile({
                couleur: U.couleurs.payeRetard,
                valeur: U.nombre(st.nbEcartMontant + st.nbPayeeSellsySeulement + st.nbPayeeMondaySeulement),
                label: 'Écarts sur les factures communes',
                detail: `${U.nombre(st.nbEcartMontant)} de montant · ${U.nombre(st.nbPayeeSellsySeulement + st.nbPayeeMondaySeulement)} de statut`,
                sub: 'saisies Monday à corriger',
            }),
        ].join('');
    }

    /** Ce que le contrôle ne dit pas — les angles morts, énoncés. */
    function rendreNotesSellsy(res) {
        const st = res.stats, notes = [];
        if (st.nbHorsPerimetre)
            notes.push(`${U.nombre(st.nbHorsPerimetre)} lignes de l'export sont des brouillons, avoirs ou `
                + `factures annulées : elles n'ont pas à figurer dans Monday et ne comptent pas comme manquantes.`);
        if (state.sellsy.ignorees)
            notes.push(`${U.nombre(state.sellsy.ignorees)} lignes de l'export n'ont pas de numéro de facture `
                + `exploitable et n'ont pas pu être rapprochées.`);
        if (st.nbMondaySansNumero)
            notes.push(`${U.nombre(st.nbMondaySansNumero)} factures Monday n'ont pas de numéro : elles ne peuvent `
                + `être rapprochées de rien, et peuvent correspondre à des « absentes » listées ici.`);
        if (res.bornes.min && res.bornes.max)
            notes.push(`L'export couvre du ${U.dateFR(res.bornes.min)} au ${U.dateFR(res.bornes.max)}. `
                + `Les factures Monday hors de cette période ne sont pas jugées.`);
        if (!state.sellsy.mapping.statut)
            notes.push(`Aucune colonne « statut » n'a été reconnue dans l'export : les statuts affichés sont `
                + `déduits du reste dû.`);
        const c = state.sellsyStats;
        if (c && (c.montants || c.datesFacture || c.datesService))
            notes.push(`Cet export complète Monday là où il est muet : `
                + [c.montants ? `${U.nombre(c.montants)} montants absents ou à zéro` : '',
                   c.datesFacture ? `${U.nombre(c.datesFacture)} dates de facture` : '',
                   c.datesService ? `${U.nombre(c.datesService)} dates de début ou fin de service` : '']
                    .filter(Boolean).join(', ')
                + ` ont été repris de Sellsy. Les valeurs déjà saisies dans Monday ne sont jamais remplacées.`);
        if (st.nbMontantAberrant)
            notes.push(`${U.nombre(st.nbMontantAberrant)} facture${st.nbMontantAberrant > 1 ? 's' : ''} de `
                + `l'export porte${st.nbMontantAberrant > 1 ? 'nt' : ''} un montant aberrant `
                + `(${U.escapeHtml(st.numerosMontantAberrant.join(', '))}) : au-delà de `
                + `${U.euros(SE.MONTANT_ABERRANT)}, ce n'est pas une facture de formation mais une anomalie de `
                + `Sellsy. Le montant est écarté des totaux, la facture reste comptée — c'est à corriger dans `
                + `Sellsy.`);
        if (!state.sellsy.mapping.montant)
            notes.push(`Aucune colonne de montant n'a été reconnue : l'enjeu financier des absentes ne peut pas `
                + `être chiffré.`);

        const el = $('#sellsy-notes');
        el.hidden = !notes.length;
        el.innerHTML = notes.map(n => `<p>${n}</p>`).join('');
    }

    function rendreChartSellsyMois(res) {
        const rows = SE.absentesParMois(res.absentes, state.sellsy.lignes)
            .slice(-state.ui.fenetreMois);
        if (!rows.length) { U.chart('chart-sellsy-mois', videConfig('Aucune date de facture dans l\'export')); return; }
        U.chart('chart-sellsy-mois', {
            type: 'bar',
            data: {
                labels: rows.map(r => U.moisLabel(r.mois, true)),
                datasets: [
                    {
                        label: 'Suivies dans Monday', stack: 'a',
                        data: rows.map(r => r.total - r.absentes),
                        backgroundColor: U.couleurs.paye, borderRadius: 3,
                    },
                    {
                        label: 'Absentes de Monday', stack: 'a',
                        data: rows.map(r => r.absentes),
                        backgroundColor: U.couleurs.retard, borderRadius: 3,
                    },
                ],
            },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { stacked: true, grid: { display: false } },
                    y: { stacked: true, grid: U.grille, ticks: { callback: v => U.nombre(v) } },
                },
                plugins: {
                    legend: { display: true },
                    tooltip: {
                        callbacks: {
                            afterBody: (items) => {
                                const r = rows[items[0].dataIndex];
                                return r.part == null ? '' :
                                    `${U.pourcent(r.part, 1)} du mois absentes · ${U.euros(r.euros)}`;
                            },
                        },
                    },
                },
            },
        });
    }

    /** Les absentes par statut : lesquelles sont encore à aller chercher. */
    function rendreRepartitionSellsy(res) {
        const parStatut = SE.absentesParStatut(res.absentes);
        const el = $('#sellsy-repartition');
        // Les avoirs non rapprochés ne sont pas des absentes : ils ont leur
        // vignette, et elle doit pouvoir s'afficher seule.
        const avoirs = res.avoirsNonRapproches || [];
        if (!parStatut.length && !avoirs.length) { el.innerHTML = ''; return; }
        const total = res.absentes.length;
        // Le gris de « Justifié » n'est pas un oubli : rien à y faire, donc
        // rien qui doive attirer l'œil. Les trois autres gardent leur alerte.
        const couleur = k => k === 'payee' ? U.couleurs.paye
            : k === 'partielle' ? U.couleurs.payeRetard
            : k === 'justifiee' ? U.couleurs.inconnu : U.couleurs.retard;
        state.sellsyParStatut = parStatut;
        el.innerHTML = parStatut.map(s => `
            <button class="recup-card" data-statut-sellsy="${U.escapeHtml(s.key)}"
                    title="Voir les ${U.nombre(s.nb)} factures">
                <span class="recup-bar" style="background:${couleur(s.key)}"></span>
                <span class="recup-taux">${U.nombre(s.nb)}</span>
                <span class="recup-label">Absentes — ${U.escapeHtml(s.label)}</span>
                <span class="recup-value">${U.euros(s.euros)} facturés</span>
                <span class="recup-sub">${U.pourcent(total ? s.nb / total * 100 : null, 0)} des absentes${
                    s.key === 'justifiee'
                        ? ' · ' + [...s.motifs.entries()].map(([m, n]) => U.nombre(n) + ' ' + m).join(' · ')
                        : s.key !== 'payee' ? ' · ' + U.euros(s.resteDu) + ' à encaisser' : ''}</span>
            </button>`).join('')
            // ── Les avoirs ──
            //
            // « tt les facture qui commence par AVR sont d avoir attention, il
            //   faut ajouter une vignette supplémentaire si il y en a qui ne st
            //   pas rapproché », 27/10/2026.
            //
            // La vignette ne paraît que s'il y en a. Elle ne compte pas dans
            // les absentes — un avoir n'est pas une créance — d'où le
            // pourcentage pris sur les avoirs de l'export, et non sur elles.
            + (avoirs.length ? `
            <button class="recup-card" data-avoirs="1"
                    title="Voir les ${U.nombre(avoirs.length)} avoirs">
                <span class="recup-bar" style="background:${U.couleurs.payeRetard}"></span>
                <span class="recup-taux">${U.nombre(avoirs.length)}</span>
                <span class="recup-label">Avoirs — non rapprochés</span>
                <span class="recup-value">${U.euros(res.stats.eurosAvoirsNonRapproches)} d'avoirs</span>
                <span class="recup-sub">${U.pourcent(res.stats.nbAvoirs
                        ? avoirs.length / res.stats.nbAvoirs * 100 : null, 0)} des ${U.nombre(res.stats.nbAvoirs)} avoirs · `
                + SE.avoirsParMotif(avoirs).map(m => U.nombre(m.nb) + ' ' + m.motif).join(' · ') + `</span>
            </button>` : '');

        $$('[data-avoirs]', el).forEach(b => b.addEventListener('click', () => {
            montrerLignesSellsy('Avoirs non rapprochés', avoirs);
        }));

        $$('[data-statut-sellsy]', el).forEach(b => b.addEventListener('click', () => {
            const k = b.dataset.statutSellsy;
            // « Justifié » n'est pas un statut Sellsy : c'est une règle, et les
            // factures qu'elle retient gardent leur statut d'origine.
            const lot = k === 'justifiee'
                ? res.absentes.filter(a => SE.absenceJustifiee(a))
                : res.absentes.filter(a => a.statut === k && !SE.absenceJustifiee(a));
            montrerLignesSellsy(`Absentes de Monday — ${(parStatut.find(x => x.key === k) || {}).label || k}`,
                lot);
        }));
    }

    /**
     * Les lignes Sellsy d'un lot, ouvertes depuis un compte.
     *
     * Ce ne sont pas des factures Monday : elles n'ont ni échéance calculée ni
     * fiche. Les colonnes sont donc celles de l'export — ce que Sellsy dit,
     * et rien de plus.
     */
    // LE TYPE DE FINANCEMENT SUR CHAQUE LIGNE, 05/11/2026 : « j'aimerais que
    // lorsque je fais un export des factures, j'aie aussi le type de financement
    // par facture sur la ligne », puis le 10/11/2026 sur l'export d'une liste :
    // « j'aimerais que ds l'export il y ai le type de financement ds une colonne
    // supplémentaire ».
    //
    // Pour une facture que Monday ne connaît pas, il n'y a pas d'autre source que
    // Sellsy : on lit le champ le plus explicite — le champ personnalisé qui
    // nomme le financement quand il y en a un, puis le « Type de client », puis
    // la mention d'alternance — et l'on dit « À qualifier » quand aucun ne
    // tranche. C'est précisément pourquoi la colonne est utile : elle dit à qui
    // adresser la relance.
    //
    // Une seule définition, pour le classeur du Contrôle Sellsy comme pour la
    // liste à l'écran : deux copies d'une même règle finissent par diverger.
    function financementSellsy(l) {
        const k = R.detectFinancement(l.financementPersonnalise, state.rules)
            || R.detectFinancement(l.typeClient, state.rules)
            || R.detectFinancement(l.alternanceTexte, state.rules);
        return k ? R.getRule(k, state.rules).label : 'À qualifier';
    }

    function montrerLignesSellsy(titre, lignes) {
        if (!lignes.length) { U.toast('Aucune facture dans ce lot.', 'error'); return; }
        const rows = lignes.slice().sort((a, b) => (b.montant || 0) - (a.montant || 0))
            .map(l => ({ ...l, financementSellsy: financementSellsy(l) }));
        const el = U.modal(`${titre} — ${U.nombre(rows.length)} factures · `
            + `${U.euros(X.sum(rows, l => l.montant || 0))}`,
            U.table([
                { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                { key: 'client', label: 'Client', format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                { key: 'financementSellsy', label: 'Type de financement', format: v => `<span class="pill">${U.escapeHtml(v || '—')}</span>` },
                { key: 'montant', label: 'Montant TTC', align: 'right', format: U.euros },
                { key: 'resteDu', label: 'Reste dû', align: 'right', format: v => v == null ? '—' : U.euros(v) },
                { key: 'statutLabel', label: 'Statut Sellsy', format: v => `<span class="pill">${U.escapeHtml(v || '—')}</span>` },
                { key: 'dateFacture', label: 'Date de facture', align: 'center', format: U.dateFR },
                { key: 'dateEcheance', label: 'Échéance Sellsy', align: 'center', format: U.dateFR },
            ].concat(rows.some(l => l.motifAvoir)
                // Un avoir signalé doit dire pourquoi : sans le motif, la liste
                // se lit comme un reproche sans objet.
                ? [{ key: 'motifAvoir', label: 'Pourquoi il est signalé',
                     format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` }]
                : []),
            rows.slice(0, 2000), { vide: 'Aucune ligne.' })
            + (rows.length > 2000 ? `<p class="fv-hint">2 000 premières sur ${U.nombre(rows.length)} — l'export les donne toutes.</p>` : ''),
            [{ label: 'Exporter', close: false, onClick: () => {
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(l => ({
                    'Facture': l.numero, 'Client': l.client,
                    'Type de financement': l.financementSellsy,
                    'Montant TTC': arrondi(l.montant || 0),
                    'Reste dû': l.resteDu == null ? '' : arrondi(l.resteDu),
                    'Statut Sellsy': l.statutLabel || '',
                    'Date de facture': l.dateFacture ? U.dateFR(l.dateFacture) : '',
                    'Échéance Sellsy': l.dateEcheance ? U.dateFR(l.dateEcheance) : '',
                    ...(l.motifAvoir ? { 'Pourquoi il est signalé': l.motifAvoir } : {}),
                }))), 'Sellsy');
                XLSX.writeFile(wb, `Sellsy_${String(titre).replace(/[^\w\u00C0-\u024F-]+/g, '_').slice(0, 40)}`
                    + `_${new Date().toISOString().slice(0, 10)}.xlsx`);
            } },
             { label: 'Fermer', primary: true }], { large: true });
        return el;
    }

    /**
     * Les écarts Sellsy ↔ Monday, détaillés par nature.
     *
     * « 1 548 écarts sur les factures communes, dont 1 545 de statut » ne dit
     * pas dans quel sens ils vont — et les deux sens n'ont ni la même cause ni
     * la même conséquence. Une facture encaissée dans Sellsy et encore ouverte
     * dans Monday, c'est une relance envoyée pour rien et un encours surévalué.
     * L'inverse, c'est une créance qu'on croit rentrée et que personne ne va
     * chercher. Chaque ligne s'ouvre sur ses factures.
     */
    function rendreDetailEcartsSellsy(res) {
        const el = $('#sellsy-ecarts-detail');
        if (!el) return;
        const avecEcart = (res.rapprochees || []).filter(r => r.ecartMontant != null || r.ecartStatut);
        if (!avecEcart.length) { el.innerHTML = ''; return; }

        const NATURES = [
            { key: 'payee_sellsy_seulement',
              label: 'Encaissée dans Sellsy, encore ouverte dans Monday',
              quoi: 'Le règlement n’a pas été reporté dans Monday. Votre encours est surévalué d’autant, '
                  + 'et ces factures sont relancées pour rien.',
              test: r => r.ecartStatut === 'payee_sellsy_seulement' },
            { key: 'payee_monday_seulement',
              label: 'Réglée dans Monday, impayée dans Sellsy',
              quoi: 'Monday la dit encaissée, la facturation non. Soit le règlement a été saisi par avance, '
                  + 'soit la créance est bien vivante et personne ne la relance.',
              test: r => r.ecartStatut === 'payee_monday_seulement' },
            { key: 'montant',
              label: 'Montant différent entre les deux',
              quoi: 'Sellsy fait foi sur le montant : c’est la saisie Monday qui est à corriger. '
                  + 'Un avoir passé d’un côté seulement produit le même écart.',
              test: r => r.ecartMontant != null },
        ];

        const lignes = NATURES.map(n => {
            const lot = avecEcart.filter(n.test);
            return { ...n, lot, nb: lot.length,
                     euros: X.sum(lot, r => (r.sellsy && r.sellsy.montant) || 0),
                     ecart: X.sum(lot, r => Math.abs(r.ecartMontant || 0)) };
        }).filter(n => n.nb);

        el.innerHTML = '<h4 class="qualif-col-titre">Ces écarts, dans le détail'
            + '<span class="fv-hint">chaque ligne s’ouvre sur ses factures ; le sens de l’écart '
            + 'dit ce qu’il y a à faire</span></h4>'
            + '<div class="table-wrap">' + U.table([
                { key: 'label', label: 'Nature de l’écart',
                  format: (v, r) => `<button class="lien-cellule" data-ecart="${U.escapeHtml(r.key)}">`
                      + `${U.escapeHtml(v)}</button>`
                      + `<span class="cell-mini">${U.escapeHtml(r.quoi)}</span>` },
                { key: 'nb', label: 'Factures', align: 'right', format: U.nombre },
                { key: 'euros', label: 'Montant Sellsy', align: 'right', format: U.euros },
                { key: 'ecart', label: 'Écart cumulé', align: 'right',
                  format: v => v ? U.euros(v) : '<span class="ag-zero">·</span>' },
            ], lignes, { vide: '—' }) + '</div>';

        $$('[data-ecart]', el).forEach(b => b.addEventListener('click', () => {
            const n = lignes.find(x => x.key === b.dataset.ecart);
            if (!n) return;
            montrerFacturesListe(n.label, n.lot.map(r => r.facture), n.quoi,
                { colonnesSup: [
                    { key: r => (r.__sellsy && r.__sellsy.statutLabel) || '', label: 'Statut Sellsy',
                      format: v => `<span class="pill">${U.escapeHtml(v || '—')}</span>` },
                  ],
                  onExport: () => exporterEcartsSellsy(n) });
        }));
    }

    /** Le détail d'une nature d'écart, en Excel, pour la corriger dans Monday. */
    function exporterEcartsSellsy(n) {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(n.lot.map(r => ({
            'Facture': r.sellsy.numero,
            'Client': r.sellsy.client || r.facture.client,
            'Type de financement': r.facture.financement
                ? R.getRule(r.facture.financement, state.rules).label : 'À qualifier',
            'Nature de l’écart': n.label,
            'Montant Sellsy': arrondi(r.sellsy.montant || 0),
            'Montant Monday': arrondi(r.facture.montant || 0),
            'Écart': r.ecartMontant == null ? '' : arrondi(r.ecartMontant),
            'Statut Sellsy': r.sellsy.statutLabel || '',
            'État Monday': r.facture.etat || '',
            'Tableau Monday': r.facture.board || '',
            'Groupe Monday': r.facture.groupe || '',
        }))), 'Écarts');
        XLSX.writeFile(wb, `Ecarts_Sellsy_${n.key}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    const VUES_SELLSY = {
        absentes: {
            titre: 'Factures absentes de Monday',
            aide: 'Elles existent dans Sellsy et ne sont sur aucun tableau Monday : personne ne les relance. '
                + 'Les impayées sont à créer dans le circuit ; les payées expliquent une partie des factures '
                + 'qui « manquent » au total sans rien coûter.',
        },
        ecarts: {
            titre: 'Écarts entre Sellsy et Monday',
            aide: 'La facture est bien dans Monday, mais son montant ou son statut n\'y correspond pas à Sellsy. '
                + 'Sellsy fait foi : c\'est la saisie Monday qui est à corriger. Une facture encaissée dans '
                + 'Sellsy et encore ouverte dans Monday, c\'est une relance envoyée pour rien.',
        },
        surnumeraires: {
            titre: 'Factures Monday inconnues de Sellsy',
            aide: 'Leur numéro n\'existe pas dans l\'export, sur la période qu\'il couvre : numéro mal saisi, '
                + 'ligne de test, ou facture émise par un autre outil. Seules les factures dont la date tombe '
                + 'dans la période de l\'export sont jugées.',
        },
        ignorees: {
            titre: 'Lignes Sellsy hors périmètre',
            aide: 'Brouillons, avoirs et factures annulées : ils n\'ont pas vocation à être suivis en '
                + 'recouvrement, et leur absence de Monday est normale. Listés pour vérification.',
        },
    };

    /**
     * Les lignes d'une vue, mises à plat.
     *
     * Le tri de U.table passe par le nom de la colonne : une clé calculée n'y
     * survivrait pas. Chaque vue produit donc des objets aux champs simples.
     */
    function lignesVueSellsy(res, vue) {
        if (vue === 'ecarts') return res.rapprochees
            .filter(r => r.ecartMontant != null || r.ecartStatut)
            .map(r => ({
                numero: r.sellsy.numero,
                client: r.sellsy.client || r.facture.client,
                montantSellsy: r.sellsy.montant,
                montantMonday: r.facture.montant,
                ecartMontant: r.ecartMontant,
                statutSellsy: r.sellsy.statutLabel,
                etatMonday: r.facture.etat,
                ecartStatut: r.ecartStatut,
                board: r.facture.board,
                facture: r.facture,
            }));
        if (vue === 'surnumeraires') return res.surnumeraires;
        if (vue === 'ignorees') return res.horsPerimetre;
        return res.absentes;
    }

    function colonnesVueSellsy(vue) {
        const num = { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` };
        const client = { key: 'client', label: 'Client',
            format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` };

        if (vue === 'ecarts') return [
            num, client,
            { key: 'montantSellsy', label: 'Montant Sellsy', align: 'right', format: v => v == null ? '—' : U.euros(v) },
            { key: 'montantMonday', label: 'Montant Monday', align: 'right', format: v => v == null ? '—' : U.euros(v) },
            { key: 'ecartMontant', label: 'Écart', align: 'right',
              title: 'Montant Monday moins montant Sellsy. Négatif : Monday sous-évalue la facture.',
              format: v => v == null ? '—' : `<span class="pill pill-danger">${U.euros(v)}</span>` },
            { key: 'statutSellsy', label: 'Statut Sellsy' },
            { key: 'etatMonday', label: 'État Monday', format: v => `<span class="pill ${U.etatClass(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'ecartStatut', label: 'Écart de statut', format: v =>
                v === 'payee_sellsy_seulement' ? '<span class="pill pill-danger">Encaissée dans Sellsy, ouverte dans Monday</span>'
                : v === 'payee_monday_seulement' ? '<span class="pill pill-soft">Réglée dans Monday, impayée dans Sellsy</span>'
                : '—' },
        ];
        if (vue === 'surnumeraires') return [
            num, client,
            { key: 'montant', label: 'Montant', align: 'right', format: v => U.euros(v) },
            { key: 'etat', label: 'État Monday', format: v => `<span class="pill ${U.etatClass(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'dateFacture', label: 'Date de facture', align: 'center', format: U.dateFR },
            { key: 'board', label: 'Tableau Monday', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
        ];
        return [
            num, client,
            { key: 'montant', label: 'Montant TTC', align: 'right',
              format: (v, r) => v == null ? '—' : (r.montantAberrant
                ? `<span class="pill pill-danger" title="Montant aberrant dans Sellsy : écarté des totaux">${U.euros(v)}</span>`
                : U.euros(v)) },
            { key: 'resteDu', label: 'Reste dû', align: 'right', format: v => v == null ? '—' : U.euros(v) },
            { key: 'statutLabel', label: 'Statut Sellsy', format: (v, r) => {
                const cls = r.paye ? 'pill-ok' : r.statut === 'partielle' ? 'pill-soft' : 'pill-danger';
                return `<span class="pill ${cls}" title="${U.escapeHtml(r.statutBrut || v)}">${U.escapeHtml(v)}</span>`;
            } },
            { key: 'dateFacture', label: 'Date de facture', align: 'center', format: U.dateFR },
            { key: 'dateEcheance', label: 'Échéance Sellsy', align: 'center', format: U.dateFR },
        ];
    }

    function rendreTableSellsy(res) {
        rendreDetailEcartsSellsy(res);
        const vue = state.ui.sellsyVue;
        const def = VUES_SELLSY[vue];
        $('#sellsy-titre-table').textContent = def.titre;
        $('#sellsy-aide-table').textContent = def.aide;
        $$('#seg-sellsy-vue .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.vue === vue));

        const cols = colonnesVueSellsy(vue);
        const t = state.ui.triSellsy;
        let rows = lignesVueSellsy(res, vue).slice();

        // Une absente déjà réglée n'appelle aucune action : elle explique un
        // écart de comptage, elle ne se relance pas. Mêmes remarques pour un
        // montant nul et pour un reste dû d'un euro, qui n'est qu'un arrondi.
        // La vue s'ouvre donc sur ce qu'il y a à traiter, et le bouton « Tout »
        // rend la liste entière quand on veut vérifier.
        const seg = $('#seg-sellsy-portee');
        const filtrable = vue === 'absentes';
        if (seg) {
            seg.hidden = !filtrable;
            $$('.seg-btn', seg).forEach(b =>
                b.classList.toggle('active', b.dataset.portee === state.ui.sellsyPortee));
        }
        let masquees = 0;
        const portee = state.ui.sellsyPortee;
        if (filtrable && portee !== 'tout') {
            const avant = rows.length;
            if (portee === 'traiter') {
                // Ce qu'il y a à faire : ni les réglées, ni les montants nuls,
                // ni les restes dûs d'un euro, qui ne sont que des arrondis.
                rows = rows.filter(r => !r.paye
                    && Math.abs(r.montant || 0) > 1
                    && Math.abs(r.resteDu == null ? (r.montant || 0) : r.resteDu) > 1);
            } else {
                rows = rows.filter(r => r.statut === portee);
            }
            masquees = avant - rows.length;
        }
        const noteP = $('#sellsy-note-portee');
        if (noteP) {
            noteP.innerHTML = !filtrable || !masquees ? ''
                : portee === 'traiter'
                    ? `${U.nombre(masquees)} absentes écartées de cette vue : déjà réglées, `
                      + 'montant nul, ou reste dû inférieur à un euro. « Toutes » les réaffiche.'
                    : `${U.nombre(masquees)} absentes d'un autre statut ne sont pas affichées.`;
        }
        if (cols.some(c => c.key === t.key)) {
            rows.sort((a, b) => {
                let va = a[t.key], vb = b[t.key];
                if (va instanceof Date) va = va.getTime();
                if (vb instanceof Date) vb = vb.getTime();
                let cmp;
                if (typeof va === 'string' || typeof vb === 'string')
                    cmp = String(va || '').localeCompare(String(vb || ''), 'fr');
                else cmp = (va == null ? -Infinity : va) - (vb == null ? -Infinity : vb);
                return t.sens === 'asc' ? cmp : -cmp;
            });
        }

        const pageSize = state.ui.pageSize;
        const nbPages = Math.max(1, Math.ceil(rows.length / pageSize));
        if (state.ui.sellsyPage > nbPages) state.ui.sellsyPage = nbPages;
        const debut = (state.ui.sellsyPage - 1) * pageSize;
        const page = rows.slice(debut, debut + pageSize);

        const el = $('#sellsy-table');
        el.innerHTML = U.table(cols, page, {
            tri: t, onSort: true,
            vide: 'Rien à signaler dans cette vue — c\'est la bonne nouvelle.',
        });
        U.bindTable(el, page, {
            onSort: k => {
                t.sens = (t.key === k && t.sens === 'desc') ? 'asc' : 'desc';
                t.key = k;
                state.ui.sellsyPage = 1;
                rendreTout();
            },
            // Les factures Monday ont une fiche ; les lignes Sellsy pures, non.
            onRowClick: (r) => {
                const f = r.facture || (vue === 'surnumeraires' ? r : null);
                if (f) ouvrirFiche(f);
            },
        });

        const p = $('#sellsy-pagination');
        p.innerHTML = `
            <div class="pagination-info">${U.nombre(rows.length)} lignes${resumeMontantSellsy(vue, rows)}</div>
            <div class="pagination-controls">
                <button class="btn btn-ghost btn-sm" data-page="1" ${state.ui.sellsyPage === 1 ? 'disabled' : ''}>«</button>
                <button class="btn btn-ghost btn-sm" data-page="${state.ui.sellsyPage - 1}" ${state.ui.sellsyPage === 1 ? 'disabled' : ''}>‹</button>
                <span class="pagination-page">Page ${state.ui.sellsyPage} / ${nbPages}</span>
                <button class="btn btn-ghost btn-sm" data-page="${state.ui.sellsyPage + 1}" ${state.ui.sellsyPage >= nbPages ? 'disabled' : ''}>›</button>
                <button class="btn btn-ghost btn-sm" data-page="${nbPages}" ${state.ui.sellsyPage >= nbPages ? 'disabled' : ''}>»</button>
            </div>`;
        $$('[data-page]', p).forEach(b => b.addEventListener('click', () => {
            state.ui.sellsyPage = Math.max(1, Math.min(nbPages, +b.dataset.page));
            rendreTout();
        }));
    }

    /**
     * Le total du pied de table, aligné sur celui des tuiles.
     *
     * Trois factures Sellsy portent des montants absurdes — des centaines de
     * milliards. Les tuiles les écartent déjà ; le pied de table les sommait
     * brut et affichait −461 milliards juste en dessous. Les lignes Sellsy
     * passent donc par le même filtre, les « surnuméraires » non : ce sont des
     * factures Monday, pas des lignes Sellsy.
     */
    function resumeMontantSellsy(vue, rows) {
        if (vue === 'ecarts') return '';
        const mt = vue === 'surnumeraires'
            ? X.sum(rows, r => r.montant)
            : X.sum(rows, r => (r.montantAberrant ? null : r.montant));
        return mt ? ' · ' + U.euros(mt) : '';
    }

    // ── Import ──

    /**
     * Import des exports de facturation.
     *
     * Sellsy émet les factures d'aujourd'hui ; Zoho n'en émet plus, mais les
     * factures « FA-… » qu'il a émises figurent encore au grand livre et lui
     * seul porte leurs dates de formation. Les deux exports sont donc acceptés
     * ensemble et fusionnés sur le numéro de facture : ce qui compte est la
     * facture, pas l'outil qui l'a émise.
     *
     * La fusion ne remplace jamais : le premier fichier qui renseigne un champ
     * le garde, les suivants ne comblent que les vides.
     */
    /**
     * LE RELEVÉ SELLSY DU MATIN, DÉPOSÉ À CÔTÉ DE LA PAGE.
     *
     * Chaque matin, la relève lit toute la facturation Sellsy par son API et
     * dépose donnees/sellsy.json. Il entre par la même porte qu'un export
     * déposé à la main, et seulement s'il est plus récent que le dernier
     * import : un export déposé après la relève garde la main jusqu'à la
     * suivante. Les factures Zoho (« FA-… ») d'un import précédent sont
     * gardées : le relevé Sellsy ne les porte pas.
     */
    async function chargerSellsyPublie() {
        let pub;
        try {
            const r = await fetch('donnees/sellsy.json', { cache: 'no-store' });
            if (!r.ok) return;
            pub = await r.json();
        } catch { return; }
        if (!pub || !Array.isArray(pub.rows) || !pub.rows.length || !pub.releve) return;
        const avant = state.sellsy;
        if (avant && avant.date && new Date(avant.date) >= new Date(pub.releve)) return;
        const zoho = ((avant && avant.lignes) || []).filter(l => /zoho/i.test(l.source || ''));
        const jour = new Date(pub.releve).toLocaleDateString('fr-FR');
        await importerSellsy([{ name: 'Sellsy (relevé du ' + jour + ')', rows: pub.rows }]);
        if (zoho.length && state.sellsy && state.sellsy !== avant) {
            const vues = new Set(state.sellsy.lignes.map(l => l.cle));
            const gardees = zoho.filter(l => !vues.has(l.cle));
            if (gardees.length) {
                state.sellsy.lignes.push(...gardees);
                state.sellsy.fichiers = [...(state.sellsy.fichiers || []),
                    'Zoho : ' + U.nombre(gardees.length) + ' factures gardées de l’import précédent'];
                await sauverSellsy();
                recalculer({ conserverPeriode: true });
            }
        }
    }

    async function importerSellsy(files) {
        const liste = Array.isArray(files) ? files : [files];
        if (!liste.length) return;
        try {
            const parCle = new Map();
            const journal = [], entetes = [];
            let mapping = null, ignorees = 0, lues = 0;

            for (const file of liste) {
                const rows = await lireFichier(file);
                if (!rows.length) { journal.push(`${file.name} : fichier vide`); continue; }

                const lu = SE.lireExport(rows);
                if (!lu.mapping.numero || !lu.lignes.length) {
                    journal.push(`${file.name} : aucun numéro de facture exploitable`);
                    continue;
                }
                if (!mapping) mapping = lu.mapping;
                else for (const [k, v] of Object.entries(lu.mapping)) if (!mapping[k]) mapping[k] = v;
                entetes.push(...lu.entetes.filter(h => !entetes.includes(h)));
                ignorees += lu.ignorees;
                lues += lu.lignes.length;

                for (const l of lu.lignes) {
                    const prec = parCle.get(l.cle);
                    if (!prec) { parCle.set(l.cle, { ...l, source: file.name }); continue; }
                    // Complément seulement : la première source qui renseigne
                    // un champ fait foi, les suivantes bouchent les trous.
                    for (const [k, v] of Object.entries(l)) {
                        if (v == null || v === '' ) continue;
                        if (prec[k] == null || prec[k] === '') prec[k] = v;
                    }
                }
                journal.push(`${file.name} : ${U.nombre(lu.lignes.length)} factures`);
            }

            if (!parCle.size) {
                U.toast("Aucun export exploitable. Un numéro de facture est indispensable. "
                    + journal.join(' · '), 'error', 12000);
                return;
            }

            state.sellsy = {
                lignes: [...parCle.values()], mapping: mapping || {}, entetes,
                ignorees, fichiers: journal,
                nomFichier: liste.length === 1 ? liste[0].name : `${liste.length} exports`,
                date: new Date().toISOString(),
            };
            await sauverSellsy();
            // Recalcul complet : l'export ne sert pas qu'au contrôle, il comble
            // aussi les montants et les dates manquants de Monday.
            recalculer({ conserverPeriode: true });

            const st = state.sellsyResultat ? state.sellsyResultat.stats : null;
            const c = state.sellsyStats || {};
            const complements = [
                c.montants ? `${U.nombre(c.montants)} montants` : '',
                c.datesFacture ? `${U.nombre(c.datesFacture)} dates de facture` : '',
                c.datesService ? `${U.nombre(c.datesService)} dates de formation` : '',
            ].filter(Boolean).join(', ');
            U.toast(`Facturation intégrée : ${U.nombre(state.sellsy.lignes.length)} factures `
                + `(${journal.join(' · ')})`
                + (st ? `, ${U.nombre(st.nbAbsentes)} absentes de Monday (${U.euros(st.eurosAbsentes)})` : '')
                + (complements ? `. ${complements} complétés dans Monday` : '') + '.',
                st && st.nbAbsentes ? 'error' : 'success', 11000);
        } catch (e) {
            U.toast(e.message, 'error', 9000);
        }
    }

    async function sauverSellsy() {
        try {
            await S.set(S.KEYS.sellsy, {
                ...state.sellsy,
                lignes: state.sellsy.lignes.map(l => ({
                    ...l,
                    dateFacture: l.dateFacture ? l.dateFacture.toISOString() : null,
                    dateEcheance: l.dateEcheance ? l.dateEcheance.toISOString() : null,
                    dateDebutService: l.dateDebutService ? l.dateDebutService.toISOString() : null,
                    dateFinService: l.dateFinService ? l.dateFinService.toISOString() : null,
                })),
            });
        } catch (e) { console.warn('[Recouvrement] Sauvegarde Sellsy impossible', e); }
    }

    /**
     * Importe un fichier de dossiers du financeur — Filiz, Transition Pro, OPCO.
     *
     * Il n'apporte que des dates de formation, et seulement là où Monday n'en a
     * pas. Aucune échéance n'en sort : vos règles font seules autorité.
     */
    async function importerDossiers(files) {
        const liste = Array.isArray(files) ? files : [files];
        if (!liste.length) return;
        try {
            const toutes = [];
            const journal = [], colonnes = [];
            let mapping = null, ignorees = 0;

            for (const file of liste) {
                const rows = await lireFichier(file, { toutesFeuilles: true });
                if (!rows.length) { journal.push(`${file.name} : fichier vide`); continue; }
                const lu = I.lireDossiers(rows);
                if (!lu.lignes.length) {
                    journal.push(`${file.name} : ni numéro de dossier ni dates de formation `
                        + `exploitables (colonnes lues : ${lu.colonnes.slice(0, 8).join(', ')})`);
                    continue;
                }
                if (!mapping) mapping = lu.mapping;
                else for (const [k, v] of Object.entries(lu.mapping)) if (!mapping[k]) mapping[k] = v;
                colonnes.push(...lu.colonnes.filter(h => !colonnes.includes(h)));
                ignorees += lu.ignorees;
                toutes.push(...lu.lignes);
            }

            if (!toutes.length) {
                U.toast('Aucun dossier exploitable. Il faut un numéro de dossier (ou de facture) '
                    + 'et au moins une date de formation. ' + journal.join(' · '), 'error', 14000);
                return;
            }

            state.dossiers = {
                lignes: toutes, mapping: mapping || {}, colonnes, ignorees, fichiers: journal,
                nomFichier: liste.length === 1 ? liste[0].name : `${liste.length} fichiers`,
                date: new Date().toISOString(),
            };
            await sauverDossiers();
            recalculer({ conserverPeriode: true });

            const st = state.dossiersStats || {};
            U.toast(`Dossiers intégrés : ${U.nombre(toutes.length)} lignes lues, `
                + `${U.nombre(st.rapprochees || 0)} factures rapprochées `
                + `(${U.nombre(st.parNumero || 0)} par numéro de facture, `
                + `${U.nombre(st.parDossier || 0)} par numéro de dossier, `
                + `${U.nombre(st.parPersonne || 0)} par nom d'apprenant) — `
                + `${U.nombre(st.debuts || 0)} dates de début et ${U.nombre(st.fins || 0)} de fin `
                + `de formation ajoutées.`, 'success', 12000);
            rendreDonnees();
        } catch (e) {
            console.error(e);
            U.toast('Import des dossiers impossible : ' + e.message, 'error');
        }
    }

    async function sauverDossiers() {
        try {
            await S.set(S.KEYS.dossiers, {
                ...state.dossiers,
                lignes: state.dossiers.lignes.map(l => ({
                    ...l,
                    dateDebutFormation: l.dateDebutFormation ? l.dateDebutFormation.toISOString() : null,
                    dateFinFormation: l.dateFinFormation ? l.dateFinFormation.toISOString() : null,
                })),
            });
        } catch (e) { console.warn('[Recouvrement] Sauvegarde des dossiers impossible', e); }
    }

    function revivreDossiers(o) {
        if (!o || !o.lignes) return null;
        return {
            ...o,
            lignes: o.lignes.map(l => ({
                ...l,
                dateDebutFormation: l.dateDebutFormation ? R.parseDate(l.dateDebutFormation) : null,
                dateFinFormation: l.dateFinFormation ? R.parseDate(l.dateFinFormation) : null,
            })),
        };
    }

    function revivreSellsy(o) {
        if (!o || !o.lignes) return null;
        return {
            ...o,
            lignes: o.lignes.map(l => ({
                ...l,
                dateFacture: l.dateFacture ? R.parseDate(l.dateFacture) : null,
                dateEcheance: l.dateEcheance ? R.parseDate(l.dateEcheance) : null,
                dateDebutService: l.dateDebutService ? R.parseDate(l.dateDebutService) : null,
                dateFinService: l.dateFinService ? R.parseDate(l.dateFinService) : null,
            })),
        };
    }

    /** Export Excel du contrôle : une feuille par nature d'écart. */
    function exporterSellsy() {
        const res = state.sellsyResultat;
        if (!res) return;
        const wb = XLSX.utils.book_new();
        const st = res.stats;

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
            { Indicateur: 'Factures dans l\'export Sellsy', Valeur: st.nbSellsy },
            { Indicateur: 'Dont attendues dans Monday', Valeur: st.nbAttendues },
            { Indicateur: 'Absentes de Monday', Valeur: st.nbAbsentes },
            { Indicateur: 'Montant des absentes', Valeur: st.eurosAbsentes },
            { Indicateur: 'Reste à encaisser sur les absentes', Valeur: st.eurosAbsentesDues },
            { Indicateur: 'Absentes non réglées', Valeur: st.nbAbsentesImpayees },
            { Indicateur: 'Absentes déjà réglées', Valeur: st.nbAbsentesPayees },
            { Indicateur: 'Taux de couverture', Valeur: st.tauxCouverture },
            { Indicateur: 'Écarts de montant', Valeur: st.nbEcartMontant },
            { Indicateur: 'Encaissées dans Sellsy, ouvertes dans Monday', Valeur: st.nbPayeeSellsySeulement },
            { Indicateur: 'Réglées dans Monday, impayées dans Sellsy', Valeur: st.nbPayeeMondaySeulement },
            { Indicateur: 'Factures Monday inconnues de Sellsy', Valeur: st.nbSurnumeraires },
            { Indicateur: 'Factures Monday sans numéro', Valeur: st.nbMondaySansNumero },
            { Indicateur: 'Fichier', Valeur: state.sellsy.nomFichier || '' },
            { Indicateur: 'Version de l\'application', Valeur: VERSION + ' — ' + VERSION_DATE },
        ]), 'Synthèse');

        const ligneSellsy = l => ({
            'Numéro': l.numero, 'Client': l.client,
            'Type de financement': financementSellsy(l),
            'Montant TTC': l.montant, 'Reste dû': l.resteDu,
            'Statut Sellsy': l.statutLabel, 'Statut brut': l.statutBrut,
            'Date de facture': l.dateFacture ? U.dateFR(l.dateFacture) : '',
            'Échéance Sellsy': l.dateEcheance ? U.dateFR(l.dateEcheance) : '',
        });
        XLSX.utils.book_append_sheet(wb,
            XLSX.utils.json_to_sheet(res.absentes.map(ligneSellsy)), 'Absentes de Monday');

        // LES ABSENTES QU'IL FAUT VRAIMENT ALLER CHERCHER.
        //
        // « j'aimerais un onglet avec les absente impayé et partiellement payé
        // (sans les justifié et les payées) — j'aimerais qu'il y ait une
        // colonne supplémentaire avec le type de financement », 28/10/2026.
        //
        // L'onglet précédent les porte TOUTES : celles dont l'absence est
        // justifiée — les 0 et 1 €, DST Germany, Datascientest Spain — et
        // celles que Sellsy donne déjà encaissées. Ni les unes ni les autres ne
        // se relancent. Ce qui reste est la liste de travail : ce qui manque à
        // Monday ET reste dû.
        //
        // Le dispositif se lit sur l'export Sellsy lui-même, dans l'ordre de ce
        // qui est le plus explicite : le champ personnalisé qui nomme le
        // financement quand il y en a un, puis le « Type de client », puis la
        // mention d'alternance. Aucune de ces factures n'étant dans Monday, il
        // n'y a pas d'autre source — et c'est précisément pourquoi la colonne
        // est utile : elle dit à qui adresser la relance.
        const A_RELANCER = new Set(['impayee', 'partielle']);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            res.absentes
                .filter(l => A_RELANCER.has(l.statut) && !SE.absenceJustifiee(l))
                .sort((a, b) => (b.resteDu || 0) - (a.resteDu || 0))
                .map(ligneSellsy)), 'Absentes à relancer');

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            res.rapprochees.filter(r => r.ecartMontant != null || r.ecartStatut).map(r => ({
                'Numéro': r.sellsy.numero, 'Client': r.sellsy.client || r.facture.client,
                'Type de financement': r.facture.financement
                    ? R.getRule(r.facture.financement, state.rules).label : 'À qualifier',
                'Montant Sellsy': r.sellsy.montant, 'Montant Monday': r.facture.montant,
                'Écart': r.ecartMontant,
                'Statut Sellsy': r.sellsy.statutLabel, 'État Monday': r.facture.etat,
                'Écart de statut': r.ecartStatut === 'payee_sellsy_seulement'
                    ? 'Encaissée dans Sellsy, ouverte dans Monday'
                    : r.ecartStatut === 'payee_monday_seulement'
                        ? 'Réglée dans Monday, impayée dans Sellsy' : '',
                'Tableau Monday': r.facture.board,
            }))), 'Écarts');

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            res.surnumeraires.map(f => ({
                'Numéro': f.numero, 'Client': f.client, 'Montant': f.montant,
                'Type de financement': f.financement
                    ? R.getRule(f.financement, state.rules).label : 'À qualifier',
                'État Monday': f.etat, 'Tableau Monday': f.board, 'Groupe': f.groupe,
                'Date de facture': f.dateFacture ? U.dateFR(f.dateFacture) : '',
            }))), 'Inconnues de Sellsy');

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            SE.absentesParMois(res.absentes, state.sellsy.lignes).map(r => ({
                'Mois': r.mois, 'Factures Sellsy': r.total, 'Absentes': r.absentes,
                'Part absentes': r.part, 'Montant absent': r.euros,
            }))), 'Absentes par mois');

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            SE.absentesParClient(res.absentes, 200).map(r => ({
                'Client': r.client, 'Factures absentes': r.nb, 'Montant': r.euros,
            }))), 'Absentes par client');

        XLSX.writeFile(wb, `Controle_Sellsy_Monday_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    // ══════════════════════════════════════════════
    //  Onglet : Data Quality
    // ══════════════════════════════════════════════

    /**
     * Anomalies de récupération, distinctes des anomalies de contenu : elles
     * portent sur ce qui n'est pas arrivé jusqu'à l'application. Une facture
     * absente ne se voit nulle part ailleurs — c'est précisément le danger.
     */
    function anomaliesImport() {
        const out = [];
        const monday = state.boards.filter(b => !String(b.id).startsWith('file:'));

        // Tableaux dont le chargement a échoué
        const enEchec = monday.filter(b => b.actif && b.erreurChargement);
        if (enEchec.length) out.push({
            code: 'IMPORT_ECHEC', unite: 'tableau', gravite: 'haute',
            titre: 'Tableaux dont le chargement a échoué',
            nb: enEchec.length, euros: 0,
            conseil: "Aucune facture de ces tableaux n'est présente dans les indicateurs. "
                + 'Relancez « Charger les tableaux cochés » dans l\'onglet Données.',
            detail: enEchec.map(b => `${b.name} — ${b.erreurChargement}`),
        });

        // Écart entre ce que Monday annonce et ce qui est arrivé
        const partiels = monday
            .filter(b => b.actif && !b.erreurChargement && b.itemsCount != null
                && b.charge != null && b.charge < b.itemsCount)
            .map(b => ({ nom: b.name, manquantes: b.itemsCount - b.charge, attendues: b.itemsCount }));
        if (partiels.length) out.push({
            code: 'IMPORT_PARTIEL', gravite: 'haute',
            titre: "Factures annoncées par Monday mais non importées",
            nb: partiels.reduce((n, p) => n + p.manquantes, 0), euros: 0,
            conseil: 'Chargement incomplet : relancez le chargement. Si l\'écart persiste, '
                + 'il peut s\'agir d\'éléments supprimés ou de sous-éléments non repris.',
            detail: partiels.map(p => `${p.nom} — ${U.nombre(p.manquantes)} manquantes sur ${U.nombre(p.attendues)}`),
        });

        // Champs essentiels vides ou non reconnus, tableau par tableau.
        //
        // C'est la cause la plus fréquente de chiffres à zéro : la colonne
        // existe dans Monday, elle est renseignée, mais l'application ne l'a pas
        // reconnue sous ce nom. Sans ce contrôle, l'erreur ne se voit qu'à
        // l'arrivée, sous la forme d'un financement entier à 0 € ou de factures
        // sans échéance calculable.
        const ESSENTIELS = [
            { champ: 'montant', nom: 'Montant', effet: 'ces factures pèsent 0 € dans tous les montants' },
            { champ: 'dateFacture', nom: 'Date de facture', effet: "l'échéance ne peut pas être calculée" },
            { champ: 'dateFinFormation', nom: 'Fin de formation', effet: "l'échéance ne peut pas être calculée" },
        ];
        const trous = [];
        for (const b of monday) {
            if (!b.actif || b.role === 'ignore' || b.role === 'technique' || !b.charge) continue;
            for (const e of ESSENTIELS) {
                // Réclamer une date de formation là où elle n'a pas de sens,
                // c'est crier au loup. Le tableau des factures payées suit des
                // règlements, pas des échéances : ses factures sont soldées, il
                // n'y a plus rien à dater. Le tampon est un sas d'attente, où
                // aucune relance n'est faite. Le montant, lui, compte partout.
                if (e.champ !== 'montant' && (b.role === 'payees' || b.role === 'tampon')) continue;
                const c = (b.couverture || {})[e.champ];
                if (!c) continue;                       // tableau chargé avant cette mesure
                // Les colonnes de ce tableau qui pourraient convenir : sans
                // elles, « aucune colonne reconnue » ne dit pas quoi faire.
                const candidates = (b.columns || [])
                    .filter(col => I.FIELD_BY_NAME && !Object.values(b.mapping || {}).includes(col.id))
                    .map(col => col.title)
                    .filter(t => {
                        const n = R.norm(t || '');
                        return e.champ === 'montant' ? /montant|total|prix|cout|tarif|somme/.test(n)
                            : e.champ === 'dateFacture' ? /date|facture|emission/.test(n)
                            : /fin|date|formation|service|session|sortie/.test(n);
                    })
                    .slice(0, 4);
                // Une colonne au bon nom peut avoir été écartée sur ses
                // valeurs — vide, ou ne contenant pas de dates. Le dire épargne
                // une longue recherche : « Fin de service » figurait parmi les
                // pistes alors qu'elle avait été essayée et refusée, et rien
                // n'indiquait pourquoi.
                const refus = (b.rejetsMapping || [])
                    .filter(r => r.champ === e.champ)
                    .map(r => `« ${r.colonne} » écartée : ${r.raison}`);
                const piste = refus.length
                    ? ` — ${refus.join(' ; ')}`
                      + (candidates.length ? `. Autres pistes : ${candidates.join(', ')}` : '')
                    : candidates.length
                        ? ` — à associer peut-être à : ${candidates.join(', ')}`
                        : ' — aucune colonne de ce tableau n’y ressemble';
                if (!c.colId) trous.push({ b, e, txt: 'aucune colonne reconnue' + piste, nb: b.charge });
                else if (c.taux < 50) trous.push({ b, e, txt: `renseignée sur ${Math.round(c.taux)} % des lignes`, nb: b.charge });
            }
        }
        if (trous.length) out.push({
            code: 'CHAMP_ESSENTIEL', unite: 'tableau', gravite: 'haute',
            titre: 'Colonnes essentielles non reconnues',
            nb: trous.length, euros: 0,
            conseil: 'La colonne existe peut-être dans Monday sous un autre nom. '
                + 'Ouvrez « Correspondance des colonnes » dans l\'onglet Données, choisissez le tableau '
                + 'concerné et associez la bonne colonne, puis rechargez ce tableau.',
            detail: trous.map(t => `${t.b.name} — ${t.e.nom} : ${t.txt} (${t.e.effet})`),
        });

        // Colonnes miroir vidées par la requête simplifiée : une colonne au bon
        // nom paraît alors vide, et se fait écarter pour cette raison.
        const miroirs = monday.filter(b => b.miroirsIgnores);
        if (miroirs.length) out.push({
            code: 'MIROIRS_IGNORES', unite: 'tableau', gravite: 'moyenne',
            titre: 'Colonnes miroir et formule non lues sur ces tableaux',
            nb: miroirs.length, euros: 0,
            conseil: 'Monday a refusé la requête complète sur ces tableaux : leurs colonnes miroir '
                + '(celles qui reprennent une valeur d’un autre tableau) et leurs colonnes formule '
                + 'reviennent vides. Une colonne au bon nom y paraît entièrement vide et se fait '
                + 'écarter. Si une date ou un montant vous manque sur ces tableaux, recopiez la '
                + 'valeur dans une colonne ordinaire de Monday, puis rechargez le tableau.',
            detail: miroirs.map(b => `${b.name} — requête simplifiée, miroirs et formules non lus`),
        });

        // Pagination interrompue : le tableau contient plus de lignes que
        // l'application n'a pu en recevoir en une fois.
        const tronques = monday.filter(b => b.tronque);
        if (tronques.length) out.push({
            code: 'BOARD_TRONQUE', unite: 'tableau', gravite: 'haute',
            titre: 'Tableaux trop grands : toutes les lignes n’ont pas été reçues',
            nb: tronques.length, euros: 0,
            conseil: 'La récupération s’arrête à 50 000 éléments par tableau pour ne pas bloquer '
                + 'l’application. Chargez ce tableau seul, ou découpez-le dans Monday : tant qu’il '
                + 'est tronqué, tous les montants qui en dépendent sont sous-estimés.',
            detail: tronques.map(b => `${b.name} — ${U.nombre(b.charge || 0)} lignes reçues sur `
                + `${U.nombre(b.itemsCount || 0)} annoncées`),
        });

        // Tableaux cochés mais jamais chargés
        const jamais = monday.filter(b => b.actif && b.role !== 'ignore' && b.charge == null);
        if (jamais.length) out.push({
            code: 'IMPORT_JAMAIS', unite: 'tableau', gravite: 'moyenne',
            titre: 'Tableaux cochés mais jamais chargés',
            nb: jamais.length, euros: 0,
            conseil: 'Cliquez sur « Charger les tableaux cochés » dans l\'onglet Données.',
            detail: jamais.map(b => b.name),
        });

        // Lignes importées mais vides de toute information exploitable
        const creuses = state.factures.filter(f =>
            f.montant == null && !f.dateFacture && !f.dateFinFormation
            && !f.dateEcheanceSource && !f.cle);
        if (creuses.length) out.push({
            code: 'LIGNE_CREUSE', gravite: 'moyenne',
            titre: 'Lignes importées sans aucune donnée exploitable',
            nb: creuses.length, euros: 0, items: creuses,
            conseil: 'Ni numéro, ni montant, ni date : ces lignes gonflent les compteurs sans rien '
                + 'apporter. Souvent des lignes de séparation ou des brouillons dans Monday.',
        });

        // Répartition des motifs de règlement. Quand tout le portefeuille bascule
        // en « payée », un motif écrase les autres et désigne la colonne fautive.
        const payees = state.factures.filter(f => f.paye);
        if (payees.length) {
            const parMotif = new Map();
            for (const f of payees) parMotif.set(f.motifPaye || 'Motif inconnu',
                (parMotif.get(f.motifPaye || 'Motif inconnu') || 0) + 1);
            // Les trois critères sont toujours listés, même à zéro : savoir
            // qu'un critère existe et n'a rien conclu est une information —
            // « Lettrée dans le grand livre » à zéro dit que le grand livre
            // n'apporte rien de plus que le tableau des factures payées, ou
            // qu'aucun numéro ne se rapproche.
            const CRITERES = ['Présente dans le tableau des factures payées',
                              'Lettrée dans le grand livre',
                              'Groupe de comptabilité — règlement à rapprocher'];
            for (const c of CRITERES) if (!parMotif.has(c)) parMotif.set(c, 0);
            const lignes = [...parMotif.entries()].sort((a, b) => b[1] - a[1]);
            const part = payees.length / Math.max(1, state.factures.length);

            out.push({
                code: 'MOTIF_PAYE',
                gravite: part > 0.95 ? 'haute' : 'basse',
                unite: 'facture',
                titre: part > 0.95
                    ? `Quasiment tout le portefeuille est considéré comme réglé (${U.pourcent(part * 100, 0)})`
                    : 'Pourquoi les factures sont considérées comme réglées',
                nb: payees.length, euros: 0,
                conseil: part > 0.95
                    ? "Un tel taux est rarement réel. Le motif majoritaire ci-dessus désigne la colonne "
                      + "en cause : si c'est « Date de contrôle paiement » ou « Statut Monday », vérifiez "
                      + "dans l'onglet Données que cette colonne est bien celle que vous croyez."
                    : "Récapitulatif des critères ayant conclu au règlement, du plus fréquent au moins fréquent.",
                detail: lignes.map(([m, n]) => n
                    ? `${m} — ${U.nombre(n)} factures`
                    : `${m} — aucune facture retenue par ce critère`
                      + (/grand livre/i.test(m) && !state.grandLivre.length
                          ? ' (aucun grand livre chargé)' : '')),
            });
        }

        return out;
    }

    function rendreQualite(data) {
        // Le contrôle qualité doit voir ce que le portefeuille écarte : les
        // annulées par avoir en sortent partout ailleurs, mais c'est ici qu'on
        // vient vérifier qu'elles sont bien annulées. Les autres filtres — la
        // période, le périmètre — s'appliquent quand même.
        const annulees = X.filtrer(state.factures, {
            ...state.filtres, etats: new Set(['Annulée par avoir']),
            masquerTechnique: state.options.masquerTechnique,
        });
        const population = annulees.length ? data.concat(annulees) : data;
        // Le seuil des Réglages descend jusqu'à l'anomalie « plus de N mois »,
        // sans quoi elle annoncerait son propre an là où la bad debt en
        // annonce un autre.
        const anomalies = [...anomaliesImport(), ...X.qualite(population, seuilBadDebt())];
        const score = X.scoreQualite(population, anomalies.filter(a => a.items));
        const couleur = score >= 85 ? 'var(--green)' : score >= 65 ? 'var(--amber)' : 'var(--red)';

        $('#quality-score').innerHTML = `
            <div class="score-ring" style="--score:${score};--score-color:${couleur}">
                <span class="score-value">${score}</span>
                <span class="score-label">/ 100</span>
            </div>
            <div class="score-text">
                <h3>Fiabilité des indicateurs</h3>
                <p>${U.nombre(data.length)} factures analysées · ${anomalies.length} type${anomalies.length > 1 ? 's' : ''} d'anomalie détecté${anomalies.length > 1 ? 's' : ''}.</p>
                <p class="fv-hint">Chaque anomalie renvoie vers les factures concernées. Corriger dans Monday puis actualiser.</p>
            </div>`;

        const el = $('#quality-list');
        if (!anomalies.length) {
            el.innerHTML = '<div class="note note-ok"><div class="note-body"><strong>Aucune anomalie détectée</strong><span>Les dates, montants et types de financement sont exploitables sur l\'ensemble du périmètre.</span></div></div>';
            return;
        }

        el.innerHTML = anomalies.map((a, i) => `
            <div class="quality-item quality-${a.gravite}">
                <div class="quality-head">
                    <span class="quality-dot"></span>
                    <div class="quality-title">
                        <strong>${U.escapeHtml(a.titre)}</strong>
                        <span>${U.nombre(a.nb)} ${a.unite || 'facture'}${a.nb > 1 ? 's' : ''}${a.euros ? ' · ' + U.euros(a.euros) : ''}</span>
                    </div>
                    ${a.items ? `<button class="btn btn-ghost btn-sm" data-q="${i}">Voir les factures</button>` : ''}
                </div>
                ${a.detail ? `<ul class="quality-detail">${a.detail.map(d => `<li>${U.escapeHtml(d)}</li>`).join('')}</ul>` : ''}
                <p class="quality-advice">${U.escapeHtml(a.conseil)}</p>
            </div>`).join('');

        $$('[data-q]', el).forEach(b => b.addEventListener('click', () => {
            const a = anomalies[+b.dataset.q];
            if (!a.items) return;
            const rows = a.items.slice(0, 2000);
            U.modal(a.titre + ` — ${U.nombre(a.nb)} factures`, U.table([
                { key: 'numero', label: 'Facture' },
                { key: 'client', label: 'Client' },
                { key: 'board', label: 'Tableau' },
                { key: 'montant', label: 'Montant', align: 'right', format: v => U.euros(v) },
                { key: 'dateFacture', label: 'Date facture', align: 'center', format: U.dateFR },
                // Sans la date de règlement, « paiement antérieur à la facture »
                // s'affirme sans se montrer : c'est elle qu'on vient vérifier.
                { key: 'datePaiementEffective', label: 'Date de paiement', align: 'center',
                  format: (v, r) => v
                      ? `${U.dateFR(v)}${r.delaiPaiement != null && r.delaiPaiement < 0
                            ? `<span class="cell-mini cell-danger">${U.jours(-r.delaiPaiement)} avant la facture</span>` : ''}`
                      : '<span class="ag-zero">·</span>' },
                { key: 'dateDebutFormation', label: 'Début de formation', align: 'center', format: U.dateFR },
                { key: 'dateFinFormation', label: 'Fin de formation', align: 'center', format: U.dateFR },
                { key: 'dateEcheance', label: 'Échéance', align: 'center', format: U.dateFR },
                { key: 'etat', label: 'État', format: v => `<span class="pill ${U.etatClass(v)}">${U.escapeHtml(v)}</span>` },
            ], rows, { vide: '—' })
            + (a.nb > 2000 ? `<p class="fv-hint">Affichage limité aux 2 000 premières lignes sur ${U.nombre(a.nb)}.</p>` : ''),
            [
                { label: 'Exporter cette liste', onClick: () => exporterListe(a.items, a.titre) },
                { label: 'Fermer', primary: true },
            ]);
        }));
    }

    // ══════════════════════════════════════════════
    //  Onglet : Données
    // ══════════════════════════════════════════════

    async function rendreDonnees() {
        rendreChaineTraitement();
        // Le découpage par tableau Monday a quitté le tableau de bord : il dit
        // où la facture se trouve, pas ce qu'elle est. Sa place est ici, avec
        // les tableaux et leur inventaire.
        rendreParTableau(X.parTableau(facturesFiltrees()));
        rendreExclusions();
        rendreTableBoards();
        rendreSelectMapping();
        rendreTableMapping();
        rendreHistoriqueImports();
        rendreDossiersResume();
        rendreInfoStockage();

        const st = $('#settings-monday-status');
        if (state.compte) {
            st.className = 'connect-status ok';
            st.textContent = `Connecté : ${state.compte.name} — compte ${state.compte.account ? state.compte.account.name : ''}`;
        }
    }

    /**
     * Chaîne de traitement, de la ligne Monday à la facture comptée.
     *
     * Le total affiché sur le tableau de bord est inférieur au nombre de lignes
     * de Monday, pour deux raisons légitimes — les groupes de service écartés et
     * les doublons fusionnés. Sans ce détail, l'écart passe pour une perte de
     * données.
     */
    function rendreChaineTraitement() {
        const el = $('#chaine-traitement');
        if (!el) return;

        const ignorees = state.nbLignesIgnorees || 0;
        const brutes = state.brutes.length;
        const consolidees = state.factures.length;
        const fusionnees = Math.max(0, brutes - ignorees - consolidees);
        const ecartees = state.factures.filter(f => f.role === 'technique' || f.groupeTechnique).length;
        const analysees = consolidees - ecartees;

        // Les doublons attendus — tableau des factures payées, groupes
        // d'archive — se distinguent de ceux entre tableaux opérationnels, qui
        // signalent une facture à ranger dans Monday. Le total reste le même,
        // la lecture change : seule la seconde ligne appelle une correction.
        const dblOp = X.sum(state.factures, f => f.doublonsRetiresOp || 0);
        const dblPay = X.sum(state.factures, f => f.doublonsRetiresPayees || 0);
        const dblAttendus = Math.max(0, fusionnees - dblOp - dblPay);
        const nbFacturesDblOp = state.factures.filter(f => f.doublonOperationnel).length;
        const nbFacturesDblPay = state.factures.filter(f => f.doublonPayees).length;

        const ligne = (o) => `
            <div class="chaine-ligne${o.fort ? ' chaine-fort' : ''}${o.retrait ? ' chaine-retrait' : ''}${o.action ? ' chaine-cliquable' : ''}"${o.action ? ` data-chaine="${o.action}"` : ''}>
                <span class="chaine-signe">${o.signe || ''}</span>
                <span class="chaine-label">${U.escapeHtml(o.label)}</span>
                <span class="chaine-nb${o.danger ? ' cell-danger' : ''}">${U.nombre(o.nb)}</span>
                <span class="chaine-note">${U.escapeHtml(o.note || '')}</span>
            </div>`;

        el.innerHTML =
            ligne({ label: 'Lignes récupérées depuis Monday et des fichiers', nb: brutes, fort: true,
                    note: 'à comparer au nombre d\'éléments affiché dans Monday' })
            + ligne({ signe: '−', retrait: true, label: 'Doublons attendus', nb: dblAttendus, action: 'doublons',
                      note: 'tableau des factures payées et groupes de service : le circuit fonctionne ainsi' })
            + ligne({ signe: '−', retrait: true, label: 'Doublons entre tableaux opérationnels',
                      nb: dblOp, action: 'doublons-op', danger: dblOp > 0,
                      note: dblOp
                          ? `${U.nombre(nbFacturesDblOp)} factures présentes sur deux tableaux opérationnels à la fois — cliquez pour les voir`
                          : 'aucune facture présente sur deux tableaux opérationnels à la fois' })
            + ligne({ signe: '−', retrait: true, label: 'Doublons dans les factures payées',
                      nb: dblPay, action: 'doublons-payees', danger: dblPay > 0,
                      note: dblPay
                          ? `${U.nombre(nbFacturesDblPay)} factures saisies plusieurs fois dans « 0.1. ALL - Factures payées » — cliquez pour les voir`
                          : 'aucune facture saisie deux fois dans le tableau des factures payées' })
            + ligne({ signe: '−', retrait: true, label: 'Groupes et tableaux de service',
                      nb: ecartees + ignorees, action: 'ecartees',
                      danger: brutes > 0 && (ecartees + ignorees) > brutes * 0.4,
                      note: (ignorees
                          ? `technique, archive, corbeille — dont ${U.nombre(ignorees)} lignes de tableaux de sous-éléments, qui ne sont pas des factures`
                          : 'technique, archive, corbeille')
                          + ' — cliquez pour voir de quels groupes il s\'agit' })
            + ligne({ signe: '=', label: 'Factures analysées', nb: analysees, fort: true,
                      note: 'ce que comptent les indicateurs, avant filtres de période et de source' })
            + ligneSellsyComplement();
    }

    /**
     * Le détail de ce qui est écarté comme « groupe de service ».
     *
     * Sur le tableau de recouvrement réel, trois groupes nommés « 1.2.9.
     * Technique — Service ADV / Archive / Tampon » portent 85 % des lignes.
     * Les écarter est juste quand les tableaux ADV et Tampon sont chargés — ces
     * factures y sont, à leur vraie étape. Ce ne l'est plus du tout quand ils ne
     * le sont pas : les factures disparaissent alors purement et simplement.
     * Le détail par groupe permet d'en juger, plutôt que de subir un total.
     */
    function montrerEcartees() {
        const ignorees = state.brutes.filter(f => f.role === 'ignore');
        const service = state.brutes.filter(f =>
            f.role !== 'ignore' && (f.role === 'technique' || R.estGroupeTechnique(f.groupe)));

        const parGroupe = new Map();
        for (const f of service.concat(ignorees)) {
            const cle = (f.board || '—') + ' › ' + (f.groupe || '(sans groupe)');
            let g = parGroupe.get(cle);
            if (!g) { g = { cle, board: f.board, groupe: f.groupe || '(sans groupe)', nb: 0,
                            euros: 0, motif: f.role === 'ignore' ? 'Tableau de sous-éléments'
                                : f.role === 'technique' ? 'Tableau technique' : 'Groupe de service' }; parGroupe.set(cle, g); }
            g.nb++; g.euros += f.montant || 0;
        }
        const rows = [...parGroupe.values()].sort((a, b) => b.nb - a.nb);

        // Une facture écartée ici mais présente ailleurs n'est pas perdue :
        // c'est la question qui compte, et elle a une réponse chiffrée.
        // Bâtie sur les factures qui SURVIVENT à l'écartement : la construire
        // sur state.factures entier y remettait les techniques elles-mêmes,
        // « perdues » était vide par construction et le message rassurant
        // s'affichait toujours, y compris quand les tableaux ADV et Tampon
        // n'étaient pas chargés — le cas précis qu'il est censé détecter.
        const cles = new Set(state.factures
            .filter(f => f.role !== 'technique' && !f.groupeTechnique)
            .map(f => f.cle).filter(Boolean));
        const perdues = service.filter(f => {
            const k = I.factureKey(f.numero);
            return k && !cles.has(k);
        });

        // La ligne de la chaîne compte des factures consolidées, ce tableau
        // des lignes brutes : les deux nombres diffèrent légitimement dès
        // qu'une même facture figure sur deux tableaux. Autant les donner tous
        // les deux plutôt que de laisser l'écart sans explication.
        const nbFactures = new Set(service.concat(ignorees)
            .map(f => I.factureKey(f.numero)).filter(Boolean)).size;

        U.modal(`Groupes et tableaux écartés — ${U.nombre(service.length + ignorees.length)} lignes`,
            `<p>Ces ${U.nombre(service.length + ignorees.length)} lignes brutes portent
             ${U.nombre(nbFactures)} numéros de facture distincts : c'est ce second nombre,
             une fois consolidé, que retranche la ligne « Groupes et tableaux de service ».
             Ces lignes sont retirées avant tout calcul. Un groupe d'archive, oui — mais
             « Technique — Service ADV » ou « Technique — Tampon » contiennent des factures bien
             vivantes, simplement garées là en attendant d'être traitées ailleurs. Les écarter est
             juste <strong>si le tableau qui les porte vraiment est chargé</strong> ; sinon elles
             disparaissent de tous les chiffres.</p>
             ${perdues.length
                ? `<p class="cell-danger"><strong>${U.nombre(perdues.length)} de ces factures
                   n'existent nulle part ailleurs dans les données chargées</strong>
                   (${U.euros(X.sum(perdues, f => f.montant))}) : pour celles-là, l'écartement est
                   une perte sèche. Chargez les tableaux ADV et Tampon pour les retrouver.</p>`
                : `<p>Bonne nouvelle : <strong>toutes ces factures existent aussi sur un autre
                   tableau chargé</strong>. Aucune n'est perdue — elles sont comptées une seule
                   fois, à leur vraie étape.</p>`}
             ${U.table([
                { key: 'groupe', label: 'Groupe' },
                { key: 'board', label: 'Tableau' },
                { key: 'motif', label: 'Motif' },
                { key: 'nb', label: 'Lignes', align: 'right', format: U.nombre },
                { key: 'euros', label: 'Montant', align: 'right', format: U.euros },
             ], rows, { vide: 'Aucun groupe écarté.' })}`,
            [{ label: 'Fermer', primary: true }]);
    }

    /**
     * Ce que l'export Sellsy a comblé dans Monday.
     *
     * La chaîne dit d'où viennent les factures ; cette ligne dit ce qui, dans
     * ces factures, ne venait pas de Monday. Sans elle, un montant apparu de
     * nulle part serait incompréhensible.
     */
    function ligneSellsyComplement() {
        const c = state.sellsyStats;
        if (!c || !c.rapprochees) return '';
        const details = [
            c.montants ? `${U.nombre(c.montants)} montants absents ou à zéro` : '',
            c.datesFacture ? `${U.nombre(c.datesFacture)} dates de facture` : '',
            c.datesService ? `${U.nombre(c.datesService)} dates de service` : '',
        ].filter(Boolean).join(', ');
        // Le nombre de valeurs complétées n'est pas un nombre de factures : mis
        // dans la colonne des comptes, sous « factures analysées », il se lisait
        // comme un ajout au total. Il reste hors de la chaîne.
        return `
            <div class="chaine-ligne chaine-retrait chaine-aparte">
                <span class="chaine-signe"></span>
                <span class="chaine-label">Complétées par la facturation</span>
                <span class="chaine-nb">${U.nombre(c.rapprochees)}</span>
                <span class="chaine-note">factures retrouvées dans Sellsy ou Zoho${
                    details ? ' — ' + U.escapeHtml(details) + ' y ont été repris'
                            : ''}. Ces valeurs complètent des factures déjà comptées : elles n'en ajoutent aucune.</span>
            </div>`;
    }

    /**
     * Détail des doublons fusionnés.
     *
     * Quand le total analysé est plus bas que le nombre de lignes de Monday, la
     * question est toujours la même : est-ce que ce sont de vrais doublons ? Le
     * chiffre seul ne permet pas d'en juger — il faut voir les numéros et les
     * tableaux d'où ils viennent, pour aller vérifier dans Monday.
     */
    const FAMILLES_DOUBLON = {
        attendus: {
            titre: 'Doublons attendus',
            garde: f => f.doublon && !f.doublonOperationnel && !f.doublonPayees,
            vide: "<p>Aucune facture n'apparaît sur plusieurs tableaux.</p>",
            colonnes: f => f.presenceTableaux || [],
            compte: f => (f.presenceTableaux || []).length,
            enTete: 'Vue sur',
        },
        op: {
            titre: 'Doublons entre tableaux opérationnels',
            garde: f => f.doublonOperationnel,
            vide: "<p>Aucune facture n'est présente sur deux tableaux opérationnels à la fois. "
                + 'Le circuit Tampon → ADV → Recouvrement déplace bien les factures au lieu de les dupliquer.</p>',
            colonnes: f => f.boardsOperationnels || [],
            compte: f => f.nbLignesOperationnelles || 0,
            enTete: 'Tableaux opérationnels',
        },
        payees: {
            titre: 'Doublons dans les factures payées',
            garde: f => f.doublonPayees,
            vide: "<p>Aucune facture n'est saisie deux fois dans « 0.1. ALL - Factures payées ».</p>",
            colonnes: f => f.groupesPayees || [],
            compte: f => f.nbLignesPayees || 0,
            enTete: 'Groupes du tableau des payées',
        },
    };

    function montrerDoublons(famille) {
        const fam = FAMILLES_DOUBLON[famille] || FAMILLES_DOUBLON.attendus;
        // Les trois listes s'excluent, comme les trois lignes de la chaîne.
        const doublons = state.factures.filter(fam.garde);
        if (!doublons.length) { U.modal(fam.titre, fam.vide); return; }

        const lignes = doublons.map(f => ({
            numero: f.numero || '—',
            client: f.client || '—',
            montant: f.montant,
            // Le nombre de lignes qui fait le doublon, propre à la famille :
            // deux lignes du même tableau n'apparaîtraient pas dans un décompte
            // de tableaux distincts.
            nb: fam.compte(f),
            tableaux: fam.colonnes(f).join(' + '),
        })).sort((a, b) => b.nb - a.nb || String(a.numero).localeCompare(String(b.numero)));

        const retirees = X.sum(lignes, l => l.nb - 1);

        const intros = {
            op: `Ces ${U.nombre(doublons.length)} factures portent le même numéro sur
                 <strong>deux tableaux opérationnels à la fois</strong>. Le circuit
                 Tampon → ADV → Recouvrement déplace une facture, il ne la duplique pas :
                 chacune de ces lignes est à ranger dans Monday, en supprimant l'exemplaire
                 resté sur le tableau qu'elle a quitté.`,
            payees: `Ces ${U.nombre(doublons.length)} factures sont saisies
                 <strong>plusieurs fois dans « 0.1. ALL - Factures payées »</strong>, le plus
                 souvent dans deux groupes différents. Une facture n'a qu'un règlement :
                 c'est un doublon de saisie, à supprimer dans Monday. Tant qu'il subsiste, le
                 nombre de factures réglées par groupe est surévalué, et l'origine retenue
                 pour la facture — le groupe d'où elle venait — est ambiguë.`,
            attendus: `Ces ${U.nombre(doublons.length)} factures portent le même numéro sur plusieurs
                 tableaux : elles sont comptées une seule fois, ce qui retire
                 ${U.nombre(retirees)} lignes du total. C'est le fonctionnement attendu —
                 une facture présente à la fois sur son tableau opérationnel et sur
                 « 0.1. ALL - Factures payées », ou rangée dans un groupe d'archive.
                 Si un numéro ci-dessous désigne en réalité deux factures différentes,
                 dites-le : la règle de rapprochement doit alors être revue.`,
        };
        const suffixe = famille === 'attendus' ? ''
            : " L'application n'en compte qu'une, les indicateurs ne sont donc pas faussés — mais Monday, lui, l'est.";

        U.modal(`${fam.titre} — ${U.nombre(doublons.length)} factures`,
            `<p class="fv-hint">${intros[famille] || intros.attendus}${suffixe}</p>
            <div class="table-scroll" style="max-height:52vh">` + U.table([
                { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v)}</span>` },
                { key: 'client', label: 'Client', format: v => `<span class="cell-clip" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span>` },
                { key: 'montant', label: 'Montant', align: 'right', format: v => v != null ? U.euros(v) : '—' },
                { key: 'nb', label: 'Lignes', align: 'right', format: U.nombre },
                { key: 'tableaux', label: fam.enTete },
            ], lignes, { vide: '—' }) + '</div>');

    }

    /**
     * Détail de ce que l'exclusion écarte. Retirer plusieurs milliers de lignes
     * des indicateurs sans le dire serait aussi trompeur que de les compter.
     */
    function rendreExclusions() {
        const el = $('#exclusions-info');
        if (!el) return;

        const ecartees = state.factures.filter(f => f.role === 'technique' || f.groupeTechnique);
        if (!ecartees.length) {
            el.innerHTML = '<span class="fv-hint">Aucun groupe ni tableau de service détecté.</span>';
            return;
        }

        const parOrigine = new Map();
        for (const f of ecartees) {
            const cle = f.groupeTechnique ? `${f.board} › ${f.groupe}` : `${f.board} (tableau technique)`;
            parOrigine.set(cle, (parOrigine.get(cle) || 0) + 1);
        }
        const lignes = [...parOrigine.entries()].sort((a, b) => b[1] - a[1]);

        el.innerHTML = `
            <span class="fv-hint">${U.nombre(ecartees.length)} factures écartées des indicateurs :</span>
            <ul class="exclusions-liste">
                ${lignes.map(([nom, n]) =>
                    `<li><span>${U.escapeHtml(nom)}</span><strong>${U.nombre(n)}</strong></li>`).join('')}
            </ul>`;
    }

    function rendreTableBoards() {
        const el = $('#boards-table');
        if (!state.boards.length) {
            el.innerHTML = '<p class="fv-hint">Aucun tableau. Connectez-vous à Monday puis cliquez sur « Rafraîchir la liste », ou importez des exports de fichiers.</p>';
            return;
        }

        const roles = Object.keys(R.ROLE_LABELS);

        // Inventaire par tableau, calculé sur TOUTES les factures et non sur
        // la vue filtrée : c'est ce qui permet de comprendre où elles passent.
        const parBoard = new Map();
        const du = k => {
            let d = parBoard.get(k);
            if (!d) {
                d = { retenues: 0, ecartees: 0, sansEcheance: 0, enRetard: 0, payees: 0,
                      nonEchues: 0, ailleurs: 0, ailleursOu: new Map(), ailleursItems: [],
                      retenuesItems: [] };
                parBoard.set(k, d);
            }
            return d;
        };
        for (const f of state.factures) {
            const k = f.board || '—';
            const d = du(k);
            if (f.role === 'technique' || f.groupeTechnique) { d.ecartees++; continue; }
            d.retenues++; d.retenuesItems.push(f);
            if (f.etat === 'Échéance inconnue') d.sansEcheance++;
            else if (f.etat === 'En retard') d.enRetard++;
            else if (f.etat === 'Non échue') d.nonEchues++;
            else d.payees++;

            // Une facture vue sur plusieurs tableaux n'est comptée qu'une fois,
            // sur le tableau le plus avancé du circuit — celui des factures
            // payées d'abord, puis le recouvrement, puis l'ADV, puis le tampon.
            // Les autres tableaux ne l'ont pas perdue : elle y est, mais elle
            // est analysée ailleurs. Sans cette colonne, l'ADV affichait « 1
            // analysée » sur 3 569 chargées et cela ressemblait à une perte.
            for (const autre of (f.presenceTableaux || [])) {
                if (autre === k) continue;
                const a = du(autre);
                a.ailleurs++;
                a.ailleursItems.push(f);
                a.ailleursOu.set(k, (a.ailleursOu.get(k) || 0) + 1);
            }
        }

        const vide = { retenues: 0, ecartees: 0, sansEcheance: 0, enRetard: 0, payees: 0,
                       nonEchues: 0, ailleurs: 0, ailleursOu: new Map(), ailleursItems: [],
                       retenuesItems: [] };
        const rows = state.boards.map(b => {
            const r = { ...b, ...(parBoard.get(b.name) || vide) };
            r.chargeLe = b.chargeLe || null;
            r.actif = b.actif !== false;

            // Un tableau dont aucune ligne n'est arrivée n'a pas « perdu » ses
            // factures : il n'a pas été chargé. Les confondre affichait la
            // totalité d'un tableau en rouge — 6 471 factures « manquantes »
            // sur le tableau des factures payées — alors qu'il suffisait de le
            // charger. Les trois cas sont distingués.
            const aDesLignes = !!parBoard.get(b.name) || (b.charge || 0) > 0;
            r.nonCharge = !aDesLignes;
            r.manquantes = (!aDesLignes || b.itemsCount == null || b.charge == null)
                ? null : Math.max(0, b.itemsCount - b.charge);
            r.conserve = !!b.conserve;
            return r;
        });
        // Ce qu'il faut voir sans faire défiler le tableau vers la droite :
        // combien de factures n'ont pas d'échéance calculable, et où les
        // trouver. La colonne existe, mais elle est la dernière d'un tableau
        // de douze colonnes — autant dire qu'elle n'existe pas.
        const resume = $('#boards-resume');
        if (resume) {
            const sans = state.factures.filter(f => !f.dateEcheance
                && !(f.role === 'technique' || f.groupeTechnique));
            const euros = X.sum(sans, f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0));
            const analysees = state.factures.filter(f => !(f.role === 'technique' || f.groupeTechnique)).length;
            resume.innerHTML = sans.length
                ? `<div class="note note-warn">
                       <div class="note-body">
                           <strong>${U.nombre(sans.length)} factures sans échéance calculable</strong>
                           <span>${U.euros(euros)} — ${U.pourcent(analysees ? sans.length / analysees * 100 : 0)}
                           des ${U.nombre(analysees)} factures analysées. Elles ne sont ni en retard ni
                           non échues : elles sortent de tous les taux.${
                               // Vos règles font autorité : une date saisie dans Monday
                               // ne les remplace pas. Mais il faut savoir ce que cela
                               // laisse de côté, sans quoi le choix ne se juge pas.
                               (() => {
                                   const avecMonday = sans.filter(f => f.dateEcheanceSource);
                                   if (!avecMonday.length) return '';
                                   return ` Parmi elles, ${U.nombre(avecMonday.length)} portent une date`
                                       + ` d'échéance dans Monday (${U.euros(X.sum(avecMonday, f =>
                                           (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0)))})`
                                       + ` : elle n'est pas reprise, parce qu'elle ne sort d'aucune de vos`
                                       + ` règles. Compléter les dates de formation les fera rentrer.`;
                               })()
                           }</span>
                       </div>
                       <button class="btn btn-ghost btn-sm" id="btn-sans-echeance-tout">Voir lesquelles</button>
                   </div>`
                : `<div class="note note-ok"><div class="note-body">
                       <strong>Toutes les factures ont une échéance calculable.</strong>
                       <span>${U.nombre(analysees)} factures analysées.</span>
                   </div></div>`;
            const bt = $('#btn-sans-echeance-tout');
            if (bt) bt.addEventListener('click', () => montrerSansEcheance(null));
        }

        el.innerHTML = U.table([
            {
                key: 'actif', label: '', align: 'center', width: '40px', sortable: false,
                format: (v, r) => `<input type="checkbox" class="board-actif" data-id="${U.escapeHtml(r.id)}" ${v ? 'checked' : ''}>`,
            },
            { key: 'name', label: 'Tableau',
              format: (v, r) => U.escapeHtml(v)
                  + (r.conserve
                      ? '<span class="cell-mini cell-danger">factures conservées du chargement précédent</span>'
                      : '') },
            {
                key: 'id', label: '', align: 'center', width: '34px', sortable: false,
                title: 'Recharger ce seul tableau depuis Monday',
                // Un tableau venu d'un fichier n'a rien à recharger depuis Monday.
                format: (v, r) => String(v).startsWith('file:') ? ''
                    : `<button class="lien-cellule board-refresh" data-id="${U.escapeHtml(String(v))}"`
                      + ` title="Recharger « ${U.escapeHtml(r.name)} » depuis Monday, sans toucher aux autres">⟳</button>`,
            },
            {
                key: 'role', label: 'Rôle', sortable: false,
                format: (v, r) => `<select class="input input-sm board-role" data-id="${U.escapeHtml(r.id)}">`
                    + roles.map(k => `<option value="${k}"${k === v ? ' selected' : ''}>${U.escapeHtml(R.ROLE_LABELS[k])}</option>`).join('')
                    + '</select>',
            },
            // « Les nouvelles factures remontent-elles ? » — la réponse est
            // ici, tableau par tableau. Un tableau décoché n'est jamais
            // rechargé, un tableau en échec garde ses factures d'avant : dans
            // les deux cas ses nouveautés manquent, et seule la date le dit.
            { key: 'chargeLe', label: 'Chargé le', align: 'center',
              title: "Dernière lecture de ce tableau depuis Monday. Un tableau plus ancien "
                   + "que les autres n'a pas vu les factures créées depuis.",
              format: (v, r) => {
                  if (!r.actif) return '<span class="pill pill-muted" title="Tableau décoché : il n’est jamais rechargé">décoché</span>';
                  if (!v) return '<span class="ag-zero">jamais</span>';
                  const d = new Date(v);
                  const jours = Math.floor((Date.now() - d.getTime()) / 86400000);
                  const txt = jours <= 0 ? "aujourd'hui" : jours === 1 ? 'hier' : `il y a ${U.jours(jours)}`;
                  return (jours >= 2 ? `<span class="cell-danger">${txt}</span>` : txt)
                      + `<span class="cell-mini">${U.dateFR(d)}</span>`;
              } },
            { key: 'itemsCount', label: 'Sur Monday', align: 'right', format: v => v == null ? '—' : U.nombre(v),
              title: "Nombre d'éléments annoncé par Monday" },
            { key: 'charge', label: 'Chargées', align: 'right',
              title: 'Factures effectivement récupérées',
              format: (v, r) => r.nonCharge
                  ? '<span class="pill pill-muted" title="Ce tableau n\'a pas été chargé dans cette session">non chargé</span>'
                  : (v == null ? '—' : U.nombre(v)) },
            { key: 'manquantes', label: 'Manquantes', align: 'right',
              title: "Annoncées par Monday mais jamais récupérées — la seule perte réelle. "
                  + "Un tableau non chargé n'est pas compté ici.",
              format: (v, r) => r.nonCharge ? '—' : (v
                  ? `<button class="lien-cellule cell-danger" data-manquantes="${U.escapeHtml(r.name)}">${U.nombre(v)}</button>`
                  : '0') },
            { key: 'ecartees', label: 'Écartées', align: 'right', format: v => v ? U.nombre(v) : '—',
              title: 'Groupes de service : archives, technique, corbeille' },
            { key: 'retenues', label: 'Analysées ici', align: 'right',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-lot="ici" data-board="${U.escapeHtml(r.name)}"><strong>${U.nombre(v)}</strong></button>`
                  : '<strong>0</strong>',
              title: 'Factures rattachées à ce tableau dans les indicateurs. '
                   + 'Une facture vue sur plusieurs tableaux n’est comptée qu’une fois, '
                   + 'sur le plus avancé du circuit.' },
            { key: 'ailleurs', label: 'Analysées ailleurs', align: 'right',
              title: 'Présentes sur ce tableau, mais comptées sur un autre : '
                   + 'le circuit fait passer une même facture par plusieurs tableaux, '
                   + 'et elle ne doit être comptée qu’une fois.',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-lot="ailleurs" data-board="${U.escapeHtml(r.name)}">`
                    + `${U.nombre(v)}</button><span class="cell-mini">${U.escapeHtml(
                        [...r.ailleursOu.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
                            .map(([nom, n]) => `${U.nombre(n)} sur ${nom}`).join(' · '))}</span>`
                  : '<span class="ag-zero">·</span>' },
            { key: 'sansEcheance', label: 'Sans échéance', align: 'right',
              title: "Échéance non calculable : ces factures sortent de tous les taux. Cliquez pour savoir pourquoi.",
              format: (v, r) => v
                  ? `<button class="lien-cellule cell-danger" data-sans-echeance="${U.escapeHtml(r.name)}">${U.nombre(v)}</button>`
                  : '—' },
            { key: 'enRetard', label: 'En retard', align: 'right', format: v => v ? U.nombre(v) : '—' },
            { key: 'nonEchues', label: 'Non échues', align: 'right', format: v => v ? U.nombre(v) : '—' },
            { key: 'payees', label: 'Payées', align: 'right', format: v => v ? U.nombre(v) : '—' },
        ], rows, { vide: '—', total: {
            name: 'Total',
            charge: U.nombre(X.sum(rows, r => r.charge || 0)),
            manquantes: U.nombre(X.sum(rows, r => r.manquantes || 0)),
            ecartees: U.nombre(X.sum(rows, r => r.ecartees)),
            retenues: U.nombre(X.sum(rows, r => r.retenues)),
            ailleurs: U.nombre(X.sum(rows, r => r.ailleurs)),
            sansEcheance: U.nombre(X.sum(rows, r => r.sansEcheance)),
            enRetard: U.nombre(X.sum(rows, r => r.enRetard)),
            nonEchues: U.nombre(X.sum(rows, r => r.nonEchues)),
            payees: U.nombre(X.sum(rows, r => r.payees)),
        } });

        // Les deux comptes s'ouvrent : c'est la seule façon de vérifier où
        // sont passées les factures d'un tableau, cas par cas.
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-lot]');
            if (!b) return;
            const d = parBoard.get(b.dataset.board);
            if (!d) return;
            const ici = b.dataset.lot === 'ici';
            montrerFacturesListe(
                `${b.dataset.board} — ${ici ? 'analysées ici' : 'analysées ailleurs'}`,
                ici ? d.retenuesItems : d.ailleursItems,
                ici
                    ? 'Factures de ce tableau, comptées sur ce tableau.'
                    : 'Factures présentes sur ce tableau mais comptées sur un autre — '
                      + 'la colonne « Comptée sur » dit lequel.',
                { colonnesSup: ici ? [] : [
                    { key: 'board', label: 'Comptée sur',
                      format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                  ],
                  onExport: rows => exporterFacturesSimple(rows,
                      b.dataset.board + (ici ? '_ici' : '_ailleurs')) });
        });

        $$('.board-refresh', el).forEach(b => b.addEventListener('click', () => {
            rechargerUnSeulBoard(b.dataset.id);
        }));
        $$('.board-actif', el).forEach(c => c.addEventListener('change', () => {
            const b = state.boards.find(x => String(x.id) === c.dataset.id);
            if (b) { b.actif = c.checked; sauverBoards(); }
        }));
        $$('.board-role', el).forEach(s => s.addEventListener('change', () => {
            const b = state.boards.find(x => String(x.id) === s.dataset.id);
            if (!b) return;
            b.role = s.value;
            const meta = ROLE_META[b.role] || {};
            b.perimetre = meta.perimetre || 'Inconnu';
            b.source = meta.source || null;
            sauverBoards();
            rendreTableBoards();
        }));

        rendreBoardsGroupes();
    }

    /**
     * L'inventaire groupe par groupe, le seul endroit où se voit une
     * récupération incomplète.
     *
     * Monday affiche « 907 Factures » en tête de chaque groupe replié. Le
     * tableau ci-dessus ne donne que le total d'un tableau : un groupe entier
     * jamais récupéré — « 0.1.5. Factures payées B2C », par exemple — s'y noyait
     * dans les milliers de lignes du tableau des factures payées. Ligne par
     * ligne, l'écart se lit.
     */
    function rendreBoardsGroupes() {
        const el = $('#boards-groupes');
        if (!el) return;
        if (!state.brutes.length) {
            el.innerHTML = '<p class="fv-hint">Chargez des tableaux pour voir le détail par groupe.</p>';
            return;
        }

        const CLE = (board, groupe) => (board || '—') + ' › ' + (groupe || '(sans groupe)');
        const par = new Map();
        const du = (board, groupe) => {
            const k = CLE(board, groupe);
            let d = par.get(k);
            if (!d) {
                d = { board: board || '—', groupe: groupe || '(sans groupe)', cle: k,
                      charge: 0, ecartees: 0, ici: 0, ailleurs: 0, sansEcheance: 0,
                      enRetard: 0, nonEchues: 0, payees: 0, iciItems: [], ailleursItems: [],
                      lots: { sansEcheance: [], enRetard: [], nonEchues: [], payees: [] } };
                par.set(k, d);
            }
            return d;
        };

        // Les lignes brutes disent ce qui est entré : c'est ce nombre que
        // Monday affiche en tête du groupe.
        for (const b of state.brutes) {
            if (b.role === 'ignore') continue;
            du(b.board, b.groupe).charge++;
        }

        // Les factures consolidées disent ce qu'il en reste, et où elles sont
        // comptées. Une facture vue dans trois groupes n'est analysée que dans
        // un seul ; les deux autres la voient « ailleurs ».
        for (const f of state.factures) {
            const ici = du(f.board, f.groupe);
            if (f.role === 'technique' || f.groupeTechnique) { ici.ecartees++; }
            else {
                ici.ici++; ici.iciItems.push(f);
                const lot = f.etat === 'Échéance inconnue' ? 'sansEcheance'
                    : f.etat === 'En retard' ? 'enRetard'
                    : f.etat === 'Non échue' ? 'nonEchues' : 'payees';
                ici[lot]++; ici.lots[lot].push(f);
            }
            for (const autre of (f.presenceGroupes || [])) {
                if (autre === ici.cle) continue;
                const sep = autre.indexOf(' › ');
                const d = du(autre.slice(0, sep), autre.slice(sep + 3));
                d.ailleurs++; d.ailleursItems.push(f);
            }
        }

        const rows = [...par.values()].sort((a, b) =>
            a.board.localeCompare(b.board) || b.charge - a.charge);

        el.innerHTML = U.table([
            { key: 'board', label: 'Tableau',
              format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'groupe', label: 'Groupe',
              format: v => `<span class="cell-clip cell-clip-lg" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span>` },
            { key: 'charge', label: 'Chargées', align: 'right',
              title: 'Lignes récupérées pour ce groupe — à comparer au nombre affiché par Monday en tête du groupe',
              format: v => U.nombre(v) },
            { key: 'ecartees', label: 'Écartées', align: 'right',
              title: 'Groupe de service : archive, technique, corbeille',
              format: v => v ? U.nombre(v) : '—' },
            { key: 'ici', label: 'Analysées ici', align: 'right',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-grp="ici" data-cle="${U.escapeHtml(r.cle)}"><strong>${U.nombre(v)}</strong></button>`
                  : '<strong>0</strong>' },
            { key: 'ailleurs', label: 'Analysées ailleurs', align: 'right',
              title: 'Présentes dans ce groupe, comptées dans un autre — le circuit déplace les factures',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-grp="ailleurs" data-cle="${U.escapeHtml(r.cle)}">${U.nombre(v)}</button>`
                  : '<span class="ag-zero">·</span>' },
            // Chaque nombre ouvre ses factures : un compte qui ne se vérifie
            // pas ne sert à rien.
            { key: 'sansEcheance', label: 'Sans échéance', align: 'right',
              format: (v, r) => v
                  ? `<button class="lien-cellule cell-danger" data-grp="sansEcheance" data-cle="${U.escapeHtml(r.cle)}">${U.nombre(v)}</button>`
                  : '—' },
            { key: 'enRetard', label: 'En retard', align: 'right',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-grp="enRetard" data-cle="${U.escapeHtml(r.cle)}">${U.nombre(v)}</button>`
                  : '—' },
            { key: 'nonEchues', label: 'Non échues', align: 'right',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-grp="nonEchues" data-cle="${U.escapeHtml(r.cle)}">${U.nombre(v)}</button>`
                  : '—' },
            { key: 'payees', label: 'Payées', align: 'right',
              format: (v, r) => v
                  ? `<button class="lien-cellule" data-grp="payees" data-cle="${U.escapeHtml(r.cle)}">${U.nombre(v)}</button>`
                  : '—' },
        ], rows, { vide: 'Aucun groupe.', total: {
            board: 'Total', groupe: `${U.nombre(rows.length)} groupes`,
            charge: U.nombre(X.sum(rows, r => r.charge)),
            ecartees: U.nombre(X.sum(rows, r => r.ecartees)),
            ici: U.nombre(X.sum(rows, r => r.ici)),
            ailleurs: U.nombre(X.sum(rows, r => r.ailleurs)),
            sansEcheance: U.nombre(X.sum(rows, r => r.sansEcheance)),
            enRetard: U.nombre(X.sum(rows, r => r.enRetard)),
            nonEchues: U.nombre(X.sum(rows, r => r.nonEchues)),
            payees: U.nombre(X.sum(rows, r => r.payees)),
        } });

        const LIBELLES = { ici: 'analysées ici', ailleurs: 'analysées ailleurs',
                           sansEcheance: 'sans échéance calculable', enRetard: 'en retard',
                           nonEchues: 'non échues', payees: 'réglées' };
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-grp]');
            if (!b) return;
            const d = par.get(b.dataset.cle);
            if (!d) return;
            const quoi = b.dataset.grp;
            const ailleurs = quoi === 'ailleurs';
            const items = ailleurs ? d.ailleursItems
                : quoi === 'ici' ? d.iciItems
                : (d.lots[quoi] || []);
            montrerFacturesListe(
                `${d.board} › ${d.groupe} — ${LIBELLES[quoi] || quoi}`,
                items,
                ailleurs
                    ? 'Factures présentes dans ce groupe mais comptées ailleurs — '
                      + 'la colonne « Comptée sur » dit où.'
                    : 'Factures rattachées à ce groupe dans tous les indicateurs.',
                { colonnesSup: ailleurs ? [
                    { key: 'board', label: 'Comptée sur',
                      format: (v, r) => `<span class="cell-clip" title="${U.escapeHtml((v || '') + ' › ' + (r.groupe || ''))}">${U.escapeHtml(v || '—')}</span>` },
                  ] : [
                    { key: 'etat', label: 'État',
                      format: v => `<span class="pill ${U.etatClass(v)}">${U.escapeHtml(v || '—')}</span>` },
                  ],
                  onExport: rows2 => exporterFacturesSimple(rows2, d.board + '_' + d.groupe) });
        });
    }

    const ROLE_META = {
        payees:       { perimetre: 'Tous',      source: 'payees' },
        tampon:       { perimetre: 'Corporate', source: 'adv' },
        adv:          { perimetre: 'Corporate', source: 'adv' },
        recouvrement: { perimetre: 'Corporate', source: 'recouvrement' },
        opco:         { perimetre: 'Corporate', source: 'opco' },
        b2c:          { perimetre: 'B2C',       source: 'b2c' },
        technique:    { perimetre: 'Tous',      source: 'technique' },
        ignore:       { perimetre: 'Inconnu',   source: null },
    };

    function rendreSelectMapping() {
        const sel = $('#mapping-board-select');
        const avecCols = state.boards.filter(b => b.columns && b.columns.length);
        sel.innerHTML = avecCols.length
            ? avecCols.map(b => `<option value="${U.escapeHtml(String(b.id))}">${U.escapeHtml(b.name)}</option>`).join('')
            : '<option value="">Aucun tableau chargé</option>';
        if (state.ui.mappingBoardId && avecCols.some(b => String(b.id) === state.ui.mappingBoardId)) {
            sel.value = state.ui.mappingBoardId;
        } else if (avecCols.length) {
            state.ui.mappingBoardId = String(avecCols[0].id);
            sel.value = state.ui.mappingBoardId;
        }
    }

    function rendreTableMapping() {
        const el = $('#mapping-table');
        const board = state.boards.find(b => String(b.id) === state.ui.mappingBoardId);
        if (!board || !board.columns) {
            el.innerHTML = '<p class="fv-hint">Chargez un tableau pour ajuster la correspondance de ses colonnes.</p>';
            return;
        }
        const mapping = board.mapping || {};

        // Les champs qui font tourner le calcul passent en tête : c'est là que
        // se joue un montant à zéro ou une échéance introuvable.
        const ESSENTIELS = ['numero', 'montant', 'dateFacture', 'dateFinFormation', 'dateDebutFormation', 'financement', 'typeClient'];
        const defs = I.FIELD_DEFS.slice().sort((a, b2) => {
            const ia = ESSENTIELS.indexOf(a.field), ib = ESSENTIELS.indexOf(b2.field);
            return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        });

        const couv = board.couverture || {};

        // Les valeurs brutes conservées à l'import servent à juger des colonnes
        // candidates, sans repasser par Monday.
        const brutesBoard = state.brutes.filter(f => String(f.boardId) === String(board.id) && f.__brut);
        const valeursDe = colId => brutesBoard.slice(0, 300).map(f => f.__brut[colId] || '');

        const rows = defs.map(def => {
            const c = couv[def.field];
            const essentiel = ESSENTIELS.includes(def.field);
            const taux = mapping[def.field] ? (c ? c.taux : null) : null;
            // On ne propose que là où c'est utile : champ essentiel non pourvu,
            // ou pourvu par une colonne presque vide.
            const aBesoin = essentiel && brutesBoard.length
                && (!mapping[def.field] || (taux != null && taux < 50));
            return {
                field: def.field, label: def.label, essentiel,
                colId: mapping[def.field] || '',
                taux,
                candidats: aBesoin
                    ? I.colonnesCandidates(board.columns, mapping, valeursDe, def.field) : [],
                exemple: exempleValeur(board, mapping[def.field]),
            };
        });

        el.innerHTML = U.table([
            { key: 'label', label: 'Champ de l\'application',
              format: (v, r) => U.escapeHtml(v) + (r.essentiel ? ' <span class="pill pill-muted" title="Sert au calcul de l\'échéance ou des montants">essentiel</span>' : '') },
            {
                key: 'colId', label: 'Colonne Monday', sortable: false,
                format: (v, r) => `<select class="input input-sm map-sel" data-field="${r.field}">`
                    + '<option value="">— non utilisé —</option>'
                    + board.columns.map(c => `<option value="${U.escapeHtml(c.id)}"${c.id === v ? ' selected' : ''}>${U.escapeHtml(c.title)}${c.type ? ' (' + c.type + ')' : ''}</option>`).join('')
                    + '</select>',
            },
            // Quand un champ essentiel n'est pas pourvu, deviner un nom de plus
            // ne mène nulle part : on montre les colonnes dont les valeurs
            // conviendraient, et il suffit d'en désigner une.
            { key: 'candidats', label: 'Colonnes possibles', sortable: false,
              title: 'Colonnes de ce tableau dont les valeurs conviendraient à ce champ',
              format: (v, r) => (!v || !v.length) ? ''
                  : v.map(c => `<button class="candidat" data-champ="${r.field}" data-col="${U.escapeHtml(c.id)}"`
                      + ` title="${U.escapeHtml(c.title)} — ${U.pourcent(c.taux, 0)} rempli · ex. « ${U.escapeHtml(String(c.exemple).slice(0, 30))} »">`
                      + `${U.escapeHtml(c.title)}</button>`).join('') },
            // Une colonne bien nommée mais jamais renseignée produit exactement
            // les mêmes zéros qu'une colonne absente : le taux le dit.
            { key: 'taux', label: 'Renseignée', align: 'right',
              title: 'Part des lignes de ce tableau où la colonne porte une valeur',
              format: (v, r) => {
                  if (!r.colId) return r.essentiel
                      ? '<span class="cell-danger">aucune colonne</span>' : '<span class="ag-zero">—</span>';
                  if (v == null) return '<span class="ag-zero">à recharger</span>';
                  const txt = U.pourcent(v, 0);
                  return (v < 50 && r.essentiel) ? `<span class="cell-danger">${txt}</span>` : txt;
              } },
            { key: 'exemple', label: 'Exemple de valeur', cls: () => 'cell-note' },
        ], rows, { vide: '—' });

        $$('.candidat', el).forEach(b => b.addEventListener('click', () => {
            board.mapping = board.mapping || {};
            board.mapping[b.dataset.champ] = b.dataset.col;
            // C'est ici, et seulement ici, qu'un mappage devient « choisi à la
            // main » — et donc intouchable. Un mappage automatique enregistré
            // ne doit pas se faire passer pour un choix.
            board.mappingManuel = true;
            sauverBoards();
            rendreTableMapping();
            U.toast('Correspondance mise à jour — rechargez ce tableau pour l\'appliquer.', 'info', 7000);
        }));

        $$('.map-sel', el).forEach(s => s.addEventListener('change', () => {
            board.mapping = board.mapping || {};
            if (s.value) board.mapping[s.dataset.field] = s.value;
            else delete board.mapping[s.dataset.field];
            board.mappingManuel = true;
            sauverBoards();
            U.toast('Correspondance mise à jour — rechargez le tableau pour l\'appliquer.', 'info');
        }));
    }

    /**
     * Détail des factures sans échéance d'un tableau, cause par cause.
     *
     * Le nombre seul n'indique pas quoi corriger : une colonne non reconnue,
     * une date vide, et une règle qui réclame une date de formation absente
     * produisent le même chiffre et appellent trois gestes différents.
     */
    function montrerSansEcheance(nomBoard) {
        // Sans nom de tableau : tout le portefeuille. La colonne « Sans
        // échéance » est la dernière du tableau des sources et sort de
        // l'écran sur un portable ; il fallait un chemin qui ne dépende pas
        // d'un défilement horizontal pour trouver ces factures.
        const lot = state.factures.filter(f =>
            (!nomBoard || f.board === nomBoard || f.boardOperationnel === nomBoard)
            && !f.dateEcheance && !(f.role === 'technique' || f.groupeTechnique));
        const causes = X.causesSansEcheance(lot);
        const titre = nomBoard ? U.escapeHtml(nomBoard) : 'Tous les tableaux';

        U.modal(`${titre} — ${U.nombre(lot.length)} factures sans échéance`,
            `<p class="fv-hint">Ces factures ne peuvent être ni en retard ni non échues : elles sortent
             de tous les taux. Voici ce qui manque, du cas le plus fréquent au plus rare.</p>`
            + causes.map(c => `
                <div class="cause-bloc">
                    <div class="cause-titre">
                        <strong>${U.escapeHtml(c.cause)}</strong>
                        <span class="cause-nb">${U.nombre(c.nb)} factures · ${U.euros(c.euros)}</span>
                    </div>
                    <p class="fv-hint">${U.escapeHtml(c.conseil)}</p>
                    <div class="table-wrap">` + U.table([
                        { key: 'numero', label: 'Facture', format: v => `<span class="mono">${U.escapeHtml(v || '—')}</span>` },
                        { key: 'client', label: 'Client', format: v => `<span class="cell-clip" title="${U.escapeHtml(v)}">${U.escapeHtml(v)}</span>` },
                        { key: 'groupe', label: 'Groupe', format: v => `<span class="cell-clip" title="${U.escapeHtml(v)}">${U.escapeHtml(v || '—')}</span>` },
                        { key: 'montant', label: 'Montant', align: 'right', format: v => v != null ? U.euros(v) : '—' },
                    ].concat(nomBoard ? [] : [
                        { key: 'board', label: 'Tableau', format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                    ]), c.items.slice(0, 25), { vide: '—' })
                    + (c.items.length > 25 ? `<p class="fv-hint">… et ${U.nombre(c.items.length - 25)} autres</p>` : '')
                    + `</div>
                </div>`).join(''),
            [{ label: 'Exporter la liste', close: false,
               onClick: () => exporterSansEcheance(lot, causes, nomBoard) },
             { label: 'Fermer', primary: true }], { large: true });
    }

    /** La liste complète des factures sans échéance, à corriger dans Monday. */
    function exporterSansEcheance(lot, causes, nomBoard) {
        if (!lot.length) { U.toast('Aucune facture sans échéance.', 'error'); return; }
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(causes.map(c => ({
            'Ce qui manque': c.cause, 'Factures': c.nb, 'Montant': arrondi(c.euros),
            'Ce qu’il faut faire': c.conseil,
        }))), 'Pourquoi');
        const cause = new Map();
        for (const c of causes) for (const f of c.items) cause.set(f.id || f.cle, c.cause);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lot.map(f => ({
            'Facture': f.numero, 'Client': f.client,
            'Tableau': f.board || '', 'Groupe': f.groupe || f.groupeOrigine || '',
            'Financement': f.financement ? R.getRule(f.financement, state.rules).label : '',
            'Montant': arrondi(f.montant || 0),
            'Date de facture': f.dateFacture ? U.dateFR(f.dateFacture) : '',
            'Début de formation': f.dateDebutFormation ? U.dateFR(f.dateDebutFormation) : '',
            'Fin de formation': f.dateFinFormation ? U.dateFR(f.dateFinFormation) : '',
            'Ce qui manque': cause.get(f.id || f.cle) || '',
        }))), 'Factures');
        XLSX.writeFile(wb, `Factures_sans_echeance_${(nomBoard || 'tous').replace(/[^\w-]+/g, '_')}`
            + `_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    function exempleValeur(board, colId) {
        if (!colId) return '';
        const f = state.brutes.find(x => String(x.boardId) === String(board.id) && x.__brut && x.__brut[colId]);
        return f ? String(f.__brut[colId]).slice(0, 60) : '';
    }

    function rendreHistoriqueImports() {
        const el = $('#import-history');
        if (!state.imports.length && !state.grandLivre.length) {
            el.innerHTML = '<p class="fv-hint">Aucun import de fichier.</p>';
            return;
        }
        let h = '';
        if (state.grandLivre.length) {
            const st = state.glStats;
            const detail = st
                ? `${U.nombre(st.rapprochees)} factures rapprochées · ${U.nombre(st.completees)} dates complétées`
                  + (st.remplacees ? ` · ${U.nombre(st.remplacees)} dates remplacées` : '')
                : '';
            // Le nom du fichier et sa date de dépôt : c'est ce qui dit si la
            // balance qu'on lit est celle d'aujourd'hui ou celle d'il y a trois
            // semaines.
            const g = state.glLecture || {};
            const quand = g.charge ? quandFichier(g.charge) : '';
            h += `<div class="import-row">
                <span class="pill pill-role">Grand livre lettré</span>
                <span>${U.escapeHtml(g.fichier || '')}${g.fichier ? ' · ' : ''}${U.nombre(state.grandLivre.length)} lignes</span>
                <span class="fv-hint">${quand ? 'importé ' + U.escapeHtml(quand) + ' · ' : ''}${U.escapeHtml(detail)}</span>
                <button class="btn btn-ghost btn-sm" id="btn-clear-gl">Retirer</button>
            </div>`;

            // « J'ai importé le grand livre, donc tous les paiements doivent
            // être à jour ? » — la question mérite un chiffre, pas une
            // promesse.
            //
            // Le grand livre porte bien tout l'historique : ce qui restait dû
            // à l'ouverture de l'exercice y est repris dans le journal des
            // à-nouveaux. Mais le rapprochement se fait sur le numéro de
            // facture, et l'à-nouveau ne le renseigne que rarement — le reste
            // n'est qu'un solde reporté par compte. Une vieille créance peut
            // donc être présente dans le grand livre sans être rattachable à
            // sa facture. C'est ce que dit la seconde phrase, sans quoi le
            // premier chiffre se lirait comme « ces factures sont absentes de
            // la comptabilité », ce qui serait faux.
            const ouvertes = state.factures.filter(f => !f.paye);
            const hors = ouvertes.filter(f => !f.grandLivre);
            const an = state.glLignes.filter(l => /^AN$/i.test(String(l.journal || '').trim()));
            const anAvecNumero = an.filter(l => l.numero).length;
            if (ouvertes.length) {
                h += `<p class="fv-hint import-note">`
                    + `Sur ${U.nombre(ouvertes.length)} factures encore ouvertes, `
                    + `<strong>${U.nombre(ouvertes.length - hors.length)}</strong> sont rattachées à une `
                    + `écriture de ce grand livre par leur numéro, `
                    + `<strong>${U.nombre(hors.length)}</strong> ne le sont pas `
                    + `(${U.euros(X.sum(hors, f => (f.resteDu != null && f.resteDu > 0) ? f.resteDu : (f.montant || 0)))}).`
                    + (an.length
                        ? ` Ce n'est pas qu'elles manquent à la comptabilité : le grand livre reprend `
                          + `tout l'historique dans ses à-nouveaux, mais ${U.nombre(an.length)} lignes `
                          + `d'à-nouveau n'en portent que ${U.nombre(anAvecNumero)} avec un numéro de `
                          + `facture (${U.pourcent(an.length ? anAvecNumero / an.length * 100 : 0, 0)}) — `
                          + `le reste est un solde reporté par compte, que rien ne rattache à une facture `
                          + `précise. Pour celles-là, le statut reste celui de Monday.`
                        : ` Pour celles-là, le statut reste celui de Monday.`)
                    + `</p>`;
            }
        }
        h += state.imports.map(im => `<div class="import-row">
            <span class="pill pill-role">${U.escapeHtml(R.ROLE_LABELS[im.role] || im.role)}</span>
            <span>${U.escapeHtml(im.nom)}</span>
            <span class="fv-hint">${U.nombre(im.lignes)} lignes · ${U.escapeHtml(im.date)}</span>
        </div>`).join('');
        el.innerHTML = h;

        const btn = $('#btn-clear-gl');
        if (btn) btn.addEventListener('click', async () => {
            // Tout l'état du grand livre, pas seulement les lignes lettrées :
            // les créances ouvertes sont persistées à part, et les oublier
            // laissait la balance âgée comptable survivre au retrait comme au
            // rechargement de la page.
            state.grandLivre = [];
            state.glOuvertes = [];
            state.glLignes = [];
            state.glEcritures = null;
            state.glCreances = [];
            state.glToutes = [];
            state.glLecture = null;
            state.glBalance = null;
            state.glComparaison = null;
            await S.set(S.KEYS.grandLivre, []);
            await S.set('rec_gl_ouvertes', []);
            await S.set('rec_gl_factures', []);
            await S.set('rec_gl_lignes', []);
            await S.set('rec_gl_lecture', null);
            U.toast('Grand livre retiré.', 'info');
            recalculer({ conserverPeriode: true });
            rendreHistoriqueImports();
        });
    }

    /**
     * Ce que le fichier du financeur a réellement apporté.
     *
     * Un fichier déposé sans effet visible ne se distingue pas d'un fichier
     * mal lu : le rapprochement, la voie empruntée et les dates ajoutées sont
     * dits, et les factures d'alternance encore sans dates restent nommées.
     */
    function rendreDossiersResume() {
        const el = $('#dossiers-resume');
        if (!el) return;
        const d = state.dossiers;
        // Ce que les règles ne peuvent toujours pas dater, faute de dates de
        // formation : c'est la mesure de ce qui reste à apporter.
        const orphelines = state.factures.filter(f =>
            !(f.role === 'technique' || f.groupeTechnique || f.role === 'ignore')
            && !f.dateEcheance && !f.dateDebutFormation && !f.dateFinFormation);

        if (!d || !d.lignes.length) {
            el.innerHTML = orphelines.length
                ? `<div class="note note-warn"><div class="note-body">
                       <strong>${U.nombre(orphelines.length)} factures sans aucune date de formation</strong>
                       <span>Leurs règles ne peuvent pas calculer d'échéance : elles sortent de tous les
                       taux. Déposez le fichier du financeur ci-dessus — il suffit qu'il porte un numéro
                       de dossier et les dates de formation.</span>
                   </div>
                   <button class="btn btn-ghost btn-sm" id="btn-orphelines-dates">Voir lesquelles</button>
                   </div>`
                : '';
        } else {
            const st = state.dossiersStats || {};
            el.innerHTML = `<div class="note ${st.rapprochees ? 'note-ok' : 'note-warn'}">
                   <div class="note-body">
                       <strong>${U.escapeHtml(d.nomFichier || 'Fichier de dossiers')} — ${U.nombre(d.lignes.length)} dossiers lus</strong>
                       <span>${U.nombre(st.rapprochees || 0)} factures rapprochées
                       (${U.nombre(st.parNumero || 0)} par numéro de facture,
                       ${U.nombre(st.parDossier || 0)} par numéro de dossier,
                       ${U.nombre(st.parPersonne || 0)} par nom d'apprenant) ·
                       ${U.nombre(st.debuts || 0)} dates de début et ${U.nombre(st.fins || 0)} dates de fin
                       de formation ajoutées, là où Monday n'en avait pas.
                       ${st.sansCorrespondance ? U.nombre(st.sansCorrespondance) + ' dossiers du fichier ne correspondent à aucune facture. ' : ''}
                       ${orphelines.length ? U.nombre(orphelines.length) + ' factures restent sans aucune date de formation.' : 'Plus aucune facture sans date de formation.'}
                       Aucune échéance ne vient de ce fichier : ce sont vos règles qui la calculent.</span>
                   </div>
                   ${orphelines.length ? '<button class="btn btn-ghost btn-sm" id="btn-orphelines-dates">Voir celles qui restent</button>' : ''}
               </div>`;
        }
        const b = $('#btn-orphelines-dates');
        if (b) {
            b.addEventListener('click', () => montrerFacturesListe(
                'Factures sans aucune date de formation', orphelines,
                'Ni début, ni fin de formation, et aucune échéance calculable par vos règles. '
                + 'Le numéro de dossier, quand Monday le porte, permet de les retrouver dans le '
                + 'fichier du financeur.',
                { colonnesSup: [
                    { key: 'numeroDossier', label: 'N° de dossier',
                      format: v => v ? `<span class="mono">${U.escapeHtml(v)}</span>` : '<span class="ag-zero">·</span>' },
                    { key: 'board', label: 'Tableau',
                      format: v => `<span class="cell-clip" title="${U.escapeHtml(v || '')}">${U.escapeHtml(v || '—')}</span>` },
                  ],
                  onExport: rows => exporterFacturesSimple(rows, 'Sans_dates_de_formation') }));
        }
    }

    async function rendreInfoStockage() {
        const u = await S.usage();
        const mo = v => (v / 1048576).toFixed(1).replace('.', ',') + ' Mo';
        $('#storage-info').innerHTML = `
            <div class="storage-line"><span>Version de l'application</span><strong>${VERSION} — ${VERSION_DATE}</strong></div>
            <div class="storage-line"><span>Factures enregistrées</span><strong>${U.nombre(state.brutes.length)}</strong></div>
            <div class="storage-line"><span>Tableaux configurés</span><strong>${U.nombre(state.boards.length)}</strong></div>
            <div class="storage-line"><span>Espace utilisé</span><strong>${u.quota ? mo(u.used) + ' / ' + mo(u.quota) : '—'}</strong></div>`;
    }

    // ══════════════════════════════════════════════
    //  Chargement depuis Monday
    // ══════════════════════════════════════════════

    function log(msg) {
        const el = $('#loader-log');
        if (!el) return;
        const p = document.createElement('div');
        p.textContent = msg;
        el.appendChild(p);
        el.scrollTop = el.scrollHeight;
        if (el.childElementCount > 200) el.removeChild(el.firstChild);
    }

    function statut(msg) { const el = $('#loader-status'); if (el) el.textContent = msg; }

    async function connecterMonday(token, silencieux) {
        if (!token) { U.toast('Renseignez un jeton API Monday.', 'error'); return false; }
        const cibles = [$('#monday-status'), $('#settings-monday-status')].filter(Boolean);
        cibles.forEach(c => { c.className = 'connect-status pending'; c.textContent = 'Connexion…'; });
        try {
            const me = await M.me(token);
            state.token = token;
            state.compte = me;
            if ($('#monday-remember').checked !== false) await sauverReglages();
            cibles.forEach(c => {
                c.className = 'connect-status ok';
                c.textContent = `Connecté : ${me.name}${me.account ? ' — ' + me.account.name : ''}`;
            });
            if (!silencieux) U.toast('Connexion Monday établie.', 'success');
            return true;
        } catch (e) {
            cibles.forEach(c => { c.className = 'connect-status error'; c.textContent = e.message; });
            U.toast(e.message, 'error', 9000);
            return false;
        }
    }

    async function chargerListeBoards() {
        if (!state.token) { U.toast('Connectez-vous à Monday d\'abord.', 'error'); return; }
        U.toast('Récupération de la liste des tableaux…', 'info');
        try {
            const boards = await M.listBoards(state.token);
            const existants = new Map(state.boards.map(b => [String(b.id), b]));
            state.boards = boards.map(b => {
                const prev = existants.get(String(b.id));
                const detect = R.detectBoardRole(b.name);
                return {
                    id: String(b.id),
                    name: b.name,
                    itemsCount: b.items_count,
                    workspace: b.workspace ? b.workspace.name : '',
                    role: prev ? prev.role : detect.role,
                    perimetre: prev ? prev.perimetre : detect.perimetre,
                    source: prev ? prev.source : detect.source,
                    financementDefaut: prev ? prev.financementDefaut : detect.financementDefaut,
                    actif: prev ? prev.actif : detect.role !== 'ignore' && detect.role !== 'technique',
                    columns: prev ? prev.columns : null,
                    mapping: prev ? prev.mapping : null,
                    charge: prev ? prev.charge : null,
                };
            });
            await sauverBoards();
            rendreTableBoards();
            rendreSelectMapping();
            const actifs = state.boards.filter(b => b.actif).length;
            U.toast(`${boards.length} tableaux trouvés — ${actifs} sélectionnés automatiquement.`, 'success');
        } catch (e) {
            U.toast(e.message, 'error', 9000);
        }
    }

    /**
     * @param {Object} [opts]
     * @param {boolean} [opts.silencieux] Actualisation de fond : l'écran de
     *   chargement n'est pas affiché et les données en place restent visibles
     *   jusqu'au remplacement. Les erreurs ne s'imposent pas non plus.
     */
    // ══════════════════════════════════════════════
    //  Veille de l'ordinateur
    //
    //  Un chargement complet depuis Monday dure plusieurs minutes. Si le poste
    //  se met en veille entre-temps, le navigateur est suspendu et le
    //  chargement s'interrompt au milieu — sans erreur visible, ce qui laisse
    //  des tableaux à moitié récupérés. Plutôt que de demander à l'utilisatrice
    //  de modifier les réglages d'alimentation de Windows, l'application
    //  demande elle-même à rester éveillée pendant qu'elle travaille, et rend
    //  la main dès qu'elle a fini.
    // ══════════════════════════════════════════════

    let verrouVeille = null;

    async function empecherVeille() {
        if (verrouVeille) return true;
        if (!('wakeLock' in navigator)) return false;
        try {
            verrouVeille = await navigator.wakeLock.request('screen');
            // Le verrou est perdu si l'onglet passe en arrière-plan ou si
            // l'écran s'éteint : on le reprend au retour, tant que le
            // chargement n'est pas terminé.
            verrouVeille.addEventListener('release', () => { verrouVeille = null; });
            return true;
        } catch (e) {
            // Navigateur trop ancien, page non sécurisée, ou refus système :
            // le chargement se poursuit, sans garantie contre la veille.
            console.warn('[Recouvrement] Veille non bloquée :', e.message);
            verrouVeille = null;
            return false;
        }
    }

    async function autoriserVeille() {
        if (!verrouVeille) return;
        try { await verrouVeille.release(); } catch (e) { /* déjà relâché */ }
        verrouVeille = null;
    }

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && state.chargementEnCours) empecherVeille();
    });

    /**
     * Charge un tableau Monday et en tire ses factures.
     *
     * Extrait de la boucle de chargement pour servir aussi au rafraîchissement
     * d'un seul tableau : rappeler les neuf tableaux pour en corriger un seul
     * coûte plusieurs minutes, et vous les passiez à attendre.
     */
    async function chargerUnBoard(b, log, onProgres) {
        // Les colonnes sont relues à chaque chargement, jamais reprises du
        // cache. Une colonne ajoutée dans Monday depuis la dernière fois — une
        // « Date de facture » créée ce matin, par exemple — n'existait sinon
        // pas pour l'application, qui continuait de chercher parmi les
        // anciennes et concluait qu'aucune n'était reconnue. Une requête de
        // métadonnées par tableau, c'est le prix d'une vérité à jour.
        const meta = await M.boardColumns(state.token, b.id);
        if (meta && meta.columns && meta.columns.length) {
            const avant = new Set((b.columns || []).map(c => c.id));
            const nouvelles = meta.columns.filter(c => !avant.has(c.id));
            if (avant.size && nouvelles.length) {
                log(`   + ${nouvelles.length} nouvelle(s) colonne(s) : `
                    + nouvelles.map(c => c.title).join(', '));
            }
            b.columns = meta.columns;
        } else if (!b.columns) {
            b.columns = [];
        }
        // Un mappage automatique était enregistré après le premier chargement,
        // puis relu comme s'il avait été choisi à la main : il n'était plus
        // jamais recalculé. Une colonne ajoutée dans Monday — « Date de
        // facture » sur l'ADV, « Type » sur le 2.4 — n'entrait donc jamais,
        // quel que soit le nombre de rechargements. Seul un choix fait dans
        // l'écran de correspondance vaut désormais comme manuel.
        const mappingManuel = !!(b.mappingManuel && b.mapping && Object.keys(b.mapping).length);

        const { board, items, tronque, simplifiee } = await M.fetchBoardItems(state.token, b.id, log, onProgres);
        b.miroirsIgnores = !!simplifiee;
        if (!board) throw new Error('Tableau inaccessible');
        // Le décompte annoncé, relu à l'instant du chargement.
        if (board.itemsCount != null) b.itemsCount = board.itemsCount;
        // Une pagination interrompue par le garde-fou ne doit pas
        // passer pour un chargement complet : la balance serait
        // fausse sans que rien ne le dise.
        b.tronque = !!tronque;

        // L'association se fait sur les noms de colonnes, puis se
        // vérifie sur les valeurs. Les deux étapes sont menées
        // ensemble : un candidat démenti par les données — la
        // colonne « Problématique Pré-échéance », qui contient le
        // mot échéance sans porter de dates — laisse ainsi la place
        // au candidat suivant sur ce champ, au lieu de l'emporter
        // puis de le laisser vide.
        const echantillon = items.slice(0, 200);
        const valeursDe = colId => echantillon.map(it => {
            const cv = (it.column_values || []).find(c => c.id === colId);
            return cv ? M.columnValue(cv) : '';
        });

        let rejets = [];
        if (mappingManuel) {
            // Une correspondance choisie à la main fait foi : elle
            // est contrôlée, jamais remplacée.
            const contr = I.validerMapping(b.mapping, valeursDe);
            b.mapping = contr.mapping;
            rejets = contr.rejets;
            // Vos choix sont intouchables, mais ils ne disent rien des champs
            // que vous n'avez pas renseignés : ceux-là sont complétés par le
            // mappage automatique, sans quoi une colonne nouvellement reconnue
            // resterait inutilisée sur un tableau déjà corrigé une fois.
            const auto = I.autoMapColumns(b.columns || [], valeursDe);
            const ajouts = [];
            for (const [champ, col] of Object.entries(auto.mapping || {})) {
                if (!b.mapping[champ] && col) { b.mapping[champ] = col; ajouts.push(champ); }
            }
            if (ajouts.length) {
                log(`   + colonnes reconnues en complément de vos choix : ${ajouts.join(', ')}`);
            }
        } else {
            const auto = I.autoMapColumns(b.columns || [], valeursDe);
            b.mapping = auto.mapping;
            rejets = auto.rejets;
            const manquants = ['numero', 'montant'].filter(k => !b.mapping[k]);
            if (manquants.length) log(`   ⚠ colonnes non reconnues : ${manquants.join(', ')}`);
        }
        b.rejetsMapping = rejets;
        rejets.forEach(r => {
            const repris = b.mapping[r.champ];
            log(`   ⚠ « ${r.colonne} » écartée du champ ${r.champ} : ${r.raison}`
                + (repris ? ` — « ${repris} » retenue à la place` : ''));
        });

        // Une colonne correctement nommée peut n'être jamais
        // renseignée. Le taux de remplissage est mesuré ici, sur les
        // valeurs réelles, et conservé pour l'écran de
        // correspondance : un montant absent doit se voir avant de
        // ressortir en zéros dans les indicateurs.
        b.couverture = I.couvertureMapping(b.mapping, colId =>
            echantillon.map(it => {
                const cv = (it.column_values || []).find(c => c.id === colId);
                return cv ? M.columnValue(cv) : '';
            }), echantillon.length);

        for (const champ of ['montant', 'dateFacture', 'dateFinFormation']) {
            const c = b.couverture[champ];
            const nom = (I.FIELD_BY_NAME[champ] || {}).label || champ;
            if (!c || !c.colId) log(`   ⚠ ${nom} : aucune colonne reconnue sur ce tableau`);
            else if (c.taux < 50) log(`   ⚠ ${nom} : colonne renseignée sur ${Math.round(c.taux)} % des lignes seulement`);
        }

        const factures = I.facturesFromMondayBoard(board, items, b.mapping, b);
        // Conserver les valeurs brutes pour l'aperçu du mapping
        items.forEach((it, idx) => {
            const brut = {};
            for (const cv of (it.column_values || [])) { const v = M.columnValue(cv); if (v) brut[cv.id] = v; }
            if (factures[idx]) factures[idx].__brut = brut;
        });

        b.charge = factures.length;
        // L'heure du chargement, tableau par tableau. « Les nouvelles factures
        // remontent-elles ? » — la réponse dépend de la dernière fois que ce
        // tableau-là a été lu, pas de la dernière actualisation en général : un
        // tableau décoché, ou en échec, garde ses factures d'avant sans que
        // rien ne le dise.
        b.chargeLe = new Date().toISOString();
        log(`   ✓ ${factures.length} factures`);

        if (b.itemsCount != null && factures.length < b.itemsCount) {
            log(`   ⚠ ${b.itemsCount - factures.length} éléments manquants sur ${b.itemsCount}`);
        }
        return factures;
    }

    /**
     * Recharger un seul tableau, sans toucher aux autres.
     *
     * Rappeler les neuf tableaux quand un seul a bougé coûte plusieurs
     * minutes d'attente pour rien — et quand une correction ne concerne qu'un
     * tableau, c'est ce tableau-là qu'il faut aller rechercher. Les factures
     * des autres tableaux restent en place, telles qu'elles ont été chargées.
     */
    async function rechargerUnSeulBoard(id) {
        if (state.chargementEnCours) { U.toast('Un chargement est déjà en cours.', 'error'); return; }
        if (!state.token) { U.toast('Connectez-vous à Monday d\'abord.', 'error'); return; }
        const b = state.boards.find(x => String(x.id) === String(id));
        if (!b) { U.toast('Tableau introuvable.', 'error'); return; }

        state.chargementEnCours = true;
        state.progression = { fait: 0, total: 1, nom: b.name, lignes: 0, recus: 0, attente: 0 };
        majIndicateurActualisation();
        const veilleBloquee = await empecherVeille();
        const journal = [];
        const tracer = m => { journal.push(m); };
        U.toast(`Rechargement de « ${b.name} »…`, 'info', 4000);
        try {
            b.erreurChargement = null;
            const factures = await chargerUnBoard(b, tracer, info => {
                if (!state.progression) return;
                state.progression.recus = info.recus;
                state.progression.attente = info.attente || 0;
                majIndicateurActualisation();
            });
            b.conserve = false;
            b.actif = true;
            // Ce que ce rechargement a changé sur ce tableau : c'est la seule
            // façon de répondre à « les nouvelles factures remontent-elles ? ».
            const avant = new Set(state.brutes
                .filter(f => String(f.boardId) === String(b.id)).map(f => f.cle).filter(Boolean));
            const apres = new Set(factures.map(f => f.cle).filter(Boolean));
            const nouvelles = [...apres].filter(c => !avant.has(c));
            const parties = [...avant].filter(c => !apres.has(c));
            // Seules les factures de ce tableau sont remplacées.
            state.brutes = state.brutes.filter(f => String(f.boardId) !== String(b.id))
                .concat(factures);
            state.derniereActualisation = new Date();
            await sauverFactures();
            await sauverBoards();
            await S.set('rec_derniere_actualisation', state.derniereActualisation.toISOString());
            recalculer({ conserverPeriode: true });
            U.toast(`« ${b.name} » : ${U.nombre(factures.length)} factures rechargées — `
                + (nouvelles.length
                    ? `${U.nombre(nouvelles.length)} nouvelle${nouvelles.length > 1 ? 's' : ''}`
                      + (parties.length ? `, ${U.nombre(parties.length)} partie${parties.length > 1 ? 's' : ''}` : '')
                    : (avant.size ? 'aucune nouvelle' : 'premier chargement'))
                + `. ${U.nombre(state.brutes.length)} au total.`, 'success', 9000);
        } catch (e) {
            b.erreurChargement = e.message;
            // Rien n'est retiré : le portefeuille reste celui d'avant.
            U.toast(`« ${b.name} » non rechargé : ${e.message} — les factures précédentes sont conservées.`,
                    'error', 12000);
        } finally {
            state.chargementEnCours = false;
            state.progression = null;
            await autoriserVeille();
            majIndicateurActualisation();
            rendreTableBoards();
        }
        if (journal.length) console.info('[Recouvrement] ' + b.name + '\n' + journal.join('\n'));
    }

    async function chargerBoardsActifs(opts) {
        const silencieux = !!(opts && opts.silencieux);
        if (state.chargementEnCours) return;

        const actifs = state.boards.filter(b => b.actif && b.role !== 'ignore');
        if (!actifs.length) {
            if (!silencieux) U.toast('Cochez au moins un tableau à charger.', 'error');
            return;
        }
        if (!state.token) {
            if (!silencieux) U.toast('Connectez-vous à Monday d\'abord.', 'error');
            return;
        }

        state.chargementEnCours = true;
        // De quoi savoir où en est le chargement même quand il se fait en
        // arrière-plan : « Actualisation… » sans rien d'autre ne dit pas s'il
        // reste dix secondes ou trois minutes.
        state.progression = { fait: 0, total: actifs.length, nom: actifs[0].name, lignes: 0 };
        majIndicateurActualisation();

        // Le poste doit rester éveillé le temps du chargement, sous peine
        // d'interrompre la pagination Monday au milieu.
        const veilleBloquee = await empecherVeille();
        if (!silencieux) {
            log(veilleBloquee
                ? 'ⓘ Mise en veille suspendue pendant le chargement.'
                : 'ⓘ La mise en veille ne peut pas être suspendue par l\'application — laissez l\'écran allumé.');
        }

        if (!silencieux) {
            montrerEcran('loading');
            $('#loader-log').innerHTML = '';
        }
        statut(`Chargement de ${actifs.length} tableaux`);

        // Les factures issues de fichiers sont conservées, celles de Monday remplacées
        const conserve = state.brutes.filter(f => String(f.boardId).startsWith('file:'));
        const collecte = [...conserve];
        const echecs = [];
        // Les nouvelles de la pagination, page par page : sans elles le
        // pourcentage reste sur le même chiffre pendant plusieurs minutes,
        // et rien ne distingue un gros tableau d'un blocage.
        const suivrePage = info => {
            if (!state.progression) return;
            state.progression.recus = info.recus;
            state.progression.attente = info.attente || 0;
            majIndicateurActualisation();
        };

        try {
            for (let i = 0; i < actifs.length; i++) {
                const b = actifs[i];
                statut(`(${i + 1}/${actifs.length}) ${b.name}`);
                log(`→ ${b.name}`);
                state.progression = { fait: i, total: actifs.length, nom: b.name,
                                      lignes: collecte.length, recus: 0, attente: 0 };
                majIndicateurActualisation();
                b.erreurChargement = null;

                // L'échec d'un tableau ne doit pas emporter les suivants :
                // mieux vaut un chargement partiel, signalé, qu'un écran vide.
                try {
                    b.conserve = false;
                    collecte.push(...await chargerUnBoard(b, log, suivrePage));
                } catch (e) {
                    b.erreurChargement = e.message;
                    echecs.push(b.name);
                    log(`   ✗ ${e.message}`);
                    // Un tableau injoignable ne doit pas vider le portefeuille
                    // de ses factures. Celles du chargement précédent sont
                    // gardées, et le tableau dit qu'elles datent d'avant.
                    const anciennes = state.brutes.filter(f => String(f.boardId) === String(b.id));
                    if (anciennes.length) {
                        collecte.push(...anciennes);
                        b.charge = anciennes.length;
                        b.conserve = true;
                        log(`   ↺ ${anciennes.length} factures conservées du chargement précédent`);
                    } else {
                        b.charge = 0;
                        b.conserve = false;
                    }
                }
            }

            if (echecs.length) {
                U.toast(`${echecs.length} tableau(x) non chargé(s) — voir Data Quality.`, 'error', 10000);
            }

            // Ce que ce chargement a changé.
            //
            // « J'ai l'impression que les nouvelles factures qui entrent dans
            // Monday ne s'actualisent pas. » Rien ne permettait de le vérifier :
            // l'actualisation se terminait sur un total, jamais sur un écart.
            // On compare donc les numéros d'avant et d'après, et on le dit.
            const avant = new Set(state.brutes.map(f => f.cle).filter(Boolean));
            const apres = new Set(collecte.map(f => f.cle).filter(Boolean));
            state.dernierDelta = {
                ajoutees: [...apres].filter(c => !avant.has(c)).length,
                disparues: [...avant].filter(c => !apres.has(c)).length,
                avant: avant.size, apres: apres.size,
            };

            state.brutes = collecte;
            state.derniereActualisation = new Date();
            await sauverFactures();
            await sauverBoards();
            await S.set('rec_derniere_actualisation', state.derniereActualisation.toISOString());
            statut('Calcul des indicateurs');
            recalculer({ conserverPeriode: silencieux });
            if (!silencieux) montrerEcran('app');
            const d = state.dernierDelta;
            U.toast(`${U.nombre(collecte.length)} factures chargées depuis Monday`
                + (d && (d.ajoutees || d.disparues)
                    ? ` — ${U.nombre(d.ajoutees)} nouvelle${d.ajoutees > 1 ? 's' : ''}`
                      + (d.disparues ? `, ${U.nombre(d.disparues)} disparue${d.disparues > 1 ? 's' : ''}` : '')
                    : (d && d.avant ? ' — aucune nouvelle facture' : ''))
                + '.', 'success', 9000);
        } catch (e) {
            log('✗ ' + e.message);
            state.derniereErreur = e.message;
            if (silencieux) {
                console.warn('[Recouvrement] Actualisation automatique échouée', e);
            } else {
                statut('Échec du chargement');
                U.toast(e.message, 'error', 12000);
                setTimeout(() => montrerEcran(state.factures.length ? 'app' : 'welcome'), 1500);
            }
        } finally {
            state.chargementEnCours = false;
            state.progression = null;
            await autoriserVeille();
            majIndicateurActualisation();
        }
    }

    // ══════════════════════════════════════════════
    //  Actualisation automatique
    // ══════════════════════════════════════════════

    let minuteurActualisation = null;

    /**
     * Relance périodiquement la récupération Monday tant que l'application est
     * ouverte. Une facture ajoutée dans Monday apparaît donc sans intervention,
     * au prochain passage.
     */
    function programmerActualisation() {
        if (minuteurActualisation) { clearInterval(minuteurActualisation); minuteurActualisation = null; }
        const minutes = parseInt(state.options.actualisationAuto, 10) || 0;
        if (!minutes) { majIndicateurActualisation(); return; }

        minuteurActualisation = setInterval(() => {
            if (document.hidden) return;                 // inutile hors écran
            if (!state.token || state.chargementEnCours) return;
            chargerBoardsActifs({ silencieux: true });
        }, minutes * 60 * 1000);

        majIndicateurActualisation();
    }

    /** Horodatage discret dans la barre supérieure. */
    function majIndicateurActualisation() {
        // Deux emplacements, le même message : en tête d'application, et
        // au-dessus de la balance âgée, là où la question « ces chiffres
        // datent de quand ? » se pose vraiment.
        const els = [$('#indicateur-actualisation'), $('#aging-maj')].filter(Boolean);
        if (!els.length) return;
        const el = { set className(v) { els.forEach(x => { x.className = v; }); },
                     set textContent(v) { els.forEach(x => { x.textContent = v; }); },
                     set title(v) { els.forEach(x => { x.title = v; }); } };

        if (state.chargementEnCours) {
            const p = state.progression;
            el.className = 'maj-indic en-cours';
            if (p && p.total) {
                // Le pourcentage porte sur les tableaux terminés : c'est la
                // seule mesure honnête, Monday ne dit pas combien de lignes il
                // reste à paginer avant d'avoir tout envoyé.
                // Le pourcentage compte les tableaux terminés : il reste
                // donc sur le même chiffre pendant tout un tableau, et un gros
                // tableau demande plusieurs minutes. Ce n'est pas un blocage,
                // mais rien ne permettait de le savoir. Le nombre de lignes
                // reçues, lui, monte à chaque page — c'est lui qui dit que ça
                // avance, et c'est pourquoi il passe devant le nom du tableau,
                // là où il ne peut pas être coupé.
                const pct = Math.round((p.fait / p.total) * 100);
                const morceaux = [`Actualisation… ${pct} %`];
                if (p.attente) morceaux.push(`Monday impose une pause de ${p.attente} s`);
                else if (p.recus) morceaux.push(`${U.nombre(p.recus)} lignes reçues`);
                if (p.nom) morceaux.push(p.nom);
                morceaux.push(`(${Math.min(p.fait + 1, p.total)}/${p.total})`);
                el.textContent = morceaux.join(' · ');
                el.title = `Rechargement des ${p.total} tableaux Monday cochés dans l'onglet Données.\n`
                    + (p.nom ? 'En cours : ' + p.nom + '\n' : '')
                    + `${U.nombre(p.recus || 0)} lignes reçues sur ce tableau, `
                    + `${U.nombre(p.lignes || 0)} sur les précédents.\n`
                    + (p.attente ? `Monday limite le débit : reprise dans ${p.attente} s.\n` : '')
                    + 'Le pourcentage compte les tableaux terminés — un gros tableau peut '
                    + 'rester plusieurs minutes sur le même chiffre.\n'
                    + 'Les factures Monday sont remplacées à la fin ; le grand livre, '
                    + 'Sellsy et GoCardless ne sont pas touchés.';
            } else {
                el.textContent = 'Actualisation…';
            }
            return;
        }
        // Pas d'actualisation Monday dans cette page : c'est l'arrêté du
        // dépôt qui date les chiffres, et c'est lui qu'il faut montrer.
        if (!state.derniereActualisation) {
            const a = state.arreteDepose;
            if (a && a.le) {
                el.className = 'maj-indic';
                el.textContent = 'Arrêté au ' + U.dateFR(R.parseDate(a.le)) + (a.a ? ' à ' + a.a : '');
                el.title = 'Date et heure auxquelles les neuf tableaux Monday ont été relevés.\n'
                    + 'La page suit ce qui est déposé à côté d\u2019elle : si un arrêté plus '
                    + 'récent est publié, elle le reprend à l\u2019ouverture suivante.';
                return;
            }
            el.textContent = ''; el.className = 'maj-indic'; return;
        }

        const minutes = Math.round((Date.now() - state.derniereActualisation.getTime()) / 60000);
        const quand = minutes < 1 ? "à l'instant"
            : minutes < 60 ? `il y a ${minutes} min`
            : minutes < 1440 ? `il y a ${Math.round(minutes / 60)} h`
            : 'le ' + U.dateFR(state.derniereActualisation);

        const auto = parseInt(state.options.actualisationAuto, 10) || 0;
        el.className = 'maj-indic';
        const d = state.dernierDelta;
        el.textContent = 'Données de ' + quand
            + (d && d.ajoutees ? ` · ${U.nombre(d.ajoutees)} nouvelles` : '');
        el.title = auto
            ? `Actualisation automatique toutes les ${auto} minutes`
            : "Actualisation automatique désactivée — cliquez sur Actualiser, ou activez-la dans l'onglet Données";
    }

    // ══════════════════════════════════════════════
    //  Import de fichiers
    // ══════════════════════════════════════════════

    function lireFichier(file, opts) {
        // UNE SOURCE DÉJÀ LUE ENTRE PAR LA MÊME PORTE.
        //
        // Tout ce qui entre dans l'application passe par ici : un fichier
        // déposé devient un tableau de lignes, et c'est ce tableau que la
        // suite rapproche, dédoublonne et compte. Un import d'API produit
        // exactement la même chose — il n'a donc aucune raison d'emprunter
        // un autre chemin, ni de refaire ce que celui-ci fait déjà.
        if (file && Array.isArray(file.rows)) return Promise.resolve(file.rows);

        const toutesFeuilles = !!(opts && opts.toutesFeuilles);
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            const estCSV = /\.csv$/i.test(file.name);
            reader.onerror = () => reject(new Error('Lecture impossible : ' + file.name));
            reader.onload = e => {
                try {
                    // Lecture en matrice d'abord : un export Monday n'est pas
                    // rectangulaire (titre, groupe, en-tête, lignes, et on
                    // recommence), et lu à plat il ne donne qu'une colonne.
                    let matrice;
                    if (estCSV) {
                        matrice = Papa.parse(e.target.result, { header: false, skipEmptyLines: true, delimiter: '' }).data;
                    } else {
                        const wb = XLSX.read(e.target.result, { type: 'array', cellDates: true });
                        // Un classeur du financeur sépare ses populations en
                        // feuilles — « Alternance », « Stage ». Ne lire que la
                        // première perdrait les autres sans rien dire.
                        if (toutesFeuilles && wb.SheetNames.length > 1) {
                            const tout = [];
                            for (const nom of wb.SheetNames) {
                                const m = XLSX.utils.sheet_to_json(wb.Sheets[nom],
                                    { header: 1, defval: '', raw: true, blankrows: false });
                                if (m.length) tout.push(...(tout.length ? m.slice(1) : m));
                            }
                            matrice = tout;
                        } else {
                        // raw:true, sinon un numéro de compte long revient dans
                        // le format d'affichage de sa cellule — « 4.1106E+12 »
                        // au lieu de 4110600400000 — et les chiffres sont
                        // perdus, pas seulement masqués. Les dates arrivent en
                        // objets Date grâce à cellDates, les montants en
                        // nombres : les deux sont déjà gérés en aval.
                        matrice = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],
                            { header: 1, defval: '', raw: true, blankrows: false });
                        }
                    }
                    const groupe = I.aplatirExportMonday(matrice);
                    if (groupe) {
                        // Le vrai nom du tableau est écrit dans le fichier ;
                        // celui du fichier a perdu sa ponctuation en chemin.
                        // Il voyage sur le tableau de lignes, sans devenir une
                        // colonne qui polluerait le mapping.
                        Object.defineProperty(groupe.lignes, 'tableauMonday',
                            { value: groupe.tableau, enumerable: false });
                        Object.defineProperty(groupe.lignes, 'totauxMonday',
                            { value: groupe.totaux || 0, enumerable: false });
                        resolve(groupe.lignes);
                        return;
                    }

                    // Fichier rectangulaire ordinaire : la première ligne
                    // non vide est l'en-tête.
                    const entete = (matrice.find(r => (r || []).some(c => String(c == null ? '' : c).trim())) || [])
                        .map(c => String(c == null ? '' : c).trim());
                    const debut = matrice.indexOf(matrice.find(r => (r || []).some(c => String(c == null ? '' : c).trim())));
                    const lignes = [];
                    for (let i = debut + 1; i < matrice.length; i++) {
                        const r = matrice[i] || [];
                        if (!r.some(c => String(c == null ? '' : c).trim())) continue;
                        const o = {};
                        // Deux colonnes peuvent porter le même nom — le grand
                        // livre de septembre a deux « Date de facture », la
                        // comptable et celle de la facturation. Garder la
                        // première et jeter la seconde faisait disparaître
                        // 3 436 dates. Elles sont suffixées, comme le fait
                        // n'importe quel lecteur de CSV.
                        const vus = {};
                        for (let c = 0; c < entete.length; c++) {
                            let nom = entete[c] || ('Colonne ' + (c + 1));
                            if (vus[nom] != null) { vus[nom]++; nom = nom + '_' + vus[nom]; }
                            else vus[nom] = 0;
                            o[nom] = r[c] == null ? '' : r[c];
                        }
                        lignes.push(o);
                    }
                    resolve(lignes);
                } catch (err) { reject(err); }
            };
            if (estCSV) reader.readAsText(file, 'UTF-8');
            else reader.readAsArrayBuffer(file);
        });
    }

    async function importerFichiers(files) {
        if (!files || !files.length) return;

        // Un grand livre déposé dans la zone des tableaux se faisait charger
        // comme un tableau Monday : 15 875 écritures comptables devenaient des
        // « factures ADV ». Les zones se ressemblent, le fichier ne ment pas —
        // on le reconnaît à ses colonnes et on l'envoie où il doit aller.
        // L'écran de chargement d'abord : cette boucle lit les fichiers en
        // entier — plusieurs secondes sur un gros export, thread principal
        // bloqué — et se faisait jusqu'ici sans que rien ne l'annonce.
        montrerEcran('loading');
        $('#loader-log').innerHTML = '';
        statut('Analyse des fichiers');

        // Chaque fichier n'est lu qu'une fois : la lecture de reconnaissance
        // sert aussi à l'import, au lieu d'être refaite en pure perte.
        const lus = new Map();
        const restants = [];
        for (const file of files) {
            let entetes = null;
            try {
                const apercu = await lireFichier(file);
                lus.set(file, apercu);
                entetes = apercu.length ? Object.keys(apercu[0]) : null;
            } catch { /* illisible : la suite s'en chargera */ }
            if (entetes && GL.estComptable(GL.detecterColonnes(entetes))) {
                U.toast(`${file.name} est un grand livre, pas un tableau Monday : il part au bon endroit.`,
                    'info', 8000);
                await importerGrandLivre(file);
                continue;
            }
            restants.push(file);
        }
        if (!restants.length) {
            // Rien d'autre à importer : c'était un grand livre. Sans cela
            // l'écran d'accueil restait affiché, données chargées mais
            // inaccessibles jusqu'à un rechargement manuel de la page.
            montrerEcran('app');
            ouvrirOnglet('aging');
            return;
        }
        files = restants;

        statut('Lecture des fichiers');
        log(`${files.length} fichier(s) à traiter`);

        const collecte = state.brutes.filter(f => !String(f.boardId).startsWith('file:'));
        const dejaImportes = new Map(state.imports.map(im => [im.nom, im]));

        try {
            for (const file of files) {
                log(`→ ${file.name}`);
                const rows = lus.get(file) || await lireFichier(file);
                if (!rows.length) { log('   ⚠ fichier vide'); continue; }
                const nom = rows.tableauMonday || file.name.replace(/\.(csv|xlsx|xls)$/i, '');
                if (rows.tableauMonday) log(`   tableau reconnu : ${rows.tableauMonday}`);
                // Monday ferme chaque groupe par une ligne de totaux, qui n'est
                // pas une facture. Le dire : un écart de comptage face à Monday
                // s'explique alors tout seul.
                if (rows.totauxMonday) log(`   ${rows.totauxMonday} ligne(s) de total de groupe écartée(s)`);

                const detect = R.detectBoardRole(nom);
                const cfg = {
                    role: detect.role === 'ignore' ? 'adv' : detect.role,
                    perimetre: detect.perimetre === 'Inconnu' ? 'Corporate' : detect.perimetre,
                    source: detect.source || 'adv',
                    financementDefaut: detect.financementDefaut,
                    mapping: null,
                };
                const { factures, mapping, columns, couverture, repeches } = I.facturesFromRows(rows, cfg, nom);
                if (repeches) log(`   ${repeches} numéro(s) retrouvé(s) dans une colonne voisine`);

                // Le fichier devient un « tableau » de la configuration
                const id = 'file:' + nom;
                const existant = state.boards.find(b => b.id === id);
                const entree = {
                    id, name: nom, itemsCount: rows.length, workspace: 'Import fichier',
                    role: cfg.role, perimetre: cfg.perimetre, source: cfg.source,
                    financementDefaut: cfg.financementDefaut, actif: true,
                    columns, mapping, couverture, charge: factures.length,
                    totauxEcartes: rows.totauxMonday || 0, numerosRepeches: repeches || 0,
                };
                if (existant) Object.assign(existant, entree); else state.boards.push(entree);

                factures.forEach((f, i) => { f.__brut = rows[i]; });
                collecte.push(...factures);
                dejaImportes.set(file.name, { nom: file.name, role: cfg.role, lignes: rows.length, date: new Date().toLocaleString('fr-FR') });
                log(`   ✓ ${factures.length} lignes · rôle « ${R.ROLE_LABELS[cfg.role]} »`);
            }

            state.brutes = collecte;
            state.imports = [...dejaImportes.values()];
            await Promise.all([sauverFactures(), sauverBoards(), S.set(S.KEYS.imports, state.imports)]);
            recalculer();
            montrerEcran('app');
            U.toast(`${U.nombre(collecte.length)} factures au total après import.`, 'success');
        } catch (e) {
            log('✗ ' + e.message);
            U.toast(e.message, 'error', 9000);
            setTimeout(() => montrerEcran(state.factures.length ? 'app' : 'welcome'), 1500);
        }
    }

    /**
     * Import des exports GoCardless. Chaque fichier est reconnu à ses colonnes,
     * l'ordre de dépôt n'a donc pas d'importance ; un même type déposé deux
     * fois remplace le précédent.
     */
    async function importerGoCardless(files) {
        if (!files || !files.length) return;
        const journal = [];
        const recus = {};

        try {
            for (const file of files) {
                const rows = await lireFichier(file);
                if (!rows.length) { journal.push(`${file.name} : fichier vide`); continue; }

                const type = PR.detecterType(Object.keys(rows[0]));
                if (!type) { journal.push(`${file.name} : type non reconnu, ignoré`); continue; }

                switch (type) {
                    case 'paiements':   recus.paiements = PR.normaliserPaiements(rows); break;
                    case 'clients':     recus.clients = PR.normaliserClients(rows); break;
                    case 'mandats':     recus.mandats = PR.normaliserMandats(rows); break;
                    case 'abonnements': recus.abonnements = PR.normaliserAbonnements(rows); break;
                    case 'versements':  recus.versements = PR.normaliserVersements(rows); break;
                }
                journal.push(`${file.name} : ${type} — ${U.nombre(rows.length)} lignes`);
            }

            if (!Object.keys(recus).length) {
                U.toast("Aucun export GoCardless reconnu. Attendus : Payments, Customers, "
                    + "Subscriptions, Mandates, Payouts.", 'error', 9000);
                return;
            }

            const g = state.gcl;
            Object.assign(g, recus);
            g.fichiers = [...new Set([...(g.fichiers || []), ...journal])];
            if (recus.paiements) g.unite = null;   // ré-évaluer l'unité sur les nouveaux montants

            recalculerPrelevements();
            await sauverGoCardless();
            proposerReprise();

            if (!g.paiements.length && g.versements.length) {
                U.toast(`${U.nombre(g.versements.length)} versements reçus en banque. `
                    + "Pour le détail apprenant par apprenant, ajoutez l'export Payments "
                    + "et l'export Customers.", 'success', 9000);
            } else if (!g.paiements.length) {
                U.toast("Aucun prélèvement chargé : l'export Payments est indispensable.", 'error', 9000);
            } else {
                U.toast(`${U.nombre(state.apprenants.length)} apprenants reconstitués sur `
                    + `${U.nombre(g.paiements.length)} prélèvements.`, 'success', 7000);
            }
            ouvrirOnglet('prelevements');
        } catch (e) {
            U.toast(e.message, 'error', 9000);
        }
    }

    async function sauverGoCardless() {
        try {
            const g = state.gcl;
            await S.set(S.KEYS.gocardless, {
                paiements: g.paiements.map(serialiser),
                clients: g.clients.map(serialiser),
                mandats: g.mandats.map(serialiser),
                abonnements: g.abonnements.map(serialiser),
                versements: g.versements.map(serialiser),
                fichiers: g.fichiers,
            });
        } catch (e) { console.warn('[Recouvrement] Sauvegarde GoCardless impossible', e); }
    }

    const CHAMPS_DATE_GCL = ['dateEcheance', 'dateCreation', 'dateDebut', 'dateFin'];

    function revivreGcl(o) {
        const r = { ...o };
        for (const c of CHAMPS_DATE_GCL) r[c] = r[c] ? R.parseDate(r[c]) : null;
        return r;
    }

    /**
     * Import du grand livre client.
     *
     * Deux formats sont acceptés : l'extrait comptable lettré — une ligne par
     * écriture, la facture au débit et le règlement au crédit, rattachés par la
     * lettre de lettrage — et la simple liste « numéro + date de règlement ».
     * Le premier est reconnu à ses colonnes de lettrage et de débit/crédit.
     */
    async function importerGrandLivre(file) {
        try {
            const rows = await lireFichier(file);
            if (!rows.length) { U.toast('Fichier vide.', 'error'); return; }

            // Les numéros déjà connus — Monday et Sellsy — servent d'arbitre
            // quand un libellé de virement cite plusieurs références.
            const connus = new Set();
            for (const f of state.factures) if (f.cle) connus.add(f.cle);
            for (const l of state.sellsy.lignes) if (l.cle) connus.add(l.cle);

            const lu = GL.lire(rows, { numerosConnus: connus });
            if (lu.erreur) { U.toast(lu.erreur + ' Colonnes trouvées : '
                + lu.entetes.slice(0, 10).join(', '), 'error', 12000); return; }
            if (!lu.lignes.length) {
                U.toast("Aucune facture identifiable dans ce grand livre : ni numéro de facture "
                    + "au débit, ni lettrage exploitable.", 'error', 10000);
                return;
            }

            state.grandLivre = lu.lignes.map(l => ({
                ...l,
                datePaiement: l.datePaiement ? l.datePaiement.toISOString() : null,
                dateFacture: l.dateFacture ? l.dateFacture.toISOString() : null,
                dateEcheance: l.dateEcheance ? l.dateEcheance.toISOString() : null,
                dateAvoir: l.dateAvoir ? l.dateAvoir.toISOString() : null,
            }));
            // Les références des versements GoCardless que le grand livre cite :
            // c'est par elles que l'export Payouts se rapproche de la
            // comptabilité, virement par virement.
            state.glLecture = { ...lu.stats, fichier: file.name,
                                // Quand ce fichier a été déposé : sans cette date,
                                // impossible de savoir si la balance est à jour.
                                charge: new Date().toISOString(),
                                refsVersement: [...GL.referencesVersement(lu)] };

            // Ce que ce fichier sait classer entre dans le référentiel, sans
            // jamais l'effacer : chaque extrait qualifié enrichit le suivant.
            // Ce que le fichier sait classer entre dans le référentiel comme
            // piste, jamais par-dessus une qualification validée à la main :
            // une colonne collée d'un ancien tableau ne fait pas foi contre du
            // travail vérifié.
            const appris = GL.referentielDepuis(lu.lignes, state.rules);
            const avant = Object.keys(state.qualifRef).length;
            for (const [cle, v] of Object.entries(appris)) {
                const dejaLa = state.qualifRef[cle];
                const valide = dejaLa && typeof dejaLa !== 'string' && dejaLa.source === 'valide';
                if (!valide && typeof dejaLa !== 'string') state.qualifRef[cle] = v;
                else if (!dejaLa) state.qualifRef[cle] = v;
            }
            state.glApprises = Object.keys(state.qualifRef).length - avant;

            // Ce que la balance déposée apprend au-delà des factures : le
            // dispositif d'un compte client et celui d'un tiers, retenus quand
            // toutes leurs lignes connues s'accordent. C'est ce qui rattrape
            // les quatre
            // lignes sur dix qui n'ont pas de numéro de facture — règlements,
            // avoirs, soldes de compte — et dont le classement se perdait d'un
            // arrêté à l'autre. Rien n'est effacé : une balance plus récente
            // complète la précédente.
            const base = state.glAppris || { factures: {}, tiers: {}, comptes: {} };
            const fusion = (ancien, nouveau) => {
                const out = { ...(ancien || {}) };
                for (const [k, v] of Object.entries(nouveau || {})) out[k] = v;
                return out;
            };
            const avantT = Object.keys(base.tiers || {}).length;
            const avantC = Object.keys(base.comptes || {}).length;
            state.glAppris = {
                factures: fusion(base.factures, Object.fromEntries(
                    Object.entries(appris).map(([k, v]) => [k, v.fin]))),
                tiers: fusion(base.tiers, lu.apprisTiers),
                comptes: fusion(base.comptes, lu.apprisComptes),
            };
            state.glApprisDelta = {
                tiers: Object.keys(state.glAppris.tiers).length - avantT,
                comptes: Object.keys(state.glAppris.comptes).length - avantC,
            };
            try { await S.set('rec_gl_appris', state.glAppris); } catch { /* ignore */ }

            // Les créances ouvertes sont la matière de la balance âgée
            // comptable : elles sont conservées à part, le classement par
            // financement dépendant de Monday et de Sellsy, qui bougent.
            // Les écritures à plat : c'est elles qui portent les règlements, et
            // donc le classement de ce qui rentre.
            state.glLignes = GL.ecrituresAPlat(lu);

            // LA DATE D'ARRÊTÉ DE LA BALANCE COMPTABLE.
            //
            // La dernière écriture que le FICHIER contient, sans dépasser le
            // jour du dépôt — un exercice court parfois sur l'année suivante et
            // le fichier peut porter des écritures futures.
            //
            // La balance vieillissait ses créances à la date du jour, alors que
            // l'instantané du grand livre, lui, ne bouge plus entre deux
            // dépôts : un jour d'écart déplaçait déjà 62 424 € du non échu vers
            // l'échu, et l'écart grandissait tout seul chaque jour. La page
            // publiée arrête sa balance de la même façon.
            //
            // La date se lit sur les lignes du fichier, pas sur les écritures
            // retenues : toutes les lignes lues ne deviennent pas des
            // écritures de compte client, et la dernière journée du grand
            // livre se perdait d'un jour quand elle ne portait que des lignes
            // écartées.
            state.glLecture.arrete = jourISO((() => {
                const colonne = Object.keys(rows[0] || {}).find(h => R.norm(h) === 'date') || 'Date';
                let d = null;
                for (const r of rows) { const v = R.parseDate(r[colonne]); if (v && (!d || v > d)) d = v; }
                const jour = R.stripTime(new Date());
                return (!d || d > jour) ? jour : d;
            })());


            const iso = jourISO;
            state.glOuvertes = GL.creancesOuvertes(lu).map(c => ({
                ...c, dateFacture: iso(c.dateFacture), dateEcheance: iso(c.dateEcheance),
            }));
            // L'inventaire complet des factures, soldées comprises : la balance
            // n'en a pas besoin, l'export si — c'est lui qui doit rendre compte
            // de chaque facture lue, de son classement et de son échéance.
            state.glToutes = GL.facturesToutes(lu).map(c => ({
                ...c, dateFacture: iso(c.dateFacture), dateEcheance: iso(c.dateEcheance),
                dateReglement: iso(c.dateReglement), dateAvoir: iso(c.dateAvoir),
            }));

            await S.set(S.KEYS.grandLivre, state.grandLivre);
            await S.set('rec_gl_lecture', state.glLecture);
            await S.set('rec_gl_ouvertes', state.glOuvertes);
            await S.set('rec_gl_factures', state.glToutes);
            await S.set('rec_gl_lignes', state.glLignes.map(l => ({
                ...l, date: jourISO(l.date) })));
            await S.set('rec_qualif_ref', state.qualifRef);
            recalculer({ conserverPeriode: true });
            rendreHistoriqueImports();

            const st = state.glStats || {};
            const l = lu.stats;
            U.toast(`Grand livre ${l.comptable ? 'comptable' : ''} intégré : `
                + `${U.nombre(l.nbFactures)} factures sur ${U.nombre(l.nbLignes)} écritures`
                + (l.numerosExtraits ? ` (dont ${U.nombre(l.numerosExtraits)} numéros lus dans le libellé)` : '')
                + `, `
                + `${U.nombre(l.nbSoldeesParReglement)} soldées par règlement`
                + (l.nbSoldeesParAvoir ? `, ${U.nombre(l.nbSoldeesParAvoir)} par avoir` : '')
                + (l.nbOuvertes ? `, ${U.nombre(l.nbOuvertes)} encore ouvertes` : '')
                + (state.glBalance ? ` — ${U.euros(state.glBalance.total.total)} de reste dû comptable` : '')
                + (state.glApprises ? `. ${U.nombre(state.glApprises)} nouvelles qualifications retenues `
                    + `(${U.nombre(Object.keys(state.qualifRef).length)} au total)` : '')
                + `. ${U.nombre(st.rapprochees || 0)} retrouvées dans Monday`
                + (st.completees ? `, ${U.nombre(st.completees)} dates complétées` : '')
                + (st.remplacees ? `, ${U.nombre(st.remplacees)} remplacées` : '') + '.',
                'success', 12000);
        } catch (e) {
            U.toast(e.message, 'error', 9000);
        }
    }

    // ══════════════════════════════════════════════
    //  Persistance
    // ══════════════════════════════════════════════

    async function sauverFactures() {
        try { await S.set(S.KEYS.factures, state.brutes.map(serialiser)); }
        catch (e) { console.warn('[Recouvrement] Sauvegarde impossible', e); }
    }
    async function sauverBoards() {
        try { await S.set(S.KEYS.boards, state.boards.map(b => ({ ...b, columns: b.columns || null }))); }
        catch (e) { console.warn('[Recouvrement] Sauvegarde des tableaux impossible', e); }
    }
    async function sauverReglages() {
        try {
            await S.set(S.KEYS.settings, {
                token: $('#monday-remember') && $('#monday-remember').checked === false ? '' : state.token,
                options: state.options,
            });
        } catch (e) { console.warn('[Recouvrement] Sauvegarde des réglages impossible', e); }
    }
    async function sauverRegles() {
        try { await S.set(S.KEYS.rules, state.rules); } catch { /* ignore */ }
    }

    // ══════════════════════════════════════════════
    //  Exports
    // ══════════════════════════════════════════════

    function lignesExport(factures) {
        return factures.map(f => ({
            'Numéro de facture': f.numero,
            'Client': f.client,
            'Type de financement': R.getRule(f.financement, state.rules).label,
            'Montant': f.montant,
            'Reste dû': f.encours,
            'Date de facture': f.dateFacture ? U.dateFR(f.dateFacture) : '',
            'Début de formation': f.dateDebutFormation ? U.dateFR(f.dateDebutFormation) : '',
            'Fin de formation': f.dateFinFormation ? U.dateFR(f.dateFinFormation) : '',
            'Date d\'échéance': f.dateEcheance ? U.dateFR(f.dateEcheance) : '',
            'Origine échéance': f.echeanceOrigine || '',
            // De quoi refaire le calcul à la main : la date de départ retenue,
            // et la règle qui lui a été appliquée.
            'Échéance calculée sur': f.echeanceBase
                ? ({ dateFacture: 'date de facture', dateDebutFormation: 'début de formation',
                     dateFinFormation: 'fin de formation',
                     dateFactureFacturation: 'date de facture de la facturation',
                     'colonne Monday': 'date d’échéance de Monday' }[f.echeanceBase] || f.echeanceBase)
                : '',
            'Échéance portée par Monday': f.dateEcheanceSource ? U.dateFR(f.dateEcheanceSource) : '',
            'Financement déduit de': f.origineFinancement || '',
            'Règle appliquée': R.getRule(f.financement, state.rules).note || '',
            'Date de paiement': f.datePaiement ? U.dateFR(f.datePaiement) : '',
            'Date contrôle paiement': f.dateControlePaiement ? U.dateFR(f.dateControlePaiement) : '',
            'Retard (jours)': f.retardJours,
            'Antériorité': f.bucket ? f.bucket.label : '',
            'État': f.etat,
            'Tableau': f.board,
            'Groupe': f.groupe,
            'Groupe d\'origine': f.groupeOrigine,
            'Périmètre': f.perimetre,
            'Propriétaire': f.proprietaire,
            'Statut Monday': f.statut,
        }));
    }

    /**
     * Les filtres en vigueur, en clair.
     *
     * L'export porte la vue, filtres compris — c'est voulu, mais un classeur
     * qui ne dit pas sur quoi il porte se relit mal trois semaines plus tard,
     * et fait croire à des factures manquantes.
     */
    function resumeFiltresExport() {
        const f = state.filtres, out = [];
        const total = (state.factures || []).length;
        const mois = f.mois ? [...f.mois].sort() : null;
        out.push({ 'Filtre': 'Période',
            'Valeur': mois && mois.length
                ? (mois.length === 1 ? U.moisLabel(mois[0])
                    : U.moisLabel(mois[0]) + ' → ' + U.moisLabel(mois[mois.length - 1])
                      + ` (${mois.length} mois)`)
                : 'tous les mois' });
        out.push({ 'Filtre': 'Mois basé sur',
            'Valeur': f.baseMois === 'facture' ? 'la date de facture'
                : f.baseMois === 'paiement' ? 'la date de paiement' : "l'échéance" });
        out.push({ 'Filtre': 'Arrêté au', 'Valeur': U.dateFR(f.dateRef) });
        out.push({ 'Filtre': 'Périmètre', 'Valeur': f.perimetre || 'Tous' });
        if (f.financements && f.financements.size) out.push({ 'Filtre': 'Financements',
            'Valeur': [...f.financements].map(k => R.getRule(k, state.rules).label).join(', ') });
        if (f.etats && f.etats.size) out.push({ 'Filtre': 'États', 'Valeur': [...f.etats].join(', ') });
        if (f.etapes && f.etapes.size) out.push({ 'Filtre': 'Étapes du circuit', 'Valeur': [...f.etapes].join(', ') });
        if (f.boards && f.boards.size) out.push({ 'Filtre': 'Tableaux', 'Valeur': [...f.boards].join(', ') });
        if (f.client) out.push({ 'Filtre': 'Client', 'Valeur': f.client });
        if (f.recherche) out.push({ 'Filtre': 'Recherche', 'Valeur': f.recherche });
        if (f.bucket) out.push({ 'Filtre': "Tranche d'ancienneté", 'Valeur': f.bucket });
        if (f.sansEcheance) out.push({ 'Filtre': 'Échéance', 'Valeur': 'seulement les factures non datées' });
        out.push({ 'Filtre': '—', 'Valeur': '' });
        out.push({ 'Filtre': 'Factures exportées',
            'Valeur': `${facturesFiltrees().length} sur ${total} dans l'application` });
        out.push({ 'Filtre': 'Pour tout exporter',
            'Valeur': 'cliquez « Réinitialiser » dans la barre de filtres, puis relancez l’export' });
        return out;
    }

    function exporterExcel() {
        const data = facturesFiltrees();
        if (!data.length) { U.toast('Aucune donnée à exporter.', 'error'); return; }

        const wb = XLSX.utils.book_new();
        // En tête du classeur : sur quoi il porte. Sans cette feuille, un
        // export filtré passe pour un export complet.
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumeFiltresExport()), 'Filtres appliqués');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lignesExport(data)), 'Factures');

        // Synthèse
        const v = X.vueEnsemble(data, state.filtres.dateRef);
        const synthese = [
            { Indicateur: "Version de l'application", Valeur: VERSION + ' — ' + VERSION_DATE },
            { Indicateur: 'Factures analysées', Valeur: v.total },
            { Indicateur: 'Total facturé (€)', Valeur: Math.round(v.totalEuros) },
            { Indicateur: 'Factures en retard', Valeur: v.nbEnRetard },
            { Indicateur: 'Montant en retard (€)', Valeur: Math.round(v.eurosEnRetard) },
            { Indicateur: '% en recouvrement (nombre)', Valeur: +v.tauxNb.toFixed(2) },
            { Indicateur: '% du facturé en retard', Valeur: +v.tauxEuros.toFixed(2) },
            { Indicateur: '% en retard sur les factures échues du mois (nombre)', Valeur: +v.tauxCohorteNb.toFixed(2) },
            { Indicateur: '% en retard sur les factures échues du mois (€)', Valeur: +v.tauxCohorteEuros.toFixed(2) },
            { Indicateur: "Réglé avant l'échéance — nombre", Valeur: v.nbRegleATemps },
            { Indicateur: "Réglé avant l'échéance — % (nombre)", Valeur: +v.tauxRegleATempsNb.toFixed(2) },
            { Indicateur: "Réglé avant l'échéance — % (€)", Valeur: +v.tauxRegleATempsEuros.toFixed(2) },
            { Indicateur: 'Récupéré par le recouvrement — % (€)', Valeur: +v.tauxRegleRetardEuros.toFixed(2) },
            { Indicateur: 'Reste à recouvrer — % (€)', Valeur: +v.tauxResteEuros.toFixed(2) },
            { Indicateur: 'Jamais passé par le recouvrement — % (€)', Valeur: +v.tauxHorsRecouvrementEuros.toFixed(2) },
            { Indicateur: 'Retard moyen (jours)', Valeur: v.retardMoyen == null ? '' : Math.round(v.retardMoyen) },
            { Indicateur: 'Retard médian (jours)', Valeur: v.retardMedian == null ? '' : Math.round(v.retardMedian) },
            { Indicateur: 'Retard moyen pondéré € (jours)', Valeur: v.retardMoyenPondere == null ? '' : Math.round(v.retardMoyenPondere) },
            { Indicateur: 'Retard moyen au paiement (jours)', Valeur: v.retardMoyenPaiement == null ? '' : Math.round(v.retardMoyenPaiement) },
            { Indicateur: 'Délai moyen facture → règlement (jours)', Valeur: v.delaiPaiementMoyen == null ? '' : Math.round(v.delaiPaiementMoyen) },
            { Indicateur: 'Reste à encaisser (€)', Valeur: Math.round(v.encoursTotal) },
            { Indicateur: 'Arrêté au', Valeur: U.dateFR(state.filtres.dateRef) },
        ];
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(synthese), 'Synthèse');

        // Par mois
        const mois = X.parMois(data, state.filtres.baseMois).map(m => ({
            'Mois': U.moisLabel(m.mois),
            'Factures échues': m.assietteNb,
            'Montant échu (€)': Math.round(m.assietteEur),
            'Payées à temps': m.nbPayeeATemps,
            'Payées en retard': m.nbPayeeRetard,
            'Encore en retard': m.nbEnRetard,
            'Montant en retard (€)': Math.round(m.eurEnRetard),
            '% en retard (nombre)': +m.tauxNb.toFixed(2),
            '% en retard (€)': +m.tauxEur.toFixed(2),
            '% encore impayé (€)': +m.tauxImpayeEur.toFixed(2),
            'Retard moyen (j)': m.retardMoyen == null ? '' : Math.round(m.retardMoyen),
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mois), 'Par mois');

        // Par financement
        const fins = X.parFinancement(data, state.rules, state.filtres.dateRef).map(r => ({
            'Type de financement': r.label,
            'Périmètre': r.perimetre,
            'Factures': r.nbTotal,
            'Total facturé (€)': Math.round(r.eurTotal),
            'En retard (nombre)': r.nbEnRetard,
            'Montant en retard (€)': Math.round(r.eurEnRetard),
            '% en retard (nombre)': +r.tauxNb.toFixed(2),
            '% en retard (€)': +r.tauxEur.toFixed(2),
            '% en retard sur les factures échues du mois (€)': +r.tauxCohorteEur.toFixed(2),
            "Réglé avant l'échéance (nombre)": r.nbRegleATemps,
            "Réglé avant l'échéance — % (€)": +r.tauxRegleATempsEur.toFixed(2),
            'Retard moyen (j)': r.retardMoyen == null ? '' : Math.round(r.retardMoyen),
            'Retard au paiement (j)': r.retardMoyenPaiement == null ? '' : Math.round(r.retardMoyenPaiement),
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fins), 'Par financement');

        // Répartition hors / en recouvrement, à plat
        const dims = state.ui.repartitionDims.split(',').map(k => DIMENSIONS[k]).filter(Boolean);
        const repartition = [];
        (function aplatir(noeuds) {
            for (const n of noeuds) {
                repartition.push({
                    'Niveau': DIMENSIONS[n.dimension] ? DIMENSIONS[n.dimension].titre : n.dimension,
                    'Libellé': n.label,
                    'Factures': n.nb,
                    'Montant total (€)': Math.round(n.total),
                    'Hors recouvrement (€)': Math.round(n.eurHorsRecouvrement),
                    'dont réglé (€)': Math.round(n.eurRegle),
                    'dont non échu (€)': Math.round(n.eurNonEchu),
                    'En recouvrement (€)': Math.round(n.eurEnRecouvrement),
                    'Reste dû (€)': Math.round(n.encoursEnRecouvrement),
                    '% du facturé en retard': +n.tauxEur.toFixed(2),
                    'Retard moyen (j)': n.retardMoyen == null ? '' : Math.round(n.retardMoyen),
                });
                if (n.enfants.length) aplatir(n.enfants);
            }
        })(X.repartitionMontants(data, dims));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(repartition), 'Répartition');

        // Balance âgée
        const aging = X.balanceAgee(data).map(b => ({
            'Antériorité': b.label, 'Factures': b.nb, 'Montant en retard (€)': Math.round(b.euros),
            '% de l\'encours': +b.partEuros.toFixed(2),
        }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aging), 'Balance âgée');

        // Le pourquoi accompagne la balance âgée dans le classeur, plutôt que
        // de pousser cette dernière sous la ligne de flottaison à l'écran :
        // on vient sur cet onglet pour la balance, on lit les motifs après.
        const motifs = (state.motifsRows || []).map(r => ({
            'Pourquoi': libelleMotif(r.motif),
            'Colonnes d’origine': [...r.colonnes].join(' · '),
            'Factures': r.nb,
            'Reste dû': arrondi(r.total),
            'Dont échu': arrondi(r.echu),
            'Factures échues': r.nbEchu,
            'Non échu': arrondi(r.nonEchu),
            'La plus ancienne': r.plusAncienne ? U.dateFR(r.plusAncienne) : '',
        }));
        if (motifs.length) {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(motifs),
                'Pourquoi ce n’est pas payé');
        }
        const parColonne = [];
        for (const g of (state.motifsParColonne || [])) {
            for (const c of g.cats) {
                parColonne.push({
                    'Colonne de qualification': libelleColonneMotif(g.colonne),
                    'Tableaux': g.tableaux.join(' · '),
                    'Catégorie': libelleMotif(c.motif),
                    'Factures': c.nb,
                    'Part des factures': Math.round(c.partNb * 10) / 10,
                    'Reste dû': arrondi(c.total),
                    'Part du montant': Math.round(c.part * 10) / 10,
                    'Dont échu': arrondi(c.echu),
                    'Non échu': arrondi(c.nonEchu),
                    'La plus ancienne': c.plusAncienne ? U.dateFR(c.plusAncienne) : '',
                });
            }
        }
        if (parColonne.length) {
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(parColonne),
                'Pourquoi — par colonne');
        }

        const nom = `Suivi_Recouvrement_Liora_${new Date().toISOString().slice(0, 10)}.xlsx`;
        XLSX.writeFile(wb, nom);
        // Dire combien, et sur combien : c'est la seule façon de voir tout de
        // suite qu'un filtre restreint l'export.
        const total = (state.factures || []).length;
        U.toast(data.length < total
            ? `${U.nombre(data.length)} factures exportées sur ${U.nombre(total)} — `
              + `l'export porte la vue filtrée. La feuille « Filtres appliqués » dit lesquels ; `
              + `« Réinitialiser » les enlève.`
            : `${U.nombre(data.length)} factures exportées — tout le portefeuille.`,
            'success', data.length < total ? 12000 : 6000);
    }

    /**
     * Les versements GoCardless, en trois feuilles.
     *
     * Le détail virement par virement pour pointer le relevé bancaire, la
     * synthèse mensuelle pour suivre les frais, et la liste de ce que le grand
     * livre chargé ne cite pas — la piste des virements encore à ventiler.
     */
    function exporterVersements() {
        const v = state.gcl.versements || [];
        if (!v.length) { U.toast('Aucun versement à exporter.', 'error'); return; }
        const a = PR.analyserVersements(v);
        const wb = XLSX.utils.book_new();

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(v.map(x => ({
            'Référence du virement': x.reference || '',
            'Identifiant GoCardless': x.id,
            'Arrivé en banque': x.dateArrivee ? U.dateFR(x.dateArrivee) : '',
            'Créé le': x.dateCreation ? U.dateFR(x.dateCreation) : '',
            'Net reçu (€)': x.montant,
            'Prélevé aux clients (€)': x.montantBrut,
            'Frais GoCardless (€)': x.frais,
            'Devise': x.devise,
            'Statut': x.statut,
            'Compte bancaire': x.compteBancaire,
        }))), 'Versements');

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(a.parMois.map(m => ({
            'Mois': m.mois,
            'Nombre de virements': m.nb,
            'Net reçu (€)': Math.round(m.net * 100) / 100,
            'Prélevé aux clients (€)': Math.round(m.brut * 100) / 100,
            'Frais GoCardless (€)': Math.round(m.frais * 100) / 100,
            'Part des frais': m.brut ? +(m.frais / m.brut).toFixed(4) : '',
        }))), 'Par mois');

        const refs = state.glLecture ? new Set(state.glLecture.refsVersement || []) : new Set();
        const r = PR.rapprocherVersements(v, refs);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            refs.size
                ? r.absents.map(x => ({
                    'Référence du virement': x.reference || x.id,
                    'Arrivé en banque': x.dateArrivee ? U.dateFR(x.dateArrivee) : '',
                    'Net reçu (€)': x.montant,
                    'Prélevé aux clients (€)': x.montantBrut,
                    'Frais GoCardless (€)': x.frais,
                    'Compte bancaire': x.compteBancaire,
                    'Lecture': "Référence absente du grand livre chargé — à confirmer sur un "
                        + "grand livre complet, un extrait de créances ouvertes ne portant pas "
                        + "les écritures lettrées",
                }))
                : [{ 'Lecture': "Aucun grand livre chargé : le rapprochement n'a pas pu être fait." }]
        ), 'À ventiler');

        const nom = `Versements_GoCardless_${new Date().toISOString().slice(0, 10)}.xlsx`;
        XLSX.writeFile(wb, nom);
        U.toast(`${U.nombre(v.length)} versements exportés — ${nom}`, 'success', 7000);
    }

    function exporterApprenants() {
        if (!state.apprenants.length) { U.toast('Aucun apprenant à exporter.', 'error'); return; }
        const rows = state.apprenants.map(a => ({
            'Apprenant': a.nom,
            'E-mail': a.email,
            'Identifié par': a.email ? 'E-mail' : (a.identifieParNom ? 'Nom' : 'Identifiant GoCardless'),
            'État': a.etat,
            'Prélèvements présentés': a.nbPresentes,
            'Encaissés': a.nbSucces,
            'Rejets': a.nbEchecs,
            '% de rejet': +a.tauxEchec.toFixed(2),
            'Rang du 1er rejet': a.rangPremierEchec || '',
            'Délai avant 1er rejet (j)': a.delaiPremierEchec == null ? '' : a.delaiPremierEchec,
            'Montant encaissé (€)': Math.round(a.montantEncaisse),
            'Montant rejeté (€)': Math.round(a.montantEchoue),
            'Premier prélèvement': a.datePremier ? U.dateFR(a.datePremier) : '',
            'Dernier prélèvement': a.dateDernier ? U.dateFR(a.dateDernier) : '',
            'Motifs de rejet': a.motifs.join(' · '),
        }));

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Apprenants');

        const st = PR.statistiques(state.apprenants, state.gcl.paiements);
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
            { Indicateur: 'Apprenants', Valeur: st.nbApprenants },
            { Indicateur: 'Abonnements', Valeur: st.nbAbonnements },
            { Indicateur: 'Sans incident', Valeur: st.nbSansIncident },
            { Indicateur: 'Sans incident — %', Valeur: +st.partSansIncident.toFixed(2) },
            { Indicateur: 'Avec incident', Valeur: st.nbAvecIncident },
            { Indicateur: 'En difficulté', Valeur: st.nbEnDifficulte },
            { Indicateur: 'Incidents rattrapés — %', Valeur: +st.partRattrapes.toFixed(2) },
            { Indicateur: 'Taux de rejet des prélèvements — %', Valeur: +st.tauxEchecPrelevements.toFixed(2) },
            { Indicateur: 'Délai médian avant 1er rejet (j)', Valeur: st.delaiMedianPremierEchec == null ? '' : Math.round(st.delaiMedianPremierEchec) },
            { Indicateur: 'Rang médian du 1er rejet', Valeur: st.rangMedianPremierEchec || '' },
            { Indicateur: 'Montant encaissé (€)', Valeur: Math.round(st.montantEncaisse) },
            { Indicateur: 'Montant rejeté (€)', Valeur: Math.round(st.montantEchoue) },
            { Indicateur: 'Montant à risque (€)', Valeur: Math.round(st.montantARisque) },
        ]), 'Synthèse');

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
            PR.survie(state.apprenants, 24).map(p => ({
                'Mois depuis le 1er prélèvement': p.mois,
                'Sans incident (%)': +p.survie.toFixed(2),
                'Apprenants observés': p.aRisque,
                'Premiers rejets': p.evenements,
            }))), 'Survie');

        XLSX.writeFile(wb, `Prelevements_Liora_${new Date().toISOString().slice(0, 10)}.xlsx`);
        U.toast('Export généré.', 'success');
    }

    function exporterListe(factures, titre) {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lignesExport(factures)), 'Factures');
        XLSX.writeFile(wb, `Recouvrement_${(titre || 'liste').replace(/[^\w]+/g, '_')}.xlsx`);
    }

    // ══════════════════════════════════════════════
    //  Navigation
    // ══════════════════════════════════════════════

    function montrerEcran(nom) {
        $$('.screen').forEach(s => s.classList.remove('active'));
        const el = $('#' + nom + '-screen');
        if (el) el.classList.add('active');
        window.scrollTo(0, 0);
        // Les puces ne se mesurent qu'une fois l'écran affiché : tant qu'il
        // est masqué, toutes les largeurs valent zéro et rien n'est masqué.
        if (nom === 'app') requestAnimationFrame(() => {
            mesurerNavbar();
        });
    }

    function ouvrirOnglet(nom) {
        state.ui.onglet = nom;
        $$('.nav-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === nom));
        $$('.tab-content').forEach(c => c.classList.toggle('active', c.id === 'tab-' + nom));
        // La barre de filtres n'a pas de sens sur l'onglet Données
        // Le contrôle Sellsy porte sur la totalité des factures : un filtre y
        // ferait passer pour manquantes celles qu'il vient d'écarter.
        // Le pilotage, lui, lit la comptabilité et porte SA PROPRE barre : la
        // barre commune filtre des factures Monday qui ne le concernent pas,
        // et la laisser visible ferait croire qu'elle agit sur ses chiffres.
        $('#filters-wrap').classList.toggle('hidden',
            nom === 'donnees' || nom === 'prelevements' || nom === 'sellsy' || nom === 'filiz'
            || nom === 'pilotage');
        // Le relevé comptable se lit à la première ouverture, et une seule
        // fois : il pèse quelques centaines de kilo-octets et ne change qu'au
        // dépôt d'un nouveau grand livre.
        if (nom === 'pilotage' && window.LioraPilotage) window.LioraPilotage.ouvrir();
        if (nom === 'operationnel' && window.LioraOperationnel)
            window.LioraOperationnel.ouvrir(facturesFiltrees());
        rendreTout();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // ══════════════════════════════════════════════
    //  Éditeur de règles
    // ══════════════════════════════════════════════

    function ouvrirEditeurRegles() {
        const bases = [
            ['dateFacture', 'Date de facture'],
            ['dateFinFormation', 'Fin de formation'],
            ['dateDebutFormation', 'Début de formation'],
        ];
        const html = `
            <p class="fv-hint">L'échéance est calculée en ajoutant un nombre de jours à une date de référence. Les modifications s'appliquent immédiatement et sont conservées sur ce poste.</p>
            <table class="data-table rules-editor">
                <thead><tr><th>Type de financement</th><th>Date de référence</th><th>Jours</th><th>Repli</th><th>Jours repli</th></tr></thead>
                <tbody>
                ${state.rules.map((r, i) => `
                    <tr>
                        <td>${U.escapeHtml(r.label)}</td>
                        <td><select class="input input-sm" data-r="${i}" data-k="base">${bases.map(b => `<option value="${b[0]}"${r.base === b[0] ? ' selected' : ''}>${b[1]}</option>`).join('')}</select></td>
                        <td><input class="input input-sm input-num" type="number" data-r="${i}" data-k="jours" value="${r.jours}"></td>
                        <td><select class="input input-sm" data-r="${i}" data-k="fallback"><option value="">— aucun —</option>${bases.map(b => `<option value="${b[0]}"${r.fallback === b[0] ? ' selected' : ''}>${b[1]}</option>`).join('')}</select></td>
                        <td><input class="input input-sm input-num" type="number" data-r="${i}" data-k="fallbackJours" value="${r.fallbackJours != null ? r.fallbackJours : r.jours}"></td>
                    </tr>`).join('')}
                </tbody>
            </table>`;

        const body = U.modal('Règles de date d\'échéance', html, [
            {
                label: 'Rétablir les règles Liora', onClick: async () => {
                    state.rules = R.DEFAULT_ECHEANCE_RULES.map(r => ({ ...r }));
                    await sauverRegles();
                    recalculer({ conserverPeriode: true });
                    U.toast('Règles rétablies.', 'success');
                },
            },
            { label: 'Fermer', primary: true },
        ]);

        $$('[data-r]', body).forEach(inp => inp.addEventListener('change', async () => {
            const r = state.rules[+inp.dataset.r];
            const k = inp.dataset.k;
            r[k] = (k === 'jours' || k === 'fallbackJours') ? (parseInt(inp.value, 10) || 0) : (inp.value || null);
            await sauverRegles();
            recalculer({ conserverPeriode: true });
        }));
    }

    // ══════════════════════════════════════════════
    //  Jeu de démonstration
    // ══════════════════════════════════════════════

    function genererDemo() {
        const clients = ['ASSURANCES MERIDIO', 'BANQUE CASTELAN', 'MFP VALBREUSE', 'AEROPORTS DE LOIRE', 'HYDRIA INTERNATIONAL',
            'CREDIT MUTUALISTE DU NORD', 'BERTRAND HUNT CONSEIL', 'MISSIONEA', 'ARTIGAZ', 'UNIVERSERV Sarl',
            'CABINET LACOMBE-ROY', 'Marie Dupont', 'Karim Benali', 'Sophie Legrand', 'Thomas Moreau', 'Inès Rossi'];
        const config = [
            { board: '1.2. Entreprise - Recouvrement', role: 'recouvrement', source: 'recouvrement', perimetre: 'Corporate', fins: ['B2B', 'ETAT', 'INTERCO'], groupes: ['1.2.1. Relance 1', '1.2.2. Relance 2', '1.2.3. Mise en demeure'], poids: 26 },
            { board: '1.1. Entreprise - ADV', role: 'adv', source: 'adv', perimetre: 'Corporate', fins: ['BTC_ENTREPRISE', 'B2B'], groupes: ['1.1.1. Factures non conformes', '1.1.2. Factures incomplètes (Mail)', '1.1.5. Factures en cours'], poids: 30 },
            { board: '1.0. Entreprise - Tampon', role: 'tampon', source: 'adv', perimetre: 'Corporate', fins: ['BTC_ENTREPRISE'], groupes: ['1.0.1. Arrivées'], poids: 8 },
            { board: '1.3. Entreprise - OPCO', role: 'opco', source: 'opco', perimetre: 'Corporate', fins: ['OPCO'], groupes: ['1.3.1. Dossiers déposés'], poids: 18 },
            { board: '2.2. Financement CPF', role: 'b2c', source: 'b2c', perimetre: 'B2C', fins: ['CPF'], groupes: ['2.2.1. En cours'], poids: 20 },
            { board: '2.3. Financement pôle emploi : AIF / POEI', role: 'b2c', source: 'b2c', perimetre: 'B2C', fins: ['AIF', 'POEI'], groupes: ['2.3.1. AIF'], poids: 12 },
            { board: '2.4. Financement complexe : REGION / TRANSITION / AGEFIPH', role: 'b2c', source: 'b2c', perimetre: 'B2C', fins: ['REGION', 'TRANSITION', 'AGEFIPH'], groupes: ['2.4.1. Instruction'], poids: 10 },
            { board: '2.1. Financement Personnel', role: 'b2c', source: 'b2c', perimetre: 'B2C', fins: ['BTC_PERSO'], groupes: ['2.1.1. Échéancier'], poids: 8 },
        ];

        let seed = 20260828;
        const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
        const pick = a => a[Math.floor(rnd() * a.length)];

        const brutes = [];
        const aujourdhui = R.stripTime(new Date());
        let n = 1000;

        for (const cfg of config) {
            for (let i = 0; i < cfg.poids * 6; i++) {
                const moisAvant = Math.floor(rnd() * 20);
                const dateFacture = new Date(aujourdhui.getFullYear(), aujourdhui.getMonth() - moisAvant, 1 + Math.floor(rnd() * 27));
                const finFormation = R.addDays(dateFacture, -Math.floor(rnd() * 20));
                const fin = pick(cfg.fins);
                const montant = Math.round((400 + rnd() * 14000) / 10) * 10;

                // Probabilité de règlement d'autant plus forte que la facture est ancienne
                const proba = Math.min(0.94, 0.25 + moisAvant * 0.075);
                const paye = rnd() < proba;
                const rule = R.getRule(fin);
                const base = rule.base === 'dateFacture' ? dateFacture : finFormation;
                const echeance = R.addDays(base, rule.jours);

                let datePaiement = null, dateControle = null;
                if (paye) {
                    const derive = Math.round((rnd() - 0.66) * 75);
                    datePaiement = R.addDays(echeance, derive);
                    if (datePaiement > aujourdhui) datePaiement = R.addDays(aujourdhui, -Math.floor(rnd() * 10));
                    // Une part des règlements n'a pas de date réelle : seule la validation existe
                    if (rnd() < 0.3) { dateControle = R.addDays(datePaiement, 3 + Math.floor(rnd() * 20)); datePaiement = null; }
                }

                const numero = 'FACT-' + String(dateFacture.getFullYear()).slice(2)
                    + String(dateFacture.getMonth() + 1).padStart(2, '0') + '-' + String(n++).padStart(5, '0');

                brutes.push(I.buildFacture({
                    numero, client: pick(clients), montant,
                    dateFacture, dateFinFormation: finFormation,
                    dateDebutFormation: R.addDays(finFormation, -35),
                    datePaiement, dateControlePaiement: dateControle,
                    financement: R.getRule(fin).label,
                    proprietaire: pick(['C. N.', 'D. M.', 'Z. T.', 'L. R.']),
                    statut: paye ? 'Payée' : '',
                }, {
                    boardId: 'file:' + cfg.board, boardName: cfg.board, role: cfg.role,
                    source: cfg.source, perimetre: cfg.perimetre, financementDefaut: fin,
                    groupTitle: pick(cfg.groupes), itemId: 'demo' + n, itemName: numero,
                }));
            }
        }

        // Tableau « ALL - Factures payées » : reprend les factures réglées.
        // Comme dans les tableaux réels, les plus anciennes sont rangées dans le
        // groupe « payées avant import » : elles étaient déjà soldées quand le
        // circuit de recouvrement a été mis en place.
        const payees = brutes.filter(f => f.datePaiement || f.dateControlePaiement);
        const seuilImport = R.addDays(aujourdhui, -450);
        for (const f of payees) {
            const regle = f.datePaiement || f.dateControlePaiement;
            const avantImport = regle < seuilImport;
            brutes.push(I.buildFacture({
                numero: f.numero, client: f.client, montant: f.montant,
                dateFacture: f.dateFacture, datePaiement: f.datePaiement,
                dateControlePaiement: f.dateControlePaiement,
                financement: f.financementBrut, groupeOrigine: f.board, statut: 'Payée',
            }, {
                boardId: 'file:0.1. ALL - Factures payées', boardName: '0.1. ALL - Factures payées',
                role: 'payees', source: 'payees', perimetre: 'Tous', financementDefaut: null,
                groupTitle: avantImport
                    ? '0.1.2. Factures payées avant import + Entre process ADV et recouvrement'
                    : '0.1.1. Factures Payées ADV',
                itemId: 'pay' + f.itemId, itemName: f.numero,
            }));
        }

        // La marque est posée AVANT le calcul : tout ce qui s'affiche
        // ensuite en découle, bandeau compris.
        state.demo = true;
        state.brutes = brutes;
        state.boards = [...new Set(brutes.map(f => f.board))].map(name => {
            const s = brutes.find(f => f.board === name);
            return { id: 'file:' + name, name, itemsCount: brutes.filter(f => f.board === name).length,
                workspace: 'Démonstration', role: s.role, perimetre: s.perimetre, source: s.source,
                financementDefaut: null, actif: true, columns: null, mapping: null,
                charge: brutes.filter(f => f.board === name).length };
        });
        recalculer();
        montrerEcran('app');
        majBandeauDemo();
        U.toast('Jeu de démonstration chargé — les données sont fictives.', 'info', 7000);
    }

    // ══════════════════════════════════════════════
    //  Événements
    // ══════════════════════════════════════════════

    function brancherEvenements() {
        // ── Écran d'accueil ──
        $('#btn-token-visible').addEventListener('click', () => basculerVisibilite('#monday-token'));
        $('#btn-settings-token-visible').addEventListener('click', () => basculerVisibilite('#settings-token'));

        $('#btn-monday-connect').addEventListener('click', async () => {
            const token = $('#monday-token').value.trim();
            if (await connecterMonday(token)) {
                $('#settings-token').value = token;
                await chargerListeBoards();
                montrerEcran('app');
                ouvrirOnglet('donnees');
                U.toast('Vérifiez les tableaux à suivre puis cliquez sur « Charger les tableaux cochés ».', 'info', 8000);
            }
        });
        $('#monday-token').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-monday-connect').click(); });

        $('#btn-open-saved').addEventListener('click', () => {
            recalculer();
            montrerEcran('app');
            // Sans facture enregistrée, l'onglet utile est celui des
            // prélèvements — ou celui de la balance âgée, si c'est un grand
            // livre qui a été déposé.
            if (!state.brutes.length && state.apprenants.length) ouvrirOnglet('prelevements');
            else if (!state.brutes.length && (state.glOuvertes || []).length) ouvrirOnglet('aging');
            actualiserAuDemarrageSiUtile();
        });
        $('#btn-demo').addEventListener('click', genererDemo);

        brancherZoneDepot('#welcome-drop', '#welcome-file-input', files => importerFichiers(files));
        brancherZoneDepot('#settings-drop', '#settings-file-input', files => importerFichiers(files));
        brancherZoneDepot('#gl-drop', '#gl-file-input', files => importerGrandLivre(files[0]));
        brancherZoneDepot('#sellsy-drop', '#sellsy-file-input', files => importerSellsy(files));
        $('#btn-sellsy-recharger').addEventListener('click', () => $('#sellsy-file-input-2').click());
        $('#sellsy-file-input-2').addEventListener('change', e => {
            if (e.target.files.length) importerSellsy([...e.target.files]);
            e.target.value = '';
        });
        $('#btn-sellsy-export').addEventListener('click', exporterSellsy);
        $$('#seg-sellsy-vue .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.sellsyVue = b.dataset.vue;
            state.ui.sellsyPage = 1;
            rendreTout();
        }));
        $$('#seg-sellsy-portee .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.sellsyPortee = b.dataset.portee;
            state.ui.sellsyPage = 1;
            rendreTout();
        }));

        brancherZoneDepot('#prlv-drop', '#prlv-file-input', files => importerGoCardless(files));
        brancherZoneDepot('#gcl-drop', '#gcl-file-input', files => importerGoCardless(files));
        brancherZoneDepot('#dossiers-drop', '#dossiers-file-input', files => importerDossiers(files));
        brancherZoneDepot('#sellsy-drop-2', '#sellsy-file-input-3', files => importerSellsy(files));

        $('#btn-prlv-remplacer').addEventListener('click', () => $('#prlv-file-input-2').click());
        $('#prlv-file-input-2').addEventListener('change', e => {
            if (e.target.files.length) importerGoCardless([...e.target.files]);
            e.target.value = '';
        });

        // La place disponible change avec la fenêtre : le nombre de puces
        // affichables se remesure au redimensionnement.
        let minuteurPuces = null;
        window.addEventListener('resize', () => {
            clearTimeout(minuteurPuces);
            minuteurPuces = setTimeout(ajusterChipsFinancements, 120);
        });

        brancherActes();
        brancherFenetreMois();

        $$('#seg-cmpcat-base .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.cmpCatBase = b.dataset.base;
            rendreApresClic(() => rendreTout());
        }));

        $$('#seg-top-clients .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.topClients = b.dataset.vue;
            $$('#seg-top-clients .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        // Un renvoi vers un autre onglet, écrit dans une phrase d'aide : la
        // tuile ne donne qu'un point de la distribution d'âge, l'onglet la
        // donne entière.
        document.addEventListener('click', e => {
            const lien = e.target.closest && e.target.closest('.lien-interne[data-onglet]');
            if (lien) { e.preventDefault(); ouvrirOnglet(lien.dataset.onglet); }
        });
        $$('#seg-regl-origine .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.reglOrigine = b.dataset.origine;
            $$('#seg-regl-origine .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-evocat-unite .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.evoCatUnite = b.dataset.unite;
            $$('#seg-evocat-unite .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-prlv-fenetre .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.prlvFenetre = +b.dataset.fenetre;
            recalculerPrelevements();
            rendreApresClic(() => rendreTout());
        }));

        $$('#seg-rang-unite .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.rangUnite = b.dataset.unite;
            $$('#seg-rang-unite .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendrePrelevements();
        }));
        $$('#seg-prlv-etat .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.prlvEtat = b.dataset.etat;
            $$('#seg-prlv-etat .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendrePrelevements();
        }));
        let debPrlv;
        $('#prlv-recherche').addEventListener('input', e => {
            clearTimeout(debPrlv);
            debPrlv = setTimeout(() => { state.ui.prlvRecherche = e.target.value; rendrePrelevements(); }, 250);
        });
        $('#btn-prlv-export').addEventListener('click', exporterApprenants);
        const btnVers = $('#btn-vers-export');
        if (btnVers) btnVers.addEventListener('click', exporterVersements);

        // ── Navigation ──
        $$('.nav-tab').forEach(t => t.addEventListener('click', () => ouvrirOnglet(t.dataset.tab)));
        $('#nav-logo-home').addEventListener('click', () => ouvrirOnglet('dashboard'));

        // ── Filtres ──
        // Les quatre boutons de l'ancienne rangée de période — « Choisir les
        // mois », « Tout », « 12 derniers mois », « Aucun » — étaient branchés
        // sans vérifier qu'ils existent. Ils sont partis avec leur rangée, et
        // leurs écouteurs avec eux : c'est ce qui rendait ce retrait dangereux.
        // Les mêmes gestes sont les actions du panneau de période.
        brancherDeroulesFiltres();

        $$('#seg-base-mois .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.filtres.baseMois = b.dataset.base;
            majSegments();
            majMoisDisponibles(false);
            state.ui.page = 1;
            rendreTout();
        }));

        $$('#seg-perimetre .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.filtres.perimetre = b.dataset.perimetre;
            majSegments();
            state.ui.page = 1;
            rendreTout();
        }));

        $$('#seg-avoirs .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.filtres.inclureAvoirs = b.dataset.avoirs === 'inclure';
            majSegments();
            state.ui.page = 1;
            rendreTout();
        }));
        $$('#seg-sellsy-manquantes .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.filtres.inclureSellsyManquantes = b.dataset.sellsym === 'inclure';
            majSegments();
            state.ui.page = 1;
            recalculer({ conserverPeriode: true });
        }));

        $$('#seg-unite-mois .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.uniteMois = b.dataset.unite;
            $$('#seg-unite-mois .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-flux-unite .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.fluxUnite = b.dataset.unite;
            $$('#seg-flux-unite .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-histo-unite .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.histoUnite = b.dataset.unite;
            $$('#seg-histo-unite .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-treemap-dim .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.treemapDim = b.dataset.dim;
            $$('#seg-treemap-dim .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-repartition .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.repartitionDims = b.dataset.dims;
            state.ui.repartitionOuverts = new Set();
            $$('#seg-repartition .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $('#btn-repartition-toggle').addEventListener('click', () => {
            const s = state.ui.repartitionOuverts;
            if (s.size) { s.clear(); $('#btn-repartition-toggle').textContent = 'Tout déplier'; }
            else {
                const dims = state.ui.repartitionDims.split(',').map(k => DIMENSIONS[k]).filter(Boolean);
                (function collecter(noeuds) {
                    for (const n of noeuds) { if (n.enfants.length) { s.add(n.chemin); collecter(n.enfants); } }
                })(X.repartitionMontants(facturesFiltrees(), dims));
                $('#btn-repartition-toggle').textContent = 'Tout replier';
            }
            rendreTout();
        });
        $$('#seg-unite-recup .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.uniteRecup = b.dataset.unite;
            $$('#seg-unite-recup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-unite-heat .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.uniteHeat = b.dataset.unite;
            $$('#seg-unite-heat .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));
        $$('#seg-aging-source .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.agingSource = b.dataset.source;
            rendreApresClic(() => rendreTout());
        }));
        $('#btn-aging-gl-export').addEventListener('click', exporterBalanceGL);
        $('#btn-gl-orphelins-export').addEventListener('click', exporterOrphelins);
        const btnCompta = $('#btn-pointage-compta');
        if (btnCompta) btnCompta.addEventListener('click', exporterPourCompta);
        [$('#btn-motifs-export'), $('#btn-motifs-export-2')].forEach(b => {
            if (b) b.addEventListener('click', exporterMotifs);
        });
        $$('#seg-pointage-niveau .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.pointageNiveau = b.dataset.niveau;
            rendrePointageParFinancement(state.glEcritures);
        }));
        const btnPt = $('#btn-pointage-export');
        if (btnPt) btnPt.addEventListener('click', exporterSuiviPointage);
        $('#btn-gl-aclasser-export').addEventListener('click', exporterAClasser);
        $$('#seg-qualif-unite .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.qualifUnite = b.dataset.unite;
            rendreTout();
        }));
        $$('#seg-gl-aclasser .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.vueAClasser = b.dataset.vue;
            state.ui.selGL = new Set();
            rendreAClasser();
        }));
        $$('#seg-gl-quoi .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.quoiAClasser = b.dataset.quoi;
            state.ui.selGL = new Set();
            rendreAClasser();
        }));

        // Arrondi pour lire, à l'euro pour recouper : le choix se conserve.
        for (const id of ['#btn-aging-precision', '#btn-aging-gl-precision']) {
            const b = $(id);
            if (!b) continue;
            b.addEventListener('click', async () => {
                state.options.montantsExacts = !state.options.montantsExacts;
                await sauverReglages();
                rendreTout();
            });
        }

        // Règles de classement : l'aperçu suit la frappe, pour qu'une règle
        // trop large se voie avant d'être écrite.
        ['#gl-regle-champ', '#gl-regle-op', '#gl-regle-val'].forEach(sel => {
            const e = $(sel);
            if (e) e.addEventListener('input', rendreApercuRegle);
        });
        $('#gl-regle-val').addEventListener('keydown', ev => {
            if (ev.key === 'Enter') { ev.preventDefault(); $('#gl-regle-ajouter').click(); }
        });
        $('#gl-regle-ajouter').addEventListener('click', () => {
            const r = regleDuFormulaire();
            if (!r.valeur) { U.toast('Écrivez le texte que la règle doit reconnaître.', 'error'); return; }
            if (!r.financement) { U.toast('Choisissez le financement à attribuer.', 'error'); return; }
            const etiq = GL.etiquetteRegle(r);
            if ((state.reglesClassement || []).some(x => GL.etiquetteRegle(x) === etiq)) {
                U.toast('Cette règle existe déjà.', 'error'); return;
            }
            const touchees = (state.glCreances || []).filter(c => GL.regleCorrespond(r, c));
            const neuves = touchees.filter(c => !c.financement).length;
            state.reglesClassement = (state.reglesClassement || []).concat([r]);
            $('#gl-regle-val').value = '';
            appliquerReglesClassement(`${etiq} → ${R.getRule(r.financement, state.rules).label}. `
                + `${U.nombre(neuves)} créance${neuves > 1 ? 's' : ''} à classer y trouve`
                + `${neuves > 1 ? 'nt' : ''} un financement. La règle est conservée : elle vaudra `
                + `aussi pour les prochains extraits.`);
        });
        $$('#seg-gl-niveau .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.glNiveau = b.dataset.niveau;
            recalculerBalanceGL();
            rendreApresClic(() => rendreTout());
        }));

        $$('#seg-aging-dim .seg-btn').forEach(b => b.addEventListener('click', () => {
            state.ui.agingDim = b.dataset.dim;
            $$('#seg-aging-dim .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            rendreTout();
        }));

        const dateRef = $('#date-ref');
        dateRef.value = toISO(state.filtres.dateRef);
        dateRef.addEventListener('change', () => {
            const d = R.parseDate(dateRef.value);
            if (!d) return;
            state.filtres.dateRef = d;
            recalculer({ conserverPeriode: true });
        });

        let debounce;
        $('#search-input').addEventListener('input', e => {
            clearTimeout(debounce);
            debounce = setTimeout(() => {
                state.filtres.recherche = e.target.value;
                state.ui.page = 1;
                rendreTout();
            }, 250);
        });

        $('#btn-reset-filters').addEventListener('click', reinitialiserFiltres);
        // brancherEvenements pose ses écouteurs sans garde : un élément
        // absent y lèverait et viderait l'écran entier. Celui-ci existe
        // toujours dans le document, mais la garde ne coûte rien.
        const boutonDemo = $('#btn-quitter-demo');
        if (boutonDemo) boutonDemo.addEventListener('click', async () => {
            // On efface le jeu inventé plutôt que de le laisser se mêler à
            // un import réel : deux portefeuilles dans le même écran ne se
            // démêlent plus.
            state.demo = false;
            state.brutes = []; state.factures = []; state.boards = [];
            state.grandLivre = []; state.imports = [];
            try {
                await S.set(S.KEYS.factures, []);
                await S.set(S.KEYS.boards, []);
                await S.set(S.KEYS.imports, []);
            } catch { /* le rechargement suffira */ }
            majBandeauDemo();
            montrerEcran('welcome');
        });

        $('#page-size').addEventListener('change', e => {
            state.ui.pageSize = parseInt(e.target.value, 10) || 50;
            state.ui.page = 1;
            rendreTout();
        });

        // ── Actions de la barre supérieure ──
        $('#btn-export-xlsx').addEventListener('click', exporterExcel);
        $('#btn-export-table').addEventListener('click', exporterExcel);
        // Le cadre d'un artefact n'ouvre pas la boîte d'impression : le bouton
        // est retiré plutôt que laissé sans effet.
        { const b = $('#btn-export-pdf'); if (b) b.hidden = true; }
        // Le même geste que le bouton d'en-tête, mais à portée de main quand on
        // lit la balance âgée : pas besoin de remonter, ni de changer d'onglet.
        const btnAg = $('#btn-aging-refresh');
        if (btnAg) btnAg.addEventListener('click', async () => {
            if (state.chargementEnCours) return;
            if (!state.token || !state.boards.some(b => b.actif && !String(b.id).startsWith('file:'))) {
                ouvrirOnglet('donnees');
                U.toast('Connectez-vous à Monday, ou réimportez vos exports, pour actualiser la balance.',
                    'info', 8000);
                return;
            }
            btnAg.disabled = true;
            const avant = btnAg.textContent;
            btnAg.textContent = 'Actualisation…';
            try {
                await chargerBoardsActifs();
                U.toast('Balance âgée actualisée depuis Monday.', 'success', 5000);
            } finally {
                btnAg.disabled = false;
                btnAg.textContent = avant;
            }
        });
        $('#btn-refresh').addEventListener('click', async () => {
            if (state.token && state.boards.some(b => b.actif && !String(b.id).startsWith('file:'))) {
                await chargerBoardsActifs();
            } else {
                ouvrirOnglet('donnees');
                U.toast('Connectez-vous à Monday ou réimportez vos fichiers pour actualiser.', 'info');
            }
        });

        // ── Onglet Données ──
        $('#btn-settings-connect').addEventListener('click', async () => {
            const token = $('#settings-token').value.trim();
            if (await connecterMonday(token)) await chargerListeBoards();
        });
        $('#btn-settings-forget').addEventListener('click', async () => {
            state.token = ''; state.compte = null;
            $('#settings-token').value = ''; $('#monday-token').value = '';
            await S.set(S.KEYS.settings, { token: '', options: state.options });
            $('#settings-monday-status').className = 'connect-status';
            $('#settings-monday-status').textContent = 'Jeton effacé de ce poste.';
            U.toast('Jeton oublié.', 'info');
        });
        $('#btn-boards-refresh').addEventListener('click', chargerListeBoards);
        $('#btn-boards-load').addEventListener('click', chargerBoardsActifs);

        $('#boards-table').addEventListener('click', (e) => {
            const b = e.target.closest('[data-sans-echeance]');
            if (b) { montrerSansEcheance(b.dataset.sansEcheance); return; }
            const m = e.target.closest('[data-manquantes]');
            if (m) montrerManquantes(m.dataset.manquantes);
        });

        $('#chaine-traitement').addEventListener('click', (e) => {
            const l = e.target.closest('[data-chaine]');
            if (!l) return;
            if (l.dataset.chaine === 'doublons') montrerDoublons('attendus');
            if (l.dataset.chaine === 'doublons-op') montrerDoublons('op');
            if (l.dataset.chaine === 'doublons-payees') montrerDoublons('payees');
            if (l.dataset.chaine === 'ecartees') montrerEcartees();
        });
        $('#mapping-board-select').addEventListener('change', e => {
            state.ui.mappingBoardId = e.target.value;
            rendreTableMapping();
        });

        const opt = (sel, cle, recalc) => $(sel).addEventListener('change', async e => {
            state.options[cle] = e.target.checked;
            await sauverReglages();
            if (recalc) recalculer({ conserverPeriode: true }); else rendreTout();
        });
        opt('#opt-masquer-technique', 'masquerTechnique', false);
        $('#opt-masquer-technique').addEventListener('change', rendreExclusions);
        opt('#opt-payees-hors-portefeuille', 'payeesHorsPortefeuille', true);
        $('#opt-seuil-bad-debt').addEventListener('change', async e => {
            state.options.seuilBadDebtJours = parseInt(e.target.value, 10) || 360;
            await sauverReglages();
            rendreTout();
        });
        $('#opt-actualisation-auto').addEventListener('change', async e => {
            state.options.actualisationAuto = parseInt(e.target.value, 10) || 0;
            await sauverReglages();
            programmerActualisation();
        });
        $('#opt-actualiser-demarrage').addEventListener('change', async e => {
            state.options.actualiserAuDemarrage = e.target.checked;
            await sauverReglages();
        });

        $('#btn-clear-data').addEventListener('click', async () => {
            U.modal('Effacer les factures ?', '<p>Les factures enregistrées sur ce poste seront supprimées. Les tableaux, règles et réglages sont conservés.</p>', [
                { label: 'Annuler' },
                {
                    label: 'Effacer', primary: true, onClick: async () => {
                        state.brutes = []; state.factures = [];
                        await S.set(S.KEYS.factures, []);
                        recalculer();
                        U.toast('Factures effacées.', 'info');
                        montrerEcran('welcome');
                    },
                },
            ]);
        });

        $('#btn-clear-all').addEventListener('click', () => {
            U.modal('Tout effacer ?', '<p>Factures, tableaux, correspondances de colonnes, règles personnalisées et jeton Monday seront supprimés de ce poste.</p>', [
                { label: 'Annuler' },
                {
                    label: 'Tout effacer', primary: true, onClick: async () => {
                        await S.clearAll();
                        location.reload();
                    },
                },
            ]);
        });

        // ── Aide ──
        $('#btn-aide').addEventListener('click', () => {
            const actif = document.body.classList.toggle('aide');
            $('#btn-aide').classList.toggle('actif', actif);
            S.set('rec_aide', actif).catch(() => {});
        });

        // ── Règles ──
        $('#btn-edit-rules').addEventListener('click', ouvrirEditeurRegles);

        // ── Mise en page ──
        window.addEventListener('resize', mesurerNavbar);

        // ── Sellsy et Pennylane ──
        brancherAPI();

        // ── Modale ──
        $('#modal-close').addEventListener('click', U.closeModal);
        $('#modal-overlay').addEventListener('click', e => { if (e.target.id === 'modal-overlay') U.closeModal(); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') U.closeModal(); });
    }

    /**
     * La barre de filtres se cale sous la navbar, dont la hauteur varie — et
     * la barre d'actions du grand livre sous la barre de filtres, dont la
     * hauteur varie aussi selon que les mois sont dépliés ou non. Sans cette
     * mesure, un clic « aller à la section » amenait la barre sous les filtres,
     * où elle disparaissait.
     */
    function mesurerNavbar() {
        const nav = document.querySelector('#app-screen .navbar');
        if (nav && nav.offsetHeight) {
            document.documentElement.style.setProperty('--nav-h', nav.offsetHeight + 'px');
        }
        const f = document.getElementById('filters-wrap');
        if (f && f.offsetHeight) {
            document.documentElement.style.setProperty('--filters-h', f.offsetHeight + 'px');
        }
    }

    /**
     * Au retour sur des données enregistrées, une actualisation de fond évite
     * de travailler sur une photo de la veille. Elle est sautée si les données
     * datent de moins d'un quart d'heure, pour ne pas solliciter Monday à
     * chaque ouverture d'onglet.
     */
    function actualiserAuDemarrageSiUtile() {
        if (!state.options.actualiserAuDemarrage) return;
        if (!state.token || !state.boards.some(b => b.actif && !String(b.id).startsWith('file:'))) return;

        const recent = state.derniereActualisation
            && (Date.now() - state.derniereActualisation.getTime()) < 15 * 60 * 1000;
        if (recent) return;

        chargerBoardsActifs({ silencieux: true });
    }

    function basculerVisibilite(sel) {
        const el = $(sel);
        el.type = el.type === 'password' ? 'text' : 'password';
    }

    function toISO(d) {
        if (!d) return '';
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    /** Zone de dépôt cliquable + glisser-déposer. */
    // ══════════════════════════════════════════════
    //  Sellsy et Pennylane
    // ══════════════════════════════════════════════
    //
    // Tous les écouteurs de cette section passent par `quand`, qui vérifie
    // que l'élément existe. Le reste de brancherEvenements ne le fait pas,
    // et c'est précisément ce qui rend un retrait de balisage dangereux :
    // une seule référence manquante interrompt le démarrage et laisse
    // l'écran vide. Ce qui s'ajoute ici n'ajoute pas ce risque-là.
    function quand(sel, ev, fn) {
        const e = $(sel);
        if (e) e.addEventListener(ev, fn);
        return e;
    }

    const CLES_API = 'rec_api_identifiants';

    function journalAPI(ligne) {
        const j = $('#api-journal');
        if (!j) return;
        j.hidden = false;
        j.textContent = (j.textContent ? j.textContent + '\n' : '') + ligne;
        j.scrollTop = j.scrollHeight;
    }

    function direAPI(sel, texte, genre) {
        const e = $(sel);
        if (!e) return;
        e.textContent = texte;
        e.className = 'connect-status' + (genre ? ' ' + genre : '');
    }

    /**
     * CE QUE LE SERVICE A RÉPONDU, ET CE QUE L'APPLICATION EN COMPREND.
     *
     * « Ça répond » ne suffit pas : ce qui décide, c'est si les colonnes
     * rendues sont celles que les lecteurs savent reconnaître. Le test les
     * confronte donc tout de suite, et nomme les deux listes — ce qui est
     * rapproché, et ce qui manque. La seconde est la liste des corrections à
     * apporter, et elle part d'une mesure, pas d'une supposition.
     */
    const ESSENTIELS_GL = {
        compte: 'le compte client', date: 'la date de l’écriture',
        libelleLigne: 'le libellé de ligne', debit: 'le débit', credit: 'le crédit',
        lettrage: 'le lettrage', numero: 'le numéro de facture',
    };
    const ESSENTIELS_SELLSY = {
        numero: 'le numéro de facture', montant: 'le montant',
        dateFacture: 'la date de facture', client: 'le client',
    };

    function rendreDiagnostic(sel, d, quoi) {
        const colonnes = d.colonnes || [];
        journalAPI('── ' + d.url);
        journalAPI('   enveloppe : ' + d.enveloppe.join(', ') + ' · pagination : ' + d.pagination);
        journalAPI('   colonnes (' + colonnes.length + ') : ' + (colonnes.join(' · ') || '(aucune)'));

        if (!d.reconnu) {
            direAPI(sel, 'Le service répond, mais aucune ligne n’a été reconnue dans sa réponse. '
                + 'Le journal ci-dessous montre ce qu’il a renvoyé.', 'warn');
            return;
        }

        // Ce que les lecteurs de l'application savent faire de ces colonnes.
        let mapping = {}, attendus = ESSENTIELS_GL;
        try {
            if (quoi === 'sellsy') {
                attendus = ESSENTIELS_SELLSY;
                mapping = (SE.lireExport([d.exemple]) || {}).mapping || {};
            } else {
                mapping = GL.detecterColonnes(colonnes) || {};
            }
        } catch (e) { journalAPI('   (rapprochement impossible : ' + (e && e.message || e) + ')'); }

        const trouves = [], manquants = [];
        for (const [champ, nom] of Object.entries(attendus))
            (mapping[champ] ? trouves : manquants).push(
                mapping[champ] ? nom + ' ← « ' + mapping[champ] + ' »' : nom);

        journalAPI('   reconnu : ' + (trouves.join(' · ') || '(rien)'));
        if (manquants.length) journalAPI('   MANQUE : ' + manquants.join(' · '));

        if (!manquants.length) {
            direAPI(sel, 'Connexion établie, et tout ce qui compte est reconnu — '
                + colonnes.length + ' colonnes. Vous pouvez charger.', 'ok');
        } else {
            direAPI(sel, 'Connexion établie, mais ' + manquants.length + ' information(s) sur '
                + Object.keys(attendus).length + ' ne sont pas reconnues : ' + manquants.join(', ')
                + '. Copiez le journal ci-dessous et envoyez-le-moi : les noms exacts des '
                + 'colonnes y sont, et ils suffisent à corriger.', 'warn');
        }
    }

    async function retenirAPI() {
        const v = {
            plBase: ($('#pl-base') || {}).value || '',
            plJeton: ($('#pl-jeton') || {}).value || '',
            syBase: ($('#sy-base') || {}).value || '',
            syJetons: ($('#sy-jetons') || {}).value || '',
            syId: ($('#sy-id') || {}).value || '',
            sySecret: ($('#sy-secret') || {}).value || '',
        };
        try { await S.set(CLES_API, v); } catch (e) { /* le magasin le dira lui-même */ }
    }

    async function reprendreAPI() {
        if (!API) return;
        let v = {};
        try { v = (await S.get(CLES_API, {})) || {}; } catch (e) { v = {}; }
        const poser = (sel, val) => { const e = $(sel); if (e && val) e.value = val; };
        poser('#pl-base', v.plBase || API.PENNYLANE_BASE);
        poser('#pl-jeton', v.plJeton);
        poser('#sy-base', v.syBase || API.SELLSY_BASE);
        poser('#sy-jetons', v.syJetons || API.SELLSY_JETONS);
        poser('#sy-id', v.syId);
        poser('#sy-secret', v.sySecret);
    }

    function brancherAPI() {
        if (!API) return;
        const basculer = (bouton, champ) => quand(bouton, 'click', () => {
            const e = $(champ); if (e) e.type = e.type === 'password' ? 'text' : 'password';
        });
        basculer('#btn-pl-visible', '#pl-jeton');
        basculer('#btn-sy-visible', '#sy-secret');

        // ── Pennylane ──
        quand('#btn-pl-tester', 'click', async () => {
            const jeton = ($('#pl-jeton') || {}).value;
            if (!jeton) return direAPI('#pl-etat', 'Collez d’abord le jeton.', 'warn');
            direAPI('#pl-etat', 'Appel en cours…');
            try {
                await retenirAPI();
                rendreDiagnostic('#pl-etat', await API.pennylane.tester(jeton, ($('#pl-base') || {}).value), 'gl');
            } catch (e) { direAPI('#pl-etat', e.message, 'err'); }
        });

        quand('#btn-pl-charger', 'click', async () => {
            const jeton = ($('#pl-jeton') || {}).value;
            if (!jeton) return direAPI('#pl-etat', 'Collez d’abord le jeton.', 'warn');
            direAPI('#pl-etat', 'Lecture du grand livre…');
            try {
                await retenirAPI();
                const { lignes, pages } = await API.pennylane.charger(
                    jeton, ($('#pl-base') || {}).value, journalAPI);
                if (!lignes.length) return direAPI('#pl-etat',
                    'Le service n’a rendu aucune ligne. Lancez « Tester » pour voir sa réponse.', 'warn');
                direAPI('#pl-etat', U.nombre(lignes.length) + ' lignes lues en ' + pages
                    + ' pages — intégration…');
                await importerGrandLivre({ name: 'Pennylane (API) ' + leJourAPI(), rows: lignes });
                direAPI('#pl-etat', U.nombre(lignes.length) + ' lignes intégrées.', 'ok');
            } catch (e) { direAPI('#pl-etat', e.message, 'err'); }
        });

        quand('#btn-pl-oublier', 'click', async () => {
            const e = $('#pl-jeton'); if (e) e.value = '';
            await retenirAPI();
            direAPI('#pl-etat', 'Jeton oublié.');
        });

        // ── Sellsy ──
        quand('#btn-sy-tester', 'click', async () => {
            const id = ($('#sy-id') || {}).value, secret = ($('#sy-secret') || {}).value;
            if (!id || !secret) return direAPI('#sy-etat', 'Identifiant et secret sont nécessaires.', 'warn');
            direAPI('#sy-etat', 'Appel en cours…');
            try {
                await retenirAPI();
                rendreDiagnostic('#sy-etat', await API.sellsy.tester(
                    id, secret, ($('#sy-base') || {}).value, ($('#sy-jetons') || {}).value), 'sellsy');
            } catch (e) { direAPI('#sy-etat', e.message, 'err'); }
        });

        quand('#btn-sy-charger', 'click', async () => {
            const id = ($('#sy-id') || {}).value, secret = ($('#sy-secret') || {}).value;
            if (!id || !secret) return direAPI('#sy-etat', 'Identifiant et secret sont nécessaires.', 'warn');
            direAPI('#sy-etat', 'Lecture de la facturation…');
            try {
                await retenirAPI();
                const { lignes, pages } = await API.sellsy.charger(
                    id, secret, ($('#sy-base') || {}).value, journalAPI, ($('#sy-jetons') || {}).value);
                if (!lignes.length) return direAPI('#sy-etat',
                    'Le service n’a rendu aucune facture. Lancez « Tester » pour voir sa réponse.', 'warn');
                direAPI('#sy-etat', U.nombre(lignes.length) + ' factures lues en ' + pages
                    + ' pages — intégration…');
                await importerSellsy([{ name: 'Sellsy (API) ' + leJourAPI(), rows: lignes }]);
                direAPI('#sy-etat', U.nombre(lignes.length) + ' factures intégrées.', 'ok');
            } catch (e) { direAPI('#sy-etat', e.message, 'err'); }
        });

        quand('#btn-sy-oublier', 'click', async () => {
            for (const s of ['#sy-id', '#sy-secret']) { const e = $(s); if (e) e.value = ''; }
            await retenirAPI();
            direAPI('#sy-etat', 'Identifiants oubliés.');
        });
    }

    const leJourAPI = () => new Date().toLocaleDateString('fr-FR');

    function brancherZoneDepot(zoneSel, inputSel, handler) {
        const zone = $(zoneSel), input = $(inputSel);
        if (!zone || !input) return;
        zone.addEventListener('click', () => input.click());
        input.addEventListener('change', () => { if (input.files.length) handler([...input.files]); input.value = ''; });
        ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => {
            e.preventDefault(); e.stopPropagation(); zone.classList.add('dragover');
        }));
        ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => {
            e.preventDefault(); e.stopPropagation(); zone.classList.remove('dragover');
        }));
        zone.addEventListener('drop', e => {
            const files = [...(e.dataTransfer.files || [])].filter(f => /\.(csv|xlsx|xls)$/i.test(f.name));
            if (files.length) handler(files);
            else U.toast('Formats acceptés : .csv, .xlsx, .xls', 'error');
        });
    }

    // ── Démarrage ──
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();

})();
