"""La page « Contentieux Liora », servie par l'application.

La même page tourne à deux endroits : publiée dans Claude, où elle passe par
des connecteurs, et ici, où l'application lui répond elle-même.

Ici, **la recherche des mails n'est pas celle de la page** : c'est celle de
l'application, inchangée — ses boîtes, ses options, ses règles pour retenir
ou écarter un message. La page montre ce que l'application a trouvé dans les
dossiers qu'elle a constitués, et ouvre ses écrans ; elle ne cherche rien
dans Gmail.

Ce que l'application apporte à la page :

  - Monday, lu avec le jeton du poste — et une seule écriture : la date de
    transmission d'un dossier transmis, saisie dans l'onglet Suivi ;
  - un brouillon écrit **depuis l'adresse qui signe** : celui de
    l'application quand le dossier est constitué, sinon les PDF déposés dans
    Monday et la fiche du dossier ;
  - le suivi, tenu dans `suivi-dossiers.json`, le fichier de l'application :
    ce qui a été saisi avant la nouvelle page s'y retrouve, et l'inverse.

  - Pennylane, lu avec un jeton enregistré une fois sur le poste : le reste
    dû des factures, et le relevé de compte d'un client — le même que celui
    de l'automatisation. En lecture seule.

Rien d'autre ne change de main : les jetons Monday, Pennylane et Gmail restent
dans leurs fichiers, ne sont jamais renvoyés à la page, et la page ne peut
toujours rien envoyer — un brouillon n'est pas un envoi.

PandaDoc n'a pas de jeton sur le poste : les conventions arrivent par Monday,
où l'automatisation les dépose. Tant qu'aucun jeton Pennylane n'est
enregistré, la page garde les valeurs du dernier relevé repris
(`donnees-page.json`).
"""

from __future__ import annotations

import base64
import json
import re
import tempfile
import threading
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

RACINE = Path(__file__).resolve().parent
# La page elle-même, sans aucune donnée : le gabarit est le même pour tous.
GABARIT = RACINE / "page-contentieux.html"
# Le petit programme qui fait répondre l'application à la place des connecteurs.
PASSERELLE = RACINE / "page-locale.js"
# Les données du service : le dernier relevé repris de la page publiée
# (montants Pennylane, conventions PandaDoc, relevés de compte). Hors dépôt.
DONNEES = RACINE / "donnees-page.json"
# Ce que la page retient d'une ouverture à l'autre — les mails déjà trouvés,
# les réglages. Le navigateur ne peut pas le garder : l'application change de
# port à chaque lancement, et pour lui c'est chaque fois un autre site.
MEMOIRE = RACINE / "page-memoire.json"

# Les requêtes de la page ont été écrites pour cette version de l'API.
VERSION_API_MONDAY = "2024-10"
API_MONDAY = "https://api.monday.com/v2"
DELAI = 45
CLE_MEMOIRE = re.compile(r"^contentieux-liora-[a-z0-9-]{1,60}$")
TAILLE_MAX_MEMOIRE = 24 * 1024 * 1024

# Ce que la page peut écrire dans le suivi. Le reste d'une entrée — pièces
# versées, références, étape du tableau — appartient à l'application.
CHAMPS_DU_SUIVI = (
    "statut", "historique", "frais", "note", "contexte", "convention",
    "diplome", "echeance", "telephone", "adresse_postale", "financement",
    "heures_theoriques", "heures_log", "montant_recu", "du", "nom", "per", "t",
)


class Refus(Exception):
    """Un appel que l'application ne peut pas servir, avec le code que la
    page sait lire : elle dit alors ce qui manque plutôt que d'échouer."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------- la page

def disponible() -> bool:
    return GABARIT.exists() and PASSERELLE.exists()


def _json_en_page(valeur) -> str:
    """Du JSON qui peut tenir dans une balise script sans la refermer."""
    return json.dumps(valeur, ensure_ascii=False).replace("<", "\\u003c")


def lire_donnees() -> dict:
    try:
        donnees = json.loads(DONNEES.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return donnees if isinstance(donnees, dict) else {}


def page(jeton: str, version: str, preferences: dict, domaines_defaut: str = "",
         pennylane: bool = False) -> str:
    """La page prête à servir : gabarit, données du poste, passerelle.

    `pennylane` dit seulement si un jeton Pennylane est enregistré : la page
    sait ainsi quoi proposer, sans jamais voir le jeton."""
    donnees = lire_donnees()
    dossiers = donnees.get("dossiers") if isinstance(donnees.get("dossiers"), list) else []
    releves = donnees.get("releves") if isinstance(donnees.get("releves"), dict) else {}
    boites = [b.strip() for b in (preferences.get("boites") or "").split(",") if b.strip()]
    etat = {
        "jeton": jeton,
        "version": version,
        "boites": boites,
        "releve_du": donnees.get("date") or "",
        "pennylane": bool(pennylane),
        "reglages": {
            "ent": preferences.get("responsable_entreprise") or "",
            "per": preferences.get("responsable_personnel") or "",
            "exp": preferences.get("expediteur") or "",
            "dom": preferences.get("domaines") or domaines_defaut,
        },
        "memoire": memoire_lire(),
    }
    passerelle = PASSERELLE.read_text(encoding="utf-8").replace(
        "__ETAT__", _json_en_page(etat))
    corps = GABARIT.read_text(encoding="utf-8")
    corps = corps.replace("__DONNEES__", _json_en_page(dossiers))
    corps = corps.replace("__RELEVES__", _json_en_page(releves))
    corps = corps.replace("<!--PASSERELLE-->", "<script>\n" + passerelle + "\n</script>")
    return (
        '<!doctype html><html lang="fr"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        "</head><body>" + corps + "</body></html>"
    )


def donnees_ecrire(contenu) -> dict:
    """Reprend un relevé exporté depuis la page publiée dans Claude.

    C'est le pont entre les deux : là-bas les connecteurs lisent Pennylane et
    PandaDoc, ici l'application n'a pas de jeton pour eux. Le relevé apporte
    les montants comptables, les conventions vérifiées et les relevés de
    compte ; Monday et Gmail, eux, restent lus en direct.
    """
    if not isinstance(contenu, dict) or not isinstance(contenu.get("dossiers"), list):
        raise ValueError("Ce fichier n'est pas un relevé de la page.")
    dossiers = [d for d in contenu["dossiers"] if isinstance(d, dict) and d.get("ref")]
    releves = contenu.get("releves") if isinstance(contenu.get("releves"), dict) else {}
    propre = {
        "date": str(contenu.get("date") or datetime.now().strftime("%d/%m/%Y"))[:20],
        "dossiers": dossiers,
        "releves": releves,
    }
    texte = json.dumps(propre, ensure_ascii=False)
    # Un relevé ne porte aucun jeton. S'il en contient un, ce n'est pas un
    # relevé, et il n'a rien à faire dans un fichier que la page relit.
    if re.search(r'"(client_' r'secret|refresh_' r'token|access_' r'token|private_' r'key)"', texte):
        raise ValueError("Ce fichier contient un secret de connexion : il n'est pas repris.")
    provisoire = DONNEES.with_name(DONNEES.name + ".en-cours")
    provisoire.write_text(texte, encoding="utf-8")
    provisoire.replace(DONNEES)
    return {"dossiers": len(dossiers), "releves": len(releves)}


# ------------------------------------------------------------- la mémoire

_VERROU_MEMOIRE = threading.Lock()


def memoire_lire() -> dict:
    try:
        valeurs = json.loads(MEMOIRE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(valeurs, dict):
        return {}
    return {c: v for c, v in valeurs.items()
            if CLE_MEMOIRE.match(str(c)) and isinstance(v, str)}


def memoire_ecrire(cle: str, valeur) -> None:
    """Retient une valeur de la page, ou l'oublie si elle est vide."""
    if not CLE_MEMOIRE.match(str(cle or "")):
        raise ValueError("Clé de mémoire refusée.")
    if valeur is not None and not isinstance(valeur, str):
        raise ValueError("La mémoire de la page ne retient que du texte.")
    if valeur is not None and len(valeur) > TAILLE_MAX_MEMOIRE:
        raise ValueError("Valeur trop volumineuse pour la mémoire de la page.")
    with _VERROU_MEMOIRE:
        valeurs = memoire_lire()
        if valeur is None:
            valeurs.pop(cle, None)
        else:
            valeurs[cle] = valeur
        provisoire = MEMOIRE.with_name(MEMOIRE.name + ".en-cours")
        provisoire.write_text(json.dumps(valeurs, ensure_ascii=False), encoding="utf-8")
        provisoire.replace(MEMOIRE)


# --------------------------------------------------------------- le suivi

def _horodatage(maj: str) -> int:
    """« 12/03/2026 14:05 » en millisecondes : la page compare des instants."""
    try:
        return int(datetime.strptime((maj or "").strip(), "%d/%m/%Y %H:%M").timestamp() * 1000)
    except ValueError:
        return 0


def _factures_du_dossier(cle: str, entree: dict, exporte: dict | None) -> list[str]:
    """Les numéros de facture qu'une entrée du suivi recouvre.

    L'application suit des dossiers, la page des factures : un débiteur qui
    doit deux factures est une entrée ici et deux lignes là-bas.
    """
    numeros = [cle]
    if exporte:
        numeros += [n.strip() for n in str(exporte.get("factures") or "").split("|")]
    numeros += [str(n).strip() for n in (entree.get("references") or [])]
    vus, retenus = set(), []
    for numero in numeros:
        marque = re.sub(r"[^a-z0-9]", "", numero.lower())
        if numero and marque not in vus:
            vus.add(marque)
            retenus.append(numero)
    return retenus


def suivi_pour_la_page(donnees: dict, dossiers: list[dict]) -> list[dict]:
    """Le suivi de l'application, une entrée par facture."""
    exportes = {d.get("reference"): d for d in dossiers}
    documents = []
    for cle, entree in donnees.items():
        if not isinstance(entree, dict):
            continue
        for rang, numero in enumerate(_factures_du_dossier(cle, entree, exportes.get(cle))):
            document = {c: v for c, v in entree.items() if c in CHAMPS_DU_SUIVI or c == "maj"}
            document["ref"] = numero
            document["t"] = int(entree.get("t") or 0) or _horodatage(entree.get("maj") or "")
            # Les frais d'un dossier ne se comptent qu'une fois.
            if rang:
                document.pop("frais", None)
            documents.append(document)
    return documents


def cle_du_suivi(numero: str, donnees: dict, dossiers: list[dict]) -> str:
    """L'entrée du suivi qui porte cette facture, ou la facture elle-même."""
    marque = re.sub(r"[^a-z0-9]", "", (numero or "").lower())
    exportes = {d.get("reference"): d for d in dossiers}
    candidats = list(donnees) + [c for c in exportes if c not in donnees]
    for cle in candidats:
        entree = donnees.get(cle) if isinstance(donnees.get(cle), dict) else {}
        for facture in _factures_du_dossier(cle, entree, exportes.get(cle)):
            if re.sub(r"[^a-z0-9]", "", facture.lower()) == marque:
                return cle
    return numero


def suivi_depuis_la_page(document: dict, donnees: dict, dossiers: list[dict],
                         statuts: set[str], date_courte) -> str:
    """Reporte dans le suivi ce que la page vient d'enregistrer.

    Renvoie la clé de l'entrée touchée. `date_courte` est la lecture de dates
    de l'application : une date qu'elle ne comprend pas est refusée ici comme
    elle le serait à l'écran.
    """
    numero = str(document.get("ref") or "").strip()
    if not numero:
        raise ValueError("Référence de dossier manquante.")
    cle = cle_du_suivi(numero, donnees, dossiers)
    entree = donnees.setdefault(cle, {})
    principal = re.sub(r"[^a-z0-9]", "", cle.lower()) == re.sub(r"[^a-z0-9]", "", numero.lower())

    statut = document.get("statut")
    if statut is not None and statut not in statuts:
        raise ValueError(f"Étape inconnue : {statut}")
    historique = document.get("historique")
    if historique is not None:
        propre = []
        for etape in historique if isinstance(historique, list) else []:
            if not isinstance(etape, dict) or etape.get("statut") not in statuts:
                continue
            propre.append({"statut": etape["statut"],
                           "date": date_courte(etape.get("date")) if etape.get("date") else ""})
        document = {**document, "historique": propre}
    if document.get("echeance"):
        document = {**document, "echeance": date_courte(document["echeance"])}
    if document.get("financement") not in (None, "", "entreprise", "personnel"):
        raise ValueError(f"Financement inconnu : {document.get('financement')}")

    for champ in CHAMPS_DU_SUIVI:
        if champ == "frais" and not principal:
            # La seconde facture d'un débiteur ne porte pas les frais du
            # dossier : son silence ne doit pas les effacer.
            if document.get("frais"):
                entree["frais"] = float(document["frais"])
            continue
        if champ in document and document[champ] not in (None, ""):
            entree[champ] = document[champ]
        else:
            entree.pop(champ, None)
    entree["maj"] = str(document.get("maj") or datetime.now().strftime("%d/%m/%Y %H:%M"))
    return cle


# ------------------------------------------------------------------ Monday

def _appel_monday(requete: str, jeton: str) -> dict:
    import monday as module_monday  # noqa: PLC0415

    corps = json.dumps({"query": requete}).encode("utf-8")
    demande = urllib.request.Request(
        API_MONDAY, data=corps,
        headers={"Authorization": jeton, "Content-Type": "application/json",
                 "API-Version": VERSION_API_MONDAY},
    )
    try:
        with urllib.request.urlopen(demande, timeout=DELAI) as reponse:  # noqa: S310
            charge = json.loads(reponse.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise Refus("jeton_absent", "Monday a refusé le jeton.") from exc
        motif = module_monday._motif_http(exc)  # noqa: SLF001 - même lecture du motif
        raise Refus("tool_error", f"Monday a refusé la requête (HTTP {exc.code}). {motif}".strip()) from exc
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise Refus("server_unavailable", f"Monday injoignable : {exc}") from exc
    if charge.get("errors"):
        messages = "; ".join(str(e.get("message", "?")) for e in charge["errors"])
        raise Refus("tool_error", f"Monday a répondu par une erreur : {messages}")
    return charge.get("data") or {}


# La seule écriture que la page fasse dans Monday : la date de transmission
# d'un dossier transmis, saisie dans l'onglet Suivi quand le tableau ne l'a
# pas. Une colonne par tableau, et rien d'autre — la requête doit avoir cette
# forme exacte, au caractère près.
TABLEAUX_ET_DATES = {"1909949610": "date_mm9xskr2", "1840539926": "date_mm9xq5db"}
DATE_DE_TRANSMISSION = re.compile(
    r'mutation \{ change_simple_column_value\(board_id: (\d+), item_id: (\d+), '
    r'column_id: "([a-z0-9_]+)", value: "(\d{4}-\d{2}-\d{2})"\) \{ id \} \}')


def date_de_transmission_permise(requete: str) -> bool:
    """La requête est-elle l'écriture d'une date de transmission, et rien d'autre ?

    Le tableau et la colonne doivent aller ensemble, et la date exister au
    calendrier sans être dans le futur : on ne transmet pas un dossier demain."""
    trouve = DATE_DE_TRANSMISSION.fullmatch(requete)
    if not trouve:
        return False
    tableau, _ligne, colonne, jour = trouve.groups()
    if TABLEAUX_ET_DATES.get(tableau) != colonne:
        return False
    try:
        date = datetime.strptime(jour, "%Y-%m-%d")
    except ValueError:
        return False
    return datetime(2015, 1, 1) <= date <= datetime.now()


def _monday(outil: str, entree: dict, contexte: dict) -> dict:
    import monday as module_monday  # noqa: PLC0415

    if outil != "all_monday_api":
        raise Refus("not_in_manifest", f"Outil Monday inconnu : {outil}")
    requete = str(entree.get("query") or "").strip()
    if not requete:
        raise Refus("tool_error", "Requête Monday vide.")
    # La page lit Monday. Elle n'y écrit qu'une chose, la date de transmission
    # d'un dossier ; toute autre modification demandée d'ici serait une
    # erreur, ou pire.
    if re.match(r"mutation\b", requete, re.IGNORECASE) and not date_de_transmission_permise(requete):
        raise Refus("blocked_by_policy", "La page ne modifie pas Monday, hormis la date de transmission d'un dossier.")
    jeton = module_monday.lire_jeton(contexte["jeton_monday"])
    if not jeton:
        raise Refus("jeton_absent", "Le jeton Monday n'est pas renseigné.")
    return _appel_monday(requete, jeton)


# ------------------------------------------------------------------- Gmail
#
# Aucune recherche ici. Les mails d'un dossier sont ceux que l'application a
# retenus en le constituant : la page les lit dans le dossier, par
# « /api/messages », comme le fait l'écran d'origine.

def _nom_sur(nom: str, pris: set[str]) -> str:
    propre = re.sub(r'[\\/:*?"<>|\r\n\t]+', "-", (nom or "").strip()).strip(". ")[:150] or "piece"
    candidat, rang = propre, 2
    while candidat.lower() in pris:
        tige, point, suffixe = propre.rpartition(".")
        candidat = f"{tige} ({rang}).{suffixe}" if point else f"{propre} ({rang})"
        rang += 1
    pris.add(candidat.lower())
    return candidat


def _brouillon(entree: dict, contexte: dict) -> dict:
    """Un brouillon dans la boîte qui signe, pièces de Monday comprises.

    Un brouillon, jamais un envoi : c'est `envoi.brouillon_gmail` qui écrit,
    et elle n'appelle pas `send`.
    """
    import envoi as module_envoi  # noqa: PLC0415
    import gmail_api as module_gmail  # noqa: PLC0415
    import monday as module_monday  # noqa: PLC0415

    preferences = contexte["preferences"]()
    expediteur = (preferences.get("expediteur") or "").strip()
    destinataires = [str(a).strip() for a in (entree.get("to") or []) if str(a).strip()]
    try:
        service = module_gmail.service_envoi(
            expediteur, contexte["identifiants"], contexte["jeton_google"],
            ouvrir_navigateur=True)
    except Exception as exc:  # noqa: BLE001 - autorisation refusée, réseau, dépendance
        raise Refus("needs_reauth", f"L'autorisation d'écrire un brouillon manque : {exc}") from exc

    avertissements: list[str] = []
    with tempfile.TemporaryDirectory(prefix="liora-brouillon-") as provisoire:
        base, pris, pieces = Path(provisoire), set(), []

        # 1. Les PDF déposés dans Monday : facture, convention, diplôme, relevé.
        adresses = []
        for valeur in entree.get("pieces_monday") or []:
            adresses += [u.strip() for u in re.split(r",\s*(?=https?:)", str(valeur or "")) if u.strip()]
        ressources = {}
        for adresse in adresses:
            identifiant = module_monday.identifiant(adresse)
            if identifiant:
                ressources.setdefault(identifiant, adresse)
        if ressources:
            jeton = module_monday.lire_jeton(contexte["jeton_monday"])
            if not jeton:
                avertissements.append("jeton Monday absent : les pièces déposées dans Monday ne sont pas jointes")
            else:
                try:
                    signees = module_monday.adresses_signees(list(ressources), jeton)
                except module_monday.ErreurMonday as exc:
                    signees = {}
                    avertissements.append(f"pièces de Monday non jointes : {exc}")
                for identifiant, adresse in ressources.items():
                    info = signees.get(identifiant)
                    if not info:
                        avertissements.append(
                            "pièce introuvable dans Monday : " + module_monday.nom_de_fichier(adresse))
                        continue
                    cible = base / _nom_sur(info.get("nom") or module_monday.nom_de_fichier(adresse), pris)
                    try:
                        module_monday.telecharger(info["url"], cible)
                        pieces.append(cible)
                    except module_monday.ErreurMonday as exc:
                        avertissements.append(f"{cible.name} non jointe : {exc}")

        # 2. Ce que la page a rédigé : la fiche du dossier, le relevé de compte.
        for jointe in entree.get("attachments") or []:
            try:
                contenu = base64.b64decode(str(jointe.get("content") or ""), validate=False)
            except (ValueError, TypeError):
                avertissements.append(f"{jointe.get('filename') or 'pièce'} illisible, non jointe")
                continue
            if not contenu:
                continue
            cible = base / _nom_sur(str(jointe.get("filename") or "piece.txt"), pris)
            cible.write_bytes(contenu)
            pieces.append(cible)

        identifiant, motif = module_envoi.brouillon_gmail(
            service, expediteur, ", ".join(destinataires),
            str(entree.get("subject") or ""), str(entree.get("body") or ""), pieces)
        noms = [p.name for p in pieces]

    if not identifiant:
        raise Refus("tool_error", motif or "Gmail a refusé le brouillon.")
    return {
        "id": identifiant,
        "viewUrl": f"https://mail.google.com/mail/?authuser={quote(expediteur)}#drafts",
        "expediteur": expediteur,
        "pieces": noms,
        "motif": " ; ".join(m for m in [motif, *avertissements] if m),
    }


def _gmail(outil: str, entree: dict, contexte: dict) -> dict:
    if outil == "create_draft":
        return _brouillon(entree, contexte)
    # Chercher ou lire des mails depuis la page reviendrait à doubler la
    # recherche de l'application par une autre, aux règles différentes.
    raise Refus("absent_ici",
                "La recherche des mails est celle de l'application : "
                "onglet Mails, « Chercher les mails ».")


# --------------------------------------------------------------- Pennylane
#
# Deux lectures, pas une de plus : le reste dû des factures, et le relevé de
# compte d'un client. Le jeton est celui du poste ; rien n'est jamais écrit.

def _pennylane(outil: str, entree: dict, contexte: dict) -> dict:
    import pennylane_local as module_pennylane  # noqa: PLC0415

    jeton = module_pennylane.lire_jeton(contexte["jeton_pennylane"])
    if not jeton:
        raise Refus("jeton_absent", "Le jeton Pennylane n'est pas enregistré dans l'application.")
    try:
        if outil == "run_operations" and entree.get("operation_id") == "getListCompanyClientsCustomerInvoices":
            try:
                filtre = json.loads((entree.get("query_params") or {}).get("filter") or "[]")
            except (TypeError, ValueError):
                filtre = []
            references = next((f.get("value") for f in filtre
                               if isinstance(f, dict) and f.get("field") == "invoice_number"), [])
            if isinstance(references, str):
                references = [references]
            if not isinstance(references, list):
                references = []
            return {"invoices": module_pennylane.soldes(jeton, references)}
        if outil == "releve_du_compte":
            return module_pennylane.releve(jeton, str(entree.get("ref") or ""))
    except module_pennylane.Panne as exc:
        raise Refus(exc.code, str(exc)) from exc
    raise Refus("absent_ici", "Cette lecture de Pennylane ne se fait que depuis la page publiée dans Claude.")


def connecteur(serveur: str, outil: str, entree: dict, contexte: dict) -> dict:
    """Répond à la page à la place d'un connecteur de Claude."""
    nom = (serveur or "").strip().lower()
    entree = entree if isinstance(entree, dict) else {}
    if nom in ("monday.com", "monday"):
        return _monday(outil, entree, contexte)
    if nom == "gmail":
        return _gmail(outil, entree, contexte)
    if nom == "pennylane":
        return _pennylane(outil, entree, contexte)
    # PandaDoc : aucun jeton sur le poste. Les conventions arrivent par
    # Monday, où l'automatisation les dépose.
    raise Refus("absent_ici", f"{serveur} ne se lit que depuis la page publiée dans Claude.")


# ---------------------------------------------------------------- annuaire

def fiches_pour_la_page(annuaire: dict, dossiers: list[dict]) -> dict:
    """Les fiches du répertoire public, rangées par numéro de facture."""
    exportes = {d.get("reference"): d for d in dossiers}
    fiches = {}
    for cle, fiche in annuaire.items():
        if not isinstance(fiche, dict) or not fiche.get("siren"):
            continue
        for numero in _factures_du_dossier(cle, {}, exportes.get(cle)):
            fiches.setdefault(numero, fiche)
    return fiches


def completer_annuaire(demandes: list[dict], annuaire: dict, chercher, erreur_annuaire,
                       tout_refaire: bool = False) -> dict:
    """Interroge le répertoire public pour les débiteurs que la page montre.

    Un débiteur déjà interrogé sans résultat est mémorisé comme tel, sans
    quoi il serait redemandé à chaque ouverture.
    """
    trouvees, sans_fiche, echecs, motif = 0, 0, 0, ""
    for demande in demandes:
        reference = str((demande or {}).get("ref") or "").strip()
        nom = str((demande or {}).get("nom") or "").strip()
        if not reference or (reference in annuaire and not tout_refaire):
            continue
        try:
            fiche = chercher(nom)
        except erreur_annuaire as exc:
            echecs += 1
            motif = motif or str(exc)
            if echecs >= 3:
                break
            continue
        annuaire[reference] = fiche
        if fiche:
            trouvees += 1
        else:
            sans_fiche += 1
    return {"trouvees": trouvees, "sans_fiche": sans_fiche, "echecs": echecs, "motif": motif}
