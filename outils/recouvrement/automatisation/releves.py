#!/usr/bin/env python3
"""Relevé de compte de chaque dossier contentieux qui n'en a pas, déposé dans Monday.

Un passage, sans rien demander à personne :

  1. lit dans Monday les dossiers contentieux — financement personnel et entreprises, les mêmes
     que la page « Contentieux Liora » ;
  2. pour chacun dont la colonne « Relevé comptable » est vide, relit le compte client dans le
     grand livre Pennylane et met le relevé en page, à la forme des relevés déjà remis au service ;
  3. dépose le PDF dans la colonne.

Un dossier qui a déjà son relevé n'est jamais retouché : seul un dossier nouveau, ou jamais
servi, donne du travail.

Le compte du client se trouve par l'écriture de la facture. Une facture reprise de l'ancien outil
de facturation n'a pas d'écriture à elle (Pennylane la garde « archivée ») : son compte se trouve
alors par la fiche du client — ou, si la reprise a ouvert deux comptes à la même personne, par
celui des deux qui porte la facture. Le compte porte un débit du montant de la facture : le relevé
est déposé. Il ne le porte pas mais a bougé depuis la facture : il est déposé avec « (a verifier) »
dans son nom. Sans compte, sans écriture, ou sans écriture depuis la facture, le dossier est dit
sans relevé possible — ce n'est pas une erreur — et le passage suivant le reverra.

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
import unicodedata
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


def _mots(texte: str) -> frozenset[str]:
    """Les mots d'un nom, sans accent ni casse : « Jean DUPONT » et « DUPONT JEAN » sont le même."""
    plat = unicodedata.normalize("NFD", texte or "").encode("ascii", "ignore").decode("ascii").lower()
    return frozenset(mot for mot in re.split(r"[^a-z]+", plat) if len(mot) > 1)


_COMPTES_CLIENTS: list[dict] | None = None


def _comptes_clients() -> list[dict]:
    """Tous les comptes clients (411) du plan comptable. Lu une fois par passage, et seulement
    quand un dossier en a besoin : la liste est longue."""
    global _COMPTES_CLIENTS  # noqa: PLW0603 - un cache de passage
    if _COMPTES_CLIENTS is None:
        _COMPTES_CLIENTS = commun.toutes_les_pages(
            "ledger_accounts",
            filter=json.dumps([{"field": "number", "operator": "start_with", "value": "411"}]))
    return _COMPTES_CLIENTS


def _lire_le_compte(identifiant: int) -> dict:
    """Un compte du grand livre : son numéro, son libellé, toutes ses lignes."""
    compte = commun.pennylane(f"ledger_accounts/{identifiant}")
    brutes = commun.toutes_les_pages(
        "ledger_entry_lines",
        filter=json.dumps([{"field": "ledger_account_id", "operator": "eq", "value": identifiant}]),
    )

    journaux: dict[int, str] = {}
    for journal in {(ligne.get("journal") or {}).get("id") for ligne in brutes} - {None}:
        journaux[journal] = (commun.pennylane(f"journals/{journal}").get("code") or "").strip()

    # Une ligne de banque n'a pas de libellé à elle : c'est celui de son écriture.
    sans_libelle = sorted({(ligne.get("ledger_entry") or {}).get("id") for ligne in brutes
                           if not (ligne.get("label") or "").strip()} - {None})
    libelles: dict[int, str] = {}
    with ThreadPoolExecutor(4) as fil:
        for entree, charge in zip(sans_libelle, fil.map(
                lambda i: commun.pennylane(f"ledger_entries/{i}"), sans_libelle)):
            libelles[entree] = (charge.get("label") or "").strip()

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
    return {"compte": str(compte.get("number") or ""), "libelle_compte": (compte.get("label") or "").strip(),
            "lignes": lignes}


TVA = 1.2


def _debits_de_la_facture(compte: dict, montant: float, jour: str = "") -> list[dict]:
    """Les débits du compte, hors à-nouveaux, égaux au montant de la facture — et, si un jour est
    donné, passés ce jour-là."""
    return [ligne for ligne in compte["lignes"]
            if ligne["journal"] != JOURNAL_A_NOUVEAUX and montant > 0 and abs(ligne["montant"] - montant) < 0.01
            and (not jour or ligne["date"] == jour)]


def lignes_du_compte(reference: str) -> dict:
    """Le compte client qui porte la facture, et toutes ses lignes du grand livre.

    Trois chemins mènent au compte, du plus sûr au moins direct (`voie`) :

    « facture »   l'écriture de la facture porte une ligne au compte du client ;
    « client »    une facture reprise de l'ancien outil de facturation n'a pas d'écriture à elle —
                  Pennylane la garde « archivée », vide — mais le grand livre porte bien le compte
                  du client, avec la reprise de ses ventes et de ses règlements : on y va par la
                  fiche du client ;
    « autre »     la reprise a parfois ouvert deux comptes à la même personne, et la fiche désigne
                  celui qui ne porte pas la facture. L'autre est retenu s'il est seul à réunir le
                  même nom, un débit du montant de la facture, et ce débit au jour de la facture.
    """
    factures = commun.pennylane(
        "customer_invoices", limit=5,
        filter=json.dumps([{"field": "invoice_number", "operator": "eq", "value": reference}]),
    ).get("items") or []
    factures = [f for f in factures if (f.get("invoice_number") or "").strip() == reference]
    if not factures:
        raise Absente(f"{reference} n'est pas dans Pennylane.")
    facture = factures[0]
    ecriture = (facture.get("ledger_entry") or {}).get("id")
    montant = round(float(facture.get("amount") or 0), 2)
    jour = (facture.get("date") or "")[:10]

    de_la_facture = (commun.pennylane(f"ledger_entries/{ecriture}/ledger_entry_lines", limit=50).get("items") or []
                     if ecriture else [])
    client = next((ligne for ligne in de_la_facture
                   if str((ligne.get("ledger_account") or {}).get("number", "")).startswith("411")), None)
    if client is not None:
        voie, compte = "facture", _lire_le_compte(client["ledger_account"]["id"])
    else:
        fiche = (facture.get("customer") or {}).get("id")
        de_la_fiche = ((commun.pennylane(f"customers/{fiche}") if fiche else {}).get("ledger_account") or {}).get("id")
        if not de_la_fiche:
            raise Absente(f"{reference} n'a ni écriture ni compte client dans Pennylane.")
        voie, compte = "client", _lire_le_compte(de_la_fiche)
        if not _debits_de_la_facture(compte, montant):
            nom = _mots(compte["libelle_compte"])
            jumeaux = [_lire_le_compte(autre["id"]) for autre in _comptes_clients()
                       if autre["id"] != de_la_fiche and len(nom) > 1 and _mots(autre.get("label") or "") == nom]
            porteurs = [jumeau for jumeau in jumeaux if _debits_de_la_facture(jumeau, montant, jour)]
            if len(porteurs) == 1:
                voie, compte = "autre", porteurs[0]
        if not compte["lignes"]:
            raise Absente(f"{reference} : le compte du client ({compte['compte']}) n'a aucune écriture au grand livre.")

    return {"ref": reference, **compte, "ecriture_de_la_facture": ecriture, "voie": voie,
            "montant_de_la_facture": montant, "date_de_la_facture": jour,
            "facture_sans_taxe": abs(float(facture.get("tax") or 0)) < 0.005}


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


def porte_la_facture(releve: dict) -> bool:
    """Le compte, atteint par la fiche du client, porte-t-il bien cette facture ?

    La reprise de l'ancien outil a écrit chaque facture à son montant, sous l'ancien numéro : le
    nouveau numéro n'apparaît donc nulle part. C'est le montant qui la désigne — un débit, hors
    à-nouveaux, égal au montant de la facture.

    Une facture d'entreprise reprise sans sa taxe est au grand livre toutes taxes comprises : le
    débit vaut alors le montant augmenté de la TVA, et il n'est reconnu qu'au jour même de la facture.
    """
    montant = releve.get("montant_de_la_facture") or 0
    if _debits_de_la_facture(releve, montant):
        return True
    return bool(releve.get("facture_sans_taxe") and releve.get("date_de_la_facture")
                and _debits_de_la_facture(releve, round(montant * TVA, 2), releve["date_de_la_facture"]))


def vit_depuis_la_facture(releve: dict) -> bool:
    """Le compte a-t-il bougé depuis la facture ? Des écritures toutes antérieures ne peuvent rien
    dire d'elle : le relevé parlerait d'autre chose."""
    jour = releve.get("date_de_la_facture") or ""
    return any(ligne["journal"] != JOURNAL_A_NOUVEAUX and ligne["date"] >= jour for ligne in releve["lignes"])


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
    if not cite and releve.get("voie", "facture") == "facture":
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


def nom_du_fichier(dossier: dict, a_verifier: bool = False) -> str:
    """Le nom du PDF. « (a verifier) » quand le compte est bien celui du client mais ne montre pas
    la facture elle-même : la responsable a demandé que le doute se lise dans le nom."""
    return commun.nom_de_fichier(f"Releve de compte - {dossier['nom'] or 'client'} - {dossier['ref']}"
                                 + (" (a verifier)" if a_verifier else "")) + ".pdf"


def traiter(dossier: dict, sortie: Path, essai: bool, au: date) -> dict:
    """Un dossier, de la lecture du compte au dépôt. Renvoie ce qui s'est passé."""
    bilan = {"ref": dossier["ref"], "nom": dossier["nom"], "ligne": dossier["ligne"],
             "financement": dossier.get("financement", "personnel")}
    colonne = dossier.get("colonne_releve") or commun.COLONNE_RELEVE
    try:
        releve = lignes_du_compte(dossier["ref"])
    except Absente as exc:
        return {**bilan, "etat": "absent", "motif": str(exc)}
    # Par la fiche du client, le compte est le sien à coup sûr ; reste à savoir s'il parle de la
    # facture. Un débit de son montant : oui. Sinon, des écritures depuis sa date : peut-être —
    # le relevé part avec « (a verifier) ». Sinon : il ne dirait rien d'elle, pas de relevé.
    a_verifier = False
    if releve["voie"] != "facture" and not porte_la_facture(releve):
        if not vit_depuis_la_facture(releve):
            return {**bilan, "etat": "hors_compte", "compte": releve["compte"],
                    "motif": f"le compte du client ({releve['compte']}) n'a aucune écriture depuis la facture "
                             f"({_francais(releve['montant_de_la_facture'])} € du {_jour(releve['date_de_la_facture'])})"}
        a_verifier = True
    motifs = controler(releve)
    if motifs:
        return {**bilan, "etat": "refuse", "motif": " ; ".join(motifs), "compte": releve["compte"]}

    page, totaux = page_du_releve(releve, au)
    fichier = sortie / nom_du_fichier(dossier, a_verifier)
    imprimer(page, fichier)
    bilan.update(compte=releve["compte"], voie=releve["voie"], a_verifier=a_verifier, fichier=fichier.name,
                 taille=fichier.stat().st_size, **totaux)
    if essai:
        return {**bilan, "etat": "essai"}

    # Relue à l'instant : quelqu'un a pu déposer un relevé depuis le début du passage.
    if commun.colonne_de_la_ligne(dossier["ligne"], colonne):
        return {**bilan, "etat": "deja", "motif": "un relevé a été déposé entre-temps"}
    commun.deposer_fichier(dossier["ligne"], colonne, fichier, fichier.name)
    if not commun.colonne_de_la_ligne(dossier["ligne"], colonne):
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
        personnels, entreprises = commun.dossiers_personnels(), commun.dossiers_entreprise()
        dossiers = personnels + entreprises
        voulus = {re.sub(r"\s+", "", r).upper() for r in demande.seulement}
        a_faire = [d for d in dossiers if not d["releve"] and (not voulus or d["ref"].upper() in voulus)]
        print(f"{len(dossiers)} dossiers contentieux ({len(personnels)} en financement personnel, "
              f"{len(entreprises)} entreprises) ; "
              f"{sum(1 for d in dossiers if d['releve'])} ont déjà leur relevé ; {len(a_faire)} à faire"
              + (" (essai : rien ne sera déposé)" if demande.essai else "") + ".", flush=True)

        au = date.today()
        bilans = []
        for dossier in a_faire:
            try:
                bilan = traiter(dossier, sortie, demande.essai, au)
            except commun.Arret as exc:
                bilan = {"ref": dossier["ref"], "nom": dossier["nom"], "ligne": dossier["ligne"],
                         "financement": dossier.get("financement", "personnel"), "etat": "erreur", "motif": str(exc)}
            bilans.append(bilan)
            detail = {"depose": "relevé déposé", "essai": "relevé produit, non déposé",
                      "absent": "absente du grand livre", "hors_compte": "pas de relevé",
                      "deja": "déjà servi", "refuse": "non déposé", "erreur": "erreur"}[bilan["etat"]]
            suite = ((" (à vérifier : le compte ne montre pas la facture elle-même)" if bilan.get("a_verifier") else "")
                     + (f" — {bilan['lignes']} écritures, solde {_francais(bilan['solde'])} €" if "solde" in bilan else "")
                     + (f" — {bilan['motif']}" if bilan.get("motif") else ""))
            print(f"  {bilan['ref']}  {detail}{suite}", flush=True)
    except commun.Arret as exc:
        print("PASSAGE IMPOSSIBLE : " + str(exc), flush=True)
        return 2

    compte = {etat: sum(1 for b in bilans if b["etat"] == etat)
              for etat in ("depose", "essai", "absent", "hors_compte", "deja", "refuse", "erreur")}
    (sortie / "compte-rendu.json").write_text(json.dumps(
        {"le": f"{au:%d/%m/%Y}", "essai": demande.essai, "compte": compte, "dossiers": bilans},
        ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Bilan : {compte['depose']} déposés, {compte['essai']} produits sans dépôt, {compte['absent']} absentes du "
          f"grand livre, {compte['hors_compte']} dont le compte ne dit rien de la facture, {compte['refuse']} refusés au "
          f"contrôle, {compte['erreur']} en erreur. Fichiers et compte rendu : {sortie}", flush=True)
    return 1 if (compte["erreur"] or compte["refuse"]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
