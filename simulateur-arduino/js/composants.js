'use strict';
/* =====================================================================
   Simulateur Arduino STI2D — composants.js
   - La carte Arduino Uno : broches, réseaux électriques (nets), tensions,
     bus I2C, interruptions, événements datés.
   - Les composants, avec leur comportement RÉEL (mode réaliste) ou
     IDÉAL (comme un simulateur simplifié) : rebonds des boutons, module
     de pluie actif à l'état bas, micro centré sur 512, horloge non réglée,
     écran I2C à l'adresse 0x27, bruit de mesure, etc.
   ===================================================================== */
const Composants = (() => {

const LBL = [...Array(14).keys()].map(i => 'D' + i).concat([0, 1, 2, 3, 4, 5].map(i => 'A' + i));
const IDX = Object.fromEntries(LBL.map((l, i) => [l, i]));
const RAILS = ['5V', '3V3', 'GND', 'VIN'];
const PWM = new Set([3, 5, 6, 9, 10, 11]);
const lbl = p => p >= 0 ? LBL[p] : 'rien';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hash = n => { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const fmt = (x, d = 2) => Number(x).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

/* ---------------------------------------------------------------------
   Contrôleur d'écran HD44780 (mémoire d'affichage, curseur…)
   --------------------------------------------------------------------- */
class HD44780 {
  constructor() { this.reset(); }
  reset() {
    this.init = false; this.dd = new Array(128).fill(32); this.cg = Array.from({ length: 8 }, () => new Array(8).fill(0));
    this.ac = 0; this.affOn = false; this.curseur = false; this.clignote = false; this.inc = true; this.decalAuto = false;
    this.decal = 0; this.lignes = 2; this.cgMode = false; this.cgAdr = 0; this.version = 0;
  }
  initialiser(cols, rows) {
    this.init = true; this.lignes = rows > 1 ? 2 : 1; this.clear(); this.affOn = true; this.curseur = false; this.clignote = false;
    this.inc = true; this.decalAuto = false; this.version++;
  }
  clear() { this.dd.fill(32); this.ac = 0; this.decal = 0; this.inc = true; this.cgMode = false; this.version++; }
  home() { this.ac = 0; this.decal = 0; this.cgMode = false; this.version++; }
  setDD(a) { this.ac = a & 0x7F; if (this.ac >= 0x28 && this.ac < 0x40) this.ac = 0x40; if (this.ac >= 0x68) this.ac = 0x00; this.cgMode = false; this.version++; }
  creerCar(n, octets) {
    const t = this.cg[n & 7];
    for (let i = 0; i < 8; i++) t[i] = (Array.isArray(octets) ? (octets[i] || 0) : 0) & 0x1F;
    this.cgMode = true; this.cgAdr = ((n & 7) << 3) + 8; this.version++;
  }
  ecrire(b) {
    if (!this.init) return;
    b &= 255;
    if (this.cgMode) { this.cg[(this.cgAdr >> 3) & 7][this.cgAdr & 7] = b & 0x1F; this.cgAdr = (this.cgAdr + 1) & 63; this.version++; return; }
    this.dd[this.ac] = b;
    if (((this.ac & 0x3F) >= 16) && !this.decalAuto && this.decal === 0) this.debord = true;
    if (this.inc) { this.ac++; if (this.ac === 0x28) this.ac = 0x40; else if (this.ac === 0x68) this.ac = 0x00; }
    else { this.ac--; if (this.ac < 0) this.ac = 0x67; else if (this.ac === 0x3F) this.ac = 0x27; }
    if (this.decalAuto) this.decal = (this.decal + (this.inc ? 1 : 39)) % 40;
    this.version++;
  }
  ligne(r) {
    const base = r === 0 ? 0x00 : 0x40, res = [];
    for (let i = 0; i < 16; i++) res.push(this.dd[base + ((i + this.decal) % 40)]);
    return res;
  }
}
// ROM A00 (écrans vendus en Europe) : ce que l'écran affiche pour chaque octet
const KANA = '。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜';
const SYMB = ['α', 'ä', 'β', 'ε', 'μ', 'σ', 'ρ', 'g', '√', '⁻¹', 'j', 'ˣ', '¢', '£', 'ñ', 'ö', 'p', 'q', 'θ', '∞', 'Ω', 'ü', 'Σ', 'π', 'x̄', 'y', '千', '万', '円', '÷', ' ', '█'];
function glyphe(c) {
  if (c < 8 || (c >= 8 && c < 16)) return null;
  if (c < 32) return ' ';
  if (c === 0x5C) return '¥';
  if (c === 0x7E) return '→';
  if (c === 0x7F) return '←';
  if (c < 0x7F) return String.fromCharCode(c);
  if (c < 0xA0) return ' ';
  if (c === 0xA0) return ' ';
  if (c <= 0xDF) return KANA[c - 0xA1];
  return SYMB[c - 0xE0];
}

/* ---------------------------------------------------------------------
   La carte Arduino Uno
   --------------------------------------------------------------------- */
class Carte {
  constructor() {
    this.comps = []; this.realiste = true; this.vcc = 4.85; this.vm = null;
    this.diags = new Map(); this.surDiag = null; this.surSerie = null;
    this.sousTension = true; this.nets = null; this.baudMoniteur = 9600;
    this.reinitialiser();
  }
  reinitialiser() {
    this.pins = LBL.map(() => ({ mode: 0, out: 0, pwm: -1, tone: 0, toneFin: 0, servoUs: 0 }));
    this.servos = new Set(); this.toneBroche = -1; this.irqs = {}; this.wireActif = false;
    this.evts = []; this.prochainEvt = Infinity;
    this.activite = { tx: 0, rx: 0, l: 0 };
    this.usage = LBL.map(() => ({ ecrit: 0, lu: 0, analog: 0, mode: false }));
    this.serieBaud = 0;
  }
  ajouter(c) { c.carte = this; this.comps.push(c); this.nets = null; return c; }
  retirer(id) { this.comps = this.comps.filter(c => c.id !== id); this.nets = null; }
  comp(id) { return this.comps.find(c => c.id === id); }
  cablageModifie() { this.nets = null; }

  diag(code, niv, titre, texte, solution, ligne) {
    const d = this.diags.get(code);
    if (d) { d.n++; return; }
    this.diags.set(code, { code, niv, titre, texte, solution, ligne: ligne || 0, n: 1, exec: true });
    if (this.surDiag) this.surDiag();
  }
  diagVm(code, niv, titre, texte, solution) { this.diag(code, niv, titre, texte, solution, this.vm ? this.vm.ligne : 0); }

  // --- réseaux électriques ---
  calculerNets() {
    const parent = new Map();
    const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const add = x => { if (!parent.has(x)) parent.set(x, x); };
    const union = (a, b) => { add(a); add(b); const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    for (const l of LBL) add(l);
    for (const r of RAILS) add(r);
    for (const c of this.comps) for (const b of c.def.broches) {
      const ep = c.id + '.' + b.id; add(ep);
      const f = c.fils[b.id];
      if (f) union(ep, f);
    }
    const nets = new Map();
    for (const ep of parent.keys()) {
      const r = find(ep);
      if (!nets.has(r)) nets.set(r, { eps: [], pins: [], rails: [], comps: [] });
      const n = nets.get(r); n.eps.push(ep);
      if (ep in IDX) n.pins.push(IDX[ep]);
      else if (RAILS.includes(ep)) n.rails.push(ep);
      else { const i = ep.indexOf('.'); const c = this.comp(ep.slice(0, i)); if (c) n.comps.push([c, ep.slice(i + 1)]); }
    }
    this.netDe = new Map();
    for (const ep of parent.keys()) this.netDe.set(ep, nets.get(find(ep)));
    for (const n of nets.values()) {
      if (n.rails.includes('GND') && n.rails.some(r => r !== 'GND')) n.court = 'alim';
      if (n.rails.length > 1 && !n.rails.includes('GND')) n.court = 'alim';
    }
    this.nets = nets;
  }
  net(ep) { if (!this.nets) this.calculerNets(); return this.netDe.get(ep); }

  sourcePin(p) {
    const s = this.pins[p];
    if (s.mode === 1) {
      if (s.tone) return { v: this.vcc * 0.5, r: 25, freq: s.tone };
      if (this.servos.has(p) && s.servoUs) return { v: this.vcc * s.servoUs / 20000, r: 25, servo: s.servoUs };
      if (s.pwm >= 0) return { v: this.vcc * s.pwm, r: 25, pwm: s.pwm };
      return { v: s.out ? this.vcc : 0, r: 25 };
    }
    if (s.out) return { v: this.vcc, r: 35000, pullup: true };
    return null;
  }

  tensionNet(n, t, prof = 0, exclu = null) {
    if (!n) return null;
    if (n.court) return { v: 0, r: 0.01, court: true };
    let G = 0, I = 0, nb = 0, vmin = Infinity, vmax = -Infinity, forts = 0, info = null;
    const ajout = s => {
      if (!s) return;
      G += 1 / s.r; I += s.v / s.r; nb++;
      if (s.r < 200) { forts++; vmin = Math.min(vmin, s.v); vmax = Math.max(vmax, s.v); }
      if (!info && (s.pwm !== undefined || s.freq || s.servo)) info = s;
    };
    for (const r of n.rails) ajout(r === '5V' ? { v: this.vcc, r: 0.05 } : r === 'GND' ? { v: 0, r: 0.05 } : r === '3V3' ? { v: 3.3, r: 0.5 } : { v: Math.max(0, this.vcc - 0.7), r: 3 });
    for (const p of n.pins) ajout(this.sourcePin(p));
    if (prof < 4) for (const [c, b] of n.comps) if (c !== exclu) ajout(c.source(b, t, this, prof + 1));
    if (!nb) return null;
    const res = { v: I / G, r: 1 / G };
    if (info) { res.pwm = info.pwm; res.freq = info.freq; res.servo = info.servo; }
    if (forts >= 2 && vmax - vmin > 1) { res.court = true; n.conflit = true; } else n.conflit = false;
    return res;
  }
  tension(ep, t, prof = 0, exclu = null) { return this.tensionNet(this.net(ep), t, prof, exclu); }

  // --- fonctions du cœur Arduino ---
  notifier(p, t) {
    const n = this.net(LBL[p]);
    if (n) for (const [c, b] of n.comps) if (c.surBroche) c.surBroche(this, b, t);
    this.changement(t);
  }
  pinMode(p, m) {
    if (p < 0 || p > 19) return;
    const s = this.pins[p];
    this.usage[p].mode = true;
    if (m === 2) { s.mode = 0; s.out = 1; }
    else if (m === 0) { s.mode = 0; s.out = 0; }
    else s.mode = 1;
    this.notifier(p, this.vm ? this.vm.t : 0);
  }
  digitalWrite(p, v) {
    const s = this.pins[p];
    this.usage[p].ecrit++;
    if (s.pwm >= 0) s.pwm = -1;
    if (s.mode !== 1 && v) {
      const n = this.net(LBL[p]);
      if (n && n.comps.some(([c]) => c.type === 'led' || c.type === 'buzzer' || c.type === 'relais')) {
        this.diagVm('dw-sans-pinmode-' + p, 'alerte', `digitalWrite(${lbl(p)}, HIGH) sans pinMode(${lbl(p)}, OUTPUT)`,
          `La broche ${lbl(p)} est restée en entrée : digitalWrite(HIGH) n'active que la petite résistance interne (environ 35 kΩ). Le courant est minuscule : une LED brille à peine, un buzzer ou un relais ne fonctionne pas.`,
          `Ajoutez pinMode(${p < 14 ? p : 'A' + (p - 14)}, OUTPUT); dans setup().`);
      }
    }
    s.out = v ? 1 : 0;
    if (p === 13) this.activite.l = s.out;
    this.notifier(p, this.vm ? this.vm.t : 0);
  }
  analogWrite(p, val) {
    const s = this.pins[p];
    s.mode = 1; this.usage[p].ecrit++; this.usage[p].mode = true;
    if (val > 255 || val < 0) {
      this.diagVm('aw-plage-' + p, 'alerte', `analogWrite(${lbl(p)}, ${val}) : valeur hors de 0 à 255`,
        `analogWrite() ne prend que des valeurs de 0 à 255 (8 bits). ${val} est tronqué en ${val & 255} : la LED ou le moteur ne fait pas ce qui est prévu.`, 'Utilisez map(valeur, 0, 1023, 0, 255) ou constrain(valeur, 0, 255).');
    }
    if (val === 0) { s.pwm = -1; s.out = 0; }
    else if (val === 255) { s.pwm = -1; s.out = 1; }
    else {
      const v8 = val & 255;
      const desactive = ((p === 9 || p === 10) && this.servos.size) || ((p === 3 || p === 11) && this.toneBroche >= 0);
      if (!PWM.has(p) || desactive) {
        s.pwm = -1; s.out = v8 >= 128 ? 1 : 0;
        if (!PWM.has(p)) this.diagVm('aw-nonpwm-' + p, 'alerte', `analogWrite sur ${lbl(p)} qui n'est pas une sortie PWM`,
          `Sur l'Uno, seules les broches 3, 5, 6, 9, 10 et 11 (marquées ~) font du PWM. Sur ${lbl(p)}, analogWrite(${val}) donne simplement ${v8 >= 128 ? 'HIGH' : 'LOW'} : pas de variation.`, 'Branchez le composant sur une broche ~ (3, 5, 6, 9, 10 ou 11).');
        else this.diagVm('aw-desactive-' + p, 'alerte', `PWM indisponible sur ${lbl(p)}`,
          (p === 9 || p === 10) ? 'La bibliothèque Servo utilise le timer 1 : analogWrite() ne fonctionne plus sur les broches 9 et 10.' : 'tone() utilise le timer 2 : analogWrite() ne fonctionne plus sur les broches 3 et 11 tant qu\'un son est joué.',
          'Utilisez une autre broche PWM (5 ou 6).');
      } else { s.pwm = v8 / 255; s.out = 1; }
    }
    this.notifier(p, this.vm ? this.vm.t : 0);
  }
  digitalRead(p, t) {
    this.usage[p].lu++;
    const s = this.pins[p];
    if (s.mode === 1) {
      if (s.pwm >= 0) return ((t * 0.00049) % 1) < s.pwm ? 1 : 0;
      return s.out;
    }
    const r = this.tension(LBL[p], t);
    if (!r || r.r > 2e6) return this.flottant(p, t);
    const v = r.v;
    if (v >= 0.6 * this.vcc) return 1;
    if (v <= 0.3 * this.vcc) return 0;
    if (!this.realiste) return v > this.vcc / 2 ? 1 : 0;
    this.diagVm('zone-indet-' + p, 'alerte', `tension intermédiaire sur ${lbl(p)} (${fmt(v)} V)`,
      `Entre 1,5 V et 3 V, l'Arduino ne sait pas si l'entrée vaut HIGH ou LOW : la lecture est aléatoire.`, 'Vérifiez le câblage et les résistances.');
    return hash(Math.floor(t / 997) + p) > 0.5 ? 1 : 0;
  }
  flottant(p, t) {
    this.diagVm('flottant-' + p, 'alerte', `broche ${lbl(p)} lue « en l'air » (flottante)`,
      `Rien ne fixe la tension de ${lbl(p)} quand le bouton (ou le capteur) est ouvert : la broche capte les parasites et digitalRead() renvoie HIGH ou LOW au hasard. C'est le cas d'un bouton branché sans résistance de tirage.`,
      'Utilisez pinMode(broche, INPUT_PULLUP); et branchez le bouton entre la broche et GND (appuyé = LOW, relâché = HIGH).');
    if (!this.realiste) return 0;
    const k = Math.floor(t / 4000);
    return (hash(k * 31 + p) > 0.55) !== (Math.sin(t * 0.000314) > 0.6) ? 1 : 0;
  }
  analogRead(ch, t) {
    const p = 14 + ch;
    this.usage[p].analog++;
    if (this.wireActif && (p === 18 || p === 19)) {
      this.diagVm('a4a5-i2c', 'erreur', `analogRead(A${ch}) alors que le bus I2C est utilisé`, 'Sur l\'Uno, A4 et A5 sont aussi SDA et SCL du bus I2C (écran, horloge…). On ne peut pas les utiliser en entrée analogique en même temps.', 'Branchez le capteur sur A0, A1, A2 ou A3.');
    }
    const s = this.pins[p];
    let val;
    if (s.mode === 1) val = s.out ? 1023 : 0;
    else {
      const r = this.tension(LBL[p], t);
      if (!r || r.r > 2e6) {
        this.diagVm('flottant-a' + ch, 'alerte', `entrée A${ch} lue alors que rien n'y est branché`,
          'Une entrée analogique « en l\'air » donne des valeurs qui changent au hasard (souvent entre 200 et 800).', 'Vérifiez le fil du capteur et la masse commune (GND).');
        val = this.realiste ? Math.round(450 + 180 * Math.sin(t * 0.000314) + 60 * (hash(Math.floor(t / 1000) + ch) - 0.5)) : 0;
      } else {
        let v = r.v;
        if (v > this.vcc + 0.4) {
          this.diagVm('surtension-a' + ch, 'erreur', `${fmt(v)} V sur l'entrée A${ch} : danger !`,
            `Une entrée de l'Arduino ne supporte pas plus de 5 V. Au-delà, le microcontrôleur peut être détruit. La lecture reste bloquée à 1023.`,
            'Réduisez la tension (pont diviseur adapté) : la tension sur la broche doit rester inférieure à 5 V.');
          v = this.vcc + 0.6;
        }
        val = Math.floor(v / this.vcc * 1024);
        if (this.realiste) val += Math.round((hash(Math.floor(t / 113) * 7 + ch) - 0.5) * 2.6);
        val = clamp(val, 0, 1023);
      }
    }
    const n = this.net(LBL[p]);
    if (n) for (const [c, b] of n.comps) if (c.echantillon) c.echantillon(b, t, val);
    return val;
  }
  tone(p, f, duree) {
    if (this.toneBroche >= 0 && this.toneBroche !== p) {
      this.diagVm('tone-double', 'alerte', 'deux tone() en même temps', `Un seul son à la fois est possible avec tone(). Le son sur ${lbl(p)} est ignoré tant que celui sur ${lbl(this.toneBroche)} n'est pas arrêté par noTone().`, `Appelez noTone(${this.toneBroche}) avant.`);
      return;
    }
    if (f < 31) this.diagVm('tone-bas', 'info', `tone(${f} Hz)`, 'La fréquence minimale de tone() est 31 Hz.', '');
    const s = this.pins[p];
    s.mode = 1; s.tone = Math.max(31, f); this.toneBroche = p;
    for (const q of [3, 11]) if (this.pins[q].pwm >= 0) this.pins[q].pwm = -1;
    const t = this.vm ? this.vm.t : 0;
    s.toneFin = duree ? t + duree * 1000 : Infinity;
    if (duree) this.planifier(s.toneFin, () => { if (s.toneFin <= this.vm.t + 1) this.noTone(p); });
    this.notifier(p, t);
  }
  noTone(p) {
    const s = this.pins[p];
    s.tone = 0; s.out = 0; s.toneFin = 0;
    if (this.toneBroche === p) this.toneBroche = -1;
    this.notifier(p, this.vm ? this.vm.t : 0);
  }
  servoAttache(p, us) {
    if (p < 0 || p > 19) return;
    this.servos.add(p); const s = this.pins[p]; s.mode = 1; s.servoUs = us;
    for (const q of [9, 10]) if (this.pins[q].pwm >= 0) this.pins[q].pwm = -1;
    this.notifier(p, this.vm ? this.vm.t : 0);
  }
  servoDetache(p) { this.servos.delete(p); this.pins[p].servoUs = 0; this.notifier(p, this.vm ? this.vm.t : 0); }
  servoSignal(p, us) { this.pins[p].servoUs = us; }

  pulseIn(p, etat, delai, t) {
    const n = this.net(LBL[p]);
    if (n) {
      for (const [c, b] of n.comps) {
        if (c.impulsion) { const r = c.impulsion(b, etat, t, delai, this); if (r) return r; }
      }
      if (n.comps.some(([c, b]) => c.type === 'hcsr04' && b === 'TRIG')) {
        this.diagVm('pulsein-trig', 'erreur', `pulseIn() sur la broche TRIG (${lbl(p)})`,
          'L\'écho revient sur la broche ECHO du HC-SR04, pas sur TRIG. Ce code ressemble à celui du capteur à 3 broches de Tinkercad (« PING ») où la même broche sert à émettre et recevoir.',
          'Avec un HC-SR04 (4 broches) : impulsion sur TRIG, puis pulseIn(echoPin, HIGH, 30000) sur ECHO.');
      }
    }
    return { duree: 0, fin: t + delai };
  }

  // --- interruptions et événements datés ---
  attacherIrq(p, fn, mode) { this.irqs[p] = { fn, mode, niveau: this.niveauBrut(p) }; }
  detacherIrq(p) { delete this.irqs[p]; }
  niveauBrut(p, tEval) {
    const t = tEval !== undefined ? tEval : (this.vm ? this.vm.t : 0);
    const s = this.pins[p];
    if (s.mode === 1) return s.out;
    const r = this.tension(LBL[p], t);
    if (!r) return this.realiste ? (hash(Math.floor(t / 4000) * 31 + p) > 0.55 ? 1 : 0) : 0;
    return r.v >= 0.5 * this.vcc ? 1 : 0;
  }
  changement(t) {
    const vm = this.vm;
    if (!vm) return;
    for (const p in this.irqs) {
      const q = this.irqs[p];
      const nv = this.niveauBrut(+p, typeof t === 'number' ? t : undefined);
      const ancien = q.niveau; q.niveau = nv;
      const dec = (q.mode === 1 && nv !== ancien) || (q.mode === 2 && ancien === 1 && nv === 0) || (q.mode === 3 && ancien === 0 && nv === 1) || (q.mode === 0 && nv === 0);
      if (dec && vm.irqEnAttente.length < 4) vm.irqEnAttente.push(q.fn);
    }
  }
  planifier(t, fn) {
    const e = { t, fn };
    let i = this.evts.length;
    while (i > 0 && this.evts[i - 1].t > t) i--;
    this.evts.splice(i, 0, e);
    this.prochainEvt = this.evts[0].t;
  }
  avancer(t) {
    while (this.evts.length && this.evts[0].t <= t) { const e = this.evts.shift(); e.fn(e.t); }
    this.prochainEvt = this.evts.length ? this.evts[0].t : Infinity;
  }

  // --- périphériques ---
  i2c(adr, puce) {
    for (const c of this.comps) {
      if (!c.repondI2C || !c.alimente() || !c.busOk()) continue;
      if (c.type === 'lcd_i2c' && puce && !this.realiste) return c;   // mode idéal : l'écran répond toujours
      if (!c.repond(adr)) continue;
      if (puce && c.puce && !c.puce().startsWith(puce)) continue;
      return c;
    }
    return null;
  }
  lcdI2cPresents() {
    return this.comps.filter(c => c.type === 'lcd_i2c').map(c => ({ puce: c.puce(), adresse: c.adresse(), alimente: c.alimente(), busOk: c.busOk() }));
  }
  trouver(type, broche, p) { return this.comps.find(c => c.type === type && c.pinArduino(broche) === p); }
  trouverHx711(dt, sck) {
    const c = this.comps.find(x => x.type === 'hx711');
    if (!c || !c.alimente()) return null;
    if (c.pinArduino('DT') !== dt || c.pinArduino('SCK') !== sck) {
      this.diagVm('hx711-cablage', 'erreur', 'HX711 : broches du code ≠ câblage',
        `Le code utilise DT = ${lbl(dt)} et SCK = ${lbl(sck)}, mais le module est branché DT → ${lbl(c.pinArduino('DT'))} et SCK → ${lbl(c.pinArduino('SCK'))}.`, 'Mettez le code et le câblage d\'accord.');
      return null;
    }
    return c;
  }
  lierLcdParallele(lib) {
    const comp = this.comps.find(c => c.type === 'lcd_par');
    if (!comp) { this.diagVm('lcd-par-absent', 'erreur', 'aucun écran LCD parallèle branché', 'Le code utilise LiquidCrystal (écran à 16 broches) mais aucun écran de ce type n\'est dans le montage.', ''); return { comp: null }; }
    if (!comp.alimente('VDD', 'VSS')) { this.diagVm('lcd-par-alim', 'erreur', 'écran LCD non alimenté', 'VDD doit aller au 5V et VSS au GND.', ''); return { comp: null }; }
    const pin = b => comp.pinArduino(b);
    const err = [];
    if (pin('RS') !== lib.rs) err.push(`RS : le code utilise ${lbl(lib.rs)}, le fil RS va sur ${lbl(pin('RS'))}`);
    if (pin('E') !== lib.en) err.push(`E : le code utilise ${lbl(lib.en)}, le fil E va sur ${lbl(pin('E'))}`);
    const nRW = this.net(comp.id + '.RW');
    if (lib.rw === 255 && !(nRW && nRW.rails.includes('GND'))) err.push('RW doit être relié au GND (sinon l\'écran est en mode lecture)');
    if (lib.rw !== 255 && pin('RW') !== lib.rw) err.push(`RW : le code utilise ${lbl(lib.rw)}, le fil RW va sur ${lbl(pin('RW'))}`);
    if (err.length) {
      this.diagVm('lcd-par-cablage', 'erreur', 'écran LCD : câblage différent du code', 'L\'écran ne peut pas être initialisé : ' + err.join(' ; ') + '. Il reste avec une ligne de rectangles.', 'Vérifiez LiquidCrystal lcd(RS, E, D4, D5, D6, D7) et les fils.');
      comp.lcdOk = false; return { comp: null };
    }
    const d = lib.d.slice(-4);
    const perm = [0, 1, 2, 3].map(j => d.indexOf(pin('D' + (4 + j))));
    const ident = perm.every((v, j) => v === j);
    if (!ident) {
      const det = [0, 1, 2, 3].map(j => `D${4 + j} → ${lbl(pin('D' + (4 + j)))} (code : ${lbl(d[j])})`).join(', ');
      this.diagVm('lcd-par-donnees', 'erreur', 'écran LCD : fils de données D4–D7 mélangés', `Les lignes de données ne correspondent pas au code : ${det}. L'écran affiche des caractères bizarres.`, 'Rebranchez D4, D5, D6, D7 dans l\'ordre donné dans LiquidCrystal lcd(…).');
    }
    comp.lcdOk = true; comp.lcd.initialiser(lib.cols, lib.rows);
    return { comp, perm: ident ? null : perm };
  }
  serieDebut(baud) { this.serieBaud = baud; if (this.surSerie) this.surSerie('', baud, 'debut'); }
  serieTx(s, baud) {
    this.activite.tx = performance.now ? performance.now() : 0;
    for (const p of [0, 1]) {
      const n = this.net(LBL[p]);
      if (n && n.comps.length) this.diagVm('serie-d0d1', 'alerte', `D${p} utilisée alors que le port série fonctionne`, 'Les broches 0 (RX) et 1 (TX) servent au câble USB et au moniteur série. Un composant branché dessus perturbe le téléversement et la communication.', 'Utilisez une autre broche.');
    }
    if (this.surSerie) this.surSerie(s, baud, 'tx');
  }

  maj(t, dt) {
    for (const c of this.comps) if (c.maj) c.maj(this, t, dt);
    if (this.nets) for (const n of this.nets.values()) {
      if (n.court === 'alim') this.diag('court-alim', 'erreur', 'court-circuit entre l\'alimentation et la masse', `Le 5V (ou 3V3) est relié directement au GND (${n.eps.filter(e => e.includes('.')).join(', ')}). Sur une vraie carte, le fusible de l'USB coupe tout et la carte s'éteint.`, 'Vérifiez les fils d\'alimentation.', 0);
      if (n.conflit) this.diag('court-sorties', 'erreur', 'court-circuit entre deux sorties', `Deux sorties imposent des tensions différentes sur le même fil (${n.eps.join(', ')}) : courant très fort, broches abîmées.`, 'Une sortie ne doit être reliée qu\'à des entrées.', 0);
    }
  }
  consommation() { let mA = this.sousTension ? 46 : 0; for (const c of this.comps) mA += c.courant ? c.courant() : 0; return mA; }
}

/* ---------------------------------------------------------------------
   Outils d'affichage (cartes des composants)
   --------------------------------------------------------------------- */
function h(tag, attrs = {}, html = '') {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  if (html) e.innerHTML = html;
  return e;
}
function curseur(parent, libelle, min, max, pas, lire, ecrire, format, unite = '') {
  const l = h('label', { class: 'cmd' });
  l.innerHTML = `<span>${libelle}</span>`;
  const inp = h('input', { type: 'range', min, max, step: pas });
  inp.value = lire();
  const out = h('output');
  const maj = () => { out.textContent = (format ? format(+inp.value) : inp.value) + unite; };
  inp.addEventListener('input', () => { ecrire(+inp.value); maj(); });
  maj();
  l.append(inp, out);
  parent.append(l);
  return { inp, maj: () => { inp.value = lire(); maj(); } };
}
function caseCocher(parent, libelle, lire, ecrire) {
  const l = h('label', { class: 'cmd cmd-case' });
  const inp = h('input', { type: 'checkbox' }); inp.checked = lire();
  inp.addEventListener('change', () => ecrire(inp.checked));
  l.append(inp, document.createTextNode(' ' + libelle));
  parent.append(l);
  return inp;
}

/* ---------------------------------------------------------------------
   Composant de base
   --------------------------------------------------------------------- */
class Composant {
  constructor(id, props = {}, fils = {}, nom) {
    this.id = id;
    const d = this.def;
    this.props = {};
    for (const p of d.props || []) this.props[p.id] = p.def;
    Object.assign(this.props, props);
    this.fils = {};
    for (const b of d.broches) this.fils[b.id] = b.def || '';
    Object.assign(this.fils, fils);
    this.nom = nom || d.nom;
    this.etat = {};
    this.init();
  }
  init() {}
  get def() { return this.constructor.def; }
  get type() { return this.constructor.type; }
  alimente(vcc = 'VCC', gnd = 'GND') {
    const c = this.carte; if (!c || !c.sousTension) return false;
    const nv = c.net(this.id + '.' + vcc), ng = c.net(this.id + '.' + gnd);
    return !!(nv && ng && !nv.court && (nv.rails.includes('5V') || nv.rails.includes('3V3') || nv.rails.includes('VIN')) && ng.rails.includes('GND'));
  }
  tensionAlim(vcc = 'VCC') {
    const n = this.carte.net(this.id + '.' + vcc);
    if (!n) return 0;
    if (n.rails.includes('5V')) return this.carte.vcc;
    if (n.rails.includes('VIN')) return this.carte.vcc - 0.7;
    if (n.rails.includes('3V3')) return 3.3;
    return 0;
  }
  pinArduino(b) { const n = this.carte && this.carte.net(this.id + '.' + b); return n && n.pins.length ? n.pins[0] : -1; }
  source() { return null; }
  courant() { return 0; }
  reinitCarte() {}
  eteindre() {}
  vueCorps() {}
  majVue() {}
  resume() { return ''; }
}

const VF = { rouge: 1.9, verte: 2.1, jaune: 2.0, orange: 2.0, bleue: 3.0, blanche: 3.0 };
const COUL_LED = { rouge: '#ff2a2a', verte: '#22e04a', jaune: '#ffd21f', orange: '#ff8c1a', bleue: '#2f7bff', blanche: '#f4f6ff' };

class LED extends Composant {
  static type = 'led';
  static def = { nom: 'LED', categorie: 'Sorties', icone: '💡',
    desc: 'Diode électroluminescente. La patte longue (anode +) va vers la broche, la patte courte (cathode −) vers GND, avec une résistance en série (220 Ω à 330 Ω).',
    broches: [{ id: 'A', nom: 'Anode +', def: '' }, { id: 'K', nom: 'Cathode −', def: 'GND' }],
    props: [{ id: 'couleur', nom: 'Couleur', type: 'choix', options: ['rouge', 'verte', 'jaune', 'orange', 'bleue', 'blanche'], def: 'rouge' },
      { id: 'R', nom: 'Résistance en série (Ω)', type: 'nombre', def: 220, aide: '0 = pas de résistance' }] };
  init() { this.I = 0; this.lum = 0; this.grillee = false; this.surI = 0; }
  maj(carte, t, dt) {
    let I = 0, duty = 1;
    if (!this.grillee && carte.sousTension) {
      const a = carte.tension(this.id + '.A', t, 0, this), k = carte.tension(this.id + '.K', t, 0, this);
      if (a && k) {
        let va = a.v, vk = k.v;
        if (a.pwm !== undefined) { va = carte.vcc; duty = a.pwm; }
        else if (a.freq) { va = carte.vcc; duty = 0.5; }
        else if (a.servo) { va = carte.vcc; duty = a.servo / 20000; }
        if (k.pwm !== undefined) { vk = 0; duty = 1 - k.pwm; }
        const R = Math.max(0, +this.props.R || 0) + a.r + k.r;
        I = Math.max(0, (va - vk - (VF[this.props.couleur] || 2)) / R);
      }
    }
    this.Ipic = I; this.I = I * duty;
    if (I > 0.04 && carte.vm) {
      carte.diag('led-courant-' + this.id, 'erreur', `${this.nom} : courant beaucoup trop fort (${Math.round(I * 1000)} mA)`,
        `Sans résistance suffisante, le courant dépasse les 20 mA d'une LED et les 40 mA maximum d'une broche Arduino. ${carte.realiste ? 'La LED grille et la broche peut être abîmée.' : ''}`,
        'Ajoutez une résistance de 220 Ω en série avec la LED.', 0);
      if (carte.realiste) { this.surI += dt; if (this.surI > 0.4) this.grillee = true; }
    }
    this.lum = clamp(Math.pow(this.I / 0.012, 0.55), 0, 1);
  }
  courant() { return this.I * 1000; }
  eteindre() { this.I = 0; this.lum = 0; }
  vueCorps(corps) {
    this.svg = h('div', { class: 'v-led' });
    corps.append(this.svg);
    this.info = h('div', { class: 'petit' }); corps.append(this.info);
    const b = h('button', { class: 'btn mini secondaire', title: 'Remplacer la LED grillée' }, 'Remplacer');
    b.addEventListener('click', () => { this.grillee = false; this.surI = 0; });
    this.btnRemp = b; corps.append(b);
  }
  majVue() {
    const c = COUL_LED[this.props.couleur] || '#f33';
    const l = this.lum;
    this.svg.innerHTML = `<svg viewBox="0 0 60 70" width="54" height="63"><defs><radialGradient id="g${this.id}"><stop offset="0" stop-color="${c}" stop-opacity="${0.15 + 0.85 * l}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>
      ${l > 0.02 ? `<circle cx="30" cy="24" r="${18 + 12 * l}" fill="url(#g${this.id})"/>` : ''}
      <path d="M18 40 V24 a12 12 0 0 1 24 0 V40 Z" fill="${c}" fill-opacity="${0.28 + 0.72 * l}" stroke="${c}" stroke-width="1.5"/>
      <rect x="15" y="40" width="30" height="5" rx="1" fill="${c}" fill-opacity="${0.4 + 0.6 * l}"/>
      <line x1="24" y1="45" x2="24" y2="68" stroke="#999" stroke-width="2"/><line x1="36" y1="45" x2="36" y2="62" stroke="#999" stroke-width="2"/>
      ${this.grillee ? '<path d="M12 10 L48 46 M48 10 L12 46" stroke="#222" stroke-width="4"/>' : ''}</svg>`;
    this.info.textContent = this.grillee ? 'LED grillée !' : (this.I > 0.0002 ? `${fmt(this.I * 1000, 1)} mA` : 'éteinte');
    this.btnRemp.style.display = this.grillee ? '' : 'none';
  }
}

class Bouton extends Composant {
  static type = 'bouton';
  static def = { nom: 'Bouton poussoir', categorie: 'Entrées', icone: '🔘',
    desc: 'Contact fermé tant qu\'on appuie. Branché entre une broche et GND avec pinMode(broche, INPUT_PULLUP) : appuyé = LOW. En vrai, le contact « rebondit » quelques millisecondes.',
    broches: [{ id: '1', nom: 'Borne 1', def: '' }, { id: '2', nom: 'Borne 2', def: 'GND' }],
    props: [{ id: 'tirage', nom: 'Résistance de tirage externe (10 kΩ)', type: 'choix', options: ['aucune', 'vers GND (pull-down)', 'vers 5V (pull-up)'], def: 'aucune' }] };
  init() { this.appuye = false; this.maintenu = false; this.trans = [[-1, false]]; }
  contact(t) { let r = false; for (const [ti, e] of this.trans) { if (ti <= t) r = e; else break; } return r; }
  appuyer(etat) {
    if (this.appuye === etat) return;
    this.appuye = etat;
    const carte = this.carte, t0 = carte.vm ? carte.vm.t : 0;
    const seq = [];
    if (carte.realiste) {
      let t = t0; const n = 3 + Math.floor(Math.random() * 5);
      for (let i = 0; i < n; i++) { seq.push([t, i % 2 === 0 ? etat : !etat]); t += 120 + Math.random() * 900; }
      seq.push([t, etat]);
    } else seq.push([t0, etat]);
    this.trans = this.trans.filter(x => x[0] < t0).slice(-3).concat(seq);
    for (const [ti] of seq) carte.planifier(ti, () => carte.changement(ti));
  }
  cotePull() {
    const n1 = this.carte.net(this.id + '.1'), n2 = this.carte.net(this.id + '.2');
    if (n1 && n1.pins.length) return '1';
    if (n2 && n2.pins.length) return '2';
    return '1';
  }
  source(b, t, carte, prof) {
    const autre = b === '1' ? '2' : '1';
    if (this.contact(t)) { const s = carte.tension(this.id + '.' + autre, t, prof, this); if (s) return { v: s.v, r: s.r + 0.1 }; }
    if (this.props.tirage !== 'aucune' && b === this.cotePull()) return { v: this.props.tirage.includes('GND') ? 0 : carte.vcc, r: 10000 };
    return null;
  }
  vueCorps(corps) {
    const b = h('button', { class: 'v-bouton', title: 'Maintenir appuyé' });
    const on = e => { e.preventDefault(); b.setPointerCapture && e.pointerId !== undefined && b.setPointerCapture(e.pointerId); this.appuyer(true); };
    const off = () => { if (!this.maintenu) this.appuyer(false); };
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
    b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.appuyer(true); } });
    b.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') off(); });
    this.btn = b; corps.append(b);
    caseCocher(corps, 'rester appuyé', () => this.maintenu, v => { this.maintenu = v; this.appuyer(v); });
  }
  majVue() { this.btn.classList.toggle('enfonce', this.appuye); this.btn.textContent = this.appuye ? 'appuyé' : 'appuyer'; }
}

class Interrupteur extends Composant {
  static type = 'inter';
  static def = { nom: 'Interrupteur', categorie: 'Entrées', icone: '🎚️',
    desc: 'Interrupteur à bascule (marche/arrêt). En mode « coupure d\'alimentation », il allume ou éteint toute la carte.',
    broches: [{ id: '1', nom: 'Borne 1', def: '' }, { id: '2', nom: 'Borne 2', def: '' }],
    props: [{ id: 'role', nom: 'Rôle', type: 'choix', options: ['contact', "coupure de l'alimentation"], def: 'contact' },
      { id: 'tirage', nom: 'Résistance de tirage externe (10 kΩ)', type: 'choix', options: ['aucune', 'vers GND (pull-down)', 'vers 5V (pull-up)'], def: 'aucune' }] };
  init() { this.ferme = true; }
  source(b, t, carte, prof) {
    if (this.props.role !== 'contact') return null;
    const autre = b === '1' ? '2' : '1';
    if (this.ferme) { const s = carte.tension(this.id + '.' + autre, t, prof, this); if (s) return { v: s.v, r: s.r + 0.1 }; }
    if (this.props.tirage !== 'aucune') { const n = carte.net(this.id + '.' + b); if (n && n.pins.length) return { v: this.props.tirage.includes('GND') ? 0 : carte.vcc, r: 10000 }; }
    return null;
  }
  basculer(v) {
    this.ferme = v;
    if (this.props.role !== 'contact') { if (this.carte.surAlim) this.carte.surAlim(v); }
    else if (this.carte.vm) this.carte.planifier(this.carte.vm.t, () => this.carte.changement());
  }
  vueCorps(corps) {
    const b = h('button', { class: 'v-inter' });
    b.addEventListener('click', () => this.basculer(!this.ferme));
    this.btn = b; corps.append(b);
  }
  majVue() { this.btn.classList.toggle('on', this.ferme); this.btn.innerHTML = `<span></span>${this.ferme ? 'MARCHE' : 'ARRÊT'}`; }
}

class Potentiometre extends Composant {
  static type = 'pot';
  static def = { nom: 'Potentiomètre', categorie: 'Entrées', icone: '🎛️',
    desc: 'Résistance variable : les deux bornes extrêmes au 5V et au GND, le curseur (patte du milieu) donne une tension de 0 à 5 V.',
    broches: [{ id: '1', nom: 'Borne 1', def: '5V' }, { id: 'W', nom: 'Curseur', def: '' }, { id: '3', nom: 'Borne 3', def: 'GND' }],
    props: [{ id: 'R', nom: 'Valeur (Ω)', type: 'nombre', def: 10000 }] };
  init() { this.pos = 0.5; }
  source(b, t, carte, prof) {
    if (b !== 'W') return null;
    const v1 = carte.tension(this.id + '.1', t, prof, this), v3 = carte.tension(this.id + '.3', t, prof, this);
    const R = +this.props.R || 10000;
    if (!v1 && !v3) return null;
    if (!v1) return { v: v3.v, r: R * (1 - this.pos) + v3.r };
    if (!v3) return { v: v1.v, r: R * this.pos + v1.r };
    return { v: v3.v + this.pos * (v1.v - v3.v), r: R * this.pos * (1 - this.pos) + 30 };
  }
  vueCorps(corps) {
    this.cur = curseur(corps, 'Position', 0, 100, 1, () => Math.round(this.pos * 100), v => { this.pos = v / 100; }, v => v, ' %');
    this.info = h('div', { class: 'petit' }); corps.append(this.info);
  }
  majVue() {
    const t = this.carte.vm ? this.carte.vm.t : 0;
    const s = this.carte.sousTension ? this.source('W', t, this.carte, 0) : null;
    this.info.textContent = s ? `curseur : ${fmt(s.v)} V` : 'non alimenté';
  }
}

class Photoresistance extends Composant {
  static type = 'ldr';
  static def = { nom: 'Capteur de lumière (LDR)', categorie: 'Capteurs', icone: '🔆',
    desc: 'Module photorésistance + résistance 10 kΩ. La tension de sortie augmente avec la lumière (à brancher sur une entrée analogique).',
    broches: [{ id: 'VCC', nom: '+', def: '5V' }, { id: 'GND', nom: '−', def: 'GND' }, { id: 'S', nom: 'Signal', def: 'A0' }], props: [] };
  init() { this.lux = 300; }
  source(b, t, carte) {
    if (b !== 'S' || !this.alimente()) return null;
    const Rl = 500000 * Math.pow(Math.max(this.lux, 0.1), -0.8);
    let v = this.tensionAlim() * 10000 / (10000 + Rl);
    if (carte.realiste) v *= 1 + 0.004 * Math.sin(t * 0.000628);
    return { v, r: 5000 };
  }
  vueCorps(corps) { curseur(corps, 'Lumière', 0, 3, 0.01, () => Math.log10(this.lux), v => { this.lux = Math.pow(10, v); }, v => Math.round(Math.pow(10, v)), ' lux'); }
}

class CapteurTemp extends Composant {
  static type = 'temp';
  static def = { nom: 'Capteur de température analogique', categorie: 'Capteurs', icone: '🌡️',
    desc: 'TMP36 (celui de Tinkercad) : V = 0,5 V + 10 mV/°C. LM35 (souvent dans les kits) : V = 10 mV/°C, sans décalage. Le même code ne marche pas avec les deux !',
    broches: [{ id: 'VCC', nom: '+Vs', def: '5V' }, { id: 'OUT', nom: 'Vout', def: 'A0' }, { id: 'GND', nom: 'GND', def: 'GND' }],
    props: [{ id: 'modele', nom: 'Modèle', type: 'choix', options: ['TMP36', 'LM35'], def: 'LM35' }] };
  init() { this.T = 22; }
  source(b, t, carte) {
    if (b !== 'OUT' || !this.alimente()) return null;
    let T = this.T + (carte.realiste ? 0.4 * Math.sin(t * 0.0000021) : 0);
    const v = this.props.modele === 'TMP36' ? clamp(0.5 + 0.01 * T, 0.1, 1.75) : clamp(0.01 * T, 0, 1.5);
    return { v, r: 100 };
  }
  vueCorps(corps) { curseur(corps, 'Température', -10, 100, 0.5, () => this.T, v => { this.T = v; }, v => fmt(v, 1), ' °C'); }
}

class Buzzer extends Composant {
  static type = 'buzzer';
  static def = { nom: 'Buzzer', categorie: 'Sorties', icone: '🔊',
    desc: 'Actif : sonne tout seul quand il reçoit 5 V (digitalWrite HIGH). Passif : il faut lui envoyer une fréquence avec tone(broche, fréquence), sinon il ne fait qu\'un « clic ».',
    broches: [{ id: 'P', nom: '+', def: '' }, { id: 'N', nom: '−', def: 'GND' }],
    props: [{ id: 'sorte', nom: 'Type', type: 'choix', options: ['actif', 'passif'], def: 'actif' }] };
  init() { this.freq = 0; this.vol = 0; this.dernierDC = false; }
  maj(carte, t) {
    let f = 0, vol = 0;
    if (carte.sousTension) {
      const p = carte.tension(this.id + '.P', t, 0, this), n = carte.tension(this.id + '.N', t, 0, this);
      if (p && n) {
        const actif = this.props.sorte === 'actif';
        if (p.freq) { f = actif ? 2300 : p.freq; vol = actif ? 0.5 : 1; this.modul = actif ? p.freq : 0; }
        else if (p.pwm !== undefined) { if (actif) { f = 2300; vol = p.pwm; } else { f = [5, 6].includes(this.pinArduino('P')) ? 980 : 490; vol = 0.7; } }
        else if (p.servo) { f = actif ? 2300 : 50; vol = 0.3; }
        else if (p.v - n.v > 2.5) {
          if (actif) { f = 2300; vol = 1; }
          else if (!this.dernierDC) {
            carte.diag('buzzer-passif-' + this.id, 'alerte', `${this.nom} passif commandé avec digitalWrite`,
              'Un buzzer passif est un petit haut-parleur : avec une tension continue (HIGH), il fait juste « clic » puis reste muet.', 'Utilisez tone(broche, 1000); pour le faire sonner, noTone(broche); pour l\'arrêter. Ou utilisez un buzzer actif.', 0);
          }
          this.dernierDC = true;
        } else this.dernierDC = false;
      }
    }
    this.freq = f; this.vol = vol;
  }
  courant() { return this.vol ? 25 : 0; }
  eteindre() { this.freq = 0; this.vol = 0; }
  vueCorps(corps) { this.v = h('div', { class: 'v-buzzer' }); corps.append(this.v); }
  majVue() {
    const on = this.vol > 0;
    this.v.innerHTML = `<svg viewBox="0 0 120 50" width="120" height="50"><circle cx="25" cy="25" r="18" fill="#222"/><circle cx="25" cy="25" r="4" fill="#555"/>
      ${on ? [0, 1, 2].map(i => `<path d="M${50 + i * 14} 10 q10 15 0 30" stroke="var(--primary)" stroke-width="3" fill="none" opacity="${0.9 - i * 0.25}"/>`).join('') : ''}</svg>
      <div class="petit">${on ? `son ${Math.round(this.freq)} Hz` : 'silencieux'}</div>`;
  }
}

class ServoMoteur extends Composant {
  static type = 'servo';
  static def = { nom: 'Servomoteur SG90', categorie: 'Sorties', icone: '⚙️',
    desc: 'Tourne de 0 à 180° selon la largeur des impulsions (bibliothèque Servo). Fil orange = signal, rouge = +5V, marron = GND. Il met environ 0,1 s pour tourner de 60°.',
    broches: [{ id: 'SIG', nom: 'Signal (orange)', def: '' }, { id: 'VCC', nom: '+ (rouge)', def: '5V' }, { id: 'GND', nom: '− (marron)', def: 'GND' }],
    props: [{ id: 'visuel', nom: 'Affichage', type: 'choix', options: ['bras', 'fenêtre'], def: 'bras' }] };
  init() { this.angle = 90; this.cible = 90; this.bouge = false; }
  maj(carte, t, dt) {
    const s = carte.sousTension ? carte.tension(this.id + '.SIG', t, 0, this) : null;
    if (s && s.servo && this.alimente()) {
      const us = s.servo;
      this.cible = carte.realiste ? clamp((us - 500) / 2000 * 180, 0, 180) : clamp((us - 544) / 1856 * 180, 0, 180);
    }
    const d = this.cible - this.angle, pasMax = 600 * dt;
    this.bouge = Math.abs(d) > 0.5;
    this.angle += clamp(d, -pasMax, pasMax);
    if (carte.realiste && !this.bouge && this.alimente()) this.angleAff = this.angle + (Math.random() - 0.5) * 0.8; else this.angleAff = this.angle;
  }
  courant() { return this.alimente() ? (this.bouge ? 220 : 8) : 0; }
  vueCorps(corps) { this.v = h('div', { class: 'v-servo' }); corps.append(this.v); }
  majVue() {
    const a = this.angleAff ?? this.angle;
    if (this.props.visuel === 'fenêtre') {
      const ouv = clamp(1 - a / 90, 0, 1);
      this.v.innerHTML = `<svg viewBox="0 0 130 80" width="130" height="80"><rect x="5" y="5" width="70" height="70" fill="none" stroke="var(--muted)" stroke-width="3"/>
        <rect x="8" y="8" width="64" height="64" fill="#9cd3ff" opacity=".35"/>
        <g transform="translate(8 8) skewY(${-ouv * 25}) scale(${1 - ouv * 0.45} 1)"><rect width="64" height="64" fill="#cfe9ff" stroke="#5a7" stroke-width="2"/></g>
        <text x="80" y="35" font-size="11" fill="currentColor">${ouv > 0.5 ? 'ouverte' : ouv < 0.08 ? 'fermée' : '…'}</text><text x="80" y="52" font-size="11" fill="currentColor">${Math.round(a)}°</text></svg>`;
    } else {
      this.v.innerHTML = `<svg viewBox="0 0 130 80" width="130" height="80"><rect x="20" y="30" width="56" height="34" rx="4" fill="#2457d6"/>
        <circle cx="38" cy="47" r="9" fill="#fff" stroke="#ccc"/>
        <g transform="rotate(${-(a - 90)} 38 47)"><rect x="35" y="12" width="6" height="35" rx="3" fill="#f2f2f2" stroke="#999"/></g>
        <text x="84" y="50" font-size="13" fill="currentColor">${Math.round(a)}°</text></svg>`;
    }
  }
}

class Relais extends Composant {
  static type = 'relais';
  static def = { nom: 'Module relais', categorie: 'Sorties', icone: '🔌',
    desc: 'Interrupteur commandé. Attention : la plupart des modules relais vendus pour Arduino sont actifs à l\'état BAS (IN à LOW = relais collé).',
    broches: [{ id: 'IN', nom: 'IN', def: '' }, { id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'GND', nom: 'GND', def: 'GND' }],
    props: [{ id: 'commande', nom: 'Le relais colle quand IN est', type: 'choix', options: ['LOW (module courant)', 'HIGH'], def: 'LOW (module courant)' }] };
  init() { this.colle = false; }
  basBas() { return this.props.commande.startsWith('LOW'); }
  source(b, t, carte) { if (b !== 'IN' || !this.alimente() || !this.basBas()) return null; return { v: this.tensionAlim() - 1.2, r: 1000 }; }
  maj(carte, t) {
    let c = false;
    if (this.alimente()) {
      const s = carte.tension(this.id + '.IN', t, 0, this);
      if (this.basBas()) { const p = this.pinArduino('IN'); const pin = p >= 0 ? carte.pins[p] : null; c = !!(pin && pin.mode === 1 && !pin.out); if (!pin) c = !!(s && s.v < 1); }
      else c = !!(s && s.v > 2.5);
    }
    if (c !== this.colle && this.carte.surClic) this.carte.surClic();
    this.colle = c;
  }
  courant() { return this.colle ? 72 : 2; }
  vueCorps(corps) { this.v = h('div', { class: 'v-relais' }); corps.append(this.v); }
  majVue() {
    this.v.innerHTML = `<svg viewBox="0 0 140 60" width="140" height="60"><rect x="4" y="10" width="50" height="40" rx="4" fill="#1d6fd8"/><text x="29" y="35" text-anchor="middle" font-size="10" fill="#fff">RELAIS</text>
      <circle cx="62" cy="14" r="4" fill="${this.colle ? '#f33' : '#511'}"/>
      <circle cx="110" cy="28" r="15" fill="${this.colle ? '#ffe066' : 'none'}" stroke="currentColor" stroke-width="2"/><path d="M100 18 L120 38 M120 18 L100 38" stroke="currentColor" stroke-width="2"/>
      <text x="110" y="57" text-anchor="middle" font-size="10" fill="currentColor">${this.colle ? 'lampe allumée' : 'lampe éteinte'}</text></svg>`;
  }
}

class EcranLcd extends Composant {
  init() { this.lcd = new HD44780(); this.retro = true; }
  visible() { return { ok: true, fort: false }; }
  retroOn() { return this.retro; }
  eteindre() { this.lcd.reset(); this.retro = true; }
  vueCorps(corps) {
    this.ecran = h('div', { class: 'v-lcd' });
    this.cells = [];
    for (let r = 0; r < 2; r++) {
      const ligne = h('div', { class: 'lcd-ligne' });
      for (let i = 0; i < 16; i++) { const c = h('span', { class: 'lcd-c' }); ligne.append(c); this.cells.push(c); }
      this.ecran.append(ligne);
    }
    corps.append(this.ecran);
    this.cmd(corps);
    this.vers = -1;
  }
  cmd() {}
  majVue() {
    const al = this.alimente(this.bVcc, this.bGnd);
    const vis = this.visible();
    const retro = al && this.retroOn();
    this.ecran.className = 'v-lcd' + (al ? '' : ' eteint') + (retro ? ' retro' : '') + (vis.ok ? '' : ' invisible');
    this.ecran.style.setProperty('--contraste', vis.fort ? '0.55' : '0');
    const cle = [al, retro, vis.ok, vis.fort, this.lcd.version, this.lcd.init, this.lcd.affOn, this.lcd.curseur, this.lcd.clignote, Math.floor(performance.now() / 500) % 2].join();
    if (cle === this.vers) return;
    this.vers = cle;
    const cl = Math.floor(performance.now() / 500) % 2;
    for (let r = 0; r < 2; r++) {
      const codes = this.lcd.ligne(r);
      for (let i = 0; i < 16; i++) {
        const cell = this.cells[r * 16 + i];
        let txt = '', bloc = false, custom = null;
        if (al) {
          if (!this.lcd.init) bloc = r === 0;
          else if (this.lcd.affOn) {
            const c = codes[i];
            const g = glyphe(c);
            if (g === null) custom = this.lcd.cg[c & 7]; else txt = g;
            const adr = (r === 0 ? 0 : 0x40) + ((i + this.lcd.decal) % 40);
            if (this.lcd.ac === adr && !this.lcd.cgMode) { if (this.lcd.clignote && cl) bloc = true; if (this.lcd.curseur) cell.classList.add('souligne'); else cell.classList.remove('souligne'); }
            else cell.classList.remove('souligne');
          }
        }
        cell.classList.toggle('bloc', bloc);
        if (custom) {
          cell.textContent = '';
          cell.innerHTML = `<svg viewBox="0 0 5 8" class="lcd-perso">${custom.map((row, y) => [0, 1, 2, 3, 4].map(x => (row >> (4 - x)) & 1 ? `<rect x="${x}" y="${y}" width=".86" height=".86"/>` : '').join('')).join('')}</svg>`;
        } else if (cell.textContent !== txt || cell.firstChild && cell.firstChild.nodeType !== 3) cell.textContent = txt;
      }
    }
  }
}

class EcranI2C extends EcranLcd {
  static type = 'lcd_i2c';
  static def = { nom: 'Écran LCD 16×2 I2C', categorie: 'Afficheurs', icone: '📟',
    desc: 'Écran 16 caractères × 2 lignes avec module I2C au dos (4 fils). Sur Uno : SDA → A4, SCL → A5. Adresse 0x27 (puce PCF8574) ou 0x3F (PCF8574A). Le petit potentiomètre bleu au dos règle le contraste.',
    broches: [{ id: 'GND', nom: 'GND', def: 'GND' }, { id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'SDA', nom: 'SDA', def: 'A4' }, { id: 'SCL', nom: 'SCL', def: 'A5' }],
    props: [{ id: 'puce', nom: 'Puce du module I2C', type: 'choix', options: ['PCF8574', 'PCF8574A', 'MCP23008 (Tinkercad)'], def: 'PCF8574' },
      { id: 'adr', nom: 'Adresse I2C', type: 'choix', options: ['0x27', '0x3F', '0x20', '0x26', '0x3E', '0x38'], def: '0x27' }] };
  init() { super.init(); this.contraste = 0.55; this.bVcc = 'VCC'; this.bGnd = 'GND'; }
  get repondI2C() { return true; }
  adresse() { return parseInt(this.props.adr, 16); }
  puce() { return this.props.puce.split(' ')[0]; }
  repond(a) { return a === this.adresse(); }
  busOk() { return this.pinArduino('SDA') === 18 && this.pinArduino('SCL') === 19; }
  visible() {
    const v = this.tensionAlim('VCC');
    if (v < 4) return { ok: false };
    return { ok: this.contraste > 0.22 && this.contraste < 0.85, fort: this.contraste <= 0.32 };
  }
  courant() { return this.alimente() ? (this.retro ? 24 : 2) : 0; }
  cmd(corps) { curseur(corps, 'Contraste (vis au dos)', 0, 100, 1, () => Math.round(this.contraste * 100), v => { this.contraste = v / 100; }, v => v, ' %'); }
}

class EcranParallele extends EcranLcd {
  static type = 'lcd_par';
  static def = { nom: 'Écran LCD 16×2 (16 broches)', categorie: 'Afficheurs', icone: '📺',
    desc: 'Écran sans module I2C, piloté par 6 fils (RS, E, D4–D7). V0 règle le contraste (curseur d\'un potentiomètre 10 kΩ), RW au GND, A/K = rétroéclairage.',
    broches: [{ id: 'VSS', nom: 'VSS', def: 'GND' }, { id: 'VDD', nom: 'VDD', def: '5V' }, { id: 'V0', nom: 'V0', def: '' }, { id: 'RS', nom: 'RS', def: 'D12' },
      { id: 'RW', nom: 'RW', def: 'GND' }, { id: 'E', nom: 'E', def: 'D11' }, { id: 'D4', nom: 'D4', def: 'D5' }, { id: 'D5', nom: 'D5', def: 'D4' },
      { id: 'D6', nom: 'D6', def: 'D3' }, { id: 'D7', nom: 'D7', def: 'D2' }, { id: 'A', nom: 'A (+)', def: '5V' }, { id: 'K', nom: 'K (−)', def: 'GND' }], props: [] };
  init() { super.init(); this.lcdOk = false; this.bVcc = 'VDD'; this.bGnd = 'VSS'; }
  visible() {
    const t = this.carte.vm ? this.carte.vm.t : 0;
    const v0 = this.carte.tension(this.id + '.V0', t, 0, this);
    if (!v0) return { ok: false };
    return { ok: v0.v < 1.6, fort: v0.v < 0.35 };
  }
  retroOn() { return this.alimente('A', 'K'); }
  courant() { return (this.alimente('VDD', 'VSS') ? 2 : 0) + (this.retroOn() ? 20 : 0); }
  eteindre() { super.eteindre(); this.lcdOk = false; }
}

class Ultrason extends Composant {
  static type = 'hcsr04';
  static def = { nom: 'Capteur à ultrasons HC-SR04', categorie: 'Capteurs', icone: '🦇',
    desc: 'Envoie une salve d\'ultrasons quand TRIG reçoit une impulsion de 10 µs, puis met ECHO à HIGH pendant la durée de l\'aller-retour. Portée réelle : 2 à 400 cm.',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'TRIG', nom: 'TRIG', def: '' }, { id: 'ECHO', nom: 'ECHO', def: '' }, { id: 'GND', nom: 'GND', def: 'GND' }], props: [] };
  init() { this.d = 25; this.obstacle = true; this.debut = -1; this.fin = -1; this.trigHaut = -1; }
  reinitCarte() { this.debut = -1; this.fin = -1; this.trigHaut = -1; }
  surBroche(carte, b, t) {
    if (b !== 'TRIG') return;
    const p = this.pinArduino('TRIG');
    const s = carte.pins[p];
    const haut = s.mode === 1 && s.out === 1;
    if (haut && this.trigHaut < 0) this.trigHaut = t;
    else if (!haut && this.trigHaut >= 0) {
      const largeur = t - this.trigHaut; this.trigHaut = -1;
      if (!this.alimente()) return;
      if (largeur < (carte.realiste ? 9.5 : 1)) {
        carte.diagVm('hc-trig-court', 'alerte', `impulsion TRIG trop courte (${largeur.toFixed(1)} µs)`, 'Le HC-SR04 ne réagit qu\'à une impulsion d\'au moins 10 µs sur TRIG : aucune mesure n\'est lancée, pulseIn() attend pour rien.', 'digitalWrite(trig, HIGH); delayMicroseconds(10); digitalWrite(trig, LOW);');
        return;
      }
      if (t < this.fin) return;
      let d = this.obstacle ? this.d : 1e9;
      let w;
      if (carte.realiste) {
        d *= 1 + (Math.random() - 0.5) * 0.006;
        w = (d > 400 || d < 2) ? (d < 2 ? 100 + Math.random() * 60 : 38000) : 2 * d / 0.03432;
      } else w = d > 400 ? 38000 : 2 * d / 0.0343;
      this.debut = t + 460; this.fin = this.debut + w;
      carte.planifier(this.debut, te => carte.changement(te));
      carte.planifier(this.fin, te => carte.changement(te));
    }
  }
  source(b, t, carte) {
    if (b !== 'ECHO' || !this.alimente()) return null;
    return { v: (t >= this.debut && t < this.fin) ? this.tensionAlim() : 0, r: 60 };
  }
  impulsion(b, etat, t, delai) {
    if (b !== 'ECHO') return null;
    if (!this.alimente() || etat !== 1 || this.debut < 0 || this.fin <= t || t > this.debut) return { duree: 0, fin: t + delai };
    if (this.debut - t > delai) return { duree: 0, fin: t + delai };
    if (this.fin - t > delai) return { duree: 0, fin: t + delai };
    return { duree: Math.round(this.fin - this.debut), fin: this.fin };
  }
  courant() { return this.alimente() ? 15 : 0; }
  vueCorps(corps) {
    curseur(corps, 'Distance de l\'obstacle', 0, 450, 0.5, () => this.d, v => { this.d = v; }, v => fmt(v, 1), ' cm');
    caseCocher(corps, 'obstacle présent', () => this.obstacle, v => { this.obstacle = v; });
    this.v = h('div', { class: 'v-us' }); corps.append(this.v);
  }
  majVue() {
    const x = this.obstacle ? 30 + Math.min(this.d, 450) / 450 * 150 : 200;
    this.v.innerHTML = `<svg viewBox="0 0 200 26" width="100%" height="26"><rect x="0" y="4" width="26" height="18" rx="2" fill="#2563c9"/><circle cx="8" cy="13" r="5" fill="#ccc"/><circle cx="19" cy="13" r="5" fill="#ccc"/>
      ${this.obstacle ? `<rect x="${x}" y="0" width="8" height="26" fill="var(--muted)"/>` : ''}<line x1="28" y1="13" x2="${x - 2}" y2="13" stroke="var(--primary)" stroke-dasharray="3 3"/></svg>`;
  }
}

class Dht extends Composant {
  static type = 'dht';
  static def = { nom: 'Capteur DHT11 / DHT22', categorie: 'Capteurs', icone: '💧',
    desc: 'Température et humidité. Le DHT11 ne donne que des valeurs entières (précision ±2 °C, ±5 %) et une mesure par seconde au maximum. Plage DHT11 : 0–50 °C, 20–90 %.',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'DATA', nom: 'DATA', def: 'D2' }, { id: 'GND', nom: 'GND', def: 'GND' }],
    props: [{ id: 'modele', nom: 'Modèle', type: 'choix', options: ['DHT11', 'DHT22'], def: 'DHT11' }] };
  init() { this.T = 23; this.H = 55; this.decT = Math.round((Math.random() - 0.3) * 2); this.decH = Math.round((Math.random() - 0.5) * 6); }
  source(b, t, carte) { if (b !== 'DATA' || !this.alimente()) return null; return { v: this.tensionAlim(), r: 10000 }; }
  mesure(t, typeCode) {
    const re = this.carte.realiste;
    if (re && Math.random() < 0.015) return { ok: false };
    let T = this.T, H = this.H;
    const d11 = this.props.modele === 'DHT11';
    if (re) {
      if (d11) { T = Math.round(clamp(T + this.decT, 0, 50)); H = Math.round(clamp(H + this.decH, 20, 90)); }
      else { T = Math.round((clamp(T, -40, 80) + this.decT * 0.25) * 10) / 10; H = Math.round(clamp(H + this.decH * 0.3, 0, 100) * 10) / 10; }
    }
    if (typeCode === 11 && !d11) { H = Math.floor(H * 10 / 256); T = Math.floor(T * 10 / 256); }
    if (typeCode !== 11 && d11) { H = H * 25.6; T = T * 25.6; }
    return { ok: true, T, H };
  }
  courant() { return this.alimente() ? 1 : 0; }
  vueCorps(corps) {
    curseur(corps, 'Température', -10, 60, 0.1, () => this.T, v => { this.T = v; }, v => fmt(v, 1), ' °C');
    curseur(corps, 'Humidité', 0, 100, 1, () => this.H, v => { this.H = v; }, v => v, ' %');
  }
}

class Pluie extends Composant {
  static type = 'pluie';
  static def = { nom: 'Capteur de pluie (module)', categorie: 'Capteurs', icone: '🌧️',
    desc: 'Plaque + module comparateur LM393. AO : tension qui BAISSE quand la plaque est mouillée. DO : passe à LOW quand il pleut (sortie active à l\'état bas), la petite LED du module s\'allume alors.',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'GND', nom: 'GND', def: 'GND' }, { id: 'DO', nom: 'DO', def: '' }, { id: 'AO', nom: 'AO', def: '' }],
    props: [{ id: 'seuil', nom: 'Seuil du module (vis bleue, %)', type: 'nombre', def: 35 }] };
  init() { this.eau = 0; }
  ao() { return this.tensionAlim() * (0.97 - 0.72 * this.eau / 100); }
  mouille() { return this.eau >= +this.props.seuil; }
  source(b, t, carte) {
    if (!this.alimente()) return null;
    if (b === 'AO') return { v: this.ao() * (carte.realiste ? 1 + 0.003 * Math.sin(t * 0.0003) : 1), r: 1000 };
    if (b === 'DO') {
      const actif = carte.realiste ? !this.mouille() : this.mouille();
      return actif ? { v: this.tensionAlim(), r: 10000 } : { v: 0.05, r: 40 };
    }
    return null;
  }
  courant() { return this.alimente() ? (this.mouille() ? 6 : 3) : 0; }
  vueCorps(corps) {
    curseur(corps, 'Eau sur la plaque', 0, 100, 1, () => this.eau, v => { this.eau = v; }, v => v, ' %');
    this.v = h('div', { class: 'v-pluie' }); corps.append(this.v);
  }
  majVue() {
    const al = this.alimente(), doLed = al && this.mouille() && this.carte.realiste || (al && !this.carte.realiste && this.mouille());
    let gouttes = '';
    for (let i = 0; i < Math.round(this.eau / 8); i++) gouttes += `<circle cx="${8 + hash(i * 3) * 64}" cy="${6 + hash(i * 7 + 1) * 34}" r="${2 + hash(i) * 2}" fill="#3aa0ff" opacity=".8"/>`;
    this.v.innerHTML = `<svg viewBox="0 0 160 48" width="160" height="48"><rect x="2" y="2" width="76" height="44" rx="3" fill="#222"/>
      ${[0, 1, 2, 3, 4, 5].map(i => `<rect x="8" y="${6 + i * 6.5}" width="64" height="2.5" fill="#bbb"/>`).join('')}${gouttes}
      <rect x="92" y="8" width="56" height="32" rx="3" fill="#1d4fb8"/><circle cx="104" cy="16" r="3.5" fill="${al ? '#f33' : '#400'}"/><circle cx="118" cy="16" r="3.5" fill="${doLed ? '#2f2' : '#030'}"/>
      <text x="120" y="34" text-anchor="middle" font-size="8" fill="#fff">PWR  DO</text></svg>`;
  }
}

class Micro extends Composant {
  static type = 'son';
  static def = { nom: 'Capteur de son (micro KY-038)', categorie: 'Capteurs', icone: '🎤',
    desc: 'Micro + amplificateur. AO donne le SIGNAL du son : il oscille très vite autour de 2,5 V (≈ 512). Il faut mesurer l\'amplitude (max − min) sur quelques millisecondes, une seule lecture ne suffit pas.',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'GND', nom: 'GND', def: 'GND' }, { id: 'AO', nom: 'AO (OUT)', def: 'A0' }, { id: 'DO', nom: 'DO', def: '' }],
    props: [{ id: 'seuil', nom: 'Seuil de DO (dB)', type: 'nombre', def: 75 }] };
  init() { this.db = 45; this.ech = []; }
  ampl() { return 0.0073 * Math.pow(10, (this.db - 40) / 20) * this.tensionAlim() / 5; }
  onde(t) { const s = t * 1e-6; return 0.6 * Math.sin(2 * Math.PI * 440 * s) + 0.3 * Math.sin(2 * Math.PI * 1250 * s + 1) + 0.4 * Math.sin(2 * Math.PI * 180 * s + 2); }
  vAO(t) {
    const va = this.tensionAlim();
    if (!this.carte.realiste) return clamp((this.db - 30) / 70, 0, 1) * va;
    const bruit = (hash(Math.floor(t / 37)) - 0.5) * 0.008;
    return clamp(va * 0.497 + this.ampl() * this.onde(t) + bruit, 0, va);
  }
  source(b, t, carte) {
    if (!this.alimente()) return null;
    if (b === 'AO') return { v: this.vAO(t), r: 1000 };
    if (b === 'DO') {
      const fort = carte.realiste ? (this.db >= +this.props.seuil && Math.abs(this.onde(t)) > 0.5) : this.db >= +this.props.seuil;
      return { v: fort ? this.tensionAlim() : 0.05, r: fort ? 10000 : 40 };
    }
    return null;
  }
  echantillon(b, t, val) { if (b === 'AO') { this.ech.push([t, val]); if (this.ech.length > 400) this.ech.splice(0, this.ech.length - 400); } }
  courant() { return this.alimente() ? 4 : 0; }
  vueCorps(corps) {
    curseur(corps, 'Niveau sonore', 30, 100, 1, () => this.db, v => { this.db = v; }, v => v + ' dB (' + (v < 45 ? 'calme' : v < 65 ? 'conversation' : v < 85 ? 'fort' : 'très fort') + ')', '');
    this.cv = h('canvas', { width: 230, height: 78, class: 'v-scope', title: 'Signal sur AO : la courbe est la tension réelle, les points rouges sont les instants où le programme a appelé analogRead()' });
    corps.append(this.cv);
    corps.append(h('div', { class: 'petit' }, 'Signal AO sur 30 ms (échelle zoomée). <span style="color:#e33">●</span> instants où le programme lit le capteur.'));
    this.info = h('div', { class: 'petit' }); corps.append(this.info);
  }
  majVue() {
    const cv = this.cv, g = cv.getContext('2d'), W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#0b1a12'; g.fillRect(0, 0, W, H);
    const al = this.alimente();
    const va = this.carte.vcc;
    const t1 = this.carte.vm ? this.carte.vm.t : 0, fen = 30000, t0 = t1 - fen;
    // échelle automatique autour du milieu : on zoome quand le signal est faible
    let mi = 1023, ma = 0;
    if (al) for (let i = 0; i <= 60; i++) { const v = this.vAO(t0 + i / 60 * fen) / va * 1024; if (v < mi) mi = v; if (v > ma) ma = v; }
    for (const [t, val] of this.ech) if (t >= t0 - 1e6) { mi = Math.min(mi, val); ma = Math.max(ma, val); }
    const centre = al ? (mi + ma) / 2 : 512;
    let demi = Math.max(24, (ma - mi) / 2 * 1.35);
    if (demi > 511) demi = 512;
    const bas = Math.max(0, centre - demi), haut = Math.min(1023, bas + 2 * demi);
    const y = v => H - 6 - ((v - bas) / (haut - bas)) * (H - 12);
    g.strokeStyle = 'rgba(120,200,140,.25)'; g.lineWidth = 1; g.fillStyle = 'rgba(160,230,180,.75)'; g.font = '9px sans-serif';
    for (const v of [bas, (bas + haut) / 2, haut]) { g.beginPath(); g.moveTo(0, y(v)); g.lineTo(W, y(v)); g.stroke(); g.fillText(String(Math.round(v)), 2, Math.min(H - 2, Math.max(9, y(v) - 2))); }
    if (!al) return;
    g.strokeStyle = '#5dff8a'; g.lineWidth = 1.3; g.beginPath();
    for (let i = 0; i <= W; i++) { const t = t0 + i / W * fen; const v = this.vAO(t) / va * 1024; i ? g.lineTo(i, y(v)) : g.moveTo(i, y(v)); }
    g.stroke();
    // lectures analogRead() : position réelle dans la fenêtre, ou dernières lectures (plus anciennes) en marge droite
    g.fillStyle = '#ff4040';
    let dans = 0;
    for (const [t, val] of this.ech) if (t >= t0 && t <= t1) { dans++; g.beginPath(); g.arc((t - t0) / fen * W, y(val), 2.6, 0, 7); g.fill(); }
    const dern = this.ech[this.ech.length - 1];
    if (this.info) this.info.innerHTML = dern && t1 - dern[0] < 2e6
      ? `Dernière lecture analogRead() : <b>${dern[1]}</b>${dans <= 1 ? ' — le programme lit trop rarement pour suivre le signal' : ` — ${dans} lectures dans la fenêtre`}`
      : 'Le programme ne lit pas ce capteur.';
  }
}

class Pir extends Composant {
  static type = 'pir';
  static def = { nom: 'Détecteur de mouvement PIR (HC-SR501)', categorie: 'Capteurs', icone: '🚶',
    desc: 'Sortie HIGH (3,3 V) quand un mouvement est détecté, pendant une durée réglable (au moins 3 s). En vrai, il faut attendre 30 à 60 s après la mise sous tension (fausses détections), et il est aveugle environ 2,5 s après chaque détection.',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'OUT', nom: 'OUT', def: '' }, { id: 'GND', nom: 'GND', def: 'GND' }],
    props: [{ id: 'duree', nom: 'Durée du signal (s)', type: 'nombre', def: 3 }] };
  init() { this.mvt = false; this.out = false; this.finHaut = 0; this.bloque = 0; this.tAlim = 0; }
  reinitCarte() { this.out = false; this.finHaut = 0; this.bloque = 0; this.tAlim = 0; }
  maj(carte, t) {
    if (!this.alimente()) { this.out = false; return; }
    const re = carte.realiste;
    if (!re) { this.out = this.mvt; return; }
    const chauffe = t - this.tAlim < 30e6;
    const det = this.mvt || (chauffe && hash(Math.floor(t / 1.7e6)) > 0.7);
    if (this.out) {
      if (det) this.finHaut = Math.max(this.finHaut, t + this.props.duree * 1e6);
      if (t >= this.finHaut) { this.out = false; this.bloque = t + 2.5e6; }
    } else if (det && t >= this.bloque) { this.out = true; this.finHaut = t + Math.max(3, +this.props.duree) * 1e6; }
    this.chauffe = chauffe;
  }
  source(b) { if (b !== 'OUT' || !this.alimente()) return null; return this.out ? { v: 3.3, r: 300 } : { v: 0, r: 300 }; }
  vueCorps(corps) {
    const b = h('button', { class: 'v-bouton' }, 'mouvement');
    b.addEventListener('pointerdown', e => { e.preventDefault(); this.mvt = true; });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { if (!this.garde) this.mvt = false; });
    corps.append(b); this.btn = b;
    caseCocher(corps, 'mouvement continu', () => !!this.garde, v => { this.garde = v; this.mvt = v; });
    this.info = h('div', { class: 'petit' }); corps.append(this.info);
  }
  majVue() {
    this.btn.classList.toggle('enfonce', this.mvt);
    this.info.textContent = (this.out ? 'OUT = HIGH (détection)' : 'OUT = LOW') + (this.chauffe ? ' — préchauffage (30 s) : fausses détections possibles' : '');
  }
}

class Hx711 extends Composant {
  static type = 'hx711';
  static def = { nom: 'Balance : cellule de charge + HX711', categorie: 'Capteurs', icone: '⚖️',
    desc: 'La cellule de charge (fils rouge E+, noir E−, vert A+, blanc A−) est lue par le module HX711, 10 mesures par seconde. La valeur brute doit être étalonnée (tare + coefficient).',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'GND', nom: 'GND', def: 'GND' }, { id: 'DT', nom: 'DT', def: 'D3' }, { id: 'SCK', nom: 'SCK', def: 'D2' }],
    props: [{ id: 'ppg', nom: 'Points bruts par gramme (cellule)', type: 'nombre', def: 420 },
      { id: 'sens', nom: 'Sens des fils A+ / A−', type: 'choix', options: ['normal', 'inversé'], def: 'normal' }] };
  init() { this.masse = 0; this.plateau = 85; this.offset = -84250 + Math.round(Math.random() * 3000); this.phase = Math.random() * 1e5; }
  derniereConv(t) { return Math.floor((t - this.phase) / 1e5) * 1e5 + this.phase; }
  pret(t, dernierLu) { return this.derniereConv(t) > dernierLu; }
  prochaineConversion(t, dernierLu) { const c = this.derniereConv(t); return c > dernierLu ? t : c + 1e5; }
  lireBrut(t) {
    const re = this.carte.realiste;
    const s = this.props.sens === 'normal' ? 1 : -1;
    let v = this.offset + s * (+this.props.ppg || 420) * (this.masse + this.plateau);
    if (re) v += Math.round((hash(Math.floor(t / 1e5)) + hash(Math.floor(t / 1e5) + 9) - 1) * 40 + 12 * Math.sin(t * 2e-7));
    return clamp(Math.round(v), -8388608, 8388607);
  }
  courant() { return this.alimente() ? 2 : 0; }
  vueCorps(corps) {
    this.cur = curseur(corps, 'Masse posée', 0, 5000, 1, () => this.masse, v => { this.masse = v; }, v => fmt(v, 0), ' g');
    const z = h('div', { class: 'rangee' });
    for (const [l, m] of [['vide', 0], ['250 g', 250], ['500 g', 500], ['1 kg', 1000], ['2 kg', 2000]]) {
      const b = h('button', { class: 'btn mini secondaire' }, l); b.addEventListener('click', () => { this.masse = m; this.cur.maj(); }); z.append(b);
    }
    corps.append(z);
  }
}

class Bmp180 extends Composant {
  static type = 'bmp180';
  static def = { nom: 'Capteur de pression BMP180', categorie: 'Capteurs', icone: '🌀',
    desc: 'Pression atmosphérique (Pa) et température, sur le bus I2C (adresse 0x77). Précision ±1 hPa.',
    broches: [{ id: 'VCC', nom: 'VIN', def: '5V' }, { id: 'GND', nom: 'GND', def: 'GND' }, { id: 'SCL', nom: 'SCL', def: 'A5' }, { id: 'SDA', nom: 'SDA', def: 'A4' }], props: [] };
  init() { this.P = 1013.2; this.T = 21.5; this.decP = (Math.random() - 0.5) * 160; }
  get repondI2C() { return true; }
  repond(a) { return a === 0x77; }
  busOk() { return this.pinArduino('SDA') === 18 && this.pinArduino('SCL') === 19; }
  mesureP(t) { return this.P * 100 + (this.carte.realiste ? this.decP + (hash(Math.floor(t / 26000)) - 0.5) * 24 : 0); }
  mesureT(t) { return this.T + (this.carte.realiste ? 0.3 + (hash(Math.floor(t / 5000) + 3) - 0.5) * 0.2 : 0); }
  courant() { return this.alimente() ? 1 : 0; }
  vueCorps(corps) {
    curseur(corps, 'Pression', 950, 1060, 0.1, () => this.P, v => { this.P = v; }, v => fmt(v, 1), ' hPa');
    curseur(corps, 'Température', -10, 50, 0.1, () => this.T, v => { this.T = v; }, v => fmt(v, 1), ' °C');
  }
}

const unixLocal = () => { const d = new Date(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 1000); };
class Ds3231 extends Composant {
  static type = 'ds3231';
  static def = { nom: 'Horloge temps réel DS3231', categorie: 'Capteurs', icone: '⏰',
    desc: 'Garde l\'heure grâce à sa pile. Bus I2C (adresse 0x68, plus 0x57 pour sa mémoire). Un module neuf n\'est PAS à l\'heure : il démarre au 01/01/2000 00:00:00 tant que rtc.adjust() n\'a pas été appelé.',
    broches: [{ id: 'VCC', nom: 'VCC', def: '5V' }, { id: 'GND', nom: 'GND', def: 'GND' }, { id: 'SDA', nom: 'SDA', def: 'A4' }, { id: 'SCL', nom: 'SCL', def: 'A5' }],
    props: [{ id: 'regle', nom: 'Module déjà mis à l\'heure', type: 'choix', options: ['non (module neuf)', 'oui'], def: 'non (module neuf)' }] };
  init() { this.base = null; this.t0 = 0; this.osf = true; }
  reinitCarte() {
    if (this.base === null) {
      if (this.props.regle === 'oui' || !this.carte.realiste) { this.base = unixLocal(); this.osf = false; }
      else { this.base = 946684800; this.osf = true; }
      this.t0 = 0;
    } else { this.base = this.unixA(this.carte.vm ? this.carte.vm.t : this.tDernier || 0); this.t0 = 0; }
  }
  unixA(t) { this.tDernier = t; return (this.base ?? 946684800) + Math.floor((t - this.t0) / 1e6); }
  regler(u, t) { this.base = u; this.t0 = t; this.osf = false; }
  temperature() { return 24.25; }
  get repondI2C() { return true; }
  repond(a) { return a === 0x68 || a === 0x57; }
  busOk() { return this.pinArduino('SDA') === 18 && this.pinArduino('SCL') === 19; }
  courant() { return this.alimente() ? 1 : 0; }
  vueCorps(corps) {
    this.aff = h('div', { class: 'v-heure' }); corps.append(this.aff);
    const z = h('div', { class: 'rangee' });
    const b1 = h('button', { class: 'btn mini secondaire' }, 'Mettre à l\'heure du PC');
    b1.addEventListener('click', () => this.regler(unixLocal(), this.carte.vm ? this.carte.vm.t : 0));
    const inp = h('input', { type: 'time', step: 1, value: '07:59:50', class: 'mini' });
    const b2 = h('button', { class: 'btn mini secondaire' }, 'Aller à');
    b2.addEventListener('click', () => {
      const [hh, mm, ss] = inp.value.split(':').map(Number);
      const t = this.carte.vm ? this.carte.vm.t : 0;
      const u = this.unixA(t); const j = Math.floor(u / 86400) * 86400;
      this.regler(j + hh * 3600 + mm * 60 + (ss || 0), t); this.osf = this.osf && false;
    });
    z.append(b1, b2, inp); corps.append(z);
  }
  majVue() {
    if (this.base === null) { this.aff.textContent = '—'; return; }
    const d = new Date(this.unixA(this.carte.vm ? this.carte.vm.t : 0) * 1000);
    const p = n => String(n).padStart(2, '0');
    this.aff.innerHTML = `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} <b>${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}</b>${this.osf ? ' <span class="badge-alerte">jamais réglée</span>' : ''}`;
  }
}

class SourceTension extends Composant {
  static type = 'source';
  static def = { nom: 'Tension à mesurer + pont diviseur', categorie: 'Entrées', icone: '🔋',
    desc: 'Une tension (pile, alimentation…) passe par un pont diviseur R1 / R2 pour être ramenée sous 5 V. Avec R1 = 30 kΩ et R2 = 7,5 kΩ, la tension est divisée par 5 (25 V max). La masse de la source doit être reliée au GND de l\'Arduino.',
    broches: [{ id: 'OUT', nom: 'Point milieu R1/R2', def: 'A0' }, { id: 'GND', nom: 'Masse (−) de la source', def: 'GND' }],
    props: [{ id: 'R1', nom: 'R1 (Ω)', type: 'nombre', def: 30000 }, { id: 'R2', nom: 'R2 (Ω)', type: 'nombre', def: 7500 }, { id: 'tol', nom: 'Tolérance des résistances (%)', type: 'nombre', def: 5 }] };
  init() { this.V = 12; this.e1 = Math.random() * 2 - 1; this.e2 = Math.random() * 2 - 1; }
  reelles() {
    const tol = this.carte && this.carte.realiste ? (+this.props.tol || 0) / 100 : 0;
    return [(+this.props.R1 || 1) * (1 + this.e1 * tol), (+this.props.R2 || 1) * (1 + this.e2 * tol)];
  }
  source(b, t, carte) {
    if (b !== 'OUT') return null;
    const g = carte.net(this.id + '.GND');
    if (!g || !g.rails.includes('GND')) return null;
    const [r1, r2] = this.reelles();
    return { v: this.V * r2 / (r1 + r2), r: r1 * r2 / (r1 + r2) };
  }
  vueCorps(corps) {
    curseur(corps, 'Tension appliquée', 0, 30, 0.01, () => this.V, v => { this.V = v; }, v => fmt(v, 2), ' V');
    this.info = h('div', { class: 'petit' }); corps.append(this.info);
  }
  majVue() {
    const [r1, r2] = this.reelles();
    const vb = this.V * r2 / (r1 + r2);
    this.info.innerHTML = `Valeur exacte : <b>${fmt(this.V, 2)} V</b> — sur la broche : ${fmt(vb, 3)} V<br>R1 réelle ${fmt(r1 / 1000, 2)} kΩ, R2 réelle ${fmt(r2 / 1000, 2)} kΩ`;
  }
}

const TYPES = {};
for (const C of [LED, Bouton, Interrupteur, Potentiometre, Photoresistance, CapteurTemp, Buzzer, ServoMoteur, Relais, EcranI2C, EcranParallele,
  Ultrason, Dht, Pluie, Micro, Pir, Hx711, Bmp180, Ds3231, SourceTension]) TYPES[C.type] = C;

function creer(type, id, props, fils, nom) {
  const C = TYPES[type];
  if (!C) throw new Error('type inconnu ' + type);
  return new C(id, props, fils, nom);
}

return { Carte, TYPES, creer, LBL, IDX, RAILS, PWM, HD44780, glyphe, h, fmt };
})();

if (typeof module !== 'undefined') module.exports = Composants;
