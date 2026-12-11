"""Ce que les deux automatisations partagent : lire Monday, lire Pennylane, déposer un fichier.

Les jetons viennent de l'environnement (`MONDAY_TOKEN`, `PENNYLANE_TOKEN`). Ils ne sont jamais
affichés, jamais écrits dans un fichier, jamais passés dans une adresse.

Tout est en lecture seule, à une exception près : `deposer_fichier`, qui ajoute un fichier à une
colonne de fichier d'une ligne Monday, et `poser_statut`, qui renseigne un statut. Rien n'est
jamais écrit dans Pennylane.

Deux tableaux Monday portent les dossiers contentieux : celui du financement personnel (un
dossier = une ligne à l'une des quatre étapes contentieuses) et celui des entreprises (un dossier
= une ligne du groupe « Service contentieux »). Chacun a sa colonne « Relevé comptable ».
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import time
import unicodedata
import urllib.parse
from pathlib import Path

MONDAY = "https://api.monday.com/v2"
PENNYLANE = "https://app.pennylane.com/api/external/v2/"
VERSION_MONDAY = "2024-10"

# Le tableau « 2.1. Financement Personnel » et ses colonnes. Ce sont celles que lit la page
# « Contentieux Liora » : les deux doivent toujours parler des mêmes dossiers.
TABLEAU_PERSONNEL = 1909949610
COLONNE_ETAPE = "color_mm3rfbvn"
# Les quatre étapes qui font un dossier contentieux : à transmettre (deux libellés) et transmis
# (deux libellés). Désignées par leur rang dans la colonne, pas par leur libellé, qui se renomme.
ETAPES_CONTENTIEUX = [2, 8, 11, 12]
COLONNE_FACTURE = "text_mkq05h3a"
COLONNE_NOM = "text_mkpxwfkx"
COLONNE_TOTAL = "numeric_mkpxn6jw"
COLONNE_RELEVE = "file_mm9w8r6c"
COLONNES_CONVENTION = ("file_mm9fnncq", "file_mm65x5w7")
COLONNE_DEPOT_CONVENTION = "file_mm9fnncq"
COLONNE_CONVENTION_SIGNEE = "color_mm9fgand"

# Le tableau « 1.2. Entreprise - Recouvrement » : ses dossiers contentieux sont un groupe, la
# ligne porte le numéro de facture pour nom, et la société vient d'une colonne miroir.
TABLEAU_ENTREPRISE = 1840539926
GROUPE_CONTENTIEUX_ENTREPRISE = "group_mkrab6as"
COLONNE_SOCIETE = "miroir_mkn3mzpx"
COLONNE_TOTAL_ENTREPRISE = "miroir_mkn3yt42"
COLONNE_RELEVE_ENTREPRISE = "file_mm9ycxrm"


class Arret(Exception):
    """Une panne qui doit arrêter le passage, avec un message lisible par le service."""


def _jeton(nom: str) -> str:
    valeur = (os.environ.get(nom) or "").strip()
    if not valeur:
        raise Arret(f"La variable d'environnement {nom} est absente : le passage ne peut pas se faire.")
    return valeur


def _curl(arguments: list[str], delai: int = 90) -> str:
    resultat = subprocess.run(  # noqa: S603 - arguments construits ici, jamais par un tiers
        ["curl", "-sS", "-m", str(delai), *arguments], capture_output=True, text=True, check=False)
    if resultat.returncode != 0 and not resultat.stdout:
        raise Arret("Réseau : " + (resultat.stderr or "curl a échoué").strip()[:200])
    return resultat.stdout


# ------------------------------------------------------------------ Monday

def monday(requete: str) -> dict:
    """Une requête GraphQL à Monday. Lève `Arret` si Monday refuse ou ne répond pas."""
    dernier = ""
    for essai in range(4):
        brut = _curl([MONDAY, "-H", "Authorization: " + _jeton("MONDAY_TOKEN"),
                      "-H", "Content-Type: application/json", "-H", "API-Version: " + VERSION_MONDAY,
                      "-d", json.dumps({"query": requete})])
        try:
            charge = json.loads(brut)
        except ValueError:
            dernier = brut[:200]
            time.sleep(3 * (essai + 1))
            continue
        if charge.get("errors"):
            dernier = "; ".join(str(e.get("message", "?")) for e in charge["errors"])[:300]
            # Une limite de débit se lève d'elle-même ; une requête fausse, non.
            if "complexity" in dernier.lower() or "rate" in dernier.lower():
                time.sleep(15 * (essai + 1))
                continue
            raise Arret("Monday a répondu par une erreur : " + dernier)
        return charge.get("data") or {}
    raise Arret("Monday ne répond pas : " + dernier)


def dossiers_personnels() -> list[dict]:
    """Les dossiers contentieux en financement personnel, tels que la page les lit."""
    colonnes = [COLONNE_FACTURE, COLONNE_NOM, COLONNE_TOTAL, COLONNE_ETAPE, COLONNE_RELEVE,
                *COLONNES_CONVENTION, COLONNE_CONVENTION_SIGNEE]
    liste = json.dumps(colonnes)
    champs = f"cursor items {{ id column_values(ids: {liste}) {{ id text }} }}"
    regle = (f'{{rules: [{{column_id: "{COLONNE_ETAPE}", compare_value: {json.dumps(ETAPES_CONTENTIEUX)}, '
             f"operator: any_of}}]}}")
    page = monday(f"query {{ boards(ids: [{TABLEAU_PERSONNEL}]) {{ items_page(limit: 200, query_params: {regle}) "
                  f"{{ {champs} }} }} }}")["boards"][0]["items_page"]
    lignes = list(page["items"])
    while page.get("cursor"):
        page = monday(f'query {{ next_items_page(limit: 200, cursor: "{page["cursor"]}") {{ {champs} }} }}'
                      )["next_items_page"]
        lignes += page["items"]

    dossiers = []
    for ligne in lignes:
        valeurs = {v["id"]: (v.get("text") or "").strip() for v in ligne["column_values"]}
        reference = valeurs.get(COLONNE_FACTURE, "")
        if not reference:
            continue
        dossiers.append({
            "ligne": int(ligne["id"]),
            "ref": reference,
            "nom": valeurs.get(COLONNE_NOM, ""),
            "total": valeurs.get(COLONNE_TOTAL, ""),
            "etape": valeurs.get(COLONNE_ETAPE, ""),
            "releve": valeurs.get(COLONNE_RELEVE, ""),
            "colonne_releve": COLONNE_RELEVE,
            "financement": "personnel",
            "convention": " ".join(valeurs.get(c, "") for c in COLONNES_CONVENTION).strip(),
            "convention_signee": valeurs.get(COLONNE_CONVENTION_SIGNEE, ""),
        })
    return dossiers


def dossiers_entreprise() -> list[dict]:
    """Les dossiers contentieux des entreprises : le groupe « Service contentieux » du tableau."""
    colonnes = json.dumps([COLONNE_SOCIETE, COLONNE_TOTAL_ENTREPRISE, COLONNE_RELEVE_ENTREPRISE])
    champs = (f"cursor items {{ id name column_values(ids: {colonnes}) "
              f"{{ id text ... on MirrorValue {{ display_value }} }} }}")
    page = monday(f'query {{ boards(ids: [{TABLEAU_ENTREPRISE}]) {{ groups(ids: ["{GROUPE_CONTENTIEUX_ENTREPRISE}"]) '
                  f"{{ items_page(limit: 200) {{ {champs} }} }} }} }}")["boards"][0]["groups"]
    if not page:
        raise Arret("Le groupe « Service contentieux » du tableau des entreprises est introuvable.")
    page = page[0]["items_page"]
    lignes = list(page["items"])
    while page.get("cursor"):
        page = monday(f'query {{ next_items_page(limit: 200, cursor: "{page["cursor"]}") {{ {champs} }} }}'
                      )["next_items_page"]
        lignes += page["items"]

    dossiers = []
    for ligne in lignes:
        valeurs = {v["id"]: (v.get("display_value") or v.get("text") or "").strip() for v in ligne["column_values"]}
        reference = re.sub(r"\s+", "", ligne.get("name") or "")
        if not re.fullmatch(r"[A-Za-z]+-\d{4}-\d+", reference):
            continue  # une ligne dont le nom n'est pas un numéro de facture n'est pas un dossier
        dossiers.append({
            "ligne": int(ligne["id"]),
            "ref": reference,
            "nom": valeurs.get(COLONNE_SOCIETE, ""),
            "total": valeurs.get(COLONNE_TOTAL_ENTREPRISE, ""),
            "etape": "",
            "releve": valeurs.get(COLONNE_RELEVE_ENTREPRISE, ""),
            "colonne_releve": COLONNE_RELEVE_ENTREPRISE,
            "financement": "entreprise",
        })
    return dossiers


def colonne_de_la_ligne(ligne: int, colonne: str) -> str:
    """Le contenu actuel d'une colonne, relu juste avant d'y déposer quoi que ce soit."""
    donnees = monday(f'query {{ items(ids: [{int(ligne)}]) {{ column_values(ids: ["{colonne}"]) {{ text }} }} }}')
    lignes = donnees.get("items") or []
    if not lignes:
        raise Arret(f"La ligne {ligne} n'existe plus dans Monday.")
    return (lignes[0]["column_values"][0].get("text") or "").strip()


def nom_de_fichier(texte: str) -> str:
    """Un nom que Monday, Windows et un formulaire d'envoi acceptent tous : sans accent, sans
    ponctuation qui tranche (virgule, point-virgule, guillemet), espaces simples."""
    plat = unicodedata.normalize("NFKD", texte or "").encode("ascii", "ignore").decode("ascii")
    plat = re.sub(r'[\\/:*?"<>|;,\r\n\t]+', " ", plat)
    return " ".join(plat.split()).strip(" .")[:140]


def deposer_fichier(ligne: int, colonne: str, fichier: Path, nom: str) -> dict:
    """Ajoute un fichier à une colonne de fichier d'une ligne. Renvoie ce que Monday en dit."""
    fichier = Path(fichier)
    if not fichier.is_file() or fichier.stat().st_size == 0:
        raise Arret(f"Fichier à déposer introuvable ou vide : {fichier.name}")
    nom = nom_de_fichier(nom) or fichier.name
    requete = (f'mutation ($file: File!) {{ add_file_to_column (item_id: {int(ligne)}, '
               f'column_id: "{colonne}", file: $file) {{ id name file_size }} }}')
    brut = _curl([MONDAY + "/file", "-H", "Authorization: " + _jeton("MONDAY_TOKEN"),
                  "-H", "API-Version: " + VERSION_MONDAY, "--form-string", "query=" + requete,
                  "-F", f'variables[file]=@{fichier};filename="{nom}";type=application/pdf'], delai=180)
    try:
        charge = json.loads(brut)
    except ValueError as exc:
        raise Arret("Monday n'a pas confirmé le dépôt : " + brut[:200]) from exc
    if charge.get("errors") or not (charge.get("data") or {}).get("add_file_to_column"):
        raise Arret("Monday a refusé le dépôt : " + json.dumps(charge, ensure_ascii=False)[:300])
    return charge["data"]["add_file_to_column"]


def poser_statut(ligne: int, colonne: str, libelle: str) -> None:
    """Renseigne un statut par son libellé. Le libellé doit déjà exister dans la colonne."""
    requete = (f"mutation {{ change_simple_column_value(board_id: {TABLEAU_PERSONNEL}, item_id: {int(ligne)}, "
               f'column_id: "{colonne}", value: {json.dumps(libelle, ensure_ascii=False)}, '
               f"create_labels_if_missing: false) {{ id }} }}")
    monday(requete)


# --------------------------------------------------------------- Pennylane

# L'application de bureau lit Pennylane avec le jeton du poste, sans curl : elle pose ici sa
# propre lecture — une fonction `(chemin, parametres) -> dict`, en lecture seule elle aussi.
# Laissé vide, la lecture se fait par curl, avec le jeton de l'environnement.
LECTEUR_PENNYLANE = None


def pennylane(chemin: str, **parametres) -> dict:
    """Une lecture de l'API Pennylane. Jamais d'écriture : seul GET est employé."""
    if LECTEUR_PENNYLANE is not None:
        return LECTEUR_PENNYLANE(chemin, parametres)
    adresse = PENNYLANE + chemin + ("?" + urllib.parse.urlencode(parametres) if parametres else "")
    dernier = ""
    for essai in range(5):
        brut = _curl(["-g", adresse, "-H", "Authorization: Bearer " + _jeton("PENNYLANE_TOKEN"),
                      "-H", "Accept: application/json"])
        try:
            charge = json.loads(brut)
        except ValueError:
            dernier = brut[:200]
            time.sleep(2 * (essai + 1))
            continue
        if isinstance(charge, dict) and ("items" in charge or "id" in charge):
            return charge
        dernier = json.dumps(charge, ensure_ascii=False)[:200]
        if isinstance(charge, dict) and str(charge.get("status")) in ("401", "403"):
            raise Arret("Pennylane refuse le jeton : " + dernier)
        if isinstance(charge, dict) and str(charge.get("status")) == "404":
            return {}
        time.sleep(2 * (essai + 1))
    raise Arret("Pennylane ne répond pas : " + dernier)


def toutes_les_pages(chemin: str, **parametres) -> list[dict]:
    """Toutes les lignes d'une liste Pennylane, page après page, jusqu'à la dernière."""
    lignes: list[dict] = []
    curseur = None
    while True:
        p = dict(parametres, limit=100)
        if curseur:
            p["cursor"] = curseur
        page = pennylane(chemin, **p)
        lignes += page.get("items") or []
        if not page.get("has_more"):
            return lignes
        curseur = page.get("next_cursor")
        if not curseur:
            raise Arret("Pennylane annonce une suite sans donner le moyen de la lire : relevé incomplet.")
