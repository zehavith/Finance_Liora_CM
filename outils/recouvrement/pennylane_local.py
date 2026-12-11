"""Pennylane lu depuis le poste, avec le jeton du poste — en lecture seule.

La page « Contentieux Liora » publiée dans Claude lit Pennylane par un
connecteur. Servie par l'application, elle n'en a pas : c'est ce module qui
lui répond, avec un jeton que la responsable colle une fois dans
l'application. Deux choses lui sont demandées, pas une de plus :

  - le reste dû des factures (« Recouper avec Pennylane ») ;
  - le relevé de compte d'un client, tiré du grand livre.

Le relevé est celui de l'automatisation (`automatisation/releves.py`) : même
recherche du compte, mêmes contrôles. Il n'y a ainsi qu'une façon de faire un
relevé, que ce soit la nuit dans Monday ou à la demande sur le poste.

Rien n'est jamais écrit dans Pennylane : seul GET est employé. Le jeton vit
dans son propre fichier, n'est jamais renvoyé à la page, jamais journalisé.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://app.pennylane.com/api/external/v2/"
DELAI = 45
AUTOMATISATION = Path(__file__).resolve().parent / "automatisation"
# Un relevé à la fois : la lecture de l'automatisation passe par une variable de son module.
_VERROU = threading.Lock()


class Panne(Exception):
    """Ce qui empêche de répondre, avec le code que la page sait lire."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def lire_jeton(chemin: Path) -> str:
    try:
        return chemin.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def jeton_plausible(jeton: str) -> bool:
    """Un jeton d'API tient en une ligne, sans espace. Tout le reste est une erreur de collage."""
    return 20 <= len(jeton) <= 400 and jeton.isascii() and jeton.isprintable() and " " not in jeton


def ecrire_jeton(chemin: Path, jeton: str) -> None:
    chemin.write_text(jeton.strip(), encoding="utf-8")
    try:
        os.chmod(chemin, 0o600)
    except OSError:
        pass


def lire(jeton: str, chemin: str, parametres: dict | None = None) -> dict:
    """Une lecture de l'API. Une facture ou un compte absents rendent un dictionnaire vide."""
    if not jeton:
        raise Panne("jeton_absent", "Le jeton Pennylane n'est pas enregistré dans l'application.")
    adresse = API + chemin + ("?" + urllib.parse.urlencode(parametres) if parametres else "")
    dernier = ""
    for essai in range(5):
        demande = urllib.request.Request(  # GET : aucune donnée n'est envoyée
            adresse, headers={"Authorization": "Bearer " + jeton, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(demande, timeout=DELAI) as reponse:  # noqa: S310 - adresse fixée ici
                charge = json.loads(reponse.read().decode("utf-8"))
            return charge if isinstance(charge, dict) else {}
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise Panne("jeton_refuse", "Pennylane a refusé le jeton enregistré dans l'application.") from exc
            if exc.code == 404:
                return {}
            dernier = f"HTTP {exc.code}"
            if exc.code == 429 or exc.code >= 500:
                # Pennylane limite le débit : il dit combien attendre.
                try:
                    attente = float(exc.headers.get("Retry-After") or 0)
                except (TypeError, ValueError):
                    attente = 0.0
                time.sleep(min(max(attente, 1.5 * (essai + 1)), 20))
                continue
            raise Panne("tool_error", f"Pennylane a refusé la lecture ({dernier}).") from exc
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            dernier = str(exc)
            time.sleep(1.5 * (essai + 1))
    raise Panne("server_unavailable", "Pennylane ne répond pas : " + dernier[:160])


def eprouver(jeton: str) -> None:
    """Une lecture d'une ligne, pour savoir si le jeton ouvre bien Pennylane."""
    lire(jeton, "customer_invoices", {"limit": 1})


def soldes(jeton: str, references: list[str]) -> list[dict]:
    """Le reste dû de chaque facture suivie par Pennylane, dans la forme que la page attend.

    Une facture « archivée » — reprise de l'ancien outil de facturation — n'en fait pas partie :
    Pennylane lui garde son montant entier pour reste dû, quoi qu'il ait été réglé depuis. Ce
    n'est pas un solde, et le présenter comme tel ferait naître un écart qui n'existe pas. Ce qui
    a été réglé se lit pour elle dans le relevé de compte.
    """
    factures: list[dict] = []
    propres = [str(r).strip() for r in references if str(r).strip()][:500]
    for debut in range(0, len(propres), 40):
        parametres = {"limit": 100, "filter": json.dumps(
            [{"field": "invoice_number", "operator": "in", "value": propres[debut:debut + 40]}])}
        for _page in range(20):
            charge = lire(jeton, "customer_invoices", parametres)
            for facture in charge.get("items") or []:
                if (facture.get("status") or "") == "archived":
                    continue
                factures.append({
                    "invoice_number": (facture.get("invoice_number") or "").strip(),
                    "outstanding_balance": str(facture.get("remaining_amount_with_tax") or "0"),
                    "paid": bool(facture.get("paid")),
                    "status": facture.get("status") or "",
                })
            if not charge.get("has_more") or not charge.get("next_cursor"):
                break
            parametres = dict(parametres, cursor=charge["next_cursor"])
    return factures


def releve(jeton: str, reference: str) -> dict:
    """Le relevé de compte du client d'une facture, lignes d'à-nouveaux écartées.

    Rend `compte`, `libelle`, `lignes` (date, journal, libellé, montant, lettrage) et `a_verifier`
    quand le compte est bien celui du client mais ne montre pas la facture elle-même.
    """
    if not jeton:
        raise Panne("jeton_absent", "Le jeton Pennylane n'est pas enregistré dans l'application.")
    if str(AUTOMATISATION) not in sys.path:
        sys.path.insert(0, str(AUTOMATISATION))
    import commun as module_commun  # noqa: PLC0415
    import releves as module_releves  # noqa: PLC0415

    with _VERROU:
        precedent = module_commun.LECTEUR_PENNYLANE
        module_commun.LECTEUR_PENNYLANE = lambda chemin, parametres: lire(jeton, chemin, parametres)
        try:
            compte = module_releves.lignes_du_compte(str(reference).strip())
        except module_releves.Absente as exc:
            raise Panne("introuvable", str(exc)) from exc
        except module_commun.Arret as exc:
            raise Panne("tool_error", str(exc)) from exc
        finally:
            module_commun.LECTEUR_PENNYLANE = precedent

    a_verifier = False
    if compte["voie"] != "facture" and not module_releves.porte_la_facture(compte):
        if not module_releves.vit_depuis_la_facture(compte):
            raise Panne("introuvable", f"Le compte du client ({compte['compte']}) n'a aucune écriture depuis la facture.")
        a_verifier = True
    motifs = module_releves.controler(compte)
    if motifs:
        raise Panne("introuvable", " ; ".join(motifs))

    montants = {ligne["id"]: ligne["montant"] for ligne in compte["lignes"]}
    lignes = []
    for ligne in sorted((l for l in compte["lignes"] if l["journal"] != module_releves.JOURNAL_A_NOUVEAUX),
                        key=lambda l: (l["date"], l["ecriture"] or 0, l["id"])):
        groupe = tuple(ligne["lettrage"])
        lettre, reste = None, None
        if groupe:
            # Le même marquage que le relevé imprimé : soldé si les écritures lettrées ensemble
            # s'annulent, ou si l'une d'elles est hors du compte et qu'on ne peut pas en juger.
            lettre = "-".join(str(identifiant) for identifiant in groupe)
            connu = all(identifiant in montants for identifiant in groupe)
            somme = sum(montants.get(identifiant, 0.0) for identifiant in groupe)
            reste = 0.0 if (not connu or abs(somme) < 0.005) else round(somme, 2)
        lignes.append({"date": ligne["date"], "journal": ligne["journal"], "libelle": ligne["libelle"],
                       "montant": ligne["montant"], "let": lettre, "letb": reste})
    return {"compte": compte["compte"], "libelle": compte["libelle_compte"], "lignes": lignes,
            "voie": compte["voie"], "a_verifier": a_verifier}
