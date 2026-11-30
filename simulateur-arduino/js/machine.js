'use strict';
/* =====================================================================
   Simulateur Arduino STI2D — machine.js
   Exécution du programme comme sur un ATmega328P (Arduino Uno) :
   - temps simulé en microsecondes (delay, millis, coût des instructions)
   - int sur 16 bits, long sur 32 bits, float simple précision
   - affichage des nombres identique à Print.cpp (2 décimales…)
   - bibliothèques : Serial, Wire, LiquidCrystal(_I2C), Adafruit_LiquidCrystal,
     Servo, HX711, DHT, Adafruit_BMP085, RTClib
   ===================================================================== */
const Machine = (() => {

const BRK = { brk: 1 }, CONT = { cont: 1 };

class ErreurExec extends Error {
  constructor(message, ligne, aide) { super(message); this.ligne = ligne; this.aide = aide || ''; }
}

function conv(t, v) {
  switch (t) {
    case 'int': return (Math.trunc(+v) << 16) >> 16;
    case 'uint': return Math.trunc(+v) & 0xFFFF;
    case 'long': return Math.trunc(+v) | 0;
    case 'ulong': return Math.trunc(+v) >>> 0;
    case 'char': return (Math.trunc(+v) << 24) >> 24;
    case 'byte': return Math.trunc(+v) & 0xFF;
    case 'bool': return !(v === 0 || v === false || v === null);
    case 'float': return Math.fround(+v);
    default: return v;
  }
}
const vrai = v => !(v === 0 || v === false || v === null || v === undefined);
const fr = Math.fround;

// Print::printFloat de l'Arduino (mêmes arrondis, « nan », « inf », « ovf »)
function texteFloat(x, chiffres) {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return 'inf';
  if (x > 4294967040.0 || x < -4294967040.0) return 'ovf';
  chiffres = Math.max(0, Math.min(chiffres, 20));
  let s = '';
  if (x < 0) { s = '-'; x = -x; }
  let arrondi = 0.5;
  for (let i = 0; i < chiffres; i++) arrondi = fr(arrondi / 10.0);
  x = fr(x + arrondi);
  const ent = Math.floor(x) >>> 0;
  let reste = fr(x - ent);
  s += ent;
  if (chiffres > 0) s += '.';
  while (chiffres-- > 0) { reste = fr(reste * 10.0); const d = Math.trunc(reste); s += d; reste = fr(reste - d); }
  return s;
}
const texteTableau = arr => { let s = ''; for (const c of arr) { if (!c) break; s += String.fromCharCode(c & 255); } return s; };

// Formatage commun à Serial.print / lcd.print
function formatPrint(v, ty, arg2, a2) {
  if (ty === 'tab') return texteTableau(v);
  if (ty === 'String' || ty === 'cstr') return v == null ? '' : String(v);
  if (ty === 'float') return texteFloat(v, a2 ? conv('int', arg2) : 2);
  if (ty === 'char' && !a2) return String.fromCharCode(v & 255);
  if (ty === 'bool') v = v ? 1 : 0;
  let base = a2 ? conv('int', arg2) : 10;
  if (base === 0) return String.fromCharCode(v & 255);
  if (base < 2 || base > 36) base = 10;
  if (base === 10) return String(v);
  return (v < 0 ? (v >>> 0) : v).toString(base).toUpperCase();
}

function versTexte(v, ty) {
  if (ty === 'String' || ty === 'cstr') return v == null ? '' : v;
  if (ty === 'tab') return texteTableau(v);
  if (ty === 'char') return String.fromCharCode(v & 255);
  if (ty === 'float') return texteFloat(v, 2);
  if (ty === 'bool') return v ? '1' : '0';
  return String(v);
}

const decoderUtf8 = s => { try { return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0) & 255)); } catch (e) { return s; } };

/* ---------------------------------------------------------------------
   Machine virtuelle
   --------------------------------------------------------------------- */
class VM {
  constructor(compil, carte, opts = {}) {
    this.prog = compil.prog; this.compil = compil;
    this.carte = carte; carte.vm = this;
    this.g = Object.create(null);
    this.t = 0; this.tStop = 0; this.pas = 0; this.pasMax = 4000;
    this.ligne = 0; this.prof = 0; this.tours = 0;
    this.irqEnAttente = []; this.irqOn = true; this.dansIsr = false;
    this.bloque = null; this.phase = 'init';
    this.alea = 1;
    this.realiste = carte.realiste;
    this.objGlobaux = { Serial: new SerieMateriel(this), Wire: new FilI2C(this) };
    this.lignesVues = new Set();
  }

  diag(code, niv, titre, texte, solution) { this.carte.diag(code, niv, titre, texte, solution, this.ligne); }

  *demarrer() {
    this.phase = 'init';
    for (const g of this.prog.globales) yield* this.instr(g, this.g);
    const setup = this.prog.fonctions.get('setup'), loop = this.prog.fonctions.get('loop');
    this.phase = 'setup';
    yield* this.appelUser(setup, [], 0);
    this.phase = 'loop';
    for (;;) {
      yield* this.appelUser(loop, [], 0);
      this.t += 0.6; this.tours++;
      if (this.t >= this.tStop || ++this.pas > this.pasMax) yield 0;
    }
  }

  *instr(s, f) {
    this.t += 0.3;
    this.ligne = s.ligne;
    if (this.t >= this.tStop || ++this.pas > this.pasMax) yield 0;
    if (this.carte.prochainEvt <= this.t) this.carte.avancer(this.t);
    if (this.irqEnAttente.length && this.irqOn && !this.dansIsr) yield* this.traiterIrq();
    switch (s.k) {
      case 'expr': yield* this.eval(s.e, f); return;
      case 'decl': for (const v of s.vars) { f[v.cle] = yield* this.initVar(v, f); } return;
      case 'enum': for (const e of s.valeurs) f[e.cle] = e.val; if (s.variable) yield* this.instr(s.variable, f); return;
      case 'bloc':
        for (const st of s.corps) { const r = yield* this.instr(st, f); if (r) return r; }
        return;
      case 'si':
        if (vrai(yield* this.eval(s.c, f))) return yield* this.instr(s.a, f);
        if (s.b) return yield* this.instr(s.b, f);
        return;
      case 'tantque':
        while (vrai(yield* this.eval(s.c, f))) {
          const r = yield* this.instr(s.corps, f);
          if (r) { if (r === BRK) break; if (r === CONT) continue; return r; }
          if (s.vide) { this.t += 0.4; if (this.t >= this.tStop || ++this.pas > this.pasMax) yield 0; if (this.carte.prochainEvt <= this.t) this.carte.avancer(this.t); if (this.irqEnAttente.length && this.irqOn && !this.dansIsr) yield* this.traiterIrq(); }
        }
        return;
      case 'faire':
        do {
          const r = yield* this.instr(s.corps, f);
          if (r) { if (r === BRK) break; if (r === CONT) continue; return r; }
        } while (vrai(yield* this.eval(s.c, f)));
        return;
      case 'pour': {
        if (s.init) yield* this.instr(s.init, f);
        for (;;) {
          if (s.c && !vrai(yield* this.eval(s.c, f))) break;
          const r = yield* this.instr(s.corps, f);
          if (r) { if (r === BRK) break; if (r !== CONT) return r; }
          for (const m of s.maj) yield* this.eval(m, f);
          this.t += 0.2;
        }
        return;
      }
      case 'selon': {
        const v = yield* this.eval(s.d, f);
        let i = s.cas.findIndex(c => c.test && c.val === Number(v));
        if (i < 0) i = s.cas.findIndex(c => !c.test);
        if (i < 0) return;
        for (; i < s.cas.length; i++) {
          for (const st of s.cas[i].corps) {
            const r = yield* this.instr(st, f);
            if (r === BRK) return;
            if (r) return r;
          }
        }
        return;
      }
      case 'break': return BRK;
      case 'continue': return CONT;
      case 'retour': return { ret: s.e ? yield* this.eval(s.e, f) : undefined, ty: s.e ? s.e.ty : 'void' };
      case 'vide': return;
    }
    throw new ErreurExec('instruction inconnue', s.ligne);
  }

  *traiterIrq() {
    while (this.irqEnAttente.length) {
      const fn = this.irqEnAttente.shift();
      this.dansIsr = true;
      const ligne = this.ligne;
      try { yield* this.appelUser(fn, [], ligne); } finally { this.dansIsr = false; this.ligne = ligne; }
    }
  }

  *initVar(v, f) {
    const tb = v.type.base;
    if (v.dimsC) return yield* this.creerTableau(v.dimsC, 0, tb, v.init, f);
    if (Langage.CLASSES[tb]) {
      if (v.init && !v.ctor) return yield* this.eval(v.init, f);
      const args = [];
      for (const a of v.ctor || []) args.push(yield* this.eval(a, f));
      return this.nouvelObjet(tb, args, v.ctor || []);
    }
    if (v.init) { const x = yield* this.eval(v.init, f); return this.convVers(tb, x, v.init.ty); }
    if (f !== this.g && this.realiste && Langage.ENTIERS.has(tb) && tb !== 'bool') {
      // variable locale non initialisée : la mémoire contient n'importe quoi
      const x = conv(tb, (Math.imul(v.ligne * 2654435761, (this.tours + 7) | 0) >>> 20) - 2000);
      if (!this.lignesVues.has('ni' + v.ligne)) {
        this.lignesVues.add('ni' + v.ligne);
        this.diag('non-init-' + v.ligne, 'alerte', `variable « ${v.nom} » sans valeur de départ`,
          `Une variable locale déclarée sans « = valeur » contient ce qui traînait en mémoire (ici ${x}), pas 0.`, `Écrivez : ${v.type.brut} ${v.nom} = 0;`);
      }
      return x;
    }
    return defaut(tb);
  }

  *creerTableau(dims, niveau, tb, init, f) {
    const n = dims[niveau];
    if (niveau === dims.length - 1) {
      const arr = new Array(n).fill(defaut(tb));
      if (init) {
        if (init.k === 'str') { for (let i = 0; i < n; i++) arr[i] = i < init.v.length ? conv(tb, init.v.charCodeAt(i)) : 0; }
        else for (let i = 0; i < init.elems.length && i < n; i++) { const x = yield* this.eval(init.elems[i], f); arr[i] = this.convVers(tb, x, init.elems[i].ty); }
      }
      return arr;
    }
    const arr = [];
    for (let i = 0; i < n; i++) arr.push(yield* this.creerTableau(dims, niveau + 1, tb, init && init.elems[i], f));
    return arr;
  }

  nouvelObjet(cls, args, noeuds) {
    const C = Bibliotheques[cls];
    if (!C) throw new ErreurExec(`classe ${cls} non disponible`, this.ligne);
    return new C(this, args, noeuds);
  }

  convVers(dst, v, src) {
    if (dst === 'String') return versTexte(v, src);
    if (dst === 'cstr') return typeof v === 'string' ? v : versTexte(v, src);
    if (dst === 'float' || dst === 'int' || dst === 'uint' || dst === 'long' || dst === 'ulong' || dst === 'char' || dst === 'byte' || dst === 'bool') {
      if (src === 'cstr' || src === 'String') return conv(dst, 0);
      return conv(dst, v);
    }
    return v;
  }

  *reference(e, f) {
    if (e.k === 'id') {
      const portee = e.glob ? this.g : f, cle = e.cle;
      return { get: () => portee[cle], set: v => { portee[cle] = v; } };
    }
    if (e.k === 'index') {
      const arr = yield* this.eval(e.obj, f);
      const i = conv('long', yield* this.eval(e.idx, f));
      if (!Array.isArray(arr)) throw new ErreurExec('modification d\'un caractère de texte non prise en charge par le simulateur', e.ligne);
      if (i < 0 || i >= arr.length) {
        this.horsTableau(e, i, arr.length);
        return { get: () => 0, set: () => {} };
      }
      return { get: () => arr[i], set: v => { arr[i] = v; } };
    }
    throw new ErreurExec('affectation impossible', e.ligne);
  }

  horsTableau(e, i, n) {
    this.diag('hors-tableau-' + e.ligne, 'erreur', `case ${i} en dehors du tableau (${n} cases)`,
      `Le tableau n'a que ${n} cases (indices 0 à ${n - 1}). Sur la vraie carte, lire ou écrire la case ${i} abîme une autre variable : comportement imprévisible, plantages possibles.`,
      `Vérifiez la condition de la boucle : utilisez « i < ${n} » et non « i <= ${n} ».`);
  }

  *eval(e, f) {
    switch (e.k) {
      case 'num': return e.ty === 'float' ? fr(e.v) : e.v;
      case 'chr': return e.v;
      case 'str': return e.v;
      case 'bool': return e.v;
      case 'id':
        if (e.cst !== undefined) return e.cst;
        if (e.objGlobal) return this.objGlobaux[e.objGlobal];
        if (e.fn) return e.fn;
        return e.glob ? this.g[e.cle] : f[e.cle];
      case 'bin': {
        if (e.op === '&&') { if (!vrai(yield* this.eval(e.g, f))) return false; return vrai(yield* this.eval(e.d, f)); }
        if (e.op === '||') { if (vrai(yield* this.eval(e.g, f))) return true; return vrai(yield* this.eval(e.d, f)); }
        const a = yield* this.eval(e.g, f), b = yield* this.eval(e.d, f);
        return this.binop(e.op, e.opTy, e.ty, a, e.g.ty, b, e.d.ty, e);
      }
      case 'un': {
        const a = yield* this.eval(e.a, f);
        switch (e.op) {
          case '!': return !vrai(a);
          case '-': return e.ty === 'float' ? fr(-a) : this.verifDebord(e.ty, -conv(e.ty, a), e);
          case '+': return e.ty === 'float' ? fr(+a) : conv(e.ty, a);
          case '~': return conv(e.ty, ~conv(e.ty, a));
        }
        break;
      }
      case 'maj': {
        const ref = yield* this.reference(e.a, f);
        const old = ref.get();
        const d = e.op === '++' ? 1 : -1;
        const nv = e.ty === 'float' ? fr(old + d) : conv(e.ty, (+old) + d);
        if (e.ty === 'int' && d === 1 && old === 32767) this.debord(e, 'int');
        ref.set(nv);
        return e.pre ? nv : old;
      }
      case 'affect': {
        const ref = yield* this.reference(e.g, f);
        let v = yield* this.eval(e.d, f);
        if (e.op === '=') v = this.convVers(e.g.ty, v, e.d.ty);
        else {
          const op = e.op.slice(0, -1);
          v = this.binop(op, e.opTy, e.binTy, ref.get(), e.g.ty, v, e.d.ty, e);
          v = this.convVers(e.g.ty, v, e.binTy);
        }
        ref.set(v);
        return v;
      }
      case 'tern': {
        const c = vrai(yield* this.eval(e.c, f));
        const br = c ? e.a : e.b;
        const v = yield* this.eval(br, f);
        return this.convVers(e.ty, v, br.ty);
      }
      case 'cast': {
        const a = yield* this.eval(e.a, f);
        return this.convVers(e.type.base, a, e.a.ty);
      }
      case 'nouveau': {
        const args = [];
        for (const a of e.args) args.push(yield* this.eval(a, f));
        if (e.cls === 'String') {
          if (!args.length) return '';
          const ty = e.args[0].ty;
          if (args.length > 1) {
            if (ty === 'float') return texteFloat(args[0], conv('int', args[1]));
            return formatPrint(args[0], ty === 'char' ? 'int' : ty, args[1], true);
          }
          return versTexte(args[0], ty);
        }
        return this.nouvelObjet(e.cls, args, e.args);
      }
      case 'index': {
        const arr = yield* this.eval(e.obj, f);
        const i = conv('long', yield* this.eval(e.idx, f));
        if (typeof arr === 'string') {
          if (i >= 0 && i < arr.length) return conv('char', arr.charCodeAt(i));
          if (i === arr.length) return 0;
          this.horsTableau(e, i, arr.length + 1); return 0;
        }
        if (i < 0 || i >= arr.length) {
          this.horsTableau(e, i, arr.length);
          return Array.isArray(arr[0]) ? arr[0] : ((i * 7919) & 0xFF);
        }
        return arr[i];
      }
      case 'appel': {
        if (e.user) {
          const fn = this.prog.fonctions.get(e.nom);
          const vals = [];
          for (let i = 0; i < e.args.length; i++) {
            const v = yield* this.eval(e.args[i], f);
            const p = fn.params[i];
            vals.push(p.dims.length ? v : this.convVers(p.type.base, v, e.args[i].ty));
          }
          for (let i = e.args.length; i < fn.params.length; i++) {
            const p = fn.params[i];
            vals.push(this.convVers(p.type.base, yield* this.eval(p.defaut, f), p.defaut.ty));
          }
          return yield* this.appelUser(fn, vals, e.ligne);
        }
        if (e.nom === 'bitSet' || e.nom === 'bitClear' || e.nom === 'bitWrite') {
          const ref = yield* this.reference(e.args[0], f);
          const n = conv('int', yield* this.eval(e.args[1], f));
          let b = e.nom === 'bitSet' ? 1 : 0;
          if (e.nom === 'bitWrite') b = vrai(yield* this.eval(e.args[2], f)) ? 1 : 0;
          const x = ref.get();
          ref.set(this.convVers(e.args[0].ty, b ? (x | (1 << n)) : (x & ~(1 << n)), 'long'));
          return;
        }
        const args = [];
        for (const a of e.args) args.push(yield* this.eval(a, f));
        const r = this.coeur(e, args);
        if (this.bloque) { for (;;) { this.t += 1000; yield 0; } }
        return r;
      }
      case 'methode': {
        const obj = yield* this.eval(e.obj, f);
        const args = [];
        for (const a of e.args) args.push(yield* this.eval(a, f));
        if (e.cls === 'String') {
          const r = this.methodeString(e, obj, args);
          if (e.modifie) { const ref = yield* this.reference(e.obj, f); ref.set(r.nouveau); return r.ret; }
          return r;
        }
        if (!obj) throw new ErreurExec('objet utilisé avant d\'avoir été créé', e.ligne);
        const m = obj[e.nom];
        if (typeof m !== 'function') throw new ErreurExec(`méthode ${e.nom}() non disponible dans le simulateur`, e.ligne);
        const r = m.call(obj, args, e.args, e);
        if (this.bloque) { for (;;) { this.t += 1000; yield 0; } }
        return r;
      }
    }
    throw new ErreurExec('expression non prise en charge', e.ligne);
  }

  *appelUser(fn, vals, ligneAppel) {
    if (++this.prof > 90) {
      this.prof = 0;
      throw new ErreurExec('Plantage : la pile mémoire est pleine', ligneAppel,
        `La fonction ${fn.nom}() s'appelle elle-même sans jamais s'arrêter (ou trop de fonctions imbriquées). La vraie carte redémarre en boucle.`);
    }
    const f = Object.create(null);
    for (let i = 0; i < fn.params.length; i++) f[fn.params[i].cle] = vals[i];
    const r = yield* this.instr(fn.corps, f);
    this.prof--;
    if (fn.ret.base === 'void') return undefined;
    if (r && r.ret !== undefined) return this.convVers(fn.ret.base, r.ret, r.ty);
    return defaut(fn.ret.base);
  }

  debord(e, ty) {
    if (this.lignesVues.has('deb' + e.ligne)) return;
    this.lignesVues.add('deb' + e.ligne);
    this.diag('debord-' + e.ligne, 'alerte', `dépassement de capacité d'un ${ty === 'int' ? 'int' : 'long'}`,
      ty === 'int' ? 'Sur Arduino Uno, un int ne va que de −32 768 à 32 767 (16 bits). Le résultat du calcul a dépassé cette limite et est devenu faux (souvent négatif).'
        : 'Un long ne va que de −2 147 483 648 à 2 147 483 647. Le résultat a débordé.',
      ty === 'int' ? 'Utilisez un long (ou unsigned long pour millis()), ou écrivez les constantes avec L : 1000L * 60.' : 'Réduisez le calcul ou utilisez un float.');
  }
  verifDebord(ty, r, e) {
    if (ty === 'int' && (r > 32767 || r < -32768)) this.debord(e, 'int');
    return conv(ty, r);
  }

  binop(op, ot, rt, a, ta, b, tb, e) {
    if (ot === 'String') {
      const sa = versTexte(a, ta), sb = versTexte(b, tb);
      switch (op) {
        case '+': return sa + sb;
        case '==': return sa === sb; case '!=': return sa !== sb;
        case '<': return sa < sb; case '>': return sa > sb; case '<=': return sa <= sb; case '>=': return sa >= sb;
      }
    }
    if (ot === 'ptr') {
      if (op === '==') return a === b;
      if (op === '!=') return a !== b;
      const s = ta === 'cstr' ? a : b; let n = conv('int', ta === 'cstr' ? b : a);
      if (op === '-') n = -n;
      if (n >= 0 && n <= s.length) return s.slice(n);
      let g = ''; for (let i = 0; i < 6; i++) g += String.fromCharCode(0xA0 + ((n * 31 + i * 17) & 63));
      return g;
    }
    if (ot === 'float') {
      a = fr(+a); b = fr(+b);
      switch (op) {
        case '+': return fr(a + b); case '-': return fr(a - b); case '*': return fr(a * b); case '/': return fr(a / b);
        case '==': return a === b; case '!=': return a !== b; case '<': return a < b; case '>': return a > b;
        case '<=': return a <= b; case '>=': return a >= b;
      }
    }
    a = conv(ot, a); b = conv(ot, b);
    let r;
    switch (op) {
      case '+': r = a + b; break;
      case '-': r = a - b; break;
      case '*':
        if (ot === 'long' || ot === 'ulong') {
          const exact = a * b;
          if (ot === 'long' && (exact > 2147483647 || exact < -2147483648)) this.debord(e, 'long');
          return conv(rt, Math.imul(a, b));
        }
        r = a * b; break;
      case '/':
        if (b === 0) { this.divZero(e); return conv(rt, -1); }
        r = Math.trunc(a / b); break;
      case '%':
        if (b === 0) { this.divZero(e); return conv(rt, a); }
        r = a % b; break;
      case '<<': r = a << (b & 31); break;
      case '>>': r = (ot === 'uint' || ot === 'ulong') ? (a >>> (b & 31)) : (a >> (b & 31)); break;
      case '&': r = a & b; break;
      case '|': r = a | b; break;
      case '^': r = a ^ b; break;
      case '==': return a === b; case '!=': return a !== b; case '<': return a < b; case '>': return a > b;
      case '<=': return a <= b; case '>=': return a >= b;
      default: throw new ErreurExec('opérateur ' + op, e.ligne);
    }
    if (ot === 'int' && (op === '+' || op === '-' || op === '*') && (r > 32767 || r < -32768)) this.debord(e, 'int');
    if (ot === 'long' && (op === '+' || op === '-') && (r > 2147483647 || r < -2147483648)) this.debord(e, 'long');
    return conv(rt, r);
  }

  divZero(e) {
    this.diag('div0-' + e.ligne, 'erreur', 'division par zéro', 'Le programme divise un entier par 0 : sur la vraie carte le résultat est n\'importe quoi.', 'Vérifiez que le diviseur ne peut pas valoir 0 avant de diviser.');
  }

  methodeString(e, s, a) {
    s = s == null ? '' : s;
    const n = e.args;
    const txt = i => versTexte(a[i], n[i].ty);
    switch (e.nom) {
      case 'length': return s.length;
      case 'toInt': { const m = /^\s*[-+]?\d+/.exec(s); return m ? conv('long', parseInt(m[0], 10)) : 0; }
      case 'toFloat': case 'toDouble': { const m = /^\s*[-+]?(\d+\.?\d*|\.\d+)/.exec(s); return m ? fr(parseFloat(m[0])) : 0; }
      case 'indexOf': return n[0].ty === 'char' ? s.indexOf(String.fromCharCode(a[0] & 255), a[1] || 0) : s.indexOf(txt(0), a[1] || 0);
      case 'lastIndexOf': return s.lastIndexOf(n[0].ty === 'char' ? String.fromCharCode(a[0] & 255) : txt(0));
      case 'substring': { let d = conv('uint', a[0]), fi = a.length > 1 ? conv('uint', a[1]) : s.length; if (d > fi) [d, fi] = [fi, d]; return s.slice(d, fi); }
      case 'charAt': return a[0] < s.length ? conv('char', s.charCodeAt(a[0])) : 0;
      case 'equals': return s === txt(0);
      case 'equalsIgnoreCase': return s.toLowerCase() === txt(0).toLowerCase();
      case 'startsWith': return s.startsWith(txt(0), a[1] || 0);
      case 'endsWith': return s.endsWith(txt(0));
      case 'compareTo': return s < txt(0) ? -1 : s > txt(0) ? 1 : 0;
      case 'isEmpty': return s.length === 0;
      case 'c_str': return s;
      case 'concat': return { ret: true, nouveau: s + txt(0) };
      case 'trim': return { ret: undefined, nouveau: s.trim() };
      case 'toUpperCase': return { ret: undefined, nouveau: s.toUpperCase() };
      case 'toLowerCase': return { ret: undefined, nouveau: s.toLowerCase() };
      case 'replace': return { ret: undefined, nouveau: s.split(n[0].ty === 'char' ? String.fromCharCode(a[0] & 255) : txt(0)).join(n[1].ty === 'char' ? String.fromCharCode(a[1] & 255) : txt(1)) };
      case 'remove': return { ret: undefined, nouveau: s.slice(0, a[0]) + (a.length > 1 ? s.slice(a[0] + a[1]) : '') };
      case 'setCharAt': return { ret: undefined, nouveau: a[0] < s.length ? s.slice(0, a[0]) + String.fromCharCode(a[1] & 255) + s.slice(a[0] + 1) : s };
    }
    throw new ErreurExec(`String.${e.nom}() non disponible`, e.ligne);
  }

  broche(x, nom) {
    const p = conv('int', x);
    if (p < 0 || p > 19) {
      this.diag('broche-invalide-' + this.ligne, 'erreur', `broche ${p} inexistante`, `${nom}() avec la broche ${p} : l'Arduino Uno n'a que les broches 0 à 13 et A0 à A5 (14 à 19).`, '');
      return -1;
    }
    return p;
  }

  aleatoire() {
    // générateur de avr-libc : même suite de nombres à chaque démarrage (sans randomSeed)
    let x = this.alea; if (x === 0) x = 123459876;
    const hi = Math.trunc(x / 127773), lo = x % 127773;
    x = 16807 * lo - 2836 * hi;
    if (x < 0) x += 0x7fffffff;
    this.alea = x;
    return x % 0x80000000;
  }

  // Fonctions du cœur Arduino
  coeur(e, a) {
    const C = this.carte, n = e.args;
    switch (e.nom) {
      case 'pinMode': { const p = this.broche(a[0], 'pinMode'); if (p >= 0) C.pinMode(p, conv('byte', a[1])); this.t += 3; return; }
      case 'digitalWrite': { const p = this.broche(a[0], 'digitalWrite'); if (p >= 0) C.digitalWrite(p, vrai(a[1]) ? 1 : 0); this.t += 4; return; }
      case 'digitalRead': { const p = this.broche(a[0], 'digitalRead'); this.t += 4; return p >= 0 ? C.digitalRead(p, this.t) : 0; }
      case 'analogRead': {
        let p = conv('byte', a[0]); if (p >= 14) p -= 14;
        this.t += 112;
        if (p > 5) { this.diag('analog-invalide', 'erreur', `analogRead(${a[0]}) : entrée analogique inexistante`, 'Les entrées analogiques de l\'Uno sont A0 à A5.', ''); return 0; }
        return C.analogRead(p, this.t);
      }
      case 'analogWrite': { const p = this.broche(a[0], 'analogWrite'); if (p >= 0) C.analogWrite(p, conv('int', a[1])); this.t += 6; return; }
      case 'analogReference': return;
      case 'delay': {
        const ms = conv('ulong', a[0]);
        if (this.dansIsr) {
          this.diag('delay-isr', 'alerte', 'delay() dans une fonction d\'interruption', 'Pendant une interruption, millis() n\'avance plus : delay() ne fonctionne pas (il bloque ou ne fait rien).', 'Une fonction d\'interruption doit être très courte : changez juste une variable « volatile ».');
          return;
        }
        if (n[0].ty === 'float' && a[0] !== Math.trunc(a[0])) this.diag('delay-float-' + this.ligne, 'info', 'delay() avec une valeur à virgule', `delay(${texteFloat(a[0], 2)}) attend ${ms} ms : les décimales sont ignorées.`, '');
        this.t += ms * 1000; return;
      }
      case 'delayMicroseconds': {
        const us = conv('uint', a[0]);
        if (a[0] > 16383) this.diag('delayus', 'info', `delayMicroseconds(${a[0]})`, `delayMicroseconds() n'est précis que jusqu'à 16 383 µs${a[0] > 65535 ? ` et ne compte que jusqu'à 65 535 : ici il n'attend que ${us} µs` : ''}.`, 'Pour plus long, utilisez delay() en millisecondes.');
        this.t += us; return;
      }
      case 'millis': return Math.floor(this.t / 1000) >>> 0;
      case 'micros': return (Math.floor(this.t / 4) * 4) >>> 0;
      case 'pulseIn': case 'pulseInLong': {
        const p = this.broche(a[0], 'pulseIn'); if (p < 0) return 0;
        const delai = a.length > 2 ? conv('ulong', a[2]) : 1000000;
        const r = C.pulseIn(p, vrai(a[1]) ? 1 : 0, delai, this.t);
        this.t = Math.max(this.t, r.fin);
        return conv('ulong', r.duree);
      }
      case 'tone': { const p = this.broche(a[0], 'tone'); if (p >= 0) C.tone(p, conv('uint', a[1]), a.length > 2 ? conv('ulong', a[2]) : 0); this.t += 10; return; }
      case 'noTone': { const p = this.broche(a[0], 'noTone'); if (p >= 0) C.noTone(p); return; }
      case 'map': {
        const [x, i0, i1, o0, o1] = a.map(v => conv('long', v));
        if (n.some(k => k.ty === 'float')) this.diag('map-float-' + this.ligne, 'info', 'map() avec des nombres à virgule', 'map() ne calcule qu\'avec des entiers (long) : les décimales sont perdues.', 'Pour un calcul précis, écrivez la formule à la main avec des float.');
        if (i1 === i0) { this.divZero(e); return -1; }
        return conv('long', Math.trunc(conv('long', Math.imul(x - i0, o1 - o0)) / (i1 - i0)) + o0);
      }
      case 'constrain': { const [x, lo, hi] = a; return this.convVers(e.ty, x < lo ? lo : (x > hi ? hi : x), e.ty); }
      case 'min': return this.convVers(e.ty, a[0] < a[1] ? a[0] : a[1], e.ty);
      case 'max': return this.convVers(e.ty, a[0] > a[1] ? a[0] : a[1], e.ty);
      case 'abs': return this.convVers(e.ty, a[0] < 0 ? -a[0] : a[0], e.ty);
      case 'sq': return this.convVers(e.ty, a[0] * a[0], e.ty);
      case 'sqrt': return fr(Math.sqrt(a[0]));
      case 'pow': return fr(Math.pow(a[0], a[1]));
      case 'sin': case 'cos': case 'tan': case 'asin': case 'acos': case 'atan': case 'log': case 'log10': case 'exp': case 'floor': case 'ceil':
        return fr(Math[e.nom](a[0]));
      case 'atan2': return fr(Math.atan2(a[0], a[1]));
      case 'fabs': return fr(Math.abs(a[0]));
      case 'fmod': return fr(a[0] % a[1]);
      case 'round': return conv('long', a[0] >= 0 ? Math.trunc(a[0] + 0.5) : Math.trunc(a[0] - 0.5));
      case 'random': {
        let lo = 0, hi = conv('long', a[0]);
        if (a.length > 1) { lo = conv('long', a[0]); hi = conv('long', a[1]); if (lo >= hi) return lo; hi = hi - lo; }
        if (hi === 0) return lo;
        return conv('long', (this.aleatoire() % hi) + lo);
      }
      case 'randomSeed': { const s = conv('ulong', a[0]); if (s !== 0) this.alea = s; return; }
      case 'isnan': return Number.isNaN(a[0]);
      case 'isinf': return !Number.isFinite(a[0]) && !Number.isNaN(a[0]);
      case 'F': return a[0];
      case 'bitRead': return (conv('ulong', a[0]) >>> conv('int', a[1])) & 1;
      case 'bit': return (1 << conv('int', a[0])) >>> 0;
      case 'highByte': return (conv('uint', a[0]) >> 8) & 0xFF;
      case 'lowByte': return conv('uint', a[0]) & 0xFF;
      case 'digitalPinToInterrupt': { const p = conv('int', a[0]); return p === 2 ? 0 : p === 3 ? 1 : -1; }
      case 'attachInterrupt': {
        const num = conv('int', a[0]);
        const p = num === 0 ? 2 : num === 1 ? 3 : -1;
        if (p < 0) {
          this.diag('irq-inexistante', 'erreur', `interruption n°${num} inexistante`, `Sur Arduino Uno seules les interruptions 0 (broche 2) et 1 (broche 3) existent. Avec ${num}, la fonction ne sera jamais appelée.`, 'Utilisez attachInterrupt(digitalPinToInterrupt(2), fonction, FALLING);');
          return;
        }
        C.attacherIrq(p, this.prog.fonctions.get(a[1]), conv('int', a[2]));
        return;
      }
      case 'detachInterrupt': { const num = conv('int', a[0]); C.detacherIrq(num === 0 ? 2 : num === 1 ? 3 : -1); return; }
      case 'interrupts': this.irqOn = true; return;
      case 'noInterrupts': this.irqOn = false; return;
      case 'sprintf': case 'snprintf': {
        const buf = a[0];
        const k = e.nom === 'snprintf' ? 2 : 1;
        let s = this.formatC(versTexte(a[k], n[k].ty), a.slice(k + 1), n.slice(k + 1));
        if (e.nom === 'snprintf') s = s.slice(0, Math.max(0, conv('int', a[1]) - 1));
        if (s.length + 1 > buf.length) this.horsTableau(e, s.length, buf.length);
        for (let i = 0; i < buf.length; i++) buf[i] = i < s.length ? conv('char', s.charCodeAt(i)) : (i === s.length ? 0 : buf[i]);
        return s.length;
      }
      case 'dtostrf': {
        const val = a[0], larg = conv('int', a[1]), prec = conv('int', a[2]), buf = a[3];
        let s = texteFloat(val, prec);
        if (larg > 0) s = s.padStart(larg); else if (larg < 0) s = s.padEnd(-larg);
        if (s.length + 1 > buf.length) this.horsTableau(e, s.length, buf.length);
        for (let i = 0; i < buf.length; i++) buf[i] = i < s.length ? s.charCodeAt(i) : (i === s.length ? 0 : buf[i]);
        return s;
      }
      case 'strlen': return versTexte(a[0], n[0].ty).length;
      case 'strcmp': { const x = versTexte(a[0], n[0].ty), y = versTexte(a[1], n[1].ty); return x < y ? -1 : x > y ? 1 : 0; }
      case 'strcpy': case 'strcat': {
        const buf = a[0]; const s = (e.nom === 'strcat' ? texteTableau(buf) : '') + versTexte(a[1], n[1].ty);
        if (s.length + 1 > buf.length) this.horsTableau(e, s.length, buf.length);
        for (let i = 0; i < buf.length; i++) buf[i] = i < s.length ? s.charCodeAt(i) : (i === s.length ? 0 : buf[i]);
        return texteTableau(buf);
      }
      case 'atoi': case 'atol': { const m = /^\s*[-+]?\d+/.exec(versTexte(a[0], n[0].ty)); return conv(e.nom === 'atoi' ? 'int' : 'long', m ? parseInt(m[0], 10) : 0); }
      case 'atof': { const m = /^\s*[-+]?(\d+\.?\d*|\.\d+)/.exec(versTexte(a[0], n[0].ty)); return fr(m ? parseFloat(m[0]) : 0); }
      case 'yield': return;
    }
    throw new ErreurExec(`fonction ${e.nom}() non disponible dans le simulateur`, e.ligne);
  }

  formatC(fmt, vals, noeuds) {
    let k = 0;
    return fmt.replace(/%([-0+ #]*)(\d*)(?:\.(\d+))?(l{0,2}|h{0,2})([diouxXcsfeEgG%])/g, (m, flags, larg, prec, taille, c) => {
      if (c === '%') return '%';
      const v = vals[k], nd = noeuds[k]; k++;
      if (nd === undefined) return '';
      let s;
      switch (c) {
        case 'd': case 'i': case 'u': case 'x': case 'X': case 'o': {
          let x = conv('long', v);
          if (!taille && (nd.ty === 'long' || nd.ty === 'ulong')) {
            this.diag('sprintf-l-' + this.ligne, 'alerte', `sprintf : « %${c} » avec un long`, 'Pour un long, il faut écrire %ld (sinon seuls 16 bits sont lus et la valeur est fausse).', 'Remplacez %d par %ld.');
            x = conv('int', x);
          } else if (!taille) x = conv('int', x);
          if (c === 'u') x = taille ? x >>> 0 : x & 0xFFFF;
          if (c === 'x' || c === 'X' || c === 'o') { x = taille ? x >>> 0 : x & 0xFFFF; s = x.toString(c === 'o' ? 8 : 16); if (c === 'X') s = s.toUpperCase(); }
          else s = String(x);
          break;
        }
        case 'c': s = String.fromCharCode(v & 255); break;
        case 's':
          if (nd.ty === 'String') {
            this.diag('sprintf-string', 'erreur', 'sprintf : « %s » avec une String', '%s attend un texte char* : avec un objet String, le résultat est illisible sur la vraie carte.', 'Écrivez maVariable.c_str().');
            s = '¿?';
          } else s = versTexte(v, nd.ty);
          break;
        default:
          this.diag('sprintf-float', 'alerte', `sprintf : « %${c} » ne marche pas sur Arduino`, 'Sur Arduino Uno, sprintf ne sait pas afficher les nombres à virgule : il écrit un « ? » à la place.', 'Utilisez dtostrf(valeur, largeur, decimales, tampon) ou affichez avec print(valeur, 2).');
          s = '?';
      }
      if (prec !== undefined && c === 's') s = s.slice(0, +prec);
      const w = +larg || 0;
      if (s.length < w) {
        if (flags.includes('-')) s = s.padEnd(w);
        else if (flags.includes('0') && c !== 's' && c !== 'c') { const neg = s[0] === '-'; s = (neg ? '-' : '') + s.slice(neg ? 1 : 0).padStart(w - (neg ? 1 : 0), '0'); }
        else s = s.padStart(w);
      }
      return s;
    });
  }
}

function defaut(t) {
  switch (t) {
    case 'float': return 0; case 'bool': return false; case 'String': case 'cstr': return '';
    case 'int': case 'uint': case 'long': case 'ulong': case 'char': case 'byte': return 0;
    default: return null;
  }
}

/* ---------------------------------------------------------------------
   Bibliothèques
   --------------------------------------------------------------------- */
// Partie commune « Print » : print / println / write
const MixPrint = {
  print(a, n) { return this.ecrireOctets(formatPrint(a[0], n[0].ty, a[1], a.length > 1)); },
  println(a, n) { return this.ecrireOctets((a.length ? formatPrint(a[0], n[0].ty, a[1], a.length > 1) : '') + '\r\n'); },
  write(a, n) {
    if (n[0].ty === 'cstr' || n[0].ty === 'String' || n[0].ty === 'tab') {
      let s = n[0].ty === 'tab' ? texteTableau(a[0]) : a[0];
      if (a.length > 1) s = s.slice(0, a[1]);
      return this.ecrireOctets(s);
    }
    return this.ecrireOctets(String.fromCharCode(a[0] & 255));
  }
};

class SerieMateriel {
  constructor(vm) { this.vm = vm; this.debut = false; this.baud = 0; this.finEmission = 0; this.rx = []; this.delai = 1000; }
  begin(a) {
    this.debut = true; this.baud = conv('ulong', a[0]) || 9600; this.vm.t += 30;
    this.vm.carte.serieDebut(this.baud);
  }
  end() { this.debut = false; }
  ecrireOctets(s) {
    const vm = this.vm;
    if (!this.debut) {
      vm.diag('serial-sans-begin', 'alerte', 'Serial.print() sans Serial.begin()', 'Le port série n\'a pas été démarré : rien n\'apparaît dans le moniteur série.', 'Ajoutez Serial.begin(9600); au début de setup().');
      return 0;
    }
    const tOctet = 10e6 / this.baud;
    if (this.finEmission < vm.t) this.finEmission = vm.t;
    this.finEmission += s.length * tOctet;
    const attente = (this.finEmission - vm.t) / tOctet;
    if (attente > 64) {
      vm.t = this.finEmission - 64 * tOctet;
      if (this.baud <= 19200) vm.diag('serial-lent', 'info', `le port série ralentit le programme (${this.baud} bauds)`,
        `À ${this.baud} bauds, chaque caractère met ${(tOctet / 1000).toFixed(2)} ms à partir. Quand le tampon de 64 caractères est plein, Serial.print() attend : la boucle loop() est ralentie.`,
        'Envoyez moins de texte, ou utilisez Serial.begin(115200); (et la même vitesse dans le moniteur).');
    }
    vm.t += s.length * 1.5;
    vm.carte.serieTx(s, this.baud, vm.t);
    return s.length;
  }
  available() { return this.rx.length; }
  read() { return this.rx.length ? this.rx.shift() : -1; }
  peek() { return this.rx.length ? this.rx[0] : -1; }
  flush() { this.vm.t = Math.max(this.vm.t, this.finEmission); }
  availableForWrite() { return Math.max(0, 63 - Math.ceil((this.finEmission - this.vm.t) / (10e6 / (this.baud || 9600)))); }
  setTimeout(a) { this.delai = conv('ulong', a[0]); }
  readString() { const s = String.fromCharCode(...this.rx); this.rx = []; this.vm.t += this.delai * 1000; return s; }
  readStringUntil(a) {
    const c = a[0] & 255; const i = this.rx.indexOf(c);
    if (i < 0) { const s = String.fromCharCode(...this.rx); this.rx = []; this.vm.t += this.delai * 1000; return s; }
    const s = String.fromCharCode(...this.rx.slice(0, i)); this.rx = this.rx.slice(i + 1); return s;
  }
  parseNombre(flottant) {
    while (this.rx.length && !/[-0-9.]/.test(String.fromCharCode(this.rx[0]))) this.rx.shift();
    let s = '';
    while (this.rx.length && /[-0-9.]/.test(String.fromCharCode(this.rx[0]))) {
      if (!flottant && this.rx[0] === 46) break;
      s += String.fromCharCode(this.rx.shift());
    }
    if (!this.rx.length) this.vm.t += this.delai * 1000;
    return flottant ? fr(parseFloat(s) || 0) : conv('long', parseInt(s, 10) || 0);
  }
  parseInt() { return this.parseNombre(false); }
  parseFloat() { return this.parseNombre(true); }
}
Object.assign(SerieMateriel.prototype, MixPrint);

class FilI2C {
  constructor(vm) { this.vm = vm; this.actif = false; this.adr = 0; }
  begin() { this.actif = true; this.vm.carte.wireActif = true; }
  end() { this.actif = false; }
  setClock() {}
  beginTransmission(a) { this.adr = conv('byte', a[0]); }
  write() { return 1; }
  endTransmission() {
    this.vm.t += 120;
    if (!this.actif && !this.vm.carte.wireActif) {
      this.vm.diag('wire-begin', 'alerte', 'Wire utilisé sans Wire.begin()', 'Le bus I2C n\'a pas été démarré.', 'Ajoutez Wire.begin(); dans setup().');
      return 4;
    }
    return this.vm.carte.i2c(this.adr) ? 0 : 2;
  }
  requestFrom(a) { this.vm.t += 200; return this.vm.carte.i2c(conv('byte', a[0])) ? conv('byte', a[1]) : 0; }
  read() { return 0xFF; }
  available() { return 0; }
}

// ---- Écrans LCD ----
class LcdBase {
  constructor(vm) { this.vm = vm; this.cols = 16; this.rows = 2; }
  ctrl() { return null; }
  coutCar() { return 100; }
  ecrireOctets(s) {
    const c = this.ctrl();
    for (let i = 0; i < s.length; i++) { if (c) c.ecrire(this.transformer(s.charCodeAt(i))); }
    if (c && c.debord) {
      c.debord = false;
      this.vm.diag('lcd-debord-' + this.vm.ligne, 'alerte', 'texte écrit au-delà de la 16e colonne',
        'Ce qui est affiché sur cette ligne de l\'écran dépasse 16 caractères (en comptant les print() précédents) : la fin est invisible, elle ne passe pas à la ligne suivante.',
        'Raccourcissez les textes (abréviations, moins de décimales) ou utilisez setCursor(0, 1) pour écrire sur la deuxième ligne.');
    }
    this.vm.t += s.length * this.coutCar();
    return s.length;
  }
  transformer(b) { return b; }
  clear() { const c = this.ctrl(); if (c) c.clear(); this.vm.t += 2000 + this.coutCar(); }
  home() { const c = this.ctrl(); if (c) c.home(); this.vm.t += 2000 + this.coutCar(); }
  setCursor(a) {
    let col = conv('byte', a[0]), lig = conv('byte', a[1]);
    if (lig >= this.rows) lig = this.rows - 1;
    const c = this.ctrl();
    if (c) c.setDD(col + [0x00, 0x40, 0x14, 0x54][lig]);
    this.vm.t += this.coutCar();
  }
  display() { const c = this.ctrl(); if (c) c.affOn = true; }
  noDisplay() { const c = this.ctrl(); if (c) c.affOn = false; }
  cursor() { const c = this.ctrl(); if (c) c.curseur = true; }
  noCursor() { const c = this.ctrl(); if (c) c.curseur = false; }
  blink() { const c = this.ctrl(); if (c) c.clignote = true; }
  noBlink() { const c = this.ctrl(); if (c) c.clignote = false; }
  scrollDisplayLeft() { const c = this.ctrl(); if (c) c.decal = (c.decal + 1) % 40; this.vm.t += this.coutCar(); }
  scrollDisplayRight() { const c = this.ctrl(); if (c) c.decal = (c.decal + 39) % 40; this.vm.t += this.coutCar(); }
  leftToRight() { const c = this.ctrl(); if (c) c.inc = true; }
  rightToLeft() { const c = this.ctrl(); if (c) c.inc = false; }
  autoscroll() { const c = this.ctrl(); if (c) c.decalAuto = true; }
  noAutoscroll() { const c = this.ctrl(); if (c) c.decalAuto = false; }
  createChar(a) {
    const c = this.ctrl();
    if (c) c.creerCar(conv('byte', a[0]), a[1]);
    this.vm.t += 9 * this.coutCar();
  }
}
Object.assign(LcdBase.prototype, MixPrint);

class LiquidCrystal_I2C extends LcdBase {
  constructor(vm, a) { super(vm); this.adr = conv('byte', a[0]); this.cols = a[1]; this.rows = a[2]; this.retro = false; this.dev = null; this.initFait = false; }
  coutCar() { return 560; }
  lier() {
    const carte = this.vm.carte;
    this.dev = carte.i2c(this.adr, 'PCF8574');
    if (!this.dev) {
      const autres = carte.lcdI2cPresents();
      const adrTxt = '0x' + this.adr.toString(16).toUpperCase();
      let texte = `Aucun écran I2C ne répond à l'adresse ${adrTxt}. L'écran reste allumé mais affiche une ligne de rectangles, ou rien du tout.`;
      let sol = 'Vérifiez SDA → A4, SCL → A5, VCC → 5V, GND → GND, puis l\'adresse avec le programme « Scanner I2C ».';
      const meme = autres.find(d => d.puce !== 'MCP23008');
      if (meme && meme.adresse !== this.adr && meme.alimente && meme.busOk) { texte += ` Le module branché répond à l'adresse 0x${meme.adresse.toString(16).toUpperCase()}.`; sol = `Écrivez LiquidCrystal_I2C lcd(0x${meme.adresse.toString(16).toUpperCase()}, 16, 2);`; }
      if (autres.length && autres.every(d => d.puce === 'MCP23008')) { texte += ' L\'écran branché est un modèle à puce MCP23008 (celui de Tinkercad), qui ne se pilote pas avec LiquidCrystal_I2C.'; sol = 'Utilisez Adafruit_LiquidCrystal lcd(0); ou un module PCF8574.'; }
      if (autres.length && !autres.some(d => d.busOk)) { texte = 'L\'écran I2C n\'est pas relié correctement au bus I2C de l\'Arduino.'; sol = 'Sur Arduino Uno : SDA → A4 et SCL → A5 (ne pas les inverser).'; }
      if (autres.length && !autres.some(d => d.alimente)) { texte = 'L\'écran I2C n\'est pas alimenté.'; sol = 'Reliez VCC → 5V et GND → GND.'; }
      this.vm.diag('lcd-i2c-absent', 'erreur', `écran I2C introuvable à l'adresse ${adrTxt}`, texte, sol);
    }
    return this.dev;
  }
  ctrl() {
    if (this.dev && this.vm.carte.realiste && !this.dev.repond(this.adr)) this.dev = null;
    return this.dev && this.initFait ? this.dev.lcd : null;
  }
  init() { this.vm.carte.wireActif = true; this.begin([this.cols, this.rows], [], null, true); }
  begin(a, n, e, depuisInit) {
    if (a && a.length >= 2) { this.cols = a[0]; this.rows = a[1]; }
    if (!depuisInit && !this.vm.carte.wireActif) {
      this.vm.diag('lcd-begin-sans-init', 'alerte', 'lcd.begin() au lieu de lcd.init()', 'Avec la bibliothèque LiquidCrystal I2C (Frank de Brabander), begin() seul ne démarre pas le bus I2C : selon la version, l\'écran peut rester vide.', 'Écrivez lcd.init(); puis lcd.backlight();');
    }
    this.vm.t += 62000;
    const d = this.lier();
    if (d) { d.lcd.initialiser(this.cols, this.rows); d.retro = this.retro; this.initFait = true; }
  }
  backlight() { this.retro = true; if (this.dev) this.dev.retro = true; }
  noBacklight() { this.retro = false; if (this.dev) this.dev.retro = false; }
  setBacklight(a) { this.retro = vrai(a[0]); if (this.dev) this.dev.retro = this.retro; }
}

class Adafruit_LiquidCrystal extends LcdBase {
  constructor(vm, a) { super(vm); this.adr = 0x20 + (conv('byte', a[0]) & 7); this.dev = null; }
  coutCar() { return 600; }
  ctrl() { return this.dev && (!this.vm.carte.realiste || this.dev.repond(this.adr)) ? this.dev.lcd : null; }
  begin(a) {
    this.cols = a[0]; this.rows = a[1]; this.vm.t += 60000;
    this.vm.carte.wireActif = true;
    this.dev = this.vm.carte.i2c(this.adr, 'MCP23008');
    if (!this.dev) {
      const pcf = this.vm.carte.lcdI2cPresents().find(d => d.puce !== 'MCP23008');
      this.vm.diag('lcd-adafruit', 'erreur', 'écran non reconnu par Adafruit_LiquidCrystal',
        pcf ? `Le code vient de Tinkercad : il pilote une puce MCP23008 à l'adresse 0x${this.adr.toString(16)}. L'écran branché utilise une puce ${pcf.puce} à l'adresse 0x${pcf.adresse.toString(16).toUpperCase()} : il reste vide.`
          : `Aucun écran à puce MCP23008 ne répond à l'adresse 0x${this.adr.toString(16)}.`,
        'Pour un écran I2C du commerce : #include <LiquidCrystal_I2C.h>, LiquidCrystal_I2C lcd(0x27, 16, 2); lcd.init(); lcd.backlight();');
      return false;
    }
    this.dev.lcd.initialiser(this.cols, this.rows);
    return true;
  }
  setBacklight(a) { if (this.dev) this.dev.retro = vrai(a[0]); }
}

class LiquidCrystal extends LcdBase {
  constructor(vm, a) {
    super(vm);
    const b = a.map(x => conv('byte', x));
    if (b.length === 6) { [this.rs, this.en, ...this.d] = b; this.rw = 255; }
    else if (b.length === 7) { [this.rs, this.rw, this.en, ...this.d] = b; }
    else if (b.length === 10) { this.rs = b[0]; this.rw = 255; this.en = b[1]; this.d = b.slice(6); this.mode8 = true; }
    else { this.rs = b[0]; this.rw = b[1]; this.en = b[2]; this.d = b.slice(7); this.mode8 = true; }
    this.comp = null; this.perm = null;
  }
  coutCar() { return 90; }
  ctrl() { return this.comp && this.comp.lcdOk ? this.comp.lcd : null; }
  begin(a) {
    this.cols = a[0]; this.rows = a[1];
    this.vm.t += 52000;
    const carte = this.vm.carte;
    for (const p of [this.rs, this.en, ...this.d]) carte.pinMode(p, 1);
    const r = carte.lierLcdParallele(this);
    this.comp = r.comp; this.perm = r.perm;
  }
  transformer(b) {
    if (!this.perm) return b;
    let res = 0;
    for (const nib of [b >> 4, b & 15]) {
      let x = 0;
      for (let j = 0; j < 4; j++) { const i = this.perm[j]; if (i >= 0 && (nib >> i) & 1) x |= 1 << j; }
      res = (res << 4) | x;
    }
    return res;
  }
}

// ---- Servomoteur ----
class Servo {
  constructor(vm) { this.vm = vm; this.broche = -1; this.us = 1500; this.min = 544; this.max = 2400; this.ecrit = false; }
  attach(a) {
    this.broche = conv('byte', a[0]);
    if (a.length >= 3) { this.min = conv('int', a[1]); this.max = conv('int', a[2]); }
    this.vm.carte.servoAttache(this.broche, this.us);
    return 1;
  }
  detach() { if (this.broche >= 0) this.vm.carte.servoDetache(this.broche); this.broche = -1; }
  attached() { return this.broche >= 0; }
  write(a) {
    let v = conv('int', a[0]);
    if (v < 544) { v = Math.max(0, Math.min(180, v)); v = Math.trunc((v * (this.max - this.min)) / 180) + this.min; }
    this.writeMicroseconds([v]);
  }
  writeMicroseconds(a) {
    let us = conv('int', a[0]);
    us = Math.max(this.min, Math.min(this.max, us));
    this.us = us; this.ecrit = true;
    if (this.broche >= 0) this.vm.carte.servoSignal(this.broche, us);
  }
  read() { return Math.trunc(((this.us + 1 - this.min) * 180) / (this.max - this.min)); }
  readMicroseconds() { return this.us; }
}

// ---- HX711 (bibliothèque bogde) ----
class HX711 {
  constructor(vm) { this.vm = vm; this.dt = -1; this.sck = -1; this.offset = 0; this.echelle = 1; this.gain = 128; this.dernierLu = -1; }
  begin(a) {
    this.dt = conv('byte', a[0]); this.sck = conv('byte', a[1]);
    if (a.length > 2) this.gain = conv('byte', a[2]);
    const carte = this.vm.carte;
    carte.pinMode(this.sck, 1); carte.pinMode(this.dt, 0);
  }
  comp() { return this.vm.carte.trouverHx711(this.dt, this.sck); }
  is_ready() { const c = this.comp(); return c ? c.pret(this.vm.t, this.dernierLu) : false; }
  wait_ready() {
    const c = this.comp();
    if (!c) { this.bloquer(); return; }
    this.vm.t = c.prochaineConversion(this.vm.t, this.dernierLu);
  }
  bloquer() {
    const vm = this.vm;
    vm.bloque = 'HX711';
    vm.diag('hx711-bloque', 'erreur', 'programme bloqué : le HX711 ne répond pas',
      `La bibliothèque HX711 attend que la broche DT (broche ${this.dt}) passe à LOW pour lire une mesure. Le module ne répond pas : le programme reste bloqué pour toujours dans scale.get_units() / scale.tare() et l'écran ne se met plus à jour.`,
      'Vérifiez le câblage DT et SCK (et qu\'ils correspondent au code), ainsi que VCC → 5V et GND → GND.');
  }
  read() {
    const c = this.comp();
    if (!c) { this.bloquer(); return 0; }
    this.vm.t = c.prochaineConversion(this.vm.t, this.dernierLu);
    this.vm.t += 60;
    this.dernierLu = this.vm.t;
    return c.lireBrut(this.vm.t);
  }
  read_average(a) {
    const n = a && a.length ? Math.max(1, conv('byte', a[0])) : 10;
    let s = 0;
    for (let i = 0; i < n; i++) { s += this.read(); if (this.vm.bloque) return 0; }
    return conv('long', s / n);
  }
  get_value(a) { const n = a && a.length ? a[0] : 1; return fr(this.read_average([n]) - this.offset); }
  get_units(a) { const n = a && a.length ? a[0] : 1; return fr(this.get_value([n]) / this.echelle); }
  tare(a) { const n = a && a.length ? a[0] : 10; this.offset = this.read_average([n]); }
  set_scale(a) { this.echelle = a && a.length ? fr(a[0]) : 1; if (this.echelle === 0) this.vm.diag('hx-echelle0', 'erreur', 'set_scale(0)', 'Diviser par une échelle de 0 donne « inf » ou « nan ».', 'Utilisez le coefficient d\'étalonnage mesuré.'); }
  get_scale() { return this.echelle; }
  set_offset(a) { this.offset = conv('long', a[0]); }
  get_offset() { return this.offset; }
  set_gain(a) { this.gain = a && a.length ? conv('byte', a[0]) : 128; }
  power_down() {}
  power_up() {}
}

// ---- DHT11 / DHT22 (bibliothèque Adafruit) ----
class DHT {
  constructor(vm, a) { this.vm = vm; this.broche = conv('byte', a[0]); this.type = conv('byte', a[1]); this.debut = false; this.dernier = -1e15; this.res = false; this.T = NaN; this.H = NaN; }
  begin() { this.debut = true; this.dernier = this.vm.t - 2e6; this.vm.carte.pinMode(this.broche, 2); }
  read(a) {
    const vm = this.vm, force = a && a.length && vrai(a[0]);
    if (!force && vm.t - this.dernier < 2e6) {
      if (vm.t - this.dernier < 1e6 && vm.t - this.dernier > 150000 && this.debut) vm.diag('dht-rapide', 'info', 'capteur DHT lu trop souvent', 'Le DHT ne fournit une nouvelle mesure que toutes les 1 à 2 secondes. La bibliothèque renvoie la dernière valeur lue.', 'Lisez le capteur au plus une fois toutes les 2 secondes (delay(2000)).');
      return this.res;
    }
    this.dernier = vm.t;
    vm.t += 23000;
    if (!this.debut) {
      vm.diag('dht-sans-begin', 'erreur', 'capteur DHT lu sans dht.begin()', 'Sans dht.begin(), la bibliothèque ne sait pas mesurer les impulsions du capteur : toutes les lectures échouent et renvoient « nan ».', 'Ajoutez dht.begin(); dans setup().');
      this.res = false; return false;
    }
    const comp = vm.carte.trouver('dht', 'DATA', this.broche);
    if (!comp || !comp.alimente()) {
      vm.diag('dht-absent', 'erreur', `aucun capteur DHT ne répond sur la broche ${this.broche}`, 'La lecture échoue : la température et l\'humidité valent « nan ».', `Branchez DATA du DHT sur la broche ${this.broche}, VCC sur 5V et GND sur GND.`);
      this.res = false; return false;
    }
    if (comp.props.modele !== (this.type === 11 ? 'DHT11' : 'DHT22')) {
      vm.diag('dht-type', 'alerte', 'type de capteur DHT différent dans le code', `Le code indique DHT${this.type} mais le capteur branché est un ${comp.props.modele} : les valeurs lues sont fausses.`, `Écrivez DHT dht(broche, ${comp.props.modele});`);
    }
    const m = comp.mesure(vm.t, this.type);
    this.res = m.ok; this.T = m.T; this.H = m.H;
    return m.ok;
  }
  readTemperature(a) {
    const F = a && a.length && vrai(a[0]);
    if (!this.read([a && a.length > 1 ? a[1] : 0])) return NaN;
    return fr(F ? this.T * 1.8 + 32 : this.T);
  }
  readHumidity(a) { if (!this.read(a)) return NaN; return fr(this.H); }
  convertCtoF(a) { return fr(a[0] * 1.8 + 32); }
  convertFtoC(a) { return fr((a[0] - 32) * 0.55555); }
  computeHeatIndex(a) {
    let t = a[0]; const h = a[1]; const F = a.length > 2 ? vrai(a[2]) : true;
    if (!F) t = t * 1.8 + 32;
    let hi = 0.5 * (t + 61.0 + ((t - 68.0) * 1.2) + (h * 0.094));
    if (hi > 79) {
      hi = -42.379 + 2.04901523 * t + 10.14333127 * h - 0.22475541 * t * h - 0.00683783 * t * t - 0.05481717 * h * h + 0.00122874 * t * t * h + 0.00085282 * t * h * h - 0.00000199 * t * t * h * h;
      if (h < 13 && t >= 80 && t <= 112) hi -= ((13.0 - h) * 0.25) * Math.sqrt((17.0 - Math.abs(t - 95.0)) * 0.05882);
      else if (h > 85 && t >= 80 && t <= 87) hi += ((h - 85.0) * 0.1) * ((87.0 - t) * 0.2);
    }
    return fr(F ? hi : (hi - 32) * 0.55555);
  }
}

// ---- BMP180 / BMP085 ----
class Adafruit_BMP085 {
  constructor(vm) { this.vm = vm; this.ok = false; }
  dev() { return this.vm.carte.i2c(0x77); }
  begin() { this.vm.t += 5000; this.vm.carte.wireActif = true; this.ok = !!this.dev(); return this.ok; }
  absent() {
    this.vm.diag('bmp-absent', 'erreur', 'capteur BMP180 introuvable', this.ok ? 'Le capteur ne répond plus sur le bus I2C.' : 'bmp.begin() n\'a pas trouvé le capteur (ou n\'a pas été appelé) : les valeurs lues sont fausses.', 'Branchez SDA → A4, SCL → A5, VIN → 5V, GND → GND, et testez le résultat de bmp.begin().');
  }
  readTemperature() { this.vm.t += 5000; const d = this.dev(); if (!d || !this.ok) { this.absent(); return fr(-142.9); } return fr(d.mesureT(this.vm.t)); }
  readPressure() { this.vm.t += 26000; const d = this.dev(); if (!d || !this.ok) { this.absent(); return 74275; } return conv('long', Math.round(d.mesureP(this.vm.t))); }
  readRawTemperature() { return 27898; }
  readRawPressure() { return 23843; }
  readSealevelPressure(a) { const alt = a && a.length ? a[0] : 0; return conv('long', this.readPressure() / Math.pow(1.0 - alt / 44330, 5.255)); }
  readAltitude(a) { const ref = a && a.length ? a[0] : 101325; const p = this.readPressure(); return fr(44330 * (1.0 - Math.pow(p / ref, 0.1903))); }
}

// ---- RTClib ----
const JOURS_MOIS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
class DateTime {
  constructor(vm, a, n) {
    this.vm = vm;
    if (!a || a.length === 0) { this.fixerUnix(946684800); return; }
    if (a.length === 1 && a[0] instanceof DateTime) { Object.assign(this, a[0]); return; }
    if (a.length === 1) { this.fixerUnix(conv('ulong', a[0])); return; }
    if (n && n.length === 2 && (n[0].ty === 'cstr') && (n[1].ty === 'cstr')) {
      const md = /^(\w{3})\s+(\d+)\s+(\d{4})$/.exec(String(a[0]).trim()), mt = /^(\d+):(\d+):(\d+)$/.exec(String(a[1]).trim());
      const mois = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(md ? md[1] : '') + 1;
      this.a = md ? +md[3] : 2000; this.mo = mois || 1; this.j = md ? +md[2] : 1;
      this.h = mt ? +mt[1] : 0; this.mi = mt ? +mt[2] : 0; this.s = mt ? +mt[3] : 0;
      return;
    }
    let annee = conv('uint', a[0]); if (annee >= 2000) annee -= 2000;
    this.a = 2000 + annee; this.mo = conv('byte', a[1]); this.j = conv('byte', a[2] ?? 1);
    this.h = conv('byte', a[3] ?? 0); this.mi = conv('byte', a[4] ?? 0); this.s = conv('byte', a[5] ?? 0);
  }
  fixerUnix(u) {
    const d = new Date(u * 1000);
    this.a = d.getUTCFullYear(); this.mo = d.getUTCMonth() + 1; this.j = d.getUTCDate();
    this.h = d.getUTCHours(); this.mi = d.getUTCMinutes(); this.s = d.getUTCSeconds();
  }
  unix() { return Math.floor(Date.UTC(this.a, this.mo - 1, this.j, this.h, this.mi, this.s) / 1000); }
  year() { return this.a; } month() { return this.mo; } day() { return this.j; }
  hour() { return this.h; } minute() { return this.mi; } second() { return this.s; }
  twelveHour() { return this.h % 12 === 0 ? 12 : this.h % 12; } isPM() { return this.h >= 12 ? 1 : 0; }
  dayOfTheWeek() { return new Date(Date.UTC(this.a, this.mo - 1, this.j)).getUTCDay(); }
  unixtime() { return this.unix() >>> 0; }
  secondstime() { return (this.unix() - 946684800) >>> 0; }
}
DateTime.brut = (vm, champs) => { const d = new DateTime(vm, []); Object.assign(d, champs); return d; };

class RTC_DS3231 {
  constructor(vm) { this.vm = vm; }
  dev() { return this.vm.carte.i2c(0x68); }
  begin() { this.vm.carte.wireActif = true; this.vm.t += 1000; return !!this.dev(); }
  now() {
    this.vm.t += 900;
    const d = this.dev();
    if (!d) {
      this.vm.diag('rtc-absent', 'erreur', 'horloge DS3231 introuvable', 'Le module ne répond pas sur le bus I2C : les valeurs lues valent 165 (octets 0xFF), d\'où des dates du type 2165/165/165 45:165:85.', 'Branchez SDA → A4, SCL → A5, VCC → 5V, GND → GND.');
      return DateTime.brut(this.vm, { a: 2165, mo: 165, j: 165, h: 45, mi: 165, s: 85 });
    }
    const dt = new DateTime(this.vm, []); dt.fixerUnix(d.unixA(this.vm.t)); return dt;
  }
  adjust(a) { const d = this.dev(); if (d && a[0]) d.regler(a[0].unix(), this.vm.t); this.vm.t += 1000; }
  lostPower() { const d = this.dev(); return d ? d.osf : true; }
  isrunning() { return !!this.dev(); }
  getTemperature() { const d = this.dev(); return fr(d ? Math.round(d.temperature() * 4) / 4 : -9999); }
}
class RTC_DS1307 extends RTC_DS3231 {}

const Bibliotheques = { LiquidCrystal_I2C, Adafruit_LiquidCrystal, LiquidCrystal, Servo, HX711, DHT, Adafruit_BMP085, DateTime, RTC_DS3231, RTC_DS1307 };

return { VM, ErreurExec, conv, texteFloat, formatPrint, decoderUtf8, Bibliotheques };
})();

if (typeof module !== 'undefined') module.exports = Machine;
