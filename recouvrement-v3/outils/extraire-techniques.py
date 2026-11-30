#!/usr/bin/env python3
"""Numéros des factures présentes dans Monday uniquement dans un groupe « Technique » ou d'archive.

L'export quotidien écarte ces groupes : sans cette liste, le contrôle Sellsy croit ces factures absentes de Monday
alors qu'elles y sont (par exemple « Technique - Pas encore à échéance »). Lecture seule.

  MONDAY_TOKEN=… python3 extraire-techniques.py <sortie techniques.json>
"""
import json, os, subprocess, sys, time, datetime, re
TABLEAUX = ['1818713092', '1817877566', '1840539926', '5099882263', '1909949610', '1912012437', '1912012068', '1912012597']
def monday(q, v=None):
    for essai in range(5):
        r = subprocess.run(['curl', '-sS', '-m', '120', '-X', 'POST', 'https://api.monday.com/v2', '-H', 'Authorization: ' + os.environ['MONDAY_TOKEN'],
                            '-H', 'Content-Type: application/json', '-H', 'API-Version: 2024-10', '-d', json.dumps({'query': q, 'variables': v or {}})], capture_output=True, text=True)
        try:
            d = json.loads(r.stdout)
            if d.get('data') and not d.get('errors'): return d
        except Exception: pass
        time.sleep(12)
    raise SystemExit('lecture de Monday impossible')
technique = lambda g: bool(re.search(r'technique|archiv', g, re.I))
ailleurs, tech, tampon = set(), {}, set()
for b in TABLEAUX:
    d = monday('query($b:[ID!]){ boards(ids:$b){ items_page(limit:500){ cursor items{ name group{ title } } } } }', {'b': [b]})['data']['boards'][0]['items_page']
    while True:
        for it in d['items']:
            n = it['name'].strip()
            if b == '1818713092': tampon.add(n)
            if technique(it['group']['title']): tech.setdefault(n, it['group']['title'])
            else: ailleurs.add(n)
        if not d['cursor']: break
        d = monday('query($c:String!){ next_items_page(limit:500, cursor:$c){ cursor items{ name group{ title } } } }', {'c': d['cursor']})['data']['next_items_page']
# Une copie technique sur les tableaux ADV ou Recouvrement ne suffit pas : la facture doit avoir sa ligne en zone tampon.
seules = {n: g for n, g in tech.items() if n not in ailleurs and n in tampon}
json.dump({'releve': datetime.datetime.now().strftime('%Y-%m-%dT%H:%M'), 'source': 'Monday — factures présentes uniquement dans un groupe technique ou d’archive',
           'factures': seules}, open(sys.argv[1], 'w'), ensure_ascii=False)
print(len(seules), 'factures présentes uniquement dans un groupe technique')
