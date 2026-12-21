#!/usr/bin/env python3
"""Crée dans Monday les nouvelles factures Filiz arrivées dans Pennylane.

Usage :
  python3 -I creer-filiz.py <filiz.json> [--appliquer] [--seulement NUM] [--max N]

Sans --appliquer : simulation, rien n'est écrit dans Monday.

Règles (validées par le service recouvrement) :
- Factures retenues : Filiz à payer dans Pennylane (ni payée, ni annulée, ni archivée,
  ni brouillon, ni incomplète), montant > 0 et différent de 450 €, NON annulée par un
  avoir, absente des neuf tableaux Monday (groupes techniques compris).
- Échéance calculée = début de formation + 30 j s'il tombe après la date de facture,
  sinon date de facture + 30 j.
- Une facture entreprise déjà échue n'est PAS créée : elle est seulement signalée.
- Entreprise : ligne dans « 1.0. Entreprise - Tampon » (1.0.1), reliée à sa fiche du
  tableau 1.9, PDF joint, puis envoi initial « Programmé » et pré-relances J-20 / J-5 / J
  (seulement les dates encore à venir).
  Fiche absente, ambiguë ou sans e-mail : « Bloquer les relances » + commentaire, aucun envoi.
- Rattrapage : une facture Filiz du Tampon (service Tampon ou ADV, hors recouvrement) à régler, non bloquée, reliée à une fiche avec
  e-mail, sans envoi initial (par exemple débloquée après coup) reçoit l'envoi initial et ses
  dates de pré-relance ; déjà échue, elle est seulement signalée.
- OPCO (y compris « incomplète » dans Pennylane) : ligne dans « 1.3. Entreprise - OPCO », groupe 1.3.2 (en recouvrement),
  sans relance ; échéance = fin d'échéance + 60 j, sinon fin de formation + 60 j.

Jetons lus dans l'environnement : MONDAY_TOKEN, PENNYLANE_TOKEN (jamais affichés).
"""
import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.parse
import urllib.request
import uuid

MONDAY = 'https://api.monday.com/v2'
PL = 'https://app.pennylane.com/api/external/v2'
TABLEAUX = [1842356810, 1818713092, 1817877566, 1840539926, 5099882263,
            1909949610, 1912012437, 1912012068, 1912012597]
TAMPON, OPCO, FICHES = 1818713092, 5099882263, 1780012587
GROUPE_TAMPON, GROUPE_OPCO, NOM_GROUPE_OPCO = 'topics', 'group_mm5zhgjw', '1.3.2'
EXCLUS = {'paid', 'cancelled', 'archived', 'draft', 'incomplete'}
AUJ = dt.date.today()


def fr(d):
    return d.strftime('%d/%m/%Y')


def euros(x):
    return f'{x:,.2f}'.replace(',', ' ').replace('.', ',') + ' €'


def norm(s):
    s = unicodedata.normalize('NFKD', s or '').encode('ascii', 'ignore').decode().upper()
    return re.sub(r'[^A-Z0-9]', '', s)


def monday(q, essais=4):
    for i in range(essais):
        r = urllib.request.Request(MONDAY, data=json.dumps({'query': q}).encode(), headers={
            'Content-Type': 'application/json', 'Authorization': os.environ['MONDAY_TOKEN'],
            'API-Version': '2024-10'})
        try:
            j = json.load(urllib.request.urlopen(r, timeout=60))
        except Exception:
            time.sleep(3 * (i + 1))
            continue
        if 'errors' in j or 'error_message' in j:
            if i < essais - 1:
                time.sleep(3 * (i + 1))
                continue
            raise RuntimeError(str(j.get('errors') or j.get('error_message'))[:300])
        return j['data']
    raise RuntimeError('Monday ne répond pas')


def gql(s):
    return json.dumps(s, ensure_ascii=False)


def pennylane_facture(num):
    f = json.dumps([{'field': 'invoice_number', 'operator': 'eq', 'value': num}])
    r = urllib.request.Request(PL + '/customer_invoices?filter=' + urllib.parse.quote(f), headers={
        'Authorization': 'Bearer ' + os.environ['PENNYLANE_TOKEN'], 'Accept': 'application/json'})
    for i in range(4):
        try:
            items = json.load(urllib.request.urlopen(r, timeout=60)).get('items') or []
            return items[0] if items else None
        except Exception:
            time.sleep(3 * (i + 1))
    return None


def lire_pdf(url, dossier, num):
    chemin = os.path.join(dossier, num + '.pdf')
    with urllib.request.urlopen(url, timeout=60) as r, open(chemin, 'wb') as f:
        f.write(r.read())
    texte = subprocess.run(['pdftotext', '-layout', chemin, '-'], capture_output=True, text=True).stdout
    info = {'pdf': chemin}
    m = re.search(r'Alternant\(e\)\s*:\s*(.+?)\s{2,}|Alternant\(e\)\s*:\s*(.+)', texte)
    if m:
        info['apprenant'] = (m.group(1) or m.group(2)).strip()
    m = re.search(r'Intitul[ée] de la formation\s*:\s*(.+?)\n(.*?)\n', texte)
    if m:
        suite = m.group(2).strip()
        titre = m.group(1).strip()
        if suite and not suite.startswith('Dates'):
            titre += ' ' + suite
        info['formation'] = re.sub(r'\s{2,}.*$', '', titre)
    m = re.search(r'du (\d{2})/(\d{2})/(\d{4}) au (\d{2})/(\d{2})/(\d{4})', texte)
    if m:
        g = m.groups()
        info['debut'] = dt.date(int(g[2]), int(g[1]), int(g[0]))
        info['fin'] = dt.date(int(g[5]), int(g[4]), int(g[3]))
    # Mise en page des factures adressées à un OPCO
    m = re.search(r'Apprenti\(e\)\s*:\s*(.+)', texte)
    if m and 'apprenant' not in info:
        info['apprenant'] = re.sub(r'\s{2,}.*$', '', m.group(1).strip())
    m = re.search(r'Titre professionnel\s*:\s*(.+)', texte)
    if m and 'formation' not in info:
        info['formation'] = re.sub(r'\s{3,}.*$', '', m.group(1).strip())
    m = re.search(r'Échéance\s*:\s*(\d{2})/(\d{2})/(\d{4})', texte)
    if m:
        info['echeance_pdf'] = dt.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    m = re.search(r'N° de dossier\s*:\s*(.+)', texte)
    if m:
        info['dossier'] = re.sub(r'\s{3,}.*$', '', m.group(1).strip())
    m = re.search(r'Dates du contrat\s*:\s*(\d{2})/(\d{2})/(\d{2})\s+au\s+(\d{2})/(\d{2})/(\d{2})', texte)
    if m and 'debut' not in info:
        g = m.groups()
        info['debut'] = dt.date(2000 + int(g[2]), int(g[1]), int(g[0]))
        info['fin'] = dt.date(2000 + int(g[5]), int(g[4]), int(g[3]))
    return info


def presentes(nums):
    """Numéros déjà présents dans un des neuf tableaux (tous groupes)."""
    vus = set()
    for b in TABLEAUX:
        for i in range(0, len(nums), 50):
            lot = nums[i:i + 50]
            d = monday('{items_page_by_column_values(board_id:%d,limit:500,columns:[{column_id:"name",'
                       'column_values:%s}]){items{name}}}' % (b, gql(lot)))
            vus |= {x['name'].strip() for x in d['items_page_by_column_values']['items']}
    return vus


def trouver_fiche(client):
    """Fiche entreprise du tableau 1.9 : (id, email) ou (None, raison)."""
    mot = max(re.findall(r'[A-Za-zÀ-ÿ0-9]{3,}', client) or [client], key=len)
    d = monday('{boards(ids:%d){items_page(limit:100,query_params:{rules:[{column_id:"name",'
               'compare_value:[%s],operator:contains_text}]}){items{id name column_values(ids:'
               '["texte_mkmm2vzh","email_du_signataire_mkmm2hc5"]){id text}}}}}' % (FICHES, gql(mot)))
    cible = norm(client)
    ok = []
    for it in d['boards'][0]['items_page']['items']:
        cv = {c['id']: c['text'] or '' for c in it['column_values']}
        if cible in (norm(it['name']), norm(cv.get('texte_mkmm2vzh'))):
            ok.append((it['id'], cv.get('email_du_signataire_mkmm2hc5', '').strip()))
    if len(ok) == 1:
        return ok[0] if ok[0][1] else (None, f'fiche « {client} » sans e-mail dans le tableau 1.9')
    if len(ok) > 1:
        avec = [x for x in ok if x[1]]
        if len({x[1].lower() for x in avec}) == 1:
            return avec[0]
        return None, f'plusieurs fiches « {client} » dans le tableau 1.9, à choisir'
    # Repli : une facture du Tampon pour le même client déjà reliée à une seule fiche
    d = monday('{items_page_by_column_values(board_id:%d,limit:100,columns:[{column_id:"client_mkm8m2yt",'
               'column_values:[%s]}]){items{column_values(ids:["connecter_les_tableaux_mkn3p1k4",'
               '"lookup_mknhegga"]){id ... on BoardRelationValue{linked_item_ids} ... on MirrorValue'
               '{display_value}}}}}' % (TAMPON, gql(client)))
    liens = set()
    for it in d['items_page_by_column_values']['items']:
        cv = {c['id']: c for c in it['column_values']}
        ids = cv['connecter_les_tableaux_mkn3p1k4'].get('linked_item_ids') or []
        mail = (cv['lookup_mknhegga'].get('display_value') or '').strip()
        if len(ids) == 1 and mail:
            liens.add((ids[0], mail))
    if len(liens) == 1:
        return liens.pop()
    return None, f'entreprise « {client} » absente du tableau 1.9, fiche à créer puis à lier'


def televerser(item, colonne, chemin):
    limite = uuid.uuid4().hex
    nom = os.path.basename(chemin)
    q = 'mutation ($file: File!) { add_file_to_column (item_id: %s, column_id: "%s", file: $file) { id } }' % (item, colonne)
    corps = (f'--{limite}\r\nContent-Disposition: form-data; name="query"\r\n\r\n{q}\r\n'
             f'--{limite}\r\nContent-Disposition: form-data; name="variables[file]"; filename="{nom}"\r\n'
             'Content-Type: application/pdf\r\n\r\n').encode() + open(chemin, 'rb').read() + f'\r\n--{limite}--\r\n'.encode()
    r = urllib.request.Request(MONDAY + '/file', data=corps, headers={
        'Authorization': os.environ['MONDAY_TOKEN'], 'API-Version': '2024-10',
        'Content-Type': 'multipart/form-data; boundary=' + limite})
    j = json.load(urllib.request.urlopen(r, timeout=120))
    if 'errors' in j:
        raise RuntimeError(str(j['errors'])[:200])


def creer(board, groupe, nom, valeurs):
    d = monday('mutation{create_item(board_id:%d,group_id:"%s",item_name:%s,column_values:%s){id}}'
               % (board, groupe, gql(nom), gql(json.dumps(valeurs, ensure_ascii=False))))
    return d['create_item']['id']


def modifier(board, item, valeurs):
    monday('mutation{change_multiple_column_values(board_id:%d,item_id:%s,column_values:%s){id}}'
           % (board, item, gql(json.dumps(valeurs, ensure_ascii=False))))


def programmer_relances(ech):
    """Statuts « Programmée » + dates des pré-relances encore à venir (J-20, J-5, J)."""
    relances, noms = {}, []
    for statut, date, ecart, libelle in (('statut_1_mkn45xj6', 'date_mkn4r6aj', 20, 'J-20'),
                                          ('statut_1_mkn4tedn', 'date_mkn4csq4', 5, 'J-5'),
                                          ('statut_1_mkn4vsdx', 'date_mkn414k5', 0, 'J')):
        jour = ech - dt.timedelta(days=ecart)
        if jour > AUJ:
            relances[statut] = {'label': 'Programmée'}
            relances[date] = {'date': jour.isoformat()}
            noms.append(f'{libelle} ({jour.strftime("%d/%m")})')
        else:  # date passée : pas de « Programmée » sans date
            relances[statut] = {}
    return relances, noms


def rattraper(appliquer, dossier):
    """Factures Filiz du Tampon (tous groupes, service Tampon / ADV / ADV - En cours) à régler, non bloquées, reliées à une fiche avec e-mail,
    dont l'envoi initial n'a jamais été lancé : on lance l'envoi et on pose les dates de pré-relance.
    Celles déjà échues ne sont que signalées."""
    cols = ['statut_1_mkn3se0j', 'statut_mkm8c2h0', 'color_mkpmsexk', 'statut_1_mkn8krc2', 'lookup_mknhegga',
            'dup__of_date_d__ch_ance_mkn3fzxy', 'date_d__ch_ance_mkm8ztv9', 'client_mkm8m2yt',
            'montant_d_____ttc_mkm8k6qz', 'texte_mkn4z6t6', 'fichier_mkn3bsvq']
    faits, echus, curseur = [], [], None
    while True:
        page = ('items_page(limit:200,query_params:{rules:[{column_id:"name",compare_value:["FCT-FILIZ"],'
                'operator:contains_text}]})' if not curseur else None)
        if curseur:
            d = monday('{next_items_page(limit:200,cursor:%s){cursor items{id name group{id} column_values(ids:%s)'
                       '{id text ... on MirrorValue{display_value}}}}}' % (gql(curseur), gql(cols)))
            bloc = d['next_items_page']
        else:
            d = monday('{boards(ids:%d){%s{cursor items{id name group{id} column_values(ids:%s)'
                       '{id text ... on MirrorValue{display_value}}}}}}' % (TAMPON, page, gql(cols)))
            bloc = d['boards'][0]['items_page']
        for it in bloc['items']:
            c = {x['id']: (x.get('display_value') or x.get('text') or '').strip() for x in it['column_values']}
            if (c['statut_mkm8c2h0'] != 'À régler' or c['color_mkpmsexk'] or c['statut_1_mkn8krc2']
                    or '@' not in c['lookup_mknhegga']
                    or c['statut_1_mkn3se0j'] not in ('', 'Tampon', 'ADV', 'ADV - En cours')):
                continue
            e = c['dup__of_date_d__ch_ance_mkn3fzxy'] or c['date_d__ch_ance_mkm8ztv9']
            if not e:
                continue
            ech = dt.date.fromisoformat(e)
            libelle = f"{it['name']} ({c['client_mkm8m2yt']}, {euros(float(c['montant_d_____ttc_mkm8k6qz'] or 0))})"
            if ech <= AUJ:
                echus.append(f'{libelle} : jamais envoyée, échue le {fr(ech)} : à passer en recouvrement (« Passe en recouvrement » dans la Problématique pré-échéance)')
                continue
            if not c['fichier_mkn3bsvq']:  # l'e-mail joint la colonne fichier : sans PDF, pas d'envoi
                p = pennylane_facture(it['name'])
                if not p or not p.get('public_file_url'):
                    echus.append(f'{libelle} : PDF introuvable dans Pennylane, envoi non lancé')
                    continue
                if appliquer:
                    chemin = os.path.join(dossier, it['name'] + '.pdf')
                    with urllib.request.urlopen(p['public_file_url'], timeout=60) as r, open(chemin, 'wb') as f:
                        f.write(r.read())
                    televerser(it['id'], 'fichier_mkn3bsvq', chemin)
                    time.sleep(5)
            relances, noms = programmer_relances(ech)
            relances['statut_1_mkn8krc2'] = {'label': 'Programmé'}
            relances['texte_mkn4z6t6'] = (c['texte_mkn4z6t6'] + f' — [{fr(AUJ)}] Envoi initial jamais lancé : lancé, '
                                          + ('pré-relances ' + ', '.join(noms) if noms else 'pré-relances déjà passées')
                                          + ' programmées.').lstrip(' —')
            if appliquer:
                modifier(TAMPON, it['id'], relances)
            faits.append(f'{libelle} : envoi initial lancé' + (', pré-relances ' + ', '.join(noms) if noms else ''))
        curseur = bloc.get('cursor')
        if not curseur:
            break
    return faits, echus


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        return 1
    appliquer = '--appliquer' in args
    seul = args[args.index('--seulement') + 1] if '--seulement' in args else None
    maxi = int(args[args.index('--max') + 1]) if '--max' in args else 15
    releve = json.load(open(args[0]))
    F = releve['factures']

    cand = []
    for num, x in F.items():
        if seul and num != seul:
            continue
        exclus = EXCLUS - {'incomplete'} if x.get('opco') else EXCLUS
        if x.get('st') in exclus or x.get('avoir'):
            continue
        m = float(x.get('montant') or 0)
        if m <= 0 or abs(m - 450) < 0.005 or (float(x.get('reste') or 0) <= 0 and x.get('st') != 'incomplete'):
            continue
        cand.append(num)
    deja = presentes(cand) if cand else set()
    cand = sorted(n for n in cand if n not in deja)

    tmp = tempfile.mkdtemp(prefix='filiz-pdf-', dir=os.path.dirname(os.path.abspath(args[0])))
    crees, bloquees, echues, erreurs = [], [], [], []
    for num in cand:
        if len(crees) + len(bloquees) >= maxi:
            erreurs.append(f'{num} : limite de {maxi} créations atteinte, reportée au prochain passage')
            continue
        x = F[num]
        try:
            p = pennylane_facture(num)
            if not p or not p.get('public_file_url'):
                erreurs.append(f'{num} : PDF introuvable dans Pennylane')
                continue
            if p.get('status') in (EXCLUS - {'incomplete'} if x.get('opco') else EXCLUS):
                continue
            info = lire_pdf(p['public_file_url'], tmp, num)
            dfac = dt.date.fromisoformat(x['date'])
            ech = dfac + dt.timedelta(days=30)
            if info.get('debut') and info['debut'] + dt.timedelta(days=30) > ech:
                ech = info['debut'] + dt.timedelta(days=30)
            client = (x.get('client') or '').strip()
            montant, reste = float(x['montant']), float(x['reste'])
            if ech <= AUJ and not x.get('opco'):
                echues.append(f'{num} ({client}, {euros(reste)}) : échue le {fr(ech)}, non créée')
                continue

            commun = (f'[Ajout du {fr(AUJ)}] Facture Filiz absente de Monday, créée d’après Pennylane : '
                      f'à payer, reste dû {euros(reste)}, aucun avoir. Échéance calculée = '
                      + ('début de formation' if ech != dfac + dt.timedelta(days=30) else 'date de facture')
                      + f' + 30 j = {fr(ech)}.')
            lien = {'url': p['public_file_url'], 'text': num}

            if x.get('opco'):
                base = info.get('echeance_pdf') or info.get('fin') or dfac
                ech_o = base + dt.timedelta(days=60)
                origine = ('fin d’échéance' if info.get('echeance_pdf') else
                           'fin de formation' if info.get('fin') else 'date de facture')
                retard = ech_o <= AUJ
                commun = (f'[Ajout du {fr(AUJ)}] Facture Filiz OPCO absente de Monday, créée d’après Pennylane '
                          f'({x.get("st")}), montant {euros(montant)}, aucun avoir. Échéance OPCO = {origine} + 60 j '
                          f'= {fr(ech_o)}.')
                v = {'text_mm5zdcq8': client, 'color_mm5z2xyf': {'label': 'Alternance'},
                     'color_mm5ztpke': {'label': 'En cours'},
                     'color_mm5zj9z0': {'label': 'Retard' if retard else 'À régler'},
                     'date_mm5z35np': {'date': ech_o.isoformat()},
                     'date_mm5z3287': {'date': AUJ.isoformat()},
                     'color_mm5ze87v': {'label': 'Actif'}, 'numeric_mm5zh1a4': str(montant),
                     'date_mm5zvtmk': {'date': x['date']}, 'text_mm5zkafe': p['public_file_url'],
                     'text_mm5znk78': commun + ' OPCO : aucune relance automatique.'}
                if info.get('apprenant'):
                    v['text_mm5zqeqh'] = info['apprenant']
                if info.get('formation'):
                    v['text_mm5zxaxk'] = info['formation']
                if info.get('debut'):
                    v['date_mm5zqheq'] = v['date_mm5zfjxx'] = {'date': info['debut'].isoformat()}
                if info.get('fin'):
                    v['date_mm5zhzbz'] = v['date_mm5zy9mr'] = {'date': info['fin'].isoformat()}
                if info.get('dossier'):
                    v['text_mm5z62q6'] = info['dossier']
                if appliquer:
                    item = creer(OPCO, GROUPE_OPCO, num, v)
                    televerser(item, 'file_mm5zmyvd', info['pdf'])
                crees.append(f'{num} ({client}, {euros(montant)}) : OPCO, groupe {NOM_GROUPE_OPCO}, '
                             f'{"en retard" if retard else "à régler"} (échéance {fr(ech_o)}), sans relance')
                continue

            fiche, mail_ou_raison = trouver_fiche(client)
            v = {'numero_de_facture_mkm8nevv': num, 'client_mkm8m2yt': client,
                 'type_client_mkm88cv5': {'label': 'Alternance'}, 'statut_mkm8c2h0': {'label': 'À régler'},
                 'montant_mkm89z58': str(montant), 'montant_d_____ttc_mkm8k6qz': str(reste),
                 'date_de_facture_mkm8t32f': {'date': x['date']},
                 'date_d__ch_ance_mkm8ztv9': {'date': ech.isoformat()},
                 'dup__of_date_d__ch_ance_mkn3fzxy': {'date': ech.isoformat()},
                 'lien_internet_mkn21jzt': lien, 'text_mm48d58g': 'COMPANY',
                 'color_mknj5rrq': {'label': 'Pas encore à échéance'},
                 'statut_1_mkn3se0j': {'label': 'Tampon'}}
            if info.get('apprenant'):
                v['text_mkqj4st2'] = info['apprenant']
                mots = info['apprenant'].split()
                if len(mots) == 2:
                    v['text_mm488nm8'], v['text_mm48zz94'] = mots
            if info.get('formation'):
                v['text_mkpmeeek'] = info['formation']
            if info.get('debut'):
                v['d_but_de_service_mkm8t0w'] = v['date_mm48yccf'] = {'date': info['debut'].isoformat()}
            if info.get('fin'):
                v['fin_de_service_mkm89gv'] = v['date_mm4837me'] = {'date': info['fin'].isoformat()}

            relances, noms = programmer_relances(ech)

            if fiche:
                v['connecter_les_tableaux_mkn3p1k4'] = {'item_ids': [int(fiche)]}
                v['texte_mkn4z6t6'] = (commun + f' Fiche entreprise reliée (e-mail {mail_ou_raison}). Envoi initial'
                                       + (' et pré-relances ' + ', '.join(noms) if noms else '') + ' programmés.')
                if appliquer:
                    item = creer(TAMPON, GROUPE_TAMPON, num, v)
                    televerser(item, 'fichier_mkn3bsvq', info['pdf'])
                    time.sleep(5)
                    relances['statut_1_mkn8krc2'] = {'label': 'Programmé'}
                    modifier(TAMPON, item, relances)
                crees.append(f'{num} ({client}, {euros(reste)}) : Tampon, envoi initial'
                             + (', pré-relances ' + ', '.join(noms) if noms else ''))
            else:
                v['color_mkpmsexk'] = {'label': 'Bloquer les relances'}
                v['texte_mkn4z6t6'] = commun + f' Relances bloquées : {mail_ou_raison}.'
                if appliquer:
                    item = creer(TAMPON, GROUPE_TAMPON, num, v)
                    televerser(item, 'fichier_mkn3bsvq', info['pdf'])
                bloquees.append(f'{num} ({client}, {euros(reste)}) : relances bloquées, {mail_ou_raison}')
        except Exception as e:  # une facture en échec n'arrête pas les autres
            erreurs.append(f'{num} : {type(e).__name__} {str(e)[:160]}')

    try:
        rattrapees, jamais_envoyees = rattraper(appliquer, tmp) if not seul else ([], [])
    except Exception as e:
        rattrapees, jamais_envoyees = [], []
        erreurs.append(f'rattrapage : {type(e).__name__} {str(e)[:160]}')

    mode = 'Créées' if appliquer else 'À créer (simulation)'
    print(f'{len(cand)} facture(s) Filiz à payer absentes de Monday.')
    for titre, liste in ((mode, crees), ('Créées avec relances bloquées' if appliquer else
                         'À créer avec relances bloquées (simulation)', bloquees),
                         ('Échues, non créées', echues),
                         ('Envoi initial rattrapé' if appliquer else 'Envoi initial à rattraper (simulation)', rattrapees),
                         ('Jamais envoyées et déjà échues', jamais_envoyees), ('Erreurs', erreurs)):
        if liste:
            print(f'\n{titre} ({len(liste)}) :')
            for l in liste:
                print('  - ' + l)
    return 2 if erreurs and not (crees or bloquees) else 0


if __name__ == '__main__':
    sys.exit(main())
