#!/usr/bin/env python3
"""Grand livre clients (comptes 411) relu dans Pennylane, en lecture seule, pour la balance âgée de
l'onglet du même nom.

  PENNYLANE_TOKEN=… python3 extraire-grand-livre.py <sortie grand-livre.json>

Écrit aussi grand-livre-releve.json dans le même dossier : la date du relevé, lue par la page en premier.

Ce que retient le relevé : les à-nouveaux de l'exercice ouvert (journal AN, datés du premier jour de
l'exercice) et toutes les autres écritures à partir de ce jour. C'est ce que contient un export du grand
livre clients sur l'exercice : les colonnes portent les mêmes noms, et la page lit le fichier comme un
export déposé à la main.

Pennylane ne rend pas de lettre de lettrage : il rend, pour chaque ligne, les lignes lettrées avec elle.
La lettre posée ici est tirée de ce groupe (la plus petite référence de ligne du groupe), si bien que
toutes les lignes d'un même lettrage portent la même.
"""
import json, os, subprocess, sys, time, datetime, urllib.parse
from concurrent.futures import ThreadPoolExecutor

BASE = 'https://app.pennylane.com/api/external/v2/'


def appel(chemin, **p):
    d = {}
    for essai in range(6):
        r = subprocess.run(['curl', '-sS', '-m', '120', '-g', BASE + chemin + ('?' + urllib.parse.urlencode(p) if p else ''),
                            '-H', 'Authorization: Bearer ' + os.environ['PENNYLANE_TOKEN'], '-H', 'Accept: application/json'],
                           capture_output=True, text=True)
        try:
            d = json.loads(r.stdout)
            if 'items' in d: return d
        except ValueError:
            d = {'brut': r.stdout[:200]}
        time.sleep(3 * (essai + 1))
    raise SystemExit('Pennylane ne répond pas : ' + str(d)[:300])


def tout(chemin, **p):
    cur = None
    while True:
        q = dict(p, limit=100)
        if cur: q['cursor'] = cur
        d = appel(chemin, **q)
        yield from d['items']
        if not d.get('has_more'): return
        cur = d.get('next_cursor')


filtre = lambda *f: json.dumps([{'field': a, 'operator': o, 'value': v} for a, o, v in f])
fr = lambda s: '%s/%s/%s' % (s[8:10], s[5:7], s[0:4]) if s and len(s) >= 10 else ''

# 1. les journaux et le jour d'ouverture de l'exercice : le dernier 1er juillet qui porte des à-nouveaux
JOURNAUX = {j['id']: (j.get('code') or '') for j in tout('journals')}
AN = [i for i, c in JOURNAUX.items() if c.upper() == 'AN']
auj = datetime.date.today()
ouverture = None
for recul in range(0, 4):
    a = (auj.year if auj.month >= 7 else auj.year - 1) - recul
    jour = '%d-07-01' % a
    if AN and appel('ledger_entry_lines', limit=1, filter=filtre(('journal_id', 'in', [str(i) for i in AN]),
                                                                   ('date', 'eq', jour)))['items']:
        ouverture = jour
        break
if not ouverture: raise SystemExit('Aucun à-nouveau trouvé : le jour d’ouverture de l’exercice est inconnu.')
print('exercice ouvert le', ouverture)

# 2. les comptes clients
comptes = {c['id']: c for c in tout('ledger_accounts', filter=filtre(('number', 'start_with', '411')))
           if str(c.get('number', '')).startswith('411')}
print('comptes 411 :', len(comptes))

# 3. leurs écritures depuis l'ouverture, par lots de comptes
ids = [str(i) for i in comptes]
lots = [ids[i:i + 150] for i in range(0, len(ids), 150)]
def lignes_de(lot):
    return list(tout('ledger_entry_lines', filter=filtre(('ledger_account_id', 'in', lot), ('date', 'gteq', ouverture))))
with ThreadPoolExecutor(4) as ex:
    lignes = [l for r in ex.map(lignes_de, lots) for l in r]
print('écritures :', len(lignes))

# 4. les pièces : libellé, numéro de facture, numéro de pièce, échéance
pieces_ids = sorted({str((l.get('ledger_entry') or {}).get('id')) for l in lignes if l.get('ledger_entry')})
def pieces_de(lot):
    return list(tout('ledger_entries', filter=filtre(('id', 'in', lot))))
with ThreadPoolExecutor(4) as ex:
    PIECES = {p['id']: p for r in ex.map(pieces_de, [pieces_ids[i:i + 100] for i in range(0, len(pieces_ids), 100)]) for p in r}
print('pièces :', len(PIECES))

# 5. les lignes, sous les noms de colonnes d'un export du grand livre
rows = []
for l in sorted(lignes, key=lambda x: (x.get('date') or '', x['id'])):
    c = comptes.get((l.get('ledger_account') or {}).get('id'), {})
    p = PIECES.get((l.get('ledger_entry') or {}).get('id'), {})
    groupe = ((l.get('lettered_ledger_entry_lines') or {}).get('ids') or [])
    lettre = format(min(groupe + [l['id']]), 'x') if groupe else ''
    rows.append({
        'N° de compte': c.get('number', ''),
        'Libellé de compte': c.get('label', ''),
        'Date': fr(l.get('date')),
        'Journal': JOURNAUX.get((l.get('journal') or {}).get('id'), ''),
        'Libellé de pièce': p.get('label', ''),
        'Libellé de ligne': l.get('label') or '',
        'N° de pièce': p.get('piece_number') or '',
        'N° de facture': p.get('invoice_number') or '',
        'Let.': lettre,
        'Débit': float(l.get('debit') or 0),
        'Crédit': float(l.get('credit') or 0),
        'Date d’échéance': fr(p.get('due_date')),
        'Date d’enregistrement': fr((l.get('created_at') or '')[:10]),
    })
solde = round(sum(r['Débit'] - r['Crédit'] for r in rows), 2)
releve = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
# une fiche de quelques octets à côté : la page la lit d'abord, et ne télécharge le grand livre que s'il est nouveau
json.dump({'releve': releve, 'lignes': len(rows), 'solde': solde},
          open(os.path.join(os.path.dirname(os.path.abspath(sys.argv[1])), 'grand-livre-releve.json'), 'w'))
json.dump({'releve': releve,
           'source': 'Pennylane — grand livre clients (411), exercice ouvert le ' + fr(ouverture) + ', à-nouveaux compris',
           'ouverture': ouverture, 'solde': solde, 'rows': rows},
          open(sys.argv[1], 'w'), ensure_ascii=False, separators=(',', ':'))
print('lignes écrites :', len(rows), '· solde des comptes clients :', solde)
