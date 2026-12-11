"""Suivi des dossiers après export : état d'avancement et frais engagés.

L'export produit les pièces ; le suivi dit où en est chaque dossier et ce
qu'il a coûté. Les deux sont séparés à dessein : réexporter un dossier ne doit
pas effacer son état, et l'état se conserve même si l'export est refait
ailleurs. La correspondance se fait sur la référence du dossier.
"""

from __future__ import annotations

import csv
import re
import shutil
import json
from datetime import datetime
from pathlib import Path

from version import VERSION

# Étapes de la procédure, dans l'ordre où un dossier les traverse.
#
# Les cinq étapes en cours forment une rampe ordinale d'une seule teinte
# (bleu, du plus soutenu au plus clair) : la couleur dit l'avancement, pas
# l'identité. Validée pour le fond sombre de l'application — teinte unique,
# clarté monotone, écarts visibles, extrémité sombre au-dessus de 2:1.
#
# Les issues portent les couleurs d'état réservées, vert et rouge. Ces deux-là
# sont indistinguables en vision deutan (ΔE 4,1) : l'icône et le libellé les
# accompagnent systématiquement, la couleur ne porte jamais seule le sens.
STATUTS = [
    {"cle": "non-transmis", "libelle": "Non transmis",
     "couleur": "#184f95", "icone": "", "famille": "cours"},
    {"cle": "transmission-en-cours",
     "libelle": "En cours de transmission au service contentieux",
     "couleur": "#256abf", "icone": "", "famille": "cours"},
    {"cle": "transmis-contentieux",
     "libelle": "Transmis au service contentieux — dossier complet",
     "couleur": "#3987e5", "icone": "", "famille": "cours"},
    {"cle": "avocats", "libelle": "Transmis aux avocats",
     "couleur": "#6da7ec", "icone": "", "famille": "cours"},
    {"cle": "tribunal-en-cours", "libelle": "Procédure via tribunaux en cours",
     "couleur": "#b7d3f6", "icone": "", "famille": "cours"},
    # Le tableau du service dit « ne peut pas passer en contentieux » —
    # montant trop faible, pas de convention, formation pas faite, délai
    # dépassé. Ce n'est pas encore un abandon : la décision n'est pas prise,
    # et la créance reste due. C'est un dossier à trancher, et le distinguer
    # de l'abandon permet de savoir ce qui attend une décision.
    #
    # Il n'est donc ni clôturé ni gagné ni perdu : son montant reste compté
    # parmi les créances en cours. Ambre, hors de la rampe bleue des étapes :
    # ce n'est pas une étape de plus, c'est un dossier de côté.
    {"cle": "abandon-possible", "libelle": "Possible abandon de la créance",
     "couleur": "#c9862a", "icone": "?", "famille": "suspens"},
    {"cle": "cloture-recouvrement", "libelle": "Clôturé via recouvrement",
     "couleur": "#0ca30c", "icone": "✓", "famille": "gagne"},
    {"cle": "tribunal-gagne",
     "libelle": "Procédure via tribunaux clôturée — montant reçu",
     "couleur": "#0ca30c", "icone": "⚖", "famille": "gagne"},
    {"cle": "tribunal-perdu",
     "libelle": "Procédure via tribunaux clôturée — montant perdu",
     "couleur": "#d03b3b", "icone": "✕", "famille": "perdu"},
    # Renoncer est une décision du service, pas l'issue d'une procédure : elle
    # se prend à n'importe quelle étape, souvent sans qu'aucun tribunal ait
    # été saisi — créance trop faible pour les frais, débiteur radié,
    # insolvabilité établie. La distinguer de la défaite judiciaire permet de
    # savoir ce qu'on abandonne de soi-même, et de le chiffrer.
    #
    # Même rouge que la défaite judiciaire, comme les deux clôtures favorables
    # partagent le vert : c'est la famille qui porte la couleur. L'icône et le
    # libellé les séparent, y compris en vision deutan où le rouge et le vert
    # se confondent.
    {"cle": "abandon", "libelle": "Abandon de la créance",
     "couleur": "#d03b3b", "icone": "⊘", "famille": "perdu"},
]

# Les états de la première version de l'outil, pour ne pas perdre le suivi
# déjà saisi lors de la mise à jour.
ANCIENS_STATUTS = {
    "transmis": "transmis-contentieux",
    "avocat": "avocats",
    "tribunal": "tribunal-en-cours",
    "gagne": "cloture-recouvrement",
    "perdu": "tribunal-perdu",
}

CLES_STATUTS = {statut["cle"] for statut in STATUTS}
STATUT_INITIAL = "non-transmis"

# À partir de quelle étape un dossier est-il « transmis » ? De celle où il a
# quitté le service pour le contentieux. « En cours de transmission » ne
# compte pas : il est en train de partir, il n'est pas parti. « Possible
# abandon » non plus : il attend un arbitrage, et n'a justement pas été
# transmis.
#
# Les issues judiciaires en font partie : on ne va pas au tribunal sans être
# passé par là.
TRANSMIS = {"transmis-contentieux", "avocats", "tribunal-en-cours",
            "tribunal-gagne", "tribunal-perdu"}


# Deux portefeuilles dans un seul : les dossiers d'entreprise et ceux dont
# l'apprenant finance lui-même sa formation. Ils ne se transmettent pas au
# même responsable, ne se plaident pas de la même façon, et se mélangeaient
# dans tous les chiffres.
#
# D'où vient la réponse, dans cet ordre :
#   1. ce que le service a saisi — il sait, et ce qu'il sait l'emporte ;
#   2. une fiche d'entreprise trouvée à l'annuaire public, avec son SIREN ;
#   3. le nom lui-même — « SAS EDEN » est une société, « Jean MONNEY » non.
#
# Le troisième point est une déduction, et l'application le dit : « d'après
# le nom ». Un dossier mal classé se corrige d'un menu déroulant, et la
# correction tient.
FINANCEMENTS = ("entreprise", "personnel")


def financement_du_dossier(
    nom: str, entree: dict, fiche: dict | None = None
) -> tuple[str, str]:
    """Le type de financement, et ce sur quoi il repose."""
    saisi = str((entree or {}).get("financement") or "").strip().lower()
    if saisi in FINANCEMENTS:
        return saisi, "saisi"
    if fiche and str(fiche.get("siren") or "").strip():
        # Un apprenant qui exerce en son nom propre — auto-entrepreneur,
        # entreprise individuelle — a bien une fiche et un SIREN, sous son
        # prénom et son nom. Le répertoire le range en « entrepreneur
        # individuel », catégorie 1xxx : c'est une personne physique, et sa
        # formation reste un financement personnel. La prendre pour une
        # société envoyait son dossier au mauvais responsable — l'erreur
        # qu'on ne rattrape pas.
        from entreprises import est_personne_physique  # noqa: PLC0415

        if est_personne_physique(fiche):
            return "personnel", "annuaire"
        return "entreprise", "annuaire"

    from entreprises import ressemble_a_une_societe  # noqa: PLC0415

    if ressemble_a_une_societe(nom or ""):
        return "entreprise", "nom"
    return "personnel", "nom"


def a_ete_transmis(entree: dict) -> bool:
    """Le dossier est-il passé au contentieux, aujourd'hui ou avant ?

    Le statut du jour ne suffit pas : un dossier transmis puis clôturé via
    recouvrement n'affiche plus « transmis », et s'en tenir à l'étape
    courante ferait dire que rien n'a été transmis. L'historique des étapes,
    lui, garde la trace du passage.
    """
    if (entree.get("statut") or "") in TRANSMIS:
        return True
    return any((etape or {}).get("statut") in TRANSMIS
               for etape in (entree.get("historique") or []))
ORDRE_STATUTS = {statut["cle"]: rang for rang, statut in enumerate(STATUTS)}
FAMILLES = {statut["cle"]: statut["famille"] for statut in STATUTS}
# Clôturé veut dire « on n'y revient plus » : gagné ou perdu. Un dossier en
# suspens attend une décision, sa créance est toujours due, et il compte donc
# parmi les dossiers en cours.
CLOTURES = {cle for cle, famille in FAMILLES.items()
            if famille in ("gagne", "perdu")}
EN_SUSPENS = {cle for cle, famille in FAMILLES.items() if famille == "suspens"}
GAGNES = {cle for cle, famille in FAMILLES.items() if famille == "gagne"}
PERDUS = {cle for cle, famille in FAMILLES.items() if famille == "perdu"}

# Tranches d'ancienneté de la créance, comptées depuis l'échéance de la facture.
#
# Rampe orange, et non bleue : les étapes du process occupent déjà une rampe
# bleue, et deux échelles de la même teinte sur un même écran se confondraient.
# Validée pour le fond sombre — teinte unique, clarté monotone, écarts visibles.
# Du plus sombre au plus clair : c'est la créance la plus ancienne qui doit
# ressortir, c'est elle qui coûte le plus cher à laisser courir.
TRANCHES_ANCIENNETE = [
    {"cle": "0-90", "libelle": "Moins de 3 mois", "min": 0, "max": 90,
     "couleur": "#8f3d10"},
    {"cle": "91-180", "libelle": "3 à 6 mois", "min": 91, "max": 180,
     "couleur": "#bb4f14"},
    {"cle": "181-365", "libelle": "6 mois à 1 an", "min": 181, "max": 365,
     "couleur": "#e0621f"},
    {"cle": "365-730", "libelle": "1 à 2 ans", "min": 366, "max": 730,
     "couleur": "#f08a56"},
    {"cle": "730+", "libelle": "Plus de 2 ans", "min": 731, "max": 10 ** 6,
     "couleur": "#f9bc9c"},
]

# Au-delà, un dossier transmis qui n'a pas bougé mérite qu'on aille voir.
# Deux mois : le temps qu'un avocat accuse réception et engage la procédure.
SEUIL_DORMANCE = 60


def _nombre(valeur) -> float:
    """Lit un montant tel qu'il sort d'un tableur : « 1 280,50 », « €8.000,00 ».

    Une seule lecture des montants dans toute l'application : les espaces
    insécables de Monday et les milliers pointés des exports comptables se
    corrigeaient jusqu'ici à deux endroits, et l'un des deux prenait toujours
    du retard sur l'autre.
    """
    from dossiers import _montant  # noqa: PLC0415 - cycle

    return _montant(valeur)


def charger(chemin: Path) -> dict[str, dict]:
    if not chemin.exists():
        return {}
    try:
        donnees = json.loads(chemin.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return {}
    if not isinstance(donnees, dict):
        return {}
    return {reference: _migrer(entree) for reference, entree in donnees.items()}


def _migrer(entree) -> dict:
    """Reprend une entrée écrite par la version précédente de l'outil.

    Les étapes ont été renommées et détaillées ; sans cette reprise, un suivi
    déjà saisi retomberait silencieusement à « non transmis ».
    """
    if not isinstance(entree, dict):
        return {}
    entree = dict(entree)
    statut = entree.get("statut")
    if statut in ANCIENS_STATUTS:
        entree["statut"] = ANCIENS_STATUTS[statut]
    for etape in entree.get("historique") or []:
        if isinstance(etape, dict) and etape.get("statut") in ANCIENS_STATUTS:
            etape["statut"] = ANCIENS_STATUTS[etape["statut"]]
    return entree


def _date_courte(valeur: str) -> str:
    """Normalise une date saisie à la main vers JJ/MM/AAAA."""
    valeur = (valeur or "").strip()
    if not valeur:
        return ""
    for format_ in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(valeur[:10], format_).strftime("%d/%m/%Y")
        except ValueError:
            continue
    raise ValueError(f"Date incomprise : « {valeur} ». Attendu : JJ/MM/AAAA.")


# Le suivi est la seule chose de l'application qui n'existe nulle part
# ailleurs : ni Monday ni Gmail ne le reconstitueraient. Chaque écriture en
# garde donc l'état précédent, daté, avant d'écraser quoi que ce soit.
SAUVEGARDES = "sauvegardes-suivi"
NOMBRE_SAUVEGARDES = 30


def repertoire_sauvegardes(chemin_suivi: Path) -> Path:
    return chemin_suivi.parent / SAUVEGARDES


def sauvegardes(chemin_suivi: Path) -> list[Path]:
    """Les copies gardées, de la plus récente à la plus ancienne."""
    dossier = repertoire_sauvegardes(chemin_suivi)
    if not dossier.is_dir():
        return []
    return sorted(dossier.glob("suivi-*.json"), reverse=True)


def _sauvegarder(chemin: Path) -> None:
    """Met de côté l'état actuel avant de le remplacer.

    Une copie par écriture, dans la limite des trente dernières. Sans elle,
    une remise à zéro malencontreuse — ou un défaut que je n'ai pas encore
    trouvé — emporte des semaines de suivi sans recours.
    """
    if not chemin.exists():
        return
    try:
        ancien = chemin.read_text(encoding="utf-8")
    except OSError:
        return
    if not ancien.strip() or ancien.strip() == "{}":
        return

    dossier = repertoire_sauvegardes(chemin)
    try:
        dossier.mkdir(parents=True, exist_ok=True)
        # Une copie identique à la dernière n'apprend rien : on ne garde que
        # les états qui diffèrent, sinon trente sauvegardes couvrent trente
        # secondes de saisie au lieu de plusieurs semaines.
        precedentes = sorted(dossier.glob("suivi-*.json"), reverse=True)
        if precedentes and precedentes[0].read_text(encoding="utf-8") == ancien:
            return
        horodatage = datetime.now().strftime("%Y-%m-%d_%H%M%S")
        (dossier / f"suivi-{horodatage}.json").write_text(ancien, encoding="utf-8")
        for vieille in sorted(dossier.glob("suivi-*.json"),
                              reverse=True)[NOMBRE_SAUVEGARDES:]:
            vieille.unlink(missing_ok=True)
    except OSError:
        # Une sauvegarde impossible ne doit pas empêcher d'enregistrer : mieux
        # vaut un suivi à jour sans copie qu'un suivi qu'on ne peut plus
        # modifier.
        return


def restaurer(chemin_suivi: Path, nom: str) -> int:
    """Remet en place une copie datée. Renvoie le nombre de dossiers repris."""
    source = repertoire_sauvegardes(chemin_suivi) / Path(nom).name
    if not source.is_file():
        raise ValueError(f"Sauvegarde introuvable : {nom}")
    donnees = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(donnees, dict):
        raise ValueError(f"Sauvegarde illisible : {nom}")
    # L'état courant est sauvegardé à son tour : restaurer par erreur ne doit
    # pas être le geste qui perd tout.
    enregistrer(chemin_suivi, donnees)
    return len(donnees)


def enregistrer(chemin: Path, donnees: dict[str, dict]) -> None:
    _sauvegarder(chemin)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(
        json.dumps(donnees, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )


def mettre_a_jour(
    donnees: dict[str, dict],
    reference: str,
    statut: str | None = None,
    frais: str | None = None,
    note: str | None = None,
    horodatage: str | None = None,
    date_etape: str | None = None,
    convention: str | None = None,
    contexte: str | None = None,
    diplome: str | None = None,
    echeance: str | None = None,
    references: str | None = None,
    financement: str | None = None,
    telephone: str | None = None,
    adresse_postale: str | None = None,
) -> dict:
    if statut is not None and statut not in CLES_STATUTS:
        raise ValueError(f"Statut inconnu : {statut}")

    entree = dict(donnees.get(reference) or {})
    historique = [dict(e) for e in (entree.get("historique") or [])]

    if statut is not None and statut != entree.get("statut"):
        # Chaque changement d'étape est daté au moment où il est saisi. La date
        # reste modifiable ensuite : une étape se saisit souvent après coup.
        historique.append({
            "statut": statut,
            "date": _date_courte(date_etape) if date_etape
            else datetime.now().strftime("%d/%m/%Y"),
        })
        entree["historique"] = historique
    if statut is not None:
        entree["statut"] = statut
    if frais is not None:
        entree["frais"] = _nombre(frais)
    if note is not None:
        entree["note"] = note.strip()

    # Ce que le tableau ne dit pas, le service le sait souvent. Ces trois
    # valeurs se saisissent donc à la main, et l'emportent ensuite sur ce que
    # l'export a lu : une chaîne vide efface la saisie et rend la main au
    # tableau, elle ne vaut pas « non ».
    # Le contexte est du texte libre, pas un oui/non : ce que le service sait
    # et qu'aucun tableau ne porte — appels sans réponse, chèque de caution
    # encaissé puis rejeté, arrangement verbal non tenu.
    # Entreprise ou financement personnel. Deduit du nom a defaut, mais une
    # deduction se trompe — « JAADI PERFORM » est une societe que son nom ne
    # designe pas comme telle. Ce qui est saisi ici l'emporte et tient.
    if financement is not None:
        choix = str(financement).strip().lower()
        if choix and choix not in FINANCEMENTS:
            raise ValueError(f"Financement inconnu : {financement}")
        if choix:
            entree["financement"] = choix
        else:
            entree.pop("financement", None)

    # Le telephone et l'adresse : le tableau ne les porte pas toujours, et
    # ce qui manque se retrouve a la main — un appel, une recherche. Ce qui
    # est saisi ici l'emporte sur le tableau et tient.
    for champ, valeur in (("telephone", telephone),
                          ("adresse_postale", adresse_postale)):
        if valeur is not None:
            texte = " ".join(str(valeur).split())
            if texte:
                entree[champ] = texte
            else:
                entree.pop(champ, None)

    for champ, valeur in (("convention", convention), ("diplome", diplome),
                          ("contexte", contexte)):
        if valeur is not None:
            texte = str(valeur).strip()
            if texte:
                entree[champ] = texte
            else:
                entree.pop(champ, None)
    # Une prestation facturée sous un outil précédent garde son numéro
    # d'alors dans les échanges de l'époque. Ce numéro n'est nulle part dans
    # le tableau : il se saisit ici, et sert à la recherche comme les autres.
    if references is not None:
        propres = [
            morceau.strip()
            for morceau in SEPARATEURS_MULTIVALEUR.split(references)
            if morceau.strip()
        ]
        if propres:
            entree["references"] = propres
        else:
            entree.pop("references", None)

    if echeance is not None:
        texte = _date_courte(echeance)
        if texte:
            entree["echeance"] = texte
        else:
            entree.pop("echeance", None)
    entree["maj"] = horodatage or datetime.now().strftime("%d/%m/%Y %H:%M")

    donnees[reference] = entree
    return entree


def dater_etape(
    donnees: dict[str, dict], reference: str, rang: int, date: str
) -> dict:
    """Corrige la date d'une étape déjà enregistrée, ou la supprime si vide.

    Une étape se saisit souvent des jours après s'être produite : sans cette
    correction, la durée de procédure serait fausse de toute la latence de
    saisie.
    """
    entree = dict(donnees.get(reference) or {})
    historique = [dict(e) for e in (entree.get("historique") or [])]
    if not 0 <= rang < len(historique):
        raise ValueError("Étape inconnue.")

    if date.strip():
        historique[rang]["date"] = _date_courte(date)
    else:
        historique.pop(rang)

    historique.sort(key=lambda etape: _date_lisible(etape.get("date")) or datetime.min)
    entree["historique"] = historique
    entree["maj"] = datetime.now().strftime("%d/%m/%Y %H:%M")
    donnees[reference] = entree
    return entree


# Monday date ses colonnes en ISO (« 2024-03-01 »), un tableur en français
# (« 01/03/2024 »). N'accepter que la seconde forme rendait illisible toute
# echeance venue de Monday : cinquante-deux dossiers etaient annonces « sans
# echeance » alors qu'ils en avaient une.
FORMATS_DATE = ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y", "%Y/%m/%d")


def _date_francaise(valeur) -> str:
    """« 2024-07-14 » devient « 14/07/2024 ». Ce qui n'est pas une date est
    rendu tel quel : une valeur inattendue doit rester visible."""
    date = _date_lisible(valeur)
    if date is not None:
        return date.strftime("%d/%m/%Y")
    return str(valeur or "").strip()


def _date_lisible(valeur) -> datetime | None:
    texte = str(valeur or "").strip()[:10]
    if not texte:
        return None
    for format_ in FORMATS_DATE:
        try:
            return datetime.strptime(texte, format_)
        except ValueError:
            continue
    return None


def parcours_dossier(entree: dict) -> dict:
    """Dates clés d'un dossier : entrée au contentieux, clôture, durée.

    Le contentieux commence dès la mise en transmission : c'est ce jour-là que
    le dossier quitte le recouvrement amiable, et c'est de là que se compte la
    durée d'une procédure.
    """
    historique = [
        etape for etape in (entree.get("historique") or [])
        if isinstance(etape, dict) and _date_lisible(etape.get("date"))
    ]
    historique.sort(key=lambda etape: _date_lisible(etape["date"]))

    debut = cloture = None
    issue = ""
    for etape in historique:
        cle = etape.get("statut")
        if cle in CLOTURES:
            cloture = _date_lisible(etape["date"])
            issue = cle
        elif cle != STATUT_INITIAL and debut is None:
            debut = _date_lisible(etape["date"])

    duree = (cloture - debut).days if (debut and cloture) else None
    return {
        "etapes": historique,
        "debut": debut.strftime("%d/%m/%Y") if debut else "",
        "cloture": cloture.strftime("%d/%m/%Y") if cloture else "",
        "issue": issue,
        "duree_jours": duree,
    }


def _jours_depuis(valeur, reference: datetime | None = None) -> int | None:
    date = _date_lisible(valeur)
    if date is None:
        return None
    return ((reference or datetime.now()) - date).days


def tranche_anciennete(jours: int | None) -> dict | None:
    if jours is None or jours < 0:
        return None
    for tranche in TRANCHES_ANCIENNETE:
        if tranche["min"] <= jours <= tranche["max"]:
            return tranche
    return TRANCHES_ANCIENNETE[-1]


def _oui_non(valeur) -> bool | None:
    """Vrai, faux, ou rien du tout. La lecture est celle de la note de
    synthèse, pour que les deux ne se contredisent jamais."""
    import synthese as module_synthese  # noqa: PLC0415 - import tardif, cycle

    return module_synthese._oui_non(valeur)


def _lire_recapitulatif(chemin: Path) -> list[dict]:
    texte = chemin.read_text(encoding="utf-8-sig")
    return list(csv.DictReader(texte.splitlines(), delimiter=";"))


# Une minute de battement : « maj » est daté à la minute, si bien qu'une note
# écrite dans la même minute que l'enregistrement paraîtrait périmée de
# cinquante-neuf secondes. Signaler à tort use le signal.
BATTEMENT_NOTE = 60


def purger_references_parasites(chemin_suivi: Path) -> list[str]:
    """Retire du suivi les « références » qui n'en sont pas.

    Une chaîne comme « goog_97526804 » ou « groups/13606280 » a la forme
    d'un numéro de facture sans en être un : elle vient de la plomberie des
    messages. Retenue comme référence du dossier, elle entrait dans la
    requête Gmail — et « goog_97526804 » figure dans le corps de presque
    tous les messages Gmail. Le dossier ramassait alors des conversations
    entières sans rapport, avec les échanges d'autres apprenants.

    Renvoie les dossiers dont une référence a été retirée : leurs pièces ont
    été rassemblées sur un critère faux, et il faut les refaire.
    """
    from dossiers import ressemble_a_une_facture  # noqa: PLC0415 - cycle

    etats = charger(chemin_suivi)
    touches: list[str] = []
    for reference, entree in etats.items():
        gardees = [r for r in (entree.get("references") or [])
                   if ressemble_a_une_facture(r)]
        if len(gardees) != len(entree.get("references") or []):
            entree["references"] = gardees
            touches.append(reference)
    if touches:
        enregistrer(chemin_suivi, etats)
    return sorted(touches)


def raison_note_perimee(repertoire: Path, etat: dict) -> str:
    """Pourquoi cette note est à refaire : « version », « suivi », ou rien.

    « 37 notes sont en cours de mise à jour » devant un écran qu'on vient
    d'ouvrir fait craindre que l'outil se refasse tout seul tous les jours. Ce
    n'est pas le cas — mais rien ne le disait, et la question s'est posée.
    Distinguer les deux causes y répond dans l'application, une fois pour
    toutes : une mise à jour de l'outil périme les notes d'un coup, un
    changement de suivi n'en périme que les siennes.
    """
    ecrites = [(repertoire / nom).stat().st_mtime
               for nom in ("synthese.pdf", "synthese.html")
               if (repertoire / nom).exists()]
    if not ecrites:
        return ""

    marque = repertoire / "synthese.version"
    try:
        version = marque.read_text(encoding="utf-8").strip()
    except OSError:
        return "version"
    if version != VERSION:
        return "version"

    enregistre = _horodatage(etat.get("maj") or "")
    if enregistre is None:
        return ""
    if enregistre.timestamp() > max(ecrites) + BATTEMENT_NOTE:
        return "suivi"
    return ""


def note_perimee(repertoire: Path, etat: dict) -> bool:
    """Vrai si la note de synthèse ne dit plus ce qu'elle dirait aujourd'hui.

    Deux façons de vieillir, et la seconde est la plus trompeuse.

    Le suivi a bougé depuis. Ce qui entre dans la note — échéance,
    convention, diplôme, contexte, note interne, étape — est justement ce que
    le suivi enregistre, et chaque enregistrement est daté : comparer les
    deux dates suffit, là où relire la note pour la comparer à ce qu'on
    écrirait aujourd'hui reviendrait à la refaire pour savoir s'il faut la
    refaire. Le cas courant n'est pas une saisie oubliée, c'est un fichier de
    suivi appliqué après coup, qui renseigne l'échéance et le contexte de
    cent cinquante dossiers dont les notes datent de l'export.

    L'outil a changé depuis. La même facture jointe à sept relances tenait
    sept lignes avant qu'on ne regroupe les pièces par document : la note
    s'ouvre, paraît intacte, et l'on croit la correction perdue alors qu'elle
    n'a simplement jamais été appliquée à ce fichier-là. Chaque note écrite
    porte donc la version qui l'a écrite, à côté d'elle.
    """
    ecrites = [(repertoire / nom).stat().st_mtime
               for nom in ("synthese.pdf", "synthese.html")
               if (repertoire / nom).exists()]
    if not ecrites:
        return False

    marque = repertoire / "synthese.version"
    try:
        version = marque.read_text(encoding="utf-8").strip()
    except OSError:
        # Pas de marque : la note vient d'une version antérieure à la marque
        # elle-même, donc d'avant celle qui tourne.
        return True
    if version != VERSION:
        return True

    enregistre = _horodatage(etat.get("maj") or "")
    if enregistre is None:
        return False
    return enregistre.timestamp() > max(ecrites) + BATTEMENT_NOTE


def _horodatage(valeur: str) -> datetime | None:
    """« 07/09/2026 15:12 » tel que le suivi l'écrit, ou rien."""
    try:
        return datetime.strptime(str(valeur).strip(), "%d/%m/%Y %H:%M")
    except ValueError:
        return None


def _pieces_cles_presentes(repertoire: Path) -> list[str]:
    """Les sous-dossiers de « pieces-cles » qui portent au moins un fichier."""
    racine = repertoire / "pieces-cles"
    try:
        return sorted(
            sous.name for sous in racine.iterdir()
            if sous.is_dir() and any(f.is_file() for f in sous.iterdir())
        )
    except OSError:
        return []


def inventaire(racine_sortie: Path, chemin_suivi: Path,
               annuaire: dict | None = None) -> list[dict]:
    """Croise ce que l'export a produit avec l'état de suivi de chaque dossier.

    Un dossier absent du suivi est simplement « non transmis » : le fichier de
    suivi n'a pas besoin d'être alimenté à l'avance.
    """
    recapitulatif = racine_sortie / "_recapitulatif.csv"
    if not recapitulatif.exists():
        return []

    suivi = charger(chemin_suivi)
    dossiers: list[dict] = []

    for rangee in _lire_recapitulatif(recapitulatif):
        reference = (rangee.get("reference") or "").strip()
        if not reference:
            continue

        repertoire = racine_sortie / (rangee.get("repertoire") or "")
        etat = suivi.get(reference) or {}
        statut = etat.get("statut") or STATUT_INITIAL
        if statut not in CLES_STATUTS:
            statut = STATUT_INITIAL
        financement, origine_financement = financement_du_dossier(
            (rangee.get("nom") or "").strip(),
            etat,
            (annuaire or {}).get(reference),
        )

        dossiers.append(
            {
                "reference": reference,
                "nom": (rangee.get("nom") or "").strip(),
                "emails": (rangee.get("emails") or "").strip(),
                # De quoi joindre le debiteur autrement que par mail, et lui
                # ecrire : c'est ce que demande un dossier a trancher.
                # La saisie du service l'emporte : le tableau se tait
                # souvent, et ce qui a ete retrouve a la main ne doit pas
                # etre efface par le prochain export.
                "telephone": (etat.get("telephone")
                              or rangee.get("telephone") or "").strip(),
                "adresse_postale": (etat.get("adresse_postale")
                                    or rangee.get("adresse_postale") or "").strip(),
                "adresse_complete": (
                    True if etat.get("adresse_postale")
                    else (rangee.get("adresse_complete") or "").strip() != "non"
                ),
                "source_adresse": (rangee.get("source_adresse") or "").strip(),
                "factures": (rangee.get("factures") or "").strip(),
                "montant_du": _nombre(rangee.get("montant_du")),
                # « 0 € » se lit comme une dette soldée. Un montant que
                # personne n'a renseigné — un dossier retrouvé sur le disque,
                # une ligne du tableau sans colonne de montant — n'est pas
                # zéro : il est inconnu, et l'écrire zéro est un mensonge sur
                # la seule valeur qui décide d'aller ou non au contentieux.
                "montant_renseigne": bool(
                    str(rangee.get("montant_du") or "").strip()),
                "montant_total": _nombre(rangee.get("montant_total")),
                # Ce que le tableau de suivi dit l'emporte sur ce que
                # l'export a ramené : c'est lui qui tient les encaissements.
                "montant_recu": _nombre(
                    etat.get("montant_recu") or rangee.get("montant_recu")),
                "montant_prorata": _nombre(
                    etat.get("montant_prorata") or rangee.get("montant_prorata")),
                "nb_mails": int(_nombre(rangee.get("nb_mails"))),
                # Ce que la recherche a compté et repéré, tel que le
                # récapitulatif le porte : la page aux huit onglets le montre
                # dans son onglet Mails sans rien chercher elle-même.
                "nb_recus": int(_nombre(rangee.get("nb_recus"))),
                "nb_envoyes": int(_nombre(rangee.get("nb_envoyes"))),
                "echeancier": (rangee.get("echeancier") or "").strip(),
                "derniere_reponse": (rangee.get("derniere_reponse") or "").strip(),
                "nb_pieces_jointes": int(_nombre(rangee.get("nb_pieces_jointes"))),
                "premier_mail": (rangee.get("premier_mail") or "").strip(),
                "dernier_mail": (rangee.get("dernier_mail") or "").strip(),
                "mise_en_demeure": (rangee.get("mise_en_demeure") or "").strip(),
                "contestation": (rangee.get("contestation") or "").strip(),
                "jours_sans_echange": (rangee.get("jours_sans_echange") or "").strip(),
                "statut_export": (rangee.get("statut") or "").strip(),
                # Un dossier clos n'est plus a recouvrer : les repartitions
                # qui portent sur le reste a faire doivent pouvoir l'ecarter
                # sans redecouvrir quelles etapes sont des issues.
                "clos": statut in CLOTURES,
                # Transmis au contentieux, aujourd'hui ou avant : c'est le
                # travail rendu, et la question qu'on pose en premier devant
                # un portefeuille.
                "transmis": a_ete_transmis(etat),
                # Entreprise ou financement personnel : deux portefeuilles
                # qui se transmettent a deux responsables differents.
                "financement": financement,
                "financement_source": origine_financement,
                # Exécution de la formation, telle que le tableau la connaît.
                # Trois états, jamais deux : ce que le tableau ne dit pas ne
                # doit pas se lire comme un « non ».
                # La saisie du service l'emporte sur ce que l'export a lu :
                # le tableau se tait souvent, le service sait.
                "convention_signee": _oui_non(
                    etat.get("convention") or rangee.get("convention_signee")),
                "diplome": _oui_non(etat.get("diplome") or rangee.get("diplome")),
                # Les pièces versées à la main voyagent avec le dossier : la
                # page les liste, et la note les reprend.
                "pieces": [dict(p) for p in (etat.get("pieces") or [])],
                # Les pièces clés réunies au dossier, d'où qu'elles viennent
                # — jointes à un message, téléchargées du tableau, versées à
                # la main. Un relevé de compte déposé dans Monday est au
                # dossier sans avoir été « versé » : la liste doit le voir.
                "pieces_cles": _pieces_cles_presentes(repertoire),
                "references": list(etat.get("references") or []),
                # Adresses reprises d'un export de facturation : elles servent
                # la recherche au même titre que celles du tableau, et sont
                # souvent les seules connues du dossier.
                "adresses": list(etat.get("adresses") or []),
                "contexte": etat.get("contexte") or "",
                "convention_saisie": bool(etat.get("convention")),
                "diplome_saisi": bool(etat.get("diplome")),
                "heures_theoriques": (
                    etat.get("heures_theoriques")
                    or rangee.get("heures_theoriques") or "").strip(),
                "heures_log": (
                    etat.get("heures_log") or rangee.get("heures_log") or "").strip(),
                # Un débiteur portant plusieurs factures a un sous-dossier par
                # facture ; l'état de suivi reste porté par le dossier entier,
                # puisque c'est lui qui part au contentieux.
                "sous_dossiers": int(_nombre(rangee.get("sous_dossiers_factures"))),
                "sous_dossiers_adresses": int(
                    _nombre(rangee.get("sous_dossiers_adresses"))
                ),
                "repertoire": str(repertoire),
                # Le PDF quand il existe, la page HTML sinon : quand le PDF
                # n'a pas pu être réécrit, c'est le HTML qui porte la note à
                # jour, et c'est lui qu'il faut ouvrir.
                "a_synthese": ((repertoire / "synthese.pdf").exists()
                               or (repertoire / "synthese.html").exists()),
                "fichier_synthese": (
                    "synthese.pdf" if (repertoire / "synthese.pdf").exists()
                    else "synthese.html"),
                "note_perimee": note_perimee(repertoire, etat),
                # Pourquoi elle l'est : « version » quand l'outil a changé —
                # toutes les notes d'un coup —, « suivi » quand c'est ce
                # dossier-là qui a bougé. La page le dit, faute de quoi un
                # bandeau à chaque ouverture passe pour un défaut.
                "note_raison": raison_note_perimee(repertoire, etat),
                "a_index": (repertoire / "index.csv").exists(),
                # État de suivi
                "statut": statut,
                "frais": _nombre(etat.get("frais")),
                "note": etat.get("note") or "",
                "maj": etat.get("maj") or "",
                # Le parcours saisi dans l'application. Les dates relevées dans
                # Monday figurent à part, au récapitulatif : celles-ci sont
                # celles du service, et lui seul les corrige.
                **parcours_dossier(etat),
                # Normalisée à l'affichage, et pas seulement à l'export : un
                # récapitulatif déjà produit garde la forme ISO de Monday, et
                # rien ne justifie de le refaire pour cela.
                "date_echeance": _date_francaise(
                    etat.get("echeance") or rangee.get("date_echeance")),
                "echeance_saisie": bool(etat.get("echeance")),
                # La tranche d'anciennete du dossier, calculee ici : la page
                # en a besoin pour montrer le detail d'une tranche, et la
                # recalculer de son cote ferait diverger les deux bornages.
                "tranche_anciennete": (
                    (tranche_anciennete(_jours_depuis(
                        etat.get("echeance") or rangee.get("date_echeance")))
                     or {}).get("cle") or "inconnue"),
                "anciennete_jours": _jours_depuis(
                    etat.get("echeance") or rangee.get("date_echeance")),
                # Jours écoulés depuis le dernier changement d'étape. None quand
                # le dossier n'a jamais bougé : ce n'est pas un dossier qui
                # dort, c'est un dossier qui n'est pas encore parti.
                "jours_sans_mouvement": _jours_depuis(
                    (etat.get("historique") or [{}])[-1].get("date")
                    if etat.get("historique") else None
                ),
                "date_contentieux_monday": (
                    rangee.get("date_contentieux") or "").strip(),
                "date_cloture_monday": (rangee.get("date_cloture") or "").strip(),
            }
        )

    return dossiers


def supprimer(
    racine_sortie: Path,
    chemin_suivi: Path,
    references: list[str],
    avec_fichiers: bool = False,
    avec_suivi: bool = False,
) -> dict:
    """Retire des dossiers de la liste, et de rien d'autre par défaut.

    Les fichiers produits ne sont effacés que si on le demande : un dossier
    retiré de la liste par erreur se retrouve sur le disque, un répertoire
    supprimé ne revient pas. La suppression est refusée hors du répertoire
    d'export — un chemin venu d'un fichier n'a pas à pouvoir désigner
    n'importe où.

    Le suivi saisi à la main — étapes, dates, frais, notes, contexte, pièces
    versées — n'est emporté que si on le demande explicitement. Il partait
    jusqu'ici avec la ligne de la liste : on répondait « non » à « effacer
    aussi votre suivi », et il était efface quand même. C'est la seule chose
    ici qui ne se refasse pas — aucun export ne la reconstitue.
    """
    voulues = {reference.strip() for reference in references if reference.strip()}
    if not voulues:
        return {"retires": 0, "effaces": 0}

    recapitulatif = racine_sortie / "_recapitulatif.csv"
    retires: list[dict] = []
    if recapitulatif.exists():
        rangees = _lire_recapitulatif(recapitulatif)
        gardees = []
        for rangee in rangees:
            if (rangee.get("reference") or "").strip() in voulues:
                retires.append(rangee)
            else:
                gardees.append(rangee)
        if retires:
            entetes = list(rangees[0].keys())
            with recapitulatif.open("w", encoding="utf-8-sig", newline="") as fichier:
                redacteur = csv.DictWriter(fichier, entetes, delimiter=";")
                redacteur.writeheader()
                redacteur.writerows(gardees)

    oublies: list[str] = []
    if avec_suivi:
        suivi = charger(chemin_suivi)
        oublies = [reference for reference in voulues if reference in suivi]
        for reference in oublies:
            del suivi[reference]
        if oublies:
            enregistrer(chemin_suivi, suivi)

    effaces = 0
    if avec_fichiers:
        racine = racine_sortie.resolve()
        for rangee in retires:
            nom = (rangee.get("repertoire") or "").strip()
            if not nom:
                continue
            chemin = (racine_sortie / nom).resolve()
            # Le nom vient d'un fichier : il ne doit désigner qu'un
            # sous-répertoire de l'export, jamais l'export lui-même.
            if chemin == racine or racine not in chemin.parents:
                continue
            if chemin.is_dir():
                shutil.rmtree(chemin, ignore_errors=True)
                effaces += 1

    return {"retires": len(retires), "effaces": effaces,
            "oublies": len(oublies)}


def nb_factures(dossiers: list[dict]) -> int:
    """Combien de factures les dossiers portent, et non combien de dossiers.

    Un dossier groupe toutes les factures d'un même débiteur : « SAS EDEN,
    trois factures » est une ligne et trois créances. Le service, lui, compte
    en factures — c'est ce que porte son tableau —, et lire « 53 dossiers »
    en croyant lire « 53 factures » fait chercher une erreur là où il n'y en
    a pas.

    Chaque numéro n'est compté qu'une fois : une même facture rattachée à
    deux dossiers — cela arrive après une fusion — n'en fait pas deux.
    """
    vues: set[str] = set()
    for dossier in dossiers:
        numeros = [
            numero.strip()
            for numero in str(dossier.get("factures") or "").split("|")
            if numero.strip()
        ]
        # Un dossier dont le récapitulatif ne porte pas la colonne compte
        # pour sa propre référence : elle est son numéro de facture.
        vues.update(numeros or [str(dossier.get("reference") or "").strip()])
    vues.discard("")
    return len(vues)


def tranches_anciennete(dossiers: list[dict]) -> list[dict]:
    """Montant encore dû, par ancienneté de la créance.

    Sur les seuls dossiers non clôturés : une créance recouvrée n'a plus
    d'ancienneté, et la compter gonflerait les tranches les plus vieilles de
    tout ce qui a justement été réglé.
    """
    par_cle = {
        tranche["cle"]: dict(tranche, montant=0.0, nombre=0)
        for tranche in TRANCHES_ANCIENNETE
    }
    sans_echeance = {"montant": 0.0, "nombre": 0}

    for dossier in dossiers:
        if dossier["statut"] in CLOTURES:
            continue
        tranche = tranche_anciennete(dossier.get("anciennete_jours"))
        cible = par_cle[tranche["cle"]] if tranche else sans_echeance
        cible["montant"] += dossier["montant_du"]
        cible["nombre"] += 1

    resultat = [par_cle[tranche["cle"]] for tranche in TRANCHES_ANCIENNETE]
    if sans_echeance["nombre"]:
        # Jamais fondu dans une tranche : une échéance absente du tableau ne
        # doit pas passer pour une créance récente.
        resultat.append({
            "cle": "inconnue", "libelle": "Échéance non renseignée",
            "couleur": "#5a6070", **sans_echeance,
        })
    return resultat


def dormants(dossiers: list[dict], seuil: int = SEUIL_DORMANCE) -> list[dict]:
    """Dossiers transmis qui n'ont pas bougé depuis plus de `seuil` jours.

    Les dossiers jamais transmis en sont exclus : ils ne dorment pas, ils
    n'ont pas encore commencé — et les mêler ferait perdre de vue les vrais
    dossiers en souffrance.
    """
    retenus = [
        dossier
        for dossier in dossiers
        if dossier["statut"] not in CLOTURES
        and dossier["statut"] != STATUT_INITIAL
        and (dossier.get("jours_sans_mouvement") or 0) > seuil
    ]
    retenus.sort(key=lambda d: -(d.get("jours_sans_mouvement") or 0))
    return retenus


def courbe_par_mois(dossiers: list[dict], mois_max: int = 24) -> dict:
    """Répartition du portefeuille par étape, mois après mois.

    À la fin de chaque mois, où en était chaque dossier ? C'est la lecture qui
    répond à « où en sommes-nous globalement » : un simple décompte des étapes
    atteintes montrerait une progression même là où tout stagne.

    Un dossier n'apparaît qu'à partir du mois de sa première étape datée : le
    faire figurer avant reviendrait à inventer un portefeuille qui n'existait
    pas encore.
    """
    parcours = []
    for dossier in dossiers:
        etapes = [
            (_date_lisible(etape["date"]), etape.get("statut"))
            for etape in dossier.get("etapes") or []
            if _date_lisible(etape.get("date"))
        ]
        if etapes:
            parcours.append(sorted(etapes))

    if not parcours:
        return {"mois": [], "series": []}

    premier = min(etapes[0][0] for etapes in parcours)
    dernier = datetime.now()

    mois: list[str] = []
    curseur = datetime(premier.year, premier.month, 1)
    while curseur <= dernier and len(mois) < mois_max:
        mois.append(curseur.strftime("%m/%Y"))
        curseur = (
            datetime(curseur.year + 1, 1, 1)
            if curseur.month == 12
            else datetime(curseur.year, curseur.month + 1, 1)
        )
    # Au-delà du plafond, on garde les mois les plus récents : c'est la
    # situation actuelle qui intéresse, pas le début de l'historique.
    mois = mois[-mois_max:]

    # Les deux clôtures favorables — amiable et judiciaire — sont réunies en
    # une seule bande : elles portent la même couleur d'état, et deux bandes
    # vertes voisines se liraient comme une seule. Le détail reste au tableau
    # des dossiers et dans les tuiles, où l'icône et le libellé les séparent.
    bandes = [
        {"cle": statut["cle"], "libelle": statut["libelle"],
         "couleur": statut["couleur"], "icone": statut["icone"],
         "famille": statut["famille"]}
        for statut in STATUTS if statut["famille"] == "cours"
    ] + [
        {"cle": "suspens", "libelle": "Possible abandon — à trancher",
         "couleur": "#c9862a", "icone": "?", "famille": "suspens"},
        {"cle": "gagne", "libelle": "Clôturé — montant récupéré",
         "couleur": "#0ca30c", "icone": "✓", "famille": "gagne"},
        {"cle": "perdu", "libelle": "Clôturé — montant perdu",
         "couleur": "#d03b3b", "icone": "✕", "famille": "perdu"},
    ]
    vers_bande = {
        statut["cle"]: (
            statut["cle"] if statut["famille"] == "cours" else statut["famille"]
        )
        for statut in STATUTS
    }

    comptes = {bande["cle"]: [0] * len(mois) for bande in bandes}
    for rang, libelle in enumerate(mois):
        mois_courant, annee = libelle.split("/")
        fin = datetime(int(annee), int(mois_courant), 1)
        fin = (
            datetime(fin.year + 1, 1, 1)
            if fin.month == 12
            else datetime(fin.year, fin.month + 1, 1)
        )
        for etapes in parcours:
            atteintes = [cle for date, cle in etapes if date < fin]
            if atteintes:
                comptes[vers_bande.get(atteintes[-1], atteintes[-1])][rang] += 1

    return {
        "mois": mois,
        "series": [
            dict(bande, valeurs=comptes[bande["cle"]])
            for bande in bandes
            if any(comptes[bande["cle"]])
        ],
    }


# Ce qu'un fichier de suivi apporte a un dossier deja exporte. La colonne
# d'origine n'a pas a etre nommee ici : les intitules sont reconnus par le
# meme mecanisme que pour l'export.
# L'étape écrite dans le tableau du service, traduite en étape de l'outil.
# Les cinq motifs de « ne peut pas passer en contentieux » disent tous la même
# chose : le service renonce. C'est un abandon de créance, et le motif est
# conservé tel quel — c'est lui qui justifie la décision.
ETAPES_DU_TABLEAU = (
    ("transmis au service contentieux", "transmis-contentieux"),
    ("mise en demeure transmise", "transmission-en-cours"),
    ("a transmettre au service contentieux", STATUT_INITIAL),
    # « Ne peut pas passer en contentieux » n'est pas une décision d'abandon :
    # c'est le constat qu'une voie est fermée. Le dossier attend qu'on
    # tranche, et la créance reste due entre-temps.
    ("ne peut pas passer en contentieux", "abandon-possible"),
    ("ne peut pas passer  en contentieux", "abandon-possible"),
)


def etape_depuis_tableau(valeur: str) -> str:
    """L'étape de l'outil que désigne la mention du tableau, s'il y en a une.

    Comparaison sur le texte mis à plat, et par appartenance : le tableau
    écrit « Pas de convention - Ne peut pas passer  en contentieux », avec
    deux espaces et un motif devant. C'est la fin de la phrase qui décide.
    """
    import synthese as module_synthese  # noqa: PLC0415 - cycle

    plat = module_synthese._aplatir(valeur)
    if not plat:
        return ""
    for mention, etape in ETAPES_DU_TABLEAU:
        if mention in plat:
            return etape
    return ""


CHAMPS_COMPLETABLES = ("convention_signee", "diplome", "heures_theoriques",
                       "heures_log", "date_echeance")


def reprendre_etape(entree: dict, brut: str) -> bool:
    """Applique au dossier l'étape que son tableau lui donne.

    Vrai si l'étape a changé. La règle est la même d'où que vienne le
    tableau — un fichier de suivi ou Monday : on reprend l'étape tant que
    personne n'y a touché dans l'application, c'est-à-dire tant que le
    dossier n'en a aucune, ou qu'il porte exactement celle que ce même
    tableau avait posée. Une étape saisie à la main est plus récente et plus
    sûre : elle ne se laisse jamais écraser.
    """
    brut = " ".join(str(brut or "").split())
    etape = etape_depuis_tableau(brut)
    if not etape:
        return False

    posee_par_le_tableau = (
        entree.get("etape_tableau")
        and entree.get("statut") == etape_depuis_tableau(entree["etape_tableau"])
    )
    vierge = not entree.get("statut") and not entree.get("historique")
    change = (vierge or posee_par_le_tableau) and entree.get("statut") != etape

    if change:
        entree["statut"] = etape
        entree["historique"] = [
            *(entree.get("historique") or []),
            {"statut": etape, "date": datetime.now().strftime("%d/%m/%Y")},
        ]
        # Le motif vaut d'être conservé : « montant trop faible », « pas de
        # convention » expliquent la décision, et sans eux la liste des
        # dossiers mis de côté est incompréhensible.
        if brut and not entree.get("note"):
            entree["note"] = brut
    entree["etape_tableau"] = brut
    return change


def reprendre_etapes_du_tableau(dossiers, chemin_suivi: Path) -> int:
    """Reprend les étapes que le tableau donne, pour tout un lot de dossiers.

    Sert au chemin Monday : le tableau y porte souvent l'étape du dossier, et
    la ressaisir à la main dans l'application n'aurait aucun sens.
    """
    etats = charger(chemin_suivi)
    changes = 0
    for dossier in dossiers:
        brut = getattr(dossier, "etape", "")
        if not brut:
            continue
        entree = dict(etats.get(dossier.reference) or {})
        if reprendre_etape(entree, brut):
            changes += 1
        etats[dossier.reference] = entree
    if changes:
        enregistrer(chemin_suivi, etats)
    return changes


def completer_depuis_grille(
    grille: list[tuple[int, list[str]]],
    references_connues: list[dict],
    chemin_suivi: Path,
) -> dict:
    """Complète les dossiers déjà exportés avec un fichier de suivi.

    Le rapprochement se fait sur le numéro de facture, jamais sur le nom : deux
    apprenantes peuvent être homonymes, deux factures non. Une ligne du fichier
    qui ne correspond à aucun dossier est comptée à part plutôt qu'ignorée —
    c'est souvent le signe d'un fichier qui n'est pas le bon.

    Seules les valeurs renseignées dans le fichier sont écrites : une colonne
    vide ne vient jamais effacer ce qui est déjà là.
    """
    from dossiers import dossiers_depuis_grille  # noqa: PLC0415 - cycle

    lignes = dossiers_depuis_grille(
        grille, "fichier de suivi", ignorer_lignes_incompletes=True)

    # Un dossier porte plusieurs factures ; chacune doit pouvoir le retrouver.
    par_facture: dict[str, str] = {}
    for dossier in references_connues:
        cles = [dossier["reference"]] + [
            f.strip() for f in (dossier.get("factures") or "").split("|")
        ]
        for cle in cles:
            if cle.strip():
                par_facture.setdefault(_cle_facture(cle), dossier["reference"])

    # Rapprochement de secours : même raison sociale et même montant. Une
    # facture émise sous un autre outil ne partage aucun numéro avec celle du
    # tableau — mais elle porte le même débiteur et la même somme, et deux
    # dossiers distincts qui coïncideraient sur les deux sont improbables.
    connus = {d["reference"]: d for d in references_connues}

    par_debiteur: dict[tuple[str, int], str] = {}
    for dossier in references_connues:
        nom = _cle_nom(dossier.get("nom"))
        for champ in ("montant_du", "montant_total"):
            centimes = round(_nombre(dossier.get(champ)) * 100)
            if nom and centimes:
                par_debiteur.setdefault((nom, centimes), dossier["reference"])

    suivi = charger(chemin_suivi)
    completes, touchees, adressees, illisibles, etapes = 0, 0, 0, 0, 0
    # Dossiers que plusieurs lignes revendiquaient sans les départager : ils
    # sont nommés dans le bilan plutôt que rapprochés au hasard.
    disputes: set[str] = set()
    # Dossiers auxquels le fichier voulait attacher plus de numéros que la
    # recherche Gmail n'en supporte.
    debordements: set[str] = set()
    # Les references non rapprochees sont nommees, pas seulement comptees :
    # « 164 lignes sans correspondance » ne dit pas si le fichier est le
    # mauvais ou si les numeros s'ecrivent autrement.
    sans_suite: list[str] = []

    # Un gros client a des dizaines de factures du même montant. Si plusieurs
    # lignes du fichier revendiquent le même dossier sur le seul couple
    # nom + montant, aucune ne l'identifie : les retenir toutes empilait
    # soixante-douze numéros sur un dossier et faisait exploser la recherche
    # Gmail. Le rapprochement de secours n'est donc appliqué que là où il
    # désigne un dossier sans concurrence.
    revendique: dict[str, int] = {}
    for ligne in lignes:
        if any(_cle_facture(c) in par_facture
               for c in [ligne.reference, *ligne.factures]):
            continue
        if _est_soldee(ligne):
            continue
        pretendu = _par_nom_et_montant(ligne, par_debiteur)
        if pretendu:
            revendique[pretendu] = revendique.get(pretendu, 0) + 1
    ambigus = {ref for ref, nombre in revendique.items() if nombre > 1}

    for ligne in lignes:
        candidats = [ligne.reference] + list(ligne.factures)
        reference = next(
            (par_facture[_cle_facture(c)] for c in candidats
             if _cle_facture(c) in par_facture),
            "",
        )
        par_numero = bool(reference)
        if not reference and not _est_soldee(ligne):
            reference = _par_nom_et_montant(ligne, par_debiteur)
            if reference in ambigus:
                disputes.add(reference)
                reference = ""

        if not reference:
            sans_suite.append(ligne.reference or (ligne.factures or [""])[0])
            continue

        entree = dict(suivi.get(reference) or {})
        avant = len(str(entree))

        # Tout numéro de la ligne que le dossier ignore devient une référence
        # de recherche — y compris quand c'est un autre numéro de la même
        # ligne qui a permis le rapprochement. C'est le cas courant : le
        # fichier porte côte à côte le numéro Sellsy, qui identifie le
        # dossier, et le numéro Zoho, qui est le seul à figurer dans les
        # échanges de l'époque. Ne retenir que le premier laissait justement
        # de côté celui qu'on cherche.
        del par_numero
        connues_ref = list(entree.get("references") or [])
        deja = {_cle_facture(c) for c in connues_ref}
        deja |= {_cle_facture(c) for c in _numeros_du_dossier(reference, connus)}
        for numero in [ligne.reference, *ligne.factures]:
            cle = _cle_facture(numero)
            if not cle or cle in deja:
                continue
            if len(connues_ref) >= MAXIMUM_REFERENCES:
                # Au-delà, la requête Gmail devient trop longue et le dossier
                # ramènerait n'importe quoi. Mieux vaut chercher sur les
                # numéros sûrs que sur tous.
                debordements.add(reference)
                break
            connues_ref.append(numero)
            deja.add(cle)
            completes += 1
        if connues_ref:
            entree["references"] = connues_ref

        # L'adresse à qui la facture a été envoyée est celle qui porte les
        # échanges. Un tableau Monday ne l'a pas toujours ; un export de
        # facturation, si. C'est le manque le plus coûteux du dossier : sans
        # adresse, la recherche se réduit au numéro de facture.
        adresses = list(entree.get("adresses") or [])
        for adresse in ligne.emails:
            propre = adresse.strip()
            if propre and propre.lower() not in {a.lower() for a in adresses}:
                adresses.append(propre)
                adressees += 1
                completes += 1
        if adresses:
            entree["adresses"] = adresses

        try:
            echeance = _date_courte(ligne.date_echeance)
        except ValueError:
            # Un tableur laisse des « #VALUE! » et des dates à rallonge dans
            # ses colonnes de dates. Une cellule illisible fait perdre
            # l'échéance de cette ligne-là, pas les quinze mille suivantes.
            echeance = ""
            illisibles += 1

        # L'étape écrite dans le tableau du service est reprise, mais jamais
        # par-dessus une étape posée à la main dans l'application : celle-ci
        # est plus récente et plus sûre, et l'écraser effacerait un travail.
        if reprendre_etape(entree, getattr(ligne, "etape", "")):
            etapes += 1
            completes += 1
            # Le motif de la décision vaut d'être conservé : « montant trop
            # faible », « pas de convention » expliquent l'abandon, et sans
            # eux la liste des dossiers abandonnés est incompréhensible.
        apports = {
            "convention": (ligne.convention_signee or "").strip(),
            "diplome": (ligne.diplome or "").strip(),
            "heures_theoriques": (ligne.heures_theoriques or "").strip(),
            "heures_log": (ligne.heures_log or "").strip(),
            "echeance": echeance,
            # L'argent que le tableau connaît et que l'export ne peut pas
            # deviner : ce qui a déjà été encaissé, et ce qui serait dû au
            # seul prorata des heures suivies. Sans ces deux-là, déposer le
            # fichier laissait la note réclamer une somme que le tableau
            # savait partiellement payée.
            "montant_recu": (getattr(ligne, "montant_recu", "") or "").strip(),
            "montant_prorata": (
                getattr(ligne, "montant_prorata", "") or "").strip(),
            # De quoi joindre le débiteur autrement que par mail. Sans eux,
            # obtenir les téléphones de cinquante dossiers demandait de tout
            # réexporter — une heure, pour une colonne que le fichier porte.
            "telephone": (getattr(ligne, "telephone", "") or "").strip(),
            "adresse_postale": (
                getattr(ligne, "adresse_postale", "") or "").strip(),
        }
        apports = {cle: valeur for cle, valeur in apports.items() if valeur}
        entree.update(apports)
        completes += len(apports)

        if len(str(entree)) == avant and not apports:
            continue

        entree["maj"] = datetime.now().strftime("%d/%m/%Y %H:%M")
        suivi[reference] = entree
        touchees += 1

    if touchees:
        enregistrer(chemin_suivi, suivi)

    return {"dossiers": touchees, "valeurs": completes, "adresses": adressees,
            "lignes": len(lignes), "sans_correspondance": len(sans_suite),
            "exemples": [r for r in sans_suite[:8] if r],
            # La liste entière, et non huit exemples : c'est elle qui répond
            # à « j'ai trois dossiers transmis, pourquoi je ne les retrouve
            # pas ? ». Ils sont dans le tableau, pas dans l'export — et
            # jusqu'ici rien ne le disait.
            "absents": [r for r in sans_suite if r][:MAXIMUM_ABSENTS],
            "ambigus": sorted(disputes)[:8], "dates_illisibles": illisibles,
            "etapes": etapes,
            "debordements": sorted(debordements)[:8]}


def _cle_nom(valeur) -> str:
    """La raison sociale, réduite à ce qui l'identifie."""
    import synthese as module_synthese  # noqa: PLC0415 - cycle

    plat = module_synthese._aplatir(valeur)
    return " ".join(mot for mot in plat.replace("-", " ").split() if mot)


# Deux outils de facturation ne portent pas toujours la même base : l'un
# retient le hors taxes, l'autre le toutes taxes. Sur les factures de Liora
# rapprochées à la main, le rapport est 1 dans l'immense majorité des cas — la
# formation professionnelle est exonérée — et 1,2 sur une minorité qui ne
# l'est pas. Ce sont les deux seuls rapports admis : ouvrir plus large
# rapprocherait des factures sans rapport qui se trouvent voisines.
TAUX_TVA = (1.0, 1.2)


def _par_nom_et_montant(ligne, par_debiteur: dict[tuple[str, int], str]) -> str:
    """Le dossier dont le débiteur et le montant coïncident, s'il y en a un.

    Le montant du fichier peut être le TTC quand celui du dossier est le HT :
    la comparaison se fait alors à la TVA près, jamais à l'approximation
    près. Un écart qui ne s'explique pas par un taux de TVA connu n'est pas un
    rapprochement, c'est une coïncidence.
    """
    nom = _cle_nom(ligne.nom)
    if not nom:
        return ""
    for champ in ("montant_du", "montant_total"):
        brut = _nombre(getattr(ligne, champ, ""))
        if not brut:
            continue
        for taux in TAUX_TVA:
            for centimes in (round(brut * 100), round(brut / taux * 100)):
                if centimes and (nom, centimes) in par_debiteur:
                    return par_debiteur[(nom, centimes)]
    return ""


# Une facture soldée ne se rapproche pas d'un dossier en contentieux sur la
# seule foi d'un nom et d'un montant : le débiteur a pu payer une prestation
# et pas une autre, et lier les deux ferait porter au dossier une pièce qui
# le contredit. Le rapprochement par numéro, lui, reste permis : il désigne
# la facture, pas une ressemblance.
MENTIONS_SOLDEES = ("payee", "paye", "soldee", "solde", "annulee", "annule",
                    "avoir", "remboursee", "cloturee", "encaissee")


def _est_soldee(ligne) -> bool:
    """La ligne du fichier décrit-elle une facture déjà réglée ?"""
    import synthese as module_synthese  # noqa: PLC0415 - cycle

    for mention in SEPARATEURS_MULTIVALEUR.split(str(getattr(ligne, "statut", ""))):
        plat = module_synthese._aplatir(mention)
        if plat and plat in MENTIONS_SOLDEES:
            return True

    # Un solde explicitement à zéro face à un montant de facture non nul dit
    # la même chose sans le mot : la facture est encaissée.
    reste = getattr(ligne, "montant_du", "")
    if str(reste).strip() and not _nombre(reste) and _nombre(
        getattr(ligne, "montant_total", "")
    ):
        return True
    return False


# Au-delà, la requête Gmail dépasse ce que le service accepte. Douze numéros
# couvrent largement un dossier groupé ; c'est un garde-fou, pas une limite
# qu'un dossier normal rencontre.
MAXIMUM_REFERENCES = 12

# Les factures du tableau qu'aucun dossier exporté ne porte. On les nomme
# toutes, dans la limite d'une liste encore lisible : un classeur comptable
# entier en compterait des milliers, et la page n'aurait plus rien à dire.
MAXIMUM_ABSENTS = 300


def _numeros_du_dossier(reference: str, connus: dict[str, dict]) -> list[str]:
    """Les numéros que le dossier porte déjà, depuis le récapitulatif."""
    dossier = connus.get(reference) or {}
    factures = str(dossier.get("factures") or "").split("|")
    return [reference, *(f.strip() for f in factures if f.strip())]


def _cle_facture(valeur: str) -> str:
    """Un numéro de facture, réduit à ce qui l'identifie.

    Le fichier écrit « FACT-2405-00409 », le tableau « FACT2405 00409 » : le
    rapprochement ne doit pas échouer sur un tiret.
    """
    return "".join(c for c in str(valeur or "").lower() if c.isalnum())


# Ce que le service verse lui-meme au dossier. La nature est choisie dans
# cette liste plutot que saisie : elle range les pieces dans la note, et deux
# orthographes du meme mot y feraient deux rubriques.
# « DV-003453, FA-2024-0153 » : plusieurs références se saisissent d'un coup,
# séparées comme partout ailleurs dans l'application.
SEPARATEURS_MULTIVALEUR = re.compile(r"[|,;]")

NATURES_PIECES = (
    "Relevé comptable",
    "Convention de formation",
    # Le relevé de progression de l'apprenant : ce qu'il a suivi, module par
    # module. Devant un juge, il établit que la formation a été délivrée et
    # consommée — davantage qu'un diplôme, qu'un apprenant peut n'avoir jamais
    # passé tout en ayant suivi les cours.
    "Progress report",
    "Diplôme",
    "Facture",
    "Mise en demeure",
    "Autre pièce",
)

# Verser la convention signée répond à la question « la convention est-elle
# signée ? » : la pièce est là, sur le disque. Laisser la colonne à « non
# renseigné » obligerait à répondre une seconde fois à ce qu'on vient
# d'établir.
NATURES_QUI_REPONDENT = {
    "Convention de formation": "convention",
    "Diplôme": "diplome",
}


def ajouter_piece(
    donnees: dict[str, dict], reference: str, nature: str, fichier: str
) -> dict:
    """Inscrit au suivi une pièce versée à la main dans un dossier."""
    if nature not in NATURES_PIECES:
        raise ValueError(f"Nature de pièce inconnue : {nature}")
    if not fichier.strip():
        raise ValueError("Nom de fichier manquant.")

    entree = dict(donnees.get(reference) or {})
    pieces = [dict(p) for p in (entree.get("pieces") or [])]
    # Reverser deux fois le même fichier remplace la ligne au lieu de la
    # doubler : c'est ce que fait le disque, la liste doit dire la même chose.
    pieces = [p for p in pieces if p.get("fichier") != fichier]
    pieces.append({
        "nature": nature,
        "fichier": fichier,
        "ajoute_le": datetime.now().strftime("%d/%m/%Y"),
    })
    entree["pieces"] = pieces
    champ = NATURES_QUI_REPONDENT.get(nature)
    if champ:
        entree[champ] = "oui"
    entree["maj"] = datetime.now().strftime("%d/%m/%Y %H:%M")
    donnees[reference] = entree
    return entree


def retirer_piece(donnees: dict[str, dict], reference: str, fichier: str) -> dict:
    """Retire une pièce du suivi. Le fichier lui-même est effacé par l'appelant.

    La réponse que la pièce apportait est retirée avec elle, à moins qu'une
    autre pièce de même nature ne la porte encore : la convention n'est plus
    établie une fois la seule pièce qui l'établissait sortie du dossier.
    """
    entree = dict(donnees.get(reference) or {})
    retirees = [p for p in (entree.get("pieces") or []) if p.get("fichier") == fichier]
    restantes = [
        dict(p) for p in (entree.get("pieces") or [])
        if p.get("fichier") != fichier
    ]
    entree["pieces"] = restantes

    for piece in retirees:
        champ = NATURES_QUI_REPONDENT.get(piece.get("nature") or "")
        if champ and not any(
            p.get("nature") == piece.get("nature") for p in restantes
        ):
            entree.pop(champ, None)

    donnees[reference] = entree
    return entree


def tout_effacer(
    racine_sortie: Path,
    chemin_suivi: Path,
    avec_fichiers: bool = False,
    avec_suivi: bool = False,
) -> dict:
    """Remet l'application à zéro, en trois degrés séparés.

    Trois choses de nature différente, qu'on n'efface pas d'un même geste :

    - la **liste** des dossiers, toujours retirée. Elle se reconstitue en
      relançant un export ;
    - les **fichiers** produits — mails, pièces jointes, notes. Ils se
      refont aussi, mais l'export dure une heure ;
    - le **suivi** saisi à la main — étapes, dates, frais, notes. Celui-là
      ne se refait pas : il n'existe nulle part ailleurs.

    Chaque degré se demande à part, et le suivi n'est jamais emporté par
    l'effacement des fichiers.
    """
    references = [
        (rangee.get("reference") or "").strip()
        for rangee in _lire_recapitulatif(racine_sortie / "_recapitulatif.csv")
    ] if (racine_sortie / "_recapitulatif.csv").exists() else []

    resultat = supprimer(
        racine_sortie, chemin_suivi, references,
        avec_fichiers=avec_fichiers, avec_suivi=avec_suivi,
    ) if references else {"retires": 0, "effaces": 0, "oublies": 0}

    # Le récapitulatif vidé de ses lignes n'a plus lieu d'être.
    recapitulatif = racine_sortie / "_recapitulatif.csv"
    if recapitulatif.exists():
        recapitulatif.unlink()

    resultat["suivi_efface"] = 0
    if avec_suivi:
        restant = charger(chemin_suivi)
        resultat["suivi_efface"] = len(restant)
        enregistrer(chemin_suivi, {})

    return resultat


def _mediane(valeurs: list[float]) -> float:
    tries = sorted(valeurs)
    milieu = len(tries) // 2
    if len(tries) % 2:
        return tries[milieu]
    return (tries[milieu - 1] + tries[milieu]) / 2


def solidite(dossiers: list[dict]) -> dict:
    """Ce qui rend un dossier défendable, compté sur les dossiers en cours.

    Une convention signée et des heures suivies établissent que la prestation
    a été fournie. Un dossier auquel il manque la convention n'est pas
    forcément perdu, mais il ne part pas au tribunal dans le même état — d'où
    ce décompte, séparé de tout le reste.

    Le non renseigné est compté à part, jamais avec les « non » : le tableau
    qui se tait ne dit pas que la convention manque.
    """
    en_cours = [d for d in dossiers if d["statut"] not in CLOTURES]

    def repartir(champ: str) -> dict:
        return {
            "oui": sum(1 for d in en_cours if d.get(champ) is True),
            "non": sum(1 for d in en_cours if d.get(champ) is False),
            "inconnu": sum(1 for d in en_cours if d.get(champ) is None),
            "montant_non": sum(
                d["montant_du"] for d in en_cours if d.get(champ) is False
            ),
        }

    assidus = []
    for dossier in en_cours:
        prevu = _nombre(dossier.get("heures_theoriques"))
        fait = _nombre(dossier.get("heures_log"))
        if prevu > 0 and dossier.get("heures_log"):
            assidus.append(100 * fait / prevu)

    return {
        "nb_en_cours": len(en_cours),
        "convention": repartir("convention_signee"),
        "diplome": repartir("diplome"),
        # Vraie médiane : sur un nombre pair de dossiers, la moyenne des deux
        # valeurs centrales. Prendre la seconde ferait dire « 100 % » à un
        # portefeuille moitié à 50, moitié à 100.
        "assiduite_mediane": round(_mediane(assidus)) if assidus else None,
        "nb_assiduite": len(assidus),
    }


def agreger(dossiers: list[dict]) -> dict:
    """Chiffres du tableau de bord."""
    par_statut = {
        statut["cle"]: {
            "libelle": statut["libelle"],
            "couleur": statut["couleur"],
            "icone": statut["icone"],
            "nombre": 0,
            "montant": 0.0,
            "frais": 0.0,
        }
        for statut in STATUTS
    }

    for dossier in dossiers:
        case = par_statut[dossier["statut"]]
        case["nombre"] += 1
        case["montant"] += dossier["montant_du"]
        case["frais"] += dossier["frais"]

    en_cours = [d for d in dossiers if d["statut"] not in CLOTURES]
    gagnes = [d for d in dossiers if d["statut"] in GAGNES]
    perdus = [d for d in dossiers if d["statut"] in PERDUS]
    # Les dossiers dont on peut renoncer à la créance sans que ce soit décidé.
    # Ils attendent un arbitrage, et savoir quelle part du portefeuille est
    # dans cet état est la question à laquelle il faut répondre — un nombre
    # brut ne dit pas s'il s'agit d'un cas isolé ou du tiers du travail.
    suspens = [d for d in dossiers if d["statut"] in EN_SUSPENS]
    clotures = gagnes + perdus
    durees = [d["duree_jours"] for d in dossiers if d.get("duree_jours") is not None]

    return {
        "par_statut": [dict(cle=cle, **valeurs) for cle, valeurs in par_statut.items()],
        "nb_dossiers": len(dossiers),
        # Un dossier n'est pas une facture. Le service compte en factures —
        # « j'ai 37 en personnel et 16 en entreprise » — et l'application ne
        # savait dire que des dossiers. Quand un débiteur en porte plusieurs,
        # les deux chiffres divergent, et rien ne disait lequel on lisait.
        "nb_factures": nb_factures(dossiers),
        "nb_en_cours": len(en_cours),
        "montant_en_cours": sum(d["montant_du"] for d in en_cours),
        "montant_total": sum(d["montant_du"] for d in dossiers),
        "frais_engages": sum(d["frais"] for d in dossiers),
        "montant_gagne": sum(d["montant_du"] for d in gagnes),
        "montant_perdu": sum(d["montant_du"] for d in perdus),
        "solidite": solidite(dossiers),
        "nb_gagnes": len(gagnes),
        "nb_perdus": len(perdus),
        # Ce qui a deja ete encaisse sur les creances encore ouvertes. Un
        # dossier a moitie paye n'est pas un dossier perdu, et « Recouvre » ne
        # comptait que les dossiers clos : le portefeuille paraissait plus
        # mauvais qu'il n'est.
        "montant_recu": sum(d.get("montant_recu") or 0.0 for d in dossiers),
        "nb_partiellement_regles": sum(
            1 for d in dossiers if (d.get("montant_recu") or 0) > 0),
        "nb_abandon_possible": len(suspens),
        "montant_abandon_possible": sum(d["montant_du"] for d in suspens),
        # Rapportée à tout le portefeuille, et non aux seuls dossiers clos :
        # un possible abandon n'est pas une issue, c'est une décision qui
        # reste à prendre sur un dossier toujours ouvert.
        "part_abandon_possible": (
            round(100 * len(suspens) / len(dossiers)) if dossiers else None
        ),
        # Sur les seuls dossiers clos : un taux calculé sur l'ensemble ferait
        # passer pour des échecs les dossiers simplement encore en cours.
        "taux_reussite": (
            round(100 * len(gagnes) / len(clotures)) if clotures else None
        ),
        # Ce que coûte un euro recouvré. Les frais portent sur l'ensemble du
        # portefeuille, les montants récupérés sur les seuls dossiers clos :
        # le rapport dit ce que le recouvrement a coûté à ce jour, il ne
        # prédit pas ce que coûtera un dossier encore ouvert.
        "cout_par_euro": (
            round(
                sum(d["frais"] for d in dossiers)
                / sum(d["montant_du"] for d in gagnes), 3
            )
            if sum(d["montant_du"] for d in gagnes) else None
        ),
        "tranches_anciennete": tranches_anciennete(dossiers),
        "dormants": dormants(dossiers),
        "seuil_dormance": SEUIL_DORMANCE,
        "nb_jamais_transmis": sum(
            1 for d in dossiers if d["statut"] == STATUT_INITIAL
        ),
        # Ce qui a été transmis au contentieux, aujourd'hui ou avant : le
        # travail rendu. Un nombre brut ne dit pas s'il s'agit du dixième ou
        # de la moitié du portefeuille ; la part le dit.
        # Les deux portefeuilles, chacun avec ce qu'il pese et ce qui en a
        # ete transmis : ils partent a deux responsables differents, et un
        # total qui les melange ne sert ni l'un ni l'autre.
        "par_financement": [
            {
                "cle": cle,
                "libelle": ("Entreprise" if cle == "entreprise"
                            else "Financement personnel"),
                "nombre": len(part),
                "montant": sum(d["montant_du"] for d in part),
                "transmis": sum(1 for d in part if d.get("transmis")),
                "part_transmis": (
                    round(100 * sum(1 for d in part if d.get("transmis")) / len(part))
                    if part else None
                ),
            }
            for cle, part in (
                (cle, [d for d in dossiers if d.get("financement") == cle])
                for cle in FINANCEMENTS
            )
        ],
        "nb_transmis": sum(1 for d in dossiers if d.get("transmis")),
        "montant_transmis": sum(
            d["montant_du"] for d in dossiers if d.get("transmis")
        ),
        "part_transmis": (
            round(100 * sum(1 for d in dossiers if d.get("transmis")) / len(dossiers))
            if dossiers else None
        ),
        "nb_sans_tribunal": sum(
            1 for d in dossiers if d["statut"] == "cloture-recouvrement"
        ),
        "nb_au_tribunal": sum(1 for d in dossiers if d["statut"] == "tribunal-gagne"),
        # Médiane plutôt que moyenne : un dossier resté deux ans en attente
        # d'audience tirerait la moyenne au point de la rendre inutilisable.
        "duree_mediane": (
            sorted(durees)[len(durees) // 2] if durees else None
        ),
        "courbe": courbe_par_mois(dossiers),
        "sans_mise_en_demeure": sum(
            1 for d in dossiers if d["statut"] == STATUT_INITIAL
            and d.get("mise_en_demeure", "") in ("non", "")
        ),
    }
