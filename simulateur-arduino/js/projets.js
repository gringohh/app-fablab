'use strict';
/* =====================================================================
   Simulateur Arduino STI2D — projets.js
   Les systèmes du dossier « Arduino » (fiches de projet) :
   - le code TEL QU'IL EST DONNÉ sur la fiche (codeOrigine)
   - une version corrigée qui fonctionne sur un vrai montage (codeCorrige)
   - le câblage du tableau « Récapitulatif des connexions »
   - les écarts entre une simulation idéale et le réel
   ===================================================================== */
const Projets = [

/* ------------------------------------------------------------------ */
{
  id: 'balance', titre: 'Balance électronique', icone: '⚖️',
  resume: 'Mesurer et afficher le poids d\'un objet (cellule de charge + HX711 + écran LCD I2C).',
  composants: [
    { type: 'hx711', id: 'hx711', nom: 'Cellule de charge + HX711', fils: { VCC: '5V', GND: 'GND', DT: 'D3', SCK: 'D2' } },
    { type: 'lcd_i2c', id: 'lcd', nom: 'Écran LCD 16×2 I2C' },
    { type: 'led', id: 'led', nom: 'LED bleue', props: { couleur: 'bleue', R: 220 }, fils: { A: 'D8', K: 'GND' } },
    { type: 'bouton', id: 'btn', nom: 'Bouton tare', fils: { 1: 'D7', 2: 'GND' } },
  ],
  codeOrigine: `#include <HX711.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);
HX711 scale;

const int DT = 3;      // HX711 DT
const int SCK = 2;     // HX711 SCK
const int LED = 8;     // LED indicateur
const int BTN = 7;     // Bouton tare

float calibration = 420.0;   // À ajuster (étalonnage)

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.clear();
  lcd.setCursor(0,0);
  lcd.print("Balance electronique");

  pinMode(LED, OUTPUT);
  pinMode(BTN, INPUT_PULLUP);
  scale.begin(DT, SCK);
  scale.set_scale(calibration);
  scale.tare();      // Remise à zéro
  delay(2000);
}

void loop() {
  if (digitalRead(BTN) == LOW) {
    scale.tare();             // Tare sur appui
    delay(300);
  }

  float poids = scale.get_units(10); // Lecture moyenne

  lcd.clear();
  lcd.setCursor(0,0);
  lcd.print("Poids : ");
  lcd.print(poids, 2);       // 2 décimales
  lcd.print(" kg");

  digitalWrite(LED, HIGH);   // LED allumée (mesure active)
  delay(500);
}
`,
  codeCorrige: `// Balance électronique — version corrigée pour un vrai montage
#include <HX711.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);   // 0x27 ou 0x3F : vérifier avec le scanner I2C
HX711 balance;

const int PIN_DT  = 3;    // HX711 DT  (le nom « SCK » est déjà pris par l'Arduino)
const int PIN_SCK = 2;    // HX711 SCK
const int LED     = 8;    // allumée quand la mesure est stable
const int BTN     = 7;    // bouton de tare, entre D7 et GND

// Coefficient d'étalonnage = points bruts pour 1 gramme.
// Avec une masse connue : coef = (valeur brute avec la masse - tare) / masse en g
float calibration = 420.0;
float poidsPrecedent = 0;

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("Balance");            // 16 caractères maximum par ligne
  lcd.setCursor(0, 1);
  lcd.print("Tare en cours...");

  pinMode(LED, OUTPUT);
  pinMode(BTN, INPUT_PULLUP);

  balance.begin(PIN_DT, PIN_SCK);
  balance.set_scale(calibration);  // le résultat est en GRAMMES
  balance.tare();                  // plateau vide au démarrage
  lcd.clear();
}

void loop() {
  if (digitalRead(BTN) == LOW) {   // bouton appuyé
    lcd.clear();
    lcd.print("Tare...");
    balance.tare();
    while (digitalRead(BTN) == LOW) { }   // attendre que le bouton soit relâché
  }

  float grammes = balance.get_units(5);   // moyenne de 5 mesures (0,5 s)
  if (grammes > -1 && grammes < 1) grammes = 0;   // évite « -0.000 kg » à vide
  float kg = grammes / 1000.0;

  lcd.setCursor(0, 0);
  lcd.print("Poids :         ");   // efface l'ancienne valeur sans clear()
  lcd.setCursor(8, 0);
  lcd.print(kg, 3);
  lcd.print(" kg");

  // LED allumée quand la mesure ne bouge plus (écart < 2 g)
  bool stable = abs(grammes - poidsPrecedent) < 2;
  digitalWrite(LED, stable ? HIGH : LOW);
  poidsPrecedent = grammes;
}
`,
  fiche: {
    objectif: 'Mesurer et afficher le poids d\'un objet à l\'aide d\'Arduino. Un bouton remet la balance à zéro (tare), une LED s\'allume pendant la mesure.',
    materiel: ['Arduino Uno', 'Cellule de charge (capteur de poids)', 'Module HX711', 'Écran LCD 16×2 I2C', 'LED + résistance 220 Ω', 'Bouton poussoir', 'Plaque d\'essai, fils, câble USB'],
    connexions: [['Module HX711', 'VCC / GND', '5V / GND'], ['Module HX711', 'DT', 'D3'], ['Module HX711', 'SCK', 'D2'], ['Écran LCD I2C', 'VCC / GND', '5V / GND'], ['Écran LCD I2C', 'SDA / SCL', 'A4 / A5'],
      ['LED', 'Anode (+)', 'D8'], ['LED', 'Cathode (−)', 'GND (via 220 Ω)'], ['Bouton', 'une borne / l\'autre', 'D7 / GND'],
      ['Cellule → HX711', 'rouge, noir, vert, blanc', 'E+, E−, A+, A−']],
    ecarts: [
      ['Le code de la fiche ne compile pas', '« const int SCK = 2; » : SCK est déjà défini par l\'Arduino (broche 13 du bus SPI). Le vrai compilateur refuse le programme (« conflicting declaration »). Il faut renommer la constante, par exemple PIN_SCK.'],
      ['L\'unité est fausse', 'Avec set_scale(420), get_units() renvoie des GRAMMES (420 points bruts par gramme). Afficher « kg » est faux d\'un facteur 1000 : 1 kg posé affiche « 1000.00 kg ».'],
      ['Le texte d\'accueil est coupé', '« Balance electronique » fait 20 caractères : l\'écran n\'en affiche que 16 par ligne.'],
      ['La balance est lente', 'Le HX711 ne fait que 10 mesures par seconde : get_units(10) dure 1 s, plus le delay(500). Il faut ~1,5 s entre deux affichages et l\'appui sur le bouton peut être raté.'],
      ['Le coefficient 420 est un exemple', 'Chaque cellule a son propre coefficient : il faut l\'étalonner avec une masse connue. Si les fils A+ / A− sont inversés, le poids est négatif.'],
      ['La LED ne sert à rien', 'Elle est allumée une fois pour toutes et ne s\'éteint jamais.'],
    ],
    bibliotheques: ['HX711 Arduino Library (Bogdan Necula)', 'LiquidCrystal I2C (Frank de Brabander)'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'multimetre', titre: 'Multimètre (voltmètre) numérique', icone: '🔋',
  resume: 'Mesurer une tension jusqu\'à 25 V avec un pont diviseur et l\'afficher sur un écran LCD parallèle.',
  composants: [
    { type: 'lcd_par', id: 'lcd', nom: 'Écran LCD 16×2', fils: { V0: 'pot.W', A: '', K: '' } },
    { type: 'pot', id: 'pot', nom: 'Potentiomètre 10 kΩ (contraste)', fils: { 1: '5V', W: '', 3: 'GND' } },
    { type: 'source', id: 'vin', nom: 'Tension à mesurer (R1 30 kΩ / R2 7,5 kΩ)', fils: { OUT: 'A0', GND: 'GND' } },
    { type: 'inter', id: 'alim', nom: 'Interrupteur marche/arrêt', props: { role: "coupure de l'alimentation" } },
  ],
  reglages: { pot: { pos: 0.15 } },
  codeOrigine: `#include <LiquidCrystal.h>

LiquidCrystal lcd(12, 11, 5, 4, 3, 2);

const int pinMesure = A0;     // Entrée de mesure
const float R1 = 30000.0;     // 30 kΩ
const float R2 = 7500.0;      // 7,5 kΩ
const float Vref = 5.0;       // Tension de référence Arduino

void setup() {
  lcd.begin(16, 2);
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Multimetre");
  lcd.setCursor(0, 1);
  lcd.print("Numerique");
  delay(2000);
}

void loop() {
  int val = analogRead(pinMesure);     // Lecture A0 (0 - 1023)
  float Vout = val * Vref / 1023.0;    // Tension sur A0
  float Vin = Vout * (R1 + R2) / R2;   // Tension d'entrée (diviseur)

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Tension :");
  lcd.setCursor(0, 1);
  lcd.print(Vin, 2);
  lcd.print(" V");
  delay(500);
}
`,
  codeCorrige: `// Voltmètre numérique — version corrigée
#include <LiquidCrystal.h>

// RS, E, D4, D5, D6, D7 : doit correspondre EXACTEMENT au câblage
LiquidCrystal lcd(12, 11, 5, 4, 3, 2);

const int pinMesure = A0;
const float R1 = 30000.0;   // mesurer la vraie valeur à l'ohmmètre (tolérance 5 %)
const float R2 = 7500.0;
// La référence n'est PAS exactement 5,00 V : c'est la tension de l'USB.
// Mesurer la broche 5V avec un vrai multimètre et noter la valeur ici.
const float VREF = 4.85;

void setup() {
  lcd.begin(16, 2);
  lcd.print("Voltmetre");        // pas d'accent sur l'écran LCD
  lcd.setCursor(0, 1);
  lcd.print("0 a 25 V maxi");
  delay(1500);
  lcd.clear();
  lcd.print("Tension :");
}

void loop() {
  // moyenne de 20 lectures pour réduire le bruit
  long somme = 0;
  for (int i = 0; i < 20; i++) {
    somme += analogRead(pinMesure);
    delay(2);
  }
  float moyenne = somme / 20.0;

  float vBroche = moyenne * VREF / 1024.0;
  float vEntree = vBroche * (R1 + R2) / R2;

  lcd.setCursor(0, 1);
  if (moyenne >= 1020) {
    lcd.print("HORS PLAGE >25V ");   // la broche A0 est saturée
  } else {
    lcd.print(vEntree, 2);
    lcd.print(" V          ");       // espaces : effacent les anciens chiffres
  }
  delay(300);
}
`,
  fiche: {
    objectif: 'Mesurer une tension électrique (jusqu\'à 25 V) et afficher sa valeur sur un écran LCD.',
    materiel: ['Arduino Uno', 'Écran LCD 16×2 (16 broches)', 'Potentiomètre 10 kΩ', 'Résistances 30 kΩ et 7,5 kΩ', 'Interrupteur', 'Plaque d\'essai, fils, cordons à pinces crocodiles'],
    connexions: [['LCD', 'VSS / VDD', 'GND / 5V'], ['LCD', 'V0', 'curseur du potentiomètre'], ['LCD', 'RS / RW / E', 'D12 / GND / D11'], ['LCD', 'D4 / D5 / D6 / D7', 'D5 / D4 / D3 / D2'],
      ['Potentiomètre', 'bornes 1 / 2 / 3', '5V / V0 / GND'], ['Diviseur', 'R1 30 kΩ', 'entre la tension à mesurer et A0'], ['Diviseur', 'R2 7,5 kΩ', 'entre A0 et GND'], ['Interrupteur', 'bornes 1 / 2', '5V / VIN (voir écarts)']],
    ecarts: [
      ['La référence n\'est pas 5,00 V', 'analogRead() compare la tension à l\'alimentation de la carte. Par l\'USB elle vaut plutôt 4,7 à 5,1 V selon l\'ordinateur et le câble : la mesure est fausse de quelques %. Il faut mesurer la vraie valeur du 5V et la mettre dans le code.'],
      ['Les résistances ne valent pas exactement 30 kΩ et 7,5 kΩ', 'Avec une tolérance de 5 %, le rapport du pont peut être faux de presque 10 %. Il faut mesurer les résistances ou étalonner avec un vrai multimètre.'],
      ['Diviser par 1023 ou 1024', 'Le convertisseur a 1024 pas : la formule exacte est val × Vref / 1024 (petite erreur).'],
      ['Alimenter par VIN avec 5 V ne marche pas', 'Le tableau propose de mettre l\'interrupteur entre 5V et VIN. Le régulateur de VIN demande au moins 7 V : avec 5 V la carte est mal alimentée (environ 3,8 V) et les mesures sont fausses. L\'interrupteur doit couper l\'alimentation externe (jack 7–12 V), pas relier 5V à VIN.'],
      ['La masse doit être commune', 'Le moins (−) de la tension à mesurer doit être relié au GND de l\'Arduino, sinon la lecture est n\'importe quoi.'],
      ['Danger au-delà de 25 V', 'Avec ce pont, 25 V donnent 5 V sur A0. Au-delà, l\'entrée peut être détruite. Une tension négative (fils inversés) est aussi dangereuse.'],
      ['L\'écran clignote', 'lcd.clear() toutes les 500 ms efface puis réécrit : en vrai, on voit l\'écran clignoter. Mieux vaut réécrire par-dessus avec des espaces.'],
      ['Le contraste', 'Sans potentiomètre de contraste bien réglé, l\'écran paraît vide (ou plein de rectangles) même si le code est juste.'],
    ],
    bibliotheques: ['LiquidCrystal (déjà installée avec l\'IDE Arduino)'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'pluie', titre: 'Détecteur de pluie automatique', icone: '🌧️',
  resume: 'Détecter la pluie et fermer une petite fenêtre avec un servomoteur, avec alarme (LED + buzzer) et écran.',
  composants: [
    { type: 'pluie', id: 'pluie', nom: 'Capteur de pluie', fils: { VCC: '5V', GND: 'GND', DO: 'D2', AO: '' } },
    { type: 'servo', id: 'servo', nom: 'Servomoteur SG90 (fenêtre)', props: { visuel: 'fenêtre' }, fils: { SIG: 'D9' } },
    { type: 'buzzer', id: 'buzzer', nom: 'Buzzer 5 V', fils: { P: 'D8', N: 'GND' } },
    { type: 'led', id: 'led', nom: 'LED rouge', fils: { A: 'D7', K: 'GND' } },
    { type: 'bouton', id: 'btn', nom: 'Bouton poussoir', fils: { 1: 'D3', 2: 'GND' } },
    { type: 'lcd_i2c', id: 'lcd', nom: 'Écran LCD 16×2 I2C' },
  ],
  codeOrigine: `#include <Servo.h>              // pour le servomoteur
#include <LiquidCrystal_I2C.h>  // pour l'écran LCD I2C
LiquidCrystal_I2C lcd(0x27, 16, 2);    // adresse I2C (0x27 ou 0x3F)
Servo monServo;   // servomoteur

const int pinCapteurPluie = 2;   // D0 du capteur de pluie -> D2
const int pinServo = 9;          // servo -> D9
const int pinLED = 8;            // LED -> D8
const int pinBuzzer = 5;         // buzzer -> D5

bool pluie = false;        // état de la pluie

void setup() {
  Serial.begin(9600);                  // (optionnel)
  lcd.init();                          // initialisation écran
  lcd.backlight();                     // allumer le rétroéclairage
  pinMode(pinCapteurPluie, INPUT);     // capteur de pluie
  pinMode(pinLED, OUTPUT);             // LED
  pinMode(pinBuzzer, OUTPUT);          // buzzer
  monServo.attach(pinServo);           // attacher le servomoteur
  monServo.write(0);                   // fenêtre ouverte (position initiale)

  lcd.setCursor(0, 0);
  lcd.print("Detecteur de pluie");
  lcd.setCursor(0, 1);
  lcd.print("Fenetre ouverte");
  delay(2000);                         // attente 2 secondes
}

void loop() {
  // Lecture de l'état du capteur de pluie
  int etatPluie = digitalRead(pinCapteurPluie);

  if (etatPluie == HIGH) {      // Il pleut
    if (!pluie) {               // On ne fait l'action qu'une seule fois
      pluie = true;
      digitalWrite(pinLED, HIGH);       // allumer la LED
      digitalWrite(pinBuzzer, HIGH);    // activer le buzzer
      monServo.write(90);               // fermer la fenêtre
      lcd.clear();
      lcd.setCursor(0, 0);
      lcd.print("Il pleut !");
      lcd.setCursor(0, 1);
      lcd.print("Fenetre ferme");
      Serial.println("Pluie détectée !");
    }
  } else {    // Pas de pluie
    pluie = false;
    digitalWrite(pinLED, LOW);        // éteindre la LED
    digitalWrite(pinBuzzer, LOW);     // activer le buzzer
    monServo.write(0);                // ouvrir la fenêtre
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Aucune pluie");
    lcd.setCursor(0, 1);
    lcd.print("Fenetre ouverte");
  }

  delay(500);     // petite pause pour éviter les lectures trop rapides
}
`,
  codeCorrige: `// Détecteur de pluie automatique — version corrigée
#include <Servo.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);   // 0x27 ou 0x3F selon le module
Servo fenetre;

// Broches identiques au tableau de câblage
const int PIN_PLUIE  = 2;   // DO du capteur de pluie
const int PIN_BOUTON = 3;   // bouton : arrête l'alarme (entre D3 et GND)
const int PIN_LED    = 7;   // LED + résistance 220 ohms
const int PIN_BUZZER = 8;   // buzzer ACTIF
const int PIN_SERVO  = 9;   // signal du servomoteur

const int OUVERTE = 0;      // angles à ajuster sur la maquette
const int FERMEE  = 90;

bool pluie = false;
bool alarme = false;
unsigned long debutPluie = 0;

void setup() {
  Serial.begin(9600);
  lcd.init();
  lcd.backlight();
  pinMode(PIN_PLUIE, INPUT);          // le module a sa propre résistance
  pinMode(PIN_BOUTON, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  fenetre.write(OUVERTE);             // position choisie AVANT attach()
  fenetre.attach(PIN_SERVO);
  afficher("Detecteur pluie", "Fenetre ouverte");
}

void afficher(const char* ligne1, const char* ligne2) {
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print(ligne1);
  lcd.setCursor(0, 1);
  lcd.print(ligne2);
}

void loop() {
  // Le module met DO à LOW quand la plaque est mouillée
  bool mouille = (digitalRead(PIN_PLUIE) == LOW);

  if (mouille && !pluie) {
    // 2 s de pluie continue avant de fermer (une goutte isolée ne suffit pas)
    if (debutPluie == 0) debutPluie = millis();
    if (millis() - debutPluie > 2000) {
      pluie = true;
      alarme = true;
      fenetre.write(FERMEE);
      digitalWrite(PIN_LED, HIGH);
      afficher("Il pleut !", "Fenetre fermee");
      Serial.println("Pluie detectee");
    }
  }
  if (!mouille) {
    debutPluie = 0;
    if (pluie) {
      pluie = false;
      alarme = false;
      fenetre.write(OUVERTE);
      digitalWrite(PIN_LED, LOW);
      afficher("Temps sec", "Fenetre ouverte");
      Serial.println("Plus de pluie");
    }
  }

  // le bouton coupe le buzzer, la fenêtre reste fermée
  if (digitalRead(PIN_BOUTON) == LOW) alarme = false;
  digitalWrite(PIN_BUZZER, alarme ? HIGH : LOW);

  delay(50);
}
`,
  fiche: {
    objectif: 'Détecter la pluie et commander la fermeture d\'une petite fenêtre avec un servomoteur. Une LED et un buzzer signalent la pluie, l\'écran affiche l\'état.',
    materiel: ['Arduino Uno', 'Capteur de pluie (plaque + module)', 'Servomoteur SG90', 'Écran LCD 16×2 I2C', 'Buzzer 5 V', 'LED + résistance 220 Ω', 'Bouton poussoir', 'Alimentation 5 V, plaque d\'essai, fils'],
    connexions: [['Capteur de pluie', 'VCC / GND', '5V / GND'], ['Capteur de pluie', 'DO', 'D2'], ['Servomoteur', 'Signal (orange)', 'D9'], ['Servomoteur', 'rouge / marron', '5V / GND'],
      ['Écran LCD I2C', 'SDA / SCL', 'A4 / A5'], ['Buzzer', '+ / −', 'D8 / GND'], ['LED', 'anode (via 220 Ω) / cathode', 'D7 / GND'], ['Bouton', 'borne 1 / borne 2', 'D3 / GND']],
    ecarts: [
      ['Le module de pluie fonctionne à l\'envers', 'Sur les vrais modules (comparateur LM393), DO passe à LOW quand la plaque est MOUILLÉE (la petite LED du module s\'allume). Le code teste « etatPluie == HIGH » pour « il pleut » : en vrai, la fenêtre se ferme par temps sec et s\'ouvre sous la pluie. Comparez en basculant le mode réaliste / idéal.'],
      ['Les broches du code ne sont pas celles du câblage', 'Le code commande la LED sur D8 et le buzzer sur D5, alors que le tableau de câblage met la LED sur D7 et le buzzer sur D8. En vrai : la LED ne s\'allume jamais et le buzzer sonne à la place de la LED.'],
      ['Le bouton est câblé mais jamais lu', 'Le bouton sur D3 n\'apparaît pas dans le code.'],
      ['Texte trop long', '« Detecteur de pluie » fait 18 caractères : la fin est coupée sur l\'écran 16 colonnes.'],
      ['L\'écran clignote', 'Par temps sec, lcd.clear() est appelé toutes les 500 ms : l\'écran clignote en permanence.'],
      ['Le servomoteur sursaute au démarrage', 'attach() envoie d\'abord la position 90°, puis write(0) : la fenêtre fait un mouvement brusque à chaque mise sous tension. Appelez write() avant attach().'],
      ['Buzzer passif ou actif ?', 'digitalWrite(HIGH) ne fait sonner qu\'un buzzer ACTIF. Un buzzer passif a besoin de tone().'],
      ['Une goutte suffit', 'Sans temporisation, une seule goutte ferme la fenêtre, et elle se rouvre dès que la plaque sèche un peu (battements).'],
    ],
    bibliotheques: ['Servo (déjà installée)', 'LiquidCrystal I2C (Frank de Brabander)'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'medicament', titre: 'Rappel de prise de médicament', icone: '💊',
  resume: 'Rappeler automatiquement l\'heure de prise des médicaments (horloge DS3231, LED, buzzer, bouton de validation).',
  composants: [
    { type: 'lcd_i2c', id: 'lcd', nom: 'Écran LCD 16×2 I2C' },
    { type: 'ds3231', id: 'rtc', nom: 'Horloge RTC DS3231' },
    { type: 'buzzer', id: 'buzzer', nom: 'Buzzer 5 V', fils: { P: 'D8', N: 'GND' } },
    { type: 'led', id: 'led', nom: 'LED rouge', fils: { A: 'D7', K: 'GND' } },
    { type: 'bouton', id: 'btn', nom: 'Bouton de validation', fils: { 1: 'D2', 2: 'GND' } },
  ],
  codeOrigine: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <RTClib.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);  // Adresse I2C (0x27 ou 0x3F)
RTC_DS3231 rtc;

#define LED     7
#define BUZZER  8
#define BOUTON  2

// Heures de prise
int heures[]{8, 13, 20};    // 08h00, 13h00 et 20h00
int minutes[]{0, 0, 0};
bool fait[3] = {false, false, false};

void setup() {
  lcd.init();
  lcd.backlight();
  pinMode(LED, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  pinMode(BOUTON, INPUT_PULLUP);
  rtc.begin();
  lcd.clear();
  lcd.setCursor(0,0); lcd.print("Rappel Medicament");
  delay(2000);
}

void loop() {
  DateTime now = rtc.now();
  // Affichage de l'heure et de la date
  lcd.setCursor(0,0);
  lcd.print("Heure : ");
  if(now.hour() < 10) lcd.print("0"); lcd.print(now.hour()); lcd.print(":");
  if(now.minute() < 10) lcd.print("0"); lcd.print(now.minute());
  lcd.setCursor(0,1);
  lcd.print("Date : ");
  lcd.print(now.day()); lcd.print("/");
  lcd.print(now.month()); lcd.print("/");
  lcd.print(now.year());

  // Vérification des heures de prise
  for (int i = 0; i < 3; i++) {
    if (now.hour() == heures[i] && now.minute() == minutes[i] && !fait[i]) {
      lcd.clear();
      lcd.setCursor(0,0); lcd.print("Prendre le");
      lcd.setCursor(0,1); lcd.print("medicament !");
      digitalWrite(LED, HIGH);
      tone(BUZZER, 1000);
      // Attente de validation par le bouton
      while (digitalRead(BOUTON) == HIGH) { delay(100); }
      noTone(BUZZER);
      digitalWrite(LED, LOW);
      fait[i] = true;
      lcd.clear();
    }
  }
  // Réinitialisation des rappels le jour suivant
  if (now.hour() == 0 && now.minute() == 0) {
    fait[0] = fait[1] = fait[2] = false;
  }
  delay(500);
}
`,
  codeCorrige: `// Rappel de prise de médicament — version corrigée
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <RTClib.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);
RTC_DS3231 rtc;

const int LED = 7;
const int BUZZER = 8;      // buzzer ACTIF : digitalWrite suffit
const int BOUTON = 2;      // entre D2 et GND

const int NB_PRISES = 3;
int heures[NB_PRISES]  = {8, 13, 20};
int minutes[NB_PRISES] = {0, 0, 0};
bool fait[NB_PRISES]   = {false, false, false};
int jourMemorise = -1;

void setup() {
  lcd.init();
  lcd.backlight();
  pinMode(LED, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  pinMode(BOUTON, INPUT_PULLUP);

  if (!rtc.begin()) {
    lcd.print("RTC absente !");
    while (true) { }               // vérifier le câblage
  }
  if (rtc.lostPower()) {
    // module neuf ou pile changée : réglage à l'heure de la compilation
    rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
  }
  lcd.print("Rappel prises");
  delay(1500);
  lcd.clear();
}

void deuxChiffres(int n) {
  if (n < 10) lcd.print('0');
  lcd.print(n);
}

void loop() {
  DateTime maintenant = rtc.now();

  // nouveau jour : on remet les rappels à zéro (même si 00h00 a été manqué)
  if (maintenant.day() != jourMemorise) {
    jourMemorise = maintenant.day();
    for (int i = 0; i < NB_PRISES; i++) fait[i] = false;
  }

  lcd.setCursor(0, 0);
  lcd.print("Heure : ");
  deuxChiffres(maintenant.hour());
  lcd.print(':');
  deuxChiffres(maintenant.minute());
  lcd.print(':');
  deuxChiffres(maintenant.second());
  lcd.setCursor(0, 1);
  lcd.print("Date : ");
  deuxChiffres(maintenant.day());
  lcd.print('/');
  deuxChiffres(maintenant.month());
  lcd.print('/');
  deuxChiffres(maintenant.year() % 100);   // 30/11/26 : tient sur 16 colonnes

  for (int i = 0; i < NB_PRISES; i++) {
    if (!fait[i] && maintenant.hour() == heures[i] && maintenant.minute() == minutes[i]) {
      lcd.clear();
      lcd.print("Prendre le");
      lcd.setCursor(0, 1);
      lcd.print("medicament !");
      // alarme jusqu'à l'appui sur le bouton : LED et buzzer clignotent
      unsigned long t0 = millis();
      while (digitalRead(BOUTON) == HIGH) {
        bool allume = ((millis() - t0) / 250) % 2 == 0;
        digitalWrite(LED, allume);
        digitalWrite(BUZZER, allume);
      }
      digitalWrite(LED, LOW);
      digitalWrite(BUZZER, LOW);
      fait[i] = true;
      lcd.clear();
      lcd.print("Rappel valide !");
      delay(1500);
      lcd.clear();
    }
  }
  delay(200);
}
`,
  fiche: {
    objectif: 'Rappeler automatiquement l\'heure de prise des médicaments (8 h, 13 h, 20 h) : l\'écran affiche l\'heure et la date, la LED et le buzzer s\'activent, le rappel s\'arrête quand on appuie sur le bouton.',
    materiel: ['Arduino Uno', 'Écran LCD 16×2 I2C', 'Module RTC DS3231 (avec pile)', 'Buzzer 5 V', 'LED + résistance 220 Ω', 'Bouton poussoir', 'Alimentation 5 V, plaque d\'essai, fils'],
    connexions: [['Écran LCD I2C', 'SDA / SCL / VCC / GND', 'A4 / A5 / 5V / GND'], ['Module RTC DS3231', 'SDA / SCL / VCC / GND', 'A4 / A5 / 5V / GND'], ['Buzzer', '+ / −', 'D8 / GND'],
      ['LED', 'anode / cathode', 'D7 / GND (via 220 Ω)'], ['Bouton', 'borne 1 / borne 2', 'D2 / GND']],
    ecarts: [
      ['L\'horloge n\'est jamais mise à l\'heure', 'Un DS3231 neuf démarre au 01/01/2000 à 00:00. Le code ne fait jamais rtc.adjust() : l\'heure affichée est fausse et les rappels de 8 h, 13 h, 20 h ne correspondent à rien. Il faut régler l\'horloge une fois (rtc.lostPower() puis rtc.adjust()).'],
      ['La date déborde de l\'écran', '« Date : 30/11/2026 » fait 17 caractères : le dernier chiffre de l\'année disparaît. « Rappel Medicament » (17 caractères) est aussi coupé.'],
      ['Les chiffres restent affichés', 'Sans lcd.clear() ni espaces, quand le jour passe de 30 à 1 (ou la date raccourcit), les anciens chiffres restent à l\'écran : « 1/12/20266 ».'],
      ['Le rappel peut être raté', 'La remise à zéro n\'a lieu que si le programme tourne exactement à 00:00. Si la carte est éteinte à minuit, les rappels du lendemain ne se déclenchent pas.'],
      ['tone() et buzzer actif', 'tone(1000) sur un buzzer ACTIF donne un grésillement, pas un bip propre. Avec un buzzer actif, digitalWrite suffit ; tone() est fait pour un buzzer passif.'],
      ['Programme bloqué', 'Pendant l\'alarme, le while attend le bouton : l\'heure n\'est plus mise à jour. Et il faut garder le bouton appuyé jusqu\'à 100 ms pour être vu.'],
      ['rtc.begin() n\'est pas testé', 'Si le module est mal branché, le programme continue avec des valeurs absurdes (165:165).'],
    ],
    bibliotheques: ['RTClib (Adafruit)', 'LiquidCrystal I2C (Frank de Brabander)'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'sonometre', titre: 'Indicateur de niveau sonore', icone: '🎤',
  resume: 'Des LED verte, jaune et rouge indiquent si le bruit ambiant est faible, moyen ou élevé.',
  composants: [
    { type: 'son', id: 'micro', nom: 'Capteur de son (microphone)', fils: { VCC: '5V', GND: 'GND', AO: 'A0', DO: '' } },
    { type: 'led', id: 'verte', nom: 'LED verte', props: { couleur: 'verte' }, fils: { A: 'D8', K: 'GND' } },
    { type: 'led', id: 'jaune', nom: 'LED jaune', props: { couleur: 'jaune' }, fils: { A: 'D9', K: 'GND' } },
    { type: 'led', id: 'rouge', nom: 'LED rouge', props: { couleur: 'rouge' }, fils: { A: 'D10', K: 'GND' } },
  ],
  codeOrigine: `// Indicateur de niveau sonore

// Définition des broches
const int capteur = A0;   // Sortie du capteur sonore
const int ledVerte = 8;   // Bruit faible
const int ledJaune = 9;   // Bruit moyen
const int ledRouge = 10;  // Bruit élevé

// Seuils (à ajuster selon votre capteur)
const int seuilFaible = 300;  // < 300 : bruit faible
const int seuilEleve = 600;   // >= 600 : bruit élevé

void setup() {
  pinMode(ledVerte, OUTPUT);
  pinMode(ledJaune, OUTPUT);
  pinMode(ledRouge, OUTPUT);
}

void loop() {
  int valeur = analogRead(capteur); // Lecture du bruit

  // Réinitialisation des LED
  digitalWrite(ledVerte, LOW);
  digitalWrite(ledJaune, LOW);
  digitalWrite(ledRouge, LOW);

  // Indication du niveau sonore
  if (valeur < seuilFaible) {
    digitalWrite(ledVerte, HIGH);   // Bruit faible
  } else if (valeur < seuilEleve) {
    digitalWrite(ledJaune, HIGH);   // Bruit moyen
  } else {
    digitalWrite(ledRouge, HIGH);   // Bruit élevé
  }

  delay(100);   // Petit délai de rafraîchissement
}
`,
  codeCorrige: `// Indicateur de niveau sonore — version corrigée
// Le micro donne un signal qui oscille autour de 512 (2,5 V) :
// on mesure son amplitude (max - min) pendant 50 ms.
const int CAPTEUR = A0;
const int LED_VERTE = 8;
const int LED_JAUNE = 9;
const int LED_ROUGE = 10;

// Seuils sur l'amplitude crête à crête (à régler avec le moniteur série)
const int SEUIL_MOYEN = 30;
const int SEUIL_FORT  = 200;

void setup() {
  Serial.begin(9600);
  pinMode(LED_VERTE, OUTPUT);
  pinMode(LED_JAUNE, OUTPUT);
  pinMode(LED_ROUGE, OUTPUT);
}

void loop() {
  unsigned long debut = millis();
  int mini = 1023;
  int maxi = 0;
  while (millis() - debut < 50) {      // fenêtre de 50 ms
    int v = analogRead(CAPTEUR);
    if (v < mini) mini = v;
    if (v > maxi) maxi = v;
  }
  int amplitude = maxi - mini;
  Serial.println(amplitude);           // pour régler les seuils

  digitalWrite(LED_VERTE, amplitude < SEUIL_MOYEN);
  digitalWrite(LED_JAUNE, amplitude >= SEUIL_MOYEN && amplitude < SEUIL_FORT);
  digitalWrite(LED_ROUGE, amplitude >= SEUIL_FORT);
}
`,
  fiche: {
    objectif: 'Des LED indiquent si le bruit ambiant est faible (verte), moyen (jaune) ou élevé (rouge).',
    materiel: ['Arduino Uno', 'Capteur de son (microphone, module KY-038 ou équivalent)', '3 LED (verte, jaune, rouge)', '3 résistances 220 Ω', 'Plaque d\'essai, fils M/F, câble USB'],
    connexions: [['Capteur de son', 'VCC / GND', '5V / GND'], ['Capteur de son', 'OUT', 'A0'], ['LED verte', 'anode / cathode', 'D8 / GND (220 Ω)'], ['LED jaune', 'anode / cathode', 'D9 / GND (220 Ω)'], ['LED rouge', 'anode / cathode', 'D10 / GND (220 Ω)']],
    ecarts: [
      ['Le capteur ne donne pas un « niveau »', 'La sortie analogique du module est le signal du son lui-même : une onde qui oscille des centaines de fois par seconde autour de 2,5 V (≈ 512). Une seule lecture analogRead() tombe n\'importe où sur l\'onde. Dans le silence la valeur est ≈ 512 : la LED jaune est allumée en permanence, quel que soit le bruit.'],
      ['Ça marche dans un simulateur… avec un potentiomètre', 'Dans Tinkercad, il n\'y a pas de micro : on le remplace par un potentiomètre qui donne une valeur fixe. Le code semble marcher, mais pas avec le vrai capteur (comparez en mode idéal / réaliste et regardez l\'oscilloscope du capteur).'],
      ['La bonne méthode', 'Mesurer le minimum et le maximum pendant une courte fenêtre (50 ms) : l\'amplitude max − min représente le volume.'],
      ['Sensibilité', 'Ces modules sont peu sensibles : une conversation ne donne qu\'une amplitude de quelques dizaines de points. Les seuils se règlent avec le moniteur série, et le potentiomètre bleu du module.'],
    ],
    bibliotheques: ['aucune'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'telemetre', titre: 'Télémètre numérique', icone: '📏',
  resume: 'Mesurer la distance d\'un objet avec un capteur à ultrasons HC-SR04 et l\'afficher sur un écran LCD.',
  composants: [
    { type: 'hcsr04', id: 'us', nom: 'Capteur à ultrasons HC-SR04', fils: { VCC: '5V', TRIG: 'D9', ECHO: 'D10', GND: 'GND' } },
    { type: 'lcd_i2c', id: 'lcd', nom: 'Écran LCD 16×2 I2C' },
  ],
  codeOrigine: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);   // Adresse I2C (0x27)

const int trigPin = 9;      // Broche TRIG du HC-SR04
const int echoPin = 10;     // Broche ECHO du HC-SR04

long duration;              // Durée de l'écho
float distance;             // Distance calculée (cm)

void setup() {
  pinMode(trigPin, OUTPUT);
  pinMode(echoPin, INPUT);
  lcd.init();               // Initialiser l'écran LCD
  lcd.backlight();          // Allumer le rétroéclairage
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Télémètre numérique");
  delay(2000);
}

void loop() {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  duration = pulseIn(echoPin, HIGH);   // Mesurer la durée de l'écho
  distance = (duration * 0.0343) / 2;  // Calcul de la distance (cm)

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Distance :");
  lcd.setCursor(0, 1);
  lcd.print(distance);
  lcd.print(" cm");
  delay(500);
}
`,
  codeCorrige: `// Télémètre numérique — version corrigée
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);   // 0x27 ou 0x3F

const int trigPin = 9;
const int echoPin = 10;

void setup() {
  pinMode(trigPin, OUTPUT);
  pinMode(echoPin, INPUT);
  lcd.init();
  lcd.backlight();
  lcd.print("Telemetre");     // pas d'accent, 16 caractères maximum
  delay(1000);
  lcd.clear();
  lcd.print("Distance :");
}

void loop() {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);

  // 30 000 µs maximum : au-delà, pas d'obstacle (plus de 5 m)
  unsigned long duree = pulseIn(echoPin, HIGH, 30000);

  lcd.setCursor(0, 1);
  if (duree == 0) {
    lcd.print("hors de portee  ");
  } else {
    float distance = duree * 0.0343 / 2;
    lcd.print(distance, 1);
    lcd.print(" cm          ");   // espaces : effacent l'ancien texte
  }
  delay(200);
}
`,
  fiche: {
    objectif: 'Mesurer la distance d\'un objet et afficher la valeur sur un écran LCD. Formule : d = t × 0,0343 / 2 (t en µs, d en cm).',
    materiel: ['Arduino Uno', 'Capteur à ultrasons HC-SR04', 'Écran LCD 16×2 I2C', 'Résistance 220 Ω (non utilisée ici)', 'Connecteurs M/F ×4, M/M ×6, câble USB'],
    connexions: [['HC-SR04', 'VCC / GND', '5V / GND'], ['HC-SR04', 'TRIG', 'D9'], ['HC-SR04', 'ECHO', 'D10'], ['Écran LCD I2C', 'GND / VCC', 'GND / 5V'], ['Écran LCD I2C', 'SDA / SCL', 'A4 / A5']],
    ecarts: [
      ['Les accents s\'affichent en japonais', '« Télémètre numérique » : l\'écran LCD ne connaît pas les lettres accentuées. Chaque « é » ou « è » (2 octets en UTF-8) s\'affiche comme 2 caractères japonais. En plus, le texte fait 19 caractères pour 16 colonnes.'],
      ['Sans obstacle, le programme se fige', 'pulseIn() sans délai maximum attend jusqu\'à 1 seconde. Si l\'objet est trop loin (plus de 4 m) ou absorbe le son, l\'écho dure 38 ms : la distance affichée devient 651,7 cm, une valeur absurde.'],
      ['Portée réelle', 'Le HC-SR04 mesure entre 2 et 400 cm environ ; en dessous de 2 cm et au-delà de 4 m, les valeurs sont fausses. Les objets mous ou inclinés renvoient mal les ultrasons.'],
      ['Écran qui clignote', 'lcd.clear() à chaque mesure fait clignoter l\'écran.'],
      ['Code « 3 broches » de Tinkercad', 'Dans Tinkercad, le capteur PING n\'a qu\'une broche signal (même broche pour envoyer et recevoir). Ce code-là ne marche pas avec un HC-SR04 à 4 broches.'],
    ],
    bibliotheques: ['LiquidCrystal I2C (Frank de Brabander)'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'meteo', titre: 'Mini station météorologique', icone: '⛅',
  resume: 'Afficher la température, l\'humidité (DHT11) et la pression atmosphérique (BMP180), avec une LED d\'alerte chaleur.',
  composants: [
    { type: 'dht', id: 'dht', nom: 'Capteur DHT11', fils: { VCC: '5V', DATA: 'D2', GND: 'GND' } },
    { type: 'bmp180', id: 'bmp', nom: 'Capteur BMP180' },
    { type: 'lcd_i2c', id: 'lcd', nom: 'Écran LCD 16×2 I2C' },
    { type: 'led', id: 'verte', nom: 'LED verte', props: { couleur: 'verte' }, fils: { A: 'D3', K: 'GND' } },
    { type: 'led', id: 'rouge', nom: 'LED rouge', props: { couleur: 'rouge' }, fils: { A: 'D4', K: 'GND' } },
  ],
  codeOrigine: `// Mini station météorologique
#include <DHT.h>
#include <Adafruit_BMP085.h>
#include <LiquidCrystal_I2C.h>

// Définition des broches
#define DHTPIN 2
#define DHTTYPE DHT11
#define LED_VERTE 3
#define LED_ROUGE 4

// Objets
DHT dht(DHTPIN, DHTTYPE);
Adafruit_BMP085 bmp;
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  lcd.init();
  lcd.backlight();
  dht.begin();
  bmp.begin();
  pinMode(LED_VERTE, OUTPUT);
  pinMode(LED_ROUGE, OUTPUT);
}

void loop() {
  // Lecture température et humidité
  float t = dht.readTemperature();
  float h = dht.readHumidity();

  // Lecture pression atmosphérique
  float p = bmp.readPressure() / 100.0; // hPa

  // Affichage sur LCD
  lcd.setCursor(0, 0);
  lcd.print("T:"); lcd.print(t, 1); lcd.print(" °C");
  lcd.print("  H:"); lcd.print(h, 0); lcd.print(" %");
  lcd.setCursor(0, 1);
  lcd.print("P:"); lcd.print(p, 1); lcd.print(" hPa");

  // Indication par LED
  if (t >= 30) {                 // Température élevée
    digitalWrite(LED_ROUGE, HIGH);
    digitalWrite(LED_VERTE, LOW);
  } else {                       // Température normale
    digitalWrite(LED_ROUGE, LOW);
    digitalWrite(LED_VERTE, HIGH);
  }
  delay(2000);                   // Mise à jour toutes les 2 s
}
`,
  codeCorrige: `// Mini station météo — version corrigée
#include <DHT.h>
#include <Adafruit_BMP085.h>
#include <LiquidCrystal_I2C.h>

#define DHTPIN 2
#define DHTTYPE DHT11
#define LED_VERTE 3
#define LED_ROUGE 4

DHT dht(DHTPIN, DHTTYPE);
Adafruit_BMP085 bmp;
LiquidCrystal_I2C lcd(0x27, 16, 2);
bool bmpOk = false;

void setup() {
  lcd.init();
  lcd.backlight();
  dht.begin();
  bmpOk = bmp.begin();          // false si le capteur ne répond pas
  pinMode(LED_VERTE, OUTPUT);
  pinMode(LED_ROUGE, OUTPUT);
  if (!bmpOk) {
    lcd.print("BMP180 absent");
    delay(2000);
  }
}

void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();

  lcd.clear();
  lcd.setCursor(0, 0);
  if (isnan(t) || isnan(h)) {
    lcd.print("Erreur DHT11");
  } else {
    // « T:23C  H:55% » : 13 caractères, tient sur la ligne
    lcd.print("T:");
    lcd.print(t, 0);           // le DHT11 ne donne pas de décimale
    lcd.print((char)223);      // symbole degré de l'écran LCD
    lcd.print("C  H:");
    lcd.print(h, 0);
    lcd.print("%");
  }

  lcd.setCursor(0, 1);
  if (bmpOk) {
    float p = bmp.readPressure() / 100.0;   // Pa -> hPa
    lcd.print("P:");
    lcd.print(p, 1);
    lcd.print(" hPa");
  }

  if (!isnan(t) && t >= 30) {
    digitalWrite(LED_ROUGE, HIGH);
    digitalWrite(LED_VERTE, LOW);
  } else {
    digitalWrite(LED_ROUGE, LOW);
    digitalWrite(LED_VERTE, HIGH);
  }
  delay(2000);   // le DHT11 ne mesure pas plus vite
}
`,
  fiche: {
    objectif: 'Afficher la température, l\'humidité et la pression atmosphérique. LED verte si la température est inférieure à 30 °C, LED rouge au-delà (alerte chaleur).',
    materiel: ['Arduino Uno', 'Capteur DHT11 (température et humidité)', 'Capteur BMP180 (pression)', 'Écran LCD 16×2 I2C', 'LED verte + LED rouge', '2 résistances 220 Ω', 'Plaque d\'essai, fils M/F, câble USB'],
    connexions: [['DHT11', 'VCC / DATA / GND', '5V / D2 / GND'], ['BMP180', 'VCC / GND', '5V / GND'], ['BMP180', 'SDA / SCL', 'A4 / A5'], ['Écran LCD I2C', 'SDA / SCL / VCC / GND', 'A4 / A5 / 5V / GND'],
      ['LED verte', 'anode / cathode', 'D3 / GND (220 Ω)'], ['LED rouge', 'anode / cathode', 'D4 / GND (220 Ω)']],
    ecarts: [
      ['La première ligne déborde', '« T:24.0 °C  H:57 % » occupe 18 cases (le ° en prend 2) sur un écran de 16 colonnes : le « % » disparaît, et à 100 % d\'humidité on lit « H:10 ».'],
      ['Le symbole ° s\'affiche en japonais', 'Le « ° » est envoyé en 2 octets UTF-8 que l\'écran affiche comme « ツー ». Le symbole degré de l\'écran s\'obtient avec lcd.print((char)223);.'],
      ['Fausse précision', 'Le DHT11 ne mesure qu\'au degré près (±2 °C) et à 1 % près (±5 %) : afficher une décimale (23.0) est trompeur.'],
      ['« nan » à l\'écran', 'Si le DHT11 rate une mesure (fil, lecture trop tôt), readTemperature() renvoie « nan » : le code ne le teste pas et allume la LED verte.'],
      ['bmp.begin() n\'est pas testé', 'Si le BMP180 ne répond pas, la pression affichée est absurde sans aucun message.'],
      ['Restes de texte', 'Sans lcd.clear() ni espaces, quand un nombre raccourcit (100 % → 99 %), un ancien caractère reste affiché.'],
    ],
    bibliotheques: ['DHT sensor library (Adafruit) + Adafruit Unified Sensor', 'Adafruit BMP085 Library', 'LiquidCrystal I2C (Frank de Brabander)'],
  }
},

/* ------------------------------------------------------------------ */
{
  id: 'blink', titre: 'Exemple : clignotant (Blink)', icone: '✨', exemple: true,
  resume: 'Le premier programme : faire clignoter une LED.',
  composants: [{ type: 'led', id: 'led', nom: 'LED rouge', fils: { A: 'D13', K: 'GND' } }],
  codeOrigine: `// Fait clignoter une LED branchée sur la broche 13
const int LED = 13;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(LED, HIGH);   // allumer
  delay(500);
  digitalWrite(LED, LOW);    // éteindre
  delay(500);
}
`,
  fiche: { objectif: 'Faire clignoter une LED (une demi-seconde allumée, une demi-seconde éteinte). La LED « L » de la carte, reliée à la broche 13, clignote aussi.', materiel: ['Arduino Uno', 'LED + résistance 220 Ω'], connexions: [['LED', 'anode / cathode', 'D13 / GND (220 Ω)']], ecarts: [], bibliotheques: ['aucune'] }
},

/* ------------------------------------------------------------------ */
{
  id: 'scanner', titre: 'Outil : scanner I2C (trouver l\'adresse)', icone: '🔍', exemple: true,
  resume: 'Affiche dans le moniteur série l\'adresse de chaque module I2C branché (écran 0x27 ou 0x3F, horloge 0x68…).',
  composants: [
    { type: 'lcd_i2c', id: 'lcd', nom: 'Écran LCD 16×2 I2C', props: { puce: 'PCF8574A', adr: '0x3F' } },
    { type: 'ds3231', id: 'rtc', nom: 'Horloge RTC DS3231' },
  ],
  codeOrigine: `// Scanner I2C : cherche les modules branchés sur SDA (A4) / SCL (A5)
#include <Wire.h>

void setup() {
  Wire.begin();
  Serial.begin(9600);
  Serial.println("Scanner I2C");
}

void loop() {
  int nb = 0;
  for (byte adresse = 1; adresse < 127; adresse++) {
    Wire.beginTransmission(adresse);
    byte erreur = Wire.endTransmission();
    if (erreur == 0) {
      Serial.print("Module trouve a l'adresse 0x");
      if (adresse < 16) Serial.print("0");
      Serial.println(adresse, HEX);
      nb++;
    }
  }
  if (nb == 0) Serial.println("Aucun module I2C trouve");
  Serial.println("---");
  delay(3000);
}
`,
  fiche: { objectif: 'Trouver l\'adresse réelle d\'un écran I2C (souvent 0x27 ou 0x3F) avant d\'écrire LiquidCrystal_I2C lcd(adresse, 16, 2);. Ouvrez le moniteur série à 9600 bauds.', materiel: ['Arduino Uno', 'Un ou plusieurs modules I2C'], connexions: [['Module I2C', 'SDA / SCL / VCC / GND', 'A4 / A5 / 5V / GND']], ecarts: [['Ici, l\'écran est en 0x3F', 'Dans ce montage, l\'écran a une puce PCF8574A : son adresse est 0x3F et non 0x27. Un code écrit avec 0x27 laisse l\'écran vide. Le DS3231 répond en 0x68, et sa mémoire EEPROM en 0x57.']], bibliotheques: ['Wire (déjà installée)'] }
},

/* ------------------------------------------------------------------ */
{
  id: 'libre', titre: 'Projet libre', icone: '🧪', exemple: true,
  resume: 'Une carte vide : ajoutez vos composants dans l\'onglet Câblage et écrivez votre programme.',
  composants: [],
  codeOrigine: `void setup() {
  // s'exécute une seule fois, au démarrage
  Serial.begin(9600);
}

void loop() {
  // s'exécute en boucle
}
`,
  fiche: { objectif: 'Montage personnel : ajoutez les composants (onglet Câblage), reliez-les aux broches, puis téléversez votre programme.', materiel: [], connexions: [], ecarts: [], bibliotheques: [] }
},
];

if (typeof module !== 'undefined') module.exports = Projets;
