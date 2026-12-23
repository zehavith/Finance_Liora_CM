#!/bin/bash
# Construit un arrêté à une date AVEC LE GRAND LIVRE ET LA FACTURATION LUS EN
# DIRECT — quand le grand livre déposé s'arrête avant la date demandée.
#
#   node grand-livre-pennylane.js --vers /chemin/gl
#   node facturation-sellsy.js    --vers /chemin/sellsy
#   bash arreter-direct.sh 2026-12-22 /chemin/gl/balance-nouvelle.xlsx /chemin/sellsy
#
# C'est arreter.sh, à deux fichiers près : le grand livre et les deux exports
# Sellsy viennent des dossiers donnés en argument (chemins ABSOLUS), pas des
# dépôts. Tout le reste est identique — mêmes règles, mêmes réglages, mêmes
# arrêtés publiés pour apprendre, même LOT_CREDIT_SEUL.
#
# LES DÉPÔTS EN PLACE NE SONT PAS TOUCHÉS. La balance du jour reste celle du
# grand livre déposé ; seul art/arretes/balance-AAAA-MM-JJ.json est écrit.
#
# Pourquoi il existe : un arrêté se fait « comme si on avait créé l'arrêté le
# jour même ». Le 23/12/2026 elle a demandé l'arrêté du 22/12 alors que le
# grand livre déposé datait du 14/12 : arreter.sh aurait rendu l'état du 14,
# vieilli de huit jours, sans une seule écriture du 15 au 22.
#
# Le fichier des échéances de l'alternance reste celui du dépôt : les dates de
# contrat ne sont ni dans Pennylane ni dans Sellsy. Une facture d'alternance
# émise après ce dépôt se date donc à sa date de facture, faute de mieux.
set -e
DATE="$1"; GL="$2"; SE="$3"
[ -n "$DATE" ] && [ -f "$GL" ] && [ -f "$SE/sellsy.csv" ] && [ -f "$SE/avoirs.csv" ] || {
  echo "usage : bash arreter-direct.sh AAAA-MM-JJ /abs/balance-nouvelle.xlsx /abs/dossier-sellsy" >&2; exit 2; }
SRC="$(cd "$(dirname "$0")" && pwd)"
TRAVAIL=$(mktemp -d "${TMPDIR:-/tmp}/arrete-direct-XXXXXX")
cd "$TRAVAIL"
mkdir depot-nouvelle depot-sellsy
ln -s "$GL" depot-nouvelle/balance-nouvelle.xlsx
ln -s "$SE/sellsy.csv" depot-sellsy/sellsy.csv
ln -s "$SE/avoirs.csv" depot-sellsy/avoirs.csv
for d in depot-ancienne depot-ech depot-pennylane depot-classeurs; do
  [ -e "$SRC/$d" ] && ln -s "$SRC/$d" . || true
done
for f in Reference-septembre.xlsx complements.json decisions.json mandats.json parametres.json pointages.json principale.json; do
  [ -e "$SRC/$f" ] && ln -s "$SRC/$f" . || true
done
mkdir -p art
[ -d "$SRC/art/arretes" ] && ln -s "$SRC/art/arretes" art/arretes || true
export LOT_CREDIT_SEUL=1
echo "=== arrêté au $DATE, sources lues en direct · $TRAVAIL"
JOURNAL="$TRAVAIL/construction.log"
set -o pipefail
node --max-old-space-size=6000 "$SRC/construire.js" --arrete "$DATE" > "$JOURNAL" 2>&1
grep -E "ATTENTION|AVERTISSEMENT|ÉCHEC|ERREUR|comme au jour|lot sans contrepartie|lettrage repris|pointages tenus|n’ont pas retrouvé de créance" "$JOURNAL" || true
tail -22 "$JOURNAL"
mkdir -p "$SRC/art/arretes"
cp art/balance.json "$SRC/art/arretes/balance-$DATE.json"
echo "déposé : art/arretes/balance-$DATE.json  ($(du -h "$SRC/art/arretes/balance-$DATE.json" | cut -f1))"
cd /
rm -rf "$TRAVAIL"
