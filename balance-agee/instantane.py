# Reconstitue parametres.json (liste de {id,data}) et complements.json (liste plate)
# a partir des documents exportes de la base de l'artefact.
import json, os, sys
src, dst = sys.argv[1], sys.argv[2]
def charge(d):
    if not os.path.isdir(d): return []
    out = []
    for n in sorted(os.listdir(d)):
        if not n.endswith('.json'): continue
        with open(os.path.join(d, n), encoding='utf-8') as f:
            out.append((n[:-5], json.load(f)))
    return out
par = [{'id': i, 'data': d} for i, d in charge(os.path.join(src, 'parametres'))]
com = [d for _, d in charge(os.path.join(src, 'complements'))]
dec = [d for _, d in charge(os.path.join(src, 'decisions'))]
for nom, obj in (('parametres.json', par), ('complements.json', com), ('decisions.json', dec)):
    with open(os.path.join(dst, nom), 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    print('%-20s %d entree(s)' % (nom, len(obj)))
