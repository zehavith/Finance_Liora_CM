# REPRENDRE UN CLASSEUR REMIS AUX COMMISSAIRES AUX COMPTES.
#
# « On doit toujours, toujours, toujours être l'image à date avec les infos de
# la date. C'est une règle de base. » — 16/12/2026
#
# Une balance remise à une date est le SEUL document qui dise ce qui était
# pointé et comment c'était classé ce jour-là : l'export comptable ne porte
# que le lettrage d'aujourd'hui, sans aucun historique. Ce script range donc
# un classeur remis dans les trois fichiers que la chaîne relit :
#
#   depot-classeurs/lettrage-classeurs.json    par date d'arrêté
#   depot-classeurs/classement-classeurs.json  une liste, fusionnée
#   depot-classeurs/dates-classeurs.json       une liste, fusionnée
#
# Il FUSIONNE : les dates déjà rangées ne sont pas perdues, et un désaccord
# entre deux classeurs sur une même facture est signalé, jamais tranché tout
# seul.
#
#   python3 -I classeurs/reprendre.py 2026-11-30 <classeur.xlsx>
#
import sys, json, os, datetime
import openpyxl

if len(sys.argv) < 3:
    sys.exit('usage : python3 -I classeurs/reprendre.py AAAA-MM-JJ <classeur.xlsx>')
ARRETE, CHEMIN = sys.argv[1], sys.argv[2]
try:
    datetime.date(*(int(x) for x in ARRETE.split('-')))
except Exception:
    sys.exit('la date d’arrêté s’écrit AAAA-MM-JJ, par exemple 2026-11-30')
DOSSIER = 'depot-classeurs'

def jour(v):
    if v is None: return None
    if isinstance(v, (datetime.datetime, datetime.date)):
        return '%02d/%02d/%04d' % (v.day, v.month, v.year)
    s = str(v).strip()
    return s if s and s.lower() not in ('none', 'nat', '') else None

def nb(v):
    try: return '%.2f' % float(str(v).replace(' ', '').replace(' ', '').replace(',', '.'))
    except Exception: return '0.00'

def txt(v):
    return '' if v is None else str(v).strip()

def charger(nom, vide):
    try:
        with open(os.path.join(DOSSIER, nom), encoding='utf8') as f: return json.load(f)
    except Exception: return vide

# LA SOURCE EST UN CLASSEUR QU'ELLE A REMIS, JAMAIS UN ARRÊTÉ.
#
# « le but c'est que tu aies une base pour réfléchir pour garder la même
# direction quelle que soit la nouvelle balance âgée demandée, pas que tu les
# figes sur l'appli ! », 16/12/2026.
#
# Reprendre un arrêté que la chaîne a elle-même construit ne serait pas une
# base : ce serait recopier sa propre sortie et la figer. Seule une balance
# REMISE est un document indépendant, et c'est le seul qui dise ce qui était
# pointé ce jour-là, puisque l'export comptable ne porte que le lettrage
# d'aujourd'hui. Les arrêtés publiés servent autrement, par l'apprentissage :
# chaque ligne déjà classée y compte UNE VOIX, par identifiant de tiers et par
# numéro de compte, et la clé n'enseigne que si toutes ses voix disent la même
# chose. Au moindre désaccord elle n'enseigne RIEN et part en « désaccords à
# trancher ». Aucune date ne l'emporte sur une autre.
wb = openpyxl.load_workbook(CHEMIN, read_only=True, data_only=True)
if 'Détail ligne à ligne' not in wb.sheetnames:
    sys.exit('ce classeur n’a pas d’onglet « Détail ligne à ligne » : '
             'ce n’est pas une balance âgée remise.')
ws = wb['Détail ligne à ligne']
it = ws.iter_rows(values_only=True)
hdr = list(next(it))
col = {n: i for i, n in enumerate(hdr) if n}
for c in ('N° de compte', 'Date', 'N° de pièce', 'Libellé de pièce', 'Libellé de ligne',
          'Let.', 'Débit', 'Crédit', 'N° de facture', 'Type de financement'):
    if c not in col: sys.exit('colonne absente du classeur : ' + c)

lettrage, lus = {}, 0
classement, dejaCl = [], {}
for x in charger('classement-classeurs.json', []):
    dejaCl[x.get('numero', '')] = x
dates = {}
for x in charger('dates-classeurs.json', []):
    dates[x.get('numero', '')] = x
desaccords = []

for r in it:
    lus += 1
    cle = '|'.join([txt(r[col['N° de compte']]), jour(r[col['Date']]) or '',
                    txt(r[col['N° de pièce']]), txt(r[col['Libellé de pièce']]),
                    txt(r[col['Libellé de ligne']]),
                    nb(r[col['Débit']]), nb(r[col['Crédit']])])
    # « (non lettré) » est ce que le classeur ÉCRIT pour une case vide : la
    # chaîne, elle, attend une chaîne vide, et une ligne mal traduite ici
    # passerait pour lettrée dans un lot qui s'appelle « (non lettré) ».
    lot = txt(r[col['Let.']])
    if lot in ('(non lettré)', '(non lettre)'): lot = ''
    lettrage.setdefault(cle, []).append(lot)

    num = txt(r[col['N° de facture']])
    if num and num.lower() != 'none':
        disp = txt(r[col['Type de financement']])
        if disp and num not in dejaCl:
            dejaCl[num] = {'numero': num, 'dispositif': disp,
                           'tiers': txt(r[col.get('Tiers', col['N° de compte'])]),
                           'compte': txt(r[col['N° de compte']]),
                           'origine': txt(r[col.get('Origine du classement', col['N° de facture'])])}
        elif disp and dejaCl[num].get('dispositif') != disp:
            desaccords.append((num, dejaCl[num].get('dispositif'), disp, 'classement'))

        d = jour(r[col.get('Date de début de formation', -1)]) if 'Date de début de formation' in col else None
        f = jour(r[col.get('Date de fin de formation', -1)]) if 'Date de fin de formation' in col else None
        fa = jour(r[col.get('Date de facture (facturation)', -1)]) if 'Date de facture (facturation)' in col else None
        if d or f or fa:
            e = dates.setdefault(num, {'numero': num, 'dateDebutFormation': None,
                                       'dateFinFormation': None, 'dateFacture': None})
            for champ, val in (('dateDebutFormation', d), ('dateFinFormation', f), ('dateFacture', fa)):
                if val is None: continue
                if e[champ] is None: e[champ] = val
                elif e[champ] != val: desaccords.append((num, e[champ], val, champ))

tout = charger('lettrage-classeurs.json', {})
tout[ARRETE] = {'source': os.path.basename(CHEMIN), 'lignes': lus, 'lettrage': lettrage}
os.makedirs(DOSSIER, exist_ok=True)
for nom, obj in (('lettrage-classeurs.json', tout),
                 ('classement-classeurs.json', sorted(dejaCl.values(), key=lambda x: x['numero'])),
                 ('dates-classeurs.json', sorted(dates.values(), key=lambda x: x['numero']))):
    with open(os.path.join(DOSSIER, nom), 'w', encoding='utf8') as f:
        json.dump(obj, f, ensure_ascii=False)

print('classeur repris : %s' % os.path.basename(CHEMIN))
print('  arrêté %s — %d ligne(s) lues, %d clé(s) de lettrage' % (ARRETE, lus, len(lettrage)))
print('  dates couvertes à présent : %s' % ', '.join(sorted(tout)))
print('  classements : %d factures · dates : %d factures' % (len(dejaCl), len(dates)))
if desaccords:
    print('  ATTENTION : %d désaccord(s) avec ce qui était déjà rangé — '
          'rien n’a été écrasé, le premier rangé a été gardé :' % len(desaccords))
    for n, a, b, q in desaccords[:20]:
        print('      %-24s %-10s déjà %r, ce classeur dit %r' % (n, q, a, b))
else:
    print('  aucun désaccord avec ce qui était déjà rangé')
