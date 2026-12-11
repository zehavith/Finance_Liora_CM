#!/usr/bin/env python3
"""Conventions de formation : ce qu'il reste à chercher, le contrôle d'une convention trouvée
dans PandaDoc, et son dépôt dans Monday.

PandaDoc ne se lit que par son connecteur : c'est donc Claude qui y cherche et qui demande le
téléchargement. Tout le reste est ici, et d'abord le contrôle, qui ne se discute pas : c'est le
même que celui de la page « Contentieux Liora ».

Le document doit d'abord ÊTRE une convention de formation : son nom le dit, ou à défaut le nom du
modèle dont il est tiré (les conventions de 2023 ne portent que le nom de l'apprenant).

Une convention n'est déposée que si elle est SIGNÉE et si la PERSONNE est confirmée — même
adresse mail, ou exactement le même nom. Alors :

  - montant de la facture et formation confirmés aussi  →  « oui, récup automatiquement »
  - l'un des deux ne l'est pas                           →  « oui (à vérifier) »
  - autre montant ET session à plus de six mois de celle du dossier : c'est un autre contrat de
    la même personne, pas la convention de ce dossier  →  rien n'est déposé

Pas signée, ou personne non confirmée : rien n'est déposé non plus, et le compte rendu dit pourquoi.

  python3 conventions.py a-chercher [--deja memoire.json] [--exigees-seulement]
        les dossiers contentieux en financement personnel qui n'ont pas de convention et n'ont
        jamais été cherchés — en JSON, ceux dont l'étape l'exige en premier
  python3 conventions.py controler --ref FACT-… --details details.json
        le verdict sur une convention (détails rendus par PandaDoc), sans rien déposer
  python3 conventions.py deposer --ref FACT-… --details details.json (--pdf fichier | --url adresse)
        contrôle encore, puis dépose le PDF dans « Convention » et renseigne « Convention signée »

Codes de sortie : 0 fait · 1 refusé par le contrôle · 2 passage impossible.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import unicodedata
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import commun  # noqa: E402

COLONNE_MAIL = "email_mkpxphfm"
COLONNE_DEBUT_FORMATION = "date_mkpxk2e7"
MENTION_VERIFIEE = "oui, récup automatiquement"
MENTION_A_VERIFIER = "oui (à vérifier)"
# Les adresses de la maison ne désignent aucun débiteur.
DOMAINES_MAISON = ("liora.io", "datascientest.com", "cyberuniversity.com")
# Une session qui débute à un mois près est la même formation. Au-delà, c'est un doute — une
# session reportée, une date mal saisie dans Monday. Au-delà de six mois, avec un autre montant,
# ce n'est plus un doute : c'est un autre contrat.
JOURS_MEME_SESSION = 31
JOURS_AUTRE_CONTRAT = 183


def _plat(texte: str) -> str:
    sans = unicodedata.normalize("NFKD", str(texte or "")).encode("ascii", "ignore").decode("ascii").lower()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", sans).split())


def _mots(texte: str) -> str:
    return " ".join(sorted(mot for mot in _plat(texte).split() if len(mot) >= 2))


def _adresses(texte: str) -> list[str]:
    trouvees = re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", texte or "")
    return sorted({a.lower() for a in trouvees
                   if not any(a.lower().endswith("@" + d) or a.lower().endswith("." + d) for d in DOMAINES_MAISON)})


def _date_fr(texte: str) -> str:
    trouve = re.search(r"(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4})", str(texte or ""))
    return f"{trouve.group(3)}-{int(trouve.group(2)):02d}-{int(trouve.group(1)):02d}" if trouve else ""


def _euros(valeur: float) -> str:
    return f"{valeur:,.2f}".replace(",", " ").replace(".", ",") + " €"


def dossiers() -> list[dict]:
    """Les dossiers contentieux en financement personnel, avec ce que le contrôle compare."""
    base = {d["ligne"]: d for d in commun.dossiers_personnels()}
    identifiants = sorted(base)
    for debut in range(0, len(identifiants), 80):
        lot = identifiants[debut:debut + 80]
        donnees = commun.monday(
            f"query {{ items(ids: {json.dumps(lot)}, limit: 100) {{ id column_values(ids: "
            f'["{COLONNE_MAIL}", "{COLONNE_DEBUT_FORMATION}"]) {{ id text }} }} }}')
        for ligne in donnees.get("items") or []:
            valeurs = {v["id"]: (v.get("text") or "").strip() for v in ligne["column_values"]}
            dossier = base.get(int(ligne["id"]))
            if dossier is not None:
                dossier["mails"] = _adresses(valeurs.get(COLONNE_MAIL, ""))
                dossier["debut_formation"] = valeurs.get(COLONNE_DEBUT_FORMATION, "")[:10]
    return list(base.values())


def exige_les_pieces(etape: str) -> bool:
    """La règle du service : aux étapes « - de 4000 € », le dossier part sans convention ni
    diplôme. Son absence n'y est donc pas un manque."""
    return "de 4000" not in _plat(etape)


def a_chercher(deja: set[str], exigees_seulement: bool = False) -> list[dict]:
    """Ceux qu'il faut chercher dans PandaDoc : aucun fichier de convention, « Convention signée »
    jamais renseignée, et pas déjà cherchés lors d'un passage précédent.

    Tous les dossiers en financement personnel, y compris ceux de moins de 4 000 € : la règle du
    service les laisse partir sans convention, mais la responsable veut la convention au dossier
    quand elle existe (demande du 11/12/2026). Ceux qui l'exigent passent en premier.
    """
    retenus = [
        {"ref": d["ref"], "nom": d["nom"], "ligne": d["ligne"], "mails": d.get("mails", []),
         "total_facture": d["total"], "debut_formation": d.get("debut_formation", ""), "etape": d["etape"],
         "exigee": exige_les_pieces(d["etape"])}
        for d in dossiers()
        if not d["convention"] and not d["convention_signee"] and d["ref"] not in deja and d["nom"]
        and (exige_les_pieces(d["etape"]) or not exigees_seulement)
    ]
    return sorted(retenus, key=lambda d: (not d["exigee"], d["ref"]))


def controler(dossier: dict, document: dict) -> dict:
    """Le verdict sur une convention : ses quatre contrôles, et ce qu'on a le droit d'en faire."""
    jetons = document.get("tokens") or {}
    if isinstance(jetons, list):
        jetons = {j.get("name"): j.get("value") for j in jetons if isinstance(j, dict)}
    signataires = [s for s in (document.get("recipients") or document.get("signers") or [])
                   if isinstance(s, dict) and s.get("recipient_type") == "signer"]
    signature = next((s.get("signature_date") for s in signataires if s.get("signature_date")), "")
    statut = str(document.get("status") or "")
    motifs = []

    modele = document.get("template") if isinstance(document.get("template"), dict) else {}
    est_convention = any("convention" in _plat(nom) for nom in (document.get("name"), modele.get("name")))
    if not est_convention:
        motifs.append("ce document n'est pas une convention de formation : ni son nom ni celui de son modèle ne le dit")

    signee = statut.lower() in ("completed", "document.completed") and bool(signature)
    if not signee:
        motifs.append("marquée terminée sans signature du destinataire" if statut.lower().endswith("completed")
                      else f"pas signée ({statut or 'statut inconnu'})")

    mails_convention = [str(s.get("email") or "").lower() for s in signataires]
    noms_convention = [str(jetons.get("Deal.DealName") or "")] + [
        f"{s.get('first_name') or ''} {s.get('last_name') or ''}" for s in signataires]
    meme_mail = any(m and m in (dossier.get("mails") or []) for m in mails_convention)
    meme_nom = bool(_mots(dossier.get("nom", ""))) and any(_mots(n) == _mots(dossier["nom"]) for n in noms_convention)
    personne = meme_mail or meme_nom
    if not personne:
        motifs.append("personne à confirmer : ni la même adresse mail, ni exactement le même nom")

    try:
        total = float(str(dossier.get("total") or dossier.get("total_facture") or "").replace(",", "."))
    except ValueError:
        total = 0.0
    try:
        montant = float(str(jetons.get("Deal.Amount") or "").replace(" ", "").replace(" ", "").replace(",", "."))
    except ValueError:
        montant = None
    if not total > 0:
        motifs.append("montant à confirmer : pas de total de facture dans Monday")
    elif montant is None:
        motifs.append("montant absent de la convention")
    elif abs(montant - total) > 1:
        motifs.append(f"montant différent : {_euros(montant)} sur la convention, {_euros(total)} facturés")
    autre_montant = total > 0 and montant is not None and abs(montant - total) > 1

    debut = _date_fr(jetons.get("Deal.StartDate") or "")
    debut_monday = (dossier.get("debut_formation") or "")[:10]
    if not debut_monday:
        motifs.append("formation à confirmer : pas de date de début dans Monday")
    elif not debut:
        motifs.append("formation à confirmer : pas de date de début sur la convention")
    ecart_jours = (abs((date.fromisoformat(debut) - date.fromisoformat(debut_monday)).days)
                   if debut and debut_monday else None)
    if ecart_jours is not None and ecart_jours > JOURS_MEME_SESSION:
        motifs.append(f"formation différente : début le {debut} sur la convention, le {debut_monday} dans Monday")

    # Un doute se signale ; une certitude contraire écarte. Un montant différent seul ne prouve
    # rien — la facture d'un dossier est souvent une échéance ou un reste — et une session à
    # quelques mois peut être un report. Les deux ensemble, à plus de six mois : un autre contrat.
    autre_contrat = autre_montant and ecart_jours is not None and ecart_jours > JOURS_AUTRE_CONTRAT
    if autre_contrat:
        motifs.append("autre contrat : ni le montant ni la session de formation ne sont ceux de ce dossier")
    depot = est_convention and signee and personne and not autre_contrat
    return {
        "ref": dossier["ref"], "nom": dossier.get("nom", ""),
        "etat": "verifiee" if not motifs else ("averifier" if depot else "ecartee"),
        "motifs": motifs, "depot": depot,
        "mention": (MENTION_VERIFIEE if not motifs else MENTION_A_VERIFIER) if depot else "",
        "signee_le": str(signature)[:10], "document": str(document.get("id") or ""),
        "nom_du_document": str(document.get("name") or ""), "formation": str(jetons.get("Deal.Courses") or ""),
        "montant": montant, "debut": debut,
    }


def _dossier(reference: str) -> dict:
    trouve = next((d for d in dossiers() if d["ref"].upper() == reference.strip().upper()), None)
    if trouve is None:
        raise commun.Arret(f"{reference} n'est pas un dossier contentieux du tableau « Financement personnel ».")
    return trouve


def deposer(reference: str, document: dict, pdf: Path | None, adresse: str) -> dict:
    """Contrôle encore, puis dépose. Ce que l'appelant croit savoir du verdict ne compte pas."""
    dossier = _dossier(reference)
    verdict = controler(dossier, document)
    if not verdict["depot"]:
        return {**verdict, "depose": False, "motif": "le contrôle n'autorise pas le dépôt"}
    if dossier["convention"] or dossier["convention_signee"]:
        return {**verdict, "depose": False,
                "motif": "le dossier a déjà une convention ou une réponse dans « Convention signée » : rien n'est touché"}

    with tempfile.TemporaryDirectory(prefix="convention-") as provisoire:
        if pdf is None:
            # L'adresse vient du connecteur PandaDoc ; elle n'est valable que quelques minutes.
            if not re.match(r"^https://[a-z0-9.-]*pandadoc\.com/", adresse or ""):
                raise commun.Arret("L'adresse de téléchargement n'est pas une adresse PandaDoc.")
            pdf = Path(provisoire) / "convention.pdf"
            commun._curl(["-L", "-o", str(pdf), adresse], delai=180)  # noqa: SLF001
        if not pdf.is_file() or pdf.stat().st_size < 10_000 or pdf.read_bytes()[:5] != b"%PDF-":
            raise commun.Arret("Le fichier reçu n'est pas un PDF de convention (vide, trop petit ou autre format).")
        nom = commun.nom_de_fichier(f"Convention - {dossier['nom']} - {dossier['ref']}") + ".pdf"
        if commun.colonne_de_la_ligne(dossier["ligne"], commun.COLONNE_DEPOT_CONVENTION):
            return {**verdict, "depose": False, "motif": "une convention a été déposée entre-temps"}
        commun.deposer_fichier(dossier["ligne"], commun.COLONNE_DEPOT_CONVENTION, pdf, nom)
        taille = pdf.stat().st_size
    if not commun.colonne_de_la_ligne(dossier["ligne"], commun.COLONNE_DEPOT_CONVENTION):
        raise commun.Arret("Monday a accepté l'envoi mais la colonne « Convention » est restée vide.")
    commun.poser_statut(dossier["ligne"], commun.COLONNE_CONVENTION_SIGNEE, verdict["mention"])
    return {**verdict, "depose": True, "fichier": nom, "taille": taille}


def main() -> int:
    lecteur = argparse.ArgumentParser(description="Conventions de formation des dossiers contentieux.")
    actions = lecteur.add_subparsers(dest="action", required=True)
    liste = actions.add_parser("a-chercher")
    liste.add_argument("--deja", default="", help="JSON : les références déjà cherchées (liste, ou objet dont elles sont les clés)")
    liste.add_argument("--exigees-seulement", action="store_true",
                       help="seulement les dossiers dont l'étape exige la convention (pas les « - de 4000 € »)")
    for nom in ("controler", "deposer"):
        action = actions.add_parser(nom)
        action.add_argument("--ref", required=True)
        action.add_argument("--details", required=True, help="le JSON rendu par PandaDoc pour ce document")
        if nom == "deposer":
            action.add_argument("--pdf", default="")
            action.add_argument("--url", default="")
    demande = lecteur.parse_args()

    try:
        if demande.action == "a-chercher":
            deja: set[str] = set()
            if demande.deja:
                contenu = json.loads(Path(demande.deja).read_text(encoding="utf-8"))
                deja = {str(r) for r in (contenu if isinstance(contenu, list) else contenu.keys())}
            json.dump(a_chercher(deja, demande.exigees_seulement), sys.stdout, ensure_ascii=False, indent=1)
            return 0
        document = json.loads(Path(demande.details).read_text(encoding="utf-8"))
        if demande.action == "controler":
            verdict = controler(_dossier(demande.ref), document)
            json.dump(verdict, sys.stdout, ensure_ascii=False, indent=1)
            return 0 if verdict["depot"] else 1
        if not (demande.pdf or demande.url):
            raise commun.Arret("Il faut --pdf ou --url.")
        resultat = deposer(demande.ref, document, Path(demande.pdf) if demande.pdf else None, demande.url)
        json.dump(resultat, sys.stdout, ensure_ascii=False, indent=1)
        return 0 if resultat["depose"] else 1
    except commun.Arret as exc:
        print("PASSAGE IMPOSSIBLE : " + str(exc), file=sys.stderr)
        return 2
    except (OSError, ValueError) as exc:
        print("PASSAGE IMPOSSIBLE : fichier illisible — " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
