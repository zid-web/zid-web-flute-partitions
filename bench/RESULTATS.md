# Moteur de flûte 0.9.0 : résultats mesurés

A = ancien moteur, B = version 0.8.0, C = version 0.9.0. Mêmes notes, même tempo, mêmes classes que
« Écouter ». Chaque case donne **médiane / pire cas (mesures conformes)**. Mesuré le 25 décembre 2026
avec les scripts de ce dossier ; la salle calculée est tirée au hasard, deux rendus identiques diffèrent
donc de 0,3 dB en médiane.

## Niveau 1 : fonctionnel

| Domaine | Indicateur | Cible | Résultat (C) | Statut |
|---|---|---|---|---|
| Tests | vitest, Python (2 suites), types, construction | tous | 269 + 20, tous passent | réussi |
| Endurance | lecture continue dans l'application, 30 min | aucun arrêt, clic ou fuite | essai en cours | en cours |
| Endurance | 120 notes, puis 541 notes en 58 s | aucun clic | 0 clic, crête 0,42 | réussi |
| Endurance | 30 × lecture / arrêt | aucun clic | 0 clic, mémoire 25,5 → 26,1 Mo | réussi |
| Endurance | 10 ouvertures de partitions | mémoire stable | 10 → 13 Mo (avant correction : +9 Mo à chaque ouverture) | réussi |
| Banques | 10 changements VSCO ↔ Philharmonia, vrai zip importé | la banque choisie joue | 10 / 10, 736 prises importées en 4 s | réussi |
| Démarrage | clic → premier son, prises en mémoire | ≤ 150 ms | 96 ms, au pire 120 (hors latence de la carte son) | réussi |
| Hors ligne | réseau coupé après une première écoute | joue | joue, sans avertissement | réussi |
| Erreurs | prises introuvables | repli annoncé | ancien moteur + message | réussi |

## Niveau 2 : acoustique

| Domaine | Indicateur | Cible | A | B | C | Statut (C) |
|---|---|---|---|---|---|---|
| Signal | clics, 6 séries de mesure | 0 | 94 | 12 | 0 | réussi |
| Signal | clics, 10 phrases | 0 | 18 | 0 | 0 | réussi |
| Signal | crête ; échantillons ≥ 1 | < 1 ; 0 | 0,8 ; 0 | 0,8 ; 0 | 0,8 ; 0 | réussi |
| Signal | signal/bruit des prises brutes | ≥ 45 dB | – | – | 77 / 80 (médiane 72 ; 3 prises graves à 23, 27 et 42) | à améliorer |
| Timbre | niveau entre demi-tons | ≤ 1,5 dB | 0,6 / 1,4 (39/39) | 0,2 / 1,5 (38/39) | 0,3 / 0,9 (39/39) | réussi |
| Timbre | centre spectral entre demi-tons | ≤ 15 % | 2,1 / 52,6 (36/39) | 1,5 / 51,9 (36/39) | 1,2 / 20,4 (37/39) | à améliorer |
| Timbre | harmoniques 2 à 5 entre demi-tons | – | 1,0 / 22,8 dB | 0,6 / 19,6 | 1,2 / 4,6 | pire cas ÷ 4 |
| Timbre | saut gauche/droite | – | 0,9 / 2,8 dB | 0,4 / 16,3 | 0,5 / 4,7 | pire cas ÷ 3 |
| Timbre | flux spectral médian, gamme lente | – | 0,102 | 0,157 | 0,177 | un peu moins bon |
| Nuances | p→mp, mp→mf, mf→f | ≥ 2 dB | 4,7 ; 4,7 ; 5,0 | 5,1 ; 4,4 ; 5,3 | 4,7 ; 4,5 ; 5,4 (48/48) | réussi |
| Nuances | p→f | ≥ 8 dB | 14,3 | 14,9 | 14,8 (16/16) | réussi |
| Nuances | brillance de f par rapport à p | > 0 % | 0,4 (10/16) | 23,7 (15/16) | 13,0 (14/16, pire −0,7) | à améliorer |
| Hauteur | justesse | ≤ 5 cents | 1,3 / 8,2 (37/40) | 1,9 / 7,3 (30/40) | 0,7 / 4,8 (40/40) | réussi |
| Hauteur | transposition | ≤ 2 demi-tons | – | 2 | 2, toujours affichée | réussi |
| Détaché | départ | ≤ 20 ms | 42 / 83 (0/36) | 18,5 / 110 (22/36) | 6,5 / 31 (34/36) | à améliorer |
| Détaché | durée | ± 20 ms | 18 / 59 (21/35) | 93 / 156 (3/35) | 8 / 61 (26/35) | à améliorer |
| Détaché | son restant avant la note suivante | ≤ −20 dB | −19,9 (15/35) | −27,8 (34/35) | −24,5 (34/35) | à améliorer |
| Legato droit | creux ; pic | ≤ 3 ; ≤ 2 dB | 8,0 (0/40) ; 1,6 (25/40) | 0,7 (37/40) ; 1,3 (31/40) | 0,7 (38/40) ; 0,5 (38/40) | à améliorer |
| Legato vibré | creux ; pic | ≤ 3 ; ≤ 2 dB | 8,4 (0/40) ; 1,4 (21/40) | 1,3 (35/40) ; 1,4 (28/40) | 1,3 (34/40) ; 1,9 (22/40) | échoué, voir ci-dessous |
| Vibrato | celui du flûtiste, rien d'ajouté | – | 4–5 Hz partout, même en p | naturel en mf et f | naturel en mf et f (4,1–5,1 Hz, ±7 à 19 cents), aucun en p | réussi |
| Fin de note | durée de l'extinction | comme l'enregistrement brut (132 ms) | 463 ms | 348 ms | 98 ms rendue, 128 ms dans les prises | à écouter |
| Couverture | 40 demi-tons × 3 jeux × 4 nuances | 100 % | – | – | 480 / 480, remplacements affichés | réussi |

**Legato vibré.** Le même indicateur, appliqué au milieu de notes vibrées tenues *sans aucune liaison*, donne
2,0 dB de creux et 2,1 dB de pic (125/180 et 83/180 conformes) : il mesure surtout le vibrato du flûtiste, et
B passe un peu mieux. Sur le son droit, où le raccord est seul en cause, 38 cas sur 40 passent. Pour mémoire,
123 vraies liaisons (enregistrements Philharmonia de l'utilisateur) creusent de 10 dB en médiane : la cible de
3 dB est plus lisse que la réalité.

## Échecs restants

| Écart | Cause probable | Où | Piste |
|---|---|---|---|
| Centre spectral : 2 pas sur 39, dans le grave | changement de prise entre Do♯4 et Ré4, prises graves très différentes | `scripts/flute_library.py`, `brightnessTilt` | une prise par demi-ton dans le grave |
| Durée des détachées : 9 sur 35 | prises détachées plus courtes que la note, ou prise tenue faute de mieux (tout sous Sol4, une fois sur cinq au-dessus) | `takeCost`, `playTake` | enregistrer des détachées graves |
| Brillance f/p : 2 sur 16, dans l'aigu | au-dessus de Do♯6, presque toute l'énergie est dans la fondamentale | prises | aucune : l'écart (−0,7 %) est inaudible en principe |
| Signal/bruit : 3 prises graves | fichiers presque sans silence, où le bruit se mesure mal : ce sont des bornes basses | `flute_library.py` | ces prises sont pénalisées dans le choix |
| Flux spectral | passages plus courts (21 ms contre 28) et harmoniques aigus rétablis par la correction de salle ; à l'intérieur des notes, écart faible | `enterSlur` | à trancher à l'oreille |

**Simulé, et annoncé comme tel** : mezzo-piano tenu ; forte vibré (prise mf éclaircie, préférée à la prise forte
droite pour les notes longues) ; liaisons (aucune banque n'en contient).

## Compatibilité réellement testée

| Environnement | Ce qui a été fait | Résultat |
|---|---|---|
| Chromium (Playwright) | tous les scénarios ci-dessus | réussi |
| Firefox 162, Linux | boutons réels, sortie audio analysée ; rendu comparé à Chromium | réussi : 0 clic, écart 0,3 à 0,8 dB |
| WebKitGTK 2.52, Linux (moteur de la famille de Safari, pas Safari) | idem | réussi : 0 clic, écart 0,2 à 0,3 dB |
| Safari, macOS | essai en cours | en cours |
| Application Mac | essai en cours | en cours |
| iPhone, iPad, Android, Windows | non testés | non testé |

## Niveau 3 : musical

**Non évalué.** Aucune mesure ne le remplace. `livraison.py` produit le test à l'aveugle (20 paires par
personne ; objectif : 10 personnes). Aucune réponse n'a encore été recueillie.
