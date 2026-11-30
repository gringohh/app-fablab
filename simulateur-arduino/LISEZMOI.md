# Simulateur Arduino STI2D

Un simulateur d'Arduino Uno pensé pour la STI2D. Le programme s'exécute comme sur une vraie carte, et les composants réagissent **comme les vrais**. Le simulateur signale tout ce qui marcherait dans une simulation idéale (Tinkercad…) mais pas sur le montage réel.

## Utilisation

- Ouvrir `index.html` dans un navigateur (Chrome, Edge, Firefox, Safari). Aucune connexion Internet n'est nécessaire, aucune donnée n'est envoyée.
- Choisir un projet, puis **▶ Téléverser** (ou Ctrl+Entrée dans l'éditeur).
- Agir sur les composants dans l'onglet **Montage** : bouton, distance, pluie, niveau sonore, masse posée, heure de l'horloge…
- L'onglet **Réel / simulation** liste les problèmes avec leur explication et la solution. Les problèmes viennent de la compilation, du câblage ou de l'exécution.
- Le bouton **Mode réaliste** permet de comparer avec une simulation idéale.
- **Câblage** : changer les fils, ajouter ou retirer des composants (20 modèles disponibles).
- Menu ☰ : ouvrir ou télécharger un fichier `.ino`, pour passer ensuite à l'IDE Arduino et à la vraie carte.
- Sur tablette, l'application s'installe sur l'écran d'accueil quand elle est servie par un serveur web (même principe que l'application « Projet »).

Le code et le câblage de chaque projet sont gardés dans le navigateur. Le menu ☰ → « Rétablir le projet de la fiche » revient à l'état d'origine.

## Projets inclus (dossier « Arduino »)

Chaque projet contient le code **tel qu'il est donné sur la fiche**, le câblage du tableau « Récapitulatif des connexions », une version corrigée et une fiche qui explique les écarts.

| Projet | Ce qui ne marche pas en vrai avec le code de la fiche |
|---|---|
| Balance électronique (HX711) | ne compile pas (`SCK` est déjà défini par l'Arduino) ; affiche des grammes en « kg » ; texte coupé |
| Multimètre / voltmètre | référence 5,00 V supposée (l'USB donne ~4,85 V) ; tolérance des résistances ; interrupteur 5V → VIN |
| Détecteur de pluie | le module de pluie est actif à l'état BAS (la fenêtre se ferme par temps sec) ; broches du code ≠ câblage |
| Rappel de médicament (DS3231) | l'horloge n'est jamais mise à l'heure (01/01/2000) ; date trop longue ; restes de chiffres |
| Indicateur de niveau sonore | le micro donne une onde centrée sur 512, pas un niveau : la LED jaune reste allumée |
| Télémètre HC-SR04 | accents en caractères japonais sur l'écran ; `pulseIn` sans délai : 651,7 cm sans obstacle |
| Mini station météo | `°` affiché « ツー » ; ligne trop longue ; pas de test de `nan` |

Il y a aussi trois exemples : Blink, un **scanner I2C** (pour trouver l'adresse réelle d'un écran, 0x27 ou 0x3F) et un projet libre.

## Ce qui est simulé fidèlement

- **Langage** : `int` sur 16 bits (débordements signalés), `long` sur 32 bits, `float` simple précision, division entière, `print()` avec 2 décimales comme `Print.cpp`, `String`, tableaux, `switch`, fonctions, `enum`, `sprintf` sans `%f` (comme sur AVR), `random()` avec la même suite à chaque démarrage.
- **Erreurs de compilation** en français avec la ligne : point-virgule manquant, majuscules (`pinmode`), variable déclarée dans `setup()` utilisée dans `loop()`, guillemets typographiques copiés d'un PDF, `#define` qui finit par `;`, `08` (octal)…
- **Temps** : `delay`, `millis`, coût des instructions, lenteur de l'écran I2C, du HX711 (10 mesures/s), du DHT11 (une mesure par seconde), du port série à 9600 bauds.
- **Électricité** : réseaux (nets), tension USB ≠ 5,00 V, résistance de tirage interne, entrées « en l'air » (valeurs au hasard), court-circuits, LED sans résistance qui grille, consommation sur l'USB.
- **Composants** : rebonds des boutons, bruit des capteurs, écran LCD (16 colonnes, accents → caractères japonais, adresse I2C, rétroéclairage, contraste, ligne de rectangles si l'écran n'est pas initialisé), écran I2C Tinkercad (MCP23008) ≠ écran du commerce (PCF8574), servomoteur qui met du temps à tourner, buzzer actif / passif, relais actif à LOW, PIR avec préchauffage, LM35 ≠ TMP36, horloge DS3231 non réglée…

## Fichiers

- `index.html`, `style.css` : interface
- `js/langage.js` : lexer, préprocesseur, parseur et analyse des types (messages d'erreur)
- `js/machine.js` : machine virtuelle (temps simulé, arithmétique AVR) et bibliothèques Arduino
- `js/composants.js` : carte Uno, réseaux électriques et modèles des composants
- `js/projets.js` : projets (codes de la fiche, codes corrigés, câblages, fiches)
- `js/app.js` : éditeur, montage, câblage, diagnostic, moniteur série
- `manifest.webmanifest`, `sw.js`, `icones/` : installation sur tablette et fonctionnement hors ligne

Pour ajouter un projet, ajouter une entrée dans `js/projets.js` sur le modèle des autres.
