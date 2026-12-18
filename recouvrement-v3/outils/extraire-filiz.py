#!/usr/bin/env python3
"""Relit dans Pennylane toutes les factures émises par Filiz (FCT-FILIZ-…)
et écrit le fichier du « Contrôle Filiz » de la version 3.

« je veux que tu puisse controler directement depuis pennylane
  ( chaque fact filiz est direct recup sur pennylane ) », 18/12/2026.

Usage :
    python3 -I extraire-filiz.py SORTIE.json

Lecture seule, avec le jeton PENNYLANE_TOKEN de l'environnement.
Le fichier produit contient des données réelles : il ne va JAMAIS dans le dépôt,
seulement dans l'artefact (donnees/filiz.json).

Sortie :
    { "releve": "AAAA-MM-JJTHH:MM", "source": "...",
      "factures": { "FCT-FILIZ-…": { "st": statut Pennylane, "montant": …,
                    "reste": …, "date": "AAAA-MM-JJ", "echeance": "AAAA-MM-JJ",
                    "client": nom du client, "opco": true/false,
                    "avoir": "AV-FILIZ-…" si un avoir l'annule } },
      "avoirs": { "AV-FILIZ-…": { "montant": …, "date": …, "client": …,
                    "facture": "FCT-FILIZ-…" ou null } } }

Avoirs. « regarde bien si c facture sont annulées, si oui fait une vignette
facture annulé, une des colonnes sera le num d'av », 18/12/2026.
Pennylane ne relie pas l'avoir Filiz à sa facture (champ credited_invoice
vide) et le PDF de l'avoir ne cite pas le numéro de facture. L'avoir est donc
rapproché d'une facture du MÊME client (nom ramené aux lettres et chiffres) et
du MÊME montant au centime, émise au plus tard le jour de l'avoir : la plus
récente non payée d'abord, puis la plus récente tout court. Une facture ne
reçoit qu'un avoir. Un avoir sans facture correspondante reste listé seul.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API = 'https://app.pennylane.com/api/external/v2/customer_invoices'
# Filiz facture depuis 2024 : on ne relit que ce qui a pu être émis par lui.
DEPUIS = '2024-01-01'
OPCO = re.compile(r'\b(OPCO|ATLAS|AKTO|AFDAS|CONSTRUCTYS|OCAPIAT|OPCOMMERCE|UNIFORMATION|OPCO ?EP|OPCO ?2I|OPCO MOBILIT\w*|OPCO SANT[EÉ])\b', re.I)


def lire(url, jeton):
    for essai in range(6):
        req = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + jeton, 'Accept': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 or e.code >= 500:
                time.sleep(2 + 2 * essai)
                continue
            raise
        except urllib.error.URLError:
            time.sleep(2 + 2 * essai)
    raise RuntimeError('Pennylane ne répond pas : ' + url)


def nombre(v):
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        return None


def client_de(label, numero):
    """« Facture CYCLAIR - FCT-FILIZ-… » → « CYCLAIR »."""
    s = re.sub(r'^\s*(Facture|Avoir)\s+', '', label or '', flags=re.I)
    s = s.replace(numero or '', '').strip(' -–')
    return s.strip()


def cle_client(nom):
    return re.sub(r'[^A-Z0-9]', '', (nom or '').upper())


REF = re.compile(r'\b(FCT-FILIZ-[A-Z]+-\d{4}-\d+|FACT-\d{4}-\d+)\b', re.I)


def rapprocher_avoirs(factures, avoirs):
    """Trois degrés, du plus sûr au moins sûr ; le degré est noté dans « lien »."""
    prises = set()

    def lier(an, n, lien):
        prises.add(n)
        avoirs[an]['facture'] = n
        avoirs[an]['lien'] = lien
        factures[n]['avoir'] = an
        factures[n]['lien'] = lien

    # 1. L'avoir cite la facture dans son libellé.
    for an, a in avoirs.items():
        m = REF.search(a.get('libelle') or '')
        if not m:
            continue
        ref = m.group(1).upper()
        if ref in factures and ref not in prises:
            lier(an, ref, 'cité dans l’avoir')
        else:
            # L'avoir cite une facture hors Filiz (Sellsy…) : on ne le rapproche de rien d'autre.
            a['facture'] = None
            a['cite'] = ref
            a['lien'] = 'cite ' + ref
    # 2. Même client, même montant.
    # 3. Même montant seul, quand une seule facture non payée et non annulée correspond.
    for degre in (2, 3):
        for an, a in sorted(avoirs.items(), key=lambda x: x[1]['date'] or ''):
            if a['facture'] or a.get('cite') or a['montant'] is None:
                continue
            cands = [(n, f) for n, f in factures.items()
                     if n not in prises and f['montant'] is not None
                     and abs(f['montant'] + a['montant']) < 0.005
                     and (f['date'] or '') <= (a['date'] or '9999')
                     and (cle_client(f['client']) == cle_client(a['client']) if degre == 2
                          else f['st'] not in ('paid', 'cancelled', 'archived'))]
            if not cands or (degre == 3 and len(cands) != 1):
                continue
            cands.sort(key=lambda x: (x[1]['st'] != 'paid', x[1]['date'] or ''), reverse=True)
            lier(an, cands[0][0], 'même client, même montant' if degre == 2 else 'même montant, client différent : à confirmer')


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 1
    jeton = os.environ.get('PENNYLANE_TOKEN')
    if not jeton:
        print('PENNYLANE_TOKEN manque dans l’environnement.')
        return 2
    filtre = json.dumps([{'field': 'date', 'operator': 'gteq', 'value': DEPUIS}])
    url = API + '?limit=100&filter=' + urllib.parse.quote(filtre)
    factures, avoirs, lues, curseur = {}, {}, 0, None
    while True:
        d = lire(url + ('&cursor=' + urllib.parse.quote(curseur) if curseur else ''), jeton)
        for i in d.get('items', []):
            lues += 1
            n = (i.get('invoice_number') or '').strip()
            montant = nombre(i.get('amount'))
            # Un avoir Filiz porte un numéro AV-FILIZ-…, ou parfois un numéro FCT-FILIZ-… avec un montant négatif.
            if n.upper().startswith('AV-FILIZ') or (n.upper().startswith('FCT-FILIZ') and montant is not None and montant < 0):
                libelle = i.get('label') or ''
                avoirs[n] = {
                    'montant': montant,
                    'date': i.get('date'),
                    'client': REF.sub('', client_de(libelle, n)).strip(' -–'),
                    'libelle': libelle,
                    'facture': None,
                }
                continue
            if not n.upper().startswith('FCT-FILIZ'):
                continue
            client = client_de(i.get('label'), n)
            factures[n] = {
                'st': i.get('status'),
                'montant': nombre(i.get('amount')),
                'reste': nombre(i.get('remaining_amount_with_tax')),
                'date': i.get('date'),
                'echeance': i.get('deadline'),
                'client': client,
                'opco': bool(OPCO.search(client)),
            }
        if not d.get('has_more'):
            break
        curseur = d.get('next_cursor')
    rapprocher_avoirs(factures, avoirs)
    sortie = {
        'releve': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M'),
        'source': 'Pennylane — factures clients FCT-FILIZ-… émises depuis le ' + DEPUIS,
        'factures': dict(sorted(factures.items())),
        'avoirs': dict(sorted(avoirs.items())),
    }
    with open(sys.argv[1], 'w', encoding='utf-8') as f:
        json.dump(sortie, f, ensure_ascii=False, separators=(',', ':'))
    payees = sum(1 for x in factures.values() if x['st'] == 'paid')
    lies = sum(1 for a in avoirs.values() if a['facture'])
    print(f'{len(factures)} factures Filiz relues dans Pennylane (sur {lues} factures depuis le {DEPUIS}) ; {payees} payées ; '
          f'{len(avoirs)} avoirs, dont {lies} rapprochés d’une facture.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
