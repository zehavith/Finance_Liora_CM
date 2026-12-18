/* ══════════════════════════════════════════════════════════════════════
   SUIVI RECOUV — VERSION 3
   ══════════════════════════════════════════════════════════════════════

   Ce fichier porte ce que la version 3 ajoute AUTOUR de l'application,
   sans toucher à son moteur (app.js n'est pas modifié) :

     1. l'en-tête de chaque onglet — son nom, et la question à laquelle
        il répond ;
     2. les explications affichées dès la première ouverture (le bouton
        du menu les masque) ;
     3. le lexique ;
     4. l'actualisation depuis Monday par le connecteur monday.com de
        claude.ai — le bouton que la page publiée ne pouvait pas offrir.

   Il se charge après les modules et AVANT app.js, qu'il lance lui-même
   une fois ses précautions prises.
   ══════════════════════════════════════════════════════════════════════ */
(function (G) {
    'use strict';

    var S = G.LioraStore, M = G.LioraMonday, R = G.LioraRules, I = G.LioraIngest;
    var UI = function () { return G.LioraUI; };
    var $ = function (sel) { return document.querySelector(sel); };
    var JETON = M && M.CONNECTEUR;
    var CLE_ARRETE_SERVI = 'rec_arrete_servi';
    var CLE_ACTUALISATION = 'rec_derniere_actualisation';

    function dire(texte, genre, duree) {
        var U = UI();
        if (U && U.toast) U.toast(texte, genre || 'info', duree || 7000);
    }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // ══════════════════════════════════════════════
    //  Deux précautions sur ce qui s'enregistre
    // ══════════════════════════════════════════════
    if (S) {
        // Le « jeton » du connecteur n'en est pas un : enregistré, il ferait
        // croire à l'application qu'elle peut interroger Monday toute seule à
        // chaque ouverture. Il ne vit que le temps d'une actualisation.
        var poser = S.set;
        S.set = function (cle, valeur) {
            if (cle === S.KEYS.settings && valeur && valeur.token === JETON) {
                valeur = Object.assign({}, valeur, { token: '' });
            }
            return poser.call(S, cle, valeur);
        };
        // Les explications sont affichées tant qu'on n'a pas choisi de les
        // masquer : une page qu'on ouvre pour la première fois doit se lire.
        var lire = S.get;
        S.get = function (cle, defaut) {
            if (cle === 'rec_aide') return lire.call(S, cle, true);
            return lire.call(S, cle, defaut);
        };
    }

    /**
     * Avant de lancer l'application : si une lecture directe de Monday est
     * enregistrée dans ce navigateur ET qu'un dépôt plus récent accompagne
     * la page, la lecture directe est retirée. Sans cela l'import du dépôt
     * s'ajouterait à elle, et chaque facture compterait deux fois.
     */
    async function preparer() {
        if (!S) return;
        try {
            var tableaux = await S.get(S.KEYS.boards, []);
            var directe = (tableaux || []).some(function (b) {
                return !String(b.id).startsWith('file:') && b.workspace !== 'Démonstration';
            });
            if (!directe) return;
            var servi = await S.get(CLE_ARRETE_SERVI, null);
            var rep = await fetch('donnees/du-jour.json', { cache: 'no-store' });
            if (!rep.ok) return;
            var m = await rep.json();
            var depose = (m.arreteLe || '') + ' ' + (m.arreteA || '');
            if (servi !== depose) {
                await S.set(S.KEYS.factures, []);
                await S.set(S.KEYS.boards, []);
                await S.del(CLE_ACTUALISATION);
            }
        } catch (e) { /* rien à préparer : l'application démarre comme d'habitude */ }
    }

    function lancerApplication() {
        return new Promise(function (resolve) {
            var s = document.createElement('script');
            s.src = 'app.js';
            s.onload = resolve;
            s.onerror = resolve;
            document.body.appendChild(s);
        });
    }

    // ══════════════════════════════════════════════
    //  1. L'en-tête de chaque onglet
    // ══════════════════════════════════════════════
    var ONGLETS = {
        dashboard: {
            titre: 'Tableau de bord',
            quoi: 'Où en est l’argent qu’on nous doit : ce qui est facturé, encaissé, en retard, et depuis quand.',
            source: 'Source : les tableaux Monday. Les échéances sont calculées par vos règles de financement.',
        },
        pilotage: {
            titre: 'Pilotage',
            quoi: 'La revue du mois vue par la comptabilité : encours, part échue, délai d’encaissement, financeur par financeur.',
            source: 'Source : le grand livre Pennylane. Cet onglet a ses propres filtres, juste en dessous.',
        },
        operationnel: {
            titre: 'Opérationnel',
            quoi: 'Le travail en cours : combien de factures attendent à chaque étape du circuit, dans quels tableaux Monday, et depuis combien de temps.',
            source: 'Source : les tableaux Monday. Chaque nombre souligné s’ouvre sur ses factures.',
        },
        aging: {
            titre: 'Balance âgée',
            quoi: 'Ce qui reste dû, rangé par ancienneté du retard. Plus une créance est ancienne, plus elle est difficile à récupérer.',
            source: 'Source au choix : Monday, le grand livre, ou la comparaison des deux.',
        },
        financements: {
            titre: 'Financements',
            quoi: 'Le même suivi, dispositif par dispositif (CPF, OPCO, entreprise, financement personnel…), avec la règle d’échéance de chacun.',
            source: 'Cliquez une ligne pour entrer dans un dispositif.',
        },
        factures: {
            titre: 'Factures',
            quoi: 'La liste détaillée des factures de la vue. Cliquez une ligne pour voir comment son échéance a été calculée.',
            source: 'Les filtres du haut s’appliquent à cette liste et à son export.',
        },
        prelevements: {
            titre: 'Prélèvements GoCardless',
            quoi: 'Les apprenants qui paient par prélèvement : combien vont au bout sans incident, et à quel moment les rejets arrivent.',
            source: 'Source : les exports GoCardless, à déposer dans cet onglet.',
        },
        sellsy: {
            titre: 'Contrôle Sellsy',
            quoi: 'Les factures émises dans Sellsy et absentes de Monday : celles que personne ne suit.',
            source: 'Source : l’export de facturation Sellsy, à déposer dans cet onglet.',
        },
        filiz: {
            titre: 'Contrôle Filiz',
            quoi: 'Les factures Filiz encore à payer et absentes de Monday, et les écarts de paiement entre Pennylane et Monday.',
            source: 'Source : Pennylane, relu chaque jour (factures FCT-FILIZ depuis le 1er janvier 2024).',
        },
        quality: {
            titre: 'Qualité des données',
            quoi: 'Ce qui manque dans Monday et fausse les calculs : dates absentes, montants vides, doublons.',
            source: 'Chaque ligne dit combien de factures sont concernées et où les corriger.',
        },
        regles: {
            titre: 'Règles d’application',
            quoi: 'Toutes les règles que l’application applique : échéances, classement de la balance âgée, vignettes du circuit. Chacune se déplie et se modifie.',
            source: 'Les modifications restent dans ce navigateur et s’appliquent aux calculs de cette page.',
        },
        donnees: {
            titre: 'Données',
            quoi: 'D’où viennent les chiffres, de quand ils datent, et comment les actualiser.',
            source: 'Rien ne quitte ce navigateur, hormis la lecture de Monday quand vous la demandez.',
        },
    };

    function majEntete() {
        var actif = document.querySelector('.v3-side .nav-tab.active');
        var o = ONGLETS[actif && actif.dataset.tab] || ONGLETS.dashboard;
        // L'onglet des règles ne filtre rien : la barre de filtres s'efface.
        document.body.classList.toggle('v3-onglet-regles', !!(actif && actif.dataset.tab === 'regles'));
        document.body.classList.toggle('v3-onglet-operationnel', !!(actif && actif.dataset.tab === 'operationnel'));
        var t = $('#v3-entete-titre'), q = $('#v3-entete-quoi'), s = $('#v3-entete-source');
        if (t && t.textContent !== o.titre) t.textContent = o.titre;
        if (q && q.textContent !== o.quoi) q.textContent = o.quoi;
        if (s && s.textContent !== o.source) s.textContent = o.source;
    }
    function suivreOnglets() {
        majEntete();
        var tabs = document.querySelector('.v3-side .nav-tabs');
        if (!tabs || !G.MutationObserver) return;
        // L'application change d'onglet par bien des chemins (un clic dans le
        // menu, un lien dans une tuile, la fin d'un import) : on suit le
        // résultat — la classe « active » — plutôt que chacun des chemins.
        new MutationObserver(majEntete).observe(tabs, { attributes: true, subtree: true, attributeFilter: ['class'] });
    }

    // ══════════════════════════════════════════════
    //  2. Le bouton des explications dit son état
    // ══════════════════════════════════════════════
    function suivreAide() {
        // L'explication de chaque filtre passe en infobulle : la barre reste
        // sur une ligne, et le texte reste à portée de souris.
        document.querySelectorAll('.filter-block').forEach(function (bloc) {
            var aide = bloc.querySelector('.aide-ligne');
            if (aide && !bloc.title) bloc.title = aide.textContent.replace(/\s+/g, ' ').trim();
        });
        var libelle = $('#v3-aide-libelle');
        if (!libelle) return;
        var maj = function () {
            var oui = document.body.classList.contains('aide');
            var txt = oui ? 'Masquer les explications' : 'Afficher les explications';
            if (libelle.textContent !== txt) libelle.textContent = txt;
        };
        maj();
        if (G.MutationObserver) {
            new MutationObserver(maj).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
    }

    // ══════════════════════════════════════════════
    //  3. Le lexique
    // ══════════════════════════════════════════════
    var LEXIQUE = [
        ['Arrêté au', 'La date à laquelle la situation est regardée. Tous les retards se comptent jusqu’à ce jour. '
            + 'Vous pouvez la reculer dans les filtres pour revoir la situation telle qu’elle était.'],
        ['Échéance calculée', 'La date à laquelle une facture doit être payée. Elle est calculée par vos règles de '
            + 'financement — par exemple fin de formation + 60 jours pour le CPF, date de facture + 30 jours pour une '
            + 'entreprise — et non reprise de la colonne « Date d’échéance » de Monday. Les règles se lisent et se '
            + 'modifient dans l’onglet Financements.'],
        ['Réglée (encaissée)', 'Une facture est comptée comme réglée si elle figure dans le tableau Monday des factures '
            + 'payées, si elle porte une date de paiement, ou si le grand livre la solde par un règlement.'],
        ['Reste à encaisser', 'Tout ce qui n’est pas encore réglé : ce qui est en retard, plus ce qui n’est pas encore '
            + 'arrivé à échéance.'],
        ['En recouvrement (en retard)', 'Une facture dont l’échéance calculée est dépassée à la date d’arrêté et qui '
            + 'n’est toujours pas réglée, quel que soit le tableau Monday où elle se trouve. C’est l’argent à aller chercher.'],
        ['Non échu', 'Facturé, mais l’échéance n’est pas encore passée : un encaissement attendu, pas un retard.'],
        ['Échéance inconnue / à qualifier', 'Il manque une date dans Monday (date de facture, début ou fin de formation) : '
            + 'l’échéance ne peut pas être calculée, et la facture sort des taux. Aucune date n’est inventée.'],
        ['Annulée par avoir', 'Une facture soldée au grand livre par un avoir et non par un paiement : la créance a été '
            + 'annulée, rien n’est rentré. Elle est exclue des chiffres par défaut.'],
        ['Retard moyen', 'Sur les factures encore impayées : le nombre de jours écoulés depuis l’échéance, en moyenne. '
            + 'La médiane est la valeur du milieu ; elle n’est pas tirée vers le haut par quelques créances très anciennes.'],
        ['Retard moyen au paiement', 'Sur les factures qui ont fini par être payées : combien de jours après l’échéance '
            + 'l’argent est arrivé. À ne pas confondre avec le retard moyen, qui porte sur ce qui est toujours impayé.'],
        ['Balance âgée', 'Le reste dû rangé par tranches d’ancienneté du retard (0 à 3 mois, 6 à 12 mois, plus de 12 mois…).'],
        ['Créance compromise (bad debt)', 'Une créance échue depuis plus de 12 mois. Le seuil se règle dans l’onglet Données.'],
        ['Encours', 'Dans l’onglet Pilotage : le total que les clients doivent à une date donnée, d’après la comptabilité. '
            + 'Il se partage en échu (l’échéance est passée) et non échu.'],
        ['DSO', 'Le délai moyen entre la date d’une facture et son encaissement (moyenne simple : chaque règlement compte pareil). '
            + 'Plus il est bas, plus l’argent rentre vite.'],
        ['Grand livre et lettrage', 'Le grand livre est le relevé comptable tenu dans Pennylane. Lettrer, c’est rattacher '
            + 'un règlement à la facture qu’il solde. Un règlement non lettré est rentré en banque sans être rattaché.'],
        ['Circuit et étapes', 'Dans l’onglet Opérationnel, chaque groupe Monday est rangé dans une étape : Rendre payable '
            + '(ADV), Relancer (Recouvrement), Clôture (Contentieux), Corriger (Comptabilité). Le nombre d’une étape est '
            + 'le nombre de factures non réglées de ses groupes ; cliquez-le pour voir lesquelles.'],
        ['Tableau et groupe Monday', 'Un tableau Monday (par exemple « 1.1. Entreprise - ADV ») contient des groupes '
            + '(« 1.1.2. Factures incomplètes »). Le numéro d’un groupe commence par celui de son tableau. Les groupes '
            + '« Technique » et « Archive » ne sont pas comptés.'],
        ['Données déposées / lecture directe', 'Les données déposées sont la copie des neuf tableaux Monday publiée avec '
            + 'cette page, à la date indiquée en bas du menu. La lecture directe relit Monday à l’instant, par le '
            + 'connecteur monday.com, quand vous cliquez « Actualiser depuis Monday ».'],
    ];
    function ouvrirLexique() {
        var U = UI();
        if (!U || !U.modal) return;
        var html = '<p class="v3-lexique-intro">Les mots utilisés dans l’application, dans l’ordre où on les rencontre.</p>'
            + '<dl class="v3-lexique">'
            + LEXIQUE.map(function (l) { return '<div><dt>' + esc(l[0]) + '</dt><dd>' + esc(l[1]) + '</dd></div>'; }).join('')
            + '</dl>';
        U.modal('Lexique', html, [{ label: 'Fermer', primary: true }], { large: true });
    }

    // ══════════════════════════════════════════════
    //  4. Actualiser depuis Monday, par le connecteur
    // ══════════════════════════════════════════════
    var enCours = false;
    var connecteur = null;          // null : pas encore su ; true / false ensuite

    var INDISPONIBLE = 'Le connecteur monday.com n’est pas disponible dans cette vue (page ouverte hors de claude.ai, '
        + 'ou connecteurs non autorisés pour cette page). Les données déposées restent affichées.';

    var etat = function () { return G.__recouvrement; };
    var prefixeTableau = function (nom) { var m = /^\s*(\d+\.\d+)/.exec(String(nom || '')); return m ? m[1] : ''; };
    var directe = function (st) {
        return !!st && (st.boards || []).some(function (b) {
            return !String(b.id).startsWith('file:') && b.workspace !== 'Démonstration';
        });
    };
    var attendre = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var jourLocal = function (d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    };

    function majEtatMonday() {
        var st = etat();
        var el = $('#v3-monday-etat'), btn = $('#v3-btn-monday'), retour = $('#v3-btn-depot');
        var pt = $('#v3-point-monday'), lg = $('#v3-ligne-monday');
        var estDirecte = directe(st);
        var quand = st && st.derniereActualisation
            ? st.derniereActualisation.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
        if (pt) pt.className = 'v3-point ' + (enCours ? 'attente' : 'ok');
        if (lg) {
            var txt = enCours ? 'Monday : lecture en cours…'
                : estDirecte ? 'Monday : lu en direct' + (quand ? ' le ' + quand : '')
                : 'Monday : données déposées';
            if (lg.textContent !== txt) lg.textContent = txt;
        }
        if (retour) retour.hidden = !estDirecte || enCours;
        [btn, $('#v3-btn-complet'), $('#btn-refresh'), $('#btn-aging-refresh')].forEach(function (b) {
            if (!b) return;
            b.disabled = enCours || connecteur === false;
            b.title = connecteur === false ? INDISPONIBLE
                : b.id === 'v3-btn-complet'
                    ? 'Relit en entier les neuf tableaux Monday. Compter quelques minutes.'
                    : 'Relit dans Monday les seules factures modifiées depuis la dernière lecture. La première fois, tout est relu.';
        });
        if (!el) return;
        var html = enCours
            ? '<strong>Lecture de Monday en cours…</strong> L’écran de chargement montre l’avancement, tableau par tableau.'
            : connecteur === false ? esc(INDISPONIBLE)
            : estDirecte
                ? '<strong>Les chiffres viennent d’une lecture directe de Monday'
                  + (quand ? ' du ' + esc(quand) : '') + '.</strong> Ils sont gardés dans ce navigateur. '
                  + '« Revenir aux données déposées » reprend la copie publiée avec la page.'
                : '<strong>Les chiffres viennent des données déposées avec la page.</strong> '
                  + '« Actualiser depuis Monday » relit les neuf tableaux à l’instant, avec votre compte Monday.';
        if (el.innerHTML !== html) el.innerHTML = html;
    }

    async function actualiserDepuisMonday(mode) {
        var st = etat();
        if (!st || enCours) return;
        if (st.chargementEnCours) { dire('Un chargement est déjà en cours.', 'error'); return; }
        if (!M || !JETON || !R) { dire('Le client Monday n’est pas chargé.', 'error'); return; }

        enCours = true; majEtatMonday();
        var avant = null;
        try {
            // « Rapide » ne relit que les lignes que le journal de Monday dit
            // modifiées depuis la dernière lecture ; sans copie gardée, ou sur
            // demande, tout est relu.
            if (M.definirModeConnecteur) M.definirModeConnecteur(mode === 'complet' ? 'complet' : 'rapide');
            connecteur = await M.connecteurDisponible();
            if (!connecteur) { dire(INDISPONIBLE, 'error', 12000); return; }

            dire('Connexion à Monday… claude.ai peut vous demander d’autoriser le connecteur.', 'info', 6000);
            var trouves;
            try { trouves = await M.listBoards(JETON); }
            catch (e) { dire(e.message, 'error', 14000); return; }

            var attendus = M.TABLEAUX_CONNECTEUR, vus = {};
            (trouves || []).forEach(function (b) { vus[String(b.id)] = b; });
            var manquants = attendus.filter(function (id) { return !vus[id]; });
            if (manquants.length) {
                dire('Votre compte Monday ne voit que ' + (attendus.length - manquants.length) + ' des '
                    + attendus.length + ' tableaux du circuit : l’actualisation serait incomplète, elle n’est pas '
                    + 'lancée. Vérifiez vos accès dans Monday.', 'error', 16000);
                return;
            }

            // Les neuf tableaux lus en direct remplacent leur copie déposée.
            // Un tableau importé à la main et qui n'est pas l'un des neuf reste.
            avant = { brutes: st.brutes, boards: st.boards };
            var numeros = {};
            attendus.forEach(function (id) { numeros[prefixeTableau(vus[id].name)] = true; });
            var gardes = (avant.boards || []).filter(function (b) {
                return String(b.id).startsWith('file:') && !numeros[prefixeTableau(b.name)];
            });
            var idsGardes = {};
            gardes.forEach(function (b) { idsGardes[String(b.id)] = true; });

            var nouveaux = attendus.map(function (id) {
                var b = vus[id], d = R.detectBoardRole(b.name);
                var prev = (avant.boards || []).find(function (x) { return String(x.id) === id; });
                return {
                    id: id, name: b.name, itemsCount: null,
                    workspace: b.workspace ? b.workspace.name : '',
                    role: prev ? prev.role : (d.role === 'ignore' ? 'adv' : d.role),
                    perimetre: prev ? prev.perimetre : (d.perimetre === 'Inconnu' ? 'Corporate' : d.perimetre),
                    source: prev ? prev.source : (d.source || 'adv'),
                    financementDefaut: prev ? prev.financementDefaut : d.financementDefaut,
                    actif: true,
                    columns: prev ? prev.columns : null,
                    mapping: prev && prev.mappingManuel ? prev.mapping : null,
                    mappingManuel: !!(prev && prev.mappingManuel),
                    charge: null,
                };
            });

            st.boards = nouveaux.concat(gardes);
            // Les factures d'une lecture directe précédente restent en place
            // jusqu'à leur remplacement : c'est ce qui permet de dire, à la
            // fin, combien sont nouvelles et combien ont disparu.
            var etaitDirecte = directe({ boards: avant.boards });
            st.brutes = (avant.brutes || []).filter(function (f) {
                return idsGardes[String(f.boardId)] || !String(f.boardId).startsWith('file:');
            });
            st.derniereErreur = null;
            st.token = JETON;

            // Le chargement lui-même est celui de l'application : mêmes
            // colonnes reconnues, même consolidation, mêmes règles d'échéance.
            // Un tableau importé à la main n'a pas d'identifiant Monday : il
            // est mis de côté le temps du chargement, ses factures restent.
            gardes.forEach(function (b) { b.__actifAvant = b.actif; b.actif = false; });
            var remettre = function () {
                gardes.forEach(function (b) { b.actif = b.__actifAvant; delete b.__actifAvant; });
            };
            var lanceur = $('#btn-boards-load');
            if (lanceur) lanceur.click();
            await attendre(50);
            if (!st.chargementEnCours) {
                remettre();
                st.boards = avant.boards; st.brutes = avant.brutes; st.token = '';
                dire('L’actualisation n’a pas pu démarrer. Les données déposées restent affichées.', 'error', 10000);
                return;
            }
            while (st.chargementEnCours) await attendre(400);
            st.token = '';
            remettre();

            var echecs = (st.boards || []).filter(function (b) { return b.erreurChargement; });
            var lues = (st.brutes || []).filter(function (f) { return !String(f.boardId).startsWith('file:'); }).length;
            if (etaitDirecte && !st.derniereErreur && lues && echecs.length) {
                // Une lecture directe existait déjà : les tableaux relus sont à
                // jour, les autres gardent leurs factures d'avant. Rien à défaire.
                dire(echecs.length + ' tableau(x) n’ont pas pu être relus (' + echecs.map(function (b) { return b.name; }).join(', ')
                    + ') : leurs factures de la lecture précédente sont conservées. Relancez l’actualisation.', 'error', 16000);
            } else if (st.derniereErreur || echecs.length || !lues) {
                var pourquoi = st.derniereErreur
                    || (echecs.length ? echecs.length + ' tableau(x) non lu(s) : '
                        + echecs.map(function (b) { return b.name; }).join(', ') : 'aucune facture reçue');
                await revenirAuDepot('L’actualisation depuis Monday n’a pas abouti (' + pourquoi
                    + '). La page reprend les données déposées.');
                return;
            }

            // Les chiffres sont ceux d'aujourd'hui : l'arrêté suit.
            var champ = $('#date-ref'), jour = jourLocal(new Date());
            if (champ && champ.value !== jour) {
                champ.value = jour;
                champ.dispatchEvent(new Event('change', { bubbles: true }));
            }
        } catch (e) {
            if (avant && etat()) { etat().token = ''; }
            dire('L’actualisation a été interrompue : ' + ((e && e.message) || e), 'error', 14000);
        } finally {
            enCours = false;
            majEtatMonday();
        }
    }

    /** Efface la lecture directe et relit la copie publiée avec la page. */
    async function revenirAuDepot(message) {
        dire(message || 'Retour aux données déposées avec la page…', message ? 'error' : 'info', 12000);
        try {
            await S.set(S.KEYS.factures, []);
            await S.set(S.KEYS.boards, []);
            await S.del(CLE_ARRETE_SERVI);
            await S.del(CLE_ACTUALISATION);
        } catch (e) { /* le rechargement fera le reste */ }
        setTimeout(function () {
            try { location.reload(); }
            catch (e) { dire('Rechargez la page pour retrouver les données déposées.', 'error', 15000); }
        }, message ? 3500 : 800);
    }

    function brancherMonday() {
        // Les boutons d'actualisation de l'application supposent un jeton,
        // qu'une page publiée n'a pas. Le clic est repris ici, avant eux.
        document.addEventListener('click', function (e) {
            var b = e.target && e.target.closest
                && e.target.closest('#btn-refresh, #btn-aging-refresh, #v3-btn-monday, #v3-btn-complet, #v3-btn-depot, #v3-btn-lexique');
            if (!b) return;
            if (b.id === 'v3-btn-lexique') { ouvrirLexique(); return; }
            e.preventDefault(); e.stopPropagation();
            if (b.disabled) return;
            if (b.id === 'v3-btn-depot') revenirAuDepot();
            else actualiserDepuisMonday(b.id === 'v3-btn-complet' ? 'complet' : 'rapide');
        }, true);

        if (M && M.connecteurDisponible) {
            M.connecteurDisponible().then(function (ok) { connecteur = !!ok; majEtatMonday(); });
        } else { connecteur = false; }
        majEtatMonday();
        // L'état se relit de temps en temps : une actualisation peut finir,
        // un dépôt se charger, sans que ce fichier en soit prévenu.
        setInterval(majEtatMonday, 4000);
        setInterval(suivreDates, 1500);
    }

    // ══════════════════════════════════════════════
    //  5. Les dates complétées à la main
    // ══════════════════════════════════════════════
    //
    // Une facture « à qualifier » n'a pas d'échéance parce qu'une date lui
    // manque dans Monday. La date saisie dans l'onglet Opérationnel est gardée
    // ici, par numéro de facture, et reposée sur la facture à chaque fois que
    // les données sont relues — dépôt ou lecture directe. Elle ne remplit
    // qu'un vide : si Monday finit par porter la date, c'est Monday qui gagne.
    var CLE_DATES = 'rec_v3_dates';
    var DATES = {};
    var brutesVues = null;
    var CHAMPS_DATES = { dateFacture: 1, dateDebutFormation: 1, dateFinFormation: 1 };

    function appliquerDates(st) {
        var n = 0;
        (st.brutes || []).forEach(function (f) {
            var o = f.cle && DATES[f.cle];
            if (!o) return;
            Object.keys(o).forEach(function (champ) {
                if (!CHAMPS_DATES[champ] || f[champ]) return;
                var d = R.parseDate(o[champ]);
                if (d) { f[champ] = d; n++; }
            });
        });
        return n;
    }
    function recalculer() {
        var champ = $('#date-ref');
        if (champ) champ.dispatchEvent(new Event('change', { bubbles: true }));
    }
    function suivreDates() {
        var st = etat();
        if (!st || st.chargementEnCours || st.brutes === brutesVues) return;
        brutesVues = st.brutes;
        if (Object.keys(DATES).length && appliquerDates(st) && (st.factures || []).length) recalculer();
    }
    async function completerDate(cle, champ, iso) {
        var st = etat();
        if (!st || !cle || !CHAMPS_DATES[champ] || !R.parseDate(iso)) return false;
        DATES[cle] = Object.assign({}, DATES[cle], {});
        DATES[cle][champ] = iso;
        if (!appliquerDates(st)) { delete DATES[cle][champ]; return false; }
        try { await S.set(CLE_DATES, DATES); } catch (e) { /* la date vaut pour cette session */ }
        recalculer();
        return true;
    }
    G.LioraV3 = { completerDate: completerDate, datesSaisies: function () { return DATES; },
                  bilan: function () { return BILAN; }, grandLivre: function () { return GL_INFO; },
                  carteEdof: function () { carteEdofOperationnel(); } };

    // ══════════════════════════════════════════════
    //  Compléments appliqués avant chaque calcul
    // ══════════════════════════════════════════════
    /**
     * Quatre compléments passent juste avant le calcul des échéances, à chaque
     * recalcul :
     *  1. le grand livre fait foi pour les règlements — date de paiement,
     *     avoir, montant manquant. Sans grand livre déposé à la main, c'est
     *     l'extrait de la balance âgée publié avec la page qui sert ;
     *  2. une facture refaite (colonne « Ancienne facture » de Monday) garde
     *     la date de la facture d'origine : la refaire ne repousse pas ce qui
     *     est dû ;
     *  3. le fichier du financeur (Filiz…) complète aussi les montants vides ;
     *  4. les lignes Sellsy au montant aberrant ou négatif (avoirs, erreurs
     *     de saisie) sont écartées des factures ajoutées depuis Sellsy.
     */
    var GL = null, GL_INFO = null, ANCIENNES = null, RAPPRO = null, RAPPRO_INFO = null, AVOIRS_NR = {}, PL_DIRECT = null, CONTROLES = [], EDOF = null;
    var BILAN = { gl: null, anciennes: 0, anciennesSansDate: 0, montantsDossier: 0, sellsyEcartees: [] };
    var PLAFOND_SELLSY = 500000;

    // ── Import EDOF depuis l'onglet Données ──
    var CLE_EDOF = 'rec_v3_edof', EDOF_BRUT = { factures: {}, avances: {}, periodes: [], dossiers: {} }, EDOF_IMPORT = null;
    /** Ajoute un lot EDOF à ce qui est connu : la ligne la plus récente d'une facture l'emporte. */
    function fusionnerEdof(lot) {
        [['factures', lot.factures || {}], ['avances', lot.avances || {}]].forEach(function (c) {
            Object.keys(c[1]).forEach(function (k) { var l = c[1][k], a = EDOF_BRUT[c[0]][k];
                if (!a || String(l[4]) >= String(a[4])) EDOF_BRUT[c[0]][k] = l; });
        });
        (lot.periodes || []).forEach(function (p) {
            if (!EDOF_BRUT.periodes.some(function (q) { return q[0] === p[0] && q[1] === p[1]; })) EDOF_BRUT.periodes.push(p);
        });
        EDOF_BRUT.periodes.sort();
        EDOF_BRUT.dossiers = EDOF_BRUT.dossiers || {};
        Object.keys(lot.dossiers || {}).forEach(function (k) { EDOF_BRUT.dossiers[k] = lot.dossiers[k]; });
    }
    /** Nom et prénom ramenés à une clé : sans accent, en majuscules, mots triés. */
    function nomCle(t) {
        return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(/[^A-Z]+/).filter(Boolean).sort().join(' ');
    }
    function poserEdof() {
        if (!Object.keys(EDOF_BRUT.factures).length && !Object.keys(EDOF_BRUT.avances).length && !Object.keys(EDOF_BRUT.dossiers || {}).length) { EDOF = null; return; }
        EDOF = { factures: {}, avances: EDOF_BRUT.avances, periodes: EDOF_BRUT.periodes, dossiers: EDOF_BRUT.dossiers || {}, parNom: {} };
        Object.keys(EDOF.dossiers).forEach(function (k) { var n = EDOF.dossiers[k][7]; if (n) (EDOF.parNom[n] = EDOF.parNom[n] || []).push(k); });
        EDOF.parDossier = {};
        Object.keys(EDOF_BRUT.factures).forEach(function (n) { var l = EDOF_BRUT.factures[n];
            EDOF.factures[I.factureKey(n)] = l;
            if (l[3]) (EDOF.parDossier[String(l[3]).replace(/\s+/g, '')] = EDOF.parDossier[String(l[3]).replace(/\s+/g, '')] || []).push(n); });
    }
    /** Lit un export EDOF (CSV à points-virgules) : renvoie un lot, ou lève une erreur lisible. */
    function lireCsvEdof(texte, nom) {
        var lignes = String(texte || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(function (l) { return l.trim(); });
        var sep = (lignes[0] || '').indexOf(';') >= 0 ? ';' : ',';
        var tete = (lignes[0] || '').split(sep).map(function (h) { return h.trim().replace(/^"|"$/g, '').toUpperCase(); });
        var col = function (n) { return tete.indexOf(n); };
        var iD = col('NUMERO_DOSSIER'), iF = col('NUMERO_FACTURE'), iT = col('TYPE FACTURE'), iE = col('DATE_EMISSION_FACTURE'),
            iM = col('MONTANT_REGLEMENT'), iS = col('STATUT_REGLEMENT'), iR = col('DATE_REGLEMENT'), iC = col('DOSSIER EN CONTROLE O/N');
        if (col('STATUT_DOSSIER') >= 0 && iD >= 0) {
            // Export « Tous les dossiers » : seuls le statut, les dates de session, les montants et le nom sont gardés.
            var jd = function (x) { return x && x.length >= 10 ? x.slice(6, 10) + '-' + x.slice(3, 5) + '-' + x.slice(0, 2) : ''; };
            var nb2 = function (x) { var v = parseFloat(String(x).replace(',', '.')); return isNaN(v) ? null : Math.round(v * 100) / 100; };
            var jS = col('STATUT_DOSSIER'), jDeb = col('DATE_DEBUT_SESSION'), jFin = col('DATE_FIN_SESSION'), jMF = col('MONTANT_FORMATION'), jFa = col('MONTANT_FACTURABLE'),
                jAc = col('DATE_DERNIERE_ACTION'), jCt = col('EN_CONTROLE'), jN = col('NOM'), jP = col('PRENOM'), lotD = { factures: {}, avances: {}, periodes: [], dossiers: {} }, nd = 0;
            for (var q = 1; q < lignes.length; q++) { var cc = lignes[q].split(sep).map(function (x) { return x.trim().replace(/^"|"$/g, ''); });
                if (!/^\d{6,}$/.test(cc[iD] || '') || !cc[jS]) continue;
                lotD.dossiers[cc[iD]] = [cc[jS], jd(cc[jDeb]), jd(cc[jFin]), nb2(cc[jMF]), nb2(cc[jFa]), jd(cc[jAc]), cc[jCt] === 'OUI', nomCle((cc[jN] || '') + ' ' + (cc[jP] || ''))]; nd++; }
            if (!nd) throw new Error('« ' + nom + ' » ne contient aucun dossier lisible.');
            lotD.nbLignes = nd;
            return lotD;
        }
        if (iD < 0 || iF < 0 || iS < 0 || iM < 0) throw new Error('« ' + nom + ' » n’est pas un export EDOF des factures : colonnes NUMERO_DOSSIER, NUMERO_FACTURE, MONTANT_REGLEMENT et STATUT_REGLEMENT attendues.');
        var lot = { factures: {}, avances: {}, periodes: [] }, min = '', max = '', n = 0;
        for (var i = 1; i < lignes.length; i++) {
            var c = lignes[i].split(sep).map(function (x) { return x.trim().replace(/^"|"$/g, ''); });
            if (!c[iD] && !c[iF]) continue;
            var em = iE >= 0 ? c[iE] : '', avance = iT >= 0 && /avance/i.test(c[iT]);
            var ligne = [Math.round(parseFloat(String(c[iM]).replace(',', '.')) * 100) / 100 || 0, iR >= 0 ? c[iR] : '', c[iS], c[iD], em, iC >= 0 && c[iC] === 'O'];
            lot[avance ? 'avances' : 'factures'][avance ? c[iD] : c[iF]] = ligne;
            if (em) { if (!min || em < min) min = em; if (em > max) max = em; }
            n++;
        }
        if (!n) throw new Error('« ' + nom + ' » ne contient aucune ligne.');
        lot.periodes = [[min, max, n]];
        return lot;
    }
    async function importerEdof(fichiers) {
        var etatEl = $('#v3-edof-etat'), recus = 0, noms = [];
        try {
            for (var i = 0; i < fichiers.length; i++) {
                var lot = lireCsvEdof(await fichiers[i].text(), fichiers[i].name);
                fusionnerEdof(lot);
                EDOF_IMPORT = EDOF_IMPORT || { factures: {}, avances: {}, periodes: [], dossiers: {} };
                Object.assign(EDOF_IMPORT.factures, lot.factures); Object.assign(EDOF_IMPORT.avances, lot.avances);
                EDOF_IMPORT.dossiers = Object.assign(EDOF_IMPORT.dossiers || {}, lot.dossiers || {});
                EDOF_IMPORT.periodes = EDOF_IMPORT.periodes.concat(lot.periodes);
                recus += lot.nbLignes || lot.periodes[0][2]; noms.push(fichiers[i].name);
            }
        } catch (e) { dire(e.message || 'Fichier EDOF illisible.', 'error', 9000); if (etatEl) majCarteEdof(); return; }
        poserEdof();
        var garde = true;
        try { await S.set(CLE_EDOF, EDOF_IMPORT); } catch (e) { garde = false; }
        recalculer();
        majCarteEdof();
        dire(recus.toLocaleString('fr-FR') + ' lignes EDOF importées' + (garde ? ' et gardées dans ce navigateur.' : ' — mais elles n’ont pas pu être gardées : il faudra réimporter à la prochaine visite.'), garde ? 'success' : 'error', 7000);
    }
    function majCarteEdof() {
        var el = $('#v3-edof-etat');
        if (!el) return;
        var f = EDOF_BRUT.factures, nb = Object.keys(f).length, verse = 0;
        Object.keys(f).forEach(function (k) { if (f[k][2] === 'Versé') verse++; });
        var jour = function (d) { return String(d || '').split('-').reverse().join('/'); };
        var p = EDOF_BRUT.periodes;
        el.innerHTML = nb ? '<b>' + nb.toLocaleString('fr-FR') + ' factures EDOF connues</b>, dont ' + verse.toLocaleString('fr-FR') + ' « Versé », et '
            + Object.keys(EDOF_BRUT.avances).length.toLocaleString('fr-FR') + ' avances, et ' + Object.keys(EDOF_BRUT.dossiers || {}).length.toLocaleString('fr-FR') + ' dossiers. Factures déposées du ' + jour(p[0] && p[0][0]) + ' au ' + jour(p.length && p[p.length - 1][1]) + '. '
            + (BILAN.edof ? BILAN.edof.toLocaleString('fr-FR') + ' factures Monday sont comptées payées grâce à EDOF.' : '')
            + (EDOF_IMPORT ? ' <span class="op-pied">Dont un import fait depuis ce navigateur.</span>' : '')
            : 'Aucun export EDOF n’est connu pour l’instant.';
        var raz = $('#v3-edof-raz'); if (raz) raz.hidden = !EDOF_IMPORT;
    }
    function brancherEdof() {
        var ancre = $('#v3-carte-monday');
        if (!ancre || $('#v3-carte-edof')) return;
        var carte = document.createElement('div');
        carte.className = 'chart-card chart-wide settings-card'; carte.id = 'v3-carte-edof';
        carte.innerHTML = '<div class="chart-header"><h3>Paiements CPF — export EDOF</h3><div class="chart-controls">'
            + '<button class="btn btn-ghost btn-sm" id="v3-edof-raz" type="button" hidden>Oublier mes imports</button>'
            + '<button class="btn btn-primary btn-sm" id="v3-edof-btn" type="button">Importer un export EDOF</button>'
            + '<input type="file" id="v3-edof-fichier" accept=".csv,text/csv" multiple hidden></div></div>'
            + '<div class="settings-body"><p id="v3-edof-etat"></p>'
            + '<p class="op-pied">Pour le CPF, EDOF fait foi : une facture « Versé » est comptée payée à la date de règlement EDOF. '
            + 'Fichiers acceptés : l’export « Factures » et l’export « Tous les dossiers » d’EDOF, au format CSV, tels qu’ils sont téléchargés. De l’export des dossiers, seuls le statut, les dates de session, les montants et le nom sont gardés. Plusieurs fichiers peuvent être choisis d’un coup ; '
            + 'un nouvel export s’ajoute aux précédents, et la ligne la plus récente d’une facture l’emporte. '
            + 'L’import est gardé dans ce navigateur : sur un autre poste, il faut le refaire.</p></div>';
        ancre.parentNode.insertBefore(carte, ancre.nextSibling);
        var champ = $('#v3-edof-fichier');
        $('#v3-edof-btn').addEventListener('click', function () { champ.click(); });
        champ.addEventListener('change', function () { var l = [].slice.call(champ.files || []); champ.value = ''; if (l.length) importerEdof(l); });
        $('#v3-edof-raz').addEventListener('click', async function () {
            EDOF_IMPORT = null;
            try { await S.set(CLE_EDOF, null); } catch (e) { /* rien à effacer */ }
            dire('Imports EDOF de ce navigateur oubliés : la page est rechargée avec les données publiées.', 'info', 3000);
            setTimeout(function () { location.reload(); }, 1200);
        });
        majCarteEdof();
        setInterval(majCarteEdof, 4000);
    }

    // ── Opérationnel : où en est EDOF pour le CPF ──
    // Les OPCO, reconnus à leur nom : dans le client Monday, ou dans le tiers de la même facture au grand livre.
    var OPCO_PAR_CLE = null;
    var NOMS_OPCO = [['ATLAS', /\bATLAS\b/], ['OPCO 2i', /\bOPCO ?2I\b/], ['AFDAS', /\bAFDAS\b/], ['AKTO', /\bAKTO\b/], ['Constructys', /\bCONSTRUCTYS\b/], ['OCAPIAT', /\bOCAPIAT\b/],
        ['L’Opcommerce', /\bOPCOMMERCE\b|\bOPCO COMMERCE\b/], ['Uniformation', /\bUNIFORMATION\b/], ['OPCO EP', /\bOPCO ?EP\b|ENTREPRISES DE PROXIMIT/], ['OPCO Mobilités', /\bOPCO MOBILIT/],
        ['OPCO Santé', /\bOPCO SANT/], ['OPCO (non précisé)', /\bOPCO\b/]];
    function nomOpco(f) {
        var parGL = OPCO_PAR_CLE && f.cle && OPCO_PAR_CLE[f.cle];
        if (parGL) return parGL;
        var t = String(f.client || '').toUpperCase();
        for (var i = 0; i < NOMS_OPCO.length; i++) if (NOMS_OPCO[i][1].test(t)) return NOMS_OPCO[i][0];
        return '';
    }
    // GoCardless : où en sont les prélèvements de l'apprenant d'une facture (rapprochement par le nom).
    var GCL_VU = null, GCL_PAR_NOM = null, GCL_PAR_CLIENT = null;
    function gclDe(f) {
        var st = etat() || {}, g = st.gcl || {}, pa = g.paiements || [];
        if (!pa.length) return null;
        if (pa !== GCL_VU) { GCL_VU = pa; GCL_PAR_NOM = {}; GCL_PAR_CLIENT = {};
            (g.clients || []).forEach(function (c) { var k = nomCle(c.nomComplet); if (k) (GCL_PAR_NOM[k] = GCL_PAR_NOM[k] || []).push(c.id); });
            pa.forEach(function (x) { if (x.clientId) (GCL_PAR_CLIENT[x.clientId] = GCL_PAR_CLIENT[x.clientId] || []).push(x); }); }
        var ids = GCL_PAR_NOM[nomCle(f.apprenant || (f.client && f.client !== '—' ? f.client : ''))] || [];
        if (!ids.length) return { etat: 'aucun', texte: 'Aucun client GoCardless à ce nom' };
        var liste = []; ids.forEach(function (i) { liste = liste.concat(GCL_PAR_CLIENT[i] || []); });
        if (!liste.length) return { etat: 'sans', texte: 'Client GoCardless sans prélèvement' };
        var ref = (st.filtres && st.filtres.dateRef && R.parseDate(st.filtres.dateRef)) || new Date();
        liste.sort(function (a, b) { return +R.parseDate(a.dateEcheance) - +R.parseDate(b.dateEcheance); });
        var ok = liste.filter(function (x) { return x.statut === 'succes'; }), rej = liste.filter(function (x) { return x.statut === 'echec'; });
        var enc = Math.round(ok.reduce(function (t, x) { return t + (x.montant || 0); }, 0) * 100) / 100, dernier = liste[liste.length - 1], dj = R.parseDate(dernier.dateEcheance);
        var recent = dj && (+ref - +dj) / 86400000 <= 45;
        var e = enc >= (f.montant || 0) - 1 ? 'solde' : recent ? (dernier.statut === 'echec' ? 'rejet' : 'encours') : 'arrete';
        var jr = dj ? jourLocal(dj).split('-').reverse().join('/') : '';
        var lib = { solde: 'Encaissée en totalité par GoCardless', encours: 'Échéancier GoCardless en cours', rejet: 'Dernier prélèvement GoCardless rejeté', arrete: 'Prélèvements GoCardless arrêtés depuis plus de 45 jours' }[e];
        return { etat: e, encaisse: enc, nbOk: ok.length, nbRejets: rej.length, dernier: jr,
                 texte: lib + ' — ' + Math.round(enc).toLocaleString('fr-FR') + ' € encaissés en ' + ok.length + ' prélèvement' + (ok.length > 1 ? 's' : '') + (rej.length ? ', ' + rej.length + ' rejet' + (rej.length > 1 ? 's' : '') : '') + ', dernier le ' + jr };
    }
    var EDOF_LOTS = [], CIRCUIT_FIN = 'CPF', PLI_TABLEAU = false, PLI_CIRCUIT = false;   // le tableau est replié au départ
    // L'état de pointage Sellsy d'une facture : d'après l'export Sellsy s'il est déposé, sinon d'après le
    // groupe Monday qui le dit (« sellsy pointé », « non remonté sur Sellsy »).
    var SELLSY_VU = null, SELLSY_PAR_CLE = null;
    function sellsyPointe(f) {
        var st = etat() || {}, lignes = (st.sellsy && st.sellsy.lignes) || [];
        if (lignes !== SELLSY_VU) { SELLSY_VU = lignes; SELLSY_PAR_CLE = null;
            if (lignes.length) { SELLSY_PAR_CLE = {}; lignes.forEach(function (l) { var k = l.cle || I.factureKey(l.numero); if (k) SELLSY_PAR_CLE[k] = l; }); } }
        var l = SELLSY_PAR_CLE && f.cle && SELLSY_PAR_CLE[f.cle];
        if (l) return l.paye ? 'oui' : 'non';
        var g = String(f.groupe || '').toLowerCase();
        if (/sellsy point/.test(g)) return 'oui';
        if (/non remont[ée] sur sellsy/.test(g)) return 'non';
        return 'inconnu';
    }
    /** Dans quel cas de « Corriger » tombe une facture. */
    var CAS_CORRIGER = [
        ['a', 'Payées, pointées sur Sellsy et Pennylane — rectification à faire sur Monday'],
        ['b', 'Payées, pointées sur Pennylane mais pas sur Sellsy — rectification à faire sur Sellsy et sur Monday'],
        ['c', 'Payées, non pointées sur Sellsy et Pennylane — à pointer'],
        ['hors', 'Réglées ou annulées en comptabilité, sans versement EDOF connu — rectification à faire sur Monday'],
        ['groupe', 'Non réglées, rangées dans un groupe Monday du circuit « Corriger »']
    ];
    // Hors CPF, EDOF n'existe pas : seuls le pointage en comptabilité et le groupe Monday comptent.
    var CAS_CORRIGER_GENERAL = [
        ['p', 'Payées, pointées en comptabilité (Pennylane) — rectification à faire sur Monday'],
        ['np', 'Payées, non pointées en comptabilité — à pointer, puis rectifier Monday'],
        ['groupe', 'Non réglées, rangées dans un groupe Monday du circuit « Corriger »']
    ];
    function casCorriger(f, cpf) {
        if (!f.paye) return 'groupe';
        if (!cpf) return f.grandLivreSoldee || f.soldeeParAvoir ? 'p' : 'np';
        if (!f.edofVerse) return 'hors';
        if (!f.grandLivreSoldee) return 'c';
        return sellsyPointe(f) === 'oui' ? 'a' : 'b';
    }
    /** Ouvre un lot dans une fenêtre, avec son export et, pour « Corriger », un filtre par cas. */
    /** Fenêtre des factures à revérifier : le motif est une colonne, et la liste est triée par motif. */
    function ouvrirLotMotifs(l) {
        var u = UI(); if (!u || !u.modal || !u.table) return false;
        var d = function (v) { var x = v && R.parseDate(v); return x ? jourLocal(x).split('-').reverse().join('/') : ''; };
        // Une information par colonne, et le texte passe à la ligne : rien n'est coupé.
        var a1 = function (k) { return l.its.some(function (f) { return (f[k] || []).length; }); };
        var liste = function (t) { return (t || []).map(function (x) { return esc(x); }).join('<br>'); };
        var cols = [
            { key: 'numero', label: 'Facture', width: '130px', format: function (v, f) { return '<b>' + esc(v || '') + '</b>' + (f.apprenant ? '<br><span class="op-pied">' + esc(f.apprenant) + '</span>' : ''); } },
            { key: 'montant', label: 'Montant', align: 'right', width: '90px', format: function (v) { return v == null ? '—' : Math.round(v).toLocaleString('fr-FR') + ' €'; } },
            { key: '__motif', label: 'Point à revérifier', width: '230px', format: function (v) { return v ? '<span class="v3-motif">' + esc(v) + '</span>' : '<span class="op-pied">rien à signaler</span>'; } }
        ];
        if (G.LioraOperationnel && G.LioraOperationnel.raisonEtape) cols.push({ key: '__raisonEtape', label: 'Raison de l’étape', width: '230px', format: function (v, f) { return esc(G.LioraOperationnel.raisonEtape(f)); } });
        if (a1('__autresMotifs')) cols.push({ key: '__autresMotifs', label: 'Autres points à revérifier', width: '220px', format: function (v) { return liste(v) || '—'; } });
        if (l.its.some(function (f) { return f.__attendu; })) cols.push({ key: '__attendu', label: 'Situation et étape attendue', width: '230px', format: function (v) { return v ? esc(v) : '—'; } });
        if (l.its.some(function (f) { return f.opcoNom; })) cols.push({ key: 'opcoNom', label: 'OPCO', width: '130px', format: function (v) { return v ? esc(v) : '—'; } });
        cols.push({ key: 'groupe', label: 'Groupe Monday', width: '200px', format: function (v) { return esc(v || ''); } });
        cols.push({ key: 'dateFinFormation', label: 'Fin de formation', width: '100px', format: d });
        cols.push((EDOF && l.its.some(function (f) { return f.financement === 'CPF'; }))
            ? { key: 'edof', label: 'EDOF', width: '170px', format: function (v, f) { return v ? esc(v.statut) + (v.date ? ' le ' + d(v.date) : '') : (f.edofDossier ? 'Dossier : ' + esc(f.edofDossier.statut) + (f.edofAvance ? '<br><span class="op-pied">avance versée</span>' : '') : 'Dossier introuvable'); } }
            : { key: 'dateEcheance', label: 'Échéance', width: '130px', format: function (v, f) { return v ? d(v) + (f.retardJours > 0 ? '<br><span class="op-pied">dépassée de ' + f.retardJours + ' j</span>' : '') : '<span class="op-pied">inconnue</span>'; } });
        if (l.its.some(function (f) { return f.financement === 'CPF'; })) cols.push(colQualifCpf);
        if (l.its.some(function (f) { return f.__gcl; })) cols.push({ key: '__gcl', label: 'GoCardless', width: '260px', format: function (v) { return v ? esc(v.texte) : '—'; } });
        if (a1('__autresDossiers')) cols.push({ key: '__autresDossiers', label: 'Autre dossier EDOF de l’apprenant', width: '280px', format: function (v) { return liste(v) || '—'; } });
        if (a1('__autresFactures')) cols.push({ key: '__autresFactures', label: 'Autre facture Monday de l’apprenant', width: '280px', format: function (v) { return liste(v) || '—'; } });
        var somme = l.its.reduce(function (t, f) { return t + (f.montant || 0); }, 0);
        u.modal(l.titre, '<p class="pil-note">' + l.its.length.toLocaleString('fr-FR') + ' facture' + (l.its.length > 1 ? 's' : '') + ' · ' + Math.round(somme).toLocaleString('fr-FR') + ' €. ' + esc(l.note || '')
            + (l.its.length > 2000 ? ' Les 2 000 premières sont affichées ; l’export les donne toutes.' : '') + '</p><div class="table-wrap-tall v3-table-libre">'
            + u.table(cols, l.its.slice(0, 2000), { vide: 'Aucune facture.' }) + '</div>',
            [{ label: 'Exporter cette liste (Excel)', action: function () { exporterControle({ code: l.code, items: l.its }); } }, { label: 'Fermer' }], { large: true });
        // Si la fenêtre ne sait pas porter un bouton d'action, l'export est ajouté à la main.
        setTimeout(function () { var pied = document.querySelector('#modal-overlay .modal-foot'); if (!pied) return;
            var deja = [].slice.call(pied.querySelectorAll('button')).filter(function (b) { return /Exporter/.test(b.textContent); })[0];
            if (deja) { deja.onclick = function (ev) { ev.stopPropagation(); ev.preventDefault(); exporterControle({ code: l.code, items: l.its }); }; return; }
            var e = document.createElement('button'); e.type = 'button'; e.className = 'btn btn-ghost btn-sm'; e.textContent = 'Exporter cette liste (Excel)';
            e.onclick = function () { exporterControle({ code: l.code, items: l.its }); }; pied.insertBefore(e, pied.firstChild); }, 60);
        return true;
    }
    /** CPF : la « Compta Qualification » ; à défaut le « Statut appli claude » ; à défaut le « Groupe / Qualification ». */
    function qualifCpf(f) {
        var b = (f && f.__brut) || {}, cles = Object.keys(b);
        var lire = function (re) { var k = cles.filter(function (x) { return re.test(x.trim()); })[0]; return k ? String(b[k] || '').trim() : ''; };
        var v = lire(/^compta\s+qualification$/i); if (v) return { v: v, src: 'Compta Qualification' };
        v = lire(/^statut\s+appli\s+claude$/i); if (v) return { v: v, src: 'Statut appli claude' };
        v = lire(/^groupe\s*\/\s*qualification$/i); if (v) return { v: v, src: 'Groupe / Qualification' };
        return null;
    }
    var colQualifCpf = { key: '__qualifCpf', label: 'Qualification compta', width: '200px', format: function (v, f) { var q = qualifCpf(f);
        return q ? esc(q.v) + (q.src !== 'Compta Qualification' ? '<br><span class="op-pied">' + esc(q.src) + '</span>' : '') : '<span class="op-pied">—</span>'; } };
    /** Fenêtre des factures sur dossier annulé ou refusé : le dossier de la facture, le nouveau dossier et son montant. */
    function ouvrirLotDossiers(l) {
        var u = UI(); if (!u || !u.modal || !u.table) return false;
        var eur1 = function (v) { return v == null ? '—' : Math.round(v).toLocaleString('fr-FR') + ' €'; };
        var jr = function (x) { return String(x || '').split('-').reverse().join('/'); };
        var its = l.its.slice().sort(function (a, b) { return (b.montant || 0) - (a.montant || 0); });
        var nd = function (f) { return f.__nouveauxDossiers || []; };
        var cols = [
            { key: 'numero', label: 'Facture', width: '150px', format: function (v, f) { return esc(v || '') + (f.apprenant ? '<br><span class="op-pied">' + esc(f.apprenant) + '</span>' : ''); } },
            { key: 'groupe', label: 'Groupe Monday' },
            colQualifCpf,
            { key: 'montant', label: 'Montant de la facture', align: 'right', width: '110px', format: eur1 },
            { key: 'edofDossier', label: 'N° de dossier sur la facture', width: '170px', format: function (v, f) { return v ? '<span class="mono">' + esc(v.numero) + '</span><br><span class="op-pied">' + esc(v.statut)
                + (f.dossierVientEdof ? ' · trouvé par le nom' : '') + '</span>' : '—'; } },
            { key: '__nouveauxDossiers', label: 'Nouveau n° de dossier', width: '190px', format: function (v, f) { return nd(f).length ? nd(f).map(function (x) {
                return '<span class="mono">' + esc(x.numero) + '</span><br><span class="op-pied">' + esc(x.statut) + (x.fin ? ' · fin ' + jr(x.fin) : '') + '</span>'; }).join('<br>') : '<span class="op-pied">aucun</span>'; } },
            { key: 'id', label: 'Montant du nouveau dossier', align: 'right', width: '130px', format: function (v, f) { return nd(f).length ? nd(f).map(function (x) {
                return eur1(x.montant) + '<br><span class="op-pied">' + (x.facturable ? 'facturable' : 'montant de la formation') + '</span>'; }).join('<br>') : '—'; } },
            { key: 'cle', label: 'Facture EDOF du nouveau dossier', width: '210px', format: function (v, f) { var t = []; nd(f).forEach(function (x) { t = t.concat(x.factures); });
                return t.length ? esc(t.join(' ; ')) : (nd(f).length ? '<span class="op-pied">aucune facture déposée</span>'
                    : ((f.__autresFactures || []).length ? '<span class="v3-trouve">Autre facture Monday : ' + esc(f.__autresFactures.join(' | ')) + '</span>' : '—')); } }
        ];
        var somme = its.reduce(function (t, f) { return t + (f.montant || 0); }, 0);
        u.modal(l.titre, '<p class="pil-note">' + its.length.toLocaleString('fr-FR') + ' facture' + (its.length > 1 ? 's' : '') + ' · ' + Math.round(somme).toLocaleString('fr-FR') + ' €. '
            + 'Pour chaque facture : le dossier qu’elle porte (annulé ou refusé), le nouveau dossier trouvé au nom du même apprenant, et son montant.</p><div class="table-wrap-tall v3-table-libre">'
            + u.table(cols, its.slice(0, 2000), { vide: 'Aucune facture.' }) + '</div>', [{ label: 'Fermer' }], { large: true });
        setTimeout(function () { var pied = document.querySelector('#modal-overlay .modal-foot'); if (!pied || pied.querySelector('.v3-export-lot')) return;
            var e = document.createElement('button'); e.type = 'button'; e.className = 'btn btn-ghost btn-sm v3-export-lot'; e.textContent = 'Exporter cette liste (Excel)';
            e.onclick = function () { exporterControle({ code: l.code, items: its }); }; pied.insertBefore(e, pied.firstChild); }, 60);
        return true;
    }
    function ouvrirLotCircuit(l, cas) {
        var OPX = G.LioraOperationnel;
        if (l && l.motifs && ouvrirLotMotifs(l)) return;
        if (l && l.dossiers && ouvrirLotDossiers(l)) return;
        if (!l || !OPX || !OPX.montrerFactures) return;
        var LISTE = l.cpf ? CAS_CORRIGER : CAS_CORRIGER_GENERAL;
        var its = cas ? l.its.filter(function (f) { return casCorriger(f, l.cpf) === cas; }) : l.its;
        var lib = cas ? (LISTE.filter(function (c) { return c[0] === cas; })[0] || [])[1] : '';
        OPX.montrerFactures(l.titre, its, cas ? lib + '.' : l.note);
        setTimeout(function () {
            var modale = document.querySelector('#modal-overlay .modal'), pied = modale && modale.querySelector('.modal-foot'), corps = modale && modale.querySelector('.modal-body');
            if (!modale) return;
            if (pied) [].slice.call(pied.querySelectorAll('button')).forEach(function (b) { if (/^Exporter en Excel/.test(b.textContent.trim())) b.style.display = 'none'; });
            if (pied && !pied.querySelector('.v3-export-lot')) {
                var e = document.createElement('button'); e.type = 'button'; e.className = 'btn btn-ghost btn-sm v3-export-lot'; e.textContent = 'Exporter cette liste (Excel)';
                e.onclick = function () { exporterControle({ code: l.code + (cas ? '-' + cas : ''), items: its }); }; pied.insertBefore(e, pied.firstChild);
            }
            if (l.filtres && corps && !corps.querySelector('.v3-filtre-cas')) {
                var compte = {}; l.its.forEach(function (f) { var k = casCorriger(f, l.cpf); compte[k] = (compte[k] || 0) + 1; });
                var boite = document.createElement('p'); boite.className = 'v3-filtre-cas';
                boite.innerHTML = '<label for="v3-cas-corriger">Filtrer :</label> <select id="v3-cas-corriger" class="v3-circuit-choix"><option value="">Toutes les factures — '
                    + l.its.length.toLocaleString('fr-FR') + '</option>' + LISTE.map(function (c) {
                        return '<option value="' + c[0] + '"' + (c[0] === cas ? ' selected' : '') + (compte[c[0]] ? '' : ' disabled') + '>' + esc(c[1]) + ' — ' + (compte[c[0]] || 0).toLocaleString('fr-FR') + '</option>'; }).join('') + '</select>';
                corps.insertBefore(boite, corps.firstChild);
                boite.querySelector('select').onchange = function () { ouvrirLotCircuit(l, this.value || null); };
            }
        }, 60);
    }

    // LES CARTES DU CIRCUIT GÉNÉRAL REPRENNENT LA SOMME DES CIRCUITS PAR FINANCEMENT. Sans cela, « Corriger » ne comptait que les
    // factures non réglées rangées dans un groupe Monday de l'étape, et oubliait les payées à déplacer et la lecture EDOF du CPF.
    var TOTAUX = {}, FINS_CONNUS = [], EN_TOTAL = false;
    var SIG_ETAPES = '', EN_REPRISE = false;
    function sameCles(a, b) { if (a.size !== b.size) return false; var ok = true; b.forEach(function (v, f) { if (ok && a.get(f) !== v) ok = false; }); return ok; }
    function poserTotaux() {
        var OPX = G.LioraOperationnel; if (!OPX || !OPX.montrerFactures) return;
        var NOMS = { ctl: 'Sous contrôle', adv: 'Rendre payable', rec: 'Relancer', cor: 'Corriger', fin: 'Clôture' };
        Object.keys(NOMS).forEach(function (k) {
            var carte = document.querySelector('.op-fcard[data-carte="' + k + '"]'); if (!carte) return;
            var vus = {}, its = [], tous = 0, visibles = OPX.dernieres ? new Set(OPX.dernieres()) : null;
            FINS_CONNUS.forEach(function (fin) { ((TOTAUX[fin] || {})[k] || []).forEach(function (f) { if (G.__etapeCircuit instanceof Map && G.__etapeCircuit.has(f) && G.__etapeCircuit.get(f) !== k) return; var c = f.id || f.cle || f.numero; if (c && vus[c]) return; if (c) vus[c] = 1; tous++; if (!visibles || visibles.has(f)) its.push(f); }); });
            var gros = carte.querySelector('.op-fbig'), ancien = gros ? parseInt(gros.textContent.replace(/[^0-9]/g, ''), 10) || 0 : 0;
            if (!gros) return;
            var note = 'Somme des circuits par financement pour l’étape « ' + NOMS[k] + ' » : factures des groupes Monday de l’étape, lecture EDOF pour le CPF' + (k === 'cor' ? ', et factures payées ou annulées par avoir encore présentes dans les tableaux des non payées' : '') + '.';
            var ouvrir = function (titre, l) { return function () { OPX.montrerFactures(titre, l, note); }; };
            gros.innerHTML = '<button type="button" class="op-lien" title="Voir ces factures"><b>' + its.length.toLocaleString('fr-FR') + '</b></button> <small>factures</small>';
            gros.querySelector('button').onclick = ouvrir('Circuit — ' + NOMS[k], its);
            var mt = gros.nextElementSibling; if (mt && /€/.test(mt.textContent)) mt.textContent = Math.round(its.reduce(function (t, f) { return t + ((f.paye || f.soldeeParAvoir) ? 0 : (f.resteDu != null && isFinite(f.resteDu) ? f.resteDu : (f.montant || 0))); }, 0)).toLocaleString('fr-FR') + ' € de restant dû';
            var parT = {}; its.forEach(function (f) { var t = f.board || '—'; (parT[t] = parT[t] || []).push(f); });
            var ou = carte.querySelector('.op-ou');
            if (ou) { [].slice.call(ou.querySelectorAll('.op-ou-l')).forEach(function (x) { x.remove(); });
                Object.keys(parT).sort(function (a, b) { return parT[b].length - parT[a].length; }).forEach(function (t) {
                    var l = document.createElement('span'); l.className = 'op-ou-l'; l.innerHTML = '<span>' + esc(t) + '</span><button type="button" class="op-lien">' + parT[t].length.toLocaleString('fr-FR') + '</button>';
                    l.querySelector('button').onclick = ouvrir('Circuit — ' + NOMS[k] + ' — ' + t, parT[t]); ou.appendChild(l); }); }
            var vieux = carte.querySelector('.v3-total-note'); if (vieux) vieux.remove();
            if (tous !== its.length) { var n = document.createElement('span'); n.className = 'op-fs v3-total-note';
                n.textContent = (tous - its.length).toLocaleString('fr-FR') + ' autres factures écartées par les filtres du haut de page (période, factures annulées par avoir) : ' + tous.toLocaleString('fr-FR') + ' au total dans « Circuit par financement ».';
                var bt = carte.querySelector('.op-fdetail'); carte.insertBefore(n, ou || bt); }
        });
    }
    function carteEdofOperationnel() {
        if (EN_TOTAL) return carteEdofBrute();
        var garde = CIRCUIT_FIN; TOTAUX = {}; carteEdofBrute(); garde = CIRCUIT_FIN;
        EN_TOTAL = true;
        try { FINS_CONNUS.slice().forEach(function (k) { if (k !== garde) { CIRCUIT_FIN = k; carteEdofBrute(); } }); }
        catch (e) { /* le total reste partiel : la carte du financement choisi est redessinée ci-dessous */ }
        CIRCUIT_FIN = garde; EN_TOTAL = false;
        var t = TOTAUX; TOTAUX = {}; carteEdofBrute(); Object.keys(TOTAUX).forEach(function (k) { t[k] = TOTAUX[k]; }); TOTAUX = t;
        G.__totauxCircuit = TOTAUX;
        // Les cartes 2 et 3 (focus par étape, par service) suivent le même rangement : on le donne à l'onglet, qui se redessine une fois.
        try { var carteEt = new Map(); FINS_CONNUS.forEach(function (fin) { ['ctl', 'adv', 'rec', 'cor', 'fin'].forEach(function (k) { ((TOTAUX[fin] || {})[k] || []).forEach(function (f) { if (!carteEt.has(f)) carteEt.set(f, k); }); }); });
            var sigEt = carteEt.size + '|' + ['ctl', 'adv', 'rec', 'cor', 'fin'].map(function (k) { var n = 0; carteEt.forEach(function (v) { if (v === k) n++; }); return n; }).join('|');
            var change = sigEt !== SIG_ETAPES || !(G.__etapeCircuit instanceof Map) || !sameCles(G.__etapeCircuit, carteEt);
            G.__etapeCircuit = carteEt; SIG_ETAPES = sigEt;
            if (change && !EN_REPRISE && G.LioraOperationnel && G.LioraOperationnel.rendre && G.LioraOperationnel.dernieres) { EN_REPRISE = true;
                try { G.LioraOperationnel.rendre(G.LioraOperationnel.dernieres()); } finally { EN_REPRISE = false; } return; }
        } catch (e) { /* les cartes gardent le comptage par groupe Monday */ }
        try { poserTotaux(); } catch (e) { /* les cartes gardent leur nombre d'origine */ }
    }
    function carteEdofBrute() {
        var st = etat(), OPX = G.LioraOperationnel, hote = $('#v3-op-edof');
        if (!hote || !st || !OPX) return;
        var hp = function (f) { return f.role !== 'sellsy' && (f.presenceRoles || [f.role]).indexOf('payees') < 0; };
        (st.factures || []).forEach(function (f) { if (f.__motif || f.__attendu || f.__autresFactures || f.__gcl) { f.__motif = null; f.__autresMotifs = null; f.__attendu = null; f.__autresFactures = null; f.__gcl = null; } });
        // Les factures B2B du tableau « 2.3. Financement pôle emploi » forment un financement à part : B2B - Pôle emploi.
        var finDe = function (f) { var k = f.financement || 'INCONNU';
            // Une facture dont le payeur est un OPCO (d'après son nom) est rangée en OPCO, quel que soit le type saisi dans Monday.
            var o = k === 'CPF' ? '' : nomOpco(f); f.opcoNom = o || null;
            // Deux familles seulement, d'après le type de la facture : alternance, ou corporate pour tout le reste.
            // Une facture rangée dans le tableau « 1.3. Entreprise - OPCO » est une facture OPCO, même si le nom du payeur n'est pas reconnu.
            if (o || (k !== 'CPF' && /^\s*1\.3\b|entreprise\s*-\s*opco/i.test(String(f.board || '')))) return /ALTERNANCE/.test(k) ? 'OPCO_ALTERNANCE' : 'OPCO_CORPORATE';
            if (k === 'OPCO') return 'OPCO_CORPORATE';
            // Une facture rangée dans un tableau « Entreprise » (1.0, 1.1, 1.2) n'est pas du financement personnel, même si Monday
            // porte « B2C » dans « Type client » : elle suit son tableau et compte en B2C-Entreprise.
            if (k === 'BTC_PERSO' && /^\s*1\.[0-2]\b/.test(String(f.board || ''))) return 'BTC_ENTREPRISE';
            // À l'inverse, une facture du tableau « 2.1. Financement Personnel » dont Monday dit, dans « Type de paiement », qu'elle est
            // payée par une entreprise, un OPCO ou France Travail n'est pas du financement personnel : elle compte avec son vrai payeur.
            if (k === 'BTC_PERSO') { var tp = String(((f.__brut || {})['Type de paiement']) || (f.qualifs || {})['Type de paiement'] || '').toLowerCase();
                if (/corporate/.test(tp)) return 'BTC_ENTREPRISE'; if (/opco/.test(tp)) return 'OPCO_CORPORATE'; if (/\baif\b/.test(tp)) return 'AIF';
                if (/agefiph/.test(tp)) return 'AGEFIPH'; if (/r[ée]gion/.test(tp)) return 'REGION'; }
            return k === 'B2B' && /^\s*2\.3\b|p[oô]le emploi/i.test(String(f.board || '')) ? 'B2B_POLE_EMPLOI' : k; };
        var cleRegle = function (k) { return k === 'B2B_POLE_EMPLOI' ? 'B2B' : k === 'OPCO_CORPORATE' ? 'OPCO' : k; };
        // « Le circuit : » puis une vignette par financement. Le CPF se lit
        // d'après EDOF ; les autres, d'après les étapes du circuit Monday.
        var libelles = {}; (st.rules || R.DEFAULT_ECHEANCE_RULES || []).forEach(function (r) { libelles[r.key] = r.label; });
        var nonReglees = (st.factures || []).filter(function (f) { return hp(f) && !f.paye && !f.soldeeParAvoir && !f.groupeTechnique && f.role !== 'technique' && f.role !== 'ignore'; });
        // Payées (EDOF, grand livre, avoir…) mais toujours dans un tableau des non payées : à rectifier dans Monday.
        var payeesADeplacer = (st.factures || []).filter(function (f) { return hp(f) && (f.paye || f.soldeeParAvoir) && !f.groupeTechnique && f.role !== 'technique' && f.role !== 'ignore'; });
        var parFin = {};
        nonReglees.concat(payeesADeplacer).forEach(function (f) { var k = finDe(f); parFin[k] = (parFin[k] || 0) + 1; });
        var fins = FINS_CONNUS = Object.keys(parFin).sort(function (a, b) { return (b === 'CPF') - (a === 'CPF') || parFin[b] - parFin[a]; });
        if (fins.indexOf(CIRCUIT_FIN) < 0) CIRCUIT_FIN = fins[0] || 'CPF';
        var nomFin = function (k) { return k === 'B2B_POLE_EMPLOI' ? 'B2B - Pôle emploi' : k === 'OPCO_CORPORATE' ? 'OPCO - Corporate' : k === 'OPCO_ALTERNANCE' ? 'OPCO - Alternance' : k === 'ALTERNANCE' ? 'Alternance - Corporate' : (libelles[k] || (k === 'INCONNU' ? 'Non renseigné' : k)); };
        var tete = '<details class="v3-pli v3-pli-carte" id="v3-pli-circuit"' + (PLI_CIRCUIT ? ' open' : '') + '><summary><h3>Circuit par financement</h3></summary>'
            + '<div class="v3-circuit-tete"><label for="v3-circuit-fin">Financement :</label><select id="v3-circuit-fin" class="v3-circuit-choix">' + fins.map(function (k) {
            return '<option value="' + esc(k) + '"' + (k === CIRCUIT_FIN ? ' selected' : '') + '>' + esc(nomFin(k)) + ' — ' + parFin[k].toLocaleString('fr-FR') + ' factures</option>'; }).join('') + '</select></div>';
        var brancherTete = function () {
            var pliC = hote.querySelector('#v3-pli-circuit'); if (pliC) pliC.addEventListener('toggle', function (ev) { if (ev.target === pliC) PLI_CIRCUIT = pliC.open; });
            var pli = hote.querySelector('details.v3-pli-tableau'); if (pli) pli.addEventListener('toggle', function () { PLI_TABLEAU = pli.open; });
            hote.querySelectorAll('[data-vers-onglet]').forEach(function (b) { b.onclick = function () { var o = document.querySelector('[data-tab="' + b.dataset.versOnglet + '"]'); if (o) o.click(); }; });
            var choix = hote.querySelector('#v3-circuit-fin'); if (choix) choix.onchange = function () { CIRCUIT_FIN = choix.value; carteEdofOperationnel(); };
            hote.querySelectorAll('[data-edof-lot]').forEach(function (b) { b.onclick = function () { ouvrirLotCircuit(EDOF_LOTS[+b.dataset.edofLot], null); }; });
            hote.querySelectorAll('[data-edof-export]').forEach(function (b) { b.onclick = function () { var l = EDOF_LOTS[+b.dataset.edofExport]; if (l) exporterControle({ code: l.code, items: l.its }); }; });
        };
        var parcours = '';
        // Vignette d'information « Factures en contentieux » : étape Clôture, ou groupe Monday qui nomme le contentieux.
        // Les dossiers qui SONT en contentieux (groupe Monday de contentieux) ou qui Y PASSENT (facture à relancer dont l'étape du
        // process ou la qualification recouvrement dit « contentieux »). Les factures « perdu » et celles à annuler n'y sont pas.
        var mentionContentieux = function (f) { var b = f.__brut || {}; return Object.keys(b).some(function (k) {
            return /etape\s+process|qualif/i.test(k) && /contentieux/i.test(String(b[k] || '')); }); };
        var enContentieux = function (f) { if (f.paye) return false; if (/contentieux|huissier|judiciaire|injonction/i.test(String(f.groupe || ''))) return true;
            if (f.financement === 'CPF' || /^\s*2\.2/.test(String(f.board || ''))) return OPX.etapeDe(f) === 'fin';
            var k = (G.__etapeCircuit instanceof Map && G.__etapeCircuit.get(f)) || OPX.etapeDe(f); return k === 'rec' && mentionContentieux(f); };
        var carteContentieux = function (liste, nom) {
            var l = liste.filter(enContentieux);
            if (!l.length) return '';
            EDOF_LOTS.push({ titre: nom + ' — factures en contentieux', its: l, motifs: true, code: 'circuit-' + CIRCUIT_FIN.toLowerCase() + '-contentieux',
                note: 'Factures non réglées dans un groupe Monday de contentieux, ou à relancer avec « contentieux » dans l’étape du process ou la qualification recouvrement (dossier à transmettre au service contentieux). Les factures « perdu » et celles à annuler n’y sont pas.' });
            var i = EDOF_LOTS.length - 1, mt = Math.round(l.reduce(function (t, f) { return t + (f.montant || 0); }, 0)).toLocaleString('fr-FR') + ' €';
            return '<span class="v3-important-carte v3-info-carte"><span class="v3-important-nb">' + (l.length ? '<button type="button" class="op-lien" data-edof-lot="' + i + '"><b>' + l.length.toLocaleString('fr-FR') + '</b></button>' : '<b>0</b>')
                + '</span><span class="v3-important-lib">Factures en contentieux</span><span class="op-pied">' + (l.length ? mt + ' <button type="button" class="v3-edof-exp" data-edof-export="' + i + '">exporter</button>' : 'aucune') + '</span></span>';
        };
        // Vignette GoCardless (financement personnel) : apprenants prélevés ce mois-ci et le mois précédent.
        var carteGoCardless = function () {
            var g = st.gcl || {}, pa = g.paiements || [];
            if (!pa.length) return '';
            var ref = (st.filtres && st.filtres.dateRef && R.parseDate(st.filtres.dateRef)) || new Date();
            var cleMois = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
            var mCour = cleMois(ref), mPrec = cleMois(new Date(ref.getFullYear(), ref.getMonth() - 1, 1));
            var compte = function (m) { var vus = {}, rej = {}; pa.forEach(function (x) { var d = x.dateEcheance && R.parseDate(x.dateEcheance); if (!d || cleMois(d) !== m || x.statut === 'annule') return;
                    var k = x.clientId || x.mandatId || x.id; vus[k] = 1; if (x.statut === 'echec') rej[k] = 1; });
                return { n: Object.keys(vus).length, rej: Object.keys(rej).length }; };
            var c = compte(mCour), q = compte(mPrec), ec = c.n - q.n;
            var nomMois = function (m) { return new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); };
            return '<span class="v3-important-carte v3-info-carte"><span class="v3-important-nb"><b>' + c.n.toLocaleString('fr-FR') + '</b></span>'
                + '<span class="v3-important-lib">Apprenants prélevés par GoCardless en ' + nomMois(mCour) + '</span>'
                + '<span class="op-pied">' + nomMois(mPrec) + ' : ' + q.n.toLocaleString('fr-FR') + ' (' + (ec > 0 ? '+' : '') + ec + ') · rejets : ' + c.rej + ' ce mois, ' + q.rej + ' le mois précédent'
                + ' <button type="button" class="v3-edof-exp" data-vers-onglet="prelevements">voir l’onglet Prélèvements</button></span></span>';
        };
        // DOUBLONS POSSIBLES : une autre facture Monday au même nom et du même montant (payée ou non, tous tableaux).
        // Pour éviter les faux doublons : le nom est celui de l'apprenant (le client ne sert que pour un particulier),
        // et les deux factures doivent être datées à moins de 45 jours l'une de l'autre — des échéances mensuelles
        // du même montant ne sont pas des doublons.
        var nomDoublon = function (g) { if (g.apprenant) return nomCle(g.apprenant);
            return (g.financement === 'BTC_PERSO' || g.financement === 'PERSO_ALTERNANCE') && g.client && g.client !== '—' ? nomCle(g.client) : ''; };
        var parNomMontant = {};
        (st.factures || []).forEach(function (g) { if (g.role === 'sellsy' || !g.montant) return; var nm = nomDoublon(g);
            if (!nm) return; var k = nm + '|' + Math.round(g.montant); (parNomMontant[k] = parNomMontant[k] || []).push(g); });
        var jourDe = function (g) { var x = g.dateFacture && R.parseDate(g.dateFacture); return x ? +x : null; };
        var doublonsDe = function (f) { if (!f.montant) return []; var nm = nomDoublon(f); if (!nm) return []; var jf = jourDe(f);
            return (parNomMontant[nm + '|' + Math.round(f.montant)] || []).filter(function (g) { if (g === f || !g.cle || g.cle === f.cle) return false;
                // La jumelle a déjà été annulée par un avoir : la facture restante est la bonne, ce n'est plus un doublon.
                if (g.soldeeParAvoir || (g.pennylane && g.pennylane.statut === 'cancelled') || f.soldeeParAvoir) return false;
                var jg = jourDe(g); return jf == null || jg == null || Math.abs(jf - jg) <= 45 * 86400000; }); };
        var decrire = function (g) { return (g.numero || '?') + ' — ' + Math.round(g.montant || 0).toLocaleString('fr-FR') + ' €, ' + (g.paye ? 'payée' : 'non payée') + ', ' + (g.groupe || g.board || ''); };
        // Les lignes rouges des vignettes sont posées une fois le tableau calculé.
        var poserRouges = function (html, rouge) { return html.replace(/<!--ROUGE:(\w+)-->/g, function (m, k) { return (rouge && rouge[k]) || ''; }); };
        // Dans une vignette : les factures qui ne devraient pas être dans cette étape, en rouge.
        var ligneRouge = function (mal, nomEtape, codeLot, autre) {
            if (!mal.length) return '';
            if (autre) { // comptées d'après EDOF : la ligne rouge dit celles que Monday range ailleurs
                EDOF_LOTS.push({ titre: nomEtape + ' — rangées ailleurs dans Monday', its: mal, motifs: true, code: codeLot,
                    note: 'Factures que leur situation dans EDOF place dans cette étape, mais qui se trouvent dans un autre groupe de Monday. La situation EDOF et l’étape Monday sont indiquées pour chacune : à déplacer dans Monday.' });
                var ia = EDOF_LOTS.length - 1, mta = Math.round(mal.reduce(function (t, f) { return t + (f.montant || 0); }, 0)).toLocaleString('fr-FR') + ' €';
                return '<span class="v3-edof-rouge">dont <button type="button" class="op-lien" data-edof-lot="' + ia + '"><b>' + mal.length.toLocaleString('fr-FR')
                    + '</b> rangées ailleurs dans Monday</button> · ' + mta + ' <button type="button" class="v3-edof-exp" data-edof-export="' + ia + '">exporter</button></span>';
            }
            mal.forEach(function (f) { if (!f.__motif) { f.__motif = 'Étape Monday différente de l’étape attendue'; f.__autresMotifs = []; } });
            EDOF_LOTS.push({ titre: nomEtape + ' — factures problématiques', its: mal, motifs: true, code: codeLot,
                note: 'Factures rangées dans cette étape dans Monday alors que leur situation en attend une autre. Le motif et l’étape attendue sont indiqués pour chacune.' });
            var i = EDOF_LOTS.length - 1, mt = Math.round(mal.reduce(function (t, f) { return t + (f.montant || 0); }, 0)).toLocaleString('fr-FR') + ' €';
            return '<span class="v3-edof-rouge">dont <button type="button" class="op-lien" data-edof-lot="' + i + '"><b>' + mal.length.toLocaleString('fr-FR')
                + '</b> factures problématiques</button> · ' + mt + ' <button type="button" class="v3-edof-exp" data-edof-export="' + i + '">exporter</button></span>';
        };
        {
            EDOF_LOTS = [];
            var its = nonReglees.filter(function (f) { return finDe(f) === CIRCUIT_FIN; });
            var payFin = payeesADeplacer.filter(function (f) { return finDe(f) === CIRCUIT_FIN; });
            var somme = function (l) { return Math.round(l.reduce(function (t, f) { return t + (f.montant || 0); }, 0)).toLocaleString('fr-FR') + ' €'; };
            var cles = {}; (OPX.CIRCUIT || []).forEach(function (e) { cles[e.k] = e; });
            var dans = function (k) { return its.filter(function (f) { return OPX.etapeDe(f) === k; }); };
            var hors = its.filter(function (f) { return !cles[OPX.etapeDe(f)]; });
            // Sans date de début ni de fin de formation, l'échéance ne peut pas se calculer : on prend alors la date d'échéance
            // de la facture elle-même (colonne « Date échéance » de Monday, la même que celle de Pennylane).
            var echue = function (f) { if (f.retardJours != null) return f.retardJours > 0; if (f.etat === 'En retard') return true;
                var d = f.dateEcheanceSource ? new Date(f.dateEcheanceSource) : null; return !!(d && !isNaN(d) && d < new Date()); };
            var nom = nomFin(CIRCUIT_FIN);
            // La règle d'échéance qui fait entrer une facture dans chaque étape, écrite en petit sous l'étape.
            var regleFin = (st.rules || []).filter(function (x) { return x.key === cleRegle(CIRCUIT_FIN); })[0] || {};
            var noteEch = String(regleFin.note || 'échéance calculée').replace(/\s+—.*$/, '');
            var minus = noteEch.charAt(0).toLowerCase() + noteEch.slice(1);
            var regV3 = (G.LioraV3Regles && G.LioraV3Regles.reglages && G.LioraV3Regles.reglages()) || {};
            var jPayable = +((regV3.controle || {}).cpfPayable) > 0 ? +regV3.controle.cpfPayable : 60, jReco = regleFin.jours != null ? regleFin.jours : 60;
            var REGLE_ETAPE = CIRCUIT_FIN === 'CPF'
                ? { ctl: 'avant fin de formation + ' + jReco + ' jours', adv: 'à partir de fin de formation + ' + jReco + ' jours',
                    rec: 'le CPF n’a pas de recouvrement : rien à relancer', fin: 'dossier sous contrôle de la Caisse des Dépôts', cor: 'facture payée, ou à rectifier' }
                : { ctl: 'avant l’échéance : ' + minus, adv: 'par principe échue, mais du ressort de l’ADV : la facture doit d’abord être rendue payable', rec: 'après l’échéance : ' + minus,
                    fin: 'après relance restée sans effet', cor: 'facture payée, ou à rectifier' };
            // CE QUE CONTIENT CHAQUE VIGNETTE, affiché au survol du petit numéro de l'étape.
            var CONTENU_ETAPE = CIRCUIT_FIN === 'CPF' ? {
                ctl: ['Facture en cours (avant la fin de formation)', 'Facture dont la fin de formation + ' + jReco + ' jours n’est pas révolue, en cours de traitement (service fait à déclarer, facture à déposer, facture déposée en attente)', '« Facture à Traiter » en parcours classique, ni à annuler ni à modifier'],
                adv: ['Fin de formation + ' + jReco + ' jours dépassée : service fait à déclarer ou à faire valider', 'Fin de formation + ' + jReco + ' jours dépassée : facture à déposer sur EDOF', 'Fin de formation + ' + jReco + ' jours dépassée : facture déposée, toujours pas versée'],
                rec: ['Aucune facture : le CPF n’a pas de recouvrement, rien à relancer'],
                fin: ['Dossier sous contrôle de la Caisse des Dépôts'],
                cor: ['Service ADV — doublon possible ou même dossier sur plusieurs factures', 'Service ADV — dossier introuvable dans EDOF', 'Service ADV — dossier annulé ou refusé', 'Service ADV — facture rejetée par EDOF', 'Service ADV — aucune information EDOF', 'Comptabilité — facture versée ou payée', 'Comptabilité — facture annulée par un avoir']
            } : CIRCUIT_FIN === 'BTC_PERSO' ? {
                ctl: ['Facture avant échéance (début de formation pas encore atteint)', 'Facture sous prélèvement GoCardless validé, sans rejet ni arrêt'],
                adv: ['Groupes « Factures à qualifier » et « Factures à suivre »', 'Facture en cours dont l’échéance est dépassée, pas encore passée en recouvrement'],
                rec: ['Facture rangée dans les groupes de recouvrement'],
                fin: ['Contentieux, perdu, attente de décision de passage en perte'],
                cor: ['Paiement reçu non pointé', 'Facture à annuler ou à rectifier']
            } : {
                ctl: ['Facture avant échéance, dans aucune étape du circuit'],
                adv: ['Facture non conforme ou incomplète, à rendre payable'],
                rec: ['Facture échue à relancer'],
                fin: ['Contentieux, perdu, attente de décision de passage en perte'],
                cor: ['Paiement reçu non lettré', 'Facture à annuler, toute autre clôture']
            };
            var bulle = function (code, titre) { var c = CONTENU_ETAPE[code === 'sous-controle' ? 'ctl' : code]; if (!c) return '';
                return '<span class="v3-edof-bulle" role="tooltip"><b>' + esc(titre) + ' — factures concernées</b>' + c.map(function (x) { return '<span>• ' + esc(x) + '</span>'; }).join('') + '</span>'; };
            var vignette = function (n, l, titre, quoi, faire, code, classe, encart) {
                EDOF_LOTS.push({ titre: nom + ' — ' + titre, its: l, note: quoi, code: 'circuit-' + CIRCUIT_FIN.toLowerCase() + '-' + code });
                (TOTAUX[CIRCUIT_FIN] = TOTAUX[CIRCUIT_FIN] || {})[code === 'sous-controle' ? 'ctl' : code] = l;
                var i = EDOF_LOTS.length - 1;
                return '<div class="v3-edof-tuile ' + (classe || '') + '"><span class="v3-edof-rang" tabindex="0">' + n + bulle(code, titre) + '</span><span class="v3-edof-nb">'
                    + (l.length ? '<button type="button" class="op-lien" data-edof-lot="' + i + '" title="Voir ces factures"><b>' + l.length.toLocaleString('fr-FR') + '</b></button>' : '<b>0</b>')
                    + '</span><span class="v3-edof-titre">' + esc(titre) + '</span><span class="v3-edof-mt">' + somme(l)
                    + (l.length ? ' <button type="button" class="v3-edof-exp" data-edof-export="' + i + '">exporter</button>' : '') + '</span>'
                    + '<span class="op-pied">' + esc(quoi) + '</span>' + (encart || '') + '<!--ROUGE:' + (code === 'sous-controle' ? 'ctl' : code) + '-->'
                    + (REGLE_ETAPE[code === 'sous-controle' ? 'ctl' : code] ? '<span class="v3-edof-regle">Règle : ' + esc(REGLE_ETAPE[code === 'sous-controle' ? 'ctl' : code]) + '</span>' : '')
                    + '<span class="v3-edof-faire">→ ' + esc(faire) + '</span></div>';
            };
            var REPART = null;
            var monterParcours = function () {
            // UNE FACTURE SOUS PRÉLÈVEMENT GOCARDLESS VALIDÉ n'est pas à relancer, même après son échéance : Monday la dit
            // « Gocard validé » / « Gocardless ( pour monday) », le prélèvement suit son échéancier. Elle ne repasse en
            // recouvrement que si GoCardless signale un rejet ou un arrêt des prélèvements.
            var gclValide = function (f) { var q = f.qualifs || {}; if (!/gocard/i.test([q['Qualification Générale'], q['Groupe'], f.groupeOrigine].join(' '))) return false;
                var g = gclDe(f); return !(g && (g.etat === 'rejet' || g.etat === 'arrete')); };
            var horsGcl = hors.filter(function (f) { return echue(f) && gclValide(f); });
            var horsEchuesTous = hors.filter(function (f) { return echue(f) && !gclValide(f); }), n = 1;
            var parEtape = {}, tuiles = vignette(n++, REPART ? REPART.ctl : hors.filter(function (f) { return !echue(f); }).concat(horsGcl), 'Sous contrôle', REPART ? 'D’après EDOF : session en cours, rien à réclamer pour l’instant.' : 'Avant échéance, dans aucune étape du circuit' + (horsGcl.length ? ', ou sous prélèvement GoCardless validé (' + horsGcl.length + ')' : '') + '.', REPART ? 'Service ADV' : 'rien à faire pour l’instant', 'sous-controle');
            (OPX.CIRCUIT || []).forEach(function (e) {
                var lot = dans(e.k), quoi = 'Groupes Monday de l’étape « ' + e.n + ' » (' + e.svc + ').';
                var qui = e.svc + ' · cible ' + e.cible + ' j';
                if (REPART) { lot = REPART[e.k] || []; quoi = 'D’après EDOF : ' + (REPART_LIB[e.k] || '') + '.'; }
                var encartCor = '';
                if (REPART && e.k === 'cor') {
                    // Dans « Corriger », deux services : l'ADV annule ou refait les factures ; la Comptabilité rectifie les payées.
                    var lAdv = lot.filter(function (f) { return f.__corAdv; }), lCpta = lot.filter(function (f) { return !f.__corAdv; });
                    lAdv.forEach(function (f) { if (!f.__attendu) f.__attendu = f.__corAdv; });
                    EDOF_LOTS.push({ titre: nom + ' — Corriger — à traiter par le service ADV', its: lAdv, motifs: true, code: 'circuit-cpf-cor-service-adv',
                        note: 'Factures potentiellement à annuler ou à refaire : doublon possible, dossier introuvable dans EDOF, facture non annulée sur un dossier annulé, facture rejetée par EDOF. Le motif est indiqué pour chacune.' });
                    var iA = EDOF_LOTS.length - 1;
                    EDOF_LOTS.push({ titre: nom + ' — Corriger — à traiter par la Comptabilité', its: lCpta, code: 'circuit-cpf-cor-comptabilite', filtres: true, cpf: true,
                        note: 'Factures versées, payées ou annulées par avoir, encore dans les tableaux Monday des non payées : à pointer ou à rectifier.' });
                    var iC = EDOF_LOTS.length - 1;
                    var part = function (l, i, lib) { return '<span class="v3-edof-part"><b>' + esc(lib) + '</b> : ' + (l.length ? '<button type="button" class="op-lien" data-edof-lot="' + i + '"><b>' + l.length.toLocaleString('fr-FR') + '</b> factures</button> · ' + somme(l)
                        + ' <button type="button" class="v3-edof-exp" data-edof-export="' + i + '">exporter</button>' : 'aucune') + '</span>'; };
                    encartCor = part(lAdv, iA, 'Service ADV — à annuler ou à refaire') + part(lCpta, iC, 'Comptabilité — payées à rectifier');
                    qui = 'Service ADV et Comptabilité, selon le cas';
                }
                if (!REPART && e.k === 'cor' && payFin.length) {
                    var nAv = payFin.filter(function (f) { return f.soldeeParAvoir && !f.paye; }).length;
                    quoi = 'Dont ' + (payFin.length - nAv) + ' payées mais pas encore déplacées dans les payées' + (nAv ? ', ' + nAv + ' annulées par un avoir et encore dans Monday' : '') + ' (à rectifier dans Monday), et ' + lot.length + ' dans un groupe Monday du circuit « Corriger ».';
                    lot = lot.concat(payFin);
                }
                var encart = '';
                // Financement personnel : une facture échue restée dans « Facture en cours » est encore à rendre payable (service ADV),
                // et non à relancer, tant qu'aucun paiement n'est trouvé dans Pennylane.
                // Entreprise ADV (1.1), OPCO (1.3), Pôle emploi (2.3) et Financement complexe (2.4) : leurs factures échues restées
                // « en cours » sont à rendre payables par l'ADV, pas à relancer, comme en financement personnel.
                var versAdv = function (f) { return CIRCUIT_FIN === 'BTC_PERSO' || /^\s*(1\.[13]|2\.[34])\b/.test(String(f.board || '')); };
                var etapeEchues = e.k === 'adv' || e.k === 'rec' ? e.k : null;
                var horsEchues = horsEchuesTous.filter(function (f) { return (versAdv(f) ? 'adv' : 'rec') === e.k; });
                if (!REPART && etapeEchues && horsEchues.length) {
                    // Échues mais restées dans un groupe « en cours » : elles relèvent du recouvrement, et le disent en rouge.
                    EDOF_LOTS.push({ titre: nom + ' — échues, encore dans un groupe « en cours »', its: horsEchues,
                        note: etapeEchues === 'adv' ? 'Échéance passée, encore dans un groupe « en cours », aucun paiement trouvé : à rendre payable par le service ADV (pas de relance pour le financement personnel, l’OPCO, Pôle emploi et le financement complexe).' : 'Échéance passée, mais le groupe Monday n’est rangé dans aucune étape du circuit : à déplacer en recouvrement dans Monday.', code: 'circuit-' + CIRCUIT_FIN.toLowerCase() + '-echues-hors-etape' });
                    var ih = EDOF_LOTS.length - 1;
                    var gcl = horsEchues.map(gclDe), nSolde = gcl.filter(function (x) { return x && x.etat === 'solde'; }).length, nCours = gcl.filter(function (x) { return x && x.etat === 'encours'; }).length;
                    EDOF_LOTS[ih].motifs = true;
                    encart = '<span class="v3-edof-rouge">dont <button type="button" class="op-lien" data-edof-lot="' + ih + '"><b>' + horsEchues.length.toLocaleString('fr-FR')
                        + '</b> échues encore dans un groupe « en cours »</button>' + (nSolde || nCours ? ' (GoCardless : ' + nSolde + ' encaissées en totalité, ' + nCours + ' en cours de prélèvement)' : '') + ' · ' + somme(horsEchues) + ' <button type="button" class="v3-edof-exp" data-edof-export="' + ih + '">exporter</button></span>';
                    quoi = lot.length.toLocaleString('fr-FR') + ' dans les groupes Monday de l’étape « ' + e.n + ' », et ' + horsEchues.length + ' échues à y déplacer.';
                    lot = lot.concat(horsEchues);
                }
                parEtape[e.k] = vignette(n++, lot, e.n, quoi, qui, e.k, e.k === 'rec' ? 'fort' : '', encart + encartCor);
                if (e.k === 'cor') { EDOF_LOTS[EDOF_LOTS.length - 1].filtres = true; EDOF_LOTS[EDOF_LOTS.length - 1].cpf = CIRCUIT_FIN === 'CPF' && !!EDOF; }
            });
            parcours = '<p class="pil-note">Les ' + (its.length + payFin.length).toLocaleString('fr-FR') + ' factures ' + esc(nom) + ' encore dans les tableaux Monday des non payées, rangées dans l’ordre du circuit : '
                + its.length.toLocaleString('fr-FR') + ' non réglées' + (payFin.length ? ' et ' + payFin.length.toLocaleString('fr-FR') + ' payées à déplacer (dans « Corriger »)' : '') + '. '
                + (REPART ? '<b>Comptées d’après EDOF</b> : chaque facture est dans l’étape où sa situation EDOF la place ; la ligne rouge donne celles que Monday range ailleurs. ' : '')
                + 'Chaque nombre ouvre ses factures ; « exporter » en donne la liste Excel. Cette carte ne suit pas les filtres de période.</p>'
                // « Sous contrôle » reste en dehors ; les quatre étapes forment un cercle, chacune fléchée vers la suivante.
                + '<div class="v3-edof-hors-cercle">' + tuiles + '</div>'
                + '<div class="op-cercle v3-cercle">' + (parEtape.adv || '') + '<span class="op-fl op-fl-h" aria-hidden="true">→</span>' + (parEtape.rec || '')
                + '<span class="op-fl-vide"></span><span class="op-cercle-centre">Le circuit</span><span class="op-fl op-fl-v" aria-hidden="true">↓</span>'
                + (parEtape.cor || '') + '<span class="op-fl op-fl-h op-fl-g" aria-hidden="true">←</span>' + (parEtape.fin || '') + '</div>';
            };
            var REPART_LIB = { adv: 'service fait à déclarer ou à faire valider, facture à déposer, ou déposée depuis moins de 60 jours après la fin de formation',
                rec: 'facture déposée, fin de formation + 60 jours dépassée, toujours pas versée', fin: 'dossier sous contrôle de la Caisse des Dépôts, paiement suspendu',
                cor: 'versée, payée ou annulée par avoir ; et les factures potentiellement à annuler, à traiter par le service ADV : doublon possible, dossier introuvable, facture non annulée sur un dossier annulé, facture rejetée' };
            monterParcours();
        }
        if (CIRCUIT_FIN !== 'CPF' || !EDOF) {
            var dg = detailGeneral();
            hote.innerHTML = '<div class="charts-grid"><div class="chart-card chart-wide">' + tete + poserRouges(parcours, dg.rouge) + dg.html + '</details></div></div>';
            brancherTete();
            return;
        }
        // ── Le même niveau de détail que le CPF, pour un financement sans EDOF : retard × étape,
        //    factures payées à corriger, groupes Monday, et facturation à revérifier triée par motif.
        function detailGeneral() {
            var nomF = nomFin(CIRCUIT_FIN);
            var itsF = nonReglees.filter(function (f) { return finDe(f) === CIRCUIT_FIN; });
            var payF = payeesADeplacer.filter(function (f) { return finDe(f) === CIRCUIT_FIN; });
            var tousF = itsF.concat(payF);
            var e0 = function (l) { return Math.round(l.reduce(function (t, f) { return t + (f.montant || 0); }, 0)).toLocaleString('fr-FR') + ' €'; };
            var pose = function (l, titre, note, code) { EDOF_LOTS.push({ titre: titre, its: l, note: note, code: 'circuit-' + CIRCUIT_FIN.toLowerCase() + '-' + code }); return EDOF_LOTS.length - 1; };
            var nbL = function (l, i) { return l.length ? '<button type="button" class="op-lien" data-edof-lot="' + i + '" title="Voir ces factures"><b>' + l.length.toLocaleString('fr-FR') + '</b></button>' : '<b>0</b>'; };
            var ex = function (l, i) { return l.length ? ' <button type="button" class="v3-edof-exp" data-edof-export="' + i + '">exporter</button>' : ''; };
            var ligne = function (l, lib, note, code) { var i = pose(l, nomF + ' — ' + lib, note, code); return nbL(l, i) + ' ' + esc(lib) + ' <span class="op-pied">· ' + e0(l) + ex(l, i) + '</span>'; };
            var etapeM = function (f) { var k = OPX.etapeDe(f); return cles[k] ? k : 'cours'; };
            var pointee = function (f) { return f.grandLivreSoldee || f.soldeeParAvoir; };

            // 1. Retard × étape du circuit
            var COLS = [{ k: 'ctl', n: 'Sous contrôle' }].concat((OPX.CIRCUIT || []).map(function (e) { return { k: e.k, n: e.n }; }));
            var colDe = function (f) { if (f.paye) return 'cor'; var k = OPX.etapeDe(f); if (cles[k]) return k; return echue(f) ? 'rec' : 'ctl'; };
            var r = function (f) { return f.retardJours; };
            var LIGNES = [
                { n: '1 · Pas encore échue', faire: 'rien à faire, sauf si elle est déjà relancée', l: itsF.filter(function (f) { return f.dateEcheance && !(r(f) > 0); }), code: 'non-echue', att: 'ctl' },
                { n: '2 · Échue depuis 1 à 30 jours', faire: 'première relance', l: itsF.filter(function (f) { return r(f) > 0 && r(f) <= 30; }), code: 'retard-1-30', att: 'rec' },
                { n: '3 · Échue depuis 31 à 90 jours', faire: 'relance suivie', l: itsF.filter(function (f) { return r(f) > 30 && r(f) <= 90; }), code: 'retard-31-90', att: 'rec' },
                { n: '4 · Échue depuis 91 à 360 jours', faire: 'relance ferme, envisager la clôture', l: itsF.filter(function (f) { return r(f) > 90 && r(f) <= 360; }), code: 'retard-91-360', att: 'rec' },
                { n: '5 · Échue depuis plus de 360 jours', faire: 'clôture ou contentieux', l: itsF.filter(function (f) { return r(f) > 360; }), code: 'retard-plus-360', att: 'fin' },
                { n: '6 · Échéance impossible à calculer', faire: 'compléter la date manquante', l: itsF.filter(function (f) { return !f.dateEcheance; }), code: 'echeance-inconnue', att: 'cor' },
                { n: '7a · Payée, pointée en comptabilité', faire: 'rectifier Monday : déplacer dans les payées', l: payF.filter(pointee), code: 'payee-pointee', att: 'cor' },
                { n: '7b · Payée, non pointée en comptabilité', faire: 'pointer, puis rectifier Monday', l: payF.filter(function (f) { return !pointee(f); }), code: 'payee-non-pointee', att: 'cor' }
            ];
            // Dans quelles étapes une facture est-elle à sa place ? Selon sa situation, pas selon une seule case.
            var ADMIS = { 'non-echue': ['ctl', 'adv', 'cor'], 'retard-1-30': ['adv', 'rec', 'fin', 'cor'], 'retard-31-90': ['adv', 'rec', 'fin', 'cor'], 'retard-91-360': ['adv', 'rec', 'fin', 'cor'],
                'retard-plus-360': ['adv', 'rec', 'fin', 'cor'], 'echeance-inconnue': ['cor'], 'payee-pointee': ['cor'], 'payee-non-pointee': ['cor'] };
            var LIB_ATT = { 'non-echue': 'Sous contrôle ou Rendre payable', 'retard-1-30': 'Rendre payable ou Relancer', 'retard-31-90': 'Rendre payable ou Relancer', 'retard-91-360': 'Rendre payable ou Relancer', 'retard-plus-360': 'Rendre payable, Relancer ou Clôture',
                'echeance-inconnue': 'Corriger', 'payee-pointee': 'Corriger', 'payee-non-pointee': 'Corriger' };
            // Une facture rangée dans un groupe « Factures non conformes » y est à sa place, même échue : elle attend d'être corrigée.
            var nonConforme = function (f) { return /non[ -]?conforme/i.test(String(f.groupe || '')); };
            LIGNES.forEach(function (L) { var adm = ADMIS[L.code] || [L.att]; L.admis = function (f) { return f && nonConforme(f) ? adm.concat(['adv']) : adm; }; L.lib = LIB_ATT[L.code]; });
            var cell = function (l, titre, code, attendue, mal) { if (!l.length) return '<td class="n v3-vide' + (attendue ? ' v3-attendue' : '') + '">—</td>';
                var i = pose(l, titre, 'Ancienneté du retard et étape du circuit Monday croisées.', code);
                EDOF_LOTS[i].motifs = true;
                return '<td class="n' + (attendue ? ' v3-attendue' : '') + (mal ? ' v3-malplace' : '') + '">' + nbL(l, i) + '<br><span class="op-pied">' + e0(l) + '</span></td>'; };
            var matrice = '<div class="table-wrap"><table class="op-t v3-croise"><thead><tr><th>Où en est la facture ↓ &nbsp;/&nbsp; étape du circuit →</th>'
                + COLS.map(function (c) { return '<th class="n">' + esc(c.n) + '</th>'; }).join('') + '<th class="n">Total</th></tr></thead><tbody>'
                + LIGNES.map(function (L) { var i = pose(L.l, nomF + ' — ' + L.n, 'Factures ' + nomF + ' dans cette situation.', L.code); EDOF_LOTS[i].motifs = true;
                    var nomAtt = L.lib || (COLS.filter(function (c) { return c.k === L.att; })[0] || {}).n;
                    return '<tr><td><b>' + esc(L.n) + '</b><br><span class="op-pied">→ ' + esc(L.faire) + '</span>'
                        + (nomAtt ? '<br><span class="v3-etape-circuit">Étape du circuit : ' + esc(nomAtt) + '</span>' : '') + '</td>'
                        + COLS.map(function (c) { var lc = L.l.filter(function (f) { return colDe(f) === c.k; });
                            return cell(lc, nomF + ' — ' + L.n + ' × ' + c.n, L.code + '-' + c.k, c.k === L.att, lc.some(function (f) { return L.admis(f).indexOf(c.k) < 0; })); }).join('')
                        + '<td class="n"><b>' + nbL(L.l, i) + '</b><br><span class="op-pied">' + e0(L.l) + ex(L.l, i) + '</span></td></tr>'; }).join('')
                + '<tr class="total"><td>Total</td>' + COLS.map(function (c) { return cell(tousF.filter(function (f) { return colDe(f) === c.k; }), nomF + ' — ' + c.n, 'total-' + c.k); }).join('')
                + '<td class="n"><b>' + tousF.length.toLocaleString('fr-FR') + '</b></td></tr></tbody></table></div>';

            // 2. Les payées à corriger, et leurs groupes
            var parG = {}; payF.forEach(function (f) { var k = (f.groupe || '—') + '|' + (f.board || ''); (parG[k] = parG[k] || []).push(f); });
            var lignesG = Object.keys(parG).sort(function (a, b) { return parG[b].length - parG[a].length; }).map(function (k) { var l = parG[k], g = k.split('|')[0], t = k.split('|')[1];
                var i = pose(l, nomF + ' payées — ' + g, 'Factures payées encore dans le groupe Monday « ' + g + ' » (' + t + ').', 'payees-' + g.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 30));
                var np = l.filter(function (f) { return !pointee(f); }).length;
                return '<tr><td>' + esc(g) + '<br><span class="op-pied">' + esc(t) + '</span></td><td class="n">' + nbL(l, i) + '</td><td class="n">' + e0(l) + '</td><td class="n">'
                    + (np ? np + ' non pointée' + (np > 1 ? 's' : '') : 'toutes pointées') + '</td><td class="n">' + ex(l, i) + '</td></tr>'; }).join('');
            var blocPayees = payF.length ? '<div class="v3-edof-detail"><div><b>Les ' + payF.length.toLocaleString('fr-FR') + ' factures payées, à corriger</b><ul class="v3-edof-sous">'
                + '<li>' + ligne(payF.filter(pointee), 'pointées en comptabilité → rectifier Monday', 'Payées et lettrées au grand livre (ou annulées par avoir) : il ne reste qu’à les déplacer dans les payées dans Monday.', 'payee-pointee') + '</li>'
                + '<li>' + ligne(payF.filter(function (f) { return !pointee(f); }), 'non pointées → à pointer, puis rectifier Monday', 'Monday les donne payées, mais le grand livre ne les montre pas soldées.', 'payee-non-pointee') + '</li></ul>'
                + '<p class="op-pied">Pointée = lettrée au grand livre arrêté au ' + String((GL_INFO && GL_INFO.arrete) || '').split('-').reverse().join('/') + '.</p></div>'
                + '<div><b>Dans quel groupe Monday elles sont encore</b><div class="pil-defile"><table class="op-t"><thead><tr><th>Groupe Monday</th><th class="n">Factures</th><th class="n">Montant</th>'
                + '<th class="n">Pointage</th><th></th></tr></thead><tbody>' + lignesG + '</tbody></table></div></div></div>' : '';

            // 3. Facturation à revérifier, un motif par facture
            var parNumero = {}; tousF.forEach(function (f) { var k = f.cle || f.numero; if (k) (parNumero[k] = parNumero[k] || []).push(f); });
            // Les échues restées « en cours », avec ce que GoCardless dit de l'apprenant. Un échéancier en cours n'est pas une anomalie.
            var echuesEnCoursF = itsF.filter(function (f) { return echue(f) && etapeM(f) === 'cours'; });
            echuesEnCoursF.forEach(function (f) { f.__gcl = gclDe(f); });
            var VER = [
                ['Payée, mais encore rangée en recouvrement dans Monday', 'La facture est réglée ; elle est pourtant dans une étape de relance ou de clôture.',
                    payF.filter(function (f) { var k = etapeM(f); return k === 'rec' || k === 'fin'; }), 'payee-encore-relancee'],
                ['Règlement reçu en comptabilité, non lettré', 'Un règlement non lettré correspond probablement à cette facture : à pointer.',
                    itsF.filter(function (f) { return f.reglementPropose; }), 'reglement-non-lettre'],
                ['Échue « en cours », mais encaissée en totalité par GoCardless', 'Les prélèvements GoCardless de l’apprenant couvrent le montant de la facture : elle est à passer en payée dans Monday.',
                    echuesEnCoursF.filter(function (f) { return f.__gcl && f.__gcl.etat === 'solde'; }), 'gcl-soldee'],
                ['Échue « en cours », dernier prélèvement GoCardless rejeté', 'L’échéancier est actif mais le dernier prélèvement a été rejeté : à relancer.',
                    echuesEnCoursF.filter(function (f) { return f.__gcl && f.__gcl.etat === 'rejet'; }), 'gcl-rejet'],
                ['Échue « en cours », prélèvements GoCardless arrêtés', 'Des prélèvements ont eu lieu, mais plus aucun depuis 45 jours et la facture n’est pas soldée : à relancer.',
                    echuesEnCoursF.filter(function (f) { return f.__gcl && f.__gcl.etat === 'arrete'; }), 'gcl-arrete'],
                ['Échue, mais encore dans un groupe « en cours »', 'L’échéance est passée, la facture n’est dans aucune étape du circuit et aucun prélèvement GoCardless ne la couvre : personne ne la suit.',
                    echuesEnCoursF.filter(function (f) { return !f.__gcl || f.__gcl.etat === 'aucun' || f.__gcl.etat === 'sans'; }), 'echue-hors-etape'],
                ['En recouvrement avant son échéance', 'La facture est dans un groupe de relance alors que son échéance calculée n’est pas passée : arrivée trop tôt, ou date fausse dans Monday.',
                    itsF.filter(function (f) { return etapeM(f) === 'rec' && f.dateEcheance && !echue(f); }), 'recouvrement-trop-tot'],
                ['Facture saisie deux fois dans Monday', 'La même facture apparaît sur plusieurs lignes ou plusieurs tableaux Monday.',
                    tousF.filter(function (f) { return f.doublonOperationnel || f.doublonPayees; }), 'doublon-monday'],
                ['Doublon possible : même nom et même montant sur une autre facture', 'Une autre facture Monday porte le même nom d’apprenant et le même montant, avec un autre numéro, et les deux sont datées à moins de 45 jours l’une de l’autre : facture refaite sans annuler l’ancienne, ou saisie en double. L’autre facture est indiquée dans la liste et dans l’export.',
                    tousF.filter(function (f) { var d = doublonsDe(f); if (d.length) f.__autresFactures = d.map(decrire); return d.length; }), 'doublon-possible'],
                ['Échéance impossible à calculer', 'Une date manque (facture, début ou fin de formation) : la facture sort des taux.',
                    itsF.filter(function (f) { return !f.dateEcheance; }), 'echeance-inconnue'],
                ['Montant absent ou nul', 'Sans montant, la facture ne pèse pas dans les indicateurs en euros.',
                    tousF.filter(function (f) { return f.montant == null || f.montant === 0; }), 'montant-absent'],
                ['Facture refaite (ancienne facture connue)', 'L’échéance est calculée sur la date de la facture d’origine : vérifier que l’ancienne facture est bien annulée.',
                    itsF.filter(function (f) { return (f.anciennesFactures || []).length; }), 'facture-refaite']
            ];
            // B2C-Entreprise et B2B : seuls trois motifs comptent comme « à revérifier ».
            var MOTIFS_SEULS = ['BTC_ENTREPRISE', 'B2B', 'B2B_POLE_EMPLOI'].indexOf(CIRCUIT_FIN) >= 0 ? ['payee-encore-relancee', 'reglement-non-lettre', 'gcl-soldee', 'gcl-rejet', 'gcl-arrete', 'echue-hors-etape'] : null;
            var VER_TOUT = VER;   // la vignette « doublon possible » existe pour tous les financements, même ceux dont la liste à revérifier est restreinte
            if (MOTIFS_SEULS) VER = VER.filter(function (v) { return MOTIFS_SEULS.indexOf(v[3]) >= 0; });
            var idDe = function (f) { return f.id || f.cle || f.numero; }, motifs = {}, fact = {};
            VER.forEach(function (v) { v[2].forEach(function (f) { var k = idDe(f); (motifs[k] = motifs[k] || []).push(v[0]); fact[k] = f; }); });
            var toutes = Object.keys(fact).map(function (k) { var f = fact[k]; f.__motif = motifs[k][0]; f.__autresMotifs = motifs[k].slice(1); return f; });
            var rang = {}; VER.forEach(function (v, i) { rang[v[0]] = i; });
            toutes.sort(function (x, y) { return rang[x.__motif] - rang[y.__motif] || (y.montant || 0) - (x.montant || 0); });
            var lignesM = VER.map(function (v) { var l = toutes.filter(function (f) { return f.__motif === v[0]; });
                var i = pose(l, nomF + ' — à revérifier — ' + v[0], v[1], 'a-reverifier-' + v[3]); EDOF_LOTS[i].motifs = true; EDOF_LOTS[i].code = 'a-reverifier-' + CIRCUIT_FIN.toLowerCase() + '-' + v[3];
                var aussi = v[2].length - l.length;
                return '<tr' + (l.length ? '' : ' class="v3-rien"') + '><td><span class="v3-motif">' + esc(v[0]) + '</span><br><span class="op-pied">' + esc(v[1])
                    + (aussi > 0 ? ' ' + aussi + ' autre(s) facture(s) ont aussi ce motif, mais sont rangées sous un motif plus important.' : '') + '</span></td><td class="n">' + nbL(l, i)
                    + '</td><td class="n">' + (l.length ? e0(l) : '—') + '</td><td class="n">' + ex(l, i) + '</td></tr>'; }).join('');
            var iT = pose(toutes, nomF + ' — facturation à revérifier, triée par motif', 'Chaque facture est rangée sous son motif le plus important.', 'x');
            EDOF_LOTS[iT].motifs = true; EDOF_LOTS[iT].code = 'a-reverifier-' + CIRCUIT_FIN.toLowerCase() + '-toutes';
            // UN SEUL TABLEAU : sous les lignes du retard, les autres points à revérifier, étape par étape, en rouge.
            var lignesB = VER.map(function (v) { if (!v[2].length) return '';
                var i = pose(v[2], nomF + ' — à revérifier — ' + v[0], v[1], 'x'); EDOF_LOTS[i].motifs = true; EDOF_LOTS[i].code = 'a-reverifier-' + CIRCUIT_FIN.toLowerCase() + '-' + v[3];
                return '<tr class="v3-ligne-motif"><td><span class="v3-motif">' + esc(v[0]) + '</span>'
                    + (['doublon-possible', 'payee-encore-relancee', 'reglement-non-lettre', 'gcl-soldee', 'gcl-rejet', 'gcl-arrete', 'echue-hors-etape', 'doublon-monday', 'echeance-inconnue'].indexOf(v[3]) >= 0 ? ' <span class="v3-important">important</span>' : '')
                    + '<br><span class="op-pied">' + esc(v[1]) + '</span></td>'
                    + COLS.map(function (c) { var l = v[2].filter(function (f) { return colDe(f) === c.k; }); if (!l.length) return '<td class="n v3-vide">—</td>';
                        var j = pose(l, nomF + ' — ' + v[0] + ' × ' + c.n, v[1], 'x'); EDOF_LOTS[j].motifs = true; EDOF_LOTS[j].code = 'a-reverifier-' + CIRCUIT_FIN.toLowerCase() + '-' + v[3] + '-' + c.k;
                        return '<td class="n v3-malplace">' + nbL(l, j) + '<br><span class="op-pied">' + e0(l) + '</span></td>'; }).join('')
                    + '<td class="n"><b>' + nbL(v[2], i) + '</b><br><span class="op-pied">' + e0(v[2]) + ex(v[2], i) + '</span></td></tr>'; }).join('');
            if (lignesB) lignesB = '<tr class="v3-sous-titre"><td colspan="' + (COLS.length + 2) + '">Points à revérifier — une même facture peut figurer sur plusieurs lignes</td></tr>' + lignesB;
            /* un seul tableau : les autres points sont en commentaire dans les listes */
            // Les points importants en tête, comme pour le CPF : toutes les factures concernées, même si elles ont aussi un autre motif.
            var IMP = ['doublon-possible', 'doublon-monday', 'payee-encore-relancee', 'reglement-non-lettre', 'gcl-soldee', 'gcl-rejet', 'gcl-arrete', 'echue-hors-etape', 'echeance-inconnue'];
            var bandeauG = '<div class="v3-importants"><span class="v3-importants-titre">Points importants</span>' + IMP.map(function (k) {
                var v = (k === 'doublon-possible' ? VER_TOUT : VER).filter(function (x) { return x[3] === k; })[0]; if (!v) return '';
                var i = pose(v[2], nomF + ' — important — ' + v[0], v[1], 'x'); EDOF_LOTS[i].motifs = true; EDOF_LOTS[i].code = 'a-reverifier-' + CIRCUIT_FIN.toLowerCase() + '-important-' + k;
                if (!v[2].length && k !== 'doublon-possible') return '';   // la vignette « doublon possible » reste affichée, même à zéro
                return '<span class="v3-important-carte' + (v[2].length ? '' : ' vide') + '"><span class="v3-important-nb">' + nbL(v[2], i) + '</span><span class="v3-important-lib">' + esc(v[0]) + '</span>'
                    + '<span class="op-pied">' + (v[2].length ? e0(v[2]) + ex(v[2], i) : 'aucune') + '</span></span>'; }).join('')
                + carteContentieux(itsF, nomF) + (CIRCUIT_FIN === 'BTC_PERSO' || CIRCUIT_FIN === 'PERSO_ALTERNANCE' ? carteGoCardless() : '') + '</div>';
            var aVerif = bandeauG + (toutes.length ? '<p class="v3-averif-boutons"><b>' + toutes.length.toLocaleString('fr-FR') + ' factures à revérifier</b> (' + e0(toutes) + '), signalées en rouge dans les vignettes. '
                + '<button type="button" class="btn btn-ghost btn-sm" data-edof-lot="' + iT + '">Voir la liste triée par motif</button> '
                + '<button type="button" class="btn btn-ghost btn-sm" data-edof-export="' + iT + '">Exporter le tout (Excel)</button></p>' : '');
            // Dans chaque vignette, les factures dont l'étape Monday n'est pas celle attendue.
            var rouge = {};
            COLS.forEach(function (c) { var mal = []; LIGNES.forEach(function (L) {
                    L.l.forEach(function (f) { if (colDe(f) === c.k && L.admis(f).indexOf(c.k) < 0) { f.__attendu = L.n + ' → attendue dans « ' + (L.lib || '') + ' »'; mal.push(f); } }); });
                // Pour ces financements, une facture n'est problématique que si elle porte l'un des motifs retenus.
                // (les échues restées « en cours » ont déjà leur propre ligne rouge dans « Relancer » : elles ne sont pas recomptées)
                if (MOTIFS_SEULS) mal = toutes.filter(function (f) { return colDe(f) === c.k && !(c.k === 'rec' && OPX.etapeDe(f) !== 'rec'); });
                rouge[c.k] = ligneRouge(mal, nomF + ' — ' + c.n, 'circuit-' + CIRCUIT_FIN.toLowerCase() + '-' + c.k + '-mal-placees'); });

            var regle = (st.rules || []).filter(function (x) { return x.key === cleRegle(CIRCUIT_FIN); })[0];
            return { rouge: rouge, html: '<div class="v3-circuit-sep"></div>' + aVerif
                + '<details class="v3-pli v3-pli-tableau"' + (PLI_TABLEAU ? ' open' : '') + '><summary><h3 class="v3-circuit-sous">' + esc(nomF) + ' — ancienneté du retard croisée avec les étapes du circuit</h3></summary>'
                + matrice + '</details>' };
        }
        // Les contrôles CPF ne portent que sur les factures CPF. Une facture d'un autre financement dont le numéro existe aussi dans EDOF
        // (part CPF déposée sous le même numéro, le reste étant à la charge de l'apprenant, d'une Région, de Transitions Pro…)
        // suit son propre financement : sa ligne Monday n'est pas la part CPF.
        var cpf = (st.factures || []).filter(function (f) { return f.role !== 'sellsy' && f.financement === 'CPF'; });
        var ouvertes = cpf.filter(hp);
        var verse = ouvertes.filter(function (f) { return f.edofVerse; });
        var nonVersees = ouvertes.filter(function (f) { return !f.edofVerse && !f.paye && !f.soldeeParAvoir; });
        var an = function (f) { var d = f.dateFacture && R.parseDate(f.dateFacture); return d ? d.getFullYear() : 0; };
        var anneeRef = new Date().getFullYear();
        // Le statut du dossier EDOF, ramené à trois familles.
        var statutDossier = function (f) { var d = f.edofDossier; if (!d) return '';
            if (/annul|refus|non r[ée]alis/i.test(d.statut)) return 'annule';
            if (/service fait/i.test(d.statut)) return 'servicefait';
            return 'encours'; };
        // La session du dossier est-elle terminée à la date d'arrêté ? (fin de session EDOF)
        var jourArrete = (st.filtres && st.filtres.dateRef && R.parseDate(st.filtres.dateRef)) || new Date();
        // LA DATE DE FIN DE FORMATION d'une facture CPF est la plus tardive des deux : celle de Monday et celle du dossier EDOF.
        var finCpf = function (f) { var a = f.dateFinFormation && R.parseDate(f.dateFinFormation), d = f.edofDossier, b = d && d.fin && R.parseDate(d.fin);
            if (a && isNaN(+a)) a = null; if (b && isNaN(+b)) b = null; return a && b ? (+a > +b ? a : b) : (a || b || null); };
        var sessionFinie = function (f) { var x = finCpf(f); return !!x && +x < +jourArrete; };
        var lots = {
            rien: nonVersees.filter(function (f) { return !f.edof && !f.edofAvance; }),
            avance: nonVersees.filter(function (f) { return !f.edof && f.edofAvance; }),
            introuvable: nonVersees.filter(function (f) { return !f.edof && !f.edofDossier && !f.edofAbsentExport; }),
            annule: nonVersees.filter(function (f) { return !f.edof && statutDossier(f) === 'annule'; }),
            enFormation: nonVersees.filter(function (f) { return !f.edof && statutDossier(f) === 'encours'; }),
            aDeposer: nonVersees.filter(function (f) { return !f.edof && statutDossier(f) === 'servicefait'; }),
            sessionFinie: nonVersees.filter(function (f) { return !f.edof && statutDossier(f) === 'encours' && sessionFinie(f); }),
            sessionEnCours: nonVersees.filter(function (f) { return !f.edof && statutDossier(f) === 'encours' && !sessionFinie(f); }),
            attente: nonVersees.filter(function (f) { return f.edof && f.edof.statut === 'En attente'; }),
            rejet: nonVersees.filter(function (f) { return f.edof && f.edof.statut === 'Rejeté'; }),
            pointee: verse.filter(function (f) { return f.grandLivreSoldee; }),
            nonPointee: verse.filter(function (f) { return !f.grandLivreSoldee && f.grandLivre; }),
            absente: verse.filter(function (f) { return !f.grandLivre; })
        };
        // POUR UN DOSSIER ANNULÉ OU REFUSÉ : y a-t-il un autre dossier EDOF, ou une autre facture Monday, au nom du même apprenant ?
        var parApprenant = {};
        (st.factures || []).forEach(function (g) { if (g.role === 'sellsy' || !g.apprenant) return; var k = nomCle(g.apprenant); if (k) (parApprenant[k] = parApprenant[k] || []).push(g); });
        var jourFR = function (d) { return String(d || '').split('-').reverse().join('/'); };
        lots.annule.forEach(function (f) {
            var d = f.edofDossier, nom = (EDOF.dossiers[d.numero] || [])[7] || nomCle(f.apprenant);
            var autres = (EDOF.parNom[nom] || []).filter(function (k) { return k !== d.numero && !/annul|refus|non r[ée]alis/i.test(EDOF.dossiers[k][0]); });
            f.__nouveauxDossiers = autres.map(function (k) { var x = EDOF.dossiers[k];
                return { numero: k, statut: x[0], fin: x[2], montant: x[4] != null ? x[4] : x[3], facturable: x[4] != null,
                         factures: (EDOF.parDossier[k] || []).map(function (n) { var l = EDOF_BRUT.factures[n]; return n + ' (' + l[2].toLowerCase() + ', ' + Math.round(l[0]).toLocaleString('fr-FR') + ' €)'; }) }; });
            f.__autresDossiers = autres.map(function (k) {
                var x = EDOF.dossiers[k], fa = (EDOF.parDossier[k] || []).map(function (n) { var l = EDOF_BRUT.factures[n]; return n + ' ' + l[2].toLowerCase(); });
                return k + ' — ' + x[0] + (x[2] ? ', fin de session ' + jourFR(x[2]) : '') + (fa.length ? ', facture EDOF : ' + fa.join(', ') : ', pas de facture EDOF'); });
            f.__autresFactures = (parApprenant[nomCle(f.apprenant)] || []).filter(function (g) { return g !== f && g.cle !== f.cle; }).map(function (g) {
                return (g.numero || '?') + ' — ' + Math.round(g.montant || 0).toLocaleString('fr-FR') + ' €, ' + (g.paye ? 'payée' : 'non payée') + ', ' + (g.groupe || g.board || ''); });
        });
        lots.annuleAutreDossier = lots.annule.filter(function (f) { return f.__autresDossiers.length; });
        var aAutreFacture = function (f) { return (f.__autresFactures || []).length || (f.__nouveauxDossiers || []).some(function (x) { return x.factures.length; }); };
        lots.annuleDossierEtFacture = lots.annuleAutreDossier.filter(aAutreFacture);
        lots.annuleDossierSansFacture = lots.annuleAutreDossier.filter(function (f) { return !aAutreFacture(f); });
        lots.annuleAutreFacture = lots.annule.filter(function (f) { return !f.__autresDossiers.length && f.__autresFactures.length; });
        lots.annuleSeul = lots.annule.filter(function (f) { return !f.__autresDossiers.length && !f.__autresFactures.length; });
        var avecAvance = nonVersees.filter(function (f) { return f.edofAvance; });
        var deLAnnee = nonVersees.filter(function (f) { return an(f) === anneeRef; });
        var rangees = cpf.filter(function (f) { return f.edofVerse && !hp(f); }).length;
        var eur0 = function (l) { return Math.round(l.reduce(function (t, f) { return t + (f.montant || 0); }, 0)).toLocaleString('fr-FR') + ' €'; };
        var poser = function (l, titre, note, code) { EDOF_LOTS.push({ titre: titre, its: l, note: note, code: code, dossiers: /^edof-1[abc]/.test(code) }); return EDOF_LOTS.length - 1; };
        var nbLien = function (l, i) { return l.length ? '<button type="button" class="op-lien" data-edof-lot="' + i + '" title="Voir ces factures"><b>' + l.length.toLocaleString('fr-FR') + '</b></button>' : '<b>0</b>'; };
        var exp = function (l, i) { return l.length ? ' <button type="button" class="v3-edof-exp" data-edof-export="' + i + '">exporter</button>' : ''; };
        var enLigne = function (l, lib, note, code) { var i = poser(l, 'CPF — ' + lib, note, code); return nbLien(l, i) + ' ' + esc(lib) + ' <span class="op-pied">· ' + eur0(l) + exp(l, i) + '</span>'; };
        var etape = function (n, l, titre, quoi, faire, note, code, classe) {
            var i = poser(l, 'CPF — ' + titre, note, code);
            return '<div class="v3-edof-tuile ' + (classe || '') + '"><span class="v3-edof-rang">' + n + '</span>'
                + '<span class="v3-edof-nb">' + nbLien(l, i) + '</span><span class="v3-edof-titre">' + esc(titre) + '</span>'
                + '<span class="v3-edof-mt">' + eur0(l) + exp(l, i) + '</span><span class="op-pied">' + quoi + '</span>'
                + '<span class="v3-edof-faire">→ ' + faire + '</span></div>';
        };
        // Les versées, groupe Monday par groupe Monday.
        var parGroupe = {};
        verse.forEach(function (f) { var k = (f.groupe || '—') + '|' + (f.board || ''); (parGroupe[k] = parGroupe[k] || []).push(f); });
        var lignesGroupes = Object.keys(parGroupe).sort(function (a, b) { return parGroupe[b].length - parGroupe[a].length; }).map(function (k) {
            var l = parGroupe[k], g = k.split('|')[0], t = k.split('|')[1];
            var i = poser(l, 'CPF versées par EDOF — ' + g, 'Factures « Versé » dans EDOF, encore dans le groupe Monday « ' + g + ' » (' + t + ').', 'edof-verse-' + g.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 30));
            var np = l.filter(function (f) { return !f.grandLivreSoldee; }).length;
            return '<tr><td>' + esc(g) + '<br><span class="op-pied">' + esc(t) + '</span></td><td class="n">' + nbLien(l, i) + '</td><td class="n">' + eur0(l) + '</td>'
                + '<td class="n">' + (np ? np + ' non pointée' + (np > 1 ? 's' : '') : 'toutes pointées') + '</td><td class="n">' + exp(l, i) + '</td></tr>';
        }).join('');
        var jour = function (d) { return String(d || '').split('-').reverse().join('/'); }, p = EDOF.periodes;
        // ── Les factures payées (versées par EDOF) vont dans « Corriger », en trois cas selon leur pointage.
        // Pennylane : pointée = lettrée au grand livre. Sellsy : d'après l'export Sellsy s'il est déposé,
        // sinon d'après le groupe Monday qui le dit (2.2.9 « sellsy pointé », 2.2.10 « non remonté sur Sellsy »).
        var sellsyParCle = (st.sellsy && (st.sellsy.lignes || []).length) ? true : null;
        var payees = {
            a: verse.filter(function (f) { return f.grandLivreSoldee && sellsyPointe(f) === 'oui'; }),
            b: verse.filter(function (f) { return f.grandLivreSoldee && sellsyPointe(f) !== 'oui'; }),
            c: verse.filter(function (f) { return !f.grandLivreSoldee; })
        };
        var sellsyInconnu = verse.filter(function (f) { return sellsyPointe(f) === 'inconnu'; }).length;
        // ── EDOF × circuit : chaque facture a une étape EDOF (ligne) et une étape du circuit Monday (colonne).
        var COLS = [{ k: 'ctl', n: 'Sous contrôle' }].concat((OPX.CIRCUIT || []).map(function (e) { return { k: e.k, n: e.n }; }));
        var autresPayees = ouvertes.filter(function (f) { return f.paye && !f.edofVerse; });
        var colDe = function (f) { if (f.edofVerse || f.paye) return 'cor'; var k = OPX.etapeDe(f); if (cles[k]) return k; return echue(f) ? 'rec' : 'ctl'; };
        var LIGNES = [
            { n: '0 · Dossier introuvable dans EDOF', faire: 'vérifier le numéro de dossier ou le nom de l’apprenant', l: lots.introuvable, code: 'edof-0-dossier-introuvable', att: 'cor' },
            { n: '1a · Dossier annulé ou refusé — autre dossier EDOF, et une autre facture existe', faire: 'vérifier le doublon : la facture a sans doute été refaite', l: lots.annuleDossierEtFacture, code: 'edof-1a-annule-autre-dossier-et-facture', att: 'cor' },
            { n: '1a bis · Dossier annulé ou refusé — autre dossier EDOF, aucune autre facture', faire: 'refaire la facture sur le nouveau dossier', l: lots.annuleDossierSansFacture, code: 'edof-1abis-annule-autre-dossier-sans-facture', att: 'cor' },
            { n: '1b · Dossier annulé ou refusé, une autre facture existe dans Monday pour l’apprenant', faire: 'vérifier si la facture a été refaite, puis annuler le doublon', l: lots.annuleAutreFacture, code: 'edof-1b-annule-autre-facture', att: 'cor' },
            { n: '1c · Dossier annulé ou refusé, rien d’autre au nom de l’apprenant', faire: 'annuler la facture, ou la refaire hors CPF', l: lots.annuleSeul, code: 'edof-1c-annule-seul', att: 'cor' },
            { n: '2 · Dossier en formation, session en cours', faire: 'normal : attendre la fin de la session', l: lots.sessionEnCours, code: 'edof-2-session-en-cours', att: 'ctl' },
            { n: '2a · Session terminée, service fait pas encore validé', faire: 'déclarer la sortie de formation sur EDOF', l: lots.sessionFinie, code: 'edof-2a-service-fait-a-declarer', att: 'adv' },
            { n: '2b · Service fait validé, facture pas déposée', faire: 'déposer la facture sur EDOF', l: lots.aDeposer, code: 'edof-2b-a-deposer', att: 'adv' },
            { n: '3 · Déposée, en attente de règlement', faire: 'attendre le versement', l: lots.attente, code: 'edof-3-attente', att: 'adv' },
            { n: '4 · Rejetée par EDOF', faire: 'corriger et redéposer', l: lots.rejet, code: 'edof-4-rejet', att: 'cor' },
            { n: '5a · Payée, pointée sur Sellsy et Pennylane', faire: 'rectifier Monday : déplacer dans les payées', l: payees.a, code: 'edof-5a-pointee-rectifier-monday', att: 'cor' },
            { n: '5b · Payée, pointée sur Pennylane, pas sur Sellsy', faire: 'rectifier Sellsy, puis Monday', l: payees.b, code: 'edof-5b-rectifier-sellsy-et-monday', att: 'cor' },
            { n: '5c · Payée, non pointée', faire: 'pointer sur Pennylane et Sellsy, puis rectifier Monday', l: payees.c, code: 'edof-5c-a-pointer', att: 'cor' },
            { n: '6 · Réglée ou annulée en comptabilité, sans versement EDOF connu', faire: 'vérifier, puis rectifier Monday', l: autresPayees, code: 'edof-6-reglee-hors-edof', att: 'cor' }
        ];
        var regCpf0 = (st.rules || []).filter(function (r0) { return r0.key === 'CPF'; })[0] || {};
        var regl0 = (G.LioraV3Regles && G.LioraV3Regles.reglages && G.LioraV3Regles.reglages()) || {};
        var jPay0 = +((regl0.controle || {}).cpfPayable) > 0 ? +regl0.controle.cpfPayable : 60, jRec0 = regCpf0.jours != null ? regCpf0.jours : 60;
        var joursDepuisFin = function (f) { var x = finCpf(f); return x ? Math.floor((+jourArrete - +x) / 86400000) : null; };
        LIGNES.forEach(function (L) {
            if (/^edof-(2a|2b|3)-/.test(L.code)) {
                // LA RÈGLE CPF : jusqu'à fin de formation + 60 jours, la facture suit son parcours normal, elle est sous contrôle ;
                // au-delà, elle est à rendre payable (le CPF n'a pas de recouvrement).
                L.admis = function (f) { var j = joursDepuisFin(f); return j == null ? ['adv'] : j < jRec0 ? ['ctl'] : ['adv']; };
                L.lib = 'Sous contrôle jusqu’à fin de formation + ' + jRec0 + ' jours, puis Rendre payable';
            } else { var adm = [L.att]; L.admis = function () { return adm; }; L.lib = (COLS.filter(function (c) { return c.k === L.att; })[0] || {}).n; }
        });
        var cellule = function (l, titre, code, attendue, mal) { if (!l.length) return '<td class="n v3-vide' + (attendue ? ' v3-attendue' : '') + '">—</td>';
            var i = poser(l, titre, 'Étape EDOF et étape du circuit Monday croisées.', code);
            EDOF_LOTS[i].motifs = !EDOF_LOTS[i].dossiers;
            return '<td class="n' + (attendue ? ' v3-attendue' : '') + (mal ? ' v3-malplace' : '') + '">' + nbLien(l, i) + '<br><span class="op-pied">' + eur0(l) + '</span></td>'; };
        var matrice = '<div class="table-wrap"><table class="op-t v3-croise"><thead><tr><th>Étape dans EDOF ↓ &nbsp;/&nbsp; étape du circuit →</th>'
            + COLS.map(function (c) { return '<th class="n">' + esc(c.n) + '</th>'; }).join('') + '<th class="n">Total</th></tr></thead><tbody>'
            + LIGNES.map(function (L) {
                var i = poser(L.l, 'CPF — ' + L.n, 'Factures CPF à cette étape EDOF.', L.code); EDOF_LOTS[i].motifs = !EDOF_LOTS[i].dossiers;
                var nomAtt = L.lib;
                return '<tr><td><b>' + esc(L.n) + '</b><br><span class="op-pied">→ ' + esc(L.faire) + '</span>'
                    + (nomAtt ? '<br><span class="v3-etape-circuit">Étape du circuit : ' + esc(nomAtt) + '</span>' : '') + '</td>'
                    + COLS.map(function (c) { var lc = L.l.filter(function (f) { return colDe(f) === c.k; });
                        return cellule(lc, 'CPF — ' + L.n + ' × ' + c.n, L.code + '-' + c.k, c.k === L.att, lc.some(function (f) { return L.admis(f).indexOf(c.k) < 0; })); }).join('')
                    + '<td class="n"><b>' + nbLien(L.l, i) + '</b><br><span class="op-pied">' + eur0(L.l) + exp(L.l, i) + '</span></td></tr>'; }).join('')
            + '<tr class="total"><td>Total</td>' + COLS.map(function (c) { var l = ouvertes.filter(function (f) { return colDe(f) === c.k; });
                    return cellule(l, 'CPF — ' + c.n, 'edof-circuit-' + c.k); }).join('')
            + '<td class="n"><b>' + ouvertes.length.toLocaleString('fr-FR') + '</b></td></tr></tbody></table></div>';

        // ── Facturation à revérifier : doublons, absences d'EDOF qui étonnent, incohérences.
        var norm = function (x) { return String(x || '').replace(/\s+/g, ''); };
        var tous = nonVersees.concat(verse), parDossier = {};
        // Toutes les factures de Monday par numéro de dossier, payées comprises : sert à voir si une autre facture complète un dossier.
        var dossierTout = {}; (st.factures || []).forEach(function (g) { if (g.role === 'sellsy' || g.soldeeParAvoir) return; var k = norm(g.numeroDossier || (g.edofDossier && g.edofDossier.numero)); if (k) (dossierTout[k] = dossierTout[k] || []).push(g); });
        tous.forEach(function (f) { var d = norm(f.numeroDossier || (f.edof && f.edof.dossier)); if (d) (parDossier[d] = parDossier[d] || []).push(f); });
        var enRelance = function (f) { var k = OPX.etapeDe(f); return k === 'rec' || k === 'fin'; };
        // La règle CPF : la facture passe en recouvrement à fin de formation + 60 jours
        // (le délai suit la règle d'échéance CPF de l'onglet Règles d'application).
        var regleCpf = (st.rules || []).filter(function (r) { return r.key === 'CPF'; })[0] || {};
        var delaiCpf = regleCpf.jours != null ? regleCpf.jours : 60;
        var reglagesV3 = (G.LioraV3Regles && G.LioraV3Regles.reglages && G.LioraV3Regles.reglages()) || {};
        var delaiPayable = +((reglagesV3.controle || {}).cpfPayable) > 0 ? +reglagesV3.controle.cpfPayable : 60;
        var jourRef = (st.filtres && st.filtres.dateRef && R.parseDate(st.filtres.dateRef)) || new Date();
        // L'étape attendue d'après la date de fin de formation : sous contrôle, puis rendre payable, puis recouvrement.
        var attendue = function (f) { var fin = finCpf(f); if (!fin) return null;
            var j = Math.floor((+jourRef - +fin) / 86400000); return j < delaiPayable ? 'ctl' : j < delaiCpf ? 'adv' : 'rec'; };
        var etapeMonday = function (f) { var k = OPX.etapeDe(f); return cles[k] ? k : 'cours'; };
        var VERIFS = [
            ['Dans « Rendre payable » avant fin de formation + ' + delaiPayable + ' jours', 'La facture est déjà dans un groupe « Rendre payable » alors que la fin de formation + ' + delaiPayable + ' jours n’est pas atteinte.',
                nonVersees.filter(function (f) { return etapeMonday(f) === 'adv' && attendue(f) === 'ctl'; }), 'payable-trop-tot'],
            ['Fin de formation + ' + delaiPayable + ' jours dépassée, mais pas encore dans « Rendre payable »', 'La facture devrait être en cours de dépôt (Rendre payable) : elle est encore dans un groupe « en cours ».',
                nonVersees.filter(function (f) { return attendue(f) === 'adv' && etapeMonday(f) === 'cours'; }), 'payable-en-retard'],
            ['En recouvrement avant fin de formation + ' + delaiCpf + ' jours', 'La facture est dans un groupe de relance alors que la fin de formation + ' + delaiCpf + ' jours n’est pas atteinte.',
                nonVersees.filter(function (f) { var a = attendue(f); return etapeMonday(f) === 'rec' && a && a !== 'rec'; }), 'recouvrement-trop-tot'],
            ['Fin de formation + ' + delaiCpf + ' jours dépassée, mais pas passée en recouvrement', 'La facture devrait être en recouvrement : elle est encore dans un groupe « en cours » ou dans « Rendre payable ».',
                nonVersees.filter(function (f) { var k = etapeMonday(f); return attendue(f) === 'rec' && (k === 'cours' || k === 'adv'); }), 'echue-pas-en-recouvrement'],
            ['Date de fin de formation manquante', 'Sans date de fin de formation, impossible de savoir quand la facture doit passer en recouvrement.',
                nonVersees.filter(function (f) { return !f.dateFinFormation; }), 'fin-de-formation-manquante'],
            ['Même dossier CPF sur plusieurs factures non payées', 'Plusieurs factures Monday portent le même numéro de dossier : doublon possible, ou facture refaite sans annuler l’ancienne.',
                tous.filter(function (f) { var d = norm(f.numeroDossier || (f.edof && f.edof.dossier)); return d && parDossier[d].length > 1; }), 'doublon-dossier'],
            ['Facture saisie deux fois dans Monday', 'La même facture apparaît sur plusieurs lignes ou plusieurs tableaux Monday.',
                tous.filter(function (f) { return f.doublonOperationnel || f.doublonPayees; }), 'doublon-monday'],
            ['Doublon possible : même nom et même montant sur une autre facture', 'Une autre facture Monday porte le même nom d’apprenant et le même montant, avec un autre numéro, à moins de 45 jours d’écart : facture refaite sans annuler l’ancienne, ou saisie en double.',
                tous.filter(function (f) { var d = doublonsDe(f); if (d.length && !(f.__autresFactures || []).length) f.__autresFactures = d.map(decrire); return d.length; }), 'doublon-possible'],
            ['Dossier déjà facturé dans EDOF sous un autre numéro', 'EDOF connaît une facture pour ce dossier, mais avec un autre numéro que celui de Monday : facture refaite, ou numéro mal saisi.',
                nonVersees.filter(function (f) { var d = norm(f.numeroDossier); return !f.edof && d && EDOF.parDossier[d]; }), 'autre-numero-edof'],
            ['Dossier annulé ou refusé — autre dossier EDOF, et une autre facture existe', 'L’apprenant a un autre dossier valide dans EDOF, et une autre facture existe déjà (dans Monday ou déposée sur EDOF) : la facture ouverte est sans doute un doublon.',
                lots.annuleDossierEtFacture, 'dossier-annule-autre-dossier-et-facture'],
            ['Dossier annulé ou refusé — autre dossier EDOF, aucune autre facture', 'L’apprenant a un autre dossier valide dans EDOF, mais rien n’a été refacturé dessus : la facture est à refaire sur le nouveau dossier, à son montant.',
                lots.annuleDossierSansFacture, 'dossier-annule-autre-dossier-sans-facture'],
            ['Dossier annulé ou refusé — une autre facture existe dans Monday pour le même apprenant', 'La facture porte sur un dossier annulé ou refusé, et Monday contient une autre facture au nom du même apprenant : elle a peut-être été refaite. Les factures trouvées sont dans la liste et dans l’export.',
                lots.annuleAutreFacture, 'dossier-annule-autre-facture'],
            ['Dossier annulé ou refusé — aucune autre facture ni autre dossier', 'EDOF indique que le dossier est annulé, refusé ou non réalisé, et rien d’autre n’existe au nom de l’apprenant : la facture ne sera pas payée par le CPF.',
                lots.annuleSeul, 'dossier-annule-seul'],
            ['Service fait validé, facture pas déposée sur EDOF', 'Le dossier est facturable dans EDOF, mais aucune facture n’y a été déposée sous ce numéro.', lots.aDeposer, 'service-fait-non-depose'],
            ['Rangée en recouvrement dans Monday, alors que la session n’est pas terminée dans EDOF', 'La facture est dans une étape de relance, mais la session du dossier EDOF est encore en cours : rien n’est dû pour l’instant.',
                lots.sessionEnCours.filter(enRelance), 'relance-session-en-cours'],
            ['Rangée en recouvrement dans Monday : session terminée, mais service fait pas validé dans EDOF', 'La session est terminée, mais le dossier est toujours « en formation » dans EDOF : tant que la sortie de formation n’est pas déclarée, la facture ne peut pas être déposée ni payée.',
                lots.sessionFinie.filter(enRelance), 'relance-service-fait-a-declarer'],
            ['Session terminée, service fait pas validé dans EDOF', 'Même situation, pour une facture qui n’est pas encore rangée en recouvrement dans Monday : la sortie de formation est à déclarer sur EDOF.',
                lots.sessionFinie.filter(function (f) { return !enRelance(f); }), 'service-fait-a-declarer'],
            ['Montant de la facture différent du montant facturable EDOF', 'Le montant de la facture Monday s’écarte de plus d’un euro du montant facturable du dossier EDOF (avance déduite ou non).',
                nonVersees.filter(function (f) { var d = f.edofDossier, m = f.montant || 0; if (!d || d.montantFacturable == null || !m) return false;
                    var av = f.edofAvance ? f.edofAvance.montant : 0;
                    if (!(Math.abs(m - d.montantFacturable) > 1 && Math.abs(m - (d.montantFacturable - av)) > 1)) return false;
                    // Solde de 75 % après l'acompte EDOF de 25 % : ce n'est pas un écart.
                    if (Math.abs(m - 0.75 * d.montantFacturable) <= 1) return false;
                    // Une autre facture du même dossier complète le montant (part CPF + complément) : ce n'est pas un écart.
                    var nd = norm(f.numeroDossier || d.numero), autres = (dossierTout[nd] || []).filter(function (g) { return g !== f && g.cle !== f.cle; });
                    if (autres.some(function (g) { return Math.abs(m + (g.montant || 0) - d.montantFacturable) <= 1; })) return false;
                    var tot = autres.reduce(function (t, g) { return t + (g.montant || 0); }, m); if (Math.abs(tot - d.montantFacturable) <= 1) return false;
                    return true; }), 'ecart-montant-facturable'],
            ['Date de fin de formation différente entre Monday et EDOF', 'Plus de 7 jours d’écart entre la fin de formation saisie dans Monday et la fin de session du dossier EDOF : l’échéance calculée peut être fausse.',
                tous.filter(function (f) { var d = f.edofDossier, x = f.dateFinFormation && R.parseDate(f.dateFinFormation), y = d && d.fin && R.parseDate(d.fin);
                    return x && y && !f.datesViennentEdof && Math.abs(+x - +y) > 7 * 86400000; }), 'ecart-date-fin'],
            ['Versée par EDOF, mais encore relancée', 'EDOF a versé la facture ; elle est pourtant dans une étape de relance ou de clôture.',
                verse.filter(enRelance), 'versee-encore-relancee'],
            ['Montant versé différent du montant de la facture', 'Le règlement EDOF, avance comprise, s’écarte de plus d’un euro du montant de la facture Monday.',
                verse.filter(function (f) { var m = f.montant || 0, v = f.edof.montant, av = f.edofAvance ? f.edofAvance.montant : 0; return m > 0 && Math.abs(v - m) > 1 && Math.abs(v + av - m) > 1; }), 'ecart-montant'],
            ['Rejetée par EDOF', 'Statut « Rejeté » dans EDOF : à corriger et redéposer.', lots.rejet, 'rejet'],
            ['Dossier en contrôle dans EDOF', 'EDOF signale un contrôle sur le dossier.', tous.filter(function (f) { return (f.edof && f.edof.controle) || (f.edofDossier && f.edofDossier.controle); }), 'dossier-en-controle'],
            ['Dossier introuvable dans EDOF', 'Ni le numéro de dossier ni le nom de l’apprenant ne permettent de retrouver le dossier dans EDOF.', lots.introuvable, 'dossier-introuvable'],
            ['Dossier EDOF retrouvé par déduction — à confirmer', 'Monday ne porte pas le numéro de dossier. Le dossier a été retrouvé par un nom proche, par le choix du dossier non annulé parmi plusieurs au même nom, ou par des dates de session et un montant identiques.',
                tous.filter(function (f) { return f.edofDossier && (f.dossierParDates || f.dossierNomProche || f.dossierChoisiParmi); }), 'dossier-deduit'],
            ['Dossier CPF annulé — facture en cours', 'Le dossier EDOF est annulé ou refusé, l’apprenant n’a aucun autre dossier valide dans EDOF, et la facture n’est ni payée ni annulée par un avoir : elle est toujours dans Monday. À annuler, ou à refaire hors CPF.',
                lots.annuleAutreFacture.concat(lots.annuleSeul), 'dossier-annule-sans-autre']
        ];
        // FACTURES MANQUANTES D'APRÈS EDOF : un dossier EDOF valide, dont la session est terminée, et pour lequel on ne trouve
        // aucune facture dans Monday (payées comprises), ni par le numéro de dossier ni par le nom de l'apprenant.
        // Seules les sessions commencées depuis le 01/09/2023 sont retenues : c'est le début de la facturation dans Sellsy.
        var carteDossiersSansFacture = function () {
            if (!EDOF || !EDOF.dossiers || !G.__dossiersSansFacture) return '';
            var retenus = G.__dossiersSansFacture;
            var chiffres = function (x) { return String(x || '').replace(/\D/g, ''); }, parDos = {}, parNom = {};
            (st.factures || []).forEach(function (f) { var d = chiffres(f.numeroDossier || (f.edofDossier && f.edofDossier.numero) || (f.edof && f.edof.dossier)); if (d) parDos[d] = 1;
                [f.apprenant, f.client].forEach(function (n) { var k = n && n !== '—' ? nomCle(n) : ''; if (k) parNom[k] = 1; }); });
            var lignesDe = function (k) { return ((EDOF.parDossier || {})[String(k).replace(/\s+/g, '')] || []).map(function (n) { return EDOF.factures[I.factureKey(n)]; }).filter(Boolean); };
            var debutSuivi = new Date(2023, 8, 1), liste = [];   // début de la facturation Sellsy
            Object.keys(EDOF.dossiers).forEach(function (k) { var d = EDOF.dossiers[k]; if (!retenus[chiffres(k)] || !d || /annul|refus|non r[ée]alis/i.test(d[0] || '')) return;
                var fin = d[2] && R.parseDate(d[2]), deb = d[1] && R.parseDate(d[1]); if (!fin || +fin >= +jourArrete || !deb || +deb < +debutSuivi) return;
                if (parDos[chiffres(k)] || (d[7] && parNom[d[7]])) return;
                var v = lignesDe(k).filter(function (y) { return y[2] === 'Versé'; }), tv = v.reduce(function (t, y) { return t + (+y[0] || 0); }, 0);
                liste.push({ numero: 'Dossier EDOF ' + k, cle: 'EDOFDOS' + k, client: d[7] || '—', apprenant: d[7] || '', board: 'EDOF — aucune facture dans Monday', groupe: d[0], financement: 'CPF',
                    montant: d[3] || 0, resteDu: d[4] != null ? d[4] : (d[3] || 0), numeroDossier: k, dateDebutFormation: d[1] ? R.parseDate(d[1]) : null, dateFinFormation: fin,
                    edofDossier: { numero: k, statut: d[0], debut: d[1], fin: d[2], montantFormation: d[3], montantFacturable: d[4], derniereAction: d[5], controle: d[6] },
                    __motif: v.length ? 'EDOF a versé ' + Math.round(tv).toLocaleString('fr-FR') + ' € : aucune facture trouvée' : 'Aucune facture trouvée, aucun versement EDOF', __autresMotifs: [] }); });
            if (!liste.length) return '';
            liste.sort(function (a, b) { return +b.dateFinFormation - +a.dateFinFormation; });
            var i = poser(liste, 'Factures manquantes d’après les dossiers EDOF', 'Dossiers EDOF valides (ni annulés ni refusés), session commencée depuis le 01/09/2023 (début de la facturation Sellsy) et terminée, pour lesquels aucune facture n’est trouvée ni dans Sellsy, ni dans Pennylane, ni dans l’ancien outil Zoho, ni dans Monday : ni par le numéro de dossier, ni par le nom de l’apprenant, ni par le montant et les dates. Un nom saisi différemment peut faire croire à tort qu’il manque une facture.', 'dossiers-edof-sans-facture');
            EDOF_LOTS[i].motifs = true;
            return '<span class="v3-important-carte"><span class="v3-important-nb">' + nbLien(liste, i) + '</span><span class="v3-important-lib">Factures manquantes d’après les dossiers EDOF</span>'
                + '<span class="op-pied">' + eur0(liste) + exp(liste, i) + '</span></span>'; };
        // UNE FACTURE, UN MOTIF. Chaque facture est rangée sous son motif le plus important (l'ordre ci-dessous) ;
        // ses autres motifs éventuels sont gardés à côté. Les nombres s'additionnent donc sans doublon.
        // Les cinq motifs que l'utilisatrice juge les plus importants passent en premier.
        var IMPORTANTS = ['doublon-possible', 'dossier-annule-sans-autre', 'doublon-dossier', 'ecart-montant', 'ecart-montant-facturable', 'ecart-date-fin', 'dossier-introuvable'];
        var ORDRE = IMPORTANTS.concat(['versee-encore-relancee', 'rejet', 'dossier-annule-autre-dossier-et-facture', 'dossier-annule-autre-dossier-sans-facture', 'dossier-annule-autre-facture',
            'dossier-annule-seul', 'service-fait-non-depose', 'relance-session-en-cours', 'relance-service-fait-a-declarer', 'service-fait-a-declarer', 'echue-pas-en-recouvrement',
            'recouvrement-trop-tot', 'payable-en-retard', 'payable-trop-tot', 'autre-numero-edof', 'doublon-monday', 'doublon-possible', 'dossier-en-controle', 'fin-de-formation-manquante']);
        VERIFS.sort(function (x, y) { return ORDRE.indexOf(x[3]) - ORDRE.indexOf(y[3]); });
        var idDe = function (f) { return f.id || f.cle || f.numero; }, motifsDe = {}, factDe = {};
        VERIFS.forEach(function (v) { v[2].forEach(function (f) { var k = idDe(f); (motifsDe[k] = motifsDe[k] || []).push(v[0]); factDe[k] = f; }); });
        var toutes = Object.keys(factDe).map(function (k) { var f = factDe[k]; f.__motif = motifsDe[k][0]; f.__autresMotifs = motifsDe[k].slice(1); return f; });
        var rangMotif = {}; VERIFS.forEach(function (v, i) { rangMotif[v[0]] = i; });
        toutes.sort(function (x, y) { return rangMotif[x.__motif] - rangMotif[y.__motif] || (y.montant || 0) - (x.montant || 0); });
        var lignesMotifs = VERIFS.map(function (v) {
            var l = toutes.filter(function (f) { return f.__motif === v[0]; });
            var i = poser(l, 'À revérifier — ' + v[0], v[1], 'a-reverifier-' + v[3]); EDOF_LOTS[i].motifs = true;
            var aussi = v[2].length - l.length;
            return '<tr' + (l.length ? '' : ' class="v3-rien"') + '><td><span class="v3-motif">' + esc(v[0]) + '</span><br><span class="op-pied">' + esc(v[1])
                + (aussi > 0 ? ' ' + aussi + ' autre(s) facture(s) ont aussi ce motif, mais sont rangées sous un motif plus important.' : '') + '</span></td><td class="n">' + nbLien(l, i)
                + '</td><td class="n">' + (l.length ? eur0(l) : '—') + '</td><td class="n">' + exp(l, i) + '</td></tr>'; }).join('');
        var iToutes = poser(toutes, 'Facturation à revérifier — toutes les factures, triées par motif', 'Chaque facture est rangée sous son motif le plus important.', 'a-reverifier-toutes');
        EDOF_LOTS[iToutes].motifs = true;
        // UN SEUL TABLEAU : sous les étapes EDOF, les autres points à revérifier, étape par étape, en rouge.
        // Les motifs déjà portés par une ligne d'étape (dossier annulé, introuvable, rejetée…) ne sont pas répétés.
        var DEJA = /^(rejet|dossier-annule|service-fait|relance-|dossier-introuvable|versee-encore-relancee)/;
        var lignesB = VERIFS.map(function (v) { if (!v[2].length || DEJA.test(v[3])) return '';
            var i = poser(v[2], 'À revérifier — ' + v[0], v[1], 'a-reverifier-' + v[3]); EDOF_LOTS[i].motifs = true;
            return '<tr class="v3-ligne-motif"><td><span class="v3-motif">' + esc(v[0]) + '</span>' + (IMPORTANTS.indexOf(v[3]) >= 0 ? ' <span class="v3-important">important</span>' : '')
                + '<br><span class="op-pied">' + esc(v[1]) + '</span></td>'
                + COLS.map(function (c) { var l = v[2].filter(function (f) { return colDe(f) === c.k; }); if (!l.length) return '<td class="n v3-vide">—</td>';
                    var j = poser(l, 'À revérifier — ' + v[0] + ' × ' + c.n, v[1], 'a-reverifier-' + v[3] + '-' + c.k); EDOF_LOTS[j].motifs = true;
                    return '<td class="n v3-malplace">' + nbLien(l, j) + '<br><span class="op-pied">' + eur0(l) + '</span></td>'; }).join('')
                + '<td class="n"><b>' + nbLien(v[2], i) + '</b><br><span class="op-pied">' + eur0(v[2]) + exp(v[2], i) + '</span></td></tr>'; }).join('');
        if (lignesB) lignesB = '<tr class="v3-sous-titre"><td colspan="' + (COLS.length + 2) + '">Autres points à revérifier — une même facture peut figurer sur plusieurs lignes</td></tr>' + lignesB;
        /* un seul tableau : les autres points sont en commentaire dans les listes */
        // Les points importants, en tête : toutes les factures concernées, même si elles ont aussi un autre motif.
        var bandeau = '<div class="v3-importants"><span class="v3-importants-titre">Points importants</span>' + IMPORTANTS.map(function (k) {
            var v = VERIFS.filter(function (x) { return x[3] === k; })[0]; if (!v) return '';
            var i = poser(v[2], 'Important — ' + v[0], v[1], 'a-reverifier-important-' + k); EDOF_LOTS[i].motifs = true;
            if (!v[2].length && k !== 'doublon-possible') return '';
            return '<span class="v3-important-carte' + (v[2].length ? '' : ' vide') + '"><span class="v3-important-nb">' + nbLien(v[2], i) + '</span><span class="v3-important-lib">' + esc(v[0]) + '</span>'
                + '<span class="op-pied">' + (v[2].length ? eur0(v[2]) + exp(v[2], i) : 'aucune') + '</span></span>'; }).join('') + carteContentieux(nonVersees, 'CPF') + carteDossiersSansFacture() + '</div>';
        var aVerifier = bandeau + '<p class="v3-averif-boutons"><b>' + toutes.length.toLocaleString('fr-FR') + ' factures à revérifier</b> (' + eur0(toutes) + '), signalées en rouge dans les vignettes. '
            + '<button type="button" class="btn btn-ghost btn-sm" data-edof-lot="' + iToutes + '">Voir la liste triée par motif</button> '
            + '<button type="button" class="btn btn-ghost btn-sm" data-edof-export="' + iToutes + '">Exporter le tout (Excel)</button></p>';
        // LES VIGNETTES CPF COMPTENT D'APRÈS EDOF. Chaque facture va dans l'étape où sa situation EDOF la place ; quand
        // Monday la range déjà dans une étape admise, on garde celle de Monday. La ligne rouge liste celles que Monday range ailleurs.
        var nomCol = {}; COLS.forEach(function (c) { nomCol[c.k] = c.n; });
        ouvertes.forEach(function (f) { f.__corAdv = null; });
        REPART = { ctl: [], adv: [], rec: [], fin: [], cor: [] };
        var vues = {}, ailleurs = { ctl: [], adv: [], rec: [], fin: [], cor: [] };
        // LE CPF N'A PAS DE RECOUVREMENT : personne à relancer, la Caisse des Dépôts paie quand le dossier est en ordre.
        // Ce qui serait « Relancer » compte donc en « Rendre payable », et la vignette « Relancer » reste vide.
        var placer = function (f, etape, situation) { var id = f.cle || f.numero; if (vues[id]) return; vues[id] = 1; if (situation) f.__raisonEtape = situation;
            if (etape === 'rec') etape = 'adv';
            var m = colDe(f); if (m === 'rec') m = 'adv'; (REPART[etape] = REPART[etape] || []).push(f);
            // Une facture n'est « rangée ailleurs » que si son groupe Monday ne convient pas à son étape, d'après les règles
            // de rangement du service Recouvrement (un même groupe peut servir à plusieurs étapes).
            var g = String(f.groupe || ''), convient = { ctl: /factures? en cours|service fait valid|facture d[ée]pos[ée]e|[àa] traiter/i, adv: /[àa] traiter|recouvrement|service fait valid|facture d[ée]pos[ée]e/i,
                cor: /annuler|[àa] traiter|comptabilit|remboursement/i, fin: /recouvrement|[àa] traiter/i }[etape];
            if (m !== etape && !(convient && convient.test(g))) { f.__attendu = (situation ? situation + ' → ' : '') + 'dans Monday : « ' + (g || nomCol[m] || m) + ' »'; if (!f.__motif) { f.__motif = 'Étape Monday différente de l’étape EDOF'; f.__autresMotifs = f.__autresMotifs || []; } ailleurs[etape].push(f); } };
        // DOSSIER SOUS CONTRÔLE EDOF : la Caisse des Dépôts contrôle le dossier, les paiements sont suspendus. La facture
        // non payée va en « Clôture », avant toute autre règle.
        nonVersees.forEach(function (f) { if ((f.edofDossier && f.edofDossier.controle) || (f.edof && f.edof.controle)) placer(f, 'fin', 'Dossier sous contrôle EDOF'); });
        // À ANNULER, POTENTIELLEMENT : les doublons (même apprenant et même montant, ou même dossier sur plusieurs factures)
        // vont dans « Corriger », avant toute autre règle. Les dossiers introuvables ou annulés y vont déjà par leur ligne EDOF.
        [['doublon-possible', 'Doublon possible : même nom et même montant sur une autre facture'], ['doublon-dossier', 'Même dossier CPF sur plusieurs factures non payées']].forEach(function (d) {
            var v = VERIFS.filter(function (x) { return x[3] === d[0]; })[0]; if (v) v[2].forEach(function (f) { if (!f.paye && !f.edofVerse) { f.__corAdv = d[1]; placer(f, 'cor', d[1]); } }); });
        // « FACTURE À TRAITER », PARCOURS CLASSIQUE : une facture de ce groupe dont la fin de formation + 60 jours n'est pas
        // dépassée, et qui n'est pas potentiellement à annuler ou à modifier (doublon, dossier introuvable, annulé, rejet),
        // suit le circuit normal : elle est « Sous contrôle ».
        var aCorriger = {}; [lots.introuvable, lots.annuleDossierEtFacture, lots.annuleDossierSansFacture, lots.annuleAutreFacture, lots.annuleSeul, lots.rejet].forEach(function (l) { (l || []).forEach(function (f) { aCorriger[f.cle || f.numero] = 1; }); });
        ouvertes.forEach(function (f) { if (f.paye || f.soldeeParAvoir || aCorriger[f.cle || f.numero] || !/factures?\s+[àa]\s+traiter/i.test(String(f.groupe || ''))) return;
            var j = joursDepuisFin(f); if (j != null && j < jRec0) placer(f, 'ctl', 'Facture à Traiter, parcours classique : fin de formation + ' + jRec0 + ' jours non dépassée'); });
        LIGNES.forEach(function (L) { var adv = /^edof-(0|1|4)/.test(L.code); L.l.forEach(function (f) { var adm = L.admis(f), m = colDe(f); if (adv && !vues[f.cle || f.numero]) f.__corAdv = L.n; placer(f, adm.indexOf(m) >= 0 ? m : (adm.indexOf(L.att) >= 0 ? L.att : adm[adm.length - 1]), L.n); }); });
        // Dossier plus récent que l'export EDOF : la facture suit le parcours normal, d'après la fin de formation de Monday.
        ouvertes.forEach(function (f) { if (!f.edofAbsentExport || f.paye || f.soldeeParAvoir) return; var j = joursDepuisFin(f);
            placer(f, j != null && j >= jRec0 ? 'adv' : 'ctl', 'Dossier CPF plus récent que l’export EDOF : suivi d’après les dates de Monday'); });
        // Une facture qu'aucune information EDOF ne décrit va en « Corriger », à traiter par le service ADV.
        ouvertes.forEach(function (f) { if (f.soldeeParAvoir && !f.paye) placer(f, 'cor', 'Annulée par un avoir, encore dans Monday'); else if (f.paye) placer(f, 'cor', ''); else { if (!vues[f.cle || f.numero]) f.__corAdv = 'Aucune information EDOF sur cette facture'; placer(f, 'cor', 'Aucune information EDOF sur cette facture'); } });   // celles qu'aucune ligne EDOF ne décrit gardent leur étape Monday
        monterParcours();
        var rougeCpf = {};
        COLS.forEach(function (c) { rougeCpf[c.k] = ligneRouge(ailleurs[c.k] || [], 'CPF — ' + c.n, 'circuit-cpf-' + c.k + '-mal-placees', true); });

        hote.innerHTML = '<div class="charts-grid"><div class="chart-card chart-wide">' + tete + poserRouges(parcours, rougeCpf)
            + '<div class="v3-circuit-sep"></div>' + aVerifier
            + '<details class="v3-pli v3-pli-tableau"' + (PLI_TABLEAU ? ' open' : '') + '><summary><h3 class="v3-circuit-sous">CPF — étapes EDOF croisées avec les étapes du circuit</h3>'
            + '<span class="pil-coin">export EDOF jusqu’au ' + jour(p.length && p[p.length - 1][1]) + ' · grand livre au ' + jour(GL_INFO && GL_INFO.arrete) + '</span></summary>'
            + matrice + '</details>'
            + '</details></div></div>';
        brancherTete();
    }
    function brancherEdofOperationnel() { /* la carte est posée par l'onglet Opérationnel lui-même, à chaque rendu */ }

    // ── GoCardless : le relevé direct publié avec la page est donné à l'onglet Prélèvements ──
    // Le relevé est remis au format des exports du tableau de bord GoCardless, puis confié à l'import
    // d'origine de l'application : rien n'est recalculé à part. Il n'est relu que s'il est plus récent.
    var CLE_GCL = 'rec_v3_gcl_releve', GCL_INFO = null;
    function csvDe(bloc) {
        var q = function (v) { v = v == null ? '' : String(v); return /[",;\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
        return [bloc.colonnes.map(q).join(',')].concat(bloc.lignes.map(function (l) { return l.map(q).join(','); })).join('\n');
    }
    async function chargerGoCardless(force) {
        var d = await lireJson('donnees/gocardless.json');
        if (!d || !d.releve || !d.paiements) return false;
        GCL_INFO = { releve: d.releve, paiements: d.paiements.lignes.length, versements: (d.versements || { lignes: [] }).lignes.length };
        var deja = null; try { deja = await S.get(CLE_GCL, null); } catch (e) { /* première fois */ }
        // Déjà chargé ? Seulement si l'onglet a vraiment ses prélèvements : le navigateur peut ne pas avoir gardé
        // un relevé aussi gros d'une visite à l'autre, et l'onglet resterait vide.
        var dejaLa = ((etat() || {}).gcl || {}).paiements || [];
        if (!force && deja === d.releve && dejaLa.length >= d.paiements.lignes.length) return false;
        var champ = $('#gcl-file-input');
        if (!champ || typeof DataTransfer === 'undefined' || !etat()) return false;
        var dt = new DataTransfer();
        ['paiements', 'clients', 'mandats', 'abonnements', 'versements'].forEach(function (k) {
            if (d[k] && d[k].lignes.length) dt.items.add(new File([csvDe(d[k])], 'gocardless-' + k + '-' + d.releve.slice(0, 10) + '.csv', { type: 'text/csv' }));
        });
        if (!dt.files.length) return false;
        var onglet = document.querySelector('.nav-tab.active');
        champ.files = dt.files;
        champ.dispatchEvent(new Event('change', { bubbles: true }));
        try { await S.set(CLE_GCL, d.releve); } catch (e) { /* sera relu à la prochaine visite */ }
        // L'import d'origine ouvre l'onglet Prélèvements : on revient où l'on était.
        if (!force && onglet && onglet.dataset.tab !== 'prelevements') setTimeout(function () { onglet.click(); }, 2500);
        return true;
    }
    function attendreEtChargerGoCardless() {
        var essais = 0, t = setInterval(function () {
            var st = etat(); essais++;
            if (essais > 120) return clearInterval(t);
            if (!st || st.chargementEnCours || !(st.factures || []).length || !$('#app-screen.active')) return;
            clearInterval(t);
            chargerGoCardless(false).then(majCarteGoCardless).catch(function () {});
        }, 1500);
    }
    function majCarteGoCardless() {
        var hote = $('#tab-prelevements'); if (!hote || !GCL_INFO) return;
        var el = $('#v3-gcl-etat');
        if (!el) { el = document.createElement('div'); el.id = 'v3-gcl-etat'; el.className = 'v3-gcl-etat'; hote.insertBefore(el, hote.firstChild); }
        var j = GCL_INFO.releve.slice(0, 10).split('-').reverse().join('/') + ' à ' + GCL_INFO.releve.slice(11, 16).replace(':', 'h');
        el.innerHTML = '<b>GoCardless lu directement</b> le ' + j + ' : ' + GCL_INFO.paiements.toLocaleString('fr-FR') + ' prélèvements et '
            + GCL_INFO.versements.toLocaleString('fr-FR') + ' virements. <button type="button" class="btn btn-ghost btn-sm" id="v3-gcl-recharger">Recharger ce relevé</button>';
        $('#v3-gcl-recharger').onclick = function () { chargerGoCardless(true); };
    }

    async function lireJson(chemin) {
        try {
            var r = await fetch(chemin, { cache: 'no-cache' });
            return r.ok ? await r.json() : null;
        } catch (e) { return null; }
    }
    async function chargerComplements() {
        var res = await Promise.all([lireJson('donnees/reglements.json'), lireJson('donnees/anciennes-factures.json'), lireJson('donnees/rapprochements.json'), lireJson('donnees/pennylane.json')]);
        PL_DIRECT = null; if (res[3] && res[3].factures) { PL_DIRECT = { releve: res[3].releve, par: {} }; Object.keys(res[3].factures).forEach(function (n) { PL_DIRECT.par[I.factureKey(n)] = res[3].factures[n]; }); }
        // Factures présentes dans Monday uniquement dans un groupe technique (l'export quotidien écarte ces groupes) :
        // le contrôle Sellsy ne doit pas les croire absentes.
        var tech = await lireJson('donnees/techniques.json');
        G.__lignesTechniques = null; if (tech && tech.factures) { G.__lignesTechniques = { releve: tech.releve, par: {} }; Object.keys(tech.factures).forEach(function (n) { G.__lignesTechniques.par[I.factureKey(n)] = tech.factures[n]; }); }
        var dsf = await lireJson('donnees/dossiers-sans-facture.json');
        G.__dossiersSansFacture = null; if (dsf && dsf.dossiers) { G.__dossiersSansFacture = {}; dsf.dossiers.forEach(function (k) { G.__dossiersSansFacture[String(k).replace(/\D/g, '')] = 1; }); }
        var opcoPub = await lireJson('donnees/opco.json');
        if (opcoPub && opcoPub.factures) { OPCO_PAR_CLE = {}; Object.keys(opcoPub.factures).forEach(function (n) { OPCO_PAR_CLE[I.factureKey(n)] = opcoPub.factures[n]; }); }
        var edof = await lireJson('donnees/edof.json');
        EDOF_BRUT = { factures: {}, avances: {}, periodes: [], dossiers: {} };
        if (edof && (edof.factures || edof.dossiers)) fusionnerEdof(edof);
        try { var garde = await S.get(CLE_EDOF, null); if (garde && (garde.factures || garde.dossiers)) { fusionnerEdof(garde); EDOF_IMPORT = garde; } } catch (e) { /* pas d'import gardé */ }
        poserEdof();
        if (res[2] && res[2].factures) {
            RAPPRO = {}; RAPPRO_INFO = res[2]; AVOIRS_NR = {};
            Object.keys(res[2].avoirs || {}).forEach(function (n) { AVOIRS_NR[I.factureKey(n)] = res[2].avoirs[n]; });
            Object.keys(res[2].factures).forEach(function (n) { RAPPRO[I.factureKey(n)] = res[2].factures[n]; });
        }
        var regl = res[0], anc = res[1];
        if (regl && regl.factures) {
            GL = Object.keys(regl.factures).map(function (numero) {
                var v = regl.factures[numero];
                return { numero: numero, cle: I.factureKey(numero),
                         soldee: v[0] !== 'o', parAvoir: v[0] === 'a',
                         datePaiement: v[0] === 'r' ? v[1] : null, dateAvoir: v[0] === 'a' ? v[1] : null,
                         montant: v[2] || null, dateFacture: v[3] || null };
            });
            GL_INFO = { arrete: regl.arrete, nb: GL.length };
            var parCle = {};
            GL.forEach(function (l) { parCle[l.cle] = l; });
            GL_INFO.parCle = parCle;
        }
        if (anc && anc.factures) {
            ANCIENNES = {};
            Object.keys(anc.factures).forEach(function (n) { ANCIENNES[I.factureKey(n)] = anc.factures[n]; });
        }
    }
    /** Date d'une ancienne facture : la pièce au grand livre, sinon le mois que porte son numéro. */
    function dateAncienne(numero) {
        var l = GL_INFO && GL_INFO.parCle[I.factureKey(numero)];
        var d = l && l.dateFacture && R.parseDate(l.dateFacture);
        if (d) return { date: d, sure: true };
        var m = /(\d{2})(\d{2})-\d+$/.exec(String(numero));
        if (m && +m[2] >= 1 && +m[2] <= 12) return { date: new Date(2000 + (+m[1]), +m[2], 0), sure: false };
        return null;
    }
    function appliquerAnciennes(factures) {
        var n = 0, sansDate = 0;
        if (!ANCIENNES) return;
        factures.forEach(function (f) {
            var anciens = f.cle && ANCIENNES[f.cle];
            if (!anciens) return;
            f.anciennesFactures = anciens;
            var meilleure = null;
            anciens.forEach(function (num) {
                var d = dateAncienne(num);
                if (d && (!meilleure || d.date < meilleure.date)) meilleure = { date: d.date, sure: d.sure, numero: num };
            });
            if (!meilleure) { sansDate++; return; }
            var actuelle = f.dateFactureRefaite || f.dateFacture;
            if (actuelle && +meilleure.date >= +R.parseDate(actuelle)) return;
            if (!f.dateFactureRefaite) f.dateFactureRefaite = f.dateFacture || null;
            f.dateFacture = meilleure.date;
            f.dateFactureVientAncienne = meilleure.numero;
            f.dateAncienneEstimee = !meilleure.sure;
            n++;
        });
        BILAN.anciennes = n; BILAN.anciennesSansDate = sansDate;
    }
    /**
     * POUR LE CPF, EDOF FAIT FOI. Une facture « Versé » dans l'export EDOF est
     * payée, à la date de règlement EDOF — avant le grand livre, avant Monday.
     * « Rejeté » et « En attente » sont signalés sans rien changer au calcul.
     * Une avance versée sur le dossier est notée sur la facture encore ouverte.
     */
    function appliquerEdof(factures) {
        var n = 0, nDossiers = 0, nDates = 0;
        BILAN.edof = 0; BILAN.edofDossiers = 0; BILAN.edofDates = 0;
        if (!EDOF) return;
        factures.forEach(function (f) {
            // Une facture se classe d'après SON financement. Un dossier CPF au nom de l'apprenant, ou une facture EDOF du même
            // numéro, ne fait pas d'une facture personnelle, entreprise, Région ou Transitions Pro une facture CPF :
            // EDOF ne s'applique qu'aux factures CPF (financement CPF ou tableau CPF).
            var factCpf = f.financement === 'CPF' || /cpf/i.test(String(f.board || ''));
            var e = factCpf && f.cle && EDOF.factures[f.cle];
            f.edof = null; f.__acompte = null;
            // L'ACOMPTE DE 25 % N'EST PAS UN PAIEMENT : EDOF verse un quart à l'entrée en formation, le solde après le service fait.
            // Une facture « Versé » pour 25 % de son montant n'est donc ni payée ni en anomalie : elle garde son parcours normal,
            // avec l'acompte noté comme une avance.
            if (e && e[2] === 'Versé' && f.montant > 0 && e[0] < f.montant - 1 && Math.abs(e[0] / f.montant - 0.25) < 0.006) { f.__acompte = { montant: e[0], date: e[1] }; e = null; }
            if (e) {
                f.edof = { montant: e[0], date: e[1], statut: e[2], dossier: e[3], controle: !!e[5] };
                if (e[2] === 'Versé') {
                    var d = R.parseDate(e[1]);
                    if (f.datePaiement && d && +R.parseDate(f.datePaiement) !== +d && !f.datePaiementMonday) f.datePaiementAvantEdof = f.datePaiement;
                    f.paye = true; f.edofVerse = true; f.soldeeParAvoir = false;
                    if (d) { f.datePaiement = d; f.dateVientDuGL = false; }
                    f.originePaiement = 'EDOF — versé';
                    n++;
                }
            }
            // Le dossier EDOF de la facture : par son numéro, sinon par le nom de l'apprenant quand il n'y a pas d'ambiguïté.
            var dossier = String(f.numeroDossier || (f.edof && f.edof.dossier) || '').replace(/\s+/g, '');
            var estCpf = factCpf;
            // Monday porte un vrai numéro de dossier que l'export EDOF ne connaît pas : le dossier est plus récent que l'export.
            // On ne va PAS chercher un autre dossier au même nom (l'apprenant peut en avoir un ancien, annulé ou d'un autre montant).
            var numValide = dossier.replace(/\D/g, '').length >= 10;
            f.edofAbsentExport = !!(estCpf && numValide && !EDOF.dossiers[dossier]);
            if (estCpf && !numValide && f.apprenant) {
                var cands = EDOF.parNom[nomCle(f.apprenant)] || [];
                if (cands.length > 1 && f.montant) { var memeMontant = cands.filter(function (k) { var x = EDOF.dossiers[k]; return Math.abs((x[4] != null ? x[4] : x[3] || 0) - f.montant) <= 1; }); if (memeMontant.length === 1) cands = memeMontant; }
                // Plusieurs dossiers au même nom : on écarte d'abord ceux qui sont annulés ou refusés (un apprenant qui annule
                // puis se réinscrit a deux dossiers), puis on garde celui dont la session commence au plus près de la formation.
                // Nom proche : Monday ou EDOF porte un prénom ou un nom de plus (« Pierre Antoine » / « Pierre »). On accepte
                // quand tous les mots du nom le plus court sont dans le plus long, avec au moins deux mots communs, et un seul candidat.
                if (!cands.length) { var mots = nomCle(f.apprenant).split(' ').filter(Boolean);
                    if (mots.length >= 2 && !/NON TROUVE/.test(mots.join(' '))) { var proches = [];
                        (EDOF.noms || (EDOF.noms = Object.keys(EDOF.parNom))).forEach(function (n) { var m2 = n.split(' '), court = m2.length < mots.length ? m2 : mots, long = m2.length < mots.length ? mots : m2;
                            if (court.length >= 2 && court.every(function (w) { return long.indexOf(w) >= 0; })) proches.push(n); });
                        if (proches.length === 1) { cands = EDOF.parNom[proches[0]].slice(); f.dossierNomProche = true; } } }
                var nCands = cands.length;
                if (cands.length > 1) { var vivants = cands.filter(function (k) { return !/annul|refus|non r[ée]alis/i.test(EDOF.dossiers[k][0] || ''); }); if (vivants.length >= 1) cands = vivants; }
                if (cands.length > 1 && f.dateDebutFormation) {
                    var t0 = new Date(f.dateDebutFormation).getTime(), ecart = function (k) { var d = EDOF.dossiers[k][1]; return d ? Math.abs(new Date(d).getTime() - t0) / 86400000 : 9999; };
                    var tri = cands.slice().sort(function (a, b) { return ecart(a) - ecart(b); });
                    if (ecart(tri[0]) <= 45 && ecart(tri[1]) - ecart(tri[0]) >= 15) cands = [tri[0]];
                }
                if (cands.length === 1) { dossier = cands[0]; if (nCands > 1) f.dossierChoisiParmi = nCands; if (!f.numeroDossier) { f.numeroDossier = dossier; f.dossierVientEdof = true; nDossiers++; } }
            }
            var dd = dossier && EDOF.dossiers[dossier];
            f.edofDossier = dd ? { numero: dossier, statut: dd[0], debut: dd[1], fin: dd[2], montantFormation: dd[3], montantFacturable: dd[4], derniereAction: dd[5], controle: !!dd[6] } : null;
            if (dd && estCpf) {
                // Les dates de session EDOF complètent Monday ; elles ne remplacent pas une date déjà saisie.
                if (!f.dateFinFormation && dd[2]) { f.dateFinFormation = R.parseDate(dd[2]); f.datesViennentEdof = true; nDates++; }
                if (!f.dateDebutFormation && dd[1]) { f.dateDebutFormation = R.parseDate(dd[1]); f.datesViennentEdof = true; }
            }
            var a = dossier && EDOF.avances[dossier];
            f.edofAvance = (a && a[2] === 'Versé') ? { montant: a[0], date: a[1] } : (f.__acompte || null);
        });
        // DERNIER RECOURS, quand Monday n'a ni numéro de dossier ni nom d'apprenant exploitable : le dossier EDOF dont la
        // session a exactement les mêmes dates de début et de fin, le même montant, et qu'aucune autre facture n'utilise.
        // Le rapprochement n'est retenu que s'il ne reste qu'un seul dossier possible ; il est signalé « à confirmer ».
        var pris = {}; factures.forEach(function (f) { if (f.edofDossier) pris[f.edofDossier.numero] = 1; var d0 = String(f.numeroDossier || '').replace(/\s+/g, ''); if (d0) pris[d0] = 1; });
        var parDates = null, isoJ = function (d) { if (!d) return ''; var x = new Date(d); return isNaN(x) ? '' : x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
        factures.forEach(function (f) {
            if (f.edofDossier || f.role === 'payees') return;
            if (!(f.financement === 'CPF' || /cpf/i.test(String(f.board || '')))) return;
            var a = isoJ(f.dateDebutFormation), z = isoJ(f.dateFinFormation); if (!a || !z) return;
            if (!parDates) { parDates = {}; Object.keys(EDOF.dossiers).forEach(function (k) { var x = EDOF.dossiers[k]; if (x[1] && x[2]) (parDates[x[1] + '|' + x[2]] = parDates[x[1] + '|' + x[2]] || []).push(k); }); }
            var c = (parDates[a + '|' + z] || []).filter(function (k) { var x = EDOF.dossiers[k]; return !pris[k] && !/annul|refus|non r[ée]alis/i.test(x[0] || '')
                && [x[3], x[4]].some(function (m) { return m != null && [f.montant, f.montantFacture, f.resteDu].some(function (v) { return v != null && Math.abs(m - v) <= 1; }); }); });
            if (c.length !== 1) return;
            var dd = EDOF.dossiers[c[0]]; pris[c[0]] = 1;
            f.edofDossier = { numero: c[0], statut: dd[0], debut: dd[1], fin: dd[2], montantFormation: dd[3], montantFacturable: dd[4], derniereAction: dd[5], controle: !!dd[6] };
            f.dossierParDates = true; if (!f.numeroDossier) { f.numeroDossier = c[0]; f.dossierVientEdof = true; nDossiers++; }
            var av = EDOF.avances[c[0]]; f.edofAvance = (av && av[2] === 'Versé') ? { montant: av[0], date: av[1] } : (f.__acompte || null);
        });
        BILAN.edofDossiers = nDossiers; BILAN.edofDates = nDates;
        BILAN.edof = n;
    }
    function appliquerMontantsDossiers(factures, st) {
        var lignes = (st.dossiers && st.dossiers.lignes) || [];
        var parCle = {}, parDossier = {}, n = 0;
        lignes.forEach(function (l) {
            if (!l.montant) return;
            if (l.cle && parCle[l.cle] == null) parCle[l.cle] = l.montant;
            // Un dossier qui porte plusieurs montants ne permet pas de choisir.
            if (l.dossier) parDossier[l.dossier] = (parDossier[l.dossier] == null || parDossier[l.dossier] === l.montant) ? l.montant : false;
        });
        factures.forEach(function (f) {
            if (f.montant != null && f.montant !== 0) return;
            var m = (f.cle && parCle[f.cle]) || null;
            if (!m && f.numeroDossier) m = parDossier[R.norm(f.numeroDossier).replace(/\s+/g, '')] || null;
            if (m) { f.montant = m; f.montantVientDuDossier = true; n++; }
        });
        BILAN.montantsDossier = n;
    }
    function ecarterSellsyAberrantes(factures) {
        var ecartees = [];
        for (var i = factures.length - 1; i >= 0; i--) {
            var f = factures[i];
            if (f.source !== 'sellsy' && f.role !== 'sellsy') continue;
            var m = Number(f.montant) || 0;
            if (m < 0 || Math.abs(m) > PLAFOND_SELLSY) { ecartees.push({ numero: f.numero, client: f.client, montant: m }); factures.splice(i, 1); }
        }
        BILAN.sellsyEcartees = ecartees;
    }
    function brancherComplements() {
        var lireOrigine = I.lireDossiers;
        I.lireDossiers = function (rows) {
            var lu = lireOrigine.apply(this, arguments);
            try {
                var col = lu && lu.mapping && (lu.mapping.montant || lu.mapping.montantHT);
                if (col) (rows || []).forEach(function (r) {
                    var montant = I.parseMontant(r[col]);
                    if (!montant) return;
                    var v = function (champ) { var c = lu.mapping[champ]; return c == null || r[c] == null ? '' : String(r[c]).trim(); };
                    var numero = v('numero'), cle = /\d/.test(numero) ? I.factureKey(numero) : '';
                    var dossier = R.norm(v('numeroDossier')).replace(/\s+/g, '');
                    if (!cle && !dossier) return;
                    // Ligne d'appoint : elle ne porte que le montant, aucune date.
                    lu.lignes.push({ dossier: dossier, cle: cle, numero: numero, personne: '', client: v('client'),
                                     dateDebutFormation: null, dateFinFormation: null, montant: montant });
                });
            } catch (e) { /* le fichier garde son usage d'origine : les dates */ }
            return lu;
        };
        // Contrôle ajouté : la comptabilité dit « réglée », Monday la garde parmi
        // les non payées. Ce sont des lignes à déplacer vers les factures payées.
        var MX = G.LioraMetrics;
        if (MX && MX.qualite) {
            var qualiteOrigine = MX.qualite;
            MX.qualite = function (factures) {
                var liste = qualiteOrigine.apply(this, arguments) || [];
                try {
                    var its = (factures || []).filter(function (f) {
                        return f.grandLivreSoldee && f.role !== 'sellsy' && (f.presenceRoles || [f.role]).indexOf('payees') < 0;
                    });
                    if (its.length) {
                        var par = {};
                        its.forEach(function (f) { var k = f.financement || 'non identifié'; par[k] = (par[k] || 0) + 1; });
                        var detail = Object.keys(par).sort(function (a, b) { return par[b] - par[a]; })
                            .map(function (k) { return k + ' — ' + par[k]; }).join(' · ');
                        liste.unshift({ code: 'GL_SOLDEE_NON_PAYEES', titre: 'Réglée au grand livre, encore sur un tableau Monday des non payées',
                            gravite: 'haute', nb: its.length, euros: its.reduce(function (t, f) { return t + (f.montant || 0); }, 0), items: its,
                            conseil: 'Le grand livre solde ces factures par un règlement lettré, mais Monday ne les a pas déplacées dans '
                                + '« 0.1. ALL - Factures payées ». Elles sont comptées comme réglées dans les indicateurs ; reste à les déplacer dans Monday. '
                                + 'Par financement : ' + detail + '. Pour n’en voir qu’un (CPF par exemple), choisissez-le dans le filtre « Financement ».' });
                    }
                    var horsPayees = function (f) { return f.role !== 'sellsy' && (f.presenceRoles || [f.role]).indexOf('payees') < 0; };
                    var ev = (factures || []).filter(function (f) { return f.edofVerse && horsPayees(f); });
                    if (ev.length) liste.unshift({ code: 'EDOF_VERSE_NON_PAYEES', titre: 'CPF : versée selon EDOF, encore sur un tableau Monday des non payées',
                        gravite: 'haute', nb: ev.length, euros: ev.reduce(function (t, f) { return t + (f.montant || 0); }, 0), items: ev,
                        conseil: 'EDOF indique « Versé » pour ces factures : elles sont payées, et comptées comme telles dans les indicateurs. '
                            + 'Il reste à les déplacer dans « 0.1. ALL - Factures payées » dans Monday. L’export donne la date et le montant du règlement EDOF. '
                            + 'Par groupe : ' + (function () { var g = {}; ev.forEach(function (f) { g[f.groupe] = (g[f.groupe] || 0) + 1; });
                                return Object.keys(g).sort(function (a, b) { return g[b] - g[a]; }).map(function (k) { return k + ' — ' + g[k]; }).join(' · '); })() + '.' });
                    var er = (factures || []).filter(function (f) { return f.edof && f.edof.statut !== 'Versé'; });
                    if (er.length) liste.splice(ev.length ? 1 : 0, 0, { code: 'EDOF_REJETE', titre: 'CPF : règlement rejeté ou en attente dans EDOF',
                        gravite: 'haute', nb: er.length, euros: er.reduce(function (t, f) { return t + (f.montant || 0); }, 0), items: er,
                        conseil: 'EDOF n’a pas versé ces factures : statut « Rejeté » ou « En attente ». Le statut figure dans l’export.' });
                    var prob = (factures || []).filter(function (f) {
                        return f.reglementPropose && !f.paye && f.role !== 'sellsy' && (f.presenceRoles || [f.role]).indexOf('payees') < 0;
                    });
                    if (prob.length) {
                        var pf = {}, entier = 0;
                        prob.forEach(function (f) { var k = f.financement || 'non identifié'; pf[k] = (pf[k] || 0) + 1;
                            if (f.reglementPropose.montant >= f.reglementPropose.reste - 1) entier++; });
                        var na = (RAPPRO_INFO && RAPPRO_INFO.nonAttribues) || {};
                        liste.splice(its.length ? 1 : 0, 0, { code: 'GL_REGLEMENT_PROPOSE', titre: 'Probablement réglée : un règlement non lettré lui correspond au grand livre',
                            gravite: 'haute', nb: prob.length, euros: prob.reduce(function (t, f) { return t + (f.montant || 0); }, 0), items: prob,
                            conseil: 'Un règlement a été reçu en comptabilité mais n’est pas lettré avec la facture ; la balance âgée propose ce rapprochement '
                                + '(fiabilité : certaine, forte, probable ou à vérifier — elle figure dans l’export). ' + entier + ' sont couvertes en entier. '
                                + 'Ces factures restent comptées comme non payées tant que le lettrage n’est pas fait. Par financement : '
                                + Object.keys(pf).sort(function (a, b) { return pf[b] - pf[a]; }).map(function (k) { return k + ' — ' + pf[k]; }).join(' · ') + '. '
                                + (na.CPF ? 'Il reste en plus ' + Math.round(na.CPF).toLocaleString('fr-FR') + ' € de règlements CPF reçus pour lesquels aucune facture ne peut être proposée.' : '') });
                    }
                } catch (e) { /* les contrôles d'origine restent */ }
                CONTROLES = liste;
                return liste;
            };
        }
        // Les virements GoCardless gardés par le navigateur reviennent avec leurs dates en texte : l'onglet Prélèvements
        // plantait à la deuxième ouverture de la page et restait vide. Les dates sont reconverties avant chaque lecture.
        var PRL = G.LioraPrelevements;
        if (PRL) ['analyserVersements', 'rapprocherVersements'].forEach(function (nom) {
            var origine = PRL[nom]; if (typeof origine !== 'function') return;
            PRL[nom] = function (versements) {
                (versements || []).forEach(function (v) { ['dateArrivee', 'dateCreation'].forEach(function (c) { if (v[c] && !(v[c] instanceof Date)) v[c] = R.parseDate(v[c]) || null; });
                    // La lecture directe de GoCardless donne le net et les frais, pas le brut : prélevé aux clients = net + frais.
                    if (v.frais > 0 && v.montant != null && (v.montantBrut == null || v.montantBrut === v.montant)) v.montantBrut = Math.round((v.montant + v.frais) * 100) / 100; });
                return origine.apply(this, arguments);
            };
        });
        // DÉLAI AVANT LE PREMIER INCIDENT : compté par échéancier (abonnement), du premier prélèvement de cet échéancier
        // à son premier rejet. Un apprenant qui a eu plusieurs échéanciers n'est plus compté depuis son tout premier prélèvement.
        if (PRL && typeof PRL.statistiques === 'function') {
            var statsOrigine = PRL.statistiques;
            PRL.statistiques = function (apprenants, paiements) {
                var st = statsOrigine.apply(this, arguments);
                try {
                    var jour = function (x) { var d = x.dateEcheance instanceof Date ? x.dateEcheance : R.parseDate(x.dateEcheance); return d ? d.getTime() : null; };
                    var plans = {};
                    (paiements || []).forEach(function (x) { var t = jour(x); if (t == null) return; var k = x.abonnementId || x.mandatId || x.clientId || x.id; (plans[k] = plans[k] || []).push({ t: t, s: x.statut }); });
                    var delais = [], rangs = [];
                    Object.keys(plans).forEach(function (k) { var e = plans[k].sort(function (a, b) { return a.t - b.t; }), pres = e.filter(function (x) { return x.s !== 'annule'; });
                        var i = pres.findIndex(function (x) { return x.s === 'echec'; }); if (i < 0) return;
                        delais.push(Math.round((pres[i].t - e[0].t) / 86400000)); rangs.push(i + 1); });
                    var med = function (a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
                    var moy = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
                    if (delais.length) { st.delaiMedianPremierEchec = med(delais); st.delaiMoyenPremierEchec = moy(delais); st.rangMedianPremierEchec = med(rangs); st.rangMoyenPremierEchec = moy(rangs); }
                } catch (e) { /* on garde le calcul d'origine */ }
                return st;
            };
        }
        // APPRENANTS AVEC UN PRÉLÈVEMENT EN COURS : un échéancier GoCardless actif, ou un prélèvement présenté et pas encore dénoué.
        var tuileEnCours = function () {
            var boite = document.getElementById('prlv-kpi'), g = (etat() || {}).gcl || {};
            if (!boite || !boite.children.length || boite.querySelector('.v3-gcl-encours') || !(g.paiements || []).length) return;
            var mail = {}; (g.clients || []).forEach(function (c) { mail[c.id] = (c.email || c.nomComplet || c.id || '').toLowerCase(); });
            var clientDuMandat = {}; (g.mandats || []).forEach(function (m) { clientDuMandat[m.id] = m.clientId; });
            var qui = function (x) { var c = x.clientId || clientDuMandat[x.mandatId]; return c ? (mail[c] || c) : null; };
            var actifs = {}, vol = {}, pause = {};
            (g.abonnements || []).forEach(function (a) { var k = qui(a); if (!k) return; if (a.statut === 'active') actifs[k] = 1; else if (a.statut === 'paused') pause[k] = 1; });
            (g.paiements || []).forEach(function (x) { if (x.statut !== 'en_cours') return; var k = qui(x); if (k) vol[k] = 1; });
            var tous = {}; Object.keys(actifs).concat(Object.keys(vol)).forEach(function (k) { tous[k] = 1; });
            var nPause = Object.keys(pause).filter(function (k) { return !tous[k]; }).length;
            var d = document.createElement('div'); d.className = 'recup-card v3-gcl-encours';
            d.innerHTML = '<span class="recup-bar" style="background:#2f7d5b"></span><span class="recup-taux">' + Object.keys(tous).length.toLocaleString('fr-FR') + '</span>'
                + '<span class="recup-label">Apprenants avec un prélèvement en cours</span>'
                + '<span class="recup-value">' + Object.keys(actifs).length + ' avec un échéancier actif · ' + Object.keys(vol).length + ' avec un prélèvement présenté, pas encore dénoué</span>'
                + '<span class="recup-sub">' + (nPause ? nPause + ' autre(s) avec un échéancier en pause · ' : '') + 'd’après le relevé GoCardless</span>';
            boite.insertBefore(d, boite.firstChild);
        };
        var surveillerKpi = function () { var boite = document.getElementById('prlv-kpi'); if (!boite) return setTimeout(surveillerKpi, 1500);
            new MutationObserver(tuileEnCours).observe(boite, { childList: true }); tuileEnCours(); };
        surveillerKpi();
        // RECHERCHE DANS LES LISTES : dès qu'une fenêtre montre un tableau, un champ en haut à droite cherche un numéro
        // de facture (ou un nom) dans les lignes affichées.
        var brancherRecherche = function () {
            var corps = document.getElementById('modal-body'), titre = document.getElementById('modal-title');
            if (!corps || !titre || !titre.parentNode) return setTimeout(brancherRecherche, 1500);
            var champ = document.createElement('input'); champ.type = 'search'; champ.id = 'v3-cherche'; champ.placeholder = 'N° de facture, apprenant, n° de dossier…';
            champ.setAttribute('aria-label', 'Chercher dans cette liste par numéro de facture, nom de l’apprenant ou numéro de dossier'); champ.autocomplete = 'off';
            var compte = document.createElement('span'); compte.id = 'v3-cherche-nb';
            var boite = document.createElement('span'); boite.className = 'v3-cherche'; boite.appendChild(champ); boite.appendChild(compte); boite.hidden = true;
            titre.parentNode.insertBefore(boite, titre.nextSibling);
            var dernierTitre = '';
            // Le numéro de facture en tête de ligne retrouve la facture : on cherche alors aussi dans le nom de
            // l'apprenant et le numéro de dossier, même quand la liste ne les affiche pas.
            var index = null, nIndex = -1;
            var plus = function (tr) {
                var fs = (etat() || {}).factures || [];
                if (!index || nIndex !== fs.length) { index = {}; nIndex = fs.length; fs.forEach(function (f) { if (f.numero) index[String(f.numero).toUpperCase()] = f; }); }
                var c = tr.querySelector('td'), f = null;
                if (c) { // le numéro est le premier morceau de texte de la cellule ; le client suit, parfois sans espace
                    var morceaux = [c.textContent]; c.childNodes.forEach(function (x) { morceaux.push(x.textContent); if (x.childNodes) x.childNodes.forEach(function (y) { morceaux.push(y.textContent); }); });
                    for (var i = 0; i < morceaux.length && !f; i++) { var n = String(morceaux[i] || '').trim().split(/\s/)[0].toUpperCase(); if (n) f = index[n]; } }
                return f ? [f.apprenant, f.numeroDossier, (f.edofDossier || {}).numero, f.client].filter(Boolean).join(' ') : '';
            };
            // TRI ET FILTRE PAR COLONNE : dans chaque liste, deux menus quand la colonne existe — le point à revérifier
            // et le groupe Monday. Choisir une valeur ne garde que ses lignes ; un bouton regroupe les lignes par cette colonne.
            var TRIS = [['Point à revérifier', /point [àa] rev[ée]rifier/i], ['Groupe Monday', /^groupe monday/i], ['Tableau Monday', /^tableau monday/i]];
            var barre = document.createElement('p'); barre.className = 'v3-tri-liste'; barre.hidden = true;
            var colonne = function (re) { var ths = corps.querySelectorAll('thead th'); for (var i = 0; i < ths.length; i++) if (re.test(ths[i].textContent.trim())) return i; return -1; };
            var valeur = function (tr, i) { var c = tr.children[i]; return c ? c.textContent.trim().replace(/\s+/g, ' ') : ''; };
            var choix = {}, signature = '', menus = [];
            var sigDe = function (lignes) { var noms = lignes.map(function (tr) { return tr.textContent.slice(0, 24); }).sort();
                return titre.textContent + '|' + lignes.length + '|' + corps.querySelectorAll('thead th').length + '|' + ((corps.querySelector('#v3-cas-corriger') || {}).value || '') + '|' + (noms[0] || '') + '|' + (noms[noms.length - 1] || ''); };
            var monterTris = function () {
                var lignes = [].slice.call(corps.querySelectorAll('tbody tr')), sig = sigDe(lignes);
                if (sig === signature) return; signature = sig; choix = {}; menus = []; barre.innerHTML = '';
                TRIS.forEach(function (t) { var i = colonne(t[1]); if (i < 0) return; var cpt = {}; lignes.forEach(function (tr) { var v = valeur(tr, i) || '—'; cpt[v] = (cpt[v] || 0) + 1; });
                    var vals = Object.keys(cpt).sort(function (a, b) { return cpt[b] - cpt[a] || a.localeCompare(b); }); if (vals.length < 2) return;
                    var lab = document.createElement('label'); lab.textContent = t[0] + ' : ';
                    var sel = document.createElement('select'); sel.className = 'v3-circuit-choix'; sel.setAttribute('aria-label', 'Filtrer par ' + t[0]);
                    sel.innerHTML = '<option value="">tous — ' + lignes.length + '</option>' + vals.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v.length > 70 ? v.slice(0, 68) + '…' : v) + ' — ' + cpt[v] + '</option>'; }).join('');
                    sel.onchange = function () { choix[i] = sel.value; filtrer(); };
                    menus.push({ i: i, sel: sel });
                    var tri = document.createElement('button'); tri.type = 'button'; tri.className = 'btn btn-ghost btn-sm'; tri.textContent = 'Trier'; tri.title = 'Regrouper les lignes par ' + t[0];
                    tri.onclick = function () { var tb = corps.querySelector('tbody'); if (!tb) return; signature = ''; var ls = [].slice.call(tb.querySelectorAll('tr'));
                        ls.sort(function (a, b) { return valeur(a, i).localeCompare(valeur(b, i)); }).forEach(function (tr) { tb.appendChild(tr); }); signature = sigDe(ls); };
                    lab.appendChild(sel); barre.appendChild(lab); barre.appendChild(tri); });
                barre.hidden = !barre.children.length;
                if (!barre.hidden && barre.parentNode !== corps) corps.insertBefore(barre, corps.firstChild);
            };
            var filtrer = function () {
                var q = R.norm(champ.value || ''), lignes = corps.querySelectorAll('tbody tr'), vus = 0, actifs = Object.keys(choix).filter(function (i) { return choix[i]; });
                lignes.forEach(function (tr) { if (q && tr.dataset.v3Plus == null) tr.dataset.v3Plus = R.norm(plus(tr));
                    var ok = !q || R.norm(tr.textContent).indexOf(q) >= 0 || (tr.dataset.v3Plus || '').indexOf(q) >= 0;
                    if (ok) ok = actifs.every(function (i) { return (valeur(tr, +i) || '—') === choix[i]; });
                    tr.hidden = !ok; if (ok) vus++; });
                menus.forEach(function (m) { var cpt = {}, tot = 0;
                    lignes.forEach(function (tr) { var ok = !q || R.norm(tr.textContent).indexOf(q) >= 0 || (tr.dataset.v3Plus || '').indexOf(q) >= 0;
                        if (ok) ok = actifs.every(function (i) { return +i === m.i || (valeur(tr, +i) || '—') === choix[i]; });
                        if (ok) { var v = valeur(tr, m.i) || '—'; cpt[v] = (cpt[v] || 0) + 1; tot++; } });
                    var vals = Object.keys(cpt).sort(function (a, b) { return cpt[b] - cpt[a] || a.localeCompare(b); }), cur = choix[m.i] || '';
                    var h = '<option value="">tous — ' + tot + '</option>' + vals.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v.length > 70 ? v.slice(0, 68) + '…' : v) + ' — ' + cpt[v] + '</option>'; }).join('');
                    if (m.html !== h) { m.html = h; m.sel.innerHTML = h; m.sel.value = cur; } });
                compte.textContent = (q || actifs.length) ? vus + ' sur ' + lignes.length : '';
            };
            champ.addEventListener('input', filtrer);
            new MutationObserver(function () {
                if (titre.textContent !== dernierTitre) { dernierTitre = titre.textContent; champ.value = ''; }
                boite.hidden = corps.querySelectorAll('tbody tr').length < 6;
                if (!corps.contains(barre) || barre.parentNode !== corps) signature = '';
                monterTris(); filtrer();
            }).observe(corps, { childList: true, subtree: true });
        };
        brancherRecherche();
        var enrichirOrigine = I.enrichir;
        I.enrichir = function (factures, opts) {
            var st = etat() || {};
            try {
                ecarterSellsyAberrantes(factures);
                if (GL && !(st.grandLivre || []).length) {
                    BILAN.gl = I.appliquerGrandLivre(factures, GL);
                    st.glStats = BILAN.gl;
                } else BILAN.gl = null;
                // AVOIR NON RATTACHÉ : l'avoir existe au grand livre mais n'est pas lié à sa facture, qui reste « ouverte ».
                // Quand la balance le rattache avec une fiabilité certaine ou forte et qu'il couvre le reste dû, la facture
                // est tenue pour annulée par avoir, à la date de l'avoir.
                factures.forEach(function (f) { var a = f.cle && AVOIRS_NR[f.cle]; f.avoirPropose = null; if (!a) return;
                    f.avoirPropose = { montant: a[0], reste: a[1], fiabilite: a[2], date: a[3], numero: a[4] };
                    if (!f.soldeeParAvoir && /certaine|forte/.test(a[2]) && a[0] >= a[1] - 1) {
                        f.soldeeParAvoir = true; f.dateAvoir = R.parseDate(a[3]) || null; f.avoirsGrandLivre = [{ numero: a[4], montant: a[0], date: a[3] }];
                        f.originePaiement = 'Avoir non rattaché à la facture (grand livre) — ' + a[4]; f.avoirNonRattache = true; } });
                // PENNYLANE EN DIRECT : le grand livre reste la base, mais l'état relu dans Pennylane le met à jour.
                // Une facture « annulée » dans Pennylane est annulée par un avoir (lettré ou non) ; une facture « payée »
                // est soldée. Une facture que Pennylane tient encore pour due garde l'état du grand livre, et le signale.
                if (PL_DIRECT) { var jr = String(PL_DIRECT.releve).split('-').reverse().join('/');
                    factures.forEach(function (f) { var x = f.cle && PL_DIRECT.par[f.cle]; f.pennylane = null; if (!x) return;
                        var solde = x[0] === 'paid' || (x[0] === 'partially_paid' && x[1] === 0);
                        f.pennylane = { statut: x[0], reste: x[1], lettree: !!x[2], releve: PL_DIRECT.releve };
                        if (x[0] === 'cancelled') {
                            if (!f.soldeeParAvoir) { f.soldeeParAvoir = true; f.avoirsGrandLivre = f.avoirsGrandLivre || []; f.dateAvoir = f.dateAvoir || R.parseDate(x[3]) || null; }
                            f.avoirNonRattache = !x[2];
                            f.originePaiement = 'Annulée par un avoir dans Pennylane (relevé du ' + jr + ')' + (x[2] ? '' : ' — avoir non lettré');
                        } else if (solde) {
                            if (f.soldeeParAvoir && !f.avoirsGrandLivre) f.soldeeParAvoir = false;
                            if (f.grandLivreSoldee !== true) { f.grandLivreSoldee = true; f.originePaiement = 'Payée dans Pennylane (relevé du ' + jr + ')'; f.payeeViaPennylane = true; }
                        } else if (f.grandLivreSoldee === true || f.soldeeParAvoir) f.pennylaneEncoreDue = true;
                    }); }
                appliquerMontantsDossiers(factures, st);
                appliquerEdof(factures);
                appliquerAnciennes(factures);
                if (RAPPRO) factures.forEach(function (f) { var x = f.cle && RAPPRO[f.cle];
                    f.reglementPropose = x ? { montant: x[0], reste: x[1], fiabilite: x[2], date: x[3] } : null; });
            } catch (e) { if (G.console) console.warn('Compléments v3 :', e); }
            var r = enrichirOrigine.apply(this, arguments);
            setTimeout(majSourceGL, 0);
            return r;
        };
    }
    /** Un bouton « Exporter » à côté de chaque « Voir les factures » des contrôles. */
    function exporterControle(a) {
        var X = G.XLSX;
        if (!X) { dire('L’export Excel n’est pas disponible.', 'error', 4000); return; }
        var d = function (v) { var x = v && R.parseDate(v); return x ? jourLocal(x).split('-').reverse().join('/') : ''; };
        var lignes = (a.items || []).map(function (f) {
            var o = {}; if (a.items && f.__motif && /a-reverifier|mal-placees/.test(String(a.code || ''))) { o['Motif'] = f.__motif; o['Autres motifs'] = (f.__autresMotifs || []).join(' ; '); o['Situation et étape attendue'] = f.__attendu || ''; }
            Object.assign(o, { 'Facture': f.numero || '', 'Client': f.client || '', 'Apprenant': f.apprenant || '', 'Financement': f.financement || '',
                'Tableau Monday': f.board || '', 'Groupe Monday': f.groupe || '', 'Montant': f.montant == null ? '' : f.montant,
                'Date de facture': d(f.dateFacture), 'Échéance calculée': d(f.dateEcheance), 'Jours de retard': f.retardJours == null ? '' : f.retardJours,
                'État': f.etat || '', 'Payée': f.paye ? 'oui' : 'non', 'Date de paiement': d(f.datePaiement), 'Origine du paiement': f.originePaiement || f.motifPaye || '' });
            if (f.reglementPropose) { o['Règlement proposé'] = f.reglementPropose.montant; o['Reste dû au grand livre'] = f.reglementPropose.reste;
                o['Fiabilité du rapprochement'] = f.reglementPropose.fiabilite; o['Date du règlement'] = d(f.reglementPropose.date); }
            if (f.opcoNom) o['OPCO'] = f.opcoNom;
            if (f.__gcl) { o['GoCardless — situation'] = f.__gcl.texte.split(' — ')[0]; o['GoCardless — encaissé'] = f.__gcl.encaisse == null ? '' : f.__gcl.encaisse;
                o['GoCardless — prélèvements encaissés'] = f.__gcl.nbOk == null ? '' : f.__gcl.nbOk; o['GoCardless — rejets'] = f.__gcl.nbRejets == null ? '' : f.__gcl.nbRejets; o['GoCardless — dernier prélèvement'] = f.__gcl.dernier || ''; }
            if (f.financement === 'CPF') { var qc = qualifCpf(f); o['Qualification compta'] = qc ? qc.v : ''; o['Qualification compta — colonne lue'] = qc ? qc.src : ''; }
            if (f.edof) { o['EDOF — statut'] = f.edof.statut; o['EDOF — montant réglé'] = f.edof.montant; o['EDOF — date de règlement'] = d(f.edof.date);
                o['EDOF — dossier'] = f.edof.dossier; o['EDOF — dossier en contrôle'] = f.edof.controle ? 'oui' : 'non'; }
            if (f.edofDossier) { o['EDOF — n° de dossier'] = f.edofDossier.numero; o['EDOF — statut du dossier'] = f.edofDossier.statut; o['EDOF — début de session'] = d(f.edofDossier.debut);
                o['EDOF — fin de session'] = d(f.edofDossier.fin); o['EDOF — montant facturable'] = f.edofDossier.montantFacturable == null ? '' : f.edofDossier.montantFacturable;
                o['EDOF — dossier trouvé par le nom'] = f.dossierVientEdof ? 'oui' : ''; }
            if (f.__nouveauxDossiers) { var nvx = f.__nouveauxDossiers;
                o['N° de dossier sur la facture'] = f.edofDossier ? f.edofDossier.numero : '';
                o['Nouveau n° de dossier'] = nvx.map(function (x) { return x.numero; }).join(' | ');
                o['Statut du nouveau dossier'] = nvx.map(function (x) { return x.statut; }).join(' | ');
                o['Montant du nouveau dossier'] = nvx.length === 1 ? nvx[0].montant : nvx.map(function (x) { return x.montant; }).join(' | ');
                o['Facture EDOF du nouveau dossier'] = nvx.map(function (x) { return x.factures.join(' ; '); }).filter(Boolean).join(' | '); }
            if (f.__autresDossiers) o['Autre dossier EDOF du même apprenant'] = f.__autresDossiers.join(' | ');
            if (f.__autresFactures) o['Autres factures Monday du même apprenant'] = f.__autresFactures.join(' | ');
            if (f.edofAvance) { o['EDOF — avance versée'] = f.edofAvance.montant; o['EDOF — date de l’avance'] = d(f.edofAvance.date); }
            if (f.anciennesFactures) o['Ancienne facture'] = f.anciennesFactures.join(', ');
            return o;
        });
        var wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.json_to_sheet(lignes), 'Factures');
        X.writeFile(wb, 'controle-' + String(a.code || 'factures').toLowerCase().replace(/_/g, '-') + '-' + jourLocal(new Date()) + '.xlsx');
    }
    function poserExports() {
        var hote = $('#quality-list');
        if (!hote || !CONTROLES.length) return;
        hote.querySelectorAll('button').forEach(function (b) {
            if (!/voir les factures/i.test(b.textContent) || b.dataset.v3Export) return;
            var carte = b; while (carte.parentNode && carte.parentNode !== hote) carte = carte.parentNode;
            var texte = carte.textContent || '';
            var a = CONTROLES.filter(function (c) { return c.titre && texte.indexOf(c.titre) >= 0; })
                .sort(function (x, y) { return y.titre.length - x.titre.length; })[0];
            b.dataset.v3Export = '1';
            if (!a) return;
            var e = document.createElement('button');
            e.type = 'button'; e.className = b.className; e.textContent = 'Exporter (Excel)'; e.style.marginLeft = '0.4rem';
            e.addEventListener('click', function (ev) { ev.stopPropagation(); var c = CONTROLES.filter(function (x) { return x.code === a.code; })[0] || a; exporterControle(c); });
            b.parentNode.insertBefore(e, b.nextSibling);
        });
    }
    setInterval(poserExports, 1200);

    function majSourceGL() {
        var hote = $('#v3-ligne-monday');
        if (!hote) return;
        var el = $('#v3-source-gl');
        if (!el) { el = document.createElement('small'); el.id = 'v3-source-gl'; el.className = 'v3-source-gl'; hote.parentNode.insertBefore(el, hote.nextSibling); }
        var st = etat() || {}, t = [];
        if ((st.grandLivre || []).length) t.push('Règlements : votre grand livre déposé');
        else if (BILAN.gl && GL_INFO) {
            var j = String(GL_INFO.arrete || '').split('-').reverse().join('/');
            t.push('Règlements : grand livre arrêté au ' + j + (PL_DIRECT ? ', mis à jour par Pennylane en direct le ' + String(PL_DIRECT.releve).split('-').reverse().join('/') : ''));
        }
        if (EDOF && EDOF.periodes.length) t.push('CPF : EDOF fait foi (factures émises du '
            + EDOF.periodes[0][0].split('-').reverse().join('/') + ' au ' + EDOF.periodes[EDOF.periodes.length - 1][1].split('-').reverse().join('/') + ')');
        if (BILAN.sellsyEcartees.length) t.push(BILAN.sellsyEcartees.length + ' ligne(s) Sellsy écartée(s) : montant négatif ou aberrant');
        el.textContent = t.join(' · ');
        el.title = BILAN.sellsyEcartees.slice(0, 30).map(function (e) { return (e.numero || '?') + ' : ' + Math.round(e.montant).toLocaleString('fr-FR') + ' €'; }).join('\n');
    }

    // ══════════════════════════════════════════════
    //  Période du tableau de bord : les mêmes noms que dans Pilotage
    // ══════════════════════════════════════════════
    var PERIODES = [['exercice', 'Exercice courant'], ['exercice-1', 'Exercice précédent'], ['mois', 'Mois en cours'],
                    ['mois-1', 'Mois dernier'], ['trimestre', 'Trimestre en cours'], ['annee', 'Année en cours'],
                    ['annee-1', 'Année dernière'], ['douze', 'Douze derniers mois']];
    function bornesPeriode(k, ref) {
        var a = ref.getFullYear(), m = ref.getMonth(), cle = function (y, mo) { var d = new Date(y, mo, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
        var ex = m >= 6 ? a : a - 1;   // l'exercice court du 1er juillet au 30 juin
        switch (k) {
            case 'exercice': return [cle(ex, 6), cle(ex + 1, 5)];
            case 'exercice-1': return [cle(ex - 1, 6), cle(ex, 5)];
            case 'mois': return [cle(a, m), cle(a, m)];
            case 'mois-1': return [cle(a, m - 1), cle(a, m - 1)];
            case 'trimestre': { var t = Math.floor(m / 3) * 3; return [cle(a, t), cle(a, t + 2)]; }
            case 'annee': return [cle(a, 0), cle(a, 11)];
            case 'annee-1': return [cle(a - 1, 0), cle(a - 1, 11)];
            default: return [cle(a, m - 11), cle(a, m)];
        }
    }
    function appliquerMois(de, a, quoi) {
        var st = etat();
        if (!st || !st.filtres) return false;
        var voulus = (st.moisDispo || []).filter(function (mk) { return mk >= de && mk <= a; });
        if (!voulus.length) { dire('Aucune facture sur cette période (' + quoi + ').', 'info', 4000); return false; }
        // Le dernier mois est coché par un vrai clic : c'est lui qui relance l'affichage.
        var dernier = voulus[voulus.length - 1];
        st.filtres.mois = new Set(voulus.slice(0, -1));
        var bouton = document.querySelector('#dd-periode .date-month-btn[data-month="' + dernier + '"]');
        if (bouton) bouton.click();
        return true;
    }
    function choisirPeriode(k) {
        var st = etat();
        if (!st || !st.filtres) return;
        if (k === 'tout') { var t = $('#dd-periode [data-action="tous"]'); if (t) t.click(); return; }
        var ref = (st.filtres.dateRef && R.parseDate(st.filtres.dateRef)) || new Date();
        var b = bornesPeriode(k, ref), lib = PERIODES.filter(function (p) { return p[0] === k; })[0];
        appliquerMois(b[0], b[1], lib ? lib[1] : k);
    }
    /**
     * Le filtre « Période » est le même que celui du Pilotage : une liste
     * déroulante avec les mêmes choix, et deux dates pour « Date personnalisée ».
     * L'ancien déroulé à pastilles de mois reste dans la page, masqué : c'est
     * lui qui applique le choix.
     */
    function brancherPeriode() {
        var boite = $('#dd-periode');
        if (!boite || $('#v3-periode')) return;
        boite.style.display = 'none';
        var hote = document.createElement('span');
        hote.className = 'v3-periode';
        hote.innerHTML = '<select id="v3-periode" aria-label="Période"><option value="tout">Toute la période</option>'
            + PERIODES.map(function (p) { return '<option value="' + p[0] + '">' + p[1] + '</option>'; }).join('')
            + '<option value="libre">Date personnalisée</option></select>'
            + '<span id="v3-periode-dates" hidden><input type="date" id="v3-periode-du" aria-label="Du"> '
            + '<input type="date" id="v3-periode-au" aria-label="Au"></span>';
        boite.parentNode.insertBefore(hote, boite);
        var sel = $('#v3-periode'), dates = $('#v3-periode-dates'), du = $('#v3-periode-du'), au = $('#v3-periode-au');
        sel.addEventListener('change', function () {
            dates.hidden = sel.value !== 'libre';
            if (sel.value !== 'libre') choisirPeriode(sel.value);
            else if (du.value && au.value) libre();
        });
        function libre() {
            if (!du.value || !au.value) return;
            var a = du.value <= au.value ? [du.value, au.value] : [au.value, du.value];
            appliquerMois(a[0].slice(0, 7), a[1].slice(0, 7), 'du ' + a[0].split('-').reverse().join('/') + ' au ' + a[1].split('-').reverse().join('/'));
        }
        du.addEventListener('change', libre); au.addEventListener('change', libre);
        var aide = boite.parentNode.querySelector('.aide-ligne');
        if (aide) aide.textContent = 'Les mêmes choix que dans le Pilotage. Les factures sont retenues d’après le mois de leur échéance.';
        // « Réinitialiser » ou une pastille retirée ailleurs : la liste suit.
        setInterval(function () {
            var st = etat();
            if (st && st.filtres && !st.filtres.mois && sel.value !== 'tout' && document.activeElement !== sel) { sel.value = 'tout'; dates.hidden = true; }
        }, 1500);
    }

    // ══════════════════════════════════════════════
    //  Démarrage
    // ══════════════════════════════════════════════
    /**
     * À la deuxième visite, l'application retrouve ses données mais s'arrête
     * sur l'écran d'accueil, derrière un bouton « Reprendre les données
     * enregistrées ». La version 3 l'ouvre directement : on vient pour lire
     * les chiffres, pas pour confirmer qu'on veut les voir.
     */
    function reprendreSiPossible() {
        var vus = 0, essais = 0;
        var t = setInterval(function () {
            essais++;
            var accueil = $('#welcome-screen'), bouton = $('#btn-open-saved');
            var surAccueil = accueil && accueil.classList.contains('active');
            if (!surAccueil) { vus = 0; if ($('#app-screen.active') || essais > 60) clearInterval(t); return; }
            if (bouton && !bouton.hidden) vus++; else vus = 0;
            if (vus >= 3) { clearInterval(t); bouton.click(); }
            else if (essais > 60) clearInterval(t);
        }, 500);
    }

    async function demarrer() {
        try { DATES = (await S.get(CLE_DATES, {})) || {}; } catch (e) { DATES = {}; }
        await preparer();
        // Les règles modifiées à la main se reposent avant le premier calcul.
        try { if (G.LioraV3Regles) await G.LioraV3Regles.pret; } catch (e) { /* règles d'origine */ }
        try { await chargerComplements(); brancherComplements(); } catch (e) { /* la page s'ouvre sans ces compléments */ }
        await lancerApplication();
        if (G.LioraV3Regles) G.LioraV3Regles.brancher();
        reprendreSiPossible();
        suivreOnglets();
        suivreAide();
        brancherMonday();
        brancherPeriode();
        brancherEdof();
        brancherEdofOperationnel();
        attendreEtChargerGoCardless();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer);
    else demarrer();
})(window);
