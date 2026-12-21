#!/usr/bin/env python3
"""Relevé quotidien de la facturation Sellsy pour l'onglet « Contrôle Sellsy ».

Usage : python3 -I extraire-sellsy.py <sortie.json>

Lit toutes les factures et tous les avoirs par l'API Sellsy v2 (lecture seule) et
écrit, pour chacun, les seules colonnes de l'export Sellsy dont le contrôle a
besoin : numéro, client, dates, dates de service, montants, statut, numéro Zoho,
type de client. Sortie : {"releve": ISO, "source": "...", "rows": [...]}.

Accès : les identifiants de l'application API (client_id / client_secret) ne sont
jamais lus ici. Ils sont enregistrés comme secret réseau de l'environnement pour
login.sellsy.com et ajoutés par le proxy à la demande de jeton.
"""
import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.request

LOGIN = 'https://login.sellsy.com/oauth2/access-tokens'
API = 'https://api.sellsy.com/v2'
CF_ZOHO, CF_TYPE = 270466, 252752
STATUTS = {'due': 'À régler', 'late': 'Retard', 'paid': 'Payée', 'partialpaid': 'Partiellement payée',
           'cancelled': 'Annulée', 'draft': 'Brouillon', 'payinprogress': 'Paiement en cours',
           # avoirs
           'spent': 'Soldé', 'stored': 'À solder', 'partialspend': 'Partiel'}
_jeton = {}


def jeton():
    if not _jeton.get('v') or time.time() > _jeton['exp']:
        r = urllib.request.Request(LOGIN, data=b'grant_type=client_credentials', headers={
            'Content-Type': 'application/x-www-form-urlencoded',
            # valeur factice : le proxy la remplace par le secret enregistré
            'Authorization': 'Basic proxy-injected'})
        j = json.load(urllib.request.urlopen(r, timeout=30))
        _jeton['v'] = j['access_token']
        _jeton['exp'] = time.time() + int(j.get('expires_in', 3600)) - 300
    return _jeton['v']


def get(chemin):
    for essai in range(5):
        r = urllib.request.Request(API + chemin, headers={
            'Authorization': 'Bearer ' + jeton(), 'Accept': 'application/json'})
        try:
            return json.load(urllib.request.urlopen(r, timeout=60))
        except urllib.error.HTTPError as e:
            if e.code == 401:
                _jeton.clear()
            elif e.code not in (429, 500, 502, 503, 504):
                raise
        except (urllib.error.URLError, TimeoutError):
            pass
        time.sleep(2 * (essai + 1))
    raise RuntimeError('Sellsy ne répond pas : ' + chemin)


def champs_perso(x):
    zoho = typ = ''
    for c in (x.get('_embed') or {}).get('custom_fields') or []:
        if c.get('id') == CF_ZOHO or c.get('code') == 'zohonumfact':
            zoho = c.get('value') or ''
        elif c.get('id') == CF_TYPE or c.get('code') == 'type-client':
            v = c.get('value')
            for it in (c.get('parameters') or {}).get('items') or []:
                if it.get('id') == v:
                    typ = it.get('label') or ''
    return str(zoho or '').strip(), typ


def ligne(x):
    a = x.get('amounts') or {}
    sd = x.get('service_dates') or {}
    zoho, typ = champs_perso(x)
    return {
        'Numéro': x.get('number') or '',
        'Client': x.get('company_name') or '',
        'Date': x.get('date') or '',
        "Date d'échéance": x.get('due_date') or '',
        'Début de service': sd.get('start') or '',
        'Fin de service': sd.get('end') or '',
        'Montant TTC': a.get('total_incl_tax') or '',
        'Montant HT': a.get('total_excl_tax') or '',
        'Montant dû TTC': a.get('total_remaining_due_incl_tax') or '',
        'Statut': STATUTS.get(x.get('status'), x.get('status') or ''),
        'Numéro de facture Zoho': zoho,
        'Type de client': typ,
    }


def tout(objet):
    rows, off, total = [], 0, None
    emb = f'&embed[]=cf.{CF_ZOHO}&embed[]=cf.{CF_TYPE}'
    while total is None or off < total:
        k = get(f'/{objet}?limit=100&offset={off}&order=id&direction=asc{emb}')
        total = k['pagination']['total']
        rows += [ligne(x) for x in k['data'] if x.get('number')]
        if not k['data']:
            break
        off += 100
    return rows


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 1
    factures = tout('invoices')
    avoirs = tout('credit-notes')
    sortie = {'releve': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
              'source': 'Sellsy — api.sellsy.com, factures et avoirs',
              'rows': factures + avoirs}
    with open(sys.argv[1], 'w', encoding='utf-8') as f:
        json.dump(sortie, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(factures)} factures et {len(avoirs)} avoirs relus dans Sellsy.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
