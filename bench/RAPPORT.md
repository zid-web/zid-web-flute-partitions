# Flûte 0.9.0 : bilan avant publication

Trois questions différentes, trois parties séparées. Une partie réussie ne dit rien des autres.

| Partie | Ce qu'elle dit | État |
|---|---|---|
| 1. Résultats techniques | l'application fonctionne sans panne | réussi, sur les appareils testés |
| 2. Mesures acoustiques | le signal est propre, juste, régulier | réussi, sauf les écarts listés |
| 3. Appréciations des auditeurs | on croit entendre un flûtiste | **non évalué** |

**La 0.9.0 a été publiée le 28 décembre 2026, à la demande de l'utilisateur et sans que la partie 3 soit conclue.** Son
premier auditeur, l'utilisateur, juge que **le son ne s'est pas amélioré** par rapport à la 0.8.0. Les mesures de la partie 2
s'étaient pourtant améliorées : elles ne prédisent pas l'oreille. Le test à 10 auditeurs est suspendu, et la 0.10.0
travaille autre chose : les liaisons et le phrasé (`RESULTATS.md`, « 0.10.0 »).

## 1. Résultats techniques

Détail dans `RESULTATS.md`, niveau 1 et compatibilité.

- Tests automatiques, types et construction : tous réussis.
- 30 minutes de lecture continue : aucun arrêt, clic ni erreur, mémoire stable.
- Testé en ligne et hors ligne : Chromium, Firefox 162, Safari 27.2 et application Mac (macOS 15.8.3, Intel). WebKitGTK : en ligne seulement.
- Mac Apple M1, application 0.9.0, constaté par l'utilisateur : un morceau entier, partitions et « Ma flûte » conservées, hors ligne, import Philharmonia.
- **Non testé** : iPhone, iPad, Android, Windows ; import Philharmonia dans Safari.

## 2. Mesures acoustiques

Détail dans `RESULTATS.md`, niveau 2. Elles décrivent le signal, pas ce qu'on ressent.

- **Conforme** : aucun clic ; justesse 40/40 ; niveau et timbre entre demi-tons 39/39 ; nuances 48/48 ; départs des notes détachées 36/36.
- **Non conforme** : 28 liaisons vibrées sur 40 ont au moins un défaut mesurable ; une durée (Fa♯5 piano, +33 ms) ; un son restant
  (−19,4 dB pour −20) ; brillance forte/piano dans l'aigu (3 sur 16) ; bruit de fond de 3 prises graves.
- **Simulé** : mezzo-piano tenu, forte vibré, toutes les liaisons (aucune n'est enregistrée dans la banque).

## 3. Appréciations des auditeurs

<!-- ECOUTE : écrit par depouillement.py -->
**Aucune réponse recueillie.** Rien ne peut être dit du réalisme musical de la 0.9.0.
<!-- FIN ECOUTE -->

## Le test d'écoute

20 paires d'extraits, environ 25 minutes. La 0.9.0 est comparée à la 0.8.0 (13 paires) et à l'ancien moteur (5) ;
2 paires présentent deux fois le même son, pour savoir si la personne se répète. Chaque extrait est noté de 1 à 5, séparément :
timbre, attaques, liaisons, vibrato, nuance piano, nuance mezzo-forte, nuance forte, réalisme global. Seuls les critères
qu'un extrait permet de juger sont demandés ; le réalisme global l'est toujours.

| Contrôle de la page | Résultat |
|---|---|
| Volume perçu (UIT-R BS.1770), mesuré après compression | −23,00 à −22,98 LUFS pour les 31 sons |
| Premier son | 74 à 76 ms partout. **Dans la page précédente**, il arrivait de 58 à 108 ms plus tôt avec la 0.9.0 qu'avec l'ancien moteur : un indice, supprimé |
| Longueur des deux extraits d'une paire | égale |
| Ordre | paires et côtés tirés au hasard pour chaque personne, jamais deux fois la même musique de suite |
| Identité des versions | absente de l'écran, du code de la page, du fichier de réponses et de l'écran final. **La page précédente** les nommait dans son code et à la fin. La clé est dans `cles/` : ne pas l'ouvrir avant d'avoir répondu |
| Envoi | aucun : la page marche sans réseau, chacun rend son fichier |

**Extraits** : quatre passages de partitions du catalogue, avec les notes exactes que l'application envoie au moteur (Menuet
en sol, habanera, contraste très doux – très fort et variation rapide de la Fantaisie sur Carmen) ; « Amazing Grace » ; la même
phrase en p, mf et f ; une phrase aiguë en p et f ; des notes graves, tenues, détachées, une gamme lente ; deux séries de liaisons.

### Les défauts connus s'entendent-ils dans les extraits ?

Oui pour les 25 relevés : chacun est joué avec les mêmes notes et les mêmes prises que dans la mesure (`couverture.py`).
Nuance : sur les 13 liaisons mesurées de nouveau, 7 dépassent encore le témoin dans l'extrait et 6 non, car le vibrato ne
tombe pas au même endroit. Le timbre des liaisons (21 sur 40) n'est représenté que par une partie d'entre elles.

| Défaut relevé | Extrait | Dépasse encore le témoin dans l'extrait ? |
|---|---|---|
| double attaque, niveau : Mi4 → Ré4 | liaisons-medium | oui : niveau |
| niveau : Ré4 → Fa4 | liaisons-medium | oui : niveau |
| niveau : Ré5 → Ré4 | liaisons-medium | oui : niveau |
| niveau : Ré5 → Mi♭5 | liaisons-medium | non, pas ici |
| double attaque : La4 → Si4 | gamme, liaisons-medium | non, pas ici |
| timbre : Do♯4 → Ré4 | grave | – |
| double attaque, niveau : Ré6 → Ré5 | liaisons-aigu | oui : attaque |
| rupture du vibrato : Sol5 → Sol6 | liaisons-aigu | non, pas ici |
| rupture de continuité : Ré6 → Do6 | liaisons-aigu | non, pas ici |
| continuité, double attaque : Mi6 → Do6 | liaisons-aigu | non, pas ici |
| rupture du vibrato : Do6 → Mi♭6 | liaisons-aigu | oui : vibrato |
| double attaque : Do6 → La6 | liaisons-aigu | oui : attaque |
| rupture de continuité : Sol6 → Do6 | liaisons-aigu | oui : continuité |
| rupture du vibrato : Do7 → Do6 | liaisons-aigu | non, pas ici |
| durée trop longue (+33 ms) : Fa♯5 (Mi5 p tenue) | detachees | – |
| son restant avant la note suivante : Do5 (Do5 mp détachée) | detachees | – |
| détachée remplacée par une prise tenue : Mi4 (Mi4 mf tenue) | detachees | – |
| bruit de fond de la prise : Do4 (Do4 p tenue) | grave | – |
| bruit de fond de la prise : Mi4 (Mi4 p tenue) | grave | – |
| brillance f / p : Mi6 (Mi6 f tenue) | aigu, contraste | – |
| brillance f / p : Sol6 (La6 f tenue) | aigu | – |
| brillance f / p : La6 (La6 f tenue) | aigu, contraste | – |
| mezzo-piano simulé : La4 (La4 mf tenue vibrée prise 1) | grace, tenues | – |
| forte vibré simulé : Sol5 (La5 mf tenue vibrée prise 1) | tenues | – |
| timbre changeant (flux spectral) : gamme lente | gamme | – |

### Règles de décision, fixées avant la première réponse

- Une personne = une voix. **Aucune conclusion sous 10 personnes.**
- Un critère est satisfaisant si sa moyenne atteint 3,5 et si l'intervalle à 95 % reste au-dessus de 3 ; insuffisant sous 3 ; sinon incertain.
- « On croit entendre un flûtiste » : réalisme global d'au moins 4 sur les cinq morceaux, intervalle au-dessus de 3,5.
- Battre la 0.8.0 ne suffit pas : une version préférée mais notée 2,5 reste insuffisante. Chaque critère faible sort avec sa cause probable.

Essayé avec des réponses simulées (`test_depouillement.py`) : le dépouillement dit oui, non ou « pas établi » quand il le faut.

### Ce que le test ne peut pas dire seul

**Aucun vrai flûtiste n'y figure.** On saura si la 0.9.0 est crédible, pas si elle se confond avec un musicien : personne ne sait
quelle note un vrai flûtiste recevrait ici. Pour le savoir, il faut un enregistrement du Menuet (les 8 premières
mesures), de l'habanera ou d'« Amazing Grace », joué par une vraie personne : `ecoute.py --vrai dossier` le glisse dans le test sans l'annoncer. Pas de
prise Philharmonia : sa licence l'interdit.

## Utilisation

```
python3 bench/ecoute.py rendus/ecoute sortie/                                  # la page et sa clé
python3 bench/depouillement.py reponses/*.csv --rapport bench/RAPPORT.md       # remplit la partie 3
```
