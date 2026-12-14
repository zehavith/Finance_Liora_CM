# Export des mails de recouvrement depuis Gmail

Outil en ligne de commande destiné au service recouvrement : à partir d'une
liste de dossiers (adresse mail de l'apprenante et/ou numéro de facture), il
constitue pour chacun un répertoire complet des échanges, prêt à transmettre
au contentieux.

L'accès à la boîte est **en lecture seule** : le script ne peut ni envoyer, ni
supprimer, ni modifier quoi que ce soit.

## Ce qui est produit

```
export/
├── 2024-118_marie-dupont/
│   ├── synthese.pdf                 note de synthèse du dossier
│   ├── index.csv                    chronologie numérotée des échanges
│   ├── mails/
│   │   ├── 001_2024-10-15_1022_recouvrement_facture-fa-2024-0153.eml
│   │   ├── 001_2024-10-15_1022_recouvrement_facture-fa-2024-0153.pdf
│   │   └── ...
│   ├── pieces-jointes/
│   │   └── 001_2024-10-15_1022_.../facture-fa-2024-0153.pdf
│   ├── factures/                    si le débiteur en doit plusieurs
│   │   ├── fa-2024-0153/            sous-dossier complet, transmissible seul
│   │   │   ├── synthese.pdf
│   │   │   ├── index.csv
│   │   │   ├── mails/
│   │   │   └── pieces-jointes/
│   │   └── fa-2024-0154/
│   └── adresses/                    sur option, si plusieurs adresses
│       ├── marie-dupont-exemple-fr/ même structure, vue par adresse
│       └── m-dupont-travail-fr/
├── 2024-119_sophie-bernard/
├── _recapitulatif.csv               une ligne par dossier
├── LISEZ-MOI.txt                    méthode d'extraction, à joindre au dossier
└── journal.log
```

Pour chaque message, deux fichiers portant le même nom :

- **`.eml`** — le message d'origine intégral, en-têtes techniques compris
  (horodatage serveur, chemin de remise, identifiants). C'est la version qui a
  la meilleure valeur probatoire ; un PDF n'est qu'une impression.
- **`.pdf`** — la version lisible et imprimable, avec un bandeau d'en-tête
  rappelant le dossier, le numéro de pièce, les parties, la date et le
  Message-ID.

Les fichiers sont numérotés dans l'ordre chronologique : `001`, `002`, `003`…
Ce numéro est le **numéro de pièce** repris dans `index.csv` et dans le
bandeau du PDF, ce qui permet de citer directement « pièce n° 3 ».

### La note de synthèse

`synthese.pdf` est la page de couverture du dossier, structurée comme un
dossier contentieux :

- un bandeau **Montant en contentieux**, repris du tableau de suivi ;
- **1. Résumé de la situation** — ce que les parties suivantes établissent, en
  quatre points chiffrés, puis l'échange **raconté** en quelques phrases, sans
  une seule date : « Liora a réclamé le paiement de la facture à plusieurs
  reprises. SAS EDEN a contesté le montant. Liora a adressé une mise en
  demeure. Depuis, SAS EDEN n'a plus répondu. » Le récit ne devine rien :
  chaque phrase vient d'un acte repéré — relance, contestation, mise en
  demeure, échéancier — et de qui l'a posé ;
- **2. Détail du dossier** — formation suivie, montant facturé et reste dû,
  ancienneté de l'échéance, statut, et la note interne du tableau reprise mot
  pour mot ;
- **3. Contrat signé et factures** — les pièces jointes trouvées dans les
  échanges, classées par nature (convention, facture, mise en demeure,
  échéancier), chacune renvoyant à son numéro de pièce ;
- **4. Preuve des actions engagées** — chiffres clés, constats et événements
  repérés ;
- **5. La conversation** — l'échange d'une traite, réplique par réplique, sans
  dates ni numéros de pièce. Rien n'y est reformulé : chaque tour est le propos
  du message, cité. Les dates figurent dans les événements de la partie 4 et
  dans l'annexe.

Les montants, dates de formation et statuts viennent du tableau Monday ; le
reste des seuls messages extraits.

Son contenu est **entièrement déduit des messages extraits**, jamais rédigé
librement. Chaque constat renvoie à un numéro de pièce vérifiable :

> *2 relance(s) ont été adressées à l'apprenante (pièces n° 4, n° 5), la
> dernière le 05/02/2025.*
> *Aucune contestation du montant ou de la prestation n'apparaît dans les
> échanges extraits.*

Les événements — envoi de facture, relance, mise en demeure, échéancier
évoqué, contestation, annonce de paiement, difficultés financières invoquées,
transmission au contentieux — sont repérés par correspondance de formulations
dans l'objet et le corps des messages. Les réponses automatiques (absence du
bureau, échec de remise) sont exclues du décompte des réponses de l'apprenante.

**Deux limites, énoncées aussi dans le PDF lui-même :**

- la détection repose sur des formulations courantes ; un message rédigé
  autrement peut ne pas être reconnu, et la liste des événements peut donc
  être incomplète ;
- ce n'est pas une analyse juridique. La note doit être relue avant
  transmission, en vérifiant les pièces citées.

Aucune donnée n'est envoyée à un service tiers pour produire cette note :
tout est calculé sur le poste. C'est un choix assumé — le contenu d'un dossier
contentieux n'a pas à transiter par un service externe, et un texte rédigé
automatiquement ne serait pas vérifiable pièce par pièce.

`--sans-synthese` désactive cette génération.

## Deux façons de s'en servir

**L'interface graphique** — double-cliquez sur **`Lancer.bat`** (ou lancez
`python interface.py`). Votre navigateur s'ouvre sur une page où vous
choisissez les boîtes et la destination, puis suivez la progression à l'écran.
Aucune commande à taper.

Depuis la version 168, l'application s'ouvre sur **la page aux huit onglets**
— la même que celle publiée dans Claude (voir plus bas, « La page aux huit
onglets »). L'écran d'origine, décrit dans le reste de ce document, reste
entier : il est à l'adresse `/classique`, et ses vues s'ouvrent dans la page.

L'écran d'origine comporte quatre onglets :

| Onglet | Rôle |
|---|---|
| **Tableau de bord** | page d'accueil : montants en contentieux, frais, issues, répartition par étape |
| **État des dossiers** | avancement de la procédure et frais engagés, saisis et conservés |
| **Documents** | les dossiers produits — ouvrir la note de synthèse ou le répertoire |
| **Export** | lancer une extraction, depuis un export Monday ou une recherche ponctuelle |

L'ordre suit l'usage : le tableau de bord se consulte tous les jours,
l'extraction se lance de loin en loin.

### La page aux huit onglets

Tableau de bord, Suivi, Dossiers, Pièces, Comptabilité, Mails, Synthèse,
Export : la nomenclature et les tuiles sont celles de la page publiée dans
Claude, pour que le service retrouve le même écran des deux côtés. C'est **un
seul fichier** (`page-contentieux.html`, sans aucune donnée) servi aux deux
endroits. Dans Claude il passe par des connecteurs ; ici l'application lui
répond elle-même (`page_locale.py`, `page-locale.js`).

| Ce que la page montre | D'où cela vient, dans l'application |
|---|---|
| Les dossiers, leurs étapes, leurs fichiers | Monday, relu en direct avec le jeton du poste |
| **Les mails** | **la recherche de l'application, inchangée** |
| Les notes de synthèse | celles de l'application, à son format |
| Le suivi (état, frais, note, contexte…) | `suivi-dossiers.json`, le fichier de l'application |
| Les soldes Pennylane, les relevés de compte | **Pennylane, lu en direct** avec le jeton du poste |
| Les conventions | Monday, où l'automatisation les dépose |

**La recherche des mails n'est pas celle de la page.** Dans Claude, la page
cherche elle-même dans la boîte du connecteur Gmail. Ici elle ne cherche rien :
aucune demande de recherche ni de lecture Gmail ne passe par elle (l'application
la refuserait, code `absent_ici`). L'onglet Mails montre ce que l'application a
retenu dans les dossiers qu'elle a constitués — nombre de messages, reçus,
mise en demeure, contestation, échéancier, jours sans échange — et « Messages »
liste chaque message avec la raison qui l'a fait retenir, lue dans `index.csv`.
« Chercher les mails » ouvre **l'écran d'export d'origine, tel quel**, dans
l'onglet (`/classique?incruste=vueExport`) : mêmes boîtes, mêmes options,
« Tester d'abord », « Lancer l'export ». Deux recherches aux règles différentes
dans le même outil auraient donné deux réponses à la même question.

De la même façon, l'onglet Dossiers ouvre l'écran « Documents » d'origine
(« Documents de l'application »), et l'onglet Synthèse liste les notes des
dossiers constitués : ouvrir, réécrire, ouvrir le répertoire. Au-dessus, la
synthèse du portefeuille s'écrit **par règle**, sans rédaction automatique :
les mêmes chiffres, en paragraphes courts, aucune phrase devinée.

**Le brouillon** est celui de l'application dès que le dossier est constitué
(PDF unique et archive, depuis l'adresse qui signe). Pour un dossier pas encore
constitué, la page propose un brouillon réduit — les PDF déposés dans Monday et
la fiche — et dit que les mails n'y sont pas. Rien n'est jamais envoyé.

**Pennylane se lit ici même** (`pennylane_local.py`). Le jeton se colle une
fois, dans l'onglet Comptabilité : l'application vérifie qu'il ouvre bien
Pennylane, puis le garde dans `pennylane-token.txt` — son propre fichier, comme
le jeton Monday. Dès lors les soldes se relisent seuls à chaque ouverture
(« Recouper avec Pennylane » le refait à la demande), et « Relevé de compte »
tire le relevé du grand livre. Ce relevé est **celui de l'automatisation** —
le même programme, `automatisation/releves.py` : il retrouve aussi le compte
d'une facture reprise de l'ancien outil de facturation, et nomme le fichier
« (a verifier) » quand le compte ne montre pas la facture elle-même. Rien n'est
jamais écrit dans Pennylane : la lecture ne sait faire que lire. Tant qu'aucun
jeton n'est enregistré, la page garde les valeurs du dernier relevé repris
(`donnees-page.json`, onglet Export, « Reprendre un relevé de la page Claude »).

**PandaDoc n'a pas de jeton sur le poste.** Les conventions arrivent par
Monday, où l'automatisation les dépose ; les fichiers de Monday — convention,
relevé de compte — sont relus en direct.

**La date de transmission se saisit dans l'onglet Suivi.** La vignette
« Transmis — date de transmission manquante » filtre les dossiers dont l'étape
dit qu'ils sont transmis mais dont Monday n'a pas la date ; chacun porte alors
un champ de date et un bouton. La date est écrite **dans Monday**, colonne
« Date transmission au service contentieux », puis relue aussitôt : la page
n'annonce que ce que Monday a gardé. Écrite là, elle vaut pour la page publiée
comme pour l'application, qui n'ont pas d'autre mémoire commune.

Ce qui ne change pas de main : les jetons Monday, Pennylane et Gmail restent dans
leurs fichiers et ne sont jamais renvoyés à la page ; la page ne modifie Monday
que pour cette date — une colonne par tableau, une forme de requête fixée au
caractère près, toute autre `mutation` est refusée avant de partir ; les réglages de
transmission saisis dans la page sont ceux de l'application, pas une copie.
`donnees-page.json` et `page-memoire.json` (ce que la page retient d'une
ouverture à l'autre, le navigateur ne pouvant pas le garder d'un port à
l'autre) sont des données du service : hors dépôt.

### L'onglet Export tient en deux boutons

Les boîtes mail et les options sont repliées derrière un volet ; le choix
de la source — export Monday, lecture directe, recherche ponctuelle — reste
visible. Restent visibles une phrase disant ce qui va tourner — les tableaux,
le groupe, les boîtes — et deux boutons :

| Bouton | |
|---|---|
| **Tester d'abord** | compte ce qui sera traité, sans rien écrire sur le disque |
| **Lancer l'export** | constitue les dossiers |

Deux boutons plutôt qu'une case « Simulation » à cocher puis à décocher : la
case se lisait de travers, et un export réel lancé en croyant simuler ne se
rattrape pas. La case existe toujours, dans les réglages, et suit le bouton
employé.

L'onglet s'ouvre directement sur le mode Monday quand des tableaux ont déjà
été choisis — c'est le cas courant, et l'onglet « fichier » laissait le bouton
grisé sans dire pourquoi.

### Une colonne miroir ne dit rien sans qu'on le lui demande

Sur le tableau des entreprises, `Entreprise`, `Email` et les montants sont des
**colonnes miroir** : elles reflètent un autre tableau. L'API ne renvoie alors
ni `text` ni `value` — la valeur n'existe que sous `display_value`, accessible
par fragment sur le type de la colonne :

```graphql
column_values {
  column { title } text value
  ... on MirrorValue { display_value }
  ... on FormulaValue { display_value }
  ... on BoardRelationValue { display_value }
  ... on DependencyValue { display_value }
}
```

Les seize dossiers de ce tableau arrivaient donc sans nom, sans adresse et
sans montant, alors que Monday les affiche à l'écran.

Si une version d'API ignorait l'un de ces types, la requête entière
échouerait : la lecture reprend alors sans les fragments — mieux vaut des
colonnes miroir vides qu'un tableau illisible.

### Une colonne « E-mail » ne range pas l'adresse où on croit

Une colonne typée de Monday — e-mail, lien, téléphone — stocke sa valeur dans
`value`, et garde `text` pour le **libellé d'affichage**. Quand personne n'a
saisi de libellé, `text` est vide : la colonne paraît vide alors que l'adresse
est là, visible à l'écran dans Monday. Vingt-deux dossiers sur cinquante-quatre
étaient dans ce cas.

La lecture d'une cellule essaie donc, dans l'ordre : le texte affiché, puis les
fichiers, puis `email`, `url`, `phone`, et les libellés imbriqués des colonnes
de statut.

### Retrouver l'adresse depuis le numéro de facture

L'adresse manque au tableau une fois sur trois. La chercher n'est donc pas une
option : les adresses du débiteur relevées dans les messages citant le numéro
de facture servent à relancer la recherche, **par défaut**. Cela ramène aussi
les échanges qui ne citent aucun numéro — la plupart des réponses.

Les adresses internes et les robots sont écartés, ainsi que toute adresse
ramenant plus de `--max-mails` messages. Chaque adresse retenue est annoncée au
journal, et figure au récapitulatif.

`--sans-decouverte-adresses` revient à l'ancien comportement.

La **requête Gmail est écrite au journal** pour chaque dossier. C'est la seule
chose qui explique un « aucun message trouvé » : sans elle, il n'y a rien à
diagnostiquer.

### Pendant un export, les chiffres montent

Un export réécrit le récapitulatif depuis le début : le compte des dossiers
repart de zéro et remonte au fil du traitement. Vu du tableau de bord, cela se
lit comme des dossiers qui disparaissent — quarante-cinq, puis trente.

Un bandeau le dit désormais tant que l'export tourne, et les chiffres se
complètent d'eux-mêmes à la fin, sans qu'il faille rouvrir la page.

### L'export ne vit pas dans la page

Il tourne dans l'outil. Fermer l'onglet, le recharger, ou laisser le navigateur
mettre la page en veille ne l'interrompt pas — chaque dossier terminé est écrit
sur le disque et ajouté au récapitulatif dans la foulée.

Ce qui s'arrêtait, c'était **l'affichage** : une page rechargée ne reprenait pas
le suivi, et l'écran muet donnait à croire que l'export s'était arrêté. La page
interroge désormais l'outil à son ouverture, et reprend le fil s'il travaille
encore.

Le journal à l'écran ne garde que les six cents dernières lignes : un export
d'une heure en écrit des milliers, et les conserver toutes finissait par rendre
la page poussive — ce qui, là encore, se lisait comme un arrêt. `journal.log`
garde tout.

### Tout effacer, en trois degrés séparés

Le bouton **Tout effacer…** de l'onglet *État des dossiers* pose trois
questions, dans cet ordre, parce que les trois choses ne se valent pas :

| Degré | Ce que ça coûte de se tromper |
|---|---|
| la **liste** des dossiers | rien : elle se reconstitue en relançant un export |
| les **fichiers** produits | une heure d'export |
| le **suivi** saisi à la main | tout : étapes, dates, frais et notes n'existent nulle part ailleurs |

Le suivi n'est jamais emporté par l'effacement des fichiers : il faut le
demander pour lui-même, et la question le dit franchement. Une quatrième
fenêtre récapitule ce qui va partir avant d'agir.

Côté serveur, la confirmation est portée dans la requête plutôt que déduite
d'un appel bien formé — une remise à zéro déclenchée par accident serait
irrattrapable.

### Compléter les dossiers depuis un fichier de suivi

Le tableau Monday ne porte pas tout : la convention, le diplôme et les heures
vivent souvent dans un classeur tenu à part. Le bouton **Compléter depuis un
fichier**, dans l'onglet *État des dossiers*, reprend ces colonnes sans rien
réexporter.

**Une seule fois.** Le fichier est conservé à côté de l'outil et réappliqué
après chaque export, sans quoi il faudrait le redéposer à chaque fois et il ne
servirait à personne. En déposer un autre remplace le premier — deux versions
du même suivi se contrediraient sans qu'on sache laquelle a parlé. C'est aussi
ainsi qu'on met le fichier à jour : le redéposer.

Le rapprochement se fait sur le **numéro de facture**, jamais sur le nom : deux
apprenantes peuvent être homonymes, deux factures non. Les tirets et les
espaces sont ignorés — `FACT2405 00409` retrouve `FACT-2405-00409` — et un
dossier groupé se retrouve par n'importe laquelle de ses factures.

Seules les valeurs renseignées sont écrites : une colonne vide dans le fichier
n'efface jamais ce qui est déjà là. Les lignes sans dossier correspondant sont
comptées et annoncées, plutôt qu'ignorées en silence — c'est souvent le signe
d'un fichier qui n'est pas le bon.

Les intitulés sont reconnus comme à l'export : `convention signé ?`,
`Diplome reçu ?`, `Nb d'heure Theorique`, `Heure de Log`, `Date d'échéance`, et
`Numero` pour la facture — cet intitulé étant tranché sur les valeurs, comme
`Name`, puisqu'il désigne ailleurs un rang ou un identifiant interne.

### Une facture émise sous un autre outil

Une même prestation a pu être facturée sous un outil précédent — Zoho, Sellsy —
avant la reprise. Le numéro d'alors est **le seul qui figure dans les échanges
de l'époque**, et chercher uniquement le numéro actuel manque tout ce pan du
dossier.

Les colonnes `Numero Zoho`, `Reference Zoho`, `Ancienne facture`,
`Numero Sellsy` et leurs variantes sont donc reconnues **en plus** de la
colonne de facture habituelle : les deux numéros sont cherchés, et les
échanges des deux époques se retrouvent dans le même dossier.

Si la colonne porte un autre intitulé chez vous, il suffit de l'ajouter à la
liste `ALIAS_COLONNES["facture"]` de `dossiers.py`.

### Verser une pièce, ou un message, dans un dossier

L'onglet *Documents* permet d'ajouter à un dossier ce que l'extraction n'a pas
pu ramener. Deux cas, distingués par l'extension du fichier :

**Une pièce** — relevé comptable, convention signée, diplôme, facture, mise en
demeure. Verser la convention ou le diplôme **renseigne la colonne
correspondante** de l'onglet *État des dossiers* : la pièce est au dossier, il
n'y a pas lieu de redemander si elle existe. Retirée, la réponse repart avec
elle — à moins qu'une autre pièce de même nature ne la porte encore.
Elle est rangée dans le sous-répertoire `pieces-ajoutees` et reprise dans la
note, sous sa nature, comme les pièces extraites des messages. La note ne
mentionne pas sa provenance : c'est un document qui se transmet, et le service
n'a pas à y commenter sa façon de constituer le dossier.

**Un message téléchargé** (`.eml`). Il reçoit le traitement des autres pièces :
`.eml` conservé, PDF imprimé, pièces jointes extraites, ligne ajoutée à
`index.csv`. C'est ce qui le rend citable au même titre. Il prend le **numéro
suivant**, même si sa date est antérieure : un numéro de pièce déjà attribué ne
change jamais de sens, une note ou un courrier pouvant déjà le citer. Un
message déjà présent au dossier est refusé plutôt que compté deux fois.

Dans les deux cas, **la note de synthèse est refaite aussitôt**, à partir de
l'index et des `.eml` conservés — aucun message n'est retéléchargé. Si elle ne
peut pas l'être, la pièce est rangée quand même et la note se refera au
prochain export.

### Ce que le tableau tait, le service le saisit

Trois colonnes de l'onglet *État des dossiers* se remplissent à la main :
**Échéance**, **Convention** et **Diplôme**. Elles l'emportent sur ce que
l'export a lu — le tableau se tait souvent, le service sait.

Vider une saisie **rend la main au tableau** : ce n'est pas répondre « non » à
sa place. Les trois états restent donc distincts de bout en bout, du fichier de
suivi jusqu'au décompte de solidité.

L'échéance saisie sert aussi au calcul du retard et aux tranches d'ancienneté.

### Les débiteurs entreprises, d'après l'annuaire public

`recherche-entreprises.api.gouv.fr` est le service ouvert de l'État qui sert
l'Annuaire des Entreprises. Gratuit, sans compte ni clé, il rend les données
publiques du répertoire Sirene : forme juridique, date de création, effectif —
et surtout **l'état administratif**.

Une société radiée ne paiera pas. C'est la première chose à savoir avant
d'engager des frais d'avocat, et le tableau de bord la signale nommément, avec
le montant en jeu et le lien vers la fiche publique.

Un tableau range les débiteurs en cours **par forme juridique** — combien de
SARL, de SAS, de SASU, pour quel montant, dont combien de cessées.

**Ce que ce n'est pas** : une note de solvabilité. Les comptes ne sont pas dans
ces données. Le score qui accompagne chaque dossier est un ordre de priorité,
dont chaque point est nommé — société cessée, créance de plus d'un an, aucun
salarié déclaré, montant élevé. Un score qu'on ne peut pas justifier ne sert à
rien.

**La consultation est automatique** : à l'ouverture de l'application pour les
débiteurs encore inconnus, et à la fin de chaque export pour les dossiers qui
viennent d'être créés. Un débiteur déjà interrogé sans résultat est mémorisé
comme tel — sans quoi il serait redemandé indéfiniment. Le bouton ne sert qu'à
reprendre la main si le service était injoignable.

Rien de tout cela n'est bloquant : une créance ne dépend pas d'un service
tiers, et un annuaire injoignable ne doit pas faire échouer un export d'une
heure. L'échec est signalé au journal, et la prochaine ouverture réessaiera.

**Ce qui n'est pas envoyé** : tout, sauf la raison sociale du débiteur. Ni
montant, ni facture, ni adresse. Les fiches obtenues sont conservées sur le
poste, et le service n'est réinterrogé que pour les débiteurs qu'il ne connaît
pas encore.

L'annuaire répond toujours quelque chose : une réponse dont le nom ne
correspond pas à celui du débiteur est **écartée**, une fiche fausse valant
moins que pas de fiche. Une correspondance obtenue sur un nom sans mention
commerciale — « JAADI PERFORM » — est retenue mais marquée à vérifier, et la
fiche publique est toujours citée en lien : c'est elle qui tranche.

### Ce qui rend un dossier défendable

Devant un tribunal, une convention signée et des heures effectivement suivies
établissent que la prestation a été fournie : c'est la première chose qu'on
oppose à « je n'ai rien reçu ». Quatre colonnes du tableau de suivi sont donc
reconnues et suivies partout :

| Colonne reconnue | Ce qu'elle sert |
|---|---|
| `convention signé ?` | la convention est-elle signée |
| `Diplome reçu ?` | le diplôme a-t-il été délivré |
| `Nb d'heure Theorique` | volume horaire prévu |
| `Heure de Log` | heures de connexion relevées |

Elles apparaissent à trois endroits : un groupe **Exécution de la formation**
dans la note de synthèse, trois colonnes dans l'onglet **Documents**, et un
bloc **Solidité des dossiers en cours** au tableau de bord.

`Commentaire contentieux` et `nv commentaires` rejoignent les commentaires
déjà repris dans la note.

**Trois états, jamais deux.** « oui », « signée le 12/03 », « x », « 1 »
valent vrai ; « non », « pas de convention », « 0 » valent faux ; tout le
reste — vide, « à vérifier », « en attente » — reste **non renseigné** et
s'affiche comme tel. Un tableau qui se tait ne dit pas que la convention
manque, et compter les silences avec les « non » ferait passer pour fragiles
des dossiers qui ne le sont pas.

L'assiduité est une **médiane**, calculée sur les seuls dossiers dont les deux
colonnes d'heures sont remplies.

### L'avancement, étape par étape et daté

Huit étapes, dans l'ordre où un dossier les traverse :

| Étape | |
|---|---|
| Non transmis | point de départ |
| En cours de transmission au service contentieux | |
| Transmis au service contentieux — dossier complet | |
| Transmis aux avocats | |
| Procédure via tribunaux en cours | |
| Clôturé via recouvrement | ✓ issue favorable, sans tribunal |
| Procédure via tribunaux clôturée — montant reçu | ⚖ issue favorable, au tribunal |
| Procédure via tribunaux clôturée — montant perdu | ✕ |

**Chaque changement d'étape est daté** au moment où il est saisi, et la date
reste modifiable : une étape se note souvent quelques jours après s'être
produite, et sans correction la durée de procédure serait fausse de toute la
latence de saisie. Le lien *Parcours* de chaque ligne ouvre le détail — toutes
les étapes, leurs dates, et la durée écoulée entre l'entrée au contentieux et
la clôture. Vider une date retire l'étape.

L'entrée au contentieux est le premier changement au-delà de « non transmis » :
c'est ce jour-là que le dossier quitte le recouvrement amiable.

Les cinq étapes en cours partagent une teinte, de la plus soutenue à la plus
claire — la couleur dit l'avancement, pas l'identité. Les trois issues portent
les couleurs d'état réservées ; ce vert et ce rouge étant indistinguables en
vision deutan, l'icône et le libellé les accompagnent toujours.

Tout est enregistré dans `suivi-dossiers.json`, **à côté de l'outil et non dans
l'export** : refaire une extraction n'efface pas l'avancement. Les états de la
version précédente sont repris automatiquement.

### Un dossier n'est pas une facture

L'application compte des **dossiers**. Un dossier groupe toutes les factures
d'un même débiteur : « SAS EDEN, trois factures » est **une** ligne et
**trois** créances. Le service, lui, compte en factures — c'est ce que porte
son tableau —, et lire « 53 dossiers » en croyant lire « 53 factures » fait
chercher une perte là où il n'y en a pas.

Quand les deux comptes diffèrent, les deux sont écrits : « 53 dossier(s) ·
58 facture(s) », au-dessus des listes comme sur la tuile *Dossiers suivis*.
S'ils sont égaux, un seul suffit.

Les deux portefeuilles, eux, **partitionnent** les dossiers : chacun est
d'entreprise ou en financement personnel, jamais les deux, jamais aucun. Leur
somme est donc toujours le total — 37 + 16 font 53, et c'est normal.

### Pourquoi les notes se refont à l'ouverture

Elles ne se refont **pas tous les jours**. Une note est réécrite dans deux cas
seulement, et le bandeau dit maintenant lequel :

| Cause | Ce qui se passe |
| --- | --- |
| **L'outil a changé de version** | toutes les notes d'un coup : chacune porte la version qui l'a écrite, et une note de la v150 dirait encore ce que la v150 disait — l'adresse pourrait y venir d'un RIB, la même facture y tenir sept lignes |
| **Le suivi de ce dossier a bougé** | celle-là seulement : échéance, convention, diplôme, contexte, note, étape — tout ce qui entre dans la note est daté, et l'outil compare les deux dates |

La première explique le bandeau vu à chaque nouvelle livraison. La seconde,
celui qui suit un « Compléter depuis Monday » ou un fichier de suivi déposé.
Ouvrir l'application le lendemain sans rien changer ne refait rien.

### Ce qui tourne le dit, et dit où il en est

Deux traitements durent : l'**export**, qui va chercher les messages dossier
par dossier, et la **remise à jour des notes**, qui réécrit les synthèses
qu'un changement d'échéance ou d'étape a laissées en retard. L'un comme
l'autre annonçaient « en cours » et rien de plus : on restait devant un écran
immobile sans savoir s'il restait dix secondes ou dix minutes — ni même si
quelque chose avançait.

Les deux portent désormais une **barre et un compte** : « 12 sur 37 · 32 % ».

- l'**export** le dit déjà dans son journal — `[12/53] FACT-2405-00409 — …` —
  et la page le relève de là, plutôt que d'inventer un second canal pour une
  information qui passe déjà ;
- la **remise à jour des notes** compte chaque note terminée, échec compris :
  une note qui résiste fait avancer l'attente autant qu'une autre, et une
  barre qui se fige laisse croire à un blocage.

La page **revient voir toute seule** pendant la remise à jour, sans qu'on
clique : sinon la barre ne bougerait qu'au prochain geste. Elle ne recule
jamais, et le bandeau s'efface quand il n'y a plus rien à refaire.

### Les indicateurs du tableau de bord

Neuf indicateurs : dossiers suivis, montant en contentieux, transmis au
contentieux, frais engagés, recouvré, perdu, déjà encaissé, taux de réussite
et durée médiane. Ce sont les tuiles de l'écran d'origine, et les lignes du
« Suivi de la procédure » dans la page aux huit onglets.

Le **coût du recouvrement**, les **dossiers en souffrance** et la part des
**possibles abandons** n'y figurent plus, à la demande du service (14/12/2026).
Les listes, elles, restent où elles étaient : les dossiers en souffrance et les
dossiers à trancher ont toujours leur bloc et leur export.

Dans la page aux huit onglets, les vignettes du haut sont trois — créance
totale, financement personnel, entreprise — et additionnent le **reste à
payer** de Monday (le montant facturé moins ce qui a été reçu), pas le total
facturé. Le rapprochement avec Pennylane n'a plus de vignette au tableau de
bord ni dans l'onglet Dossiers : il a son onglet, Comptabilité. L'onglet
Dossiers porte à la place **une vignette par étape** du process, qui compte
ses dossiers et les montre d'un clic.

Le bloc **« Montant en contentieux par étape »** est retiré du tableau de bord,
dans la page comme dans l'écran d'origine (14/12/2026). Les blocs « Avancement du portefeuille » et
« Dossiers en souffrance » le sont aussi, le même jour.

Sous les onglets, **une seule recherche** — numéro de facture, nom ou prénom,
sans tenir compte des accents ni des majuscules — vaut pour tous les onglets
sauf Export : chacun ne montre plus que les dossiers trouvés, et le tableau de
bord les liste avec un bouton « Voir le dossier ».

Dans l'onglet Pièces, le grand chiffre d'une vignette (« 4 / 12 ») compte ce
qui est acquis sur les dossiers qui exigent les pièces, et la ligne du dessous
**répartit ces mêmes dossiers** — « 4 confirmées · 6 (à vérifier) ·
2 sans fichier » — au lieu de donner un second compte qui semblait le
contredire. La vignette « Convention vérifiée dans PandaDoc » est retirée (14/12/2026) :
elle redisait « Convention signée », que l'automatisation remplit d'après
PandaDoc ; le contrôle PandaDoc de chaque dossier reste dans le tableau.

**Chaque vignette nomme sa source** (14/12/2026) — « Source : Monday »,
« Source : Pennylane », « Source : PandaDoc » — dans la page comme dans l'écran
d'origine. Le reste à payer des tableaux de bord est celui de Monday ; quand
Pennylane en dit un autre (un paiement que Monday n'a pas encore repris), les
deux chiffres diffèrent et c'est l'onglet Comptabilité qui montre l'écart.

Dans l'onglet Suivi, **« Dossiers transmis » compte tous les dossiers que
Monday dit transmis**, y compris ceux dont la date de transmission manque
(« dont 4 sans date ») : seuls les encaissements et prélèvements « depuis la
transmission » exigent la date. La vignette « Dette revenue » s'appelle
**« Prélèvements rejetés »** et vient après « Prélèvements tentés depuis ».

Dans l'onglet Comptabilité, les quatre vignettes filtrent le tableau **sur
place** : « Introuvables » y liste ses factures (reste à payer de Monday,
« introuvable » côté Pennylane) au lieu d'envoyer vers l'onglet Dossiers.

Chaque dossier porte la mention **« Dossier complet »** (en vert) ou
**« Dossier à compléter »**, avec ce qui manque : coordonnées, pièces exigées,
et dans l'application le relevé des mails et la note de synthèse à jour. Le
filtre « Dossiers complets / à compléter » de l'onglet Dossiers et la portée
« Les dossiers à compléter » de la synthèse suivent la même règle. **Par principe, un dossier transmis est complet** :
seuls les dossiers à transmettre peuvent être « à compléter ». Trois vignettes en
tête de l'onglet Dossiers — à transmettre complets, à transmettre à compléter,
transmis — les comptent et, d'un clic, les montrent. Dans
l'onglet Synthèse, le menu de portée filtre aussi la liste des notes.

Deux précisions de méthode, parce qu'elles changent la lecture :

- le **taux de réussite** ne porte que sur les dossiers clôturés ; le calculer
  sur l'ensemble ferait passer pour des échecs ceux qui sont simplement encore
  en cours ;
- la durée est une **médiane**, non une moyenne : un dossier bloqué deux ans en
  attente d'audience rendrait la moyenne inutilisable.

### L'ancienneté des créances

Un graphique donne le **montant encore dû par tranche d'ancienneté**, comptée
depuis l'échéance de la facture : moins de 3 mois, 3 à 6 mois, 6 mois à 1 an,
1 à 2 ans, plus de 2 ans.

Les dossiers clôturés en sont exclus — une créance recouvrée n'a plus
d'ancienneté, et la compter gonflerait les tranches les plus vieilles de tout
ce qui a justement été réglé. Une échéance absente du tableau a sa **propre
ligne** plutôt que d'être fondue dans la tranche la plus récente.

La rampe est orange, non bleue : les étapes du process occupent déjà une rampe
bleue, et deux échelles de même teinte sur un même écran se confondraient.
Du plus sombre au plus clair — c'est la créance la plus ancienne qui doit
ressortir.

#### L'échéance calculée depuis la facture

**L'échéance ne figure pas sur la facture.** Une facture Liora porte « Délai de
règlement : À réception de facture », quel que soit le cas — s'y fier daterait
tous les retards du même jour. Elle se calcule, et pas de la même façon selon
le financement.

Quinze types de financement, mais **cinq règles** : toutes se ramènent à une
date de départ et un délai.

| Règle | Échéance | Financements |
|---|---|---|
| `facture30` | date de facture + 30 j | BTC-Entreprise, Corporate Alternance |
| `debut-formation` | début de formation | financement personnel, BTC-Perso, Perso-Alternance |
| `fin-formation-30` | fin de formation + 30 j | B2B, Alternance, État, OPCO |
| `fin-formation-45` | fin de formation + 45 j | CPF |
| `fin-formation-60` | fin de formation + 60 j | Transition pro, Région, AIF, POEI, Agefiph, Interco, DST Allemagne |

Les trois dates de départ figurent sur la facture — « En date du », « Début de
formation », « Fin de formation » — ou dans les colonnes du tableau, qui sont
alors lues directement. `--delai-paiement` force un délai, quelle que soit la
règle retenue.

**Une exception non automatisée** : en BTC-Entreprise, une facture *modifiée*
suit « début de formation + 30 j ». Rien dans le PDF ne dit qu'une facture a
été modifiée ; ces dossiers sont à corriger à la main, ou à renseigner dans la
colonne d'échéance du tableau, qui prime toujours.

La règle applicable **se choisit par tableau**, dans la liste des tableaux
Monday : elle est proposée d'après le nom du tableau — « Entreprise » d'un côté,
« Financement » de l'autre — mais reste affichée et modifiable. Un tableau
renommé ne doit pas changer les échéances en silence.

L'échéance saisie au tableau prime toujours sur le calcul, et le début de
formation renseigné au tableau évite d'ouvrir la facture. La colonne
`source_echeance` de `_recapitulatif.csv` dit d'où vient chaque date :
« tableau de suivi », « début de formation », « date de facture (…) + 30 jours ».

Trois précautions dans la lecture du PDF :

- **une date n'est retenue que si elle est étiquetée.** Une facture Liora porte
  « Dates de service : 06/06/2022 - 13/06/2022 » ; un intitulé trop large y
  lirait le début de la prestation en croyant lire la facture ;
- une date qui n'existe pas au calendrier est **écartée**, jamais rattrapée ;
- à défaut de toute date calculable, la **limite imprimée** sur la facture sert
  de dernier recours — et c'est dit.

Les conventions de formation sont exclues de cette lecture : elles portent des
dates, mais aucune échéance de paiement.

Une facture **scannée** ne rend aucun texte. C'est dit à l'écran, pas deviné —
l'échéance reste alors à saisir dans Monday. `pypdf` améliore l'extraction s'il
est installé ; sans lui, un lecteur interne suffit pour une facture produite
par un logiciel de facturation. `--sans-echeance-facture` désactive la lecture.

### Les dossiers à trancher

**Cliquez n'importe quelle ligne** des tableaux du tableau de bord : le
détail s'ouvre en dessous, sous le tableau que vous venez de cliquer. Les
quatre s'ouvrent de la même façon —

| Tableau | Ce qu'une ligne y désigne |
| --- | --- |
| *Montant en contentieux par étape* | un état : non transmis, avocats, tribunal… |
| *Montant encore dû, par ancienneté de la créance* | une tranche d'âge : 6 mois à 1 an, plus de 2 ans… |
| *Entreprise et financement personnel* | un portefeuille |
| *Débiteurs entreprises, par forme juridique* | une forme : SAS, SARL, non identifiée… |

Le panneau dit la même chose à chaque fois —

- **combien de dossiers**, combien déjà transmis ;
- **le montant dû**, le montant moyen, ce qui a été encaissé, les frais ;
- **par portefeuille** : entreprise et financement personnel, séparés ;
- **par étape** : où en sont ces dossiers — la première question devant une
  tranche d'ancienneté ou un portefeuille ;
- **ce qui manque pour agir** : sans adresse postale, adresse à compléter,
  sans téléphone, sans convention signée, sans note de synthèse ;
- **les dossiers eux-mêmes**, du plus lourd au plus léger, avec leur adresse
  et leur téléphone — **saisissables à la main** : le tableau de suivi ne les
  porte pas toujours, et ce qu'on retrouve par un appel doit tenir. Ce qui est
  saisi l'emporte, et le prochain export ne l'efface pas.

Les deux sections que le tableau cliqué dirait déjà sont omises : ouvrir le
détail d'un portefeuille pour y relire « par portefeuille » n'apprendrait
rien.

De là, **Exporter ce tableau**, et — sur un état — **Ouvrir ces dossiers dans
la liste** pour agir dessus. Un second clic sur la même ligne referme le
panneau, comme le bouton **Fermer**. Il n'y a jamais qu'un panneau ouvert : il
se déplace sous le tableau qu'on interroge, et il survit au réaffichage —
corriger une étape ne referme pas ce qu'on était en train de lire.

Un tableau de bord ne sert que si l'on peut lui demander « lesquels ? ».

Le même bouton **Exporter ce tableau** figure au-dessus de *État des
dossiers* : il écrit ce que la liste montre, **telle qu'elle est filtrée**.
Le nom du fichier reprend le filtre — `liste-possible-abandon-de-la-creance.csv`
se retrouve dans un répertoire, `liste.csv` non.

Deux boutons, dans l'onglet **État des dossiers** sous la barre de recherche
— c'est en regardant la liste qu'on se dit « sors-moi tous ceux sous trois
mille », pas en regardant un graphique :

| Bouton | Fichier écrit | Ce qu'il retient |
| --- | --- | --- |
| **Exporter les dossiers de moins de `3000` €** | `dossiers-petits-montants.csv` | tous les dossiers en cours sous le seuil |
| **Exporter tous les dossiers à trancher** | `dossiers-a-trancher.csv` | les deux motifs à la fois |

Le **seuil est au milieu de la phrase** : `3 000 €` est l'usage — en dessous,
les frais de recouvrement approchent la créance — mais il se change sur place,
une réunion se tenant parfois à 1 500 €.

La liste complète retient donc :

- les dossiers en **possible abandon de la créance** ;
- ceux dont le **montant est inférieur au seuil**.

Les deux listes sont **écrites séparément** : mêler les petits montants aux
possibles abandons obligeait à retrier le tableau à la main, ce qu'on venait
justement d'éviter.

Un dossier clos n'y figure pas : la décision a été prise. Un montant non
renseigné non plus — ce n'est pas zéro, et zéro n'est pas un petit montant.

Les trois exports de l'onglet — *Exporter ce tableau*, et les deux listes
ci-dessus — portent **les mêmes colonnes**, construites au même endroit pour
qu'elles ne puissent pas diverger :

- de quoi **joindre** le débiteur : nom de l'apprenant ou de l'entreprise,
  adresse postale, adresse mail, téléphone ;
- ce qui **situe** la créance : montant, échéance, jours de retard, état,
  portefeuille, durée de la procédure ;
- ce qui dit si le dossier est **défendable** : convention signée, diplôme,
  frais engagés ;
- ce que **vous** avez écrit : la **note** et le **contexte** — « Perdu / Ne
  répond pas au téléphone » ne se retrouve nulle part ailleurs, et exporter
  la liste sans eux obligeait à rouvrir l'application dossier par dossier ;
- et **le motif** de sa présence dans la liste.

Un point-virgule dans une note ne casse pas le tableau, bien qu'il soit le
séparateur : la valeur est échappée. Le plus lourd
en premier — c'est par là qu'on commence une réunion. Une adresse tronquée
est marquée *« à compléter »*, et le compte des dossiers sans adresse ni
téléphone est annoncé à l'écran.

Le téléphone vient du tableau de suivi : une colonne « Téléphone »,
« Portable », « Numéro de téléphone »… est reconnue automatiquement.

**Sans réexporter, et sans déposer de fichier** : **Compléter depuis
Monday** relit le tableau choisi et complète les dossiers déjà constitués —
téléphone, adresse, échéance, convention, heures, montants. Aucun message
n'est retéléchargé : c'est ce qui distingue ce geste d'un réexport, et ce qui
le rend utilisable à tout moment.

Deux façons de le lancer :

- **le bouton**, au-dessus de la liste : tous les dossiers d'un coup ;
- **le lien sur la ligne d'un dossier** — dans *Documents* comme dans le
  détail ouvert : celui-là seulement, sans relancer les cinquante autres.

*Compléter depuis un fichier* fait la même chose à partir d'un export déposé,
pour les tableaux qu'on ne lit pas en direct. Et ce qui manque encore se
saisit à la main dans le détail ouvert.

La règle de priorité, du plus fort au plus faible : **ce qui est saisi à la
main**, puis le fichier ou le tableau, puis l'export. Une correction ne se
fait jamais écraser.

### Les dossiers en souffrance

Les dossiers **transmis, non clôturés, et sans changement d'étape depuis plus
de 60 jours**, du plus ancien au plus récent, avec leur montant et leur étape.

Les dossiers jamais transmis n'y figurent pas : ils ne dorment pas, ils n'ont
pas commencé, et les mêler ferait perdre de vue les vrais dossiers en
souffrance. Ils sont comptés à part.

La liste montre les douze plus anciens et **annonce combien d'autres suivent** :
un tableau tronqué sans le dire ferait croire que le reste va bien.

### La courbe d'avancement

Le tableau de bord porte une **aire empilée** : à la fin de chaque mois,
combien de dossiers à chaque étape. C'est la lecture qui répond à « où en
sommes-nous globalement » — un simple décompte des étapes atteintes montrerait
une progression même là où tout stagne.

Les deux clôtures favorables y forment une seule bande : elles portent la même
couleur d'état, et deux bandes vertes voisines se liraient comme une seule. Le
détail reste au tableau des dossiers, et dans la tuile *Recouvré* qui indique
combien de dossiers se sont réglés sans tribunal.

Un dossier n'apparaît qu'à partir du mois de sa première étape datée : le
faire figurer avant reviendrait à inventer un portefeuille qui n'existait pas
encore.

### Plusieurs factures pour un même débiteur

Par défaut, les factures **partageant une adresse mail** sont réunies en un
dossier unique, avec la dette cumulée, toutes les factures et l'échéance la
plus ancienne. Sans cela, elles produiraient autant de répertoires au contenu
identique : la recherche se faisant sur l'adresse, elle ramène les mêmes
messages à chaque facture.

Le regroupement s'annonce à l'écran, débiteur par débiteur, avec les
références réunies. Il se fait sur l'adresse et jamais sur le nom : deux
homonymes sont deux débiteurs, une adresse partagée désigne la même personne.

#### Un dossier qui mène à un sous-dossier par facture

Le dossier du débiteur reste l'ensemble — c'est lui qui porte la dette
cumulée, l'état d'avancement et les frais engagés. Il contient en plus un
sous-répertoire **`factures/`**, avec un sous-dossier par facture en retard :

| Le message… | va dans… |
|---|---|
| nomme `FA-2024-0153` | le seul sous-dossier `fa-2024-0153` |
| nomme les deux factures | les deux sous-dossiers |
| n'en nomme aucune (relance générale, réponse de l'apprenante) | **tous** les sous-dossiers, car il vaut pour toute la dette |

Chaque sous-dossier est **autonome** : sa propre note de synthèse, sa
chronologie, ses messages, ses pièces jointes et, s'il y a un jeton Monday, sa
propre facture PDF et sa convention. Il peut donc partir seul chez l'avocat,
sur une clé ou dans une archive, sans rien perdre.

Les numéros de pièce ne sont **pas** renumérotés : « pièce n° 7 » désigne le
même message dans le dossier du débiteur et dans chacun de ses sous-dossiers,
et la note de couverture du dossier récapitule la répartition. La colonne
`factures_concernees` de `index.csv` indique, message par message, ce qui a
été retenu.

Un numéro n'est reconnu que s'il est isolé dans le texte : une facture « 118 »
n'est jamais reconnue dans « 1180 » ni à l'intérieur d'un numéro plus long.

Un débiteur ne devant qu'une facture ne reçoit pas de `factures/` : le
découpage n'ajouterait qu'un niveau de répertoire. Pour le désactiver
entièrement, décochez *Un sous-dossier par facture*, ou passez
`--sans-sous-dossiers`.

#### Le même découpage, par adresse mail

Quand les échanges d'un même débiteur passent par plusieurs adresses —
personnelle et professionnelle, apprenante et employeur — la case *Un
sous-dossier par adresse mail* (ou `--sous-dossiers-par-adresse`) produit un
sous-répertoire `adresses/`, bâti sur le même principe :

| Le message… | va dans… |
|---|---|
| a `marie.dupont@exemple.fr` en en-tête | la vue de cette adresse |
| a les deux adresses en en-tête | les deux vues |
| n'a aucune adresse du dossier en en-tête (échange interne remonté par le numéro de facture) | **toutes** les vues |

Le rattachement se fait sur les **en-têtes** du message — expéditeur,
destinataires, copies — et non sur son corps : une adresse recopiée dans un
message transféré ne fait pas de son titulaire une partie à l'échange.

Deux différences avec le découpage par facture : cette vue est **optionnelle**
(décochée par défaut, la plupart des dossiers portant une adresse de contact
et une adresse de prélèvement sans que cela mérite deux répertoires), et les
**montants n'y sont pas répartis** — une adresse ne porte pas une part de la
dette, c'est la même dette vue par un autre canal.

Les deux découpages sont indépendants : un débiteur qui doit deux factures et
écrit depuis deux adresses obtient `factures/` **et** `adresses/`, deux
lectures du même dossier.

### Compléter un dossier au lieu de le refaire

Un dossier vit : l'apprenante répond, une relance part, une mise en demeure
est envoyée. Trois façons de relancer l'outil sur un export existant :

| | Ce qui se passe |
|---|---|
| *(rien de coché)* | tout est refait de zéro, les numéros de pièce sont réattribués |
| **Reprendre** | les dossiers déjà exportés sont passés sans être regardés |
| **Compléter les dossiers déjà exportés** | les messages déjà présents sont conservés tels quels, les nouveaux ajoutés à la suite |

En mode *Compléter*, un message déjà au dossier est reconnu à son
**Message-ID** — l'identifiant que lui donne le serveur d'envoi, stable d'une
boîte et d'une extraction à l'autre. Ni son `.eml`, ni son PDF, ni ses pièces
jointes ne sont réécrits, et son numéro de pièce ne change pas : une note déjà
transmise citant « pièce n° 7 » reste exacte.

Les nouvelles pièces prennent les numéros suivants, **même si elles sont plus
anciennes**. `index.csv` reste trié par date, les numéros n'y sont donc plus
forcément croissants — c'est assumé : un dossier contentieux numérote ses
pièces dans l'ordre où elles y sont versées, pas dans celui des faits.

La note de synthèse, elle, est refaite entièrement à chaque mise à jour :
constats, événements et chronologie tiennent compte des nouvelles pièces. Les
textes des anciennes sont relus dans les `.eml` conservés, sans retélécharger
quoi que ce soit.

Un dossier sans rien de nouveau est laissé intact, à l'octet près, et signalé
« à jour ». Et si la recherche ne ramène plus rien alors que le dossier est
constitué — boîte purgée, requête modifiée —, il est **conservé** : réécrire
un index vide effacerait un dossier complet.

*Reprendre* et *Compléter* ensemble n'ont pas de sens : reprendre passe les
dossiers avant de les regarder, donc rien n'est complété. L'outil le signale
plutôt que de laisser croire à une mise à jour.

### Transmettre un dossier par mail

Un dossier est un répertoire : cela ne s'attache pas à un courriel. Deux
boutons y répondent, dans l'onglet **Documents**.

**« Préparer pour envoi »** produit, pour chaque dossier retenu (tous, ou
seulement ceux qui sont cochés), deux fichiers dans `pour-envoi` :

| Fichier | Ce qu'il porte |
|---|---|
| `<dossier>.pdf` | la note de synthèse, les pièces clés, les échanges dans l'ordre de leurs numéros de pièce, **puis tout le reste du dossier** — un seul document, paginé, imprimable |
| `<dossier>.zip` | tout le dossier, y compris ce qu'un PDF ne peut pas contenir : les `.eml` d'origine, les tableurs, les images |

**Le PDF ne laisse rien de côté.** Une pièce jointe que le classement ne
reconnaît pas — un bon de commande, un devis non signé, un relevé d'heures —
n'entrait ni dans les pièces clés, qui ne retiennent que six natures, ni
parmi les messages, qui n'ont chacun que leur propre page : elle manquait au
dossier transmis, et rien ne le disait. Tous les PDF du répertoire y sont
désormais, après les pièces classées.

Une pièce et sa copie ne partent pas en double : les pièces clés sont des
copies, et c'est le **contenu** qui les rapproche, non le chemin.

Ce qu'un PDF ne peut pas porter — un relevé en tableur, un document Word —
est **nommé à l'écran** : la pièce est dans l'archive, et
il faut le savoir avant de transmettre, pas après.

Ce que l'archive **ne reprend pas** : `mails-hors-dossier`. L'y remettre
reviendrait à transmettre les échanges d'autres personnes, qu'on vient
justement de retirer. Le poids est annoncé, et un dépassement de 20 Mo
signalé — c'est la première question quand on attache.

**« Préparer le mail »**, sur la ligne d'un dossier, ouvre une fenêtre de
rédaction déjà remplie — destinataire, objet, corps —, et le répertoire à
côté. L'objet suit toujours la même forme :

> Transmission du dossier de SAS EDEN - FACT-2405-00409

**Rien n'est envoyé** : adresser un courriel à un tiers est un geste qui
appartient à celle qui le signe.

| Messagerie | Ce qui se passe |
|---|---|
| **Gmail** (par défaut) | un **vrai brouillon** est écrit dans votre Gmail, **pièces jointes comprises** ; l'onglet des brouillons s'ouvre, vous relisez, vous envoyez |
| **Outlook** | le brouillon s'ouvre dans Outlook, pièces jointes comprises (demande `pywin32`, Windows) |

**Deux pièces jointes, pour deux gestes.** Le destinataire choisit selon ce
qu'il veut faire — lire, ou classer :

| Pièce jointe | Ce qu'elle sert |
| --- | --- |
| `<dossier>.pdf` | **se lit d'une traite**, sans rien décompresser : la note de synthèse ouvre, les pièces suivent, puis les échanges, chaque constat renvoyant à un numéro de pièce. C'est la forme qu'on annote, qu'on imprime, qu'on porte en réunion |
| `<dossier>.zip` | **le dossier lui-même** : ouvert d'un double-clic, il donne l'arborescence — les pièces clés rangées par nature, les messages et leurs pièces jointes, la table des pièces. C'est la forme qu'on classe, et la seule qu'un mail puisse porter comme un vrai dossier |

L'archive portant tout, **rien n'est joint séparément à côté d'elle**.

Les pièces du dossier sont presque toujours des **PDF** — la convention, la
facture, la feuille d'émargement (`Prénom_NOM_02_09_2024_31_12_2025_….pdf`) en
sont — et elles entrent dans le PDF unique telles quelles. Un document
**scanné et envoyé en image** au fil d'un échange devient une page, au lieu de
n'exister que dans l'archive ; la conversion passe par le moteur PDF déjà
utilisé pour les messages, rien de plus à installer.

Seules les **pièces choisies** sont converties — celles de `pieces-cles`, des
documents du tableau et des pièces versées à la main —, plus toute image de
plus de 40 Ko trouvée ailleurs. En dessous, c'est un **logo de signature** :
il y en a un par message, et les convertir tous lançait le moteur PDF vingt
fois pour un dossier de vingt messages — le brouillon n'arrivait plus.

**Les messages restés en page HTML sont repris.** Sans moteur PDF au moment de
l'export, un message est conservé en `.html` : le dossier est complet sur le
disque, mais le PDF unique ne pouvait pas le porter. Il ne réunissait alors
que la note et les pièces — un dossier de vingt-deux échanges tenait en trois
pages, et paraissait vide de ce qui fait sa force. Si le poste a un moteur
aujourd'hui, ces pages deviennent des pages du PDF : **l'export d'hier est
réparé sans qu'on le refasse**, et les messages ne sont plus annoncés
manquants.

L'archive ne porte pas les **rouages de l'outil** — `synthese.version`,
`journal.log`. La table des pièces, `index.csv`, y reste : elle se lit.

Si une pièce ne peut pas être jointe — un PDF ouvert dans Acrobat, un fichier
verrouillé —, elle est **écartée seule** et nommée : le reste part quand même.
Si rien n'a pu être joint, l'écran le dit **en premier** ; transmettre un
dossier sans le dossier est pire que ne rien transmettre.

Au-delà de ce qu'un message peut peser — environ 25 Mo —, le PDF passe
d'abord, c'est lui qu'on relit, et l'archive écartée est nommée avec le
répertoire d'où la glisser. Sans moteur PDF sur le poste, l'archive part
seule.

Le réglage **Messagerie** choisit lequel.

#### L'autorisation d'écrire un brouillon

Écrire dans Gmail demande plus que lire. À la **première** utilisation de
« Préparer le mail », une fenêtre Google s'ouvre : autorisez-la avec
l'adresse qui signe vos transmissions. Une fois, puis c'est fait.

Deux précisions qui comptent :

- **Les boîtes de l'export ne sont pas touchées.** `billing@` et
  `recouvrement@` gardent leur autorisation en **lecture seule**, dans leurs
  propres jetons. Seule l'adresse d'expédition reçoit la portée d'écriture,
  dans un fichier de jeton à part.
- **Google ne propose pas de portée « brouillon seulement »** : celle
  demandée couvre aussi l'envoi. L'application **n'appelle jamais `send`** —
  une vérification automatique l'interdit dans le code — mais le jeton, lui,
  le permettrait. C'est dit plutôt que tu.

Si l'autorisation échoue ou est refusée, la fenêtre de rédaction Gmail
s'ouvre quand même, remplie, et le répertoire avec : la pièce jointe reste à
glisser, et l'application le dit.

Trois adresses se règlent dans **Boîtes mail et options** :

- **Envoyer depuis** — le compte Outlook qui signe. Laissé vide, c'est le
  compte par défaut d'Outlook, qui avec plusieurs boîtes ouvertes n'est pas
  toujours la vôtre. Si le compte demandé n'est pas ouvert dans Outlook,
  l'application le dit plutôt que de laisser partir le courrier d'ailleurs.
- **Responsable des dossiers entreprise** et **Responsable des dossiers
  financement personnel** — le destinataire est choisi selon le portefeuille
  du dossier.

Sans Outlook pilotable (`pywin32` absent, autre système), le brouillon de la
messagerie par défaut s'ouvre et le répertoire avec : la pièce jointe reste à
glisser, et l'application le dit.

### Les pièces qui font le dossier, réunies à part

Chaque dossier porte un sous-répertoire **`pieces-cles`** où sont rassemblées
les cinq pièces qu'on cherche en premier :

```
pieces-cles/
├── 1-convention-devis-signe/
├── 2-facture/
├── 3-feuille-emargement/
├── 4-releve-bancaire/
├── 5-diplome/
└── 6-progress-report/
```

Ce sont des **copies** : l'original reste à sa place, sous son numéro de
pièce, et c'est lui qui fait foi. Elles gardent leur nom d'origine, viennent
aussi bien des pièces jointes des messages que des documents du tableau, et le
même document joint à sept relances n'y figure qu'une fois. Un répertoire vide
n'est pas créé : s'il n'y a pas de diplôme au dossier, il n'y a pas de dossier
`5-diplome`.

Le classement se fait sur le nom du fichier, qui n'est jamais ouvert. Une
feuille d'émargement, elle, ne se nomme pas « émargement » : elle porte le nom
de l'apprenant et les deux dates de la formation, et c'est à cela qu'elle est
reconnue.

Les dossiers déjà exportés l'obtiennent avec *Refaire les notes*, sans
réexport.

Un relevé de compte cite presque toujours la facture qu'il retrace —
« Relevé de compte - Marie Dupont - FACT-2501-07760.pdf ». Le numéro ne le fait
pas ranger parmi les factures : quand le nom annonce un relevé de compte, un
relevé bancaire ou un relevé comptable, c'est dans `4-releve-bancaire` qu'il va.

Sur l'écran Documents, les colonnes « Relevé bancaire » et « Progress report »
disent « ✓ au dossier » dès que la pièce est réunie dans `pieces-cles`, qu'elle
vienne du tableau ou d'un message — et non plus seulement quand quelqu'un l'a
versée à la main.

### Le relevé de compte et la convention arrivent seuls

Une automatisation, dans `automatisation/`, dépose dans Monday le relevé de
compte (tiré du grand livre Pennylane) et la convention signée (tirée de
PandaDoc) de chaque nouveau dossier contentieux. Elle tourne dans une session
Claude planifiée, pas sur le poste : c'est là qu'est le connecteur PandaDoc.
Le dossier constitué ensuite par l'application les porte, puisqu'elle
télécharge les documents du tableau.

Le relevé couvre les deux tableaux — financement personnel et entreprises
(groupe « Service contentieux », colonne « Relevé comptable » de chacun). Le
compte du client se trouve par l'écriture de la facture ; pour une facture
reprise de l'ancien outil, qui n'a pas d'écriture à elle, par la fiche du
client, ou par l'autre compte ouvert au même nom quand c'est lui qui la porte.
Un relevé dont le compte ne montre pas la facture elle-même porte
« (a verifier) » dans son nom ; un compte sans écriture depuis la facture ne
donne pas de relevé. La convention est cherchée pour tous les dossiers en
financement personnel, y compris sous 4 000 €.

Ce qu'elle a le droit de faire, ses contrôles — une convention n'est déposée
que signée, au nom de la bonne personne, et jamais quand le montant diffère
et que la session est à plus de six mois de celle du dossier — et le déroulé
d'un passage sont dans
`automatisation/LISEZ-MOI.md`.

### L'adresse du débiteur

C'est l'adresse à laquelle part une mise en demeure, et sans laquelle un
dossier ne se transmet pas à un huissier. Elle figure dans la note, en tête,
avec les autres éléments d'identité. Trois sources, dans cet ordre :

1. **le tableau de suivi** — une colonne « Adresse », « Adresse postale »,
   « Adresse du client », « Adresse de facturation »… ; c'est le service qui
   la tient, et ce qu'il tient fait foi ;
2. **la convention de formation** — signée par le débiteur, elle porte
   l'adresse qu'il a donnée en s'engageant ;
3. **la facture** — à défaut, l'adresse de facturation.

Le portefeuille, lui, décide du **destinataire** — les dossiers d'entreprise
partent au responsable des comptes entreprises, ceux en financement personnel
à l'autre. Un apprenant qui exerce en son nom propre — auto-entrepreneur,
entreprise individuelle — a bien une fiche au répertoire public, sous son
prénom et son nom, avec un SIREN : le répertoire le range en *entrepreneur
individuel*, catégorie `1xxx`. C'est une **personne physique**, et sa
formation reste un financement personnel. Le prendre pour une société
envoyait son dossier au mauvais responsable — l'erreur qu'on ne rattrape pas.
Ce qui est saisi à la main dans la colonne **Financement** l'emporte toujours.

Le **RIB** du pied de facture n'est jamais pris pour une adresse : « Banque :
BNP Paribas, BIC : …, IBAN : FR76…, SAS EDEN, 31100 Toulouse » porte un code
postal comme n'importe quelle adresse, et ce bloc partait en mise en demeure à
la place de celle du débiteur. Les mentions bancaires — IBAN, BIC, SWIFT, RIB,
« Banque : », domiciliation, titulaire du compte — écartent le bloc entier. La
*rue de la Banque*, elle, reste une adresse : c'est le deux-points qui
distingue.

Lue sur une pièce, elle est annoncée comme telle : *« 14 bis avenue de la
République, 93300 Aubervilliers (lue sur la convention) »*. Une lecture se
vérifie avant qu'un huissier s'y présente.

**Une adresse incomplète est écrite quand même**, et annoncée comme telle :

> 9 rue Ancienne *(lue sur la facture — adresse à compléter)*

Une voie sans code postal fait gagner l'essentiel du travail de recherche ;
la taire coûterait davantage. Mais elle ne s'utilise pas telle quelle, et la
mention l'interdit. **On ne s'en contente qu'après avoir éprouvé toutes les
sources** : une adresse entière trouvée sur la facture l'emporte sur une voie
sans code postal inscrite au tableau.

**Notre propre adresse est exclue** : une facture porte d'abord l'émetteur, et
retenir la première adresse venue ferait mettre Liora en demeure elle-même.
Et si rien n'est lisible, la note n'affiche pas d'adresse — mieux vaut aucune
adresse qu'une adresse devinée.

Les dossiers déjà exportés l'obtiennent avec *Refaire les notes*, sans
réexport — et elle est alors inscrite au récapitulatif, pour ne pas rouvrir
les PDF à chaque note.

### Quels messages entrent au dossier

Un dossier transmis au contentieux ne doit porter que les échanges du
débiteur. La règle tient en une phrase : **on garde la facture elle-même, et
la suite de la conversation qui vient de la même adresse.**

Un message est retenu si :

- il **cite le numéro de facture** du dossier ; ou
- il porte en en-tête une **adresse du tableau** ; ou
- il est dans le **même fil** qu'un message qui cite la facture, et partage
  avec lui une **adresse extérieure** — c'est ainsi qu'est récupérée la
  réponse du débiteur, qui ne reprend ni le numéro ni l'objet, y compris
  depuis une autre boîte que celle du tableau.

Tout le reste est laissé : ni au disque, ni à l'index, ni dans la liste des
mails récupérés. Le nombre de messages laissés est annoncé à l'écran.

Deux garde-fous complètent la règle :

| Écarté | Pourquoi |
|---|---|
| un fil de plus de 40 messages | ce n'est plus une conversation, mais une liste de diffusion |
| un fil où plus de 5 correspondants extérieurs différents citent notre facture | notre numéro y passe au milieu de ceux d'une promotion entière : le fil n'identifie personne |

Les adresses maison — celles des boîtes interrogées et de
`--domaines-internes` — n'entrent jamais dans ce compte : `billing@` écrit à
tout le monde et n'identifie personne.

Un dossier constitué par une version antérieure se corrige **sans refaire
l'export** : *Refaire les notes* réapplique la règle à son index, et les
messages qui ne concernent pas le débiteur sortent du dossier. Sortir n'est
pas détruire — leurs pièces sont déplacées dans `mails-hors-dossier`, à côté,
où elles restent consultables.

### Retrouver les adresses à partir du numéro de facture

Beaucoup de lignes n'ont qu'un numéro de facture, sans adresse mail. La
recherche sur ce seul numéro ramène les relances — qui le citent — mais **pas
les réponses de l'apprenante**, qui n'écrit jamais « FA-2024-0153 » dans son
message. C'est justement la preuve la plus utile qui manque.

La case *Retrouver les adresses depuis le numéro de facture* (ou
`--decouvrir-adresses`) ajoute une seconde passe :

1. recherche sur le numéro de facture ;
2. dans les messages qui le **citent**, relevé des adresses figurant en
   en-tête (expéditeur, destinataires, copies) ;
3. recherche relancée sur chaque adresse retenue, et fusion sans doublon.

Tout le risque est dans le filtrage : une relance porte aussi en en-tête les
adresses de Liora, et relancer la recherche sur `recouvrement@liora.io`
ramènerait la boîte entière. Trois garde-fous, dans cet ordre :

| Écarté | Pourquoi |
|---|---|
| les domaines des boîtes interrogées, plus ceux de `--domaines-internes` | ce sont vos propres adresses |
| `noreply@`, `mailer-daemon@`, `postmaster@`… | des robots, pas des parties à l'échange |
| toute adresse ramenant à elle seule plus de `--max-mails` messages | une boîte interne ou partagée, jamais celle d'un débiteur |

**Rien n'est retenu en silence** : chaque adresse découverte est annoncée à
l'écran avec le nombre de messages qu'elle apporte, chaque adresse écartée est
annoncée avec son motif, et la colonne `adresses_decouvertes` de
`_recapitulatif.csv` les récapitule — à relire avant transmission. Au plus
5 adresses sont sondées par dossier (`--max-adresses-decouvertes`).

L'option n'est pas cochée par défaut : elle double le nombre de requêtes
Gmail, et elle élargit le dossier. Faites-la d'abord tourner en simulation.

### Lire le tableau directement dans Monday

L'onglet **Depuis Monday, en direct** de la section 1 évite de réexporter le
tableau à chaque fois. Le bouton *Lister mes tableaux* interroge Monday avec
votre jeton, vous choisissez le tableau dans la liste, et c'est tout — il est
mémorisé pour les fois suivantes.

Le tableau lu par l'API et un export Excel déposé à la main suivent ensuite
exactement le même chemin : mêmes colonnes reconnues, même regroupement, mêmes
sous-dossiers. La pagination est suivie jusqu'au bout ; s'arrêter à la
première page produirait un lot incomplet sans le dire.

Les colonnes « fichier » (Facture PDF, Convention Signée) reviennent vides
dans le champ texte de l'API : l'adresse est lue dans la valeur brute de la
colonne, sans quoi les documents ne seraient jamais téléchargés.

#### Plusieurs tableaux à la fois

Les cases se cochent, pas les boutons radio : le recouvrement se suit sur deux
tableaux — **1.2. Entreprise** et **2.1. Financement Personnel** —, et les
lignes des deux sont réunies en un seul lot.

Chaque tableau numérote ses lignes pour lui seul. Réunis, ils peuvent porter
la même référence pour deux débiteurs différents : le second dossier est alors
renommé, et le renommage est annoncé. Sans cela, il écraserait le premier en
silence.

### Sous-éléments

Une facture est parfois rangée en **sous-élément** sous l'apprenante, plutôt
qu'en élément à part entière. L'option *Traiter aussi les sous-éléments Monday*
(`--avec-sous-elements`) en fait alors des lignes à part : chacune hérite des
colonnes de son parent — nom, adresse mail, qualification — partout où elle
n'en porte pas elle-même, et garde le lien vers lui dans la colonne
`Monday parent`.

Elle est décochée par défaut. Si vos factures sont déjà des éléments, la
cocher ferait remonter chaque dossier deux fois. Elle alourdit aussi la
requête, ce qui compte sur un gros tableau.

### Qualifier par le groupe

Une facture est souvent qualifiée en la glissant dans un groupe — « 1.2.5
Service contentieux » côté entreprises, « 2.1.6. Facture en Contentieux » côté
financement personnel — sans que la colonne d'étape en dise quoi que ce soit.
Le filtre par colonne seul les manquait toutes.

Un troisième champ, *Ou situés dans un groupe dont le nom contient*
(`--groupes-monday`), pré-rempli avec `contentieux`, désigne ces groupes par un
mot de leur intitulé. Chaque groupe correspondant est lu **pour lui-même** :
l'API ne sait pas filtrer sur le groupe dans `query_params`, mais elle sait ne
servir que celui-là.

Un élément retenu par son groupe **ou** par sa colonne est traité ; retenu par
les deux, il ne compte qu'une fois — c'est son identifiant Monday qui en
décide. Le groupe voyage ensuite avec la ligne, dans la colonne
`Monday groupe`.

### Le filtre est appliqué par Monday

Le filtre de la section 1 ne sert pas qu'à trier ce qui est arrivé : il est
transmis à Monday, qui n'envoie que les lignes qualifiées. Sur un tableau de
plusieurs milliers de lignes dont une poignée sont au contentieux, tout
rapatrier pour en écarter 99 % coûte des minutes d'attente et fait dépasser le
budget de complexité de l'API.

La colonne est désignée à l'API par son identifiant technique (`status_1`),
retrouvé depuis son intitulé ; la comparaison reste `contains_text`, une
étiquette de statut se lisant « 🔴 Dossier à faire passer en contentieux ».
Plusieurs libellés sont reliés par « ou ».

Le tri local reste en place derrière : si l'API refuse le filtre, la lecture
reprend sans lui et rien n'est perdu — seulement du temps.

### Un tableau trop gros pour une seule requête

L'API Monday facture chaque requête en « complexité ». Un tableau large peut
dépasser le budget, et la réponse est alors un refus sec — un HTTP 400 dont le
code seul n'apprend rien. Le motif écrit par Monday dans le corps de la
réponse est désormais rapporté, et la lecture se reprend d'elle-même par
paquets plus petits (100, puis 25, puis 6) avant d'abandonner.

Monday crée en coulisses un tableau technique par colonne de sous-éléments,
nommé « Sous-éléments de … ». Il n'est pas proposé dans la liste : il double
l'affichage de doublons apparents dont il faut deviner qu'ils ne servent à
rien. Un tableau dont le nom commence simplement par « Sous- » reste, lui,
parfaitement listé.

Au tout premier listage, les deux tableaux du travail courant — ceux dont le
nom commence par `1.2.` et `2.1.` — se cochent seuls : « Lister mes tableaux »
suffit à être prêt à lancer. Le repérage se fait sur le numéro, qui ne bouge
pas, et non sur le nom complet qu'un renommage ferait glisser. Cela n'arrive
qu'une fois : ensuite le choix enregistré fait foi, et un tableau décoché le
reste. En ajouter d'autres, ou en retirer, se fait dans la même liste.

### Ne traiter que les dossiers qualifiés

Deux champs en bas de la section 1 : **une colonne** et **la valeur
attendue**. Ils sont pré-remplis avec la colonne et les deux libellés en usage :

| Champ | Valeur par défaut |
|---|---|
| Colonne | `Etape process recouvrement` |
| Valeur attendue | `Dossier à faire passer en contentieux,Dossier à transmettre au service contentieux` |

Les deux tableaux qualifient la même étape avec deux libellés distincts —
l'un « fait passer », l'autre « transmet ». Plusieurs valeurs séparées par des
virgules sont acceptées, et une ligne est retenue dès qu'elle correspond à
l'une d'elles.

La comparaison est volontairement souple — sans accent, sans casse, par
inclusion — parce qu'une étiquette Monday se lit
« 🔴 Dossier à faire passer en contentieux » et qu'exiger l'égalité stricte
ferait échouer le filtre en silence. Taper `contentieux` suffit.

Deux erreurs sont signalées plutôt que d'aboutir à un lot vide :

- **colonne introuvable** — la liste des colonnes du tableau est affichée ;
- **aucune ligne avec cette valeur** — les valeurs réellement présentes dans
  la colonne sont affichées.

Sans cela, une faute de frappe passerait pour « rien à traiter aujourd'hui ».

Le filtre s'applique aussi bien au tableau lu en direct qu'à un export déposé.
Combiné à *Compléter les dossiers déjà exportés*, le geste quotidien tient en
un clic : qualifier dans Monday, puis **Lancer**.

### Documents stockés dans Monday

Les colonnes contenant une adresse de document — `Facture PDF`,
`Convention de formation`, `Convention`, `Relevé comptable`, `Diplôme pdf` —
sont reconnues automatiquement. Avec un **jeton
d'accès Monday**, les fichiers sont téléchargés dans le sous-répertoire
`documents-monday` de chaque dossier ; sans jeton, ils sont seulement cités en
lien dans la note.

Le jeton se crée depuis Monday : avatar en haut à droite → *Développeurs* →
*Centre de développeurs*, puis **Clé API** dans le menu de gauche. Monday a
renommé cette page — l'ancien libellé *Mes jetons d'accès* ne s'y trouve
plus. Collez le jeton dans le champ prévu de l'interface : il est
enregistré dans `monday-token.txt`, exclu du dépôt au même titre que les
identifiants Gmail.

> Ces documents sont rangés **à part** des pièces extraites des messages, et
> la note le dit. Un document produit depuis le tableau atteste de son
> existence ; une pièce extraite d'un message établit qu'elle a été transmise
> au débiteur. Devant un tribunal, ce n'est pas la même chose.

Une panne de Monday, un jeton refusé ou un document supprimé n'interrompent
jamais l'export : l'échec est signalé ligne par ligne et les échanges sont
constitués quand même.

> Sur le tableau de bord, la longueur des barres représente le **montant dû**,
> pas le nombre de dossiers : c'est l'enjeu financier qui décide où porter
> l'effort. Les quatre étapes en cours partagent une teinte unique, de la plus
> soutenue à la plus claire ; les deux issues portent une couleur d'état **et
> une icône**, parce que le vert et le rouge sont indistinguables en vision
> deutéranope — un daltonien sur douze hommes ne doit pas confondre un dossier
> gagné avec un dossier perdu.

Deux façons de désigner les dossiers à extraire, au choix par onglet :

- **Depuis un export Monday** — vous y déposez le fichier, tel quel ;
- **Recherche ponctuelle** — vous saisissez une adresse mail et/ou un numéro
  de facture pour un dossier isolé, sans rien préparer dans Monday. Les deux
  critères se combinent par un OU, comme pour un fichier : les renseigner tous
  les deux élargit la recherche, il ne la restreint pas.

C'est un serveur local : il n'écoute que sur `127.0.0.1`, et chaque appel doit
porter un jeton tiré au hasard au démarrage, connu de la seule page servie. Une
page web ouverte par ailleurs ne peut donc pas le piloter. Une page HTML seule
n'aurait de toute façon pas suffi — un navigateur ne peut ni s'authentifier
auprès de Gmail ni écrire sur le disque ; l'interface n'est qu'un panneau de
commande, le travail reste sur le poste.

**La ligne de commande** — tout ce que fait l'interface est disponible en
options de `export_mails.py`, décrites plus bas. Utile pour automatiser ou pour
les cas particuliers.

## L'application sur le Bureau

Un double-clic sur **`Installer.bat`**, une seule fois, crée le raccourci
**Liora - Suivi contentieux** sur le Bureau et dans le menu Démarrer, avec son
icône. Ensuite, l'application s'ouvre depuis ce raccourci comme n'importe quel
logiciel.

Le raccourci vise `Lancer-silencieux.vbs` et non `Lancer.bat` : le `.bat`
ouvre une fenêtre de commande que l'on referme par réflexe, et sa fermeture
tue l'export en cours. Le `.vbs` lance le même outil sans aucune fenêtre.

Sans fenêtre à fermer, l'outil s'arrête de lui-même : trois minutes sans
aucune page ouverte et il rend la main. Un export en cours l'emporte toujours
— fermer l'onglet ne l'interrompt pas, il va à son terme et l'outil s'arrête
ensuite.

L'icône est produite par `creer_icone.py`, sans dépendance. Le fichier
`liora.ico` est versionné ; le script ne sert qu'à le refaire si le dessin
doit changer.

### Rien à enregistrer

Les champs et les cases de l'onglet Export sont mémorisés au fil de la saisie
et à la fermeture de la page. Adresses, destination, domaines d'envoi, filtre
de références, jeton Monday, cases cochées : tout revient dans l'état laissé.
L'avancement des dossiers et les frais engagés le sont déjà à chaque
modification.

## Mise en place (une seule fois)

### 1. Python

Installer Python 3.9 ou plus récent depuis [python.org](https://www.python.org/downloads/).
Sous Windows, cocher **« Add Python to PATH »** pendant l'installation.

Puis, dans un terminal ouvert sur ce répertoire :

```bash
pip install -r requirements.txt
```

### 2. Autoriser l'accès à Gmail

Il faut créer un identifiant OAuth dans la console Google Cloud. **C'est
faisable seul, sans passer par le service informatique**, dans la plupart des
organisations : à la création d'une organisation Google Cloud, tous les
comptes du domaine reçoivent par défaut le rôle *Créateur de projet*, et un
projet configuré en **Interne** échappe à la procédure de validation Google
normalement exigée pour la portée `gmail.readonly`.

Deux cas peuvent malgré tout nécessiter un administrateur :

- l'administrateur a restreint la création de projets sur le domaine — la
  console affiche alors une erreur d'autorisation à l'étape 1 ;
- l'accès doit porter sur une **boîte partagée** plutôt que sur la vôtre, ce
  qui suppose une délégation à l'échelle du domaine (voir plus bas).

1. Ouvrir [console.cloud.google.com](https://console.cloud.google.com/) et
   créer un projet, par exemple `liora-recouvrement`.
2. **API et services → Bibliothèque** → rechercher **Gmail API** → *Activer*.
3. **API et services → Écran de consentement OAuth** → type **Interne**
   (l'outil ne sert qu'aux comptes du domaine `liora.io`).
4. **API et services → Identifiants → Créer des identifiants →
   ID client OAuth** → type d'application **Application de bureau**.
5. Télécharger le fichier JSON, le renommer **`credentials.json`** et le
   déposer dans ce répertoire.

Au premier lancement, le navigateur s'ouvre pour demander l'autorisation. Le
jeton obtenu est ensuite mémorisé dans `token.json` ; les lancements suivants
ne redemandent rien.

> `credentials.json` et `token.json` donnent accès à la boîte : ils sont exclus
> du dépôt par `.gitignore` et ne doivent jamais être partagés ni envoyés par
> mail.

### 3. Vérifier l'installation

```bash
python test_hors_ligne.py
```

Ce test ne touche pas à Gmail et ne demande aucune autorisation. Il vérifie la
lecture du fichier de dossiers, la construction des requêtes, le décodage d'un
message et la génération des fichiers. Il affiche aussi le **moteur PDF**
détecté sur le poste.

## Préparer la liste des dossiers

Le fichier peut être un **`.xlsx`** (export Monday ou Excel) ou un **`.csv`**.
Format minimal, sur le modèle de `dossiers.exemple.csv` :

```csv
reference;nom;email;facture;date_debut;date_fin
2024-118;Marie Dupont;marie.dupont@exemple.fr;FA-2024-0153;01/09/2023;
2024-119;Sophie Bernard;sophie.bernard@exemple.fr|s.bernard@autre.fr;FA-2024-0161;;
2024-121;Nadia Chevalier;;FA-2024-0201;;
```

| Colonne | Obligatoire | Remarque |
|---|---|---|
| `reference` | non | Numéro de dossier. Sert à nommer le répertoire. Généré si absent. |
| `nom` | non | Nom de l'apprenante, pour retrouver le répertoire d'un coup d'œil. |
| `email` | **oui\*** | Une ou plusieurs adresses, séparées par `\|`. |
| `facture` | **oui\*** | Un ou plusieurs numéros, séparés par `\|`. |
| `date_debut` | non | Ne remonter que les messages postérieurs. `JJ/MM/AAAA`. |
| `date_fin` | non | Ne remonter que les messages antérieurs. |

\* Au moins l'un des deux par ligne. Une ligne sans aucun des deux fait échouer
le script avec le numéro de ligne concerné, plutôt que de produire un dossier
vide passé inaperçu.

Le fichier peut être préparé dans Excel et enregistré en **CSV UTF-8**. Le
séparateur `;`, `,` ou tabulation est détecté automatiquement, ainsi que les
intitulés de colonnes courants (`mail`, `adresse mail`, `numero facture`,
`apprenante`, `Name`…).

### Depuis un tableau Monday

L'export Monday s'utilise **tel quel**, sans aucune retouche ni conversion :
depuis le tableau, menu `⋯` → *Export board to Excel*, puis

```bash
python export_mails.py --dossiers "2.1. Financement Personnel.xlsx" --simulation
```

Le `.xlsx` est lu directement ; le CSV reste accepté. Les particularités de
ces exports sont gérées automatiquement :

- le fichier commence par le nom du tableau puis celui du groupe : les
  intitulés de colonnes n'arrivent qu'en troisième ligne, elle est retrouvée
  seule ;
- la colonne `Name` porte selon les tableaux le nom de l'apprenante ou le
  numéro de facture. Quand une colonne plus explicite existe — `Nom & Prénom
  de l'apprenant` — c'est elle qui l'emporte ;
- **plusieurs colonnes d'adresses sont réunies** : `E-mail` et `E-mail GCard`
  alimentent toutes deux la recherche, les doublons étant retirés. Idem pour
  les colonnes de numéros de facture ;
- à défaut de colonne de référence de dossier, le **numéro de facture** sert
  d'identifiant, ce qui donne des répertoires parlants
  (`fact-2405-00030_aissata-conte`) ;
- les **lignes de total de groupe** ajoutées par Monday, qui ne contiennent
  que des plages de dates, sont écartées et signalées à l'écran — jamais
  escamotées en silence.

> Attention aux intitulés génériques : dans un tableau de facturation, la
> colonne `Adresse` désigne l'adresse **postale**. Elle n'est volontairement
> pas rattachée aux adresses mail — sans quoi le script chercherait
> « 9 rue du Grenier-Saint-Lazare » dans Gmail.

Au lancement, les colonnes retenues sont affichées. Vérifiez cette ligne
avant de lancer l'export réel :

```
Colonnes reconnues : « Nom & Prénom de l'apprenant » → nom,
« N° Facture » → facture, « E-mail » → email, « E-mail GCard » → email
```

En revanche, les **lignes de séparation de groupe** (« Contentieux »,
« Échéancier accepté »…) n'ont ni adresse ni facture. Par défaut le script
s'arrête dessus en indiquant le numéro de ligne, pour ne pas risquer de passer
sous silence un vrai dossier incomplet. Une fois vérifié qu'il s'agit bien de
lignes de groupe :

```bash
python export_mails.py --dossiers monday.csv --ignorer-lignes-incompletes --simulation
```

Les lignes écartées sont alors listées à l'écran, une par une.

Il suffit que le tableau comporte une colonne d'adresses mail **ou** une
colonne de numéros de facture ; les colonnes supplémentaires (statut, montant,
propriétaire…) sont ignorées sans gêner.

## Utilisation

**Toujours commencer par une simulation.** Elle exécute les recherches et
affiche le nombre de messages trouvés par dossier, sans rien télécharger ni
écrire :

```bash
python export_mails.py --dossiers dossiers.csv --simulation
```

C'est le moment de repérer les dossiers à 0 message (adresse erronée,
apprenante qui écrivait depuis une autre adresse) et ceux qui en ont
anormalement beaucoup.

Dans l'application, le fichier importé est conservé à côté de l'outil sous le
nom `dossiers-depose.xlsx`. À la réouverture, la zone de dépôt le rappelle —
« Dernier fichier importé, prêt à relancer » — et le bouton *Lancer* repart
dessus sans qu'il faille le redéposer. Aucun navigateur ne sait repeupler un
champ de fichier : sans ce rappel, l'import semblait perdu. Déposer un autre
fichier le remplace.

Puis l'export réel :

```bash
python export_mails.py --dossiers dossiers.csv --sortie ./export
```

Une quarantaine de dossiers prend quelques minutes selon le volume de messages
et de pièces jointes.

### Options

| Option | Effet |
|---|---|
| `--dossiers CHEMIN` | Fichier des dossiers (défaut : `dossiers.csv`). |
| `--sortie CHEMIN` | Répertoire de destination (défaut : `./export`). |
| `--simulation` | Compte les messages sans rien écrire. |
| `--reprendre` | Passe les dossiers déjà exportés. À utiliser après une interruption. |
| `--mettre-a-jour` | Complète les dossiers déjà exportés au lieu de les refaire : seuls les messages nouveaux sont ajoutés. |
| `--seulement REF1,REF2` | Ne traiter que ces références. Pratique pour refaire un dossier. |
| `--max-mails N` | Plafond par dossier (défaut : 500). Un dépassement est signalé. |
| `--sans-spam` | Exclut spam et corbeille, inclus par défaut. |
| `--ignorer-lignes-incompletes` | Passe les lignes sans adresse ni facture (lignes de groupe Monday) au lieu de s'arrêter. Les lignes écartées sont listées. |
| `--fuseau ZONE` | Fuseau d'affichage des dates (défaut : `Europe/Paris`). |
| `--boites A,B` | Boîtes à lire, séparées par des virgules. Les doublons entre boîtes sont écartés. |
| `--sans-synthese` | N'écrit pas la note de synthèse PDF de chaque dossier. |
| `--sans-regroupement` | Traite chaque facture comme un dossier distinct au lieu de réunir celles d'un même débiteur. |
| `--sans-sous-dossiers` | N'ouvre pas un sous-dossier par facture dans `factures/`. |
| `--sous-dossiers-par-adresse` | Ouvre en plus un sous-dossier par adresse mail, dans `adresses/`. |
| `--decouvrir-adresses` | Relève les adresses du débiteur dans les messages citant sa facture, et relance la recherche sur chacune. |
| `--max-adresses-decouvertes N` | Adresses sondées par dossier (défaut : 5). |
| `--domaines-internes A,B` | Domaines à ne jamais retenir comme adresse de débiteur. Ceux des boîtes interrogées le sont déjà. |
| `--sans-navigateur` | N'ouvre pas le navigateur : affiche l'adresse à coller vous-même, dans la fenêtre où la boîte est déjà connectée. |
| `--compte-service CLE.json` | Lire des boîtes partagées via un compte de service (voir ci-dessous). |

### Lire plusieurs boîtes (billing@ et recouvrement@)

```bash
python export_mails.py --dossiers dossiers.csv \
    --boites billing@liora.io,recouvrement@liora.io
```

Chaque dossier réunit alors les échanges des deux boîtes. Un même message
présent des deux côtés — le cas courant quand l'une est en copie de l'autre —
n'est **écrit qu'une fois**, en mémorisant les deux provenances. Le
dédoublonnage s'appuie sur l'en-tête `Message-ID`, stable d'une boîte à
l'autre, et non sur l'identifiant Gmail qui diffère. La colonne `boites` de
`index.csv` indique l'origine de chaque pièce, et `_recapitulatif.csv`
comptabilise les doublons écartés.

Deux façons d'y accéder, selon ce dont vous disposez :

**1. Vous pouvez vous connecter à chaque boîte** (vous en avez les
identifiants). Aucune intervention d'un administrateur n'est nécessaire : le
navigateur s'ouvre une fois par boîte, et vous vous connectez à chaque fois
avec le compte correspondant. Un jeton distinct est mémorisé par boîte
(`token-billing-liora-io.json`, `token-recouvrement-liora-io.json`).

> **Si la boîte est déjà connectée dans une autre fenêtre ou un autre profil
> du navigateur**, ajoutez `--sans-navigateur`. Sans cette option, l'ouverture
> automatique se fait dans le profil par défaut, qui valide aussitôt avec le
> compte qu'il connaît déjà — sans vous laisser le temps de choisir. Avec
> l'option, le script affiche l'adresse à coller vous-même dans la bonne
> fenêtre, et attend.
>
> C'est aussi la solution quand Google réclame une vérification d'identité sur
> une boîte générique (« consultez la messagerie de l'adresse indiquée dans
> 24 heures ») : une session déjà ouverte n'a rien à revérifier.

> Le script vérifie que le compte réellement autorisé est bien celui demandé.
> Si vous vous connectez par erreur avec un autre compte, il s'arrête et vous
> indique quel fichier de jeton supprimer — plutôt que d'exporter en silence
> le contenu de la mauvaise boîte.

**2. Les boîtes vous sont déléguées dans Gmail** (elles apparaissent dans
votre interface, mais vous n'avez pas leurs mots de passe). La délégation
Gmail **ne fonctionne pas** avec l'API : un jeton personnel ne permet pas de
lire une boîte déléguée. Il faut alors un **compte de service avec délégation
à l'échelle du domaine**, créé par l'administrateur Google Workspace et
autorisé sur la portée `https://www.googleapis.com/auth/gmail.readonly` :

```bash
python export_mails.py --dossiers dossiers.csv \
    --compte-service cle-service.json \
    --boites billing@liora.io,recouvrement@liora.io
```

C'est le seul cas qui impose de passer par un administrateur — mais c'est
aussi le plus confortable ensuite : une clé unique, aucune connexion
navigateur, et l'ajout d'une boîte supplémentaire ne coûte rien.

## Comment les messages sont retrouvés

Pour chaque dossier, une requête Gmail combine les deux critères par un **OU** :

- **adresse mail** — cherchée dans les en-têtes (`from:`, `to:`, `cc:`, `bcc:`)
  *et* dans le texte du message, ce qui rattrape les échanges où l'apprenante
  est simplement citée ;
- **numéro de facture** — cherché dans l'objet, dans le corps, *et* dans les
  noms de pièces jointes (`filename:`).

La colonne `critere` d'`index.csv` indique, message par message, lequel des
deux l'a fait remonter (`adresse`, `facture`, ou `adresse+facture`). La requête
exacte de chaque dossier est reportée dans `_recapitulatif.csv`, ce qui rend
l'extraction reproductible et vérifiable.

Spam et corbeille sont inclus par défaut : une réponse d'apprenante classée en
indésirable reste une réponse, et son absence du dossier se remarquerait.

### Limite à connaître

**Gmail n'indexe pas le contenu textuel des pièces jointes PDF.** Un message
dont le numéro de facture n'apparaît *que* dans le PDF joint — ni dans le
texte du message, ni dans le nom du fichier — ne remonte pas par le critère
« facture ». Il remonte en revanche par le critère « adresse » dès lors que
l'apprenante figure en expéditeur, destinataire ou copie.

C'est la raison pour laquelle il vaut mieux renseigner **les deux critères**
quand ils sont connus, et lire la colonne `critere` : un dossier dont tous les
messages sont remontés par la seule adresse signale que le numéro de facture
n'est écrit nulle part en clair.

## Génération des PDF

Le script cherche un moteur dans cet ordre, et garde le premier qui fonctionne :

1. **Chrome ou Edge** en mode sans interface — rendu le plus fidèle, aucune
   installation supplémentaire sous Windows (Edge est toujours présent).
   Forcer un chemin précis avec la variable d'environnement `CHROME_BIN`.
2. **WeasyPrint**, s'il est installé.
3. **xhtml2pdf**, installé par `requirements.txt`.

La suite de tests (`python test_hors_ligne.py`) ne dépend pas du moteur du
poste. Un test qui décrit un poste sans moteur se donne ce poste lui-même
(`@sans_moteur_pdf`) ; et un Chrome installé mais qui n'imprime pas — c'est le
cas dans un conteneur sans accès aux serveurs de Google, où il ne rend jamais
la main — est éprouvé une fois au départ, puis écarté : la suite se déroule
alors comme sur un poste sans Chrome, au lieu d'attendre deux minutes par PDF.

Si une pièce refuse de s'imprimer — le plus souvent à cause d'une image abîmée
dans le message — le script réessaie sans les images intégrées. Si aucun moteur
n'aboutit, il conserve la page **`.html`** à la place du PDF et le signale en
fin d'exécution : une pièce n'est jamais perdue silencieusement.

Les **images distantes ne sont jamais téléchargées** lors de la génération.
C'est délibéré : un pixel de traçage dans un mail de relance signalerait à
l'expéditeur le moment exact où le dossier est constitué. Elles apparaissent
sous la forme d'une mention « non téléchargée ». Les images réellement
intégrées au message (logos de signature) sont, elles, présentes dans le PDF.

## En cas de problème

| Message | Cause et solution |
|---|---|
| `Fichier d'identifiants introuvable` | `credentials.json` absent du répertoire — voir « Mise en place ». |
| `il faut au minimum une colonne « email » ou « facture »` | Intitulés de colonnes non reconnus dans le CSV. Reprendre `dossiers.exemple.csv`. |
| `ligne N : ni adresse mail ni numéro de facture` | Ligne incomplète dans le CSV, à corriger ou supprimer. S'il s'agit d'une ligne de groupe Monday : `--ignorer-lignes-incompletes`. |
| Erreur d'autorisation à la création du projet Google Cloud | L'administrateur du domaine a restreint la création de projets ; c'est le seul cas où son intervention est indispensable. |
| `Date incomprise` | Utiliser `JJ/MM/AAAA` ou `AAAA-MM-JJ`. |
| `plafond de 500 messages atteint` | Dossier tronqué : relancer avec `--max-mails 2000` et `--seulement REF`. |
| `⚠ Dossiers sans aucun message` | Vérifier l'adresse et le numéro de facture, ou élargir les bornes de dates. |
| `PDF non généré` | Aucun moteur PDF n'a abouti. Installer Chrome ou Edge, puis relancer avec `--reprendre`. |
| Interruption en cours d'export | Relancer la même commande avec `--reprendre`. |

## Données personnelles

L'export contient des données personnelles d'anciennes apprenantes. Il est
constitué pour la constatation et l'exercice d'un droit en justice, ce qui en
justifie le traitement — à condition d'en rester là :

- limiter l'export aux dossiers effectivement transmis au contentieux ;
- le conserver sur un emplacement à accès restreint, pas sur un poste partagé
  ni dans un espace de partage ouvert ;
- le supprimer à l'issue de la procédure et des voies de recours.

Rien n'est envoyé vers un serveur tiers : les messages transitent de Gmail vers
le poste, et nulle part ailleurs.
