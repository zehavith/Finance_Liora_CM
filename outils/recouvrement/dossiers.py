"""Lecture du fichier des dossiers et construction des requêtes Gmail."""

from __future__ import annotations

import csv
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path

# Gmail rejette les requêtes trop longues ; on prévient bien avant la limite.
LONGUEUR_MAX_REQUETE = 1800

SEPARATEURS_MULTIVALEUR = re.compile(r"[|,]")

FORMATS_DATE = ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y")

# Intitulés de colonnes acceptés, après normalisation (minuscules, sans accent,
# ponctuation réduite à des espaces).
#
# L'ordre vaut priorité : le plus spécifique d'abord. Un export Monday réel
# comporte à la fois « Name » (qui contient le numéro de facture) et
# « Nom & Prénom de l'apprenant » ; c'est le second qui doit l'emporter.
#
# Prudence sur les intitulés génériques : « adresse » seul désigne l'adresse
# postale dans les exports de facturation, jamais l'adresse mail. Le rattacher
# à `email` ferait chercher « 9 rue du Grenier-Saint-Lazare » dans Gmail.
ALIAS_COLONNES = {
    "reference": [
        "reference dossier", "ref dossier", "numero de dossier", "numero dossier",
        "n dossier", "reference", "dossier", "ref",
    ],
    "nom": [
        # Le débiteur d'abord : sur un tableau entreprise, c'est la société
        # poursuivie qui doit nommer le répertoire.
        "entreprise", "societe",
        # Puis la personne, nommée explicitement. « Raison sociale » vient
        # après : sur les tableaux de particuliers, cette colonne recopie le
        # nom de l'apprenante quand elle est remplie, et reste vide sinon.
        "nom prenom de l apprenant", "nom prenom de l apprenante",
        "nom prenom apprenant", "nom prenom apprenante",
        "nom et prenom de l apprenant", "nom de l apprenante", "nom de l apprenant",
        "nom apprenante", "nom apprenant", "apprenante", "apprenant", "stagiaire",
        "raison sociale", "raison social",
        # Un export de facturation nomme le débiteur « Client » : il vient
        # après les intitulés explicites, qui restent prioritaires.
        "nom du client", "nom client", "client", "debiteur",
        "nom prenom", "prenom nom", "nom",
        "name", "item", "element", "titre",
    ],
    "email": [
        "email de l apprenante", "email apprenante", "mail apprenante",
        "adresse mail", "adresse email", "adresse e mail",
        "e mail gcard", "email gcard", "mail gcard",
        # Un export de facturation nomme l'adresse du destinataire
        # « Email client » : c'est celle a qui la facture a ete envoyee, donc
        # celle qui porte les echanges.
        "email client", "e mail client", "mail client", "courriel client",
        # Intitulés du suivi tenu à la main : l'adresse y est nommée par
        # l'outil d'où elle vient. Rien de générique ici — la colonne voisine
        # « email gocardless sur gcl » ne porte pas d'adresses mais des
        # mentions de traitement, et la rattacher ferait chercher « Non
        # traité » dans Gmail.
        "email client sur sellsy", "mail client sur sellsy",
        "adresse client sellsy", "email sellsy", "mail sellsy",
        "e mail", "email", "mail", "courriel",
        "email 2", "e mail 2", "email 3", "e mail 3", "email 4", "e mail 4",
        "autre email", "email perso", "email contact", "mail contact",
    ],
    "facture": [
        "reference facture", "numero de facture", "numero facture", "n de facture",
        "n facture", "no facture", "num facture", "facture n",
        # Une même prestation a pu être facturée sous un autre outil avant la
        # reprise : le numéro d'alors est le seul qui figure dans les échanges
        # de l'époque, et le chercher aussi évite de manquer tout un pan du
        # dossier. Le champ accepte plusieurs colonnes à la fois.
        "numero de facture zoho", "numero facture zoho",
        "numero zoho", "reference zoho", "n zoho", "no zoho", "facture zoho",
        "ancienne facture", "ancien numero de facture", "ancien numero",
        "facture sellsy correspondante", "facture sellsy correspondant",
        "numero sellsy", "reference sellsy", "facture sellsy",
        "facture", "factures", "invoice",
    ],
    "date_debut": ["date de debut", "date debut", "debut", "depuis"],
    "date_fin": ["date de fin", "date fin", "fin", "jusqu a", "jusqua"],

    # Colonnes de contexte : elles n'entrent jamais dans la recherche Gmail,
    # elles alimentent la note de synthèse. Les intitulés diffèrent d'un
    # tableau à l'autre — « Total TTC » côté entreprise, « Total Facture »
    # côté particuliers — d'où ces listes un peu longues.
    "montant_du": [
        "reste a devoir ttc", "reste a payer d apres le grand livre",
        "montant du ttc", "montant restant du", "solde restant du",
        "montant reste a charge ttc", "reste a charge ttc",
        "montant reste a charge", "reste a charge",
        "reste a payer", "restant a payer", "reste du", "solde du", "montant du",
        # Zoho appelle « Solde » ce qui reste a encaisser sur la facture.
        "solde",
    ],
    "montant_total": [
        "total ttc", "total facture", "montant total", "montant facture",
        "montant de la facture", "montant ht", "total ht", "montant",
    ],
    "date_echeance": [
        "date d echeance facture", "date echeance facture",
        "date echeance calculee negociee",
        "date d echeance effective", "date echeance effective",
        "date d echeance", "date echeance",
        "date de l echeance", "date limite de paiement", "echeance",
    ],
    "formation_debut": ["debut de formation", "debut de service", "date de debut de formation"],
    "formation_fin": ["fin de formation", "fin de service", "date de fin de formation"],
    # L'étape où le service a placé le dossier, dans son propre tableau. Elle
    # ne se confond pas avec le statut de la facture : « Montant trop faible —
    # ne peut pas passer en contentieux » est une décision, pas un état de
    # paiement.
    "etape": [
        "passage en contentieux", "etape contentieux", "statut contentieux",
        "passage contentieux", "etat du contentieux",
    ],
    "montant_recu": [
        "montant recu", "montant encaisse", "deja paye", "montant regle",
        "montant percu", "somme encaissee", "montant paye",
    ],
    # Ce qui serait du si l'on ne comptait que les heures effectivement
    # suivies. C'est l'argument que le debiteur oppose — « je n'ai fait que la
    # moitie de la formation » — et le service le calcule deja dans son
    # tableau : la note doit le porter plutot que le laisser surgir en face.
    "montant_prorata": [
        "montant du au prorata des heures faites",
        "montant du au prorata", "montant au prorata",
        "prorata des heures faites", "montant prorata",
    ],
    # L'adresse postale du debiteur : celle a laquelle part une mise en
    # demeure, et sans laquelle un dossier ne se transmet pas a un huissier.
    # Le tableau la porte souvent ; a defaut, elle se lit sur la convention
    # ou sur la facture.
    "adresse_postale": [
        "adresse postale", "adresse du client", "adresse client",
        "adresse de facturation", "adresse facturation",
        "adresse de l apprenant", "adresse apprenant", "adresse du debiteur",
        "adresse siege", "siege social", "adresse",
    ],
    # Le telephone du debiteur : quand les mails restent sans reponse, c'est
    # ce qui reste avant l'huissier.
    "telephone": [
        "numero de telephone", "num de telephone", "telephone portable",
        "telephone client", "tel client", "telephone", "portable",
        "mobile", "tel",
    ],
    "statut": [
        "qualification generale pour dispach monday",
        "statut de la facture", "statut facture",
        "statut creance", "statut paiement", "categorie de retard",
        "qualification recouvrement", "qualification generale", "statut initiale",
        "probabilite de recuperation", "qualification",
        "categorie de dette", "statut",
    ],
    "commentaire": [
        "commentaire contentieux", "commentaire recouvrement", "commentaire general",
        "commentaire post echeance", "commentaire pre echance",
        "commentaire pre echeance", "nv commentaires",
        # Ce que le service note du moyen de paiement : « pas de chèque de
        # caution », « chèque encaissé puis rejeté ». C'est du contexte, et
        # il a sa place dans la note interne.
        "cheque de caution", "commentaire",
    ],
    # Ce que le suivi sait de l'exécution de la formation. Devant un tribunal,
    # une convention signée et des heures suivies établissent que la
    # prestation a bien été fournie : c'est la première chose qu'on oppose à
    # « je n'ai jamais rien reçu ».
    "convention_signee": [
        "convention signe", "convention signee", "convention signe ?",
        "etat convention", "statut convention",
    ],
    "diplome": [
        "diplome recu", "diplome recu ?", "diplome obtenu", "diplome",
    ],
    "heures_theoriques": [
        "nb d heure theorique", "nb heures theoriques", "heures theoriques",
        "volume horaire", "duree theorique",
    ],
    "heures_log": [
        "heure de log", "heures de log", "heures loguees", "heures suivies",
        "heures realisees", "temps de connexion",
    ],
    # Documents stockés dans Monday plutôt que joints aux messages : on n'en
    # retient que l'adresse, pour la citer dans la note. Les télécharger
    # supposerait une authentification Monday, et un document tiré du tableau
    # ne prouve de toute façon pas qu'il a été transmis au débiteur.
    # Uniquement des intitulés sans ambiguïté : « facture » ou « document »
    # tout court désignent ailleurs le numéro de facture, et les rattacher ici
    # ferait perdre le critère de recherche le plus important.
    "liens": [
        "facture pdf", "lien facture", "fichier facture",
        "convention de formation", "convention signee", "convention",
        "contrat de formation", "contrat signe", "contrat",
        # Le relevé de compte et le diplôme déposés dans le tableau sont des
        # pièces du dossier au même titre que la facture et la convention.
        # Sans ces intitulés, un relevé déposé dans « Relevé comptable »
        # restait dans Monday : le dossier constitué ne le portait pas.
        "releve comptable", "releve de compte", "releve bancaire", "diplome pdf",
    ],
}

# Champs alimentés par plusieurs colonnes à la fois : un dossier peut porter
# une adresse de contact et une adresse de prélèvement distinctes.
CHAMPS_MULTICOLONNES = {"email", "facture", "statut", "commentaire", "liens"}

# Intitulés qui ne disent rien de leur contenu. Chez Monday, la première
# colonne s'appelle « Name » et porte selon les tableaux le nom du débiteur ou
# le numéro de facture : on tranche sur les valeurs, pas sur l'intitulé.
# « Numero » en fait partie : sur un tableau de suivi il porte le numéro de
# facture, ailleurs un rang ou un identifiant interne. La valeur tranche.
INTITULES_AMBIGUS = {"name", "item", "element", "titre", "numero", "num", "n"}

# « FACT-2405-02142 », « 2024-118 », « INV0093 » : au moins trois chiffres
# d'affilée, et pas une suite de mots comme le serait un nom de personne.
REFERENCE_PROBABLE = re.compile(r"\d{3,}")

_MOTIFS_REFERENCE: dict[str, re.Pattern] = {}


# Une référence de facture : des lettres, un séparateur, des chiffres. Assez
# précis pour ne pas prendre une date, un numéro de téléphone ou un IBAN pour
# une facture — chacun de ces cas est éprouvé.
MOTIF_REFERENCE_QUELCONQUE = re.compile(
    r"(?<![0-9a-z])[a-z]{2,6}[-_./ ]?\d{3,}(?:[-_./]\d{1,})*(?![0-9a-z])",
    re.IGNORECASE,
)


# Des chaînes qui ont la forme d'une référence sans en être. Elles viennent
# de la plomberie des messages — identifiants Gmail, adresses de groupes,
# jeux de caractères, espaces de noms Microsoft, artefacts Word — et non de
# ce que quelqu'un a écrit. Reconnues comme factures, elles rangeaient un
# échange sous une créance imaginaire, et la note citait « groups/13606280 »
# comme pièce du dossier.
PREFIXES_TECHNIQUES = {
    "goog", "groups", "group", "mail", "gmail", "msg", "cid", "mid",
    "iso", "utf", "win", "cp", "ansi", "mso", "wrd", "xmlns", "urn", "uuid",
    "guid", "sha", "md", "crc", "rgb", "px", "pt", "em", "rem", "office",
    "word", "excel", "http", "https", "www", "com", "org", "net", "html",
    "div", "span", "img", "br", "td", "tr", "id", "src", "href", "aspx",
    "php", "utm", "sid", "uid", "tel", "fax",
}

# « sep 2024 » est une date, pas une facture. Les mois s'écrivent des deux
# façons dans les objets de messages, en français comme en anglais.
MOIS_ABREGES = {
    "jan", "janv", "fev", "feb", "mar", "mars", "avr", "apr", "mai", "may",
    "jun", "juin", "jul", "juil", "aou", "aug", "sep", "sept", "oct", "nov",
    "dec",
}


def ressemble_a_une_facture(valeur: str) -> bool:
    """Dit si une chaîne peut être un numéro de facture.

    Le motif seul est trop large : il reconnaît autant « FACT-2405-00409 »
    que « iso-8859-1 » ou « office/2004/12 ». Ce qui les sépare n'est pas la
    forme mais l'origine — les secondes viennent de la plomberie du message,
    jamais de ce qu'une personne a écrit.
    """
    brut = str(valeur or "").strip()
    if not brut:
        return False
    # Une barre oblique dit une adresse ou un espace de noms, pas une
    # facture : aucun outil de facturation n'en met dans un numéro.
    if "/" in brut:
        return False
    tete = "".join(c for c in brut if c.isalpha() or c.isdigit())
    lettres = ""
    for caractere in brut:
        if caractere.isalpha():
            lettres += caractere
        elif lettres:
            break
    del tete
    return lettres.lower() not in (PREFIXES_TECHNIQUES | MOIS_ABREGES)


def _prefixe_reference(valeur: str) -> str:
    """Les lettres de tête d'une référence : « FACT-2405-00409 » → « fact »."""
    lettres = ""
    for caractere in str(valeur or "").strip():
        if caractere.isalpha():
            lettres += caractere
        elif lettres or caractere.isdigit():
            break
    return lettres.lower()


def _cle_reference(valeur: str) -> str:
    """Un numéro réduit à ce qui l'identifie, ponctuation ôtée."""
    return "".join(c for c in str(valeur or "").lower() if c.isalnum())


def _motif_reference(valeur: str) -> re.Pattern:
    """Motif de reconnaissance d'un numéro de facture dans un texte.

    Bornes volontaires : sans elles, une facture « 118 » serait « reconnue »
    dans « 1180 », dans un numéro de téléphone ou dans le montant d'une autre
    facture, et les échanges finiraient rangés sous la mauvaise.
    """
    motif = _MOTIFS_REFERENCE.get(valeur)
    if motif is None:
        motif = re.compile(
            rf"(?<![0-9a-z]){re.escape(valeur.strip().lower())}(?![0-9a-z])"
        )
        _MOTIFS_REFERENCE[valeur] = motif
    return motif


def _ressemble_a_une_reference(valeurs: list[str]) -> bool:
    echantillon = [valeur for valeur in valeurs if valeur.strip()][:30]
    if not echantillon:
        return False
    reperes = sum(
        1
        for valeur in echantillon
        if REFERENCE_PROBABLE.search(valeur) and len(valeur.split()) <= 2
    )
    return reperes >= 0.7 * len(echantillon)

# Séparateurs testés lors de la détection de la ligne d'en-tête.
DELIMITEURS = (";", ",", "\t")

# Un export Monday commence par le nom du tableau et une ligne vide avant les
# véritables en-têtes ; on cherche donc l'en-tête un peu plus bas si besoin.
LIGNES_SONDEES = 15


class ErreurDossiers(RuntimeError):
    pass


# Les apostrophes typographiques doivent devenir des séparateurs, comme leur
# équivalent droit. Supprimées sans être remplacées, « Date d’échéance »
# devenait « date dechance » au lieu de « date d echeance » : la colonne
# n'était plus reconnue par aucun intitulé, et l'échéance disparaissait de
# tous les dossiers du fichier sans qu'un message le dise.
APOSTROPHES = str.maketrans({c: " " for c in "‘’ʼ´`“”«»"})


def _normaliser_entete(nom: str) -> str:
    nom = _reparer_encodage(nom or "").translate(APOSTROPHES)
    nom = unicodedata.normalize("NFKD", nom)
    nom = nom.encode("ascii", "ignore").decode("ascii").lower().strip()
    return re.sub(r"[^a-z0-9]+", " ", nom).strip()


def _normaliser_date(valeur: str) -> str:
    """Vers le format attendu par Gmail (AAAA/MM/JJ)."""
    valeur = (valeur or "").strip()
    if not valeur:
        return ""
    for format_ in FORMATS_DATE:
        try:
            return datetime.strptime(valeur, format_).strftime("%Y/%m/%d")
        except ValueError:
            continue
    raise ErreurDossiers(
        f"Date incomprise : « {valeur} ». Formats acceptés : JJ/MM/AAAA ou AAAA-MM-JJ."
    )


def _decouper(valeurs: list[str]) -> list[str]:
    """Aplatit plusieurs colonnes et leurs valeurs multiples en une liste.

    Les doublons sont retirés : la même adresse figure souvent à la fois en
    contact et en adresse de prélèvement, et la répéter allongerait la requête
    Gmail sans rien apporter.
    """
    resultat: list[str] = []
    vues: set[str] = set()
    for valeur in valeurs:
        for morceau in SEPARATEURS_MULTIVALEUR.split(valeur or ""):
            morceau = morceau.strip()
            if morceau and morceau.lower() not in vues:
                vues.add(morceau.lower())
                resultat.append(morceau)
    return resultat


@dataclass
class Dossier:
    reference: str
    nom: str
    emails: list[str] = field(default_factory=list)
    factures: list[str] = field(default_factory=list)
    date_debut: str = ""
    date_fin: str = ""
    ligne: int = 0

    # Contexte repris du tableau de suivi, pour la note de synthèse. Ces
    # valeurs n'interviennent jamais dans la recherche des messages.
    montant_du: str = ""
    montant_total: str = ""
    date_echeance: str = ""
    formation_debut: str = ""
    formation_fin: str = ""
    statut: str = ""
    # L'étape où le service a placé le dossier dans son propre tableau, et ce
    # qu'il a déjà encaissé. Repris tels quels : ce sont des décisions et des
    # faits, pas des déductions de l'outil.
    etape: str = ""
    montant_recu: str = ""
    montant_prorata: str = ""
    adresse_postale: str = ""
    telephone: str = ""
    # D'ou vient cette adresse : « tableau », « convention » ou « facture ».
    # Une adresse lue sur un PDF est une deduction, et la note le dit.
    source_adresse: str = ""
    # Une voie sans code postal, un code postal sans voie : c'est un debut,
    # et un debut vaut mieux que rien — a condition de le dire.
    adresse_complete: bool = True
    commentaire: str = ""
    liens: list[str] = field(default_factory=list)
    # Exécution de la formation, telle que le suivi la connaît. Sert la note
    # de synthèse et rien d'autre : ces colonnes n'entrent jamais dans la
    # recherche des messages.
    convention_signee: str = ""
    diplome: str = ""
    heures_theoriques: str = ""
    heures_log: str = ""
    # Ce que le service sait et qu'aucun tableau ne porte : appels
    # téléphoniques restés sans réponse, chèque de caution encaissé puis
    # rejeté, arrangement verbal non tenu. Saisi dans l'application, repris
    # tel quel au contexte de la note.
    contexte: str = ""

    # Toutes les colonnes de la ligne d'origine, intitulés normalisés. Sert au
    # filtrage sur une colonne que l'outil n'exploite pas par ailleurs.
    colonnes: dict[str, str] = field(default_factory=dict)

    # Nom du tableau d'où vient la ligne. Un export Monday le porte en première
    # ligne, avant les intitulés de colonnes ; c'est lui qui dit si l'échéance
    # se compte au début de la formation ou à la facture plus trente jours.
    origine_tableau: str = ""

    # Changements d'étape relevés dans le journal Monday : {date, de, vers},
    # du plus ancien au plus récent. Vide quand le tableau vient d'un fichier
    # déposé, ou quand le journal ne remonte pas assez loin.
    etapes: list[dict] = field(default_factory=list)

    # Lignes d'origine du tableau, quand plusieurs factures d'un même débiteur
    # ont été réunies. Chacune garde son montant, son échéance et ses propres
    # documents : c'est ce qui permet de produire un sous-dossier par facture.
    composants: list["Dossier"] = field(default_factory=list)

    @property
    def nom_repertoire(self) -> str:
        from rendu import slug  # noqa: PLC0415 - évite une dépendance circulaire

        morceaux = [slug(self.reference, 20)] if self.reference else []
        morceaux.append(slug(self.nom or (self.emails[0] if self.emails else "dossier"), 40))
        return "_".join(m for m in morceaux if m)

    # Intitulés qui désignent la personne formée, par opposition à celle qui
    # paye. Sur un dossier d'entreprise, les deux diffèrent, et c'est le nom
    # de l'apprenant qui figure dans l'objet des échanges — jamais celui de
    # la société.
    COLONNES_APPRENANT = (
        "nom prenom de l apprenant", "nom prenom de l apprenante",
        "nom prenom apprenant", "nom prenom apprenante",
        "nom et prenom de l apprenant", "nom de l apprenante",
        "nom de l apprenant", "nom apprenante", "nom apprenant",
        "apprenante", "apprenant", "stagiaire", "salarie", "beneficiaire",
    )

    def apprenant_forme(self) -> str:
        """Le nom de la personne formée, s'il diffère de celui du débiteur.

        Sur une facture d'entreprise, l'objet des messages porte « Formation
        Untel » et jamais la raison sociale : sans ce nom, tout un pan de la
        correspondance reste introuvable. Lu dans les colonnes du tableau,
        sans toucher à la résolution des colonnes, qui est délicate.
        """
        connu = _normaliser_entete(self.nom)
        for intitule in self.COLONNES_APPRENANT:
            valeur = (self.colonnes.get(intitule) or "").strip()
            if not valeur or _normaliser_entete(valeur) == connu:
                continue
            # Un nom, pas un identifiant : deux mots au moins, et des lettres.
            mots = [m for m in valeur.replace("-", " ").split() if len(m) > 1]
            if len(mots) >= 2 and any(c.isalpha() for c in valeur):
                return " ".join(valeur.split())
        return ""

    def requete_gmail(self) -> str:
        """Assemble la requête Gmail : adresse mail (en-têtes ET corps) OU
        numéro de facture (corps ET nom de pièce jointe)."""
        termes: list[str] = []

        for adresse in self.emails:
            termes += [
                f"from:{adresse}",
                f"to:{adresse}",
                f"cc:{adresse}",
                f"bcc:{adresse}",
                f'"{adresse}"',
            ]

        for facture in self.factures:
            for forme in variantes_facture(facture):
                termes.append(f'"{forme}"')
                # Guillemets obligatoires : « filename:FACT 2405 00409 » se lit
                # « filename:FACT ET 2405 ET 00409 » chez Gmail, ce qui ne
                # cherche plus le nom de fichier voulu. La barre oblique pose
                # le même problème. Sans cela, une facture jointe sous un nom
                # écrit avec des espaces n'était jamais retrouvée.
                termes.append(f'filename:"{forme}"')

        # Le nom de la personne formée n'est ajouté que s'il y a déjà un
        # critère sûr : seul, il ramènerait des homonymes, et un dossier ne
        # doit jamais reposer sur lui. Il élargit, il ne fonde pas.
        apprenant = self.apprenant_forme()
        if termes and apprenant:
            termes.append(f'"{apprenant}"')
            # Une feuille d'émargement est nommée du nom de l'apprenant, sans
            # qu'il figure nécessairement dans le message. Le chercher aussi
            # dans le nom des pièces jointes la ramène.
            termes.append(f'filename:"{apprenant}"')

        if not termes:
            raise ErreurDossiers(
                f"Dossier « {self.reference or self.nom} » (ligne {self.ligne}) : "
                "ni adresse mail ni numéro de facture."
            )

        requete = "(" + " OR ".join(termes) + ")"

        if self.date_debut:
            requete += f" after:{self.date_debut}"
        if self.date_fin:
            requete += f" before:{self.date_fin}"

        return requete

    def requete_adresse(self, adresse: str) -> str:
        """Requête limitée à une seule adresse, bornée comme le dossier.

        Sert à sonder puis à verser au dossier les échanges d'une adresse
        découverte à partir du numéro de facture.
        """
        termes = [
            f"from:{adresse}", f"to:{adresse}", f"cc:{adresse}",
            f"bcc:{adresse}", f'"{adresse}"',
        ]
        requete = "(" + " OR ".join(termes) + ")"
        if self.date_debut:
            requete += f" after:{self.date_debut}"
        if self.date_fin:
            requete += f" before:{self.date_fin}"
        return requete

    def criteres_trouves(self, texte_message: str) -> str:
        """Quel critère explique la présence de ce message dans le dossier."""
        trouves = []
        if any(adresse.lower() in texte_message for adresse in self.emails):
            trouves.append("adresse")
        if any(facture.lower() in texte_message for facture in self.factures):
            trouves.append("facture")
        apprenant = self.apprenant_forme().lower()
        if apprenant and apprenant in texte_message:
            trouves.append("apprenant")
        return "+".join(trouves) if trouves else "indirect"

    def references_etrangeres(self, texte_message: str) -> list[str]:
        """Les numéros de facture cités qui ne sont pas ceux de ce dossier.

        Chercher par adresse ramène tout ce qui vient du débiteur, y compris
        ce qui concerne ses autres factures. Un message qui nomme
        « FACT-2409-05275 » alors que le dossier porte sur
        « FACT-2405-00409 » ne parle pas de cette créance-ci : le verser au
        dossier ferait citer devant un juge une pièce qui parle d'autre
        chose.

        Un numéro doit avoir la forme d'une référence — des lettres, un
        séparateur, des chiffres — sans quoi une date ou un numéro de
        téléphone passerait pour une facture.
        """
        connues = {
            _cle_reference(forme)
            for facture in self.factures
            for forme in variantes_facture(facture)
        }
        connues |= {_cle_reference(self.reference)} if self.reference else set()

        # Une autre facture du débiteur porte le préfixe de ses factures à
        # lui : « FACT-… », « DV-… ». Sans cette exigence, la moindre suite
        # lettres-chiffres passait pour une facture — « fr32918167313 » est un
        # numéro de TVA, « apt104 » et « vs4404 » du bruit d'en-tête — et un
        # message parfaitement pertinent était mis à part parce qu'il « ne
        # parlait que d'autres factures » qui n'existaient pas.
        #
        # Se tromper ici coûte une pièce du dossier : mieux vaut garder un
        # message de trop que d'en écarter un sur une lecture inventée.
        prefixes = {
            _prefixe_reference(forme)
            for facture in [*self.factures, self.reference]
            for forme in ([facture] if facture else [])
            if _prefixe_reference(forme)
        }

        etrangeres: list[str] = []
        for trouve in MOTIF_REFERENCE_QUELCONQUE.finditer(texte_message or ""):
            brut = trouve.group(0).strip()
            if prefixes and _prefixe_reference(brut) not in prefixes:
                continue
            # « iso-8859-1 », « groups/13606280 » : la plomberie du message a
            # la forme d'une référence sans en être une, et un message écarté
            # « parce qu'il parle d'une autre facture » qui n'existe pas est
            # une pièce perdue pour rien.
            if not ressemble_a_une_facture(brut):
                continue
            if _cle_reference(brut) in connues:
                continue
            if brut not in etrangeres:
                etrangeres.append(brut)
        return etrangeres

    def concerne_une_autre_facture(self, texte_message: str) -> list[str]:
        """Le message ne parle-t-il que d'autres factures du même débiteur ?

        Un message qui cite aussi la facture du dossier le concerne : deux
        créances se règlent souvent dans le même échange. Seul celui qui n'en
        nomme aucune des nôtres est à mettre de côté.
        """
        # Les appelants passent un texte déjà mis en minuscules ; le refaire
        # ici rend la fonction sûre pour qui l'appellerait autrement, et le
        # coût est nul.
        plat = (texte_message or "").lower()
        if self.factures_citees(plat):
            return []
        return self.references_etrangeres(plat)

    def factures_citees(self, texte_message: str) -> list[str]:
        """Numéros de facture réellement nommés dans le message.

        Sert à ranger l'échange sous la facture qu'il concerne. Un message qui
        n'en cite aucune — une relance qui ne nomme rien, une réponse de
        l'apprenante — concerne le débiteur en général, et vaut donc pour
        toutes ses factures.
        """
        return [
            facture
            for facture in self.factures
            if _motif_reference(facture).search(texte_message)
        ]

    def repartition_par_facture(self) -> list["Dossier"]:
        """Sous-dossiers à produire, un par facture en retard.

        Vide quand le débiteur ne porte qu'une facture : découper un dossier
        en un seul sous-dossier n'ajouterait qu'un niveau de répertoire.
        """
        if len(self.factures) < 2:
            return []

        if self.composants:
            # Une ligne du tableau par facture : chaque sous-dossier conserve
            # le montant, l'échéance et les documents de sa propre ligne.
            retenus = [
                composant for composant in self.composants if composant.factures
            ]
            if retenus:
                return retenus

        # Plusieurs numéros portés par une seule ligne : le montant du tableau
        # vaut pour l'ensemble, on ne peut pas le répartir. Il est donc laissé
        # à la ligne d'origine et retiré des sous-dossiers, pour ne pas laisser
        # croire que chaque facture porte la totalité de la dette.
        return [
            replace(
                self,
                factures=[facture],
                emails=list(self.emails),
                liens=list(self.liens),
                composants=[],
                montant_du="",
                montant_total="",
            )
            for facture in self.factures
        ]

    def adresses_citees(self, entetes: str) -> list[str]:
        """Adresses du dossier qui figurent parmi les parties du message.

        Sur les en-têtes seuls — expéditeur, destinataires, copies — et non
        sur le corps : une adresse recopiée dans une citation ne fait pas de
        son titulaire une partie à l'échange.
        """
        plat = (entetes or "").lower()
        return [adresse for adresse in self.emails if adresse.lower() in plat]

    def repartition_par_adresse(self) -> list["Dossier"]:
        """Sous-dossiers à produire, un par adresse mail utilisée."""
        if len(self.emails) < 2:
            return []

        # Les montants restent ceux du débiteur : contrairement aux factures,
        # une adresse ne porte pas une part de la dette, c'est la même dette
        # vue par un autre canal d'échange.
        return [
            replace(
                self,
                emails=[adresse],
                factures=list(self.factures),
                liens=list(self.liens),
                composants=[],
            )
            for adresse in self.emails
        ]


def _candidats(entete: str) -> list[tuple[str, int]]:
    """Champs auxquels un intitulé peut correspondre, avec leur spécificité
    (rang le plus bas = alias le plus précis)."""
    normalise = _normaliser_entete(entete)
    trouves = []
    for champ, alias in ALIAS_COLONNES.items():
        if normalise in alias:
            trouves.append((champ, alias.index(normalise)))
    return trouves


def _associer_colonnes(
    entetes: list[str], echantillons: list[list[str]] | None = None
) -> dict[int, str]:
    """Associe chaque colonne à un champ, index de colonne -> champ.

    Résolution par spécificité : une colonne n'est jamais rattachée à deux
    champs, et un champ à colonne unique retient le meilleur candidat. Les
    champs multicolonnes absorbent toutes les colonnes qui leur restent.

    Les intitulés ambigus sont tranchés sur leurs valeurs : une colonne
    « Name » remplie de « FACT-2405-02142 » est un numéro de facture, la même
    remplie de « Marie Dupont » est un nom.
    """
    propositions = []
    for position, entete in enumerate(entetes):
        candidats = _candidats(entete)

        if _normaliser_entete(entete) in INTITULES_AMBIGUS and echantillons:
            valeurs = echantillons[position] if position < len(echantillons) else []
            if _ressemble_a_une_reference(valeurs):
                # Rang volontairement médiocre : une colonne explicitement
                # nommée « N° Facture » doit garder la priorité.
                candidats = [("facture", 900)]

        propositions += [(rang, position, position, champ) for champ, rang in candidats]

    propositions.sort()

    par_colonne: dict[int, str] = {}
    champs_pris: set[str] = set()

    for _rang, _ordre, position, champ in propositions:
        if position in par_colonne:
            continue
        if champ not in CHAMPS_MULTICOLONNES and champ in champs_pris:
            continue
        par_colonne[position] = champ
        champs_pris.add(champ)

    return par_colonne


def _score_entete(association: dict[int, str]) -> int:
    if not association:
        return 0
    champs = set(association.values())
    score = len(champs)
    # Une ligne dépourvue de critère de recherche n'est pas la ligne d'en-tête.
    if {"email", "facture"} & champs:
        score += 10
    return score


def _trouver_entete(grille: list[tuple[int, list[str]]]) -> tuple[int, dict[int, str]]:
    """Localise la ligne d'en-tête dans les premières lignes du tableau.

    Un export Monday commence par le nom du tableau puis celui du groupe : les
    intitulés de colonnes n'arrivent qu'en troisième ligne.
    """
    meilleur: tuple[int, int, dict[int, str]] | None = None

    for position, (_numero, cellules) in enumerate(grille[:LIGNES_SONDEES]):
        if not any(cellule.strip() for cellule in cellules):
            continue

        # Les lignes suivantes servent d'échantillon pour trancher les
        # intitulés ambigus sur leur contenu.
        suivantes = [rangee for _numero, rangee in grille[position + 1: position + 31]]
        echantillons = [
            [rangee[colonne] for rangee in suivantes if colonne < len(rangee)]
            for colonne in range(len(cellules))
        ]

        association = _associer_colonnes(cellules, echantillons)
        score = _score_entete(association)
        if score > 0 and (meilleur is None or score > meilleur[1]):
            meilleur = (position, score, association)

    if meilleur is None:
        return -1, {}
    return meilleur[0], meilleur[2]


def _fusionner(groupe: list[Dossier]) -> Dossier:
    """Réunit en un seul dossier plusieurs factures d'un même débiteur."""
    tries = sorted(groupe, key=lambda dossier: dossier.reference)
    principal = tries[0]

    def _union(extraire) -> list[str]:
        resultat, vues = [], set()
        for dossier in tries:
            for valeur in extraire(dossier):
                if valeur and valeur.lower() not in vues:
                    vues.add(valeur.lower())
                    resultat.append(valeur)
        return resultat

    def _premier_renseigne(champ: str) -> str:
        for dossier in tries:
            valeur = (getattr(dossier, champ) or "").strip()
            if valeur:
                return valeur
        return ""

    def _cumul(champ: str) -> str:
        total = sum(_montant(getattr(dossier, champ)) for dossier in tries)
        return f"{total:.2f}".rstrip("0").rstrip(".") if total else ""

    def _extremum(champ: str, prendre_min: bool) -> str:
        valeurs = [getattr(dossier, champ) for dossier in tries if getattr(dossier, champ)]
        if not valeurs:
            return ""
        dates = [(_date_comparable(valeur), valeur) for valeur in valeurs]
        dates.sort(key=lambda paire: (paire[0] is None, paire[0]))
        return dates[0][1] if prendre_min else dates[-1][1]

    return Dossier(
        reference=principal.reference,
        nom=principal.nom or next((d.nom for d in tries if d.nom), ""),
        emails=_union(lambda d: d.emails),
        factures=_union(lambda d: d.factures),
        date_debut=min((d.date_debut for d in tries if d.date_debut), default=""),
        date_fin=max((d.date_fin for d in tries if d.date_fin), default=""),
        ligne=principal.ligne,
        # Les montants s'additionnent : c'est la dette totale du débiteur qui
        # part au contentieux, pas celle d'une facture prise isolément.
        montant_du=_cumul("montant_du"),
        montant_total=_cumul("montant_total"),
        # La plus ancienne échéance : c'est elle qui datera le retard.
        date_echeance=_extremum("date_echeance", prendre_min=True),
        formation_debut=_extremum("formation_debut", prendre_min=True),
        formation_fin=_extremum("formation_fin", prendre_min=False),
        statut=" · ".join(_union(lambda d: d.statut.split(" · "))),
        commentaire=" · ".join(_union(lambda d: d.commentaire.split(" · "))),
        # L'exécution de la formation est la même pour toutes les factures
        # d'une apprenante : la première renseignée vaut pour le dossier.
        adresse_postale=_premier_renseigne("adresse_postale"),
        telephone=_premier_renseigne("telephone"),
        convention_signee=_premier_renseigne("convention_signee"),
        diplome=_premier_renseigne("diplome"),
        heures_theoriques=_premier_renseigne("heures_theoriques"),
        heures_log=_premier_renseigne("heures_log"),
        liens=_union(lambda d: d.liens),
        # Le parcours du débiteur est celui de ses factures réunies, remis en
        # ordre : sans tri, les étapes de la seconde suivraient celles de la
        # première au lieu de s'y entremêler.
        etapes=sorted(
            (etape for dossier in tries for etape in dossier.etapes),
            key=lambda etape: etape.get("date")
            or datetime.min.replace(tzinfo=timezone.utc),
        ),
        # Les lignes d'origine sont conservées : le dossier du débiteur mène
        # ensuite à un sous-dossier par facture, chacun avec son propre montant.
        composants=tries,
    )


# « FACT-2405-00409 » au tableau, « FACT2405 00409 » dans le corps du mail,
# « Facture_2405_00409.pdf » en pièce jointe : le même numéro s'écrit de
# plusieurs façons, et Gmail cherche à la lettre. Une seule forme cherchée,
# c'est le dossier entier manqué — alors que la facture a bien été envoyée.
SEPARATEURS_FACTURE = ("-", "_", ".", " ", "/")


def variantes_facture(facture: str) -> list[str]:
    """Les écritures plausibles d'un même numéro de facture.

    Toutes gardent la totalité des groupes de chiffres : « 2405-00409 » sans
    son préfixe est retenu, « 00409 » seul ne l'est pas — il ramènerait les
    factures de tous les autres débiteurs.
    """
    brut = (facture or "").strip()
    if not brut:
        return []

    # Les morceaux du numéro, quel que soit le séparateur d'origine.
    morceaux = [m for m in re.split(r"[-_./\s]+", brut) if m]
    if len(morceaux) < 2:
        return [brut]

    formes: list[str] = []

    def ajouter(forme: str) -> None:
        if forme and forme not in formes:
            formes.append(forme)

    ajouter(brut)
    for separateur in SEPARATEURS_FACTURE:
        ajouter(separateur.join(morceaux))
    ajouter("".join(morceaux))

    # Sans le préfixe alphabétique : « 2405-00409 » suffit à identifier la
    # facture, et c'est souvent ainsi qu'elle est citée dans un échange.
    if not morceaux[0].isdigit() and len(morceaux) > 2:
        sans_prefixe = morceaux[1:]
        for separateur in SEPARATEURS_FACTURE:
            ajouter(separateur.join(sans_prefixe))

    return formes


def _normaliser_date_lisible(valeur: str) -> str:
    """« 2024-03-01 » devient « 01/03/2024 ». Ce qui n'est pas une date est
    rendu tel quel : mieux vaut une valeur inattendue visible qu'effacée."""
    texte = str(valeur or "").strip()
    if not texte:
        return ""
    for format_ in FORMATS_DATE + ("%Y/%m/%d",):
        try:
            return datetime.strptime(texte[:10], format_).strftime("%d/%m/%Y")
        except ValueError:
            continue
    return texte


def _montant(valeur: str) -> float:
    """Lit un montant tel qu'il sort d'un tableau : « 2 500 € », « 1 280,50 ».

    Monday sépare les milliers par une espace insécable — fine ou non — et non
    par l'espace ordinaire. N'en retirer qu'une variante faisait échouer la
    lecture en silence, et tous les montants s'affichaient à zéro.
    """
    if isinstance(valeur, bool):
        return 0.0
    if isinstance(valeur, (int, float)):
        return float(valeur)
    texte = "".join(
        caractere for caractere in str(valeur or "")
        if not caractere.isspace()
    ).replace("\u20ac", "").replace("\u00a0", "")
    # Un montant peut arriver avec son séparateur de milliers en apostrophe
    # (« 2'500 ») ; la virgule décimale est traitée plus bas.
    texte = texte.replace("'", "").replace("\u2019", "")
    return _decimal(texte)


# Un export comptable écrit « €8.000,00 » : le point sépare les milliers et la
# virgule les décimales. Remplacer la virgule par un point sans retirer le
# premier donnait « 8.000.00 », que Python refuse — et le montant tombait à
# zéro sans un mot. Les deux conventions se distinguent au dernier séparateur
# rencontré : c'est lui qui porte les décimales.
_MILLIERS_POINTES = re.compile(r"-?\d{1,3}(?:\.\d{3})+")


def _decimal(texte: str) -> float:
    """Un nombre écrit à la française, à l'anglaise, ou mêlant les deux."""
    texte = (texte or "").strip()
    if not texte:
        return 0.0
    if "." in texte and "," in texte:
        if texte.rfind(",") > texte.rfind("."):
            texte = texte.replace(".", "").replace(",", ".")
        else:
            texte = texte.replace(",", "")
    elif "," in texte:
        texte = texte.replace(",", ".")
    elif _MILLIERS_POINTES.fullmatch(texte):
        # « 8.000 » : trois chiffres après chaque point et rien d'autre. Un
        # montant décimal ne s'écrit pas ainsi ; un séparateur de milliers,
        # toujours. Le doute subsiste sur « 1.500 », qui vaudrait 1,50 dans un
        # fichier anglais — mais ces fichiers-là écrivent « 1.50 ».
        texte = texte.replace(".", "")
    try:
        return float(texte)
    except ValueError:
        return 0.0


def _date_comparable(valeur: str):
    for format_ in FORMATS_DATE + ("%Y/%m/%d",):
        try:
            return datetime.strptime(valeur.strip()[:10], format_)
        except ValueError:
            continue
    return None


def regrouper_par_debiteur(
    dossiers: list[Dossier], signaler: Callable[[str], None] | None = None
) -> list[Dossier]:
    """Réunit les dossiers qui partagent une adresse mail.

    Un même débiteur porte souvent plusieurs factures. Traités séparément, ils
    produisent autant de répertoires au contenu identique — la recherche se
    faisant sur l'adresse, elle ramène les mêmes messages à chaque fois. Les
    regrouper donne un dossier unique, avec toutes les factures et la dette
    cumulée.

    Le regroupement se fait sur l'adresse, jamais sur le nom : deux
    homonymes sont deux débiteurs, alors qu'une adresse partagée désigne bien
    la même personne.
    """
    groupe_de: dict[str, int] = {}
    groupes: list[list[Dossier]] = []

    for dossier in dossiers:
        indices = {
            groupe_de[adresse.lower()]
            for adresse in dossier.emails
            if adresse.lower() in groupe_de
        }

        if not indices:
            groupes.append([dossier])
            cible = len(groupes) - 1
        else:
            cible = min(indices)
            groupes[cible].append(dossier)
            for autre in indices - {cible}:
                groupes[cible].extend(groupes[autre])
                groupes[autre] = []

        for adresse in dossier.emails:
            groupe_de[adresse.lower()] = cible
        for adresse, indice in groupe_de.items():
            if indice in indices:
                groupe_de[adresse] = cible

    resultat: list[Dossier] = []
    fusions: list[str] = []

    for groupe in groupes:
        if not groupe:
            continue
        if len(groupe) == 1:
            resultat.append(groupe[0])
            continue
        fusionne = _fusionner(groupe)
        resultat.append(fusionne)
        fusions.append(
            f"{fusionne.nom or fusionne.reference} : "
            f"{len(groupe)} factures réunies "
            f"({', '.join(sorted(d.reference for d in groupe))})"
        )

    if fusions and signaler:
        signaler(
            f"{len(fusions)} débiteur(s) portant plusieurs factures ont été "
            f"regroupés en un dossier unique :"
        )
        for ligne in fusions:
            signaler(f"    {ligne}")

    return resultat


def rendre_repertoires_uniques(
    dossiers: list[Dossier], signaler: Callable[[str], None] | None = None
) -> list[Dossier]:
    """Écarte les collisions de nom de répertoire entre plusieurs tableaux.

    Chaque tableau numérote ses lignes pour lui seul : deux tableaux réunis
    peuvent porter la même référence pour deux débiteurs différents, et le
    second écraserait silencieusement le premier.
    """
    vus: dict[str, int] = {}
    for dossier in dossiers:
        nom = dossier.nom_repertoire
        if nom not in vus:
            vus[nom] = 1
            continue

        origine = dossier.reference
        while dossier.nom_repertoire in vus:
            vus[nom] += 1
            dossier.reference = f"{origine}-{vus[nom]}"
        vus[dossier.nom_repertoire] = 1
        if signaler:
            signaler(
                f"⚠ référence « {origine} » présente dans plusieurs tableaux : "
                f"le second dossier est renommé « {dossier.reference} »"
            )
    return dossiers


def filtrer_par_colonne(
    dossiers: list[Dossier],
    colonne: str,
    valeur: str,
    signaler: Callable[[str], None] | None = None,
    groupes: str = "",
) -> list[Dossier]:
    """Ne retient que les lignes dont une colonne porte la valeur voulue.

    La comparaison est souple — sans accent, sans casse, par inclusion — parce
    qu'une étiquette Monday se lit « 🔴 Dossier à faire passer en contentieux »
    et qu'exiger l'égalité stricte ferait échouer le filtre sans rien dire.

    Une colonne introuvable est une erreur, jamais un filtre vide : renvoyer
    zéro dossier sur une faute de frappe passerait pour « rien à traiter ».
    """
    if not colonne.strip() or not valeur.strip():
        return dossiers

    cible = _normaliser_entete(colonne)
    voulues = [
        _normaliser_entete(morceau)
        for morceau in SEPARATEURS_MULTIVALEUR.split(valeur)
        if morceau.strip()
    ]

    connues = {nom for dossier in dossiers for nom in dossier.colonnes}
    if cible not in connues:
        apercu = ", ".join(sorted(connues)[:15])
        raise ErreurDossiers(
            f"Colonne « {colonne} » introuvable dans le tableau.\n"
            f"Colonnes disponibles : {apercu}\n"
            "Corrigez l'intitulé, ou videz le filtre pour traiter tout le tableau."
        )

    # Une facture est souvent qualifiée en la glissant dans le groupe
    # « Service contentieux », sans que la colonne d'étape en dise rien. Un
    # dossier retenu par son groupe l'est donc aussi, sans quoi la lecture par
    # groupe serait défaite juste après par ce filtre.
    motifs_groupe = [
        _normaliser_entete(morceau)
        for morceau in SEPARATEURS_MULTIVALEUR.split(groupes or "")
        if morceau.strip()
    ]

    def dans_un_groupe_voulu(dossier: Dossier) -> bool:
        groupe = _normaliser_entete(dossier.colonnes.get("monday groupe", ""))
        return bool(groupe) and any(motif in groupe for motif in motifs_groupe)

    retenus = [
        dossier
        for dossier in dossiers
        if dans_un_groupe_voulu(dossier) or any(
            attendue and attendue in _normaliser_entete(dossier.colonnes.get(cible, ""))
            for attendue in voulues
        )
    ]

    if signaler:
        signaler(
            f"Filtre « {colonne} » = « {valeur} » : {len(retenus)} dossier(s) "
            f"retenu(s) sur {len(dossiers)}."
        )

    if not retenus:
        vues = sorted({
            dossier.colonnes.get(cible, "").strip()
            for dossier in dossiers
            if dossier.colonnes.get(cible, "").strip()
        })
        raise ErreurDossiers(
            f"Aucune ligne avec « {colonne} » = « {valeur} ».\n"
            f"Valeurs présentes dans cette colonne : {', '.join(vues[:15]) or 'aucune'}\n"
            "Vérifiez l'orthographe, ou videz le filtre."
        )

    return retenus


def _liste(numeros: list[int]) -> str:
    return ", ".join(str(numero) for numero in numeros)


# Un export passé par un outil qui s'est trompé d'encodage arrive avec des
# « NumÃ©ro » et des « PayÃ©e » : de l'UTF-8 relu comme du Windows-1252. Les
# accents y sont récupérables sans perte en refaisant le trajet à l'envers.
# Sans cela, « NumÃ©ro » se normalise en « numaro » et la colonne n'est
# reconnue par rien — le fichier semble alors ne contenir aucune donnée utile.
_MOJIBAKE = ("Ã", "Â", "â€", "Ë†", "Å")


def _reparer_encodage(texte: str) -> str:
    if not any(marque in texte for marque in _MOJIBAKE):
        return texte
    try:
        repare = texte.encode("cp1252").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return texte
    # Le trajet inverse peut réussir sur un texte sain et le dégrader : on ne
    # retient la réparation que si elle fait disparaître les marques.
    return repare if not any(m in repare for m in _MOJIBAKE) else texte


def _texte_cellule(valeur) -> str:
    """Rend une cellule Excel sous forme de texte exploitable."""
    if valeur is None:
        return ""
    if isinstance(valeur, datetime):
        return valeur.strftime("%d/%m/%Y")
    if isinstance(valeur, float) and valeur.is_integer():
        return str(int(valeur))
    return _reparer_encodage(str(valeur).strip())


def _grille_xlsx(chemin: Path) -> list[tuple[int, list[str]]]:
    try:
        import openpyxl  # noqa: PLC0415
    except ImportError as exc:
        raise ErreurDossiers(
            "La lecture des fichiers Excel demande openpyxl. Lancez :\n"
            "    pip install -r requirements.txt\n"
            "Vous pouvez sinon enregistrer le tableau au format CSV."
        ) from exc

    try:
        classeur = openpyxl.load_workbook(chemin, data_only=True, read_only=True)
    except Exception as exc:  # noqa: BLE001 - openpyxl lève des types variés
        raise ErreurDossiers(f"Fichier Excel illisible ({chemin}) : {exc}") from exc

    # Un classeur peut comporter plusieurs onglets : on retient celui dont
    # l'en-tête expose le plus de colonnes exploitables.
    onglets = _onglets_xlsx(classeur)
    classeur.close()
    return onglets[0][1] if onglets else []


# Un onglet dont l'en-tête ne porte ni adresse ni numéro de facture n'apprend
# rien au rapprochement : le lire coûterait des minutes sur un classeur
# comptable sans rien y ajouter.
SCORE_MINIMAL_ONGLET = 2


def _onglets_xlsx(classeur) -> list[tuple[str, list[tuple[int, list[str]]]]]:
    """Les onglets exploitables du classeur, du mieux renseigné au moins bon."""
    lus: list[tuple[int, str, list[tuple[int, list[str]]]]] = []
    for feuille in classeur.worksheets:
        grille = [
            (numero, [_texte_cellule(cellule) for cellule in rangee])
            for numero, rangee in enumerate(feuille.iter_rows(values_only=True), start=1)
        ]
        _index, association = _trouver_entete(grille)
        score = _score_entete(association)
        if score > 0:
            lus.append((score, feuille.title, grille))
    lus.sort(key=lambda o: -o[0])
    return [(titre, grille) for score, titre, grille in lus]


def charger_onglets(chemin: Path) -> list[tuple[str, list[tuple[int, list[str]]]]]:
    """Tous les onglets exploitables d'un classeur, nommés.

    Un classeur comptable range la même créance sur plusieurs onglets : le
    numéro de facture d'un côté, celui de l'ancien outil de l'autre, l'adresse
    du client sur un troisième. N'en lire qu'un seul — fût-ce le mieux
    renseigné — laisse sur la table ce que les autres savent.
    """
    if chemin.suffix.lower() not in {".xlsx", ".xlsm", ".xltx"}:
        grille = charger_grille(chemin)
        return [(chemin.name, grille)] if grille else []

    try:
        import openpyxl  # noqa: PLC0415
    except ImportError as exc:
        raise ErreurDossiers(
            "La lecture des fichiers Excel demande openpyxl. Lancez :\n"
            "    pip install -r requirements.txt\n"
            "Vous pouvez sinon enregistrer le tableau au format CSV."
        ) from exc

    try:
        classeur = openpyxl.load_workbook(chemin, data_only=True, read_only=True)
    except Exception as exc:  # noqa: BLE001 - openpyxl lève des types variés
        raise ErreurDossiers(f"Fichier Excel illisible ({chemin}) : {exc}") from exc

    onglets = [
        (titre, grille) for titre, grille in _onglets_xlsx(classeur)
        if _score_entete(_trouver_entete(grille)[1]) >= SCORE_MINIMAL_ONGLET
    ]
    classeur.close()
    return onglets


def _grille_csv(chemin: Path) -> list[tuple[int, list[str]]]:
    texte = chemin.read_text(encoding="utf-8-sig")
    if not texte.strip():
        raise ErreurDossiers(f"Fichier des dossiers vide : {chemin}")

    meilleure: list[tuple[int, list[str]]] = []
    meilleur_score = -1

    for delimiteur in DELIMITEURS:
        try:
            lecteur = csv.reader(texte.splitlines(), delimiter=delimiteur)
            # `line_num` suit les lignes physiques, y compris celles que le
            # lecteur saute : c'est le seul numéro qui renvoie l'utilisateur
            # sur la bonne ligne de son tableur.
            grille = [
                (lecteur.line_num, [cellule.strip() for cellule in rangee])
                for rangee in lecteur
            ]
        except csv.Error:
            continue

        _index, association = _trouver_entete(grille)
        score = _score_entete(association)
        if score > meilleur_score:
            meilleur_score, meilleure = score, grille

    return meilleure


def charger_grille(chemin: Path) -> list[tuple[int, list[str]]]:
    if not chemin.exists():
        raise ErreurDossiers(f"Fichier des dossiers introuvable : {chemin}")
    if chemin.suffix.lower() in {".xlsx", ".xlsm", ".xltx"}:
        return _grille_xlsx(chemin)
    return _grille_csv(chemin)


def lire_dossiers(
    chemin: Path,
    ignorer_lignes_incompletes: bool = False,
    signaler: Callable[[str], None] | None = None,
) -> list[Dossier]:
    return dossiers_depuis_grille(
        charger_grille(chemin), str(chemin), ignorer_lignes_incompletes, signaler
    )


def dossiers_depuis_grille(
    grille: list[tuple[int, list[str]]],
    origine: str = "tableau",
    ignorer_lignes_incompletes: bool = False,
    signaler: Callable[[str], None] | None = None,
) -> list[Dossier]:
    """Construit les dossiers depuis un tableau déjà chargé.

    Séparé de la lecture du fichier : le même tableau peut venir d'un export
    Excel déposé à la main ou de l'API Monday, et il n'y a aucune raison d'en
    faire deux lectures différentes.
    """
    chemin = origine
    if not grille:
        raise ErreurDossiers(f"Tableau des dossiers vide : {chemin}")

    index_entete, association = _trouver_entete(grille)

    if not ({"email", "facture"} & set(association.values())):
        apercu = ", ".join(grille[max(index_entete, 0)][1][:12])
        raise ErreurDossiers(
            f"{chemin} : il faut au minimum une colonne « email » ou « facture ».\n"
            f"Ligne d'en-tête lue : {apercu[:200]}\n"
            "Renommez la colonne concernée en « email » ou « facture »."
        )

    if signaler:
        colonnes = grille[index_entete][1]
        detail = ", ".join(
            f"« {colonnes[position]} » → {champ}"
            for position, champ in sorted(association.items())
        )
        signaler(f"Colonnes reconnues : {detail}")

    # Un export Monday porte le nom du tableau au-dessus des intitulés.
    titre_tableau = next(
        (
            cellule.strip()
            for _numero, cellules in grille[:max(index_entete, 0)]
            for cellule in cellules
            if cellule.strip()
        ),
        "",
    )

    dossiers: list[Dossier] = []
    ignorees: list[int] = []
    illisibles: list[int] = []
    hors_sujet: list[int] = []
    references_vues: set[str] = set()

    for numero, cellules in grille[index_entete + 1:]:
        valeurs: dict[str, list[str]] = {champ: [] for champ in ALIAS_COLONNES}
        # Parcours par position : les valeurs suivent l'ordre des colonnes du
        # tableau, et non l'ordre de résolution des intitulés.
        for position, champ in sorted(association.items()):
            if position < len(cellules) and cellules[position].strip():
                valeurs[champ].append(cellules[position].strip())

        # Une ligne n'est un dossier que si elle désigne quelqu'un : sans
        # critère de recherche NI identité, c'est une ligne de total ou de
        # séparation de groupe — les totaux de Monday remplissent les colonnes
        # de montants et de dates, ce qui ne suffit pas à en faire un dossier.
        a_critere = bool(valeurs["email"] or valeurs["facture"])
        a_identite = bool(valeurs["reference"] or valeurs["nom"])

        if not a_critere and not a_identite:
            if any(cellule.strip() for cellule in cellules):
                hors_sujet.append(numero)
            continue

        def _premier(champ: str) -> str:
            return valeurs[champ][0] if valeurs[champ] else ""

        # Toutes les colonnes, y compris celles qui n'alimentent aucun champ :
        # le filtrage par étape du process porte sur une colonne que l'outil
        # n'a aucune raison de connaître autrement.
        entetes = grille[index_entete][1]
        brutes = {
            _normaliser_entete(entetes[position]): cellules[position].strip()
            for position in range(min(len(entetes), len(cellules)))
            if entetes[position].strip()
        }

        try:
            debut = _normaliser_date(_premier("date_debut"))
            fin = _normaliser_date(_premier("date_fin"))
        except ErreurDossiers:
            # Un tableur laisse traîner des « #VALUE! » et des dates cassées.
            # Une cellule illisible ne doit pas emporter les quinze mille
            # lignes qui suivent : la ligne est écartée, nommée, et la lecture
            # continue. Sans ce garde-fou, l'onglet le mieux renseigné d'un
            # classeur comptable était rejeté en entier sur une seule cellule.
            if not ignorer_lignes_incompletes:
                raise
            illisibles.append(numero)
            continue

        dossier = Dossier(
            reference=_premier("reference"),
            nom=_premier("nom"),
            emails=_decouper(valeurs["email"]),
            factures=_decouper(valeurs["facture"]),
            date_debut=debut,
            date_fin=fin,
            ligne=numero,
            montant_du=_premier("montant_du"),
            montant_total=_premier("montant_total"),
            # Normalisée dès la lecture : Monday date en ISO, un tableur en
            # français, et la suite ne doit pas avoir à connaître les deux.
            date_echeance=_normaliser_date_lisible(_premier("date_echeance")),
            # Normalisées comme l'échéance : Monday date en ISO, un tableur
            # en français, et « du 2023-07-04 au 2024-05-30 » dans une note
            # qui part chez un avocat ne se lit pas.
            formation_debut=_normaliser_date_lisible(_premier("formation_debut")),
            formation_fin=_normaliser_date_lisible(_premier("formation_fin")),
            statut=" · ".join(valeurs["statut"]),
            etape=_premier("etape"),
            montant_recu=_premier("montant_recu"),
            montant_prorata=_premier("montant_prorata"),
            adresse_postale=_premier("adresse_postale"),
            telephone=_premier("telephone"),
            commentaire=" · ".join(valeurs["commentaire"]),
            convention_signee=_premier("convention_signee"),
            diplome=_premier("diplome"),
            heures_theoriques=_premier("heures_theoriques"),
            heures_log=_premier("heures_log"),
            liens=[v for v in valeurs["liens"] if v.lower().startswith("http")],
            colonnes=brutes,
            origine_tableau=titre_tableau,
        )

        if not dossier.emails and not dossier.factures:
            # Ligne de groupe ou de sous-total d'un export Monday, ou vraie
            # ligne incomplète : par défaut on s'arrête plutôt que de produire
            # un dossier manquant qui passerait inaperçu.
            if ignorer_lignes_incompletes:
                ignorees.append(numero)
                continue
            raise ErreurDossiers(
                f"{chemin}, ligne {numero} : ni adresse mail ni numéro de facture "
                f"(contenu : « {(dossier.reference or dossier.nom)[:60]} »).\n"
                "Corrigez la ligne, ou relancez avec --ignorer-lignes-incompletes "
                "pour passer ce type de ligne."
            )

        if not dossier.reference:
            # À défaut de colonne dédiée, le numéro de facture est l'identifiant
            # naturel d'un dossier de recouvrement, et donne des répertoires
            # bien plus parlants qu'un D001.
            dossier.reference = (
                dossier.factures[0] if dossier.factures else f"D{len(dossiers) + 1:03d}"
            )

        # Deux dossiers de même référence écriraient dans le même répertoire.
        if dossier.nom_repertoire in references_vues:
            dossier.reference = f"{dossier.reference}-{numero}"
        references_vues.add(dossier.nom_repertoire)

        requete = dossier.requete_gmail()
        if len(requete) > LONGUEUR_MAX_REQUETE:
            if not ignorer_lignes_incompletes:
                raise ErreurDossiers(
                    f"{chemin}, ligne {numero} : requête trop longue "
                    f"({len(requete)} caractères). Répartissez les adresses ou "
                    "numéros de facture sur plusieurs lignes."
                )
            illisibles.append(numero)
            continue

        dossiers.append(dossier)

    # Jamais silencieux : les lignes écartées sont nommées une par une.
    if hors_sujet and signaler:
        signaler(
            f"{len(hors_sujet)} ligne(s) sans aucune colonne exploitable écartée(s) "
            f"— lignes de total ou de groupe : {_liste(hors_sujet)}"
        )
    if ignorees and signaler:
        signaler(
            f"⚠ {len(ignorees)} ligne(s) sans adresse ni facture ignorée(s) : "
            f"ligne(s) {_liste(ignorees)}"
        )
    if illisibles and signaler:
        signaler(
            f"⚠ {len(illisibles)} ligne(s) écartée(s) — date illisible ou "
            f"trop de critères sur une même ligne : ligne(s) {_liste(illisibles)}"
        )

    if not dossiers:
        raise ErreurDossiers(f"Aucun dossier exploitable dans {chemin}")

    return dossiers
