#!/usr/bin/env python3
"""État des factures relu directement dans Pennylane, en lecture seule : statut (payée, annulée, due…),
reste dû, et lettrage de la ligne client pour les factures soldées ou annulées.
Le grand livre publié reste la base ; ce relevé le met à jour pour les factures encore dans les tableaux
Monday des non payées.

  PENNYLANE_TOKEN=… python3 extraire-pennylane.py <dossier des CSV Monday> <sortie pennylane.json>
"""
import csv, json, os, subprocess, sys, time, glob, datetime, urllib.parse
from concurrent.futures import ThreadPoolExecutor
BASE = 'https://app.pennylane.com/api/external/v2/'
def appel(chemin, **p):
    d = {}
    for essai in range(5):
        r = subprocess.run(['curl', '-sS', '-m', '90', '-g', BASE + chemin + ('?' + urllib.parse.urlencode(p) if p else ''),
                            '-H', 'Authorization: Bearer ' + os.environ['PENNYLANE_TOKEN'], '-H', 'Accept: application/json'], capture_output=True, text=True)
        try:
            d = json.loads(r.stdout)
            if 'items' in d: return d
        except ValueError: d = {'brut': r.stdout[:200]}
        time.sleep(2 * (essai + 1))
    raise SystemExit('Pennylane ne répond pas : ' + str(d)[:200])
# 1. les numéros de facture des tableaux des non payées
nums = set()
for f in sorted(glob.glob(os.path.join(sys.argv[1], '*.csv'))):
    if 'payees' in os.path.basename(f).lower(): continue
    for r in csv.reader(open(f, encoding='utf-8-sig')):
        if len(r) > 1 and r[0] and r[0] != 'Name': nums.add(r[0].strip())
nums = sorted(nums)
# 2. le statut de chaque facture
F = {}
for i in range(0, len(nums), 40):
    cur = None
    while True:
        p = dict(filter=json.dumps([{'field': 'invoice_number', 'operator': 'in', 'value': nums[i:i + 40]}]), limit=100)
        if cur: p['cursor'] = cur
        d = appel('customer_invoices', **p)
        for it in d['items']: F[it['invoice_number']] = [it.get('status'), round(float(it.get('remaining_amount_with_tax') or 0), 2), 0, (it.get('updated_at') or '')[:10], it.get('id')]
        if not d.get('has_more'): break
        cur = d.get('next_cursor')
# 3. le lettrage de la ligne client des factures soldées ou annulées
def lignes(n):
    d = appel('ledger_entries/%s/ledger_entry_lines' % F[n][4], limit=50)
    return n, [x['id'] for x in d['items'] if str((x.get('ledger_account') or {}).get('number', '')).startswith('411')]
cibles = [n for n, x in F.items() if x[4] and x[0] in ('paid', 'cancelled', 'partially_paid', 'partially_cancelled')]
L = {}
with ThreadPoolExecutor(4) as ex:
    for n, ids in ex.map(lignes, cibles): L[n] = ids
ids = [i for v in L.values() for i in v]; let = {}
for k in range(0, len(ids), 80):
    cur = None
    while True:
        p = dict(filter=json.dumps([{'field': 'id', 'operator': 'in', 'value': ids[k:k + 80]}]), limit=100)
        if cur: p['cursor'] = cur
        d = appel('ledger_entry_lines', **p)
        for it in d['items']: let[it['id']] = len((it.get('lettered_ledger_entry_lines') or {}).get('ids') or [])
        if not d.get('has_more'): break
        cur = d.get('next_cursor')
for n, v in L.items(): F[n][2] = 1 if v and all(let.get(i, 0) > 0 for i in v) else 0
json.dump({'releve': datetime.date.today().isoformat(), 'source': 'Pennylane — lecture directe, en lecture seule',
           'champs': ['statut de la facture', 'reste dû', 'ligne client lettrée (1) ou non (0)', 'dernière modification'],
           'factures': {n: x[:4] for n, x in F.items()}}, open(sys.argv[2], 'w'), separators=(',', ':'), ensure_ascii=False)
print('%d factures relues dans Pennylane sur %d ; %d payées, %d annulées (dont %d non lettrées)' % (len(F), len(nums),
      sum(1 for x in F.values() if x[0] == 'paid'), sum(1 for x in F.values() if x[0] == 'cancelled'), sum(1 for x in F.values() if x[0] == 'cancelled' and not x[2])))
