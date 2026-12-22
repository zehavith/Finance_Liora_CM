/* ============================
   Suivi Cash Liora — couche plateforme
   La même appli tourne de deux façons :
     · fichier local (double-clic sur index.html, hors-ligne)
     · artefact claude.ai (connecteur Pennylane, IA intégrée, stockage durable,
       téléchargements confirmés par la plateforme)
   Tout ce qui dépend de l'environnement passe par window.LioraPlatform.
   ============================ */

(function () {
    'use strict';

    const inArtifact = !!(window.claude && typeof window.claude.use === 'function');
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // ── Capacités claude.ai (null = indisponible dans cette vue) ──
    const _caps = {};
    function use(name) {
        if (!inArtifact) return Promise.resolve(null);
        if (!_caps[name]) {
            _caps[name] = Promise.resolve()
                .then(() => window.claude.use(name))
                .catch(() => null);
        }
        return _caps[name];
    }
    // Même chose, mais sans attendre indéfiniment (use() peut mettre > 60 s à répondre null)
    function useWithin(name, ms) {
        return Promise.race([use(name), sleep(ms).then(() => null)]);
    }

    // ══════════════════════════════════════════════
    //  STOCKAGE CLÉ/VALEUR
    //  · local  : IndexedDB (repli en mémoire si le navigateur la refuse)
    //  · durable: base de l'artefact, espace privé de la personne connectée
    //             (règles apprises, réglages) — survit à un changement de poste
    // ══════════════════════════════════════════════

    const IDB_NAME = 'liora_cashflow';
    const IDB_STORE = 'kv';
    const IDB_VERSION = 1;
    const _mem = new Map();
    let _idbBroken = false;

    function openDB() {
        return new Promise((resolve, reject) => {
            let req;
            try { req = indexedDB.open(IDB_NAME, IDB_VERSION); } catch (e) { reject(e); return; }
            req.onupgradeneeded = () => { req.result.createObjectStore(IDB_STORE); };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
            req.onblocked = () => reject(new Error('IndexedDB bloquée'));
        });
    }
    function idbRun(mode, fn) {
        return openDB().then(db => new Promise((resolve, reject) => {
            let out;
            const tx = db.transaction(IDB_STORE, mode);
            const req = fn(tx.objectStore(IDB_STORE));
            if (req) req.onsuccess = () => { out = req.result; };
            tx.oncomplete = () => { db.close(); resolve(out); };
            tx.onerror = () => { db.close(); reject(tx.error); };
            tx.onabort = () => { db.close(); reject(tx.error || new Error('Transaction annulée')); };
        }));
    }
    async function localGet(key) {
        if (!_idbBroken) {
            try { return await idbRun('readonly', s => s.get(key)); }
            catch (e) { _idbBroken = true; console.warn('[Liora] IndexedDB indisponible, repli en mémoire :', e && e.message); }
        }
        return _mem.get(key);
    }
    async function localSet(key, value) {
        _mem.set(key, value);
        if (!_idbBroken) {
            try { await idbRun('readwrite', s => { s.put(value, key); }); return true; }
            catch (e) { _idbBroken = true; console.warn('[Liora] IndexedDB indisponible, repli en mémoire :', e && e.message); }
        }
        return true;
    }
    async function localDelete(key) {
        _mem.delete(key);
        if (!_idbBroken) {
            try { await idbRun('readwrite', s => { s.delete(key); }); }
            catch (e) { _idbBroken = true; }
        }
    }

    // ── Synchronisation durable (artefact uniquement) ──
    // Une clé = un document d'en-tête { t, n, s? } + n documents de morceaux { s }.
    // « t » est l'horodatage de la dernière modification faite par la personne :
    // le plus récent l'emporte. Rien n'est jamais poussé au chargement sans qu'une
    // lecture confirmée ait répondu, et les valeurs par défaut (t = 0) ne partent jamais.
    const CLOUD_KEYS = new Set([
        'liora_learned_categories',
        'liora_b2b_registry_v3',
        'liora_b2b_apply_personal',
        'liora_auto_b2b_import',
        'liora_fixed_var_overrides',
        'liora_cash_balance',
        'liora_page_size',
        'liora_pl_settings',
        'liora_ai_settings',
    ]);
    const META_KEY = 'liora_cloud_meta';
    const CHUNK = 80000; // caractères par document (limite plateforme : 256 Kio sérialisés)
    let _localT = {};
    let _cloud = null;            // { db, base }
    let _cloudState = inArtifact ? 'pending' : 'off'; // pending | on | off
    const _confirmed = new Set(); // clés dont l'état distant a été lu avec certitude
    const _pending = new Map();   // clé → dernière valeur à pousser
    const _running = new Set();
    const _changeListeners = [];
    let _cloudReadyResolve;
    const _cloudReady = new Promise(r => { _cloudReadyResolve = r; });
    let _lastCloudError = '';

    function docFor(key, part) {
        return _cloud.db.doc(_cloud.base + '/' + key + (part === undefined ? '' : '.p' + part));
    }
    async function readRemote(key) {
        const snap = await docFor(key).get();
        const fromCache = !!(snap.metadata && snap.metadata.fromCache);
        if (!snap.exists) return { exists: false, fromCache };
        const head = snap.data() || {};
        return { exists: true, fromCache, t: Number(head.t) || 0, n: Number(head.n) || 0, s: head.s, deleted: !!head.d };
    }
    async function readRemoteValue(key, head) {
        if (head.deleted) return undefined;
        let json = head.s || '';
        for (let i = 0; i < head.n; i++) {
            const p = await docFor(key, i).get();
            if (!p.exists) throw new Error('Morceau manquant');
            json += (p.data() || {}).s || '';
        }
        return json ? JSON.parse(json) : undefined;
    }
    async function writeRemote(key, value, t) {
        const deleted = value === undefined;
        const json = deleted ? '' : JSON.stringify(value);
        let prevN = 0;
        try { const prev = await readRemote(key); if (prev.exists) prevN = prev.n; } catch (e) { /* on écrit quand même */ }
        if (json.length <= CHUNK) {
            await docFor(key).set({ t, n: 0, s: json, d: deleted });
            for (let i = 0; i < prevN; i++) { try { await docFor(key, i).delete(); } catch (e) { /* reste inoffensif */ } }
            return;
        }
        const n = Math.ceil(json.length / CHUNK);
        for (let i = 0; i < n; i++) await docFor(key, i).set({ s: json.slice(i * CHUNK, (i + 1) * CHUNK) });
        await docFor(key).set({ t, n, s: '', d: false });
        for (let i = n; i < prevN; i++) { try { await docFor(key, i).delete(); } catch (e) { /* idem */ } }
    }
    function schedulePush(key) {
        if (_cloudState !== 'on' || _running.has(key)) return;
        _running.add(key);
        (async () => {
            await sleep(900); // regroupe une rafale de modifications en une écriture
            while (_pending.has(key)) {
                const { value, t } = _pending.get(key);
                _pending.delete(key);
                try {
                    await writeRemote(key, value, t);
                    _confirmed.add(key);
                    _lastCloudError = '';
                } catch (e) {
                    _lastCloudError = (e && (e.code || e.message)) || 'erreur';
                    console.warn('[Liora] Sauvegarde durable échouée pour', key, _lastCloudError);
                    if (e && (e.code === 'revoked' || e.code === 'not_granted' || e.code === 'quota_exceeded')) {
                        _cloudState = 'off';
                        _pending.clear();
                    }
                    break;
                }
            }
            _running.delete(key);
        })();
    }

    async function initCloud() {
        try { _localT = (await localGet(META_KEY)) || {}; } catch (e) { _localT = {}; }
        if (!inArtifact) { _cloudReadyResolve([]); return; }
        const changed = [];
        try {
            const [db, user] = await Promise.all([use('db'), use('user')]);
            const uid = user ? await user.id() : null;
            if (!db || !uid) { _cloudState = 'off'; _cloudReadyResolve([]); return; }
            _cloud = { db, base: 'data/users/' + uid };
            _cloudState = 'on';
            for (const key of CLOUD_KEYS) {
                try {
                    const head = await readRemote(key);
                    const lt = Number(_localT[key]) || 0;
                    if (head.exists && head.t > lt) {
                        const value = await readRemoteValue(key, head);
                        if (value === undefined) await localDelete(key); else await localSet(key, value);
                        _localT[key] = head.t;
                        changed.push(key);
                        _confirmed.add(key);
                    } else if (!head.fromCache) {
                        _confirmed.add(key);
                        if (lt > 0 && (!head.exists || lt > head.t)) {
                            // modification locale jamais remontée (poste hors-ligne lors de la saisie)
                            _pending.set(key, { value: await localGet(key), t: lt });
                            schedulePush(key);
                        }
                    }
                } catch (e) {
                    _lastCloudError = (e && (e.code || e.message)) || 'erreur';
                    if (e && (e.code === 'revoked' || e.code === 'not_granted')) { _cloudState = 'off'; break; }
                }
            }
            if (changed.length) await localSet(META_KEY, _localT);
        } catch (e) {
            _cloudState = 'off';
            _lastCloudError = (e && (e.code || e.message)) || 'erreur';
        }
        _cloudReadyResolve(changed);
        if (changed.length) _changeListeners.forEach(fn => { try { fn(changed); } catch (e) { /* ignore */ } });
    }

    const kv = {
        get: (key) => localGet(key),
        async set(key, value) {
            await localSet(key, value);
            if (CLOUD_KEYS.has(key)) {
                const t = Date.now();
                _localT[key] = t;
                await localSet(META_KEY, _localT);
                if (_cloudState !== 'off') { _pending.set(key, { value, t }); schedulePush(key); }
            }
            return true;
        },
        async delete(key) {
            await localDelete(key);
            if (CLOUD_KEYS.has(key)) {
                const t = Date.now();
                _localT[key] = t;
                await localSet(META_KEY, _localT);
                if (_cloudState !== 'off') { _pending.set(key, { value: undefined, t }); schedulePush(key); }
            }
        },
        // Résout avec la liste des clés rapatriées, ou null si la base n'a pas répondu à temps
        // (auquel cas onCloudChange préviendra plus tard).
        cloudReady(timeoutMs) {
            let late = false;
            return Promise.race([
                _cloudReady.then(keys => late ? null : keys),
                sleep(timeoutMs).then(() => { late = true; return null; }),
            ]);
        },
        onCloudChange(fn) { _changeListeners.push(fn); },
        status() {
            return { local: _idbBroken ? 'memory' : 'indexeddb', cloud: _cloudState, error: _lastCloudError };
        },
    };

    // ══════════════════════════════════════════════
    //  DIALOGUES (alert / confirm sont refusés dans un artefact)
    // ══════════════════════════════════════════════

    function confirmDialog(message, opts) {
        const o = opts || {};
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'lp-overlay';
            const box = document.createElement('div');
            box.className = 'lp-dialog';
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-modal', 'true');
            const text = document.createElement('p');
            text.className = 'lp-dialog-text';
            text.textContent = message;
            const actions = document.createElement('div');
            actions.className = 'lp-dialog-actions';
            const cancel = document.createElement('button');
            cancel.className = 'btn btn-ghost';
            cancel.textContent = o.cancelLabel || 'Annuler';
            const ok = document.createElement('button');
            ok.className = 'btn ' + (o.danger ? 'btn-danger-solid' : 'btn-primary');
            ok.textContent = o.okLabel || 'Confirmer';
            actions.append(cancel, ok);
            box.append(text, actions);
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            const close = (val) => {
                document.removeEventListener('keydown', onKey, true);
                overlay.remove();
                resolve(val);
            };
            function onKey(e) {
                if (e.key === 'Escape') { e.preventDefault(); close(false); }
            }
            document.addEventListener('keydown', onKey, true);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) close(false); });
            cancel.addEventListener('click', () => close(false));
            ok.addEventListener('click', () => close(true));
            ok.focus();
        });
    }

    // ══════════════════════════════════════════════
    //  TÉLÉCHARGEMENTS
    // ══════════════════════════════════════════════

    // Résout { ok:true } ou { ok:false, message } — ne rejette jamais.
    async function saveFile(filename, data, mime) {
        if (inArtifact) {
            const downloads = await useWithin('downloads', 15000);
            if (!downloads) return { ok: false, message: 'Le téléchargement n\'est pas disponible dans cette vue.' };
            try {
                await downloads.save({ filename, data });
                return { ok: true };
            } catch (e) {
                const code = e && e.code;
                if (code === 'declined') return { ok: false, message: 'Téléchargement annulé.' };
                if (code === 'rate_limited') return { ok: false, message: 'Un téléchargement est déjà en attente — réessaie dans un instant.' };
                if (code === 'host_unavailable') return { ok: false, message: 'Cette application ne peut pas enregistrer de fichier : ouvre l\'artefact dans un navigateur.' };
                if (code === 'too_large') return { ok: false, message: 'Fichier trop volumineux pour être enregistré ici.' };
                return { ok: false, message: 'Téléchargement impossible (' + (code || 'erreur') + ').' };
            }
        }
        try {
            const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            return { ok: true };
        } catch (e) {
            return { ok: false, message: 'Téléchargement impossible : ' + e.message };
        }
    }

    // ── Export PDF : impression du navigateur en local, PDF généré dans un artefact ──
    const _scripts = {};
    function loadScript(src) {
        if (!_scripts[src]) {
            _scripts[src] = new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = src;
                s.onload = resolve;
                s.onerror = () => { delete _scripts[src]; reject(new Error('Chargement impossible : ' + src)); };
                document.head.appendChild(s);
            });
        }
        return _scripts[src];
    }

    // SheetJS (lecture / écriture Excel), chargé à la première utilisation : copie locale hors-ligne,
    // CDN dans l'artefact (le fichier contient des octets de contrôle que la publication refuse).
    function ensureXlsx() {
        if (window.XLSX) return Promise.resolve();
        return loadScript(inArtifact
            ? 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
            : 'vendor/xlsx.full.min.js');
    }

    // Découpe la capture aux frontières de blocs pour éviter de trancher un graphique.
    function pageBreaks(blockBottoms, totalH, pageH) {
        const cuts = [];
        let start = 0;
        while (totalH - start > pageH + 1) {
            const limit = start + pageH;
            let cut = 0;
            for (const b of blockBottoms) { if (b > start + pageH * 0.35 && b <= limit) cut = b; }
            if (!cut) cut = limit;
            cuts.push(cut);
            start = cut;
        }
        cuts.push(totalH);
        return cuts;
    }

    async function buildPdf(el, onProgress) {
        await loadScript('vendor/html2canvas.min.js');
        await loadScript('vendor/jspdf.umd.min.js');
        if (onProgress) onProgress('Capture de la page…');
        const width = el.scrollWidth;
        const height = el.scrollHeight;
        const scale = Math.max(0.6, Math.min(1.5, 12000 / Math.max(height, 1)));
        const canvas = await window.html2canvas(el, {
            backgroundColor: getComputedStyle(document.body).backgroundColor || '#F6F5F3',
            scale, useCORS: true, logging: false, windowWidth: Math.max(width, 1200),
        });
        const top = el.getBoundingClientRect().top;
        const bottoms = [];
        el.querySelectorAll(':scope > *, :scope > * > .chart-card, :scope > * > .kpi-group, .summary-card, .anom-block').forEach(n => {
            const r = n.getBoundingClientRect();
            if (r.height > 0) bottoms.push(Math.round((r.bottom - top) * scale));
        });
        bottoms.sort((a, b) => a - b);

        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        const margin = 6;
        const pxPerMm = canvas.width / (pageW - 2 * margin);
        const pagePx = Math.floor((pageH - 2 * margin) * pxPerMm);
        const cuts = pageBreaks(bottoms, canvas.height, pagePx);
        const bg = getComputedStyle(document.body).backgroundColor || '#F6F5F3';
        let y = 0;
        cuts.forEach((cut, i) => {
            const h = cut - y;
            if (h <= 0) return;
            if (onProgress) onProgress('Page ' + (i + 1) + ' / ' + cuts.length + '…');
            const slice = document.createElement('canvas');
            slice.width = canvas.width;
            slice.height = h;
            const ctx = slice.getContext('2d');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, slice.width, slice.height);
            ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
            if (i > 0) pdf.addPage();
            pdf.setFillColor(11, 14, 26);
            pdf.rect(0, 0, pageW, pageH, 'F');
            pdf.addImage(slice.toDataURL('image/jpeg', 0.88), 'JPEG', margin, margin, pageW - 2 * margin, h / pxPerMm);
            y = cut;
        });
        return pdf.output('blob');
    }

    async function exportPdf(el, filename, onProgress) {
        if (!inArtifact) { window.print(); return { ok: true, printed: true }; }
        try {
            const blob = await buildPdf(el, onProgress);
            return await saveFile(filename, blob, 'application/pdf');
        } catch (e) {
            return { ok: false, message: 'Export PDF impossible : ' + (e && e.message ? e.message : e) };
        }
    }

    // ══════════════════════════════════════════════
    //  PENNYLANE (connecteur claude.ai de la personne connectée)
    // ══════════════════════════════════════════════

    const PL_SERVER = 'Pennylane';

    function payloadOf(res) {
        let p = res ? res.payload : undefined;
        if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { /* texte brut */ } }
        if ((p === undefined || p === null || typeof p === 'string') && res && Array.isArray(res.content)) {
            for (const block of res.content) {
                if (block && block.type === 'text' && typeof block.text === 'string') {
                    try { return JSON.parse(block.text); } catch (e) { /* bloc suivant */ }
                }
            }
        }
        return p;
    }

    async function plCall(tool, input) {
        const mcp = await use('mcp');
        if (!mcp) throw { code: 'capability_disabled', message: 'Connecteurs indisponibles' };
        try {
            return payloadOf(await mcp.callTool(PL_SERVER, tool, input, { cache: false }));
        } catch (e) {
            // Lecture seule : un seul nouvel essai, uniquement si la plateforme le signale comme utile
            if (e && e.retryable === true) {
                await sleep(Math.min(Number(e.retryAfterMs) || 1500, 20000) + Math.random() * 600);
                return payloadOf(await mcp.callTool(PL_SERVER, tool, input, { cache: false }));
            }
            throw e;
        }
    }

    function plErrorMessage(e) {
        const code = e && e.code;
        switch (code) {
            case 'needs_reauth':
                return 'La connexion Pennylane a expiré — reconnecte Pennylane dans claude.ai (Paramètres → Connecteurs), puis relance.';
            case 'server_not_connected':
            case 'selection_required':
            case 'server_not_found':
                return 'Pennylane n\'est pas connecté à ton compte — vérifie claude.ai (Paramètres → Connecteurs), puis relance.';
            case 'not_in_manifest':
            case 'consent_required':
                return 'L\'accès à Pennylane n\'a pas été autorisé pour cette page — relance la synchronisation et accepte la demande.';
            case 'approval_required':
                return 'Pennylane attend ton approbation — relance la synchronisation et accepte la demande.';
            case 'blocked_by_policy':
                return 'Cet accès Pennylane n\'est pas disponible pour ton compte.';
            case 'server_unavailable':
            case 'rate_limited':
                return 'Pennylane ne répond pas pour l\'instant — réessaie dans quelques minutes.';
            case 'response_too_large':
                return 'La réponse de Pennylane est trop volumineuse — réduis la période.';
            case 'tool_error':
                return 'Pennylane a renvoyé une erreur : ' + ((e && e.message) || 'sans détail');
            case 'held_export':
                return (e && e.message) || 'Les connecteurs ne sont pas disponibles sur cette page.';
            case 'not_granted':
            case 'capability_disabled':
            case 'capability_removed':
                return 'Les connecteurs ne sont pas disponibles dans cette vue. Ouvre l\'artefact depuis claude.ai.';
            default:
                return 'Synchronisation Pennylane impossible' + (e && e.message ? ' : ' + e.message : '.');
        }
    }

    const pennylane = {
        // true/false dès que la plateforme a répondu ; false si elle ne répond pas dans le délai
        async available(ms) { return !!(await useWithin('mcp', ms || 12000)); },
        // Sans companyId : sociétés accessibles. Avec : société, exercices, comptes bancaires.
        context(companyId) { return plCall('get_context', companyId ? { company_id: companyId } : {}); },
        transactions(input) { return plCall('list_transactions', input); },
        // Comptes bancaires visibles avec leur solde ({ accounts: [{ id, name, visible, connection, balance, last_sync_error }] }).
        // Lecture seule : c'est la seule opération que la page demande à cet outil.
        bankAccounts(companyId) {
            return plCall('run_operations', { operation_id: 'getCompanyAccounts', path_params: { company_id: companyId }, query_params: { only_visible_accounts: true } });
        },
        errorMessage: plErrorMessage,
    };

    // ══════════════════════════════════════════════
    //  ANNUAIRE DES ENTREPRISES (Registre national des entreprises, connecteur claude.ai)
    // ══════════════════════════════════════════════

    const REG_SERVER = 'Contract-Factory — Sociétés & SIREN';
    const REG_UNUSABLE = new Set(['needs_reauth', 'server_not_connected', 'selection_required', 'server_not_found',
        'not_in_manifest', 'consent_required', 'approval_required', 'blocked_by_policy', 'not_granted',
        'capability_disabled', 'capability_removed', 'held_export', 'user_changed']);
    const registry = {
        // Recherche par dénomination. Résout { total, results: [{ siren, denomination, forme_juridique, actif, … }] }
        async search(name) {
            const mcp = await use('mcp');
            if (!mcp) throw { code: 'capability_disabled', message: 'Connecteurs indisponibles' };
            const input = { query: String(name).slice(0, 120) };
            try {
                return payloadOf(await mcp.callTool(REG_SERVER, 'search_company', input));
            } catch (e) {
                if (e && e.retryable === true) {
                    await sleep(Math.min(Number(e.retryAfterMs) || 1500, 20000) + Math.random() * 600);
                    return payloadOf(await mcp.callTool(REG_SERVER, 'search_company', input));
                }
                throw e;
            }
        },
        // true : le connecteur ne répondra pas davantage (non connecté, non autorisé…) — inutile d'insister
        unusable(e) { return !!(e && REG_UNUSABLE.has(e.code)); },
        errorMessage(e) {
            const code = e && e.code;
            if (code === 'server_not_connected' || code === 'selection_required' || code === 'server_not_found' || code === 'needs_reauth') {
                return 'L\'annuaire des entreprises n\'est pas connecté : ajoute le connecteur « ' + REG_SERVER + ' » dans claude.ai (Paramètres → Connecteurs).';
            }
            if (code === 'rate_limited' || code === 'server_unavailable') return 'L\'annuaire des entreprises ne répond plus pour l\'instant — relance dans quelques minutes pour continuer.';
            if (REG_UNUSABLE.has(code)) return 'L\'accès à l\'annuaire des entreprises n\'a pas été autorisé pour cette page.';
            return 'L\'annuaire des entreprises a renvoyé une erreur' + (e && e.message ? ' : ' + e.message : '.');
        },
    };

    // ══════════════════════════════════════════════
    //  IA (Claude intégré à l'artefact — aucune clé API)
    // ══════════════════════════════════════════════

    const ai = {
        async available(ms) { return !!(await useWithin('sample', ms || 12000)); },
        // Renvoie la valeur JSON demandée dans le prompt. Rejette { code, message }.
        async json(prompt, tier) {
            const sample = await use('sample');
            if (!sample) throw { code: 'not_granted', message: 'IA indisponible dans cette vue' };
            return sample.json(prompt, { modelTier: tier || 'default' });
        },
        errorMessage(e) {
            const code = e && e.code;
            if (code === 'not_granted') return 'L\'IA n\'est pas autorisée pour cette page.';
            if (code === 'rate_limited') return 'Limite d\'utilisation de l\'IA atteinte — réessaie dans quelques minutes.';
            return 'L\'IA n\'a pas pu répondre' + (e && e.message ? ' : ' + e.message : '.');
        },
    };

    // ── Reprise après republication (la page se recharge quand une nouvelle version sort) ──
    const hot = (window.claude && window.claude.hot) || null;

    window.LioraPlatform = {
        inArtifact, use, useWithin, kv, confirm: confirmDialog, saveFile, exportPdf, buildPdf, ensureXlsx,
        pennylane, registry, ai, hot, sleep,
        _pageBreaks: pageBreaks,
    };

    initCloud();
})();
