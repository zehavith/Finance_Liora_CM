#!/usr/bin/env python3
"""Relevé de compte de chaque dossier contentieux qui n'en a pas, déposé dans Monday.

Un passage, sans rien demander à personne :

  1. lit dans Monday les dossiers contentieux en financement personnel — les mêmes que la page
     « Contentieux Liora » ;
  2. pour chacun dont la colonne « Relevé comptable » est vide, relit le compte client dans le
     grand livre Pennylane et met le relevé en page, à la forme des relevés déjà remis au service ;
  3. dépose le PDF dans la colonne.

Un dossier qui a déjà son relevé n'est jamais retouché : seul un dossier nouveau, ou jamais
servi, donne du travail. Une facture absente de Pennylane est dite absente, et le passage
suivant la reverra.

Pennylane n'est que lu. Dans Monday, seule une colonne de fichier VIDE reçoit un fichier —
relue juste avant le dépôt, pour ne jamais en déposer deux.

  python3 releves.py                      tous les dossiers sans relevé
  python3 releves.py --essai              dit ce qu'il ferait, ne dépose rien
  python3 releves.py --seulement FACT-…   un seul dossier (répétable)
  python3 releves.py --sortie DOSSIER     où écrire les PDF et le compte rendu
  python3 releves.py --lignes FACT-…      écrit seulement les lignes du relevé, en JSON (contrôle)

Codes de sortie : 0 tout s'est bien passé · 1 au moins un dossier en erreur · 2 passage impossible
(jeton absent, Monday ou Pennylane injoignable).
"""

from __future__ import annotations

import argparse
import html
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import commun  # noqa: E402

# La mise en page est celle des relevés remis au service le 10/12/2026, que la responsable a
# relus : en-tête, client, compte, période, le tableau du grand livre, total et sous-total. Rien
# d'autre — ni note, ni mention d'origine.
CSS = """@page{size:A4;margin:14mm 12mm 16mm}
*{box-sizing:border-box}body{font:9.5pt/1.35 Helvetica,Arial,sans-serif;color:#1c2530;margin:0}
.haut{display:flex;justify-content:space-between;font-size:8pt;color:#333;margin-bottom:22px}
h1{font-size:19pt;margin:0 0 14px;font-weight:700}
dl{display:grid;grid-template-columns:150px 1fr;gap:1px 0;font-size:8.5pt;margin:0 0 18px}dt{text-transform:uppercase}dd{margin:0}
h2{font-size:11.5pt;font-weight:400;margin:0}
table{border-collapse:collapse;width:100%;font-size:8.5pt;margin-top:3px;border:1px solid #c9ced6}
th{text-align:left;font-weight:400;padding:3px 8px;border-bottom:1px solid #c9ced6}
td{padding:6px 8px;vertical-align:top}th.n,td.n{text-align:right;white-space:nowrap;border-left:1px solid #c9ced6}
tr.cpt td{border-bottom:1px solid #c9ced6;padding:3px 8px 3px 22px}
td.d{padding-left:22px;white-space:nowrap}
.l{display:inline-block;min-width:15px;text-align:center;background:#f5c6ef;border-radius:3px;padding:0 3px;font-size:8pt}
tr.tot td{background:#343d4a;color:#fff;font-weight:700;padding:3px 8px}tr.st td{padding:3px 8px}
tr{page-break-inside:avoid}"""

# Le journal des à-nouveaux reporte, à l'ouverture d'un exercice, des pièces déjà listées à leur
# date : les garder les compterait deux fois dans le relevé.
JOURNAL_A_NOUVEAUX = "AN"

IMPRESSION = """
const { chromium } = require('playwright');
(async () => {
  const [source, cible] = process.argv.slice(2);
  const navigateur = await chromium.launch();
  try {
    const page = await navigateur.newPage();
    await page.goto('file://' + source, { waitUntil: 'load' });
    await page.pdf({ path: cible, format: 'A4', printBackground: true });
  } finally { await navigateur.close(); }
})().catch((e) => { console.error(String(e)); process.exit(1); });
"""


class Absente(Exception):
    """La facture n'est pas dans Pennylane : pas une panne, un fait à rapporter."""


def _francais(valeur: float) -> str:
    return f"{valeur:,.2f}".replace(",", " ").replace(".", ",")


def _jour(iso: str) -> str:
    return "/".join(reversed((iso or "")[:10].split("-")))


def _lettre(rang: int) -> str:
    """A, B, … Z, AA, AB : la lettre d'un lettrage, dans l'ordre où ils apparaissent."""
    code = ""
    while True:
        code = chr(65 + rang % 26) + code
        rang = rang // 26 - 1
        if rang < 0:
            return code


def lignes_du_compte(reference: str) -> dict:
    """Le compte client qui porte la facture, et toutes ses lignes du grand livre."""
    factures = commun.pennylane(
        "customer_invoices", limit=5,
        filter=json.dumps([{"field": "invoice_number", "operator": "eq", "value": reference}]),
    ).get("items") or []
    factures = [f for f in factures if (f.get("invoice_number") or "").strip() == reference]
    if not factures:
        raise Absente(f"{reference} n'est pas dans Pennylane.")
    ecriture = (factures[0].get("ledger_entry") or {}).get("id")
    if not ecriture:
        raise Absente(f"{reference} est dans Pennylane mais n'est pas encore comptabilisée.")

    de_la_facture = commun.pennylane(f"ledger_entries/{ecriture}/ledger_entry_lines", limit=50).get("items") or []
    if not de_la_facture:
        # Une facture reprise d'un ancien outil : Pennylane la connaît, archivée, mais son
        # écriture est vide. Aucun compte client ne s'en déduit.
        raise Absente(f"{reference} est archivée dans Pennylane, sans écriture au grand livre.")
    client = next((ligne for ligne in de_la_facture
                   if str((ligne.get("ledger_account") or {}).get("number", "")).startswith("411")), None)
    if client is None:
        raise Absente(f"L'écriture de {reference} ne porte aucun compte client (411).")
    compte = commun.pennylane(f"ledger_accounts/{client['ledger_account']['id']}")

    brutes = commun.toutes_les_pages(
        "ledger_entry_lines",
        filter=json.dumps([{"field": "ledger_account_id", "operator": "eq", "value": compte["id"]}]),
    )

    journaux: dict[int, str] = {}
    for identifiant in {(ligne.get("journal") or {}).get("id") for ligne in brutes} - {None}:
        journaux[identifiant] = (commun.pennylane(f"journals/{identifiant}").get("code") or "").strip()

    # Une ligne de banque n'a pas de libellé à elle : c'est celui de son écriture.
    sans_libelle = sorted({(ligne.get("ledger_entry") or {}).get("id") for ligne in brutes
                           if not (ligne.get("label") or "").strip()} - {None})
    libelles: dict[int, str] = {}
    with ThreadPoolExecutor(4) as fil:
        for identifiant, charge in zip(sans_libelle, fil.map(
                lambda i: commun.pennylane(f"ledger_entries/{i}"), sans_libelle)):
            libelles[identifiant] = (charge.get("label") or "").strip()

    lignes = []
    for ligne in brutes:
        entree = (ligne.get("ledger_entry") or {}).get("id")
        lettrees = sorted((ligne.get("lettered_ledger_entry_lines") or {}).get("ids") or [])
        lignes.append({
            "id": ligne["id"],
            "date": (ligne.get("date") or "")[:10],
            "journal": journaux.get((ligne.get("journal") or {}).get("id"), ""),
            # Un libellé de banque arrive parfois sur deux lignes : une seule ici.
            "libelle": " ".join(((ligne.get("label") or "").strip() or libelles.get(entree, "")).split()),
            "montant": round(float(ligne.get("debit") or 0) - float(ligne.get("credit") or 0), 2),
            "ecriture": entree,
            "lettrage": lettrees,
        })
    return {
        "ref": reference,
        "compte": str(compte.get("number") or ""),
        "libelle_compte": (compte.get("label") or "").strip(),
        "ecriture_de_la_facture": ecriture,
        "lignes": lignes,
    }


def page_du_releve(releve: dict, au: date) -> tuple[str, dict]:
    """Le relevé mis en page, et ses totaux."""
    montants = {ligne["id"]: ligne["montant"] for ligne in releve["lignes"]}
    retenues = sorted((ligne for ligne in releve["lignes"] if ligne["journal"] != JOURNAL_A_NOUVEAUX),
                      key=lambda ligne: (ligne["date"], ligne["ecriture"] or 0, ligne["id"]))

    groupes: list[tuple] = []
    for ligne in retenues:
        cle = tuple(ligne["lettrage"])
        if cle and cle not in groupes:
            groupes.append(cle)

    solde = debit = credit = 0.0
    rangs = []
    for ligne in retenues:
        montant = ligne["montant"]
        solde += montant
        debit += max(montant, 0)
        credit += max(-montant, 0)
        marque = ""
        cle = tuple(ligne["lettrage"])
        if cle:
            code = _lettre(groupes.index(cle))
            # Majuscule : les écritures lettrées ensemble se soldent. Minuscule : lettrage partiel.
            reste = sum(montants.get(identifiant, 0.0) for identifiant in cle)
            connu = all(identifiant in montants for identifiant in cle)
            marque = f'<span class="l">{code if (not connu or abs(reste) < 0.005) else code.lower()}</span>'
        rangs.append(
            f'<tr><td class="d">{_jour(ligne["date"])}</td><td>{html.escape(ligne["journal"])}</td>'
            f'<td>{html.escape(ligne["libelle"])}</td><td>{marque}</td>'
            f'<td class="n">{_francais(montant) if montant > 0 else ""}</td>'
            f'<td class="n">{_francais(-montant) if montant < 0 else ""}</td>'
            f'<td class="n">{_francais(solde)}</td></tr>')

    nom = html.escape(releve["libelle_compte"])
    compte = html.escape(releve["compte"])
    page = f"""<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Relevé {compte}</title><style>{CSS}</style></head><body>
<div class="haut"><span>DATASCIENTEST</span><span>Relevé de compte client (en euros)</span></div>
<h1>Relevé de compte client</h1>
<dl><dt>Client</dt><dd>{nom}</dd><dt>Compte</dt><dd>{compte}</dd><dt>Période</dt><dd>jusqu'au {au:%d/%m/%Y}</dd></dl>
<h2>4 - Tiers</h2><h2>41 - Clients et comptes rattachés</h2>
<table><thead><tr><th>Date</th><th>Jour.</th><th>Libellé</th><th>Lett.</th><th class="n">Débit</th><th class="n">Crédit</th><th class="n">Solde</th></tr></thead>
<tbody><tr class="cpt"><td colspan="7">{compte} - {nom.upper()}</td></tr>{"".join(rangs)}
<tr class="tot"><td colspan="4">TOTAL {compte} {nom.upper()}</td><td class="n">{_francais(debit)}</td><td class="n">{_francais(credit)}</td><td class="n">{_francais(solde)}</td></tr>
<tr class="st"><td colspan="4">SOUS-TOTAL 41</td><td class="n">{_francais(debit)}</td><td class="n">{_francais(credit)}</td><td class="n">{_francais(solde)}</td></tr></tbody></table>
</body></html>"""
    return page, {"lignes": len(retenues), "debit": round(debit, 2), "credit": round(credit, 2),
                  "solde": round(solde, 2)}


def controler(releve: dict) -> list[str]:
    """Ce qui interdit de déposer le relevé. Une liste vide : il peut partir."""
    motifs = []
    retenues = [ligne for ligne in releve["lignes"] if ligne["journal"] != JOURNAL_A_NOUVEAUX]
    if not retenues:
        motifs.append("le compte n'a aucune écriture hors à-nouveaux")
    # Le relevé doit porter la facture du dossier : son écriture, ou à défaut son numéro dans un
    # libellé (une facture antérieure à l'exercice n'y figure que par son report).
    cite = any(ligne["ecriture"] == releve["ecriture_de_la_facture"] for ligne in releve["lignes"]) or any(
        releve["ref"] in ligne["libelle"] for ligne in releve["lignes"])
    if not cite:
        motifs.append(f"aucune ligne du compte ne porte {releve['ref']}")
    if not releve["compte"].startswith("411"):
        motifs.append(f"le compte {releve['compte']} n'est pas un compte client")
    if any(not ligne["date"] for ligne in retenues):
        motifs.append("une écriture n'a pas de date")
    if any(not ligne["journal"] for ligne in retenues):
        motifs.append("une écriture n'a pas de journal")
    return motifs


def imprimer(page: str, cible: Path) -> None:
    """La page en PDF, par le Chromium de l'environnement."""
    with tempfile.TemporaryDirectory(prefix="releve-") as provisoire:
        source = Path(provisoire) / "releve.html"
        source.write_text(page, encoding="utf-8")
        script = Path(provisoire) / "imprimer.js"
        script.write_text(IMPRESSION, encoding="utf-8")
        resultat = subprocess.run(  # noqa: S603, S607
            ["node", str(script), str(source), str(cible)], capture_output=True, text=True, timeout=180, check=False)
    if resultat.returncode != 0 or not cible.is_file() or cible.stat().st_size < 3000:
        raise commun.Arret("Le PDF n'a pas pu être produit : " + (resultat.stderr or "sortie vide").strip()[:200])


def nom_du_fichier(dossier: dict) -> str:
    return commun.nom_de_fichier(f"Releve de compte - {dossier['nom'] or 'client'} - {dossier['ref']}") + ".pdf"


def traiter(dossier: dict, sortie: Path, essai: bool, au: date) -> dict:
    """Un dossier, de la lecture du compte au dépôt. Renvoie ce qui s'est passé."""
    bilan = {"ref": dossier["ref"], "nom": dossier["nom"], "ligne": dossier["ligne"]}
    try:
        releve = lignes_du_compte(dossier["ref"])
    except Absente as exc:
        return {**bilan, "etat": "absent", "motif": str(exc)}
    motifs = controler(releve)
    if motifs:
        return {**bilan, "etat": "refuse", "motif": " ; ".join(motifs), "compte": releve["compte"]}

    page, totaux = page_du_releve(releve, au)
    fichier = sortie / nom_du_fichier(dossier)
    imprimer(page, fichier)
    bilan.update(compte=releve["compte"], fichier=fichier.name, taille=fichier.stat().st_size, **totaux)
    if essai:
        return {**bilan, "etat": "essai"}

    # Relue à l'instant : quelqu'un a pu déposer un relevé depuis le début du passage.
    if commun.colonne_de_la_ligne(dossier["ligne"], commun.COLONNE_RELEVE):
        return {**bilan, "etat": "deja", "motif": "un relevé a été déposé entre-temps"}
    commun.deposer_fichier(dossier["ligne"], commun.COLONNE_RELEVE, fichier, fichier.name)
    if not commun.colonne_de_la_ligne(dossier["ligne"], commun.COLONNE_RELEVE):
        return {**bilan, "etat": "refuse", "motif": "Monday a accepté l'envoi mais la colonne est restée vide"}
    return {**bilan, "etat": "depose"}


def main() -> int:
    lecteur = argparse.ArgumentParser(description="Relevés de compte des dossiers contentieux sans relevé.")
    lecteur.add_argument("--essai", action="store_true", help="ne dépose rien dans Monday")
    lecteur.add_argument("--seulement", action="append", default=[], metavar="FACT-…")
    lecteur.add_argument("--sortie", default="")
    lecteur.add_argument("--lignes", default="", metavar="FACT-…",
                         help="écrit les lignes du relevé en JSON sur la sortie standard, et s'arrête")
    demande = lecteur.parse_args()

    try:
        if demande.lignes:
            json.dump(lignes_du_compte(demande.lignes), sys.stdout, ensure_ascii=False)
            return 0

        sortie = Path(demande.sortie or tempfile.mkdtemp(prefix="releves-"))
        sortie.mkdir(parents=True, exist_ok=True)
        dossiers = commun.dossiers_personnels()
        voulus = {re.sub(r"\s+", "", r).upper() for r in demande.seulement}
        a_faire = [d for d in dossiers if not d["releve"] and (not voulus or d["ref"].upper() in voulus)]
        print(f"{len(dossiers)} dossiers contentieux en financement personnel ; "
              f"{sum(1 for d in dossiers if d['releve'])} ont déjà leur relevé ; {len(a_faire)} à faire"
              + (" (essai : rien ne sera déposé)" if demande.essai else "") + ".", flush=True)

        au = date.today()
        bilans = []
        for dossier in a_faire:
            try:
                bilan = traiter(dossier, sortie, demande.essai, au)
            except commun.Arret as exc:
                bilan = {"ref": dossier["ref"], "nom": dossier["nom"], "ligne": dossier["ligne"],
                         "etat": "erreur", "motif": str(exc)}
            bilans.append(bilan)
            detail = {"depose": "relevé déposé", "essai": "relevé produit, non déposé",
                      "absent": "absente de Pennylane", "deja": "déjà servi", "refuse": "non déposé",
                      "erreur": "erreur"}[bilan["etat"]]
            suite = (f" — {bilan['lignes']} écritures, solde {_francais(bilan['solde'])} €"
                     if "solde" in bilan else "") + (f" — {bilan['motif']}" if bilan.get("motif") else "")
            print(f"  {bilan['ref']}  {detail}{suite}", flush=True)
    except commun.Arret as exc:
        print("PASSAGE IMPOSSIBLE : " + str(exc), flush=True)
        return 2

    compte = {etat: sum(1 for b in bilans if b["etat"] == etat)
              for etat in ("depose", "essai", "absent", "deja", "refuse", "erreur")}
    (sortie / "compte-rendu.json").write_text(json.dumps(
        {"le": f"{au:%d/%m/%Y}", "essai": demande.essai, "compte": compte, "dossiers": bilans},
        ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Bilan : {compte['depose']} déposés, {compte['essai']} produits sans dépôt, {compte['absent']} absentes de "
          f"Pennylane, {compte['refuse']} refusés au contrôle, {compte['erreur']} en erreur. "
          f"Fichiers et compte rendu : {sortie}", flush=True)
    return 1 if (compte["erreur"] or compte["refuse"]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
