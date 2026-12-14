# Récupère les dates de formation et de facturation que portent les classeurs
# déjà remis. Elles ne remplacent RIEN : elles ne comblent que les vides.
import sys, json, openpyxl, datetime

def jour(v):
    if v is None: return None
    if isinstance(v, (datetime.datetime, datetime.date)):
        return '%02d/%02d/%04d' % (v.day, v.month, v.year)
    s = str(v).strip()
    return s if s and s.lower() not in ('none', 'nat', '') else None

dates, desaccords, lus = {}, [], 0
for chemin in sys.argv[2:]:
    wb = openpyxl.load_workbook(chemin, read_only=True, data_only=True)
    ws = wb['Détail ligne à ligne']
    it = ws.iter_rows(values_only=True)
    hdr = list(next(it))
    col = {n: i for i, n in enumerate(hdr) if n}
    iNum = col['N° de facture']
    iD, iF, iFa = (col['Date de début de formation'], col['Date de fin de formation'],
                   col['Date de facture (facturation)'])
    for r in it:
        lus += 1
        num = (str(r[iNum]).strip() if r[iNum] is not None else '')
        if not num or num.lower() == 'none': continue
        d, f, fa = jour(r[iD]), jour(r[iF]), jour(r[iFa])
        if not (d or f or fa): continue
        e = dates.setdefault(num, {'numero': num, 'dateDebutFormation': None,
                                   'dateFinFormation': None, 'dateFacture': None})
        for champ, val in (('dateDebutFormation', d), ('dateFinFormation', f),
                           ('dateFacture', fa)):
            if val is None: continue
            if e[champ] is None: e[champ] = val
            elif e[champ] != val:
                desaccords.append({'numero': num, 'champ': champ,
                                   'garde': e[champ], 'autre': val})
with open(sys.argv[1], 'w', encoding='utf-8') as fh:
    json.dump(sorted(dates.values(), key=lambda x: x['numero']), fh,
              ensure_ascii=False, indent=1)
n3 = sum(1 for x in dates.values() if x['dateFinFormation'])
print('lignes lues                      : %d' % lus)
print('factures datées                  : %d' % len(dates))
print('  dont une fin de formation      : %d' % n3)
print('  dont un début de formation     : %d' % sum(1 for x in dates.values() if x['dateDebutFormation']))
print('  dont une date de facturation   : %d' % sum(1 for x in dates.values() if x['dateFacture']))
print('désaccords entre les deux classeurs : %d' % len(desaccords))
for x in desaccords[:10]:
    print('   %-22s %-20s garde %s, l’autre dit %s' % (x['numero'], x['champ'], x['garde'], x['autre']))
