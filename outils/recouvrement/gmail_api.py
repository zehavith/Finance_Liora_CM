"""Authentification et accès à l'API Gmail (lecture seule)."""

from __future__ import annotations

import base64
import contextlib
import io
import os
import re
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Iterator

from message import MessageMail, lire_message

# Lecture seule : le script ne peut ni envoyer, ni supprimer, ni modifier
# quoi que ce soit dans la boîte.
PORTEES = ["https://www.googleapis.com/auth/gmail.readonly"]

# Écrire un brouillon demande davantage, et Google ne propose pas de portée
# « brouillon seulement » : celle-ci couvre aussi l'envoi. L'application
# n'écrit que des brouillons — elle n'appelle jamais `send` —, mais le jeton,
# lui, permettrait d'envoyer, et cela doit être dit.
#
# Elle vit dans son propre fichier de jeton, pour une seule adresse : celle
# qui signe les transmissions. Les boîtes de l'export gardent leur
# autorisation en lecture seule, intacte — ajouter une portée aux leurs les
# aurait toutes fait réautoriser, et un export en cours l'aurait payé.
PORTEES_ENVOI = ["https://www.googleapis.com/auth/gmail.compose"]

# Nombre de tentatives automatiques de la librairie Google sur les erreurs
# transitoires (429 quota dépassé, 500/503 côté Google).
# Au-dela, un fil n'est plus une conversation avec un debiteur mais une
# liste de diffusion. Le suivre versait au dossier les echanges de tous
# les autres apprenants.
MESSAGES_MAX_PAR_FIL = 40

NB_RETENTATIVES = 5


class ErreurGmail(RuntimeError):
    pass


def _importer_dependances():
    try:
        from googleapiclient.discovery import build  # noqa: PLC0415
        from googleapiclient.errors import HttpError  # noqa: PLC0415
    except ImportError as exc:  # pragma: no cover - dépend de l'environnement
        raise ErreurGmail(
            "Dépendances Google manquantes. Lancez :\n"
            "    pip install -r requirements.txt"
        ) from exc
    return build, HttpError


def fichier_token_de_boite(fichier_token: Path, boite: str | None) -> Path:
    """Un jeton par boîte : billing@ et recouvrement@ sont deux comptes
    distincts, chacun avec sa propre autorisation."""
    if not boite:
        return fichier_token
    prefixe = re.sub(r"[^a-z0-9]+", "-", boite.lower()).strip("-")
    return fichier_token.with_name(f"{fichier_token.stem}-{prefixe}{fichier_token.suffix}")


class _VersJournal(io.TextIOBase):
    """Fait remonter au journal ce que la bibliothèque Google écrit à l'écran.

    `google-auth-oauthlib` annonce l'adresse d'autorisation par un `print` nu.
    Dans un terminal, on la lit. Lancée depuis l'interface, l'application n'a
    pas de terminal : l'adresse partait dans le vide, et avec « Ne pas ouvrir
    le navigateur » cochée l'export attendait indéfiniment une autorisation
    que personne ne pouvait donner. Chaque ligne écrite passe donc au journal.
    """

    def __init__(self, signaler: Callable[[str], None]):
        self._signaler = signaler
        self._ecran = sys.stdout
        self._reste = ""

    def write(self, texte: str) -> int:
        self._reste += texte
        *lignes, self._reste = self._reste.split("\n")
        for ligne in lignes:
            self._dire(ligne)
        return len(texte)

    def flush(self) -> None:
        if self._reste:
            self._dire(self._reste)
            self._reste = ""

    def _dire(self, ligne: str) -> None:
        # Le journal écrit lui-même à l'écran : on lui rend le vrai le temps
        # de l'appel, sans quoi sa ligne reviendrait ici, sans fin.
        with contextlib.redirect_stdout(self._ecran):
            self._signaler(ligne)


def _identifiants_utilisateur(
    fichier_credentials: Path,
    fichier_token: Path,
    boite: str | None = None,
    ouvrir_navigateur: bool = True,
    portees: list[str] | None = None,
    signaler: Callable[[str], None] | None = None,
):
    """Flux OAuth « application de bureau » : ouvre le navigateur au premier
    lancement, puis réutilise le jeton stocké.

    `ouvrir_navigateur=False` se contente d'afficher l'adresse à ouvrir. C'est
    indispensable quand la boîte visée est connectée dans une *autre* fenêtre
    ou un autre profil du navigateur : l'ouverture automatique se ferait dans
    le profil par défaut, qui validerait aussitôt avec le mauvais compte sans
    laisser le temps de choisir.
    """
    from google.auth.transport.requests import Request  # noqa: PLC0415
    from google.oauth2.credentials import Credentials  # noqa: PLC0415
    from google_auth_oauthlib.flow import InstalledAppFlow  # noqa: PLC0415

    identifiants = None
    if fichier_token.exists():
        try:
            identifiants = Credentials.from_authorized_user_file(
                str(fichier_token), portees or PORTEES)
        except ValueError:
            identifiants = None

    if identifiants and identifiants.valid:
        return identifiants

    if identifiants and identifiants.expired and identifiants.refresh_token:
        # Un jeton de renouvellement meurt sans prévenir : révoqué, mot de
        # passe changé, ou sept jours écoulés quand l'accès Google du projet
        # est resté en mode « test ». Google répond alors `invalid_grant`, et
        # l'export s'arrêtait là, sur une trace que personne ne sait lire. Le
        # jeton mort ne vaut pas mieux que pas de jeton : on redemande
        # l'autorisation, comme au premier lancement.
        from google.auth.exceptions import RefreshError  # noqa: PLC0415

        try:
            identifiants.refresh(Request())
        except RefreshError:
            (signaler or print)(
                "L'autorisation enregistrée"
                + (f" pour {boite}" if boite else "")
                + " n'est plus valable : Google la refuse. "
                "Une nouvelle autorisation est demandée."
            )
            identifiants = None

    if not (identifiants and identifiants.valid):
        if not fichier_credentials.exists():
            raise ErreurGmail(
                f"Fichier d'identifiants introuvable : {fichier_credentials}\n"
                "Voir la section « Mise en place » du README."
            )
        flux = InstalledAppFlow.from_client_secrets_file(
            str(fichier_credentials), portees or PORTEES)
        precision = f" en tant que {boite}" if boite else ""

        if ouvrir_navigateur:
            invite = (
                f"Ouvrez cette adresse dans votre navigateur et connectez-vous"
                f"{precision} pour autoriser l'accès en lecture :\n{{url}}"
            )
        else:
            invite = (
                "\n" + "=" * 74 + "\n"
                f"COPIEZ l'adresse ci-dessous et collez-la dans la fenêtre du\n"
                f"navigateur déjà connectée{precision} :\n\n"
                "{url}\n\n"
                "L'export attend ici jusqu'à ce que l'autorisation soit accordée.\n"
                + "=" * 74
            )

        relais = _VersJournal(signaler) if signaler else None
        with contextlib.redirect_stdout(relais) if relais else contextlib.nullcontext():
            identifiants = flux.run_local_server(
                port=0,
                open_browser=ouvrir_navigateur,
                authorization_prompt_message=invite,
                success_message=(
                    "Autorisation accordée. Vous pouvez fermer cet onglet et "
                    "revenir à l'application."
                ),
            )
        if relais:
            relais.flush()

    fichier_token.parent.mkdir(parents=True, exist_ok=True)
    fichier_token.write_text(identifiants.to_json(), encoding="utf-8")
    os.chmod(fichier_token, 0o600)
    return identifiants


def _identifiants_compte_service(fichier_service: Path, boite: str):
    """Compte de service avec délégation à l'échelle du domaine : permet de
    lire une boîte partagée (ex. recouvrement@liora.io) sans mot de passe."""
    from google.oauth2 import service_account  # noqa: PLC0415

    if not fichier_service.exists():
        raise ErreurGmail(f"Clé de compte de service introuvable : {fichier_service}")

    identifiants = service_account.Credentials.from_service_account_file(
        str(fichier_service), scopes=PORTEES
    )
    return identifiants.with_subject(boite)


class ClientGmail:
    def __init__(
        self,
        fichier_credentials: Path,
        fichier_token: Path,
        fichier_compte_service: Path | None = None,
        boite: str | None = None,
        ouvrir_navigateur: bool = True,
        signaler: Callable[[str], None] | None = None,
    ):
        build, http_error = _importer_dependances()
        self._http_error = http_error

        if fichier_compte_service is not None:
            if not boite:
                raise ErreurGmail(
                    "L'option --boites est obligatoire avec un compte de service "
                    "(adresse des boîtes à lire)."
                )
            identifiants = _identifiants_compte_service(fichier_compte_service, boite)
        else:
            identifiants = _identifiants_utilisateur(
                fichier_credentials,
                fichier_token_de_boite(fichier_token, boite),
                boite,
                ouvrir_navigateur,
                signaler=signaler,
            )

        self._service = build("gmail", "v1", credentials=identifiants, cache_discovery=False)
        self._adresse: str | None = None
        self.boite = boite or "me"

        # Garde-fou : au moment de l'autorisation dans le navigateur, rien
        # n'empêche de se connecter avec le mauvais compte. Sans cette
        # vérification, l'export porterait silencieusement sur une autre boîte.
        if boite:
            reelle = self.adresse_boite
            if reelle.lower() != boite.lower():
                jeton = fichier_token_de_boite(fichier_token, boite)
                raise ErreurGmail(
                    f"Boîte demandée : {boite}\n"
                    f"Boîte réellement autorisée : {reelle}\n"
                    f"Supprimez le fichier {jeton.name} puis relancez, en vous "
                    f"connectant cette fois avec le compte {boite}."
                )
        self.boite = boite or self.adresse_boite

    @property
    def adresse_boite(self) -> str:
        """Adresse réellement interrogée, pour tracer l'origine de l'export."""
        if self._adresse is not None:
            return self._adresse
        try:
            profil = self._service.users().getProfile(userId="me").execute(
                num_retries=NB_RETENTATIVES
            )
            self._adresse = profil.get("emailAddress", self.boite)
        except Exception:  # noqa: BLE001 - purement informatif
            self._adresse = self.boite
        return self._adresse

    def identifiants_des_fils(
        self, fils: list[str], inclure_spam_corbeille: bool = True
    ) -> list[str]:
        """Identifiants de tous les messages de ces conversations.

        Les fils démesurés sont écartés. Compléter un fil sert à retrouver la
        réponse du débiteur, qui ne reprend ni le numéro ni l'objet ; un
        échange de recouvrement en compte quelques dizaines au plus. Au-delà,
        ce n'est plus une conversation avec un débiteur mais une liste de
        diffusion — une comptabilité qui écrit à trente apprenants — et la
        suivre versait au dossier les échanges de tous les autres.
        """
        identifiants: list[str] = []
        self.fils_ecartes = 0
        for fil in fils:
            try:
                reponse = (
                    self._service.users()
                    .threads()
                    .get(userId="me", id=fil, format="minimal")
                    .execute(num_retries=NB_RETENTATIVES)
                )
            except self._http_error:
                # Un fil devenu illisible — message supprimé, droits changés —
                # ne doit pas interrompre le dossier : les autres continuent.
                continue
            messages_du_fil = reponse.get("messages", [])
            if len(messages_du_fil) > MESSAGES_MAX_PAR_FIL:
                self.fils_ecartes += 1
                continue
            for message in messages_du_fil:
                if message.get("id"):
                    identifiants.append(message["id"])
        return identifiants

    def rechercher_identifiants(
        self,
        requete: str,
        inclure_spam_corbeille: bool = True,
        plafond: int | None = None,
    ) -> list[str]:
        """Retourne les identifiants des messages correspondant à la requête."""
        identifiants: list[str] = []
        jeton_page = None

        while True:
            try:
                reponse = (
                    self._service.users()
                    .messages()
                    .list(
                        userId="me",
                        q=requete,
                        includeSpamTrash=inclure_spam_corbeille,
                        maxResults=500,
                        pageToken=jeton_page,
                    )
                    .execute(num_retries=NB_RETENTATIVES)
                )
            except self._http_error as exc:
                raise ErreurGmail(f"Recherche Gmail en échec : {exc}") from exc

            for message in reponse.get("messages", []):
                identifiants.append(message["id"])
                if plafond is not None and len(identifiants) >= plafond:
                    return identifiants

            jeton_page = reponse.get("nextPageToken")
            if not jeton_page:
                return identifiants

    def recuperer_messages(self, identifiants: list[str]) -> Iterator[MessageMail]:
        """Télécharge chaque message au format brut et le décode."""
        for identifiant in identifiants:
            try:
                reponse = (
                    self._service.users()
                    .messages()
                    .get(userId="me", id=identifiant, format="raw")
                    .execute(num_retries=NB_RETENTATIVES)
                )
            except self._http_error as exc:
                raise ErreurGmail(
                    f"Téléchargement du message {identifiant} en échec : {exc}"
                ) from exc

            brut = base64.urlsafe_b64decode(reponse["raw"].encode("ascii"))
            message = lire_message(reponse, brut)
            message.boites = [self.boite]
            yield message


class SourcesGmail:
    """Plusieurs boîtes interrogées comme une seule source.

    Un même échange se retrouve fréquemment dans billing@ et recouvrement@
    (l'une en copie de l'autre) : il n'est écrit qu'une fois au dossier, en
    mémorisant les deux boîtes d'origine.
    """

    def __init__(self, clients: list[ClientGmail]):
        if not clients:
            raise ErreurGmail("Aucune boîte à interroger.")
        self.clients = clients

    @property
    def adresses(self) -> list[str]:
        return [client.adresse_boite for client in self.clients]

    @property
    def domaines(self) -> set[str]:
        return {
            adresse.split("@")[-1].lower() for adresse in self.adresses if "@" in adresse
        }

    def identifiants_des_fils(
        self, messages, inclure_spam_corbeille: bool = True
    ) -> list[tuple[ClientGmail, str]]:
        """Tous les messages des conversations déjà touchées.

        Gmail rend des messages, pas des conversations. Un fil où un seul
        message cite le numéro de facture ne remontait donc que celui-là : la
        réponse du débiteur, qui ne reprend ni le numéro ni l'objet d'origine,
        restait invisible alors qu'elle est le plus souvent la pièce
        décisive. On complète donc chaque fil touché.
        """
        par_adresse = {client.adresse_boite: client for client in self.clients}
        fils_par_client: dict[int, tuple[ClientGmail, set[str]]] = {}

        for message in messages:
            fil = getattr(message, "thread_id", "")
            if not fil:
                continue
            for boite in getattr(message, "boites", []):
                client = par_adresse.get(boite)
                if client is None:
                    continue
                fils_par_client.setdefault(id(client), (client, set()))[1].add(fil)

        trouves: list[tuple[ClientGmail, str]] = []
        self.fils_ecartes = 0
        for client, fils in fils_par_client.values():
            lire = getattr(client, "identifiants_des_fils", None)
            if lire is None:
                continue
            for identifiant in lire(sorted(fils), inclure_spam_corbeille):
                trouves.append((client, identifiant))
            self.fils_ecartes += getattr(client, "fils_ecartes", 0)
        return trouves

    def identifiants_dossier(
        self, requete: str, inclure_spam_corbeille: bool = True, plafond: int | None = None
    ) -> list[tuple[ClientGmail, str]]:
        trouves: list[tuple[ClientGmail, str]] = []
        for client in self.clients:
            restant = None if plafond is None else max(0, plafond - len(trouves))
            if restant == 0:
                break
            for identifiant in client.rechercher_identifiants(
                requete, inclure_spam_corbeille, restant
            ):
                trouves.append((client, identifiant))
        return trouves

    def messages(
        self, paires: list[tuple[ClientGmail, str]]
    ) -> tuple[list[MessageMail], int]:
        """Retourne les messages dédoublonnés et le nombre de doublons écartés."""
        par_cle: dict[str, MessageMail] = {}
        doublons = 0

        for client in self.clients:
            identifiants = [
                identifiant for source, identifiant in paires if source is client
            ]
            for message in client.recuperer_messages(identifiants):
                cle = message.cle_dedoublonnage
                existant = par_cle.get(cle)
                if existant is None:
                    par_cle[cle] = message
                    continue
                doublons += 1
                for boite in message.boites:
                    if boite not in existant.boites:
                        existant.boites.append(boite)

        return sorted(par_cle.values(), key=lambda message: message.date), doublons


def ouvrir_sources(
    boites: list[str],
    fichier_credentials: Path,
    fichier_token: Path,
    fichier_compte_service: Path | None,
    signaler: Callable[[str], None] | None = None,
    ouvrir_navigateur: bool = True,
) -> SourcesGmail:
    clients = []
    for boite in boites or [None]:
        if signaler and boite:
            signaler(f"Ouverture de la boîte {boite}…")
        clients.append(
            ClientGmail(
                fichier_credentials=fichier_credentials,
                fichier_token=fichier_token,
                fichier_compte_service=fichier_compte_service,
                boite=boite,
                ouvrir_navigateur=ouvrir_navigateur,
                signaler=signaler,
            )
        )
    return SourcesGmail(clients)


def service_envoi(
    adresse: str,
    fichier_credentials: Path,
    fichier_token: Path,
    ouvrir_navigateur: bool = True,
):
    """Le service Gmail autorisé à écrire un brouillon dans cette boîte.

    Son jeton est distinct de ceux de l'export : les boîtes interrogées
    gardent leur autorisation en lecture seule, et seule l'adresse qui signe
    les transmissions reçoit la portée plus large. La première utilisation
    ouvre une fenêtre d'autorisation Google — une fois, puis le jeton sert.
    """
    build, _HttpError = _importer_dependances()
    if not adresse:
        raise ErreurGmail(
            "Aucune adresse d'expédition : renseignez « Envoyer depuis » "
            "dans les réglages."
        )
    cible = fichier_token_de_boite(
        fichier_token.with_name(f"{fichier_token.stem}-envoi{fichier_token.suffix}"),
        adresse,
    )
    identifiants = _identifiants_utilisateur(
        fichier_credentials,
        cible,
        boite=adresse,
        ouvrir_navigateur=ouvrir_navigateur,
        portees=PORTEES_ENVOI,
    )
    return build("gmail", "v1", credentials=identifiants, cache_discovery=False)


def autorisation_envoi_faite(adresse: str, fichier_token: Path) -> bool:
    """Le jeton d'écriture existe-t-il déjà pour cette adresse ?

    Sert à prévenir avant d'ouvrir une fenêtre d'autorisation : une fenêtre
    Google qui surgit sans crier gare, on la referme.
    """
    if not adresse:
        return False
    return fichier_token_de_boite(
        fichier_token.with_name(f"{fichier_token.stem}-envoi{fichier_token.suffix}"),
        adresse,
    ).exists()
