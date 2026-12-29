# Moteur de flûte 0.9.0 : résultats mesurés

A = ancien moteur, B = version 0.8.0, C0 = 0.9.0 avant les dernières corrections, C = version 0.9.0. Mêmes
notes, même tempo, mêmes classes que « Écouter », et maintenant **même salle calculée** pour toutes (elle est
tirée au hasard : avant, deux rendus n'étaient pas tout à fait comparables). Chaque case donne **médiane /
pire cas (mesures conformes)**. Mesuré le 25 décembre 2026 avec les scripts de ce dossier.

**Correction des résultats précédents.** Au-delà de 64 notes programmées d'avance, le moteur coupait les plus
anciennes, même si elles ne sonnaient pas ensemble. Dans les séries de liaisons (80 notes d'un coup), 8 liaisons
sur 40 étaient muettes et comptées comme réussies. La limite est corrigée, la série mesurée en deux fois, et
`measure.py` refuse désormais une note muette. L'extinction de « 98 ms » était elle aussi un artefact de mesure.

## Niveau 1 : fonctionnel

| Domaine | Indicateur | Cible | Résultat (C) | Statut |
|---|---|---|---|---|
| Tests | vitest, Python (2 suites), types, construction | tous | 277 + 20, tous passent | réussi |
| Endurance | lecture continue dans l'application, 30 min | aucun arrêt, clic ou fuite | 59 relevés : 0 clic, 0 arrêt, 0 erreur, crête 0,43, plus long trou 0,05 ms (détail ci-dessous) | réussi |
| Endurance | 120 notes, puis 541 notes en 58 s | aucun clic | 0 clic | réussi |
| Endurance | 30 × lecture / arrêt | aucun clic | 0 clic, mémoire 25,4 → 26,0 Mo | réussi |
| Endurance | 10 ouvertures de partitions | mémoire stable | 10,4 → 13,1 Mo (22 Mo à l'ouverture de Carmen, rendus ensuite) | réussi |
| Banques | 10 changements VSCO ↔ Philharmonia, vrai zip importé | la banque choisie joue | 10 / 10, 736 prises importées en 2 s | réussi |
| Démarrage | clic → premier son, prises en mémoire | ≤ 150 ms | 88 ms, au pire 111 (hors latence de la carte son) | réussi |
| Hors ligne | réseau coupé après une première écoute | joue | joue, sans avertissement | réussi |
| Erreurs | prises introuvables | repli annoncé | ancien moteur + message | réussi |

| Lecture continue (Chromium, 2 022 notes) | Début | 10 min | 20 min | 30 min |
|---|---|---|---|---|
| Mémoire de la page (Mo) | 54,2 | 54,2 | 54,2 | 57,5 |
| Mémoire de Chromium entier (Mo) | 788 | 813 | 815 | 810 |
| Clics | 0 | 0 | 0 | 0 |
| Processeur | 33 % | 27 % | 27 % | 27 % |

L'horloge du son s'est décalée peu à peu de 127 ms en 30 minutes par rapport à celle de l'ordinateur (0,007 %) ;
sans effet entre les instruments, qui suivent tous l'horloge du son. Les blocages de l'écran (3,8 s au plus) ont
tous lieu à l'ouverture de la partition de 450 mesures, pendant la première demi-minute à une exception près (0,05 s).

## Niveau 2 : acoustique

| Domaine | Indicateur | Cible | A | B | C0 | C | Statut (C) |
|---|---|---|---|---|---|---|---|
| Signal | clics, 6 séries de mesure | 0 | 136 | 11 | 0 | 0 | réussi |
| Signal | clics, 10 phrases | 0 | 18 | 0 | – | 0 | réussi |
| Signal | crête ; échantillons ≥ 1 | < 1 ; 0 | 0,8 ; 0 | 0,8 ; 0 | 0,8 ; 0 | 0,8 ; 0 | réussi |
| Signal | signal/bruit des prises brutes | ≥ 45 dB | – | – | – | 77 / 80 (médiane 72 ; 3 prises graves à 23, 27 et 42) | échoué |
| Timbre | niveau entre demi-tons | ≤ 1,5 dB | 0,6 / 2,1 (37/39) | 0,3 / 2,2 (38/39) | 0,3 / 0,9 (39/39) | 0,3 / 0,9 (39/39) | réussi |
| Timbre | centre spectral entre demi-tons | ≤ 15 % | 1,5 / 52,4 (36/39) | 1,3 / 49,4 (36/39) | 1,5 / 21,6 (35/39) | 1,5 / 14,8 (39/39) | réussi, de peu |
| Timbre | harmoniques 2 à 5 entre demi-tons | – | 1,1 / 23,8 dB | 0,7 / 18,2 | 1,0 / 5,5 | 1,0 / 4,9 | – |
| Nuances | p→mp, mp→mf, mf→f | ≥ 2 dB | 4,8 ; 4,3 ; 5,4 | 4,7 ; 4,4 ; 5,3 | 4,9 ; 4,5 ; 5,3 | 4,9 ; 4,5 ; 5,3 (48/48) | réussi |
| Nuances | p→f | ≥ 8 dB | 14,5 | 14,5 | 14,8 | 14,7 (16/16) | réussi |
| Nuances | brillance de f par rapport à p | > 0 % | −0,2 (7/16) | 22,7 (15/16) | 12,2 (13/16) | 13,4 (13/16, pire −0,7) | échoué |
| Hauteur | justesse | ≤ 5 cents | 1,8 / 7,8 (35/40) | 1,9 / 7,3 (29/40) | 0,7 / 4,8 (40/40) | 0,6 / 3,8 (40/40) | réussi |
| Hauteur | transposition | ≤ 2 demi-tons | – | 2 | 2 | 2, toujours affichée | réussi |
| Détaché | départ | ≤ 20 ms | 42 / 81 (0/36) | 18 / 109 (22/36) | 6 / 27 (33/36) | 5 / 9 (36/36) | réussi |
| Détaché | durée | ± 20 ms | 19 / 57 (20/35) | 94 / 156 (2/35) | 9 / 54 (26/35) | 4 / 33 (34/35) | 1 échec, assumé |
| Détaché | son restant avant la note suivante | ≤ −20 dB | −20,0 (17/35) | −28,2 (35/35) | −24,3 (32/35) | −24,8 (34/35) | 1 échec (−19,4) |
| Legato droit | creux ; pic | ≤ 3 ; ≤ 2 dB | 0/40 ; 22/40 | 37/40 ; 31/40 | 39/40 ; 38/40 | 38/40 ; 38/40 (pires 3,7 et 2,2) | 2 échecs légers |
| Legato vibré | creux ; pic | ≤ 3 ; ≤ 2 dB | 0/40 ; 22/40 | 29/40 ; 26/40 | 33/40 ; 21/40 | 29/40 ; 23/40 | échoué, voir plus bas |
| Couverture | 40 demi-tons × 3 jeux × 4 nuances | 100 % | – | – | – | 480 / 480, remplacements affichés | réussi |

Sur trois tirages de salle, C donne : centre spectral 39/39 à chaque fois (pire cas 14,8 ; 11,8 ; 14,4 %),
départs 36/36, durées 34/35. C0 : 35, 38 et 37 sur 39 ; durées 26/35.

### Les 9 notes détachées

Durée demandée : 200 ms de son. Écarts en millisecondes.

| Note | Prise (la même avant et après) | Départ avant → après | Durée avant → après | Cause |
|---|---|---|---|---|
| Mi4 mf | Mi4 vibrée tenue | +25 → +5 | 173 → 193 | repères de la prise calculés sur 5 s, pas sur les 0,2 s jouées |
| La4 p | La4 détachée 2 | +14 → +6 | 176 → 184 | prise prolongée dans la partie qui faiblit |
| Mi♭5 p | Mi5 p tenue | +13 → +9 | 236 → 182 | repère de fin trop tardif |
| Fa♯5 p | Mi5 p tenue | +5 → +1 | 254 → **233** | idem ; la fin naturelle de cette prise est longue, elle n'est pas coupée |
| Sol♯5 f | La5 détachée 1 | +8 → +7 | 228 → 193 | prolongation mal placée |
| La5 p | La5 détachée 2 | +27 → +7 | 179 → 197 | trois reprises amplifiées de 1,5 dB chacune : la note enflait après un creux de 9 dB |
| Si♭5 mf | La5 détachée 1 | +5 → +5 | 147 → 198 | prise prolongée dans la partie qui faiblit |
| Mi♭6 p | Mi6 p tenue | +11 → +1 | 167 → 202 | repères de la prise entière |
| Mi6 mf | Mi6 détachée 2 | +5 → +5 | 170 → 196 | prise prolongée dans la partie qui faiblit |

Contrepartie : une prise détachée trop courte n'est plus étirée de force ; au-dessus de Sol4, une prise tenue la
remplace une fois sur quatre (une sur cinq avant).

### Les deux sauts de timbre du grave

| | Do♯4 → Ré4 | Si♭4 → Si4 |
|---|---|---|
| Prises | Do4 vibrée (+1) → Mi4 vibrée (−2) | La4 vibrée (+1) → Do5 vibrée (−1) |
| Centre spectral, 3 salles : avant | 15,2 ; 8,7 ; 14,3 % | 21,6 ; 18,3 ; 21,7 % |
| après | 14,8 ; 9,9 ; 14,4 % | **5,1 ; 1,3 ; 3,8 %** |
| Harmoniques 2 à 5 : avant → après (pire des 3) | 2,1 → 2,5 dB | 3,7 → 1,7 dB |
| Niveau (pire des 3), après | 0,4 dB | 0,3 dB |

**Si♭4 → Si4 est corrigé. Do♯4 → Ré4 ne l'est pas** : il passe sous 15 %, mais presque comme avant ; les 20,4 %
relevés d'abord venaient en partie du tirage de la salle. Do4 et Mi4 sont deux enregistrements au timbre
différent, joués à +1 et −2 demi-tons : il faudrait une prise de Ré4.

Cause : le timbre des prises graves change pendant les 5 s de l'enregistrement (La4 : centre à 1,39 puis
1,83 fois la fondamentale), alors que la correction de salle portait sur la moyenne. Essayé : corriger
cette lente dérive jusqu'à Do5 (38/39, un nouveau saut Do♯5 → Ré5 à 15,8 %) puis jusqu'à Mi5 (39/39, retenu). Les prises
au-dessus de Mi5 sont inchangées, au bit près.

### Les 40 liaisons vibrées, une à une (`liaisons.py`)

Chaque défaut est comparé au milieu de notes vibrées tenues, **sans liaison** : au-delà du 95ᵉ centile de ce
témoin, l'écart ne s'explique plus par le vibrato. Le timbre est corrigé de l'écart entre les deux mêmes notes
jouées séparément.

| Défaut au-delà du témoin | B | C0 | C | Lecture |
|---|---|---|---|---|
| Niveau | 12 | 7 | 7 / 40 | surtout autour de Ré4 et Ré5 ; parfois dans une même prise : c'est alors le vibrato du flûtiste |
| Timbre | – | – | 21 / 40 | deux prises différentes sous la même liaison : limite de la banque |
| Rupture du vibrato | 14 | 3 | 3 / 40 | Sol5→Sol6, Do6→Mi♭6, Do7→Do6 |
| Double attaque | 14 | 8 | 5 / 40 | Mi4→Ré4, La4→Si4, Ré6→Ré5, Mi6→Do6, Do6→La6 |
| Rupture de continuité | 2 | 3 | 3 / 40 | descentes vers Do6 depuis Ré6, Mi6 et Sol6 |
| Aucun défaut | – | – | 12 / 40 | |

La méthode du timbre a changé en cours d'analyse : B et C0 n'ont pas été recomptés pour lui. Ces chiffres disent
ce qui dépasse le hasard, pas ce qui s'entend : seule l'écoute le dira. Les anciens indicateurs (creux, pic) restent en échec,
mais ils échouent aussi sans aucune liaison (134/180 et 94/180). C a 4 creux conformes de moins que C0 et 2 pics de plus.

**Aucune liaison n'est enregistrée dans la banque.** Le passage est un fondu de 21 ms entre deux notes jouées
séparément : ce n'est pas un legato acoustique authentique, et l'écran « Ma flûte » le dit. Pour aller plus loin, il faut de
nouvelles prises : intervalles liés enregistrés, au moins de la seconde à la quinte, en montant et en descendant, p et f.

## Échecs restants

| Écart | Cause probable | Où | Piste |
|---|---|---|---|
| Do♯4 → Ré4 : timbre au bord du seuil | prises Do4 et Mi4 différentes | prises | enregistrer Ré4 |
| Liaisons vibrées | aucune liaison enregistrée | `enterSlur` | enregistrer des intervalles liés |
| Durée de Fa♯5 p (+33 ms) | fin naturelle longue | prise Mi5 p | détachées p enregistrées à Mi5 et Mi6 |
| Son restant : 1 sur 35 (−19,4 pour −20) | résonance de la prise et de la salle | prises | sans gravité en principe |
| Brillance f/p : 3 sur 16, dans l'aigu | au-dessus de Do♯6, presque toute l'énergie est dans la fondamentale | prises | aucune (écart de −0,7 % au pire) |
| Signal/bruit : 3 prises graves | fichiers presque sans silence, bruit mal mesurable | `flute_library.py` | ces prises sont pénalisées dans le choix |
| Flux spectral, gamme lente | 0,105 (A), 0,160 (B), 0,183 (C) : timbre un peu plus changeant | `enterSlur` | à trancher à l'oreille |

**Simulé, et annoncé comme tel** : mezzo-piano tenu ; forte vibré ; liaisons.

## Compatibilité réellement testée

| Environnement | Ce qui a été fait | Résultat |
|---|---|---|
| Chromium (Playwright) | tous les scénarios ci-dessus | réussi |
| Firefox 162, Linux | boutons réels, sortie audio analysée ; hors ligne, serveur arrêté ; rendu comparé à Chromium | réussi : 0 clic, écart médian 0,1 à 0,4 dB |
| WebKitGTK 2.52, Linux (famille de Safari, pas Safari) | boutons réels ; rendu comparé | réussi : 0 clic, écart médian 0,1 dB ; hors ligne non testé |
| Safari 27.2, macOS 15.8.3 Intel | boutons réels, sortie audio analysée ; hors ligne, serveur arrêté ; rendu comparé | réussi : 0 clic, 80 prises gardées, écart médian ≤ 0,1 dB |
| Application Mac, macOS 15.8.3 Intel | en ligne, puis ses serveurs rendus injoignables : 94 prises décodées, écran « Ma flûte », morceau entier, arrêt et 5 relances | réussi : 0 clic, 0 erreur, relance en 73 à 122 ms |
| Application Mac 0.9.0, Apple M1 | installée par l'utilisateur : morceau entier, données conservées, hors ligne, import du zip Philharmonia | réussi, constaté par l'utilisateur (pas de mesure du signal) |
| Import Philharmonia dans Safari | non testé | non testé |
| iPhone, iPad, Android, Windows | non testés | non testé |

L'application Mac d'essai contient un script qui appuie sur les boutons, absent de la version livrée. Le Mac de
GitHub n'a pas de haut-parleur : le signal est mesuré, pas écouté.

## Niveau 3 : musical

**Pas atteint.** Premier retour, celui de l'utilisateur sur la 0.9.0 : « le son ne s'est pas amélioré pourtant ». Aucune
réponse au test d'écoute n'a encore été recueillie, et aucune mesure ne la remplace. Le test d'écoute
(`ecoute.py`, `ecoute.html`, `depouillement.py`), sa couverture des défauts ci-dessus (`couverture.py`) et le bilan en
trois parties sont dans `RAPPORT.md`.

## 0.10.0 : liaisons et phrasé, d'après un vrai flûtiste

Mesuré le 29 décembre 2026 (Chromium). Modèle : 7 phrases liées du Philharmonia (mezzo-forte), relevées par
`phrases_reelles.py` ; le moteur rejoue **les mêmes notes aux mêmes instants**, et le même relevé est fait sur son rendu.

| | Vrai flûtiste | 0.9.0 VSCO | 0.9.0 Philharmonia | 0.10.0 VSCO |
|---|---|---|---|---|
| Creux au passage d'une note liée, médiane (dB) | −9,7 | −1,6 | −3,4 | −7,5 |
| Temps passé sous −3 dB (ms) | 45 | 0 | 10 | 45 |
| Volume selon la hauteur (dB par demi-ton) | +0,35 | +0,09 | +0,17 | +0,27 (phrasé) |

**Un critère était faux.** Le cahier des charges demandait un creux ≤ 3 dB dans les liaisons, comme dans une note tenue. Le
flûtiste en fait 9,7 : ses doigts bougent. En visant 3 dB, les versions précédentes rendaient les liaisons trop lisses. La
0.10.0 échoue donc exprès à cet indicateur (0 / 40, creux médian 8,1 dB en son droit et 8,8 en son vibré) et à l'indicateur
« creux » de `liaisons.py` (40 / 40 au-delà du témoin, contre 3). Les réattaques parasites tombent de 5 à 1. Tous les
autres indicateurs à cible de `measure.py` sont inchangés ou meilleurs, sans clic.

**Phrasé** (`src/lib/phrasing.ts`, réglable dans le lecteur) : seule la pente du volume avec la hauteur est mesurée. L'arche des
phrases, les appuis, la respiration (0,18 s au plus) et l'élargissement final sont des choix d'interprétation prudents : ces
exercices ne permettent pas de les mesurer. Menuet : volume réparti entre −3,1 et +2,8 dB (5–95 %), durée 27,7 → 28,2 s.

**Philharmonia, deux défauts corrigés.** Les prises vibrées étaient annoncées et traitées « sans vibrato » : le vibrato est
maintenant écouté dans chaque prise (143 des 147 prises que l'analyse indépendante mesure au-dessus de ±8 cents sont reconnues ; 1 des
178 sous ±4 cents l'est à tort). Et 176 prises sur 368 contrôlées ont une cassure de montage dans leur résonance, d'où un
claquement après la note (6 dans le menuet et la habanera) : la résonance s'arrête juste avant, 0 clic.

Limites : un seul flûtiste, des exercices (pas un morceau), et **personne n'a encore écouté la 0.10.0**.
