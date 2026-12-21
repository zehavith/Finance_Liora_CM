/* ==========================================================
   Liora — Suivi Recouvrement, version 3
   filiz.js — Contrôle Filiz : chaque facture Filiz (FCT-FILIZ-…),
              relue dans Pennylane, rapprochée de Monday.

   « ajoute moi ici un controle filiz comme celui de sellsy » et
   « je veux que tu puisse controler directement depuis pennylane
     (chaque fact filiz est direct recup sur pennylane) », 18/12/2026.

   Source : donnees/filiz.json, relevé Pennylane publié avec la page
   (outils/extraire-filiz.py). Le contrôle dit, pour chaque facture :
     - si elle est suivie dans Monday, et où ;
     - si Pennylane et Monday sont d'accord sur son paiement.
   ========================================================== */

(function (global) {
    'use strict';

    // ui.js se charge après ce fichier : LioraUI est lu au moment de servir.
    let U = global.LioraUI;
    const $ = (s, r) => (r || document).querySelector(s);
    const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
    const etat = {
        lignes: [],          // factures Filiz du relevé Pennylane
        avoirsSeulsLignes: [], nbAvoirs: 0,
        releve: null,        // date du relevé
        vue: 'absentes',
        type: 'tous',
        tri: { key: 'dateFacture', sens: 'desc' },
        page: 1,
        charge: false,
        erreur: null,
    };
    const PAR_PAGE = 100;

    // ──────────────────────────────────────────────
    //  Lecture du relevé Pennylane des factures Filiz
    // ──────────────────────────────────────────────

    const cle = s => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');

    /** Statut Pennylane ramené à cinq familles. */
    function familleStatut(st) {
        if (st === 'paid') return 'payee';
        if (st === 'cancelled') return 'annulee';
        if (st === 'archived') return 'archivee';
        if (st === 'draft') return 'non-emise';
        return 'a-payer';          // late, upcoming, partially_paid, incomplete
    }
    const LIB_FAMILLE = { payee: 'Payée', 'a-payer': 'À payer', annulee: 'Annulée', archivee: 'Archivée', 'non-emise': 'Brouillon' };
    const ETATS_PL = { avoir: 'Avoir', paid: 'Payée', late: 'En retard', upcoming: 'À échoir', partially_paid: 'Partiellement payée', cancelled: 'Annulée', archived: 'Archivée', incomplete: 'Incomplète', draft: 'Brouillon' };

    const ajouterJours = (iso, n) => { if (!iso) return null; const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

    /** Une ligne par facture FCT-FILIZ du relevé (donnees/filiz.json). */
    function lireReleve(j) {
        const aujourd = new Date().toISOString().slice(0, 10);
        return Object.entries((j && j.factures) || {}).map(([numero, x]) => {
            const type = x.opco ? 'OPCO' : 'Entreprise';
            // Règles de retard : entreprise = date de facture + 30 j ; OPCO = échéance Pennylane.
            const limite = type === 'Entreprise' ? ajouterJours(x.date, 30) : (x.echeance || ajouterJours(x.date, 60));
            // Une facture annulée par un avoir Filiz est annulée, même si Pennylane la dit payée (lettrée avec l'avoir) ou en retard.
            const famille = x.avoir ? 'annulee' : familleStatut(x.st);
            return {
                numero, cle: cle(numero), type, payeur: x.client || '',
                statut: x.st, famille,
                montant: x.montant == null ? null : +x.montant,
                reste: x.reste == null ? null : +x.reste,
                dateFacture: x.date || null, limite,
                enRetard: famille === 'a-payer' && !!limite && limite < aujourd,
                avoir: x.avoir || null, lien: x.lien || null,
            };
        });
    }

    // ──────────────────────────────────────────────
    //  Rapprochement
    // ──────────────────────────────────────────────

    function facturesMonday() {
        const st = global.__recouvrement;
        if (!st) return [];
        return (st.brutes && st.brutes.length ? st.brutes : st.factures) || [];
    }

    function rapprocher() {
        const index = new Map();
        for (const f of facturesMonday()) {
            if (!f || !f.numero || f.groupeTechnique || f.role === 'sellsy') continue;
            const k = cle(f.numero);
            const deja = index.get(k);
            // Une facture présente à la fois dans un tableau suivi et dans les payées : les payées l'emportent.
            if (!deja || (estPayeeMonday(f) && !estPayeeMonday(deja))) index.set(k, f);
        }
        return etat.lignes.map(l => {
            const m = index.get(l.cle) || null;
            const r = Object.assign({}, l, {
                monday: m ? (String(m.board || '').replace(/\s*-\s*/, ' – ') + (m.groupe ? ' › ' + m.groupe : '')) : null,
                mondayPayee: m ? estPayeeMonday(m) : null,
            });
            // À suivre dans Monday : ce qui reste à payer. Les payées anciennes n'y sont pas toutes, c'est normal.
            r.absente = l.famille === 'a-payer' && !m;
            // Comme au contrôle Sellsy : toute facture émise, payée ou non, que Monday ne connaît pas.
            r.absenteToutes = !m && (l.famille === 'payee' || l.famille === 'a-payer');
            r.justif = r.absenteToutes ? motifJustifie(l) : null;
            r.ecartPlPayee = !!m && l.famille === 'payee' && !r.mondayPayee;
            r.ecartMondayPayee = !!m && r.mondayPayee && l.famille === 'a-payer';
            r.ecartAnnulee = !!m && !r.mondayPayee && (l.famille === 'annulee' || l.famille === 'archivee');
            return r;
        });
    }
    // Mêmes justifications qu'au contrôle Sellsy : montant ou reste dû nul ou
    // symbolique, frais d'alternance de 450 € (non suivis dans Monday).
    function motifJustifie(l) {
        if (l.montant != null && Math.abs(l.montant) <= 1) return 'montant nul ou symbolique';
        if (Math.abs((l.montant || 0) - 450) < 0.01) return 'frais d’alternance de 450 € — non suivis dans Monday';
        if (l.famille === 'a-payer' && l.reste != null && l.reste <= 1) return 'reste dû nul ou symbolique';
        return null;
    }
    function estPayeeMonday(f) {
        return !!(f.paye || f.role === 'payees' || /^\s*0\.1\b/.test(String(f.board || '')));
    }

    // ──────────────────────────────────────────────
    //  Rendu
    // ──────────────────────────────────────────────

    const VUES = {
        absentes: { lib: 'Absentes de Monday', f: r => r.absente,
            aide: 'Factures Filiz encore à payer dans Pennylane que Monday ne connaît pas : personne ne les relance.' },
        plPayee: { lib: 'Payées Pennylane, pas Monday', f: r => r.ecartPlPayee,
            aide: 'Pennylane les dit payées, Monday les garde dans un tableau des non payées : à passer dans les payées.' },
        mondayPayee: { lib: 'Payées Monday, pas Pennylane', f: r => r.ecartMondayPayee,
            aide: 'Monday les range dans les payées, Pennylane attend encore le paiement : règlement non lettré, ou déplacement à tort.' },
        avoirs: { lib: 'Factures annulées', f: r => r.famille === 'annulee',
            aide: 'Factures annulées par un avoir Filiz (AV-FILIZ-…) ou annulées dans Pennylane. Pennylane ne relie pas l’avoir à sa facture : le rapprochement se fait sur le numéro cité dans l’avoir, sinon sur le même client et le même montant. Les rapprochements « à confirmer » ont le même montant mais un nom de client différent.' },
        annulees: { lib: 'Annulées Pennylane, suivies Monday', f: r => r.ecartAnnulee,
            aide: 'Annulées ou archivées dans Pennylane, mais encore dans un tableau des non payées de Monday.' },
        retard: { lib: 'En retard', f: r => r.enRetard,
            aide: 'À payer et en retard : entreprise = date de facture + 30 jours ; OPCO = échéance Pennylane.' },
        absPayee: { lib: 'Absentes — Payée', f: r => r.absenteToutes && !r.justif && r.famille === 'payee',
            aide: 'Factures Filiz payées dans Pennylane que Monday ne connaît pas. Rien à encaisser : seulement un trou dans le suivi.' },
        absImpayee: { lib: 'Absentes — Impayée', f: r => r.absenteToutes && !r.justif && r.famille === 'a-payer',
            aide: 'Factures Filiz encore à payer dans Pennylane que Monday ne connaît pas, hors absences justifiées : personne ne les relance.' },
        absJustif: { lib: 'Absentes — Justifié', f: r => r.absenteToutes && !!r.justif,
            aide: 'Absentes de Monday pour une raison connue : montant ou reste dû nul ou symbolique, frais d’alternance de 450 €.' },
        avoirsSeuls: { lib: 'Avoirs — non rapprochés', f: r => r.avoirSeul, avoirs: true,
            aide: 'Avoirs Filiz (AV-FILIZ-…) qu’aucune facture Filiz ne vient compléter : ni le numéro cité, ni le même client au même montant.' },
        toutes: { lib: 'Toutes', f: () => true, aide: 'Toutes les factures Filiz relues dans Pennylane depuis le 1er janvier 2024.' },
    };

    function tuile(o) {
        return `<div class="recup-card${o.vue ? ' kpi-cliquable' : ''}"${o.vue ? ` data-filiz-vue="${o.vue}" role="button" tabindex="0"` : ''}>
            <span class="recup-bar" style="background:${o.couleur}"></span>
            <span class="recup-taux">${o.valeur}</span>
            <span class="recup-label">${U.escapeHtml(o.label)}</span>
            <span class="recup-value">${o.detail}</span>
            <span class="recup-sub">${U.escapeHtml(o.sub)}</span>
        </div>`;
    }
    const somme = (L, k) => L.reduce((s, r) => s + (+r[k] || 0), 0);

    function rendre() {
        U = global.LioraUI;
        const vide = $('#filiz-vide'), contenu = $('#filiz-contenu');
        if (!vide || !contenu) return;
        const a = etat.lignes.length > 0;
        vide.hidden = a; contenu.hidden = !a;
        if (!a) { vide.querySelector('p') && (vide.querySelector('p').textContent = etat.erreur || 'Relevé Pennylane des factures Filiz en cours de chargement…'); return; }
        const badge = $('#filiz-badge');
        if (badge) badge.textContent = 'Pennylane · relevé du ' + U.dateFR(new Date(etat.releve)) + ' · ' + U.nombre(etat.lignes.length) + ' factures';

        const tout = rapprocher();
        const T = etat.type === 'tous' ? tout : tout.filter(r => r.type === etat.type);
        const ap = T.filter(r => r.famille === 'a-payer');
        const abs = T.filter(r => r.absente);
        const ret = T.filter(r => r.enRetard);
        const av = T.filter(r => r.famille === 'annulee');
        const pp = T.filter(r => r.ecartPlPayee), mp = T.filter(r => r.ecartMondayPayee), an = T.filter(r => r.ecartAnnulee);
        const absT = T.filter(r => r.absenteToutes);
        const aP = T.filter(VUES.absPayee.f), aI = T.filter(VUES.absImpayee.f), aJ = T.filter(VUES.absJustif.f);
        const avS = etat.avoirsSeulsLignes.filter(r => etat.type === 'tous' || r.typeClient === etat.type);
        const opco = T.filter(r => r.type === 'OPCO').length, ent = T.filter(r => r.type === 'Entreprise').length;
        const couv = ap.length ? (ap.length - abs.length) / ap.length * 100 : null;

        $('#filiz-kpi').innerHTML = [
            tuile({ couleur: U.couleurs.indigo, valeur: U.nombre(T.length), label: 'Factures Filiz dans Pennylane',
                detail: U.euros(somme(T, 'montant')) + ' facturés', sub: `${U.nombre(opco)} à l’OPCO · ${U.nombre(ent)} à l’entreprise`, vue: 'toutes' }),
            tuile({ couleur: U.couleurs.retard, valeur: U.nombre(ap.length), label: 'Encore à payer',
                detail: U.euros(somme(ap, 'reste')) + ' restant dus', sub: `${U.nombre(ret.length)} en retard · ${U.euros(somme(ret, 'reste'))}`, vue: 'retard' }),
            tuile({ couleur: U.couleurs.paye, valeur: U.pourcent(couv, 1), label: 'À payer suivies dans Monday',
                detail: `${U.nombre(ap.length - abs.length)} sur ${U.nombre(ap.length)}`, sub: `${U.nombre(abs.length)} absentes · ${U.euros(somme(abs, 'reste'))}`, vue: 'absentes' }),
            tuile({ couleur: U.couleurs.payeRetard, valeur: U.nombre(pp.length + mp.length), label: 'Paiement : Pennylane ≠ Monday',
                detail: `${U.nombre(pp.length)} payées Pennylane · ${U.nombre(mp.length)} payées Monday`, sub: 'l’un dit payée, l’autre non', vue: pp.length >= mp.length ? 'plPayee' : 'mondayPayee' }),
            tuile({ couleur: U.couleurs.inconnu, valeur: U.nombre(av.length), label: 'Factures annulées',
                detail: U.euros(somme(av, 'montant')) + ' facturés', sub: `${U.nombre(av.filter(r => r.avoir).length)} par un avoir Filiz`, vue: 'avoirs' }),
            tuile({ couleur: U.couleurs.accent, valeur: U.nombre(an.length), label: 'Annulées encore suivies',
                detail: U.euros(somme(an, 'montant')) + ' facturés', sub: 'annulées ou archivées dans Pennylane', vue: 'annulees' }),
        ].join('');
        // Les quatre vignettes du contrôle Sellsy, appliquées à Filiz.
        const pc = n => U.pourcent(absT.length ? n / absT.length * 100 : null, 0) + ' des absentes';
        const motifs = new Map(); aJ.forEach(r => motifs.set(r.justif, (motifs.get(r.justif) || 0) + 1));
        const zAbs = $('#filiz-absentes');
        if (zAbs) {
            zAbs.innerHTML = [
                tuile({ couleur: U.couleurs.paye, valeur: U.nombre(aP.length), label: 'Absentes — Payée',
                    detail: U.euros(somme(aP, 'montant')) + ' facturés', sub: pc(aP.length), vue: 'absPayee' }),
                tuile({ couleur: U.couleurs.retard, valeur: U.nombre(aI.length), label: 'Absentes — Impayée',
                    detail: U.euros(somme(aI, 'montant')) + ' facturés', sub: pc(aI.length) + ' · ' + U.euros(somme(aI, 'reste')) + ' à encaisser', vue: 'absImpayee' }),
                tuile({ couleur: U.couleurs.inconnu, valeur: U.nombre(aJ.length), label: 'Absentes — Justifié',
                    detail: U.euros(somme(aJ, 'montant')) + ' facturés', sub: pc(aJ.length) + (motifs.size ? ' · ' + [...motifs].map(([m, n]) => U.nombre(n) + ' ' + m).join(' · ') : ''), vue: 'absJustif' }),
                tuile({ couleur: U.couleurs.payeRetard, valeur: U.nombre(avS.length), label: 'Avoirs — non rapprochés',
                    detail: U.euros(Math.abs(somme(avS, 'montant'))) + ' d’avoirs', sub: `${U.pourcent(etat.nbAvoirs ? avS.length / etat.nbAvoirs * 100 : null, 0)} des ${U.nombre(etat.nbAvoirs)} avoirs Filiz · aucune facture d’origine trouvée`, vue: 'avoirsSeuls' }),
            ].join('');
        }
        $$('#filiz-kpi [data-filiz-vue], #filiz-absentes [data-filiz-vue]').forEach(el => el.addEventListener('click', () => { etat.vue = el.dataset.filizVue; etat.page = 1; rendre(); }));

        // Répartition par statut Pennylane et présence dans Monday
        let h = '<table class="data-table"><thead><tr><th>Statut Pennylane</th><th class="ta-r">Factures</th><th class="ta-r">Dans Monday</th><th class="ta-r">Absentes</th><th class="ta-r">Montant</th><th class="ta-r">Reste dû</th></tr></thead><tbody>';
        for (const st of ['late', 'upcoming', 'partially_paid', 'incomplete', 'paid', 'cancelled', 'archived', 'draft']) {
            const L = T.filter(r => r.statut === st); if (!L.length) continue;
            const dans = L.filter(r => r.monday).length;
            h += `<tr><td>${ETATS_PL[st]}</td><td class="ta-r">${U.nombre(L.length)}</td><td class="ta-r">${U.nombre(dans)}</td><td class="ta-r">${U.nombre(L.length - dans)}</td><td class="ta-r">${U.euros(somme(L, 'montant'))}</td><td class="ta-r">${U.euros(somme(L, 'reste'))}</td></tr>`;
        }
        $('#filiz-repartition').innerHTML = h + '</tbody></table>';

        $('#filiz-notes').innerHTML = `Pennylane : relevé du ${U.dateFR(new Date(etat.releve))}, factures FCT-FILIZ émises depuis le 1er janvier 2024, actualisé chaque jour. `
            + 'OPCO ou entreprise : d’après le client facturé dans Pennylane. Monday : le dépôt du jour. '
            + 'Une facture est rapprochée sur son numéro, ponctuation et casse ignorées. '
            + (etat.avoirsSeuls ? `${U.nombre(etat.avoirsSeuls)} avoirs Filiz ne correspondent à aucune facture Filiz (client ou montant différents, ou facture hors Filiz).` : '');

        // Boutons de vue et de type
        $$('#seg-filiz-vue .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.vue === etat.vue));
        $$('#seg-filiz-type .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.type === etat.type));
        const V = VUES[etat.vue] || VUES.absentes;
        const lot = trier(V.avoirs ? avS : T.filter(V.f));
        etat.lot = lot;
        $('#filiz-titre-table').textContent = V.lib + ' — ' + U.nombre(lot.length) + ' factures · ' + U.euros(somme(lot, 'montant'));
        $('#filiz-aide-table').textContent = V.aide;

        const cols = [
            { key: 'numero', label: 'Facture' },
            { key: 'type', label: 'Facturée à' },
            { key: 'payeur', label: 'OPCO / entreprise' },
            { key: 'dateFacture', label: 'Date facture', format: v => v ? U.dateFR(new Date(v)) : '—' },
            { key: 'limite', label: 'Échéance', format: (v, r) => v ? U.dateFR(new Date(v)) + (r.enRetard ? ' <span class="pill pill-danger">retard</span>' : '') : '—' },
            { key: 'montant', label: 'Montant', align: 'right', format: v => U.euros(v, true) },
            { key: 'reste', label: 'Reste dû', align: 'right', format: v => U.euros(v, true) },
            { key: 'statut', label: 'Pennylane', format: v => U.escapeHtml(ETATS_PL[v] || v || '—') },
            { key: 'avoir', label: 'N° d’avoir', format: (v, r) => v ? U.escapeHtml(v) + (r.lien && /confirmer/.test(r.lien) ? ' <span class="pill pill-warn">à confirmer</span>' : '') : '—' },
            { key: 'monday', label: 'Monday', format: v => v ? U.escapeHtml(v) : '<span class="pill pill-danger">absente</span>' },
        ];
        const debut = (etat.page - 1) * PAR_PAGE;
        const page = lot.slice(debut, debut + PAR_PAGE);
        const zone = $('#filiz-table');
        zone.innerHTML = U.table(cols, page, { tri: etat.tri, onSort: k => { etat.tri = { key: k, sens: etat.tri.key === k && etat.tri.sens === 'desc' ? 'asc' : 'desc' }; etat.page = 1; rendre(); },
            vide: 'Aucune facture dans cette vue.' });
        U.bindTable(zone, page, { onSort: k => { etat.tri = { key: k, sens: etat.tri.key === k && etat.tri.sens === 'desc' ? 'asc' : 'desc' }; etat.page = 1; rendre(); } });
        const nbPages = Math.max(1, Math.ceil(lot.length / PAR_PAGE));
        $('#filiz-pagination').innerHTML = nbPages > 1
            ? `<button class="btn btn-ghost btn-sm" data-p="-1"${etat.page <= 1 ? ' disabled' : ''}>‹ Précédentes</button> <span>Page ${etat.page} sur ${nbPages}</span> <button class="btn btn-ghost btn-sm" data-p="1"${etat.page >= nbPages ? ' disabled' : ''}>Suivantes ›</button>`
            : '';
        $$('#filiz-pagination [data-p]').forEach(b => b.addEventListener('click', () => { etat.page += +b.dataset.p; rendre(); }));
    }

    function trier(L) {
        const { key, sens } = etat.tri, k = sens === 'asc' ? 1 : -1;
        return L.slice().sort((a, b) => {
            const x = a[key], y = b[key];
            if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
            return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'fr')) * k;
        });
    }

    function exporter() {
        U = global.LioraUI;
        if (!global.XLSX || !etat.lot) return;
        const V = VUES[etat.vue] || VUES.absentes;
        const lignes = etat.lot.map(r => ({
            'Facture': r.numero, 'Facturée à': r.type, 'OPCO / entreprise': r.payeur,
            'Date facture': r.dateFacture || '', 'Échéance': r.limite || '', 'En retard': r.enRetard ? 'oui' : '',
            'Montant': r.montant, 'Reste dû': r.reste, 'Pennylane': ETATS_PL[r.statut] || r.statut,
            'N° d’avoir': r.avoir || '', 'Rapprochement avoir': r.lien || '',
            'Monday': r.monday || 'absente', 'Payée dans Monday': r.mondayPayee == null ? '' : (r.mondayPayee ? 'oui' : 'non'),
        }));
        const wb = global.XLSX.utils.book_new();
        global.XLSX.utils.book_append_sheet(wb, global.XLSX.utils.json_to_sheet(lignes), V.lib.slice(0, 31));
        global.XLSX.writeFile(wb, 'controle-filiz-' + etat.vue + '.xlsx');
    }

    // ──────────────────────────────────────────────
    //  Démarrage
    // ──────────────────────────────────────────────

    async function ouvrir() {
        if (!etat.charge) {
            etat.charge = true;
            try {
                const r = await fetch('donnees/filiz.json', { cache: 'no-store' });
                if (!r.ok) throw new Error('HTTP ' + r.status);
                const j = await r.json();
                etat.lignes = lireReleve(j);
                etat.releve = j.releve;
                etat.avoirsSeuls = Object.values(j.avoirs || {}).filter(a => !a.facture).length;
                etat.nbAvoirs = Object.keys(j.avoirs || {}).length;
                // OPCO ou entreprise : d'après les factures Filiz du même client.
                const clientsOpco = new Set(Object.values(j.factures || {}).filter(x => x.opco).map(x => cle(x.client)));
                // Un avoir seul se lit comme une ligne de la table : numéro, client, date, montant.
                etat.avoirsSeulsLignes = Object.entries(j.avoirs || {}).filter(([, a]) => !a.facture).map(([n, a]) => ({
                    numero: n, cle: cle(n), type: 'Avoir', typeClient: clientsOpco.has(cle(a.client)) ? 'OPCO' : 'Entreprise',
                    payeur: a.client || '', dateFacture: a.date || null, limite: null,
                    montant: a.montant == null ? null : +a.montant, reste: null, statut: 'avoir', famille: 'avoir',
                    avoir: n, lien: null, monday: 'avoir sans facture Filiz', mondayPayee: null, avoirSeul: true,
                }));
            } catch (e) {
                etat.erreur = 'Le relevé Pennylane des factures Filiz n’est pas disponible (' + (e && e.message || e) + ').';
                etat.charge = false;
            }
        }
        rendre();
    }

    function brancher() {
        const be = document.getElementById('btn-filiz-export');
        if (be) be.addEventListener('click', exporter);
        $$('#seg-filiz-vue .seg-btn').forEach(b => b.addEventListener('click', () => { etat.vue = b.dataset.vue; etat.page = 1; rendre(); }));
        $$('#seg-filiz-type .seg-btn').forEach(b => b.addEventListener('click', () => { etat.type = b.dataset.type; etat.page = 1; rendre(); }));
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', brancher);
    else brancher();

    global.LioraFiliz = { ouvrir, rendre: () => { ouvrir(); }, _rapprocher: rapprocher, _lireReleve: lireReleve };
})(window);
