# La chaîne qui fabrique la balance âgée

Ce dossier contient l'outil qui lit vos exports et produit les trois livrables :

| | |
|---|---|
| `art/balance-agee.html` + `art/balance.json` | la page publiée sur claude.ai |
| `Balance-agee-Liora.html` | la même page, en un seul fichier à envoyer |
| `Balance-agee-clients.xlsx` | le classeur à neuf onglets |

Le moteur métier, lui, est dans `../recouvrement/js/` : c'est le même code que
l'application. Ce dossier ne fait que l'alimenter et mettre en forme.

## La règle de base

> « On doit toujours, toujours, toujours être l'image à date avec les infos de
> la date. C'est une règle de base. » — 16/12/2026

Un arrêté au 30 septembre doit montrer ce qu'on voyait le 30 septembre, avec
les informations dont on disposait ce jour-là — pas l'état d'aujourd'hui, pas
celui d'un autre mois. Tout ce qui est arrivé après n'existe pas encore :

- une écriture postérieure est écartée ;
- une facture émise après n'existe pas, donc elle ne peut rien rapprocher ;
- un lot qui contient une écriture postérieure ne pouvait pas être pointé ce
  jour-là : ses lignes ressortent non lettrées ;
- un lot que le classeur remis à la date portait, et qu'une écriture
  postérieure a défait depuis, se rétablit — c'est `pointages.json`, et chaque
  pointage y porte sa fenêtre de validité (`jusqu_au`), parce qu'il cesse
  d'être vrai le jour où l'écriture qui l'a défait arrive.

### Reprendre une balance remise

Chaque fois qu'une balance est remise aux commissaires, elle se range d'une
commande, et la chaîne s'en sert ensuite toute seule :

```
python3 -I classeurs/reprendre.py 2026-11-30 <le classeur remis.xlsx>
```

Elle en tire trois choses — le **lettrage à cette date**, les **classements**
et les **dates de formation et de facturation** — et les fusionne avec ce qui
est déjà rangé, sans rien écraser : un désaccord est signalé, jamais tranché
tout seul. Sans cette reprise, un lot démonté après cette date-là restera
invisible sur son arrêté.

Le corollaire vaut aussi dans l'autre sens : un arrêté déjà remis ne se
réécrit pas. Chaque nouvel arrêté est la continuité des précédents, sur les
mêmes règles, et rien ne change sans accord.

## Ce qu'il faut poser à côté

Aucune donnée n'est versionnée — ce sont vos fichiers, et certains portent des
noms et des adresses de vos clients. Avant de lancer la construction :

| fichier | d'où il vient |
|---|---|
| `depot-ancienne/balance-ancienne.xlsx` | votre balance travaillée du mois précédent |
| `depot-nouvelle/balance-nouvelle.xlsx` | l'export Pennylane du mois — **le grand livre COMPLET**, voir plus bas |
| `depot-sellsy/sellsy.csv` | export Sellsy, toutes les factures |
| `depot-sellsy/avoirs.csv` | export Sellsy, les avoirs |
| `depot-ech/echeances.xlsx` | les dossiers d'alternance Filiz, onglet « Échéances » |
| `depot-zoho/*.xlsx`, `*.csv` | les exports de factures Zoho — conservés, non lus, voir plus bas |
| `Reference-septembre.xlsx` | votre arrêté de septembre : il sert de référence en cas de désaccord, et porte les onglets « BdD Zoho - Toutes les factures », « BdD Zoho -Avoir Zoho » et « BdD Filiz - Facture Alternance » |
| `complements.json` | vos décisions de classement, voir ci-dessous |
| `mandats.json` | les mandats GoCardless, voir ci-dessous |
| `depot-pennylane/urls.json` | le lien de chaque facture dans Pennylane, relevé par `node pennylane.js`, voir ci-dessous — facultatif : sans lui, les numéros de facture s'affichent sans lien |

Cette liste a été établie en lançant la chaîne depuis un dossier vide : elle
est complète parce qu'elle a été vérifiée, pas parce qu'elle a été écrite de
mémoire.

## Construire

```
node construire.js
```

Une seule commande : elle lit tout, classe, date, écrit le classeur, puis
appelle `gabarit.js` qui fabrique les deux pages.

La construction annonce en sortie le total, l'échu et le non échu. Ce sont eux
qu'il faut comparer à l'arrêté précédent.

## Rafraîchir la balance, mois après mois

Quatre fichiers changent d'un mois sur l'autre. Ce sont les seuls qu'il faut
redéposer :

| à remplacer | ce que c'est |
|---|---|
| `balance-agee/depot-nouvelle/balance-nouvelle.xlsx` | l'export Pennylane du grand livre clients, onglet « Grand livre - Clients », **sans filtre de lettrage** |
| `balance-agee/depot-sellsy/sellsy.csv` | l'export Sellsy des factures (séparateur `;`) |
| `balance-agee/depot-sellsy/avoirs.csv` | l'export Sellsy des avoirs (séparateur `;`) |
| `balance-agee/depot-ech/echeances.xlsx` | les dossiers d'alternance Filiz, onglet « Échéances » |

Le nom du fichier compte : la chaîne ouvre ces quatre chemins-là, pas d'autres.
Déposer l'export Filiz sous un autre nom — `Dossiers-Filiz.xlsx`, par exemple —
revient à construire la balance sans lui, sans que rien ne le signale.

Ne bougent qu'à l'occasion : `mandats.json` quand l'export GoCardless est refait.
L'arrêté de septembre — `depot-ancienne/balance-ancienne.xlsx` et
`Reference-septembre.xlsx` — ne bouge pas : c'est la référence en cas de
désaccord, et c'est de lui que viennent les onglets Zoho et Filiz anciens.

Les fichiers que la chaîne ouvre vraiment, et eux seuls, se relisent dans
`construire.js` : `depot-ancienne/balance-ancienne.xlsx`,
`depot-nouvelle/balance-nouvelle.xlsx`, `depot-sellsy/sellsy.csv`,
`depot-sellsy/avoirs.csv`, `depot-ech/echeances.xlsx`,
`Reference-septembre.xlsx`, `complements.json`, `mandats.json`,
`depot-pennylane/urls.json`.

Puis `node construire.js`, et la page republiée.

Aucun chiffre ne vient d'une connexion directe à Pennylane ni à Sellsy : ce
sont les exports qui font foi, et c'est voulu — la balance doit pouvoir être
refaite à l'identique à partir des fichiers d'un arrêté donné.

Une seule chose est demandée au réseau, et elle ne touche à aucun montant :
le lien de chaque facture dans Pennylane. `node pennylane.js` le relève une
fois, le garde dans `depot-pennylane/urls.json`, et la construction lit ce
fichier comme elle lit les mandats. La reproductibilité est donc intacte :
c'est encore un fichier posé à côté, pas un service interrogé pendant le
calcul. La page publiée, elle, n'appelle jamais Pennylane — quelqu'un d'un
autre espace comptable n'y aurait pas accès, et la page lui serait
inutilisable.

Le relevé demande un jeton Pennylane de portée `customer_invoices:readonly`,
posé dans l'environnement sous `PENNYLANE_TOKEN` — jamais dans un fichier du
dépôt. Il dure un quart d'heure la première fois (3 683 tiers à cinq
requêtes par seconde, la limite que Pennylane impose) et quelques secondes
ensuite, puisqu'il reprend son cache. `node pennylane.js --recomposer` refait
les liens sans un seul appel, si la forme de l'adresse doit changer.

## Un dépôt s'ajoute, il ne remplace plus

Depuis le 16/12/2026, déposer un fichier dans une case de la page ne fait plus
disparaître le précédent. Le document de la case (collection `depots` de la
base de la page) garde sa forme : en tête, le dernier fichier déposé — c'est
lui que la reconstruction relève — et, dans `historique`, tous les dépôts
d'avant, du plus ancien au plus récent, chacun avec son nom, sa taille, sa date
et l'identifiant de son fichier dans le magasin de la page.

Une sixième case, « Balances âgées remises aux commissaires », reçoit les
classeurs remis, un par arrêté. C'est un rangement : la construction ne lit
pas `depot-classeurs/remis/` et aucun chiffre n'en dépend. Les y déposer ne
fige rien ; ils servent de base pour garder la même ligne d'un arrêté à
l'autre. Pour en reprendre un dans la mémoire des classeurs, c'est
`classeurs/reprendre.py`, à la demande et jamais d'office.

Trois documents de la même collection n'ont pas de case à l'écran :
`base-lettrage`, `base-classement` et `base-dates`. Ce sont les copies de
`depot-classeurs/*.json`, qui ne survivaient pas à un changement de machine.
Chacun dit dans `va` où le fichier se repose. Après une reprise par
`reprendre.py`, la copie est à refaire.

`node essais/casdepot.js` rejoue le tout dans la page avec un faux magasin.

## Vos décisions de classement

Tout ce que vous complétez dans la page vit dans la base de l'artefact,
collection `complements`. Elle se lit directement, sans export de votre part.

`complements.json` n'en est qu'un **instantané** de secours, pour que la
chaîne tourne même sans accès à l'artefact. La construction affiche sa date et
réclame un rafraîchissement au-delà de vingt-quatre heures : il s'écrit en
lisant la collection `complements` et en posant un tableau JSON d'objets
`{cle, dispositif, compte, tiers, facture, quand}`.

Un rafraîchissement déplace les lettrages, donc les clés de créance. La chaîne
le sait : elle retrouve une décision dont le lettrage a changé, et annonce
combien elle en a repris, combien étaient perdues. Ce chiffre est à lire à
chaque construction.

## Les mandats GoCardless

L'export GoCardless arrive en PDF. Trois étapes :

```
pdftotext -bbox-layout gocardless.pdf tout.xml
python3 gocardless/lire-pdf.py tout.xml brut.tsv
python3 gocardless/table.py brut.tsv gocardless.json
node gocardless/mandats.js gocardless.json mandats.json
```

Le rapprochement se fait par **numéro de facture d'abord**, puis e-mail, puis
nom et prénom — le numéro désigne la créance, les deux autres seulement le
client.

## Le grand livre doit être complet

L'export Pennylane doit porter **toutes les lignes, lettrées et soldées
comprises** — pas seulement les créances encore ouvertes.

Pourquoi : une facture de mai, encore due au 30 juin, encaissée en août,
disparaît d'un extrait des seules créances ouvertes. Elle en disparaît sur ses
DEUX jambes — ni la facture, ni son règlement — et rien ne distingue alors
« cette facture n'a jamais existé » de « cette facture a été soldée avant
l'export ». Tout arrêté passé est donc amputé : au 30/06/2026, l'extrait
filtré donnait 12 113 392 € là où le grand livre complet en donne
15 090 860 €, soit 2 977 468 € de moins.

Comment reconnaître un extrait filtré : grouper les écritures par
(compte + code de lettrage) et compter celles dont le net débit−crédit est
nul. Dans un grand livre complet, le lettrage soldé est le cas majoritaire ;
dans l'extrait déposé jusqu'au 27/10/2026, **aucun** des 1 251 groupes ne
l'était. Deux autres traces disent la même chose : un taux d'encaissement
apparent absurde (11,9 % sur juillet-octobre) et un taux qui DÉCROÎT avec
l'âge des créances, alors que les vieilles devraient être les mieux encaissées.

Ce que le complet coûte : 38 288 écritures au lieu de 16 151, trois minutes de
construction au lieu de quatre-vingt-quinze secondes, un `balance.json` de
14 Mo au lieu de 6, et surtout — le lettrage changeant avec le fichier — une
partie des compléments à repasser : 40 sur 60 ont été repris à la bascule.

Une limite à connaître : l'export part du 01/07/2025, et tout ce qui précède y
arrive en report à nouveau. La chaîne les redate depuis le « Libellé de
ligne », ce qui garde l'ancienneté juste, mais **aucun arrêté antérieur au
01/07/2025 n'est calculable** depuis ce fichier.

## Le grand livre, demandé directement à Pennylane

`node grand-livre-pennylane.js` demande à Pennylane le même export « grand
livre » que celui qui se dépose à la main, l'attend (une minute et demie), le
télécharge, et le met au format des deux dépôts : `balance-nouvelle.xlsx`
(feuille « Grand livre - Clients », comptes 411) et `grand-livre-complet.xlsx`
(feuille « Grand livre », tous les comptes).

Il ne porte **aucune règle de calcul** : il change la provenance du grand
livre, pas la balance. Par défaut il écrit dans `depot-pennylane/grand-livre/`
et **ne touche pas aux dépôts** ; `--deposer` les remplace, après avoir gardé
les précédents dans `depot-pennylane/grand-livre/avant/`.

Deux écarts de forme entre cet export et celui fait à la main, et deux
seulement :

- **le numéro de compte** : l'export à la main l'écrit sur 13 caractères au
  moins, complété de zéros (`41102IPO00100`) ; celui-ci le rend tel qu'il est
  saisi (`41102IPO001`). Le script complète — décisions, compléments et
  arrêtés publiés sont accrochés au compte sur 13 caractères ;
- **le signe « ↔ »** de la colonne « Let. » : l'export à la main l'ajoute aux
  lettrages qui touchent un exercice antérieur. Le calcul ne lit que la
  lettre ; le script ne l'invente pas.

Les lettres ne sont pas des identifiants : Pennylane les attribue dans
l'ordre, compte par compte, et un lettrage nouveau décale les suivants. C'est
vrai des deux exports.

Ce qui a été vérifié le 22/12/2026, sans rien publier :

- ligne à ligne contre le dépôt du 14/12/2026 : mêmes 24 colonnes, 39 853 des
  39 859 lignes clients retrouvées ; les 6 autres et les 161 nouvelles sont des
  écritures passées ou modifiées en comptabilité entre-temps ;
- essai de forme pur — le dépôt du 14/12 réécrit par le script, flèches
  retirées, arrêté au 30/11/2026 : **zéro cellule différente** sur
  39 477 lignes × 56 colonnes ;
- arrêté au 30/06/2026 refait depuis l'export direct : identique à l'arrêté
  publié, reste dû et montant à provisionner au centime ;
- arrêté au 30/11/2026 refait depuis l'export direct : il s'écarte de l'arrêté
  publié, et chaque écart est sur un compte où la comptabilité a bougé après
  le 14/12 — un règlement daté de novembre saisi depuis, et des pointages
  faits depuis entre deux écritures anciennes.

Ce dernier point est la limite à connaître : Pennylane rend le lettrage
**tel qu'il est le jour de l'export**, sans sa date. Un arrêté déjà publié
ne doit donc pas être refait depuis un grand livre plus récent — la relève ne
le fait pas : un arrêté dont le fichier existe n'est jamais reconstruit.

## La facturation, demandée directement à Sellsy

`facturation-sellsy.js` lit dans Sellsy toutes les factures et tous les
avoirs, et les écrit au format exact des deux exports déposés à la main
(`sellsy.csv`, 22 colonnes ; `avoirs.csv`, 14 colonnes). Il ne porte aucune
règle de calcul : il change la provenance de la facturation, pas la balance.

```
node facturation-sellsy.js              # lit Sellsy, écrit dans depot-sellsy/direct/
node facturation-sellsy.js --deposer    # remplace les deux dépôts (les précédents sont gardés)
```

L'accès passe par l'identifiant Sellsy posé sur l'environnement : il n'est
ni dans le dépôt de code ni dans le script, et le script ne fait que lire.

Ce qu'il faut savoir :

- **Les brouillons restent dehors**, comme dans les exports.
- **« Rapprochement bancaire » sort vide** : Sellsy ne rend pas cette colonne
  par cette voie. La construction de la balance ne la lit pas.
- **La facture parente d'un avoir** se demande avoir par avoir (un quart
  d'heure la première fois). Elle est gardée dans `parentes.json` ; ensuite
  seuls les avoirs nouveaux sont demandés (trois minutes en tout).
- **Un avoir rattaché à plusieurs factures** (14 sur 3 675) : l'export n'en
  nomme qu'une. On garde celle que le dernier export nommait ; pour un avoir
  nouveau, la colonne reste vide et le relevé le signale — rien n'est choisi.
- **L'ordre des lignes est celui du dernier export**, les nouvelles factures
  à la suite. Un même numéro Zoho est parfois porté par plusieurs factures
  Sellsy (164 numéros), et la construction retient la première lue : une
  facture qui arrive ne prend ainsi jamais la place d'une facture déjà retenue.

Vérifié le 22/12/2026 contre les exports déposés le 14/12 :

1. les 16 807 factures et les 3 675 avoirs du dépôt sont tous retrouvés ;
   34 factures et 23 avoirs sont nouveaux ;
2. les seules valeurs différentes sont ce qui a bougé dans Sellsy depuis
   (statut et montant dû de 174 factures réglées ou échues) et de la
   présentation que la construction ne lit pas (civilité devant le nom,
   contact) ;
3. l'arrêté du 30/06 et celui du 30/11, refaits avec cette lecture, sont
   identiques aux publiés : aucune cellule ne diffère ;
4. la balance du jour, refaite avec le grand livre de Pennylane et cette
   lecture, garde le même reste dû et le même montant à provisionner ; les
   factures émises depuis le 14/12 y sont classées et datées (une seule
   créance reste « À classer », contre vingt et une).

### Un arrêté plus récent que le grand livre déposé

`arreter.sh` coupe le grand livre **déposé**. Si la date demandée est
postérieure à sa dernière écriture, il rendrait l'état du dépôt simplement
vieilli — pas une image à date. Dans ce cas :

```
node grand-livre-pennylane.js --vers /chemin/gl
node facturation-sellsy.js    --vers /chemin/sellsy
bash arreter-direct.sh 2026-12-22 /chemin/gl/balance-nouvelle.xlsx /chemin/sellsy
```

Même construction, mêmes règles ; seuls le grand livre et les deux exports
Sellsy viennent de la lecture directe. Les dépôts ne sont pas touchés et la
balance du jour reste celle du grand livre déposé.

Fait une fois, le 23/12/2026, pour l'arrêté du 22/12/2026 qu'elle a demandé
depuis la page alors que le dépôt datait du 14/12. Contrôles `controle-ae.js`
et `controle-fi.js` verts, les huit arrêtés déjà publiés inchangés au bit
près, la balance du jour inchangée en reste dû et en montant à provisionner.
Deux limites de cet arrêté, dites dans le compte rendu :

- une créance ressort « à compléter » sur un compte où un pointage posé en
  comptabilité après le 14/12 a retiré la facture dont elle héritait son type
  de financement ;
- les factures d'alternance émises après le dépôt des échéances n'ont pas de
  dates de contrat : elles se datent à leur date de facture, donc échues tout
  de suite. Sans effet sur la provision (moins de 121 jours).

Ce qui reste à déposer à la main : le fichier des échéances de l'alternance
(export du financeur), qui n'est ni dans Pennylane ni dans Sellsy, et les
factures Zoho, une fois pour toutes (ci-dessous).

## Les factures Zoho, déposées sur la page

Zoho n'émet plus de factures, mais les siennes vivent encore au grand livre
sous des numéros « FA-… », « DV-… ». La page a une case **« Facturation Zoho —
factures »** : on y dépose les exports Zoho, en `.xlsx` ou en `.csv`, tels que
Zoho les rend.

**Ces fichiers sont conservés, pas lus.** Sa décision du 22/12/2026 : « Garde
les date actuelles mais dépose les fichiers sur l'appli ». `construire.js`
n'ouvre pas `depot-zoho/` : aucune date, aucun type n'en vient, et la balance
est la même avec ou sans eux.

- **Plusieurs fichiers, côte à côte.** Zoho plafonne un export à 10 000
  lignes. Chaque fichier déposé garde son nom et a son propre document dans la
  base (`depots/zoho-factures--<nom>`) : la relève, qui prend chaque document
  de la collection et l'écrit à son `va`, les range tous dans `depot-zoho/`.
- Ses trois exports du 22/12/2026 y sont déposés : `Factures_6.xlsx`,
  `Facture_15.xlsx`, `Facture_16.xlsx` — 10 731 factures distinctes, du
  12/10/2018 au 01/12/2023. Les factures Zoho émises ensuite, jusqu'au passage
  à Sellsy, n'y sont pas.

Pourquoi ils ne sont pas lus — mesuré le 22/12/2026, sur des arrêtés refaits
à part :

1. leur type de client déplaçait 1 279 écritures déjà classées (Zoho dit
   « B2C » d'une facture CPF) ;
2. leurs seules dates de formation redataient environ 1 260 écritures
   anciennes, presque toutes soldées, et faisaient changer de tranche trois
   créances non soldées (`FA-770-00245`, `FA-770-00255`, `FA-550-3957`) : le
   montant à provisionner du 30/06 en était déplacé, ce que sa règle exclut.

La lecture « dates seules », essayée puis retirée, reste dans l'historique du
dépôt de code.

## Le détail du classeur ne porte que la balance

> « Dans le détail ligne à ligne il ne doit y avoir que les lignes prises en
> compte dans la balance âgée » — « créance ouverte totalement ou
> partiellement et paiement non pointé, ou ceux qui pointent partiellement les
> factures partiellement soldées. » — 16/12/2026

Le grand livre déposé reste complet, et les données servies à la page aussi :
c'est le classeur téléchargé qui change. Son onglet « Détail ligne à ligne »
garde toute ligne non pointée, et toute ligne d'un lot de lettrage qui porte
encore une créance au reste dû non nul. Il ne sort que les lots entièrement
pointés et soldés, dont la somme est nulle : le total de l'onglet retombe sur
le reste dû de la balance, au prorata près (quelques centimes). Le sommaire et
l'onglet des règles comptent ces lignes-là, et elles seules. La sélection à
l'écran, elle, s'exporte telle quelle. Le code est dans `page-apres.html`,
`lignesDeLaBalance()`.

Une conséquence à connaître pour `classeurs/reprendre.py` : un classeur remis
à partir du 16/12/2026 ne porte plus les lots soldés, donc plus leur lettrage
à cette date. Les classeurs remis avant gardent le détail complet.


## La colonne « Provision réelle » du détail

Sa demande du 16/12/2026 : « ajoute une colonne Provision reel qui ns fait
tomber sur le montant a provisionner effectif ».

« Provision de la créance » répète la provision sur chaque écriture de la
créance — la facture et chacun de ses règlements : l'additionner compte la même
provision plusieurs fois. « Provision réelle », dernière colonne du détail,
la porte **une seule fois par créance** et vaut 0 sur ses autres écritures. Sa
somme est le total de « À provisionner ».

Le montant est celui que `provisions()` compte, lu sur la première écriture de
la créance dans le grand livre ; il se pose sur cette écriture, ou, si une
sélection l'a écartée, sur la première écriture de la créance qui reste
(`provisionReelle()` dans `page-apres.html`). Vérifié aux arrêtés du 30/06 et
du 30/11/2026 et sur la balance du jour : écart nul avec le tableau.

## Le chatbot « Une question ? »

Sa demande du 17/12/2026 : « construit moi un chatbot sur l'artfact qui rp à tt
les aspect de construction et d'analyse ( contente toi dddes données sur
l'arfact et pas ton analyse ) », avec une bulle « Une question ? » en bas à
droite.

La bulle n'apparaît que sur l'artefact publié, et seulement si la page peut
interroger Claude (capacité `sample`). Chaque question part sur le compte Claude
de la personne qui regarde ; la première lui demande son accord. La page
n'appelle jamais Claude au chargement.

Le chatbot ne reçoit que la question, une consigne, et ce que huit fonctions de
la page lui rendent : `synthese`, `provision`, `regles`, `chercher`, `creances`,
`facture`, `repartition`, `arretes` (`cbOutils()` dans `page-apres.html`). Elles
lisent les tableaux de l'écran — `synthRows()`, `provisions()`,
`provisionParFenetre()`, `provLigne()` — et les fichiers des arrêtés ; elles ne
recalculent rien. La consigne (`cbConsigne()`) lui interdit tout avis et toute
connaissance extérieure, impose « type de client » et « type de financement »,
et de nommer les factures derrière chaque nombre.

L'essai se fait sur `essais/index3.html`, qui porte un faux Claude : il exécute
l'outil qu'on lui désigne et échoue avec le code qu'on lui demande. Une vraie
réponse de Claude ne se teste que sur l'artefact publié. La publication doit
redéclarer toutes les capacités de la page, `sample` compris.

## Publier : plusieurs envois

La page, ses données et les arrêtés pèsent ensemble plus de 80 Mo, pour une
limite de **64 Mo par envoi** et de 16 Mo par fichier. Un envoi unique serait
refusé. On publie donc d'abord les arrêtés, deux ou trois par envoi, puis
`balance.json` et `tableur.min.js` EN DERNIER — ainsi la page ne pointe jamais
vers un arrêté qui n'est pas encore en ligne. Les fichiers qu'un envoi ne
nomme pas sont conservés : c'est ce qui rend le découpage possible.

## Arrêter la balance à une date

```
bash arreter.sh 2026-09-30
```

Dépose `art/arretes/balance-2026-09-30.json`, que la page sert sous son choix
« Balance arrêtée au ». Compter trois minutes par date.

**Arrêter n'est pas filtrer.** Le script coupe le grand livre à la date
demandée et refait TOUT — lettrage, rapprochement, imputation au prorata,
ancienneté. Une facture réglée le 15 octobre redevient due, et son règlement
n'existe pas encore. C'est exactement ce que la chaîne aurait produit ce
jour-là, et c'est la seule façon qu'un arrêté se justifie devant un
commissaire aux comptes. Masquer les écritures postérieures laisserait le
reste dû tel qu'il a été calculé aujourd'hui : on obtiendrait une balance qui
ressemble au 30 septembre sans en être une.

Le travail se fait dans un dossier temporaire : la balance du jour, ses
fichiers et son classeur ne sont jamais touchés.

Après avoir ajouté une date, relancer `node construire.js` : la liste des
arrêtés est scellée dans la page à la construction, avec la signature de
chaque fichier — sans ce passage, la nouvelle date n'apparaît pas dans le
choix. Et publier **tous** les `art/arretes/*.json`, pas seulement le nouveau :
un `files` incomplet retire les arrêtés déjà publiés.

Une date demandée depuis la page (champ « ou … Arrêter à cette date ») est
enregistrée dans `demandes/arrete` et construite par la relève horaire.

## Vérifier

```
cd essais
for f in cas*.js; do node $f; done
```

Neuf jeux de cas, cent vingt-quatre vérifications. Ils portent sur les règles
qui ont été remises en cause au moins une fois : l'échéance lue dans la colonne
AA, l'apprentissage par compte, l'unanimité, les compléments, l'orthographe des
dispositifs, le contrat des colonnes.

Les autres essais demandent un navigateur (Playwright) et contrôlent le
classeur téléchargé depuis la page :

| | |
|---|---|
| `controle-ae.js` et `controle-fi.js` | prennent un fichier en argument : `node essais/controle-ae.js art/arretes/balance-2026-09-30.json` |
| `verifbal.js` | les deux balances âgées : colonnes et dépliement |
| `verifpaie.js` | l'onglet « Montants non lettrés » |
| `verifexc.js` | le filtre « comptes en excédent de trésorerie » |
| `ecartunanime.js` | ce qu'un changement de règle déplace, créance par créance |
| `ecartecheance.js` | ce qu'un changement de barème déplace, tranche par tranche |

Les deux derniers prennent deux `balance.json` et disent ce qui a bougé entre
eux. À lancer avant toute livraison qui change une règle.
