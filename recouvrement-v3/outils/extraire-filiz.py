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
                    "client": nom du client, "opco": true/false } } }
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
    factures, lues, curseur = {}, 0, None
    while True:
        d = lire(url + ('&cursor=' + urllib.parse.quote(curseur) if curseur else ''), jeton)
        for i in d.get('items', []):
            lues += 1
            n = (i.get('invoice_number') or '').strip()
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
    sortie = {
        'releve': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M'),
        'source': 'Pennylane — factures clients FCT-FILIZ-… émises depuis le ' + DEPUIS,
        'factures': dict(sorted(factures.items())),
    }
    with open(sys.argv[1], 'w', encoding='utf-8') as f:
        json.dump(sortie, f, ensure_ascii=False, separators=(',', ':'))
    payees = sum(1 for x in factures.values() if x['st'] == 'paid')
    print(f'{len(factures)} factures Filiz relues dans Pennylane (sur {lues} factures depuis le {DEPUIS}) ; {payees} payées.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
