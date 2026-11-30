'use strict';
/* =====================================================================
   Simulateur Arduino STI2D — langage.js
   Lecture du code Arduino (sous-ensemble du C++ utilisé au lycée) :
     1. lexer        : découpe le texte en jetons
     2. préprocesseur: #include, #define
     3. parseur      : construit l'arbre du programme
     4. analyse      : types (int 16 bits, float…), portées, vérifications
   Les erreurs imitent celles du compilateur Arduino, mais en français
   et avec une explication.
   ===================================================================== */
const Langage = (() => {

class ErreurCompil extends Error {
  constructor(message, ligne, aide) { super(message); this.ligne = ligne; this.aide = aide || ''; }
}

const OPS = ['<<=', '>>=', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=',
  '&=', '|=', '^=', '::', '+', '-', '*', '/', '%', '<', '>', '=', '!', '~', '&', '|', '^', '?', ':', ';', ',', '.',
  '(', ')', '[', ']', '{', '}'];

const versOctets = s => Array.from(new TextEncoder().encode(s), b => String.fromCharCode(b)).join('');

const MOTS_CLES = new Set(['if', 'else', 'while', 'for', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return',
  'sizeof', 'true', 'false', 'struct', 'class', 'enum', 'typedef', 'goto', 'new', 'delete', 'union']);

/* ---------------------------------------------------------------------
   1. LEXER
   --------------------------------------------------------------------- */
function lexer(src, ligneDepart = 1) {
  const jetons = [];
  let i = 0, ligne = ligneDepart, debutLigne = true;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { i++; ligne++; debutLigne = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const l0 = ligne; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') ligne++; i++; }
      if (i >= n) throw new ErreurCompil('commentaire « /* » jamais fermé par « */ »', l0);
      i += 2; continue;
    }
    if (c === '#' && debutLigne) {
      const l0 = ligne; let txt = ''; i++;
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\' && src[i + 1] === '\n') { i += 2; ligne++; continue; }
        if (src[i] === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; break; }
        if (src[i] === '/' && src[i + 1] === '*') {
          i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') ligne++; i++; }
          i += 2; txt += ' '; continue;
        }
        txt += src[i++];
      }
      jetons.push({ t: 'pp', v: txt.trim(), ligne: l0 });
      continue;
    }
    debutLigne = false;

    // Nombres
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const m = /^(0[xX][0-9a-fA-F]+)([uUlL]*)|^(0[bB][01]+)([uUlL]*)|^((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([uUlLfF]*)/.exec(src.slice(i, i + 80));
      let v, flottant = false, suf;
      if (m[1]) { v = parseInt(m[1].slice(2), 16); suf = m[2]; }
      else if (m[3]) { v = parseInt(m[3].slice(2), 2); suf = m[4]; }
      else {
        const corps = m[5]; suf = m[6];
        if (/[.eE]/.test(corps) || /[fF]/.test(suf)) { v = parseFloat(corps); flottant = true; }
        else if (/^0\d/.test(corps)) {
          if (/[89]/.test(corps)) throw new ErreurCompil(`chiffre invalide dans la constante octale « ${corps} »`, ligne,
            'Un nombre qui commence par 0 est écrit en base 8 (octal) : écrivez 8 au lieu de 08.');
          v = parseInt(corps, 8);
        } else v = parseInt(corps, 10);
      }
      if (/[a-zA-Z_]/.test(src[i + m[0].length] || '')) {
        throw new ErreurCompil(`suffixe invalide sur le nombre « ${src.slice(i, i + m[0].length + 1)}… »`, ligne);
      }
      jetons.push({ t: 'num', v, flottant, suf: (suf || '').toUpperCase(), brut: m[0], ligne });
      i += m[0].length; continue;
    }
    // Identifiants
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_]\w*/.exec(src.slice(i, i + 200));
      jetons.push({ t: 'id', v: m[0], ligne }); i += m[0].length; continue;
    }
    // Chaînes
    if (c === '"' || c === "'") {
      const l0 = ligne, fin = c; let s = ''; i++;
      for (;;) {
        if (i >= n || src[i] === '\n') {
          throw new ErreurCompil(fin === '"' ? 'chaîne de caractères non terminée : il manque le guillemet " de fin'
            : "caractère non terminé : il manque l'apostrophe ' de fin", l0);
        }
        const ch = src[i];
        if (ch === fin) { i++; break; }
        if (ch === '\\') {
          const e = src[i + 1]; i += 2;
          const esc = { n: '\n', t: '\t', r: '\r', 0: '\0', '\\': '\\', '"': '"', "'": "'", a: '\x07', b: '\b', f: '\f', v: '\v' };
          if (e === 'x') {
            const h = /^[0-9a-fA-F]{1,2}/.exec(src.slice(i, i + 2));
            if (!h) throw new ErreurCompil('séquence \\x sans chiffre hexadécimal', ligne);
            s += String.fromCharCode(parseInt(h[0], 16)); i += h[0].length;
          } else if (e in esc) s += esc[e];
          else s += e;
          continue;
        }
        const cp = src.codePointAt(i); const chs = String.fromCodePoint(cp);
        s += versOctets(chs); i += chs.length;
      }
      if (fin === '"') jetons.push({ t: 'str', v: s, ligne: l0 });
      else {
        if (s.length === 0) throw new ErreurCompil("caractère vide ''", l0);
        jetons.push({ t: 'chr', v: s.charCodeAt(s.length - 1), multi: s.length > 1, texte: s, ligne: l0 });
      }
      continue;
    }
    // Opérateurs
    let op = null;
    for (const o of OPS) if (src.startsWith(o, i)) { op = o; break; }
    if (op) { jetons.push({ t: 'op', v: op, ligne }); i += op.length; continue; }
    // Caractères refusés (souvent issus d'un copier-coller)
    if ('“”«»„'.includes(c)) throw new ErreurCompil(`caractère « ${c} » inattendu (guillemet typographique)`, ligne,
      'Il vient souvent d\'un copier-coller depuis un PDF, un site ou une image : remplacez-le par un guillemet droit ".');
    if ('‘’´`'.includes(c)) throw new ErreurCompil(`caractère « ${c} » inattendu (apostrophe typographique)`, ligne,
      "Remplacez-la par une apostrophe droite '.");
    if ('\u00a0\u200b\ufeff\u2009\u202f'.includes(c)) throw new ErreurCompil('caractère invisible (espace insécable) dans le code', ligne,
      'Il vient d\'un copier-coller : effacez l\'espace autour de cet endroit et retapez-le. Le vrai compilateur affiche « stray \'\\302\' in program ».');
    if ('–—−'.includes(c)) throw new ErreurCompil(`caractère « ${c} » inattendu (tiret long)`, ligne, 'Remplacez-le par le signe moins - du clavier.');
    if ('×'.includes(c)) throw new ErreurCompil('caractère « × » inattendu', ligne, 'La multiplication s\'écrit avec * .');
    throw new ErreurCompil(`caractère « ${c} » inattendu dans le programme`, ligne,
      'En dehors des chaînes "..." et des commentaires, le C++ n\'accepte pas les lettres accentuées ni les symboles spéciaux.');
  }
  jetons.push({ t: 'fin', v: 'fin du fichier', ligne });
  return jetons;
}

/* ---------------------------------------------------------------------
   2. PRÉPROCESSEUR
   --------------------------------------------------------------------- */
const BIBLIOTHEQUES = {
  'Arduino': 'cœur Arduino', 'Wire': 'bus I2C', 'SPI': 'bus SPI', 'LiquidCrystal': 'écran LCD parallèle',
  'LiquidCrystal_I2C': 'écran LCD I2C (module PCF8574)', 'Adafruit_LiquidCrystal': 'écran LCD I2C Adafruit (Tinkercad)',
  'Servo': 'servomoteur', 'HX711': 'amplificateur de pesage HX711', 'DHT': 'capteur DHT11 / DHT22',
  'DHT_U': 'capteur DHT (unifié)', 'Adafruit_Sensor': 'base des capteurs Adafruit', 'Adafruit_BMP085': 'capteur BMP180 / BMP085',
  'RTClib': 'horloge temps réel DS3231 / DS1307', 'math': 'fonctions mathématiques', 'avr/pgmspace': 'mémoire flash',
  'stdio': 'C standard', 'stdlib': 'C standard', 'string': 'C standard'
};
// Bibliothèques qui incluent elles-mêmes Wire.h
const INCLUENT_WIRE = ['Wire', 'LiquidCrystal_I2C', 'Adafruit_LiquidCrystal', 'RTClib', 'Adafruit_BMP085'];

function pretraiter(jetons, diags) {
  const includes = new Map();
  const macros = new Map();
  const res = [];
  const developper = (tok, pile) => {
    if (tok.t === 'id' && macros.has(tok.v) && !pile.includes(tok.v)) {
      const def = macros.get(tok.v);
      for (const m of def.corps) developper({ ...m, ligne: tok.ligne, macro: tok.v, macroLigne: def.ligne }, [...pile, tok.v]);
    } else res.push(tok);
  };
  for (const j of jetons) {
    if (j.t !== 'pp') { developper(j, []); continue; }
    const m = /^(\w+)\s*([\s\S]*)$/.exec(j.v);
    if (!m) throw new ErreurCompil('directive de préprocesseur invalide', j.ligne);
    const dir = m[1], reste = m[2];
    if (dir === 'include') {
      const mm = /^[<"]\s*([\w/.]+?)\s*[>"]$/.exec(reste.trim());
      if (!mm) throw new ErreurCompil('#include attend un nom entre < > ou " "', j.ligne);
      const nom = mm[1].replace(/\.h$/, '');
      if (!(nom in BIBLIOTHEQUES)) {
        throw new ErreurCompil(`${mm[1]} : bibliothèque introuvable (No such file or directory)`, j.ligne,
          'Bibliothèques disponibles dans le simulateur : ' + Object.keys(BIBLIOTHEQUES).filter(b => !/\//.test(b) && !['stdio', 'stdlib', 'string', 'math', 'Arduino', 'DHT_U'].includes(b)).map(b => b + '.h').join(', ') + '.');
      }
      includes.set(nom, j.ligne);
    } else if (dir === 'define') {
      const md = /^([A-Za-z_]\w*)(\()?([\s\S]*)$/.exec(reste);
      if (!md) throw new ErreurCompil('#define attend un nom', j.ligne);
      if (md[2]) throw new ErreurCompil(`la macro « ${md[1]}(…) » avec paramètres n'est pas prise en charge par le simulateur`, j.ligne,
        'Remplacez-la par une fonction.');
      const corps = lexer(md[3], j.ligne); corps.pop();
      macros.set(md[1], { corps, ligne: j.ligne });
      if (corps.length && corps[corps.length - 1].v === ';') {
        diags.push({ niv: 'alerte', ligne: j.ligne, code: 'define-pv', titre: `#define ${md[1]} se termine par « ; »`,
          texte: 'Un #define recopie tout le texte, point-virgule compris, partout où le nom est utilisé. Cela provoque des erreurs bizarres.',
          solution: `Écrivez : #define ${md[1]} ${md[3].trim().replace(/;$/, '')}` });
      }
    } else if (dir === 'undef') { macros.delete(reste.trim()); }
    else if (['ifndef', 'ifdef', 'endif', 'pragma', 'if', 'else', 'elif', 'error', 'warning', 'line'].includes(dir)) {
      diags.push({ niv: 'info', ligne: j.ligne, code: 'pp-ignore', titre: `#${dir} ignoré par le simulateur`, texte: 'Cette directive est ignorée (le code est lu en entier).' });
    } else throw new ErreurCompil(`directive #${dir} inconnue`, j.ligne);
  }
  return { jetons: res, includes, macros };
}

/* ---------------------------------------------------------------------
   Types et bibliothèques connus (signatures)
   --------------------------------------------------------------------- */
const MOTS_TYPE = new Set(['int', 'short', 'long', 'unsigned', 'signed', 'char', 'float', 'double', 'bool', 'boolean', 'byte',
  'word', 'void', 'String', 'size_t', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t', 'uint64_t', 'int64_t']);
const QUALIFS = new Set(['const', 'static', 'volatile', 'extern', 'inline', 'register', 'constexpr', 'PROGMEM', 'unsigned_']);
const TYPES_NORM = {
  'int': 'int', 'short': 'int', 'short int': 'int', 'signed': 'int', 'signed int': 'int', 'int16_t': 'int', 'signed short': 'int',
  'unsigned': 'uint', 'unsigned int': 'uint', 'word': 'uint', 'uint16_t': 'uint', 'unsigned short': 'uint', 'size_t': 'uint', 'unsigned short int': 'uint',
  'long': 'long', 'long int': 'long', 'signed long': 'long', 'int32_t': 'long', 'long long': 'long', 'int64_t': 'long', 'long long int': 'long',
  'unsigned long': 'ulong', 'unsigned long int': 'ulong', 'uint32_t': 'ulong', 'unsigned long long': 'ulong', 'uint64_t': 'ulong',
  'char': 'char', 'signed char': 'char', 'int8_t': 'char',
  'byte': 'byte', 'uint8_t': 'byte', 'unsigned char': 'byte',
  'bool': 'bool', 'boolean': 'bool',
  'float': 'float', 'double': 'float', 'long double': 'float',
  'void': 'void', 'String': 'String'
};
const NOM_TYPE = { int: 'int', uint: 'unsigned int', long: 'long', ulong: 'unsigned long', char: 'char', byte: 'byte', bool: 'bool',
  float: 'float', void: 'void', String: 'String', cstr: 'const char*', tab: 'tableau' };
const nomType = t => NOM_TYPE[t] || t;
const TAILLE = { int: 2, uint: 2, long: 4, ulong: 4, char: 1, byte: 1, bool: 1, float: 4, String: 6, cstr: 2 };

// P = méthode print/println (renvoie le nombre d'octets écrits)
const M_LCD = { clear: 'void', home: 'void', setCursor: ['void', 2, 2], print: 'P', println: 'P', write: ['uint', 1, 1],
  display: 'void', noDisplay: 'void', cursor: 'void', noCursor: 'void', blink: 'void', noBlink: 'void',
  scrollDisplayLeft: 'void', scrollDisplayRight: 'void', leftToRight: 'void', rightToLeft: 'void', autoscroll: 'void',
  noAutoscroll: 'void', createChar: ['void', 2, 2] };
const CLASSES = {
  LiquidCrystal_I2C: { hdr: 'LiquidCrystal_I2C', ctor: [3, 3], lcd: true,
    m: { ...M_LCD, init: 'void', begin: ['void', 0, 3], backlight: 'void', noBacklight: 'void', setBacklight: ['void', 1, 1] } },
  LiquidCrystal: { hdr: 'LiquidCrystal', ctor: [6, 11], lcd: true, m: { ...M_LCD, begin: ['void', 2, 3] } },
  Adafruit_LiquidCrystal: { hdr: 'Adafruit_LiquidCrystal', ctor: [1, 1], lcd: true,
    m: { ...M_LCD, begin: ['bool', 2, 3], setBacklight: ['void', 1, 1] } },
  Servo: { hdr: 'Servo', ctor: [0, 0], m: { attach: ['byte', 1, 3], write: ['void', 1, 1], writeMicroseconds: ['void', 1, 1],
    read: 'int', readMicroseconds: 'int', attached: 'bool', detach: 'void' } },
  HX711: { hdr: 'HX711', ctor: [0, 0], m: { begin: ['void', 2, 3], is_ready: 'bool', wait_ready: ['void', 0, 1], set_gain: ['void', 0, 1],
    read: 'long', read_average: ['long', 0, 1], get_value: ['float', 0, 1], get_units: ['float', 0, 1], tare: ['void', 0, 1],
    set_scale: ['void', 0, 1], get_scale: 'float', set_offset: ['void', 1, 1], get_offset: 'long', power_down: 'void', power_up: 'void' } },
  DHT: { hdr: 'DHT', ctor: [2, 3], m: { begin: ['void', 0, 1], readTemperature: ['float', 0, 2], readHumidity: ['float', 0, 1],
    computeHeatIndex: ['float', 2, 3], convertCtoF: ['float', 1, 1], convertFtoC: ['float', 1, 1], read: ['bool', 0, 1] } },
  Adafruit_BMP085: { hdr: 'Adafruit_BMP085', ctor: [0, 0], m: { begin: ['bool', 0, 2], readTemperature: 'float', readPressure: 'long',
    readSealevelPressure: ['long', 0, 1], readAltitude: ['float', 0, 1], readRawTemperature: 'uint', readRawPressure: 'ulong' } },
  RTC_DS3231: { hdr: 'RTClib', ctor: [0, 0], m: { begin: ['bool', 0, 1], now: 'DateTime', adjust: ['void', 1, 1], lostPower: 'bool',
    isrunning: 'bool', getTemperature: 'float' } },
  RTC_DS1307: { hdr: 'RTClib', ctor: [0, 0], m: { begin: ['bool', 0, 1], now: 'DateTime', adjust: ['void', 1, 1], isrunning: 'bool' } },
  DateTime: { hdr: 'RTClib', ctor: [0, 7], m: { year: 'uint', month: 'byte', day: 'byte', hour: 'byte', minute: 'byte', second: 'byte',
    dayOfTheWeek: 'byte', unixtime: 'ulong', secondstime: 'ulong', twelveHour: 'byte', isPM: 'byte' } },
  HardwareSerial: { interne: true, m: { begin: ['void', 1, 2], end: 'void', print: 'P', println: 'P', write: ['uint', 1, 2],
    available: 'int', read: 'int', peek: 'int', flush: 'void', readString: 'String', readStringUntil: ['String', 1, 1],
    parseInt: 'long', parseFloat: 'float', setTimeout: ['void', 1, 1], availableForWrite: 'int' } },
  TwoWire: { interne: true, m: { begin: ['void', 0, 1], beginTransmission: ['void', 1, 1], endTransmission: ['byte', 0, 1],
    write: ['uint', 1, 2], requestFrom: ['byte', 2, 3], read: 'int', available: 'int', setClock: ['void', 1, 1], end: 'void' } },
};
const M_STRING = { length: 'uint', toInt: 'long', toFloat: 'float', toDouble: 'float', indexOf: ['int', 1, 2], lastIndexOf: ['int', 1, 2],
  substring: ['String', 1, 2], charAt: ['char', 1, 1], equals: ['bool', 1, 1], equalsIgnoreCase: ['bool', 1, 1],
  startsWith: ['bool', 1, 2], endsWith: ['bool', 1, 1], concat: ['bool', 1, 1], trim: 'void', toUpperCase: 'void',
  toLowerCase: 'void', replace: ['void', 2, 2], c_str: 'cstr', remove: ['void', 1, 2], setCharAt: ['void', 2, 2],
  compareTo: ['int', 1, 1], isEmpty: 'bool' };

const FONCTIONS = {
  pinMode: ['void', 2, 2], digitalWrite: ['void', 2, 2], digitalRead: ['int', 1, 1], analogRead: ['int', 1, 1],
  analogWrite: ['void', 2, 2], analogReference: ['void', 1, 1], delay: ['void', 1, 1], delayMicroseconds: ['void', 1, 1],
  millis: ['ulong', 0, 0], micros: ['ulong', 0, 0], pulseIn: ['ulong', 2, 3], pulseInLong: ['ulong', 2, 3],
  tone: ['void', 2, 3], noTone: ['void', 1, 1], map: ['long', 5, 5], constrain: ['auto', 3, 3], min: ['auto', 2, 2],
  max: ['auto', 2, 2], abs: ['auto', 1, 1], sq: ['auto', 1, 1], sqrt: ['float', 1, 1], pow: ['float', 2, 2],
  sin: ['float', 1, 1], cos: ['float', 1, 1], tan: ['float', 1, 1], asin: ['float', 1, 1], acos: ['float', 1, 1],
  atan: ['float', 1, 1], atan2: ['float', 2, 2], log: ['float', 1, 1], log10: ['float', 1, 1], exp: ['float', 1, 1],
  floor: ['float', 1, 1], ceil: ['float', 1, 1], fabs: ['float', 1, 1], round: ['long', 1, 1], fmod: ['float', 2, 2],
  random: ['long', 1, 2], randomSeed: ['void', 1, 1], isnan: ['bool', 1, 1], isinf: ['bool', 1, 1], F: ['cstr', 1, 1],
  bitRead: ['int', 2, 2], bitSet: ['void', 2, 2], bitClear: ['void', 2, 2], bitWrite: ['void', 3, 3], bit: ['ulong', 1, 1],
  highByte: ['byte', 1, 1], lowByte: ['byte', 1, 1], attachInterrupt: ['void', 3, 3], detachInterrupt: ['void', 1, 1],
  digitalPinToInterrupt: ['int', 1, 1], interrupts: ['void', 0, 0], noInterrupts: ['void', 0, 0],
  sprintf: ['int', 2, 20], snprintf: ['int', 3, 20], dtostrf: ['cstr', 4, 4], strlen: ['uint', 1, 1], strcmp: ['int', 2, 2],
  strcpy: ['cstr', 2, 2], strcat: ['cstr', 2, 2], atoi: ['int', 1, 1], atol: ['long', 1, 1], atof: ['float', 1, 1],
  yield: ['void', 0, 0]
};

const CONSTANTES = {
  HIGH: ['int', 1], LOW: ['int', 0], INPUT: ['int', 0], OUTPUT: ['int', 1], INPUT_PULLUP: ['int', 2],
  LED_BUILTIN: ['byte', 13], A0: ['byte', 14], A1: ['byte', 15], A2: ['byte', 16], A3: ['byte', 17], A4: ['byte', 18], A5: ['byte', 19],
  SDA: ['byte', 18], SCL: ['byte', 19], SS: ['byte', 10], MOSI: ['byte', 11], MISO: ['byte', 12], SCK: ['byte', 13],
  true: ['bool', true], false: ['bool', false], PI: ['float', 3.1415926535897932], HALF_PI: ['float', 1.5707963267948966],
  TWO_PI: ['float', 6.283185307179586], DEG_TO_RAD: ['float', 0.017453292519943295], RAD_TO_DEG: ['float', 57.29577951308232],
  HEX: ['int', 16], DEC: ['int', 10], BIN: ['int', 2], OCT: ['int', 8], CHANGE: ['int', 1], FALLING: ['int', 2], RISING: ['int', 3],
  LSBFIRST: ['int', 0], MSBFIRST: ['int', 1], DEFAULT: ['int', 1], INTERNAL: ['int', 3], EXTERNAL: ['int', 0],
  DHT11: ['int', 11], DHT22: ['int', 22], DHT21: ['int', 21], AM2301: ['int', 21], NULL: ['int', 0], NOT_AN_INTERRUPT: ['int', -1],
  BMP085_ULTRALOWPOWER: ['int', 0], BMP085_STANDARD: ['int', 1], BMP085_HIGHRES: ['int', 2], BMP085_ULTRAHIGHRES: ['int', 3],
  HX711_GAIN_128: ['int', 128]
};
// Noms réservés par le cœur Arduino : les redéclarer ne compile pas sur une vraie carte
const RESERVES_BROCHES = new Set(['SS', 'MOSI', 'MISO', 'SCK', 'SDA', 'SCL', 'LED_BUILTIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
const RESERVES_MACROS = new Set(['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'PI', 'HEX', 'DEC', 'BIN', 'OCT', 'CHANGE',
  'FALLING', 'RISING', 'DEFAULT', 'HALF_PI', 'TWO_PI']);

const ENTIERS = new Set(['int', 'uint', 'long', 'ulong', 'char', 'byte', 'bool']);
const NUMERIQUES = new Set([...ENTIERS, 'float']);
const promu = t => (t === 'char' || t === 'byte' || t === 'bool') ? 'int' : t;
function commun(a, b) {
  a = promu(a); b = promu(b);
  if (a === 'float' || b === 'float') return 'float';
  if (a === 'ulong' || b === 'ulong') return 'ulong';
  if (a === 'long' || b === 'long') return 'long';
  if (a === 'uint' || b === 'uint') return 'uint';
  return 'int';
}

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function suggestion(nom, candidats) {
  let best = null, bd = 99;
  for (const c of candidats) {
    if (c.toLowerCase() === nom.toLowerCase()) return c;
    const dd = distance(nom.toLowerCase(), c.toLowerCase());
    if (dd < bd) { bd = dd; best = c; }
  }
  return bd <= Math.max(1, Math.floor(nom.length / 4)) ? best : null;
}

/* ---------------------------------------------------------------------
   3. PARSEUR
   --------------------------------------------------------------------- */
const aff = t => t.t === 'fin' ? 'la fin du fichier' : t.t === 'str' ? '"' + t.v + '"' : String(t.brut || t.v);
const PRIORITE = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7,
  '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
const AFFECT = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);

class Parseur {
  constructor(jetons, classes) { this.j = jetons; this.i = 0; this.classes = classes; this.enums = new Map(); }
  get cur() { return this.j[this.i]; }
  peek(k = 0) { return this.j[Math.min(this.i + k, this.j.length - 1)]; }
  est(v, k = 0) { const t = this.peek(k); return (t.t === 'op' || t.t === 'id') && t.v === v; }
  suivant() { const t = this.j[this.i]; if (this.i < this.j.length - 1) this.i++; return t; }
  accepte(v) { if (this.est(v)) { this.i++; return true; } return false; }
  infoMacro(t) { return t.macro ? ` (ce texte vient du #define ${t.macro} de la ligne ${t.macroLigne})` : ''; }
  attend(v) {
    if (this.est(v)) return this.suivant();
    const t = this.cur, prev = this.j[this.i - 1];
    if (v === ';') {
      throw new ErreurCompil('point-virgule « ; » manquant à la fin de l\'instruction', prev ? prev.ligne : t.ligne,
        `Le compilateur attendait « ; » avant « ${aff(t)} »${this.infoMacro(t)}. Chaque instruction se termine par un point-virgule.`);
    }
    if (v === ')' || v === ']' || v === '}') {
      throw new ErreurCompil(`« ${v} » attendu avant « ${aff(t)} »`, t.ligne,
        `Vérifiez que chaque parenthèse / crochet / accolade ouvert est bien refermé${this.infoMacro(t)}.`);
    }
    throw new ErreurCompil(`« ${v} » attendu avant « ${aff(t)} »`, t.ligne, this.infoMacro(t).trim());
  }
  ident(quoi = 'un nom') {
    const t = this.cur;
    if (t.t !== 'id' || MOTS_CLES.has(t.v)) throw new ErreurCompil(`${quoi} attendu avant « ${aff(t)} »`, t.ligne, this.infoMacro(t).trim());
    this.suivant(); return t;
  }
  estMotType(t) { return t.t === 'id' && (MOTS_TYPE.has(t.v) || this.classes.has(t.v) || this.enums.has(t.v)); }

  // Une déclaration commence-t-elle ici ?
  debutDecl() {
    let k = 0;
    while (this.peek(k).t === 'id' && QUALIFS.has(this.peek(k).v)) k++;
    if (this.est('enum', k)) { k++; }
    const t = this.peek(k);
    if (!this.estMotType(t)) return false;
    k++;
    while (this.peek(k).t === 'id' && MOTS_TYPE.has(this.peek(k).v) && MOTS_TYPE.has(t.v)) k++;
    while (this.est('const', k)) k++;
    while (this.est('*', k) || this.est('&', k)) k++;
    const n = this.peek(k);
    return n.t === 'id' && !MOTS_CLES.has(n.v);
  }

  type() {
    const ligne = this.cur.ligne;
    let estConst = false, estStatic = false;
    while (this.cur.t === 'id' && QUALIFS.has(this.cur.v)) { if (this.cur.v === 'const' || this.cur.v === 'constexpr') estConst = true; if (this.cur.v === 'static') estStatic = true; this.suivant(); }
    if (this.accepte('enum')) { /* enum Nom var */ }
    const mots = [];
    if (this.cur.t === 'id' && MOTS_TYPE.has(this.cur.v)) {
      while (this.cur.t === 'id' && MOTS_TYPE.has(this.cur.v)) {
        mots.push(this.suivant().v);
        if (mots[mots.length - 1] === 'String' || mots[mots.length - 1] === 'void') break;
      }
    } else if (this.cur.t === 'id' && (this.classes.has(this.cur.v) || this.enums.has(this.cur.v))) {
      mots.push(this.suivant().v);
    } else throw new ErreurCompil(`type attendu avant « ${aff(this.cur)} »`, this.cur.ligne);
    while (this.accepte('const')) estConst = true;
    let ptr = false, ref = false;
    while (this.accepte('*')) ptr = true;
    if (this.accepte('&')) ref = true;
    const brut = mots.join(' ');
    let base = TYPES_NORM[brut] || (this.enums.has(brut) ? 'int' : brut);
    if (!TYPES_NORM[brut] && !this.classes.has(brut) && !this.enums.has(brut)) throw new ErreurCompil(`type « ${brut} » inconnu`, ligne);
    if (ptr) {
      if (base === 'char' || base === 'byte') base = 'cstr';
      else throw new ErreurCompil(`les pointeurs (« ${brut}* ») ne sont pas pris en charge par le simulateur`, ligne,
        'Seul le type char* (texte) est accepté. Utilisez des tableaux ou des variables globales.');
    }
    return { base, brut, estConst, estStatic, ref, ligne };
  }

  programme() {
    const prog = { globales: [], fonctions: new Map(), protos: new Map(), enums: [] };
    while (this.cur.t !== 'fin') {
      if (this.accepte(';')) continue;
      if (this.est('enum') && (this.peek(1).t === 'id' && this.est('{', 2) || this.est('{', 1))) { prog.globales.push(this.enumDef()); continue; }
      if (this.est('struct') || this.est('class') || this.est('typedef') || this.est('union')) {
        throw new ErreurCompil(`« ${this.cur.v} » n'est pas pris en charge par le simulateur`, this.cur.ligne,
          'Utilisez des variables ou des tableaux séparés.');
      }
      if (!this.debutDecl()) {
        const t = this.cur;
        if (t.t === 'id' && this.est('(', 1)) {
          throw new ErreurCompil(`instruction « ${t.v}(…) » placée en dehors d'une fonction`, t.ligne,
            'Toutes les instructions doivent être à l\'intérieur de setup() ou de loop() (entre leurs accolades { }). Vérifiez aussi qu\'une accolade } n\'a pas fermé loop() trop tôt.');
        }
        if (t.v === '}') throw new ErreurCompil('accolade « } » en trop', t.ligne, 'Une accolade fermante ne correspond à aucune accolade ouvrante.');
        if (t.t === 'id' && !MOTS_CLES.has(t.v) && this.peek(1).t === 'id') {
          const s = suggestion(t.v, [...MOTS_TYPE, ...this.classes]);
          throw new ErreurCompil(`« ${t.v} » ne nomme pas un type`, t.ligne,
            s ? `Vouliez-vous dire « ${s} » ? (attention aux majuscules)` : 'Ce type est inconnu : vérifiez l\'orthographe ou il manque un #include.');
        }
        throw new ErreurCompil(`déclaration attendue avant « ${aff(t)} »`, t.ligne, this.infoMacro(t).trim());
      }
      const ligne = this.cur.ligne;
      const type = this.type();
      const nomTok = this.ident('nom de variable ou de fonction');
      if (this.est('(') && !this.classes.has(type.base)) {
        const params = this.params();
        if (this.accepte(';')) { prog.protos.set(nomTok.v, { ret: type, params, ligne }); continue; }
        if (!this.est('{')) throw new ErreurCompil(`« { » attendu après « ${nomTok.v}(…) »`, this.cur.ligne,
          'Une fonction s\'écrit : void nom() { … }. Ne mettez pas de « ; » juste après la parenthèse.');
        const corps = this.bloc();
        if (prog.fonctions.has(nomTok.v)) throw new ErreurCompil(`redéfinition de « ${nomTok.v}() »`, ligne,
          `La fonction ${nomTok.v}() existe déjà (ligne ${prog.fonctions.get(nomTok.v).ligne}). Il ne peut y avoir qu'un seul ${nomTok.v}().`);
        prog.fonctions.set(nomTok.v, { nom: nomTok.v, ret: type, params, corps, ligne, fin: this.j[this.i - 1].ligne });
      } else {
        prog.globales.push(this.declReste(type, nomTok, ligne));
      }
    }
    return prog;
  }

  enumDef() {
    const ligne = this.cur.ligne; this.suivant();
    let nom = null;
    if (this.cur.t === 'id') nom = this.suivant().v;
    this.attend('{');
    const valeurs = []; let v = 0;
    while (!this.est('}')) {
      const id = this.ident('nom de constante');
      let expr = null;
      if (this.accepte('=')) expr = this.ternaire();
      valeurs.push({ nom: id.v, expr, ligne: id.ligne });
      if (!this.accepte(',')) break;
    }
    this.attend('}');
    if (nom) this.enums.set(nom, true);
    const decl = { k: 'enum', nom, valeurs, ligne };
    if (this.cur.t === 'id') { // enum X {...} var;
      const varTok = this.suivant();
      decl.variable = this.declReste({ base: 'int', brut: nom || 'enum', ligne }, varTok, ligne);
      return decl;
    }
    this.attend(';');
    return decl;
  }

  params() {
    this.attend('(');
    const ps = [];
    if (this.accepte(')')) return ps;
    if (this.est('void') && this.est(')', 1)) { this.suivant(); this.suivant(); return ps; }
    for (;;) {
      const type = this.type();
      const nom = this.ident('nom de paramètre');
      const p = { nom: nom.v, type, dims: [], ligne: nom.ligne };
      while (this.accepte('[')) { p.dims.push(this.est(']') ? null : this.ternaire()); this.attend(']'); }
      if (this.accepte('=')) p.defaut = this.ternaire();
      ps.push(p);
      if (this.accepte(')')) break;
      this.attend(',');
    }
    return ps;
  }

  declReste(type, nomTok, ligne) {
    const vars = [];
    let tok = nomTok;
    for (;;) {
      const v = { nom: tok.v, type, dims: [], init: null, ctor: null, ligne: tok.ligne };
      while (this.accepte('[')) { v.dims.push(this.est(']') ? null : this.ternaire()); this.attend(']'); }
      if (this.accepte('=')) v.init = this.est('{') ? this.listeInit() : this.affectation();
      else if (this.est('{')) v.init = this.listeInit();
      else if (this.est('(')) {
        if (this.classes.has(type.base)) v.ctor = this.args();
        else { this.suivant(); v.init = this.affectation(); this.attend(')'); }
      }
      vars.push(v);
      if (this.accepte(',')) { while (this.accepte('*')); tok = this.ident('nom de variable'); continue; }
      this.attend(';');
      break;
    }
    return { k: 'decl', vars, ligne };
  }

  listeInit() {
    const ligne = this.attend('{').ligne;
    const elems = [];
    while (!this.est('}')) {
      elems.push(this.est('{') ? this.listeInit() : this.affectation());
      if (!this.accepte(',')) break;
    }
    this.attend('}');
    return { k: 'liste', elems, ligne };
  }

  bloc() {
    const ouv = this.attend('{');
    const corps = [];
    while (!this.est('}')) {
      if (this.cur.t === 'fin') throw new ErreurCompil('accolade « } » manquante', ouv.ligne,
        `L'accolade { ouverte ligne ${ouv.ligne} n'est jamais refermée.`);
      corps.push(this.instr());
    }
    this.suivant();
    return { k: 'bloc', corps, ligne: ouv.ligne };
  }

  instr() {
    const t = this.cur, ligne = t.ligne;
    if (t.t === 'op' && t.v === '{') return this.bloc();
    if (t.t === 'op' && t.v === ';') { this.suivant(); return { k: 'vide', ligne }; }
    if (t.t === 'id') {
      switch (t.v) {
        case 'if': {
          this.suivant(); this.attend('('); const c = this.expr(); this.attend(')');
          const a = this.instr(); let b = null;
          if (this.accepte('else')) b = this.instr();
          return { k: 'si', c, a, b, ligne };
        }
        case 'while': {
          this.suivant(); this.attend('('); const c = this.expr(); this.attend(')');
          if (this.est(';')) { this.suivant(); return { k: 'tantque', c, corps: { k: 'vide', ligne }, ligne, vide: true }; }
          return { k: 'tantque', c, corps: this.instr(), ligne };
        }
        case 'do': {
          this.suivant(); const corps = this.instr();
          if (!this.accepte('while')) throw new ErreurCompil('« while » attendu après le bloc « do »', this.cur.ligne);
          this.attend('('); const c = this.expr(); this.attend(')'); this.attend(';');
          return { k: 'faire', c, corps, ligne };
        }
        case 'for': {
          this.suivant(); this.attend('(');
          let init = null;
          if (!this.accepte(';')) {
            if (this.debutDecl()) { const ty = this.type(); const id = this.ident(); init = this.declReste(ty, id, ligne); }
            else { init = { k: 'expr', e: this.expr(), ligne }; this.attend(';'); }
          }
          const c = this.est(';') ? null : this.expr(); this.attend(';');
          const maj = [];
          if (!this.est(')')) { do { maj.push(this.affectation()); } while (this.accepte(',')); }
          this.attend(')');
          return { k: 'pour', init, c, maj, corps: this.instr(), ligne };
        }
        case 'switch': {
          this.suivant(); this.attend('('); const d = this.expr(); this.attend(')');
          this.attend('{');
          const cas = [];
          while (!this.est('}')) {
            if (this.cur.t === 'fin') throw new ErreurCompil('accolade « } » du switch manquante', ligne);
            if (this.accepte('case')) { const v = this.ternaire(); this.attend(':'); cas.push({ test: v, corps: [], ligne: v.ligne }); }
            else if (this.accepte('default')) { this.attend(':'); cas.push({ test: null, corps: [], ligne: this.cur.ligne }); }
            else {
              if (!cas.length) throw new ErreurCompil('instruction avant le premier « case » du switch', this.cur.ligne);
              cas[cas.length - 1].corps.push(this.instr());
            }
          }
          this.suivant();
          return { k: 'selon', d, cas, ligne };
        }
        case 'break': this.suivant(); this.attend(';'); return { k: 'break', ligne };
        case 'continue': this.suivant(); this.attend(';'); return { k: 'continue', ligne };
        case 'return': {
          this.suivant();
          const e = this.est(';') ? null : this.expr();
          this.attend(';');
          return { k: 'retour', e, ligne };
        }
        case 'else': throw new ErreurCompil('« else » sans « if » correspondant', ligne,
          'Vérifiez les accolades autour du if, et qu\'il n\'y a pas de « ; » juste après if (…).');
        case 'case': case 'default': throw new ErreurCompil(`« ${t.v} » en dehors d'un switch`, ligne);
        case 'goto': throw new ErreurCompil('« goto » n\'est pas pris en charge', ligne);
        case 'enum': return this.enumDef();
      }
    }
    if (this.debutDecl()) {
      const type = this.type(); const nom = this.ident('nom de variable');
      if (this.est('(') && !this.classes.has(type.base) && this.peek(1).t !== 'num' && this.peek(1).t !== 'id') {
        throw new ErreurCompil(`définition de fonction « ${nom.v}() » à l'intérieur d'une autre fonction`, ligne,
          'Il manque probablement une accolade } pour fermer la fonction précédente.');
      }
      return this.declReste(type, nom, ligne);
    }
    const e = this.expr();
    this.attend(';');
    return { k: 'expr', e, ligne };
  }

  expr() { return this.affectation(); }

  affectation() {
    const g = this.ternaire();
    const t = this.cur;
    if (t.t === 'op' && AFFECT.has(t.v)) {
      this.suivant();
      if (!(g.k === 'id' || g.k === 'index')) {
        throw new ErreurCompil(`on ne peut pas affecter une valeur à cette expression (à gauche de « ${t.v} »)`, t.ligne,
          g.k === 'appel' ? 'Pour comparer, utilisez « == » (deux signes égal).' : 'À gauche du « = » il faut une variable.');
      }
      const d = this.affectation();
      return { k: 'affect', op: t.v, g, d, ligne: t.ligne };
    }
    return g;
  }

  ternaire() {
    const c = this.binaire(1);
    if (this.est('?')) {
      const ligne = this.suivant().ligne;
      const a = this.affectation(); this.attend(':'); const b = this.ternaire();
      return { k: 'tern', c, a, b, ligne };
    }
    return c;
  }

  binaire(min) {
    let g = this.unaire();
    for (;;) {
      const t = this.cur;
      const p = t.t === 'op' ? PRIORITE[t.v] : undefined;
      if (p === undefined || p < min) return g;
      this.suivant();
      const d = this.binaire(p + 1);
      g = { k: 'bin', op: t.v, g, d, ligne: t.ligne };
    }
  }

  unaire() {
    const t = this.cur;
    if (t.t === 'op') {
      if (t.v === '!' || t.v === '~' || t.v === '-' || t.v === '+') { this.suivant(); return { k: 'un', op: t.v, a: this.unaire(), ligne: t.ligne }; }
      if (t.v === '++' || t.v === '--') {
        this.suivant(); const a = this.unaire();
        if (!(a.k === 'id' || a.k === 'index')) throw new ErreurCompil(`« ${t.v} » s'applique à une variable`, t.ligne);
        return { k: 'maj', op: t.v, pre: true, a, ligne: t.ligne };
      }
      if (t.v === '&' || t.v === '*') throw new ErreurCompil(`opérateur « ${t.v} » (pointeur) non pris en charge par le simulateur`, t.ligne);
      if (t.v === '(') {
        const sauve = this.i;
        this.suivant();
        if (this.estMotType(this.cur) || (this.cur.t === 'id' && QUALIFS.has(this.cur.v))) {
          try {
            const ty = this.type();
            if (this.accepte(')')) return { k: 'cast', type: ty, a: this.unaire(), ligne: t.ligne };
          } catch (e) { /* ce n'était pas une conversion */ }
        }
        this.i = sauve;
      }
    }
    return this.postfixe();
  }

  args() {
    this.attend('(');
    const a = [];
    if (this.accepte(')')) return a;
    for (;;) {
      a.push(this.affectation());
      if (this.accepte(')')) return a;
      if (!this.est(',')) this.attend(')');
      this.suivant();
    }
  }

  postfixe() {
    let e = this.primaire();
    for (;;) {
      const t = this.cur;
      if (t.t !== 'op') return e;
      if (t.v === '(') {
        if (e.k === 'id') e = { k: 'appel', nom: e.nom, args: this.args(), ligne: e.ligne };
        else if (e.k === 'membre') e = { k: 'methode', obj: e.obj, nom: e.nom, args: this.args(), ligne: e.ligne };
        else throw new ErreurCompil('appel de fonction invalide', t.ligne);
      } else if (t.v === '[') {
        this.suivant(); const idx = this.expr(); this.attend(']');
        e = { k: 'index', obj: e, idx, ligne: t.ligne };
      } else if (t.v === '.') {
        this.suivant(); const id = this.ident('nom de méthode');
        e = { k: 'membre', obj: e, nom: id.v, ligne: id.ligne };
      } else if (t.v === '->') {
        throw new ErreurCompil('opérateur « -> » (pointeur) non pris en charge', t.ligne, 'Utilisez « . » pour appeler une méthode.');
      } else if (t.v === '++' || t.v === '--') {
        if (!(e.k === 'id' || e.k === 'index')) throw new ErreurCompil(`« ${t.v} » s'applique à une variable`, t.ligne);
        this.suivant(); e = { k: 'maj', op: t.v, pre: false, a: e, ligne: t.ligne };
      } else if (t.v === '::') {
        throw new ErreurCompil('opérateur « :: » non pris en charge', t.ligne);
      } else return e;
    }
  }

  primaire() {
    const t = this.cur;
    switch (t.t) {
      case 'num': this.suivant(); return { k: 'num', v: t.v, flottant: t.flottant, suf: t.suf, ligne: t.ligne };
      case 'chr': this.suivant(); return { k: 'chr', v: t.v, multi: t.multi, texte: t.texte, ligne: t.ligne };
      case 'str': {
        let s = ''; const ligne = t.ligne;
        while (this.cur.t === 'str') s += this.suivant().v;
        return { k: 'str', v: s, ligne };
      }
      case 'id': {
        if (t.v === 'true' || t.v === 'false') { this.suivant(); return { k: 'bool', v: t.v === 'true', ligne: t.ligne }; }
        if (t.v === 'sizeof') {
          this.suivant(); this.attend('(');
          let r;
          if (this.estMotType(this.cur) && !this.classes.has(this.cur.v)) { const ty = this.type(); r = { k: 'sizeof', type: ty, ligne: t.ligne }; }
          else r = { k: 'sizeof', e: this.expr(), ligne: t.ligne };
          this.attend(')'); return r;
        }
        if (MOTS_TYPE.has(t.v) && this.est('(', 1)) {
          this.suivant();
          const base = TYPES_NORM[t.v];
          if (base === 'String') return { k: 'nouveau', cls: 'String', args: this.args(), ligne: t.ligne };
          this.attend('('); const a = this.expr(); this.attend(')');
          return { k: 'cast', type: { base, brut: t.v }, a, ligne: t.ligne };
        }
        if (this.classes.has(t.v) && (this.est('(', 1) || this.est('{', 1))) {
          this.suivant();
          return { k: 'nouveau', cls: t.v, args: this.args(), ligne: t.ligne };
        }
        if (MOTS_CLES.has(t.v)) throw new ErreurCompil(`« ${t.v} » inattendu ici`, t.ligne);
        this.suivant();
        return { k: 'id', nom: t.v, ligne: t.ligne, macro: t.macro };
      }
      case 'op':
        if (t.v === '(') { this.suivant(); const e = this.expr(); this.attend(')'); return e; }
        if (t.v === '{') throw new ErreurCompil('liste { … } inattendue ici', t.ligne, 'Les accolades { } ne servent à initialiser qu\'un tableau dans sa déclaration.');
        throw new ErreurCompil(`expression attendue avant « ${aff(t)} »`, t.ligne, this.infoMacro(t).trim());
      default:
        throw new ErreurCompil(`expression attendue avant « ${aff(t)} »`, t.ligne);
    }
  }
}

/* ---------------------------------------------------------------------
   4. ANALYSE (types, portées, vérifications)
   --------------------------------------------------------------------- */
class Portee {
  constructor(parent) { this.parent = parent; this.syms = new Map(); }
  cherche(n) { for (let p = this; p; p = p.parent) { const s = p.syms.get(n); if (s) return s; } return null; }
}

class Analyseur {
  constructor(prog, pp, diags) {
    this.prog = prog; this.includes = pp.includes; this.diags = diags;
    this.uid = 0; this.globale = new Portee(null); this.portee = this.globale;
    this.fn = null; this.boucles = 0; this.selon = 0;
    this.broches = [];       // utilisations de broches connues à la compilation
    this.lectures = [];      // comparaisons digitalRead(p) == HIGH/LOW
    this.objets = [];        // objets de bibliothèques déclarés
    this.appelsMethodes = new Map(); // "obj.methode" -> lignes
    this.litteraux = 0;      // octets de texte en RAM
    this.wire = INCLUENT_WIRE.some(b => this.includes.has(b));
  }
  diag(niv, ligne, code, titre, texte, solution) { this.diags.push({ niv, ligne, code, titre, texte, solution }); }
  err(msg, ligne, aide) { throw new ErreurCompil(msg, ligne, aide); }

  analyser() {
    const p = this.prog;
    for (const g of p.globales) this.instr(g, true);
    for (const [nom, f] of p.fonctions) {
      if (FONCTIONS[nom]) this.err(`« ${nom}() » est déjà une fonction Arduino`, f.ligne, 'Choisissez un autre nom pour votre fonction.');
    }
    for (const [nom, pr] of p.protos) if (!p.fonctions.has(nom)) this.err(`fonction « ${nom}() » déclarée mais jamais écrite`, pr.ligne);
    for (const nom of ['setup', 'loop']) {
      if (!p.fonctions.has(nom)) {
        const s = suggestion(nom, [...p.fonctions.keys()]);
        this.err(`la fonction ${nom}() est introuvable (undefined reference to « ${nom} »)`, 1,
          s ? `Vous avez écrit « ${s}() » : le nom exact est « ${nom}() », en minuscules.` : `Un programme Arduino doit toujours contenir void setup() { … } et void loop() { … }.`);
      }
      const f = p.fonctions.get(nom);
      if (f.ret.base !== 'void') this.err(`${nom}() doit être de type void`, f.ligne);
      if (f.params.length) this.err(`${nom}() ne prend pas de paramètres`, f.ligne);
    }
    for (const f of p.fonctions.values()) this.fonction(f);
    this.verifsGlobales();
    return this;
  }

  fonction(f) {
    this.fn = f; f.aRetour = false;
    this.portee = new Portee(this.globale);
    for (const pr of f.params) {
      const sym = this.nouveauSym(pr.nom, pr.type, pr.dims.length ? pr.dims.map(() => null) : null, pr.ligne, false);
      pr.cle = sym.cle; pr.sym = sym;
      if (pr.defaut) this.typer(pr.defaut);
    }
    this.instr(f.corps);
    if (f.ret.base !== 'void' && !f.aRetour) {
      this.diag('alerte', f.ligne, 'sans-return', `la fonction ${f.nom}() ne renvoie jamais de valeur`,
        `${f.nom}() est déclarée « ${f.ret.brut} » mais ne contient pas de return : la valeur obtenue sera n'importe quoi.`, 'Ajoutez « return valeur; » à la fin.');
    }
    this.portee = this.globale; this.fn = null;
  }

  nouveauSym(nom, type, dims, ligne, global) {
    if (this.portee.syms.has(nom)) {
      const ancien = this.portee.syms.get(nom);
      this.err(`redéclaration de « ${nom} »`, ligne, `« ${nom} » est déjà déclarée ligne ${ancien.ligne} dans la même zone. Choisissez un autre nom ou retirez le type devant.`);
    }
    if (RESERVES_MACROS.has(nom)) this.err(`« ${nom} » est un nom réservé par Arduino`, ligne, 'Choisissez un autre nom.');
    if (global && RESERVES_BROCHES.has(nom)) {
      this.err(`déclaration en conflit : « ${nom} » existe déjà dans le cœur Arduino`, ligne,
        `Sur une vraie carte, ${nom} est déjà défini (broche ${CONSTANTES[nom][1]}${nom === 'SCK' || nom === 'MOSI' || nom === 'MISO' || nom === 'SS' ? ' du bus SPI' : nom === 'SDA' || nom === 'SCL' ? ' du bus I2C' : ''}). Le code ne compile pas : renommez la variable, par exemple « PIN_${nom} ».`);
    }
    if (FONCTIONS[nom] && global) this.err(`« ${nom} » est déjà une fonction Arduino`, ligne, 'Choisissez un autre nom de variable.');
    const sym = { nom, cle: global ? nom : nom + '#' + (++this.uid), type: type.base, brut: type.brut, dims, const: !!type.estConst,
      global, ligne, utilise: false, ref: !!type.ref };
    this.portee.syms.set(nom, sym);
    return sym;
  }

  instr(s, global = false) {
    switch (s.k) {
      case 'decl': for (const v of s.vars) this.declVar(v, global); return;
      case 'enum': {
        let val = 0;
        for (const e of s.valeurs) {
          if (e.expr) { this.typer(e.expr); const c = this.valConst(e.expr); if (c === undefined) this.err('valeur d\'enum non constante', e.ligne); val = c; }
          const sym = this.nouveauSym(e.nom, { base: 'int', brut: 'int', estConst: true }, null, e.ligne, global);
          sym.valConst = val; sym.enumVal = true; e.cle = sym.cle; e.val = val; val++;
        }
        if (s.variable) this.instr(s.variable, global);
        return;
      }
      case 'bloc': {
        const sauve = this.portee; this.portee = new Portee(sauve);
        for (const st of s.corps) this.instr(st);
        this.portee = sauve; return;
      }
      case 'expr': this.typer(s.e); this.verifExprInstr(s.e); return;
      case 'si': this.condition(s.c); this.instrPortee(s.a); if (s.b) this.instrPortee(s.b); return;
      case 'tantque': this.condition(s.c); this.boucles++; this.instrPortee(s.corps); this.boucles--; return;
      case 'faire': this.boucles++; this.instrPortee(s.corps); this.boucles--; this.condition(s.c); return;
      case 'pour': {
        const sauve = this.portee; this.portee = new Portee(sauve);
        if (s.init) this.instr(s.init);
        if (s.c) this.condition(s.c);
        for (const m of s.maj) this.typer(m);
        this.boucles++; this.instrPortee(s.corps); this.boucles--;
        this.portee = sauve; return;
      }
      case 'selon': {
        const t = this.typer(s.d);
        if (!ENTIERS.has(t)) this.err(`le switch demande un entier (ici : ${nomType(t)})`, s.ligne, 'On ne peut pas faire un switch sur un float ou un texte.');
        const vus = new Set();
        this.selon++;
        const sauve = this.portee; this.portee = new Portee(sauve);
        for (const c of s.cas) {
          if (c.test) {
            this.typer(c.test); const v = this.valConst(c.test);
            if (v === undefined) this.err('la valeur d\'un case doit être une constante', c.ligne);
            if (vus.has(Number(v))) this.err(`case ${v} en double`, c.ligne);
            vus.add(Number(v)); c.val = Number(v);
          }
          for (const st of c.corps) this.instr(st);
        }
        this.portee = sauve;
        this.selon--; return;
      }
      case 'break': if (!this.boucles && !this.selon) this.err('« break » en dehors d\'une boucle ou d\'un switch', s.ligne); return;
      case 'continue': if (!this.boucles) this.err('« continue » en dehors d\'une boucle', s.ligne); return;
      case 'retour': {
        const f = this.fn; f.aRetour = true;
        if (f.ret.base === 'void') {
          if (s.e) { const t = this.typer(s.e); if (t !== 'void') this.err(`return avec une valeur dans la fonction void ${f.nom}()`, s.ligne); }
        } else {
          if (!s.e) this.err(`return sans valeur dans la fonction ${f.nom}() qui doit renvoyer un ${f.ret.brut}`, s.ligne);
          this.typer(s.e); this.compatible(f.ret.base, s.e, s.ligne, 'valeur renvoyée');
        }
        return;
      }
      case 'vide': return;
      default: this.err('instruction inconnue', s.ligne);
    }
  }
  instrPortee(s) {
    if (s.k === 'decl') this.err('déclaration non autorisée ici sans accolades', s.ligne, 'Mettez la déclaration entre { }.');
    const sauve = this.portee; this.portee = new Portee(sauve); this.instr(s); this.portee = sauve;
  }
  condition(c) {
    const t = this.typer(c);
    if (c.k === 'affect' && c.op === '=') {
      this.diag('alerte', c.ligne, 'affect-condition', '« = » utilisé dans une condition',
        '« = » range une valeur dans la variable (affectation). La condition sera presque toujours vraie.',
        'Pour comparer deux valeurs, écrivez « == ».');
    }
    if (t === 'void') this.err('une fonction void ne peut pas servir de condition', c.ligne);
    if (t === 'String' || (CLASSES[t] && t !== 'bool')) {
      if (t !== 'String') this.err(`un objet ${t} ne peut pas servir de condition`, c.ligne);
    }
  }
  verifExprInstr(e) {
    if (e.k === 'bin' && (e.op === '==' || e.op === '!=' || e.op === '<' || e.op === '>')) {
      this.diag('alerte', e.ligne, 'comparaison-seule', 'comparaison sans effet',
        'Cette ligne compare deux valeurs mais ne fait rien du résultat.', e.op === '==' ? 'Pour ranger une valeur, utilisez « = » (un seul signe égal).' : '');
    }
  }

  dimsConst(v) {
    return v.dims.map((d, i) => {
      if (d === null) return null;
      this.typer(d);
      const c = this.valConst(d);
      if (c === undefined) this.err(`la taille du tableau « ${v.nom} » doit être une constante`, v.ligne);
      if (c <= 0) this.err(`taille de tableau invalide (${c})`, v.ligne);
      return Math.trunc(c);
    });
  }

  declVar(v, global) {
    const tb = v.type.base;
    if (tb === 'void') this.err(`la variable « ${v.nom} » ne peut pas être de type void`, v.ligne);
    if (CLASSES[tb] && CLASSES[tb].hdr && !this.includes.has(CLASSES[tb].hdr)) {
      this.err(`« ${tb} » ne nomme pas un type`, v.ligne, `Il manque la ligne #include <${CLASSES[tb].hdr}.h> en haut du programme.`);
    }
    let dims = v.dims.length ? this.dimsConst(v) : null;
    // Initialisation
    if (dims) {
      if (v.init) {
        if (v.init.k === 'liste') {
          this.listeTableau(v.init, tb, dims, 0, v);
          if (dims[0] === null) dims[0] = v.init.elems.length;
          if (v.init.elems.length > dims[0]) this.err(`trop de valeurs pour le tableau « ${v.nom} » (${v.init.elems.length} pour ${dims[0]} cases)`, v.ligne);
        } else if (v.init.k === 'str' && (tb === 'char' || tb === 'byte')) {
          if (dims[0] === null) dims[0] = v.init.v.length + 1;
          if (v.init.v.length + 1 > dims[0]) this.err(`texte trop long pour le tableau « ${v.nom} » (${v.init.v.length + 1} octets avec le zéro final pour ${dims[0]} cases)`, v.ligne);
          v.init.ty = 'cstr';
        } else this.err(`un tableau s'initialise avec { … }`, v.ligne);
      }
      if (dims.includes(null)) this.err(`taille du tableau « ${v.nom} » inconnue`, v.ligne, 'Indiquez la taille entre [ ] ou donnez des valeurs entre { }.');
      if (CLASSES[tb]) this.err('tableau d\'objets non pris en charge', v.ligne);
    } else if (CLASSES[tb]) {
      const cls = CLASSES[tb];
      if (v.init && !v.ctor) {
        const t = this.typer(v.init);
        if (t !== tb) this.err(`impossible de convertir « ${nomType(t)} » en « ${tb} »`, v.ligne);
      } else {
        const args = v.ctor || [];
        for (const a of args) this.typer(a);
        if (args.length < cls.ctor[0] || args.length > cls.ctor[1]) {
          this.err(`mauvais nombre de paramètres pour créer « ${tb} ${v.nom} » (${args.length} donnés)`, v.ligne,
            this.aideCtor(tb));
        }
        if (tb === 'LiquidCrystal_I2C' && args.length === 3) {
          const ad = this.valConst(args[0]);
          if (ad !== undefined && ad !== 0x27 && ad !== 0x3F && ad >= 0x20 && ad <= 0x27 && ad === 0x20) {
            this.diag('alerte', v.ligne, 'adresse-tinkercad', 'adresse I2C 0x20 (valeur de Tinkercad)',
              'Dans Tinkercad, l\'écran I2C répond à l\'adresse 0x20 (32). Les modules I2C du commerce répondent presque toujours à 0x27 ou 0x3F.',
              'Écrivez LiquidCrystal_I2C lcd(0x27, 16, 2); ou lancez un scanner I2C pour connaître l\'adresse.');
          }
        }
        if (tb === 'Adafruit_LiquidCrystal') {
          this.diag('alerte', v.ligne, 'adafruit-lcd', 'code d\'écran de type Tinkercad (Adafruit_LiquidCrystal)',
            'Tinkercad pilote son écran I2C avec la bibliothèque Adafruit_LiquidCrystal (puce MCP23008, adresse 0x20). Les écrans I2C vendus pour Arduino utilisent une puce PCF8574 (adresse 0x27 ou 0x3F) : ce code ne les fera pas fonctionner.',
            'Remplacez par : #include <LiquidCrystal_I2C.h>, LiquidCrystal_I2C lcd(0x27, 16, 2); puis lcd.init(); lcd.backlight(); dans setup().');
        }
      }
      this.objets.push({ nom: v.nom, cls: tb, ligne: v.ligne, args: (v.ctor || []).map(a => this.valConst(a)) });
    } else if (v.init) {
      if (v.init.k === 'liste') {
        if (v.init.elems.length !== 1) this.err(`liste { … } pour une variable simple « ${v.nom} »`, v.ligne);
        v.init = v.init.elems[0];
      }
      this.typer(v.init);
      this.compatible(tb, v.init, v.ligne, `initialisation de « ${v.nom} »`);
      this.verifAffectation(tb, v.init, v.ligne, v.nom);
    } else if (v.type.estConst) {
      this.err(`la constante « ${v.nom} » doit recevoir une valeur`, v.ligne);
    }
    if (v.type.ref) this.err('les références (&) ne sont pas prises en charge pour les variables', v.ligne);
    const sym = this.nouveauSym(v.nom, v.type, dims, v.ligne, global);
    v.cle = sym.cle; v.sym = sym; v.dimsC = dims;
    if (sym.const && !dims && v.init && NUMERIQUES.has(tb)) {
      const c = this.valConst(v.init);
      if (c !== undefined) sym.valConst = c;
    }
    if (v.init && v.init.k === 'appel' && v.init.nom === 'digitalRead') sym.lecture = this.valConst(v.init.args[0]);
    // Mémoire
    if (global) {
      let taille = TAILLE[tb] || (tb === 'cstr' ? 2 : 8);
      if (dims) taille *= dims.reduce((a, b) => a * b, 1);
      this.ramGlobales = (this.ramGlobales || 0) + taille;
    }
  }
  aideCtor(cls) {
    return ({
      LiquidCrystal_I2C: 'Forme attendue : LiquidCrystal_I2C lcd(0x27, 16, 2);  (adresse, colonnes, lignes)',
      LiquidCrystal: 'Forme attendue : LiquidCrystal lcd(rs, e, d4, d5, d6, d7);  par exemple lcd(12, 11, 5, 4, 3, 2);',
      Adafruit_LiquidCrystal: 'Forme attendue : Adafruit_LiquidCrystal lcd(0);',
      DHT: 'Forme attendue : DHT dht(broche, DHT11);',
      Servo: 'Forme attendue : Servo monServo;  (sans parenthèses)',
      HX711: 'Forme attendue : HX711 balance;  puis balance.begin(DT, SCK); dans setup()',
      DateTime: 'Formes : DateTime(2026, 11, 30, 8, 0, 0) ou DateTime(F(__DATE__), F(__TIME__))'
    })[cls] || '';
  }
  listeTableau(liste, tb, dims, niveau, v) {
    for (const e of liste.elems) {
      if (niveau < dims.length - 1) {
        if (e.k !== 'liste') this.err(`tableau à plusieurs dimensions : { … } attendu`, e.ligne);
        if (dims[niveau + 1] !== null && e.elems.length > dims[niveau + 1]) this.err(`trop de valeurs dans une ligne du tableau « ${v.nom} »`, e.ligne);
        this.listeTableau(e, tb, dims, niveau + 1, v);
      } else {
        if (e.k === 'liste') this.err('trop d\'accolades { } dans l\'initialisation', e.ligne);
        this.typer(e); this.compatible(tb, e, e.ligne, `valeur du tableau « ${v.nom} »`);
      }
    }
  }

  // Vérifie qu'une valeur de type src peut être rangée dans dst (sinon erreur de compilation)
  compatible(dst, e, ligne, quoi) {
    const src = e.ty;
    if (src === 'tab') this.err(`${quoi} : un tableau entier ne peut pas être rangé dans un ${nomType(dst)}`, ligne);
    if (src === 'void') this.err(`${quoi} : la fonction ne renvoie rien (void)`, ligne);
    if (NUMERIQUES.has(dst)) {
      if (NUMERIQUES.has(src)) return;
      if (src === 'cstr' && (e.k === 'num' || (e.k === 'id' && e.cst === 0))) return;
      const aide = src === 'String' ? 'Utilisez .toInt() ou .toFloat() pour convertir un texte en nombre.'
        : src === 'cstr' ? 'Un texte entre guillemets n\'est pas un nombre. Pour un caractère seul, utilisez des apostrophes : \'A\'.' : '';
      this.err(`${quoi} : impossible de convertir « ${nomType(src)} » en « ${nomType(dst)} »`, ligne, aide);
    }
    if (dst === 'String') {
      if (src === 'String' || src === 'cstr') return;
      if (src === 'char') return;
      this.err(`${quoi} : impossible de convertir « ${nomType(src)} » en « String »`, ligne, 'Écrivez String(valeur) pour transformer un nombre en texte.');
    }
    if (dst === 'cstr') {
      if (src === 'cstr') return;
      this.err(`${quoi} : impossible de convertir « ${nomType(src)} » en « const char* »`, ligne, src === 'String' ? 'Utilisez .c_str() pour obtenir le texte d\'une String.' : '');
    }
    if (CLASSES[dst]) { if (src !== dst) this.err(`${quoi} : impossible de convertir « ${nomType(src)} » en « ${dst} »`, ligne); }
  }

  contientDivEntiere(e) {
    if (!e || typeof e !== 'object') return null;
    if (e.k === 'bin' && e.op === '/' && ENTIERS.has(e.g.ty) && ENTIERS.has(e.d.ty)) return e;
    if (e.k === 'appel' || e.k === 'methode' || e.k === 'cast') return null;
    for (const k of ['g', 'd', 'a', 'b']) { const r = e[k] && this.contientDivEntiere(e[k]); if (r) return r; }
    return null;
  }
  verifAffectation(dst, e, ligne, nom) {
    if (dst === 'float') {
      const div = this.contientDivEntiere(e);
      if (div) {
        this.diag('alerte', ligne, 'div-entiere', 'division entière dans un calcul à virgule',
          `Les deux nombres de la division sont des entiers : le C++ calcule une division entière (par exemple 7 / 2 = 3) avant de ranger le résultat dans le float « ${nom} ».`,
          'Écrivez au moins un des nombres avec une virgule : 5.0 au lieu de 5, 1023.0 au lieu de 1023.');
      }
    }
    if ((dst === 'int' || dst === 'uint' || dst === 'long') && e.ty === 'ulong' && this.appelleTemps(e)) {
      this.diag('alerte', ligne, 'millis-int', `millis() rangé dans un « ${nomType(dst)} »`,
        dst === 'long' ? 'millis() renvoie un unsigned long : un long devient négatif au bout de 24,8 jours.'
          : `millis() renvoie un unsigned long (32 bits). Un ${nomType(dst)} ne compte que jusqu'à ${dst === 'int' ? '32 767 : il déborde au bout de 32,7 secondes' : '65 535 : il déborde au bout de 65,5 secondes'} !`,
        'Déclarez la variable en « unsigned long ».');
    }
  }
  appelleTemps(e) {
    if (!e || typeof e !== 'object') return false;
    if (e.k === 'appel' && (e.nom === 'millis' || e.nom === 'micros')) return true;
    return ['g', 'd', 'a', 'b'].some(k => e[k] && this.appelleTemps(e[k]));
  }

  // Valeur connue à la compilation (constantes, #define, A0…)
  valConst(e) {
    switch (e.k) {
      case 'num': case 'chr': return e.v;
      case 'bool': return e.v ? 1 : 0;
      case 'id': if (e.cst !== undefined) return typeof e.cst === 'boolean' ? (e.cst ? 1 : 0) : e.cst; if (e.sym && e.sym.valConst !== undefined) return e.sym.valConst; return undefined;
      case 'un': { const a = this.valConst(e.a); if (a === undefined) return; return e.op === '-' ? -a : e.op === '+' ? a : e.op === '!' ? (a ? 0 : 1) : ~a; }
      case 'cast': { const a = this.valConst(e.a); if (a === undefined) return; return e.type.base === 'float' ? a : Math.trunc(a); }
      case 'bin': {
        const a = this.valConst(e.g), b = this.valConst(e.d);
        if (a === undefined || b === undefined) return;
        const ent = e.ty !== 'float';
        switch (e.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': return b === 0 ? undefined : (ent ? Math.trunc(a / b) : a / b);
          case '%': return b === 0 ? undefined : a % b;
          case '<<': return a << b; case '>>': return a >> b; case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
          case '==': return +(a === b); case '!=': return +(a !== b); case '<': return +(a < b); case '>': return +(a > b);
          case '<=': return +(a <= b); case '>=': return +(a >= b); case '&&': return +(a && b); case '||': return +(a || b);
        }
        return;
      }
      case 'tern': { const c = this.valConst(e.c); if (c === undefined) return; return this.valConst(c ? e.a : e.b); }
      default: return undefined;
    }
  }

  noterBroche(fn, args, ligne) {
    const p = args[0] ? this.valConst(args[0]) : undefined;
    const v = args[1] ? this.valConst(args[1]) : undefined;
    this.broches.push({ fn, broche: p, val: v, ligne });
  }
  noterLecture(e, autre, op) {
    // e : appel digitalRead ou variable issue de digitalRead ; autre : HIGH/LOW
    let broche;
    if (e.k === 'appel' && e.nom === 'digitalRead') broche = this.valConst(e.args[0]);
    else if (e.k === 'id' && e.sym && e.sym.lecture !== undefined) broche = e.sym.lecture;
    else return;
    const v = this.valConst(autre);
    if (broche === undefined || v === undefined || (v !== 0 && v !== 1)) return;
    this.lectures.push({ broche, valeur: op === '!=' ? 1 - v : v, ligne: e.ligne });
  }

  typer(e) {
    const t = this.typer2(e);
    e.ty = t;
    return t;
  }

  typer2(e) {
    switch (e.k) {
      case 'num': {
        if (e.flottant) return 'float';
        const v = e.v, s = e.suf || '';
        if (s.includes('U') && s.includes('L')) return 'ulong';
        if (s.includes('L')) return v > 2147483647 ? 'ulong' : 'long';
        if (s.includes('U')) return v > 65535 ? 'ulong' : 'uint';
        if (v > 32767) return v > 2147483647 ? 'ulong' : 'long';
        return 'int';
      }
      case 'chr':
        if (e.multi) this.diag('alerte', e.ligne, 'chr-multi', `caractère '${e.texte}' sur plusieurs octets`,
          'Une lettre accentuée prend 2 octets en UTF-8 : elle ne tient pas dans un char.', 'Utilisez une lettre sans accent.');
        return 'char';
      case 'str': this.litteraux += e.v.length + 1; return 'cstr';
      case 'bool': return 'bool';
      case 'sizeof': {
        let n;
        if (e.type) n = TAILLE[e.type.base] || 2;
        else {
          const t = this.typer(e.e);
          if (t === 'tab') n = (TAILLE[e.e.elem] || 2) * e.e.dims.reduce((a, b) => a * b, 1);
          else if (t === 'cstr' && e.e.k === 'str') n = e.e.v.length + 1;
          else n = TAILLE[t] || 2;
        }
        e.k = 'num'; e.v = n; e.flottant = false; e.suf = 'U';
        return 'uint';
      }
      case 'id': return this.typerId(e);
      case 'appel': return this.typerAppel(e);
      case 'methode': return this.typerMethode(e);
      case 'membre': {
        this.typer(e.obj);
        this.err(`« .${e.nom} » : il manque les parenthèses de la méthode ?`, e.ligne, `Écrivez ${e.nom}() pour appeler une méthode.`);
        return 'void';
      }
      case 'nouveau': {
        for (const a of e.args) this.typer(a);
        if (e.cls === 'String') {
          if (e.args.length > 2) this.err('String() accepte au plus 2 paramètres', e.ligne);
          if (e.args[0] && e.args[0].ty === 'tab' && e.args[0].elem !== 'char') this.err('String() d\'un tableau de nombres impossible', e.ligne);
          return 'String';
        }
        const cls = CLASSES[e.cls];
        if (cls.hdr && !this.includes.has(cls.hdr)) this.err(`« ${e.cls} » n'a pas été déclaré`, e.ligne, `Il manque #include <${cls.hdr}.h>.`);
        if (e.args.length < cls.ctor[0] || e.args.length > cls.ctor[1]) this.err(`mauvais nombre de paramètres pour ${e.cls}(…)`, e.ligne, this.aideCtor(e.cls));
        return e.cls;
      }
      case 'index': {
        const t = this.typer(e.obj);
        const ti = this.typer(e.idx);
        if (!ENTIERS.has(ti)) this.err(`l'indice d'un tableau doit être un entier (ici : ${nomType(ti)})`, e.ligne);
        if (t === 'tab') {
          e.elem = e.obj.elem;
          if (e.obj.dims.length > 1) { e.dims = e.obj.dims.slice(1); return 'tab'; }
          const c = this.valConst(e.idx), taille = e.obj.dims[0];
          if (c !== undefined && taille && (c < 0 || c >= taille)) {
            this.diag('alerte', e.ligne, 'hors-tableau', `indice ${c} en dehors du tableau`,
              `Le tableau a ${taille} cases, numérotées de 0 à ${taille - 1}. Lire ou écrire la case ${c} touche une autre variable en mémoire : comportement imprévisible.`,
              `Utilisez un indice entre 0 et ${taille - 1}.`);
          }
          return e.obj.elem;
        }
        if (t === 'String' || t === 'cstr') return 'char';
        this.err(`« [ ] » utilisé sur une variable qui n'est pas un tableau`, e.ligne);
        return 'int';
      }
      case 'un': {
        const t = this.typer(e.a);
        if (e.op === '!') { if (!NUMERIQUES.has(t) && t !== 'cstr') this.err(`« ! » impossible sur ${nomType(t)}`, e.ligne); return 'bool'; }
        if (!NUMERIQUES.has(t)) this.err(`« ${e.op} » impossible sur un ${nomType(t)}`, e.ligne);
        if (e.op === '~' && t === 'float') this.err('« ~ » impossible sur un float', e.ligne);
        return promu(t);
      }
      case 'maj': {
        const t = this.typer(e.a);
        this.verifModifiable(e.a, e.ligne);
        if (!NUMERIQUES.has(t)) this.err(`« ${e.op} » impossible sur un ${nomType(t)}`, e.ligne);
        return t;
      }
      case 'bin': return this.typerBin(e);
      case 'affect': {
        const tg = this.typer(e.g);
        this.verifModifiable(e.g, e.ligne);
        const td = this.typer(e.d);
        if (tg === 'tab') this.err('on ne peut pas affecter un tableau entier', e.ligne, 'Copiez les cases une par une avec une boucle for.');
        if (e.op === '=') {
          this.compatible(tg, e.d, e.ligne, 'affectation');
          this.verifAffectation(tg, e.d, e.ligne, e.g.nom || 'variable');
          if (e.g.k === 'id' && e.g.sym && e.d.k === 'appel' && e.d.nom === 'digitalRead') e.g.sym.lecture = this.valConst(e.d.args[0]);
        } else {
          const op = e.op.slice(0, -1);
          if (tg === 'String') {
            if (op !== '+') this.err(`« ${e.op} » impossible sur une String`, e.ligne);
            if (!(NUMERIQUES.has(td) || td === 'cstr' || td === 'String')) this.err(`impossible d'ajouter un ${nomType(td)} à une String`, e.ligne);
            e.opTy = 'String'; e.binTy = 'String';
          } else {
            if (!NUMERIQUES.has(tg) || !NUMERIQUES.has(td)) this.err(`« ${e.op} » impossible entre ${nomType(tg)} et ${nomType(td)}`, e.ligne);
            if ((op === '%' || op === '&' || op === '|' || op === '^' || op === '<<' || op === '>>') && (tg === 'float' || td === 'float')) this.err(`« ${e.op} » impossible avec un float`, e.ligne);
            e.opTy = (op === '<<' || op === '>>') ? promu(tg) : commun(tg, td);
            e.binTy = e.opTy;
          }
        }
        return tg;
      }
      case 'tern': {
        this.condition(e.c);
        const a = this.typer(e.a), b = this.typer(e.b);
        if (NUMERIQUES.has(a) && NUMERIQUES.has(b)) return commun(a, b);
        if (a === b) return a;
        if ((a === 'String' || a === 'cstr') && (b === 'String' || b === 'cstr')) return 'String';
        this.err(`les deux résultats de « ? : » sont de types différents (${nomType(a)} / ${nomType(b)})`, e.ligne);
        return a;
      }
      case 'cast': {
        const t = this.typer(e.a);
        const dst = e.type.base;
        if (dst === 'String') { e.k = 'nouveau'; e.cls = 'String'; e.args = [e.a]; return 'String'; }
        if (NUMERIQUES.has(dst) && !NUMERIQUES.has(t)) this.err(`conversion impossible de ${nomType(t)} en ${nomType(dst)}`, e.ligne);
        return dst;
      }
      case 'liste': this.err('liste { … } inattendue', e.ligne); return 'void';
      default: this.err('expression inconnue', e.ligne); return 'void';
    }
  }

  typerId(e) {
    const s = this.portee.cherche(e.nom);
    if (s) {
      s.utilise = true; e.sym = s; e.cle = s.cle; e.glob = s.global;
      if (s.enumVal) { e.cst = s.valConst; return 'int'; }
      if (s.dims) { e.elem = s.type; e.dims = s.dims; return 'tab'; }
      return s.type;
    }
    if (CONSTANTES[e.nom]) { e.cst = CONSTANTES[e.nom][1]; return CONSTANTES[e.nom][0]; }
    if (/^B[01]{1,8}$/.test(e.nom)) { e.cst = parseInt(e.nom.slice(1), 2); return 'int'; }
    if (e.nom === '__DATE__' || e.nom === '__TIME__') {
      const d = new Date();
      const mois = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
      const p2 = x => String(x).padStart(2, '0');
      e.k = 'str';
      e.v = e.nom === '__DATE__' ? `${mois} ${String(d.getDate()).padStart(2, ' ')} ${d.getFullYear()}` : `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
      return 'cstr';
    }
    if (this.prog.fonctions.has(e.nom)) { e.fn = e.nom; return 'fnref'; }
    if (e.nom === 'Serial') { e.objGlobal = 'Serial'; return 'HardwareSerial'; }
    if (e.nom === 'Wire') {
      if (!this.wire) this.err('« Wire » n\'a pas été déclaré', e.ligne, 'Ajoutez #include <Wire.h> en haut du programme.');
      e.objGlobal = 'Wire'; return 'TwoWire';
    }
    const candidats = [];
    for (let p = this.portee; p; p = p.parent) candidats.push(...p.syms.keys());
    candidats.push(...Object.keys(CONSTANTES), ...this.prog.fonctions.keys(), 'Serial');
    const sug = suggestion(e.nom, candidats);
    const avant = this.globale.syms.get(e.nom);
    this.err(`« ${e.nom} » n'a pas été déclaré dans cette portée`, e.ligne,
      sug ? `Vouliez-vous dire « ${sug} » ? Le C++ fait la différence entre majuscules et minuscules.`
        : (avant ? '' : 'Déclarez la variable avant de l\'utiliser (par exemple : int ' + e.nom + ' = 0;). Une variable déclarée dans setup() n\'existe pas dans loop() : déclarez-la tout en haut, hors des fonctions.'));
    return 'int';
  }

  typerAppel(e) {
    const nom = e.nom;
    const f = this.prog.fonctions.get(nom);
    if (f) {
      e.user = true;
      const nmin = f.params.filter(p => !p.defaut).length, nmax = f.params.length;
      if (e.args.length < nmin || e.args.length > nmax) {
        this.err(`${e.args.length < nmin ? 'trop peu' : 'trop'} de paramètres pour ${nom}() (${e.args.length} donnés, ${nmin === nmax ? nmax : nmin + ' à ' + nmax} attendus)`, e.ligne,
          `La fonction est définie ligne ${f.ligne}.`);
      }
      e.args.forEach((a, i) => {
        const t = this.typer(a);
        const p = f.params[i];
        if (p.dims.length) { if (t !== 'tab') this.err(`le paramètre ${i + 1} de ${nom}() doit être un tableau`, e.ligne); }
        else this.compatible(p.type.base, a, e.ligne, `paramètre ${i + 1} de ${nom}()`);
      });
      return f.ret.base;
    }
    const sig = FONCTIONS[nom];
    if (!sig) {
      if (this.portee.cherche(nom)) this.err(`« ${nom} » n'est pas une fonction`, e.ligne, 'C\'est une variable : retirez les parenthèses.');
      if (CLASSES[nom] || nom === 'String') this.err(`« ${nom} » n'a pas été déclaré`, e.ligne, CLASSES[nom] ? `Il manque #include <${CLASSES[nom].hdr}.h>.` : '');
      const sug = suggestion(nom, [...Object.keys(FONCTIONS), ...this.prog.fonctions.keys()]);
      this.err(`« ${nom} » n'a pas été déclaré dans cette portée`, e.ligne,
        sug ? `Vouliez-vous dire « ${sug}() » ? Attention aux majuscules.` : 'Cette fonction n\'existe pas. Vérifiez l\'orthographe ou écrivez la fonction.');
    }
    const [ret, nmin, nmax] = sig;
    if (e.args.length < nmin || e.args.length > nmax) {
      this.err(`${e.args.length < nmin ? 'trop peu' : 'trop'} de paramètres pour ${nom}() (${e.args.length} donnés)`, e.ligne,
        { pinMode: 'pinMode(broche, OUTPUT)', digitalWrite: 'digitalWrite(broche, HIGH)', analogWrite: 'analogWrite(broche, 0 à 255)', tone: 'tone(broche, fréquence) ou tone(broche, fréquence, durée)', map: 'map(valeur, deMin, deMax, versMin, versMax)', pulseIn: 'pulseIn(broche, HIGH) ou pulseIn(broche, HIGH, délai_max_µs)' }[nom] || '');
    }
    const types = e.args.map(a => this.typer(a));
    e.builtin = true;
    switch (nom) {
      case 'pinMode': case 'digitalWrite': case 'digitalRead': case 'analogRead': case 'analogWrite': case 'tone': case 'noTone': case 'pulseIn': case 'pulseInLong':
        types.forEach((t, i) => { if (!NUMERIQUES.has(t)) this.err(`paramètre ${i + 1} de ${nom}() : un nombre est attendu (ici ${nomType(t)})`, e.ligne); });
        this.noterBroche(nom, e.args, e.ligne);
        if (nom === 'pulseIn' && e.args.length === 2) {
          this.diag('info', e.ligne, 'pulsein-timeout', 'pulseIn() sans délai maximum',
            'Sans troisième paramètre, pulseIn() attend jusqu\'à 1 seconde si aucun écho ne revient (objet trop loin, capteur débranché) : le programme se fige pendant ce temps.',
            'Ajoutez un délai : pulseIn(echoPin, HIGH, 30000); (30 ms ≈ 5 m).');
        }
        break;
      case 'attachInterrupt':
        if (!(e.args[1].k === 'id' && e.args[1].fn)) this.err('le 2e paramètre de attachInterrupt() doit être le nom d\'une fonction', e.ligne);
        { const n = this.valConst(e.args[0]); const estDPTI = e.args[0].k === 'appel' && e.args[0].nom === 'digitalPinToInterrupt';
          if (!estDPTI && n !== undefined && n !== 0 && n !== 1) {
            this.diag('alerte', e.ligne, 'interruption-num', `attachInterrupt(${n}, …) : numéro d'interruption`,
              `Le premier paramètre est un numéro d'interruption, pas une broche. Sur Arduino Uno il n'existe que l'interruption 0 (broche 2) et 1 (broche 3) : l'interruption ${n} n'existe pas, rien ne se passera.`,
              `Écrivez attachInterrupt(digitalPinToInterrupt(${n === 2 || n === 3 ? n : 2}), fonction, mode);`);
          } }
        break;
      case 'bitSet': case 'bitClear': case 'bitWrite':
        if (!(e.args[0].k === 'id' || e.args[0].k === 'index')) this.err(`${nom}() doit modifier une variable`, e.ligne);
        break;
      case 'delay': if (!NUMERIQUES.has(types[0])) this.err('delay() attend un nombre de millisecondes', e.ligne); break;
      case 'sprintf': case 'snprintf':
        if (types[0] !== 'tab' || e.args[0].elem !== 'char') this.err(`le 1er paramètre de ${nom}() doit être un tableau de char`, e.ligne);
        break;
      case 'dtostrf':
        if (types[3] !== 'tab' || e.args[3].elem !== 'char') this.err('le 4e paramètre de dtostrf() doit être un tableau de char', e.ligne);
        break;
      case 'strcpy': case 'strcat':
        if (types[0] !== 'tab') this.err(`le 1er paramètre de ${nom}() doit être un tableau de char`, e.ligne);
        break;
      case 'F': if (types[0] !== 'cstr') this.err('F() attend un texte entre guillemets', e.ligne); break;
    }
    if (ret === 'auto') {
      for (const t of types) if (!NUMERIQUES.has(t)) this.err(`${nom}() attend des nombres`, e.ligne);
      return types.length === 1 ? promu(types[0]) : types.reduce((a, b) => commun(a, b));
    }
    if (['sqrt', 'pow', 'sin', 'cos', 'tan', 'log', 'exp', 'floor', 'ceil', 'round', 'map', 'random'].includes(nom)) {
      for (const t of types) if (!NUMERIQUES.has(t)) this.err(`${nom}() attend des nombres`, e.ligne);
    }
    return ret;
  }

  typerMethode(e) {
    const t = this.typer(e.obj);
    for (const a of e.args) this.typer(a);
    let table, cls = t;
    if (t === 'String') table = M_STRING;
    else if (CLASSES[t]) table = CLASSES[t].m;
    else {
      const nomObj = e.obj.k === 'id' ? e.obj.nom : 'cette expression';
      this.err(`« ${nomObj} » n'est pas un objet : impossible d'appeler « .${e.nom}() »`, e.ligne,
        t === 'cstr' ? 'Un texte entre guillemets n\'a pas de méthodes. Utilisez String("…") si besoin.' : `C'est une valeur de type ${nomType(t)}.`);
    }
    let sig = table[e.nom];
    if (!sig) {
      const sug = suggestion(e.nom, Object.keys(table));
      let aide = sug ? `Vouliez-vous dire « ${sug}() » ?` : '';
      if (t === 'LiquidCrystal' && (e.nom === 'init' || e.nom === 'backlight')) aide = `« ${e.nom}() » existe pour un écran I2C (LiquidCrystal_I2C). Un écran parallèle (LiquidCrystal) s'initialise avec lcd.begin(16, 2); et n'a pas de commande de rétroéclairage.`;
      if (t === 'LiquidCrystal_I2C' && e.nom === 'setBacklight') aide = '';
      this.err(`la classe « ${cls === 'HardwareSerial' ? 'Serial' : cls} » n'a pas de méthode « ${e.nom}() »`, e.ligne, aide);
    }
    if (typeof sig === 'string') sig = [sig, sig === 'P' ? 0 : 0, sig === 'P' ? 2 : 0];
    const [ret, nmin, nmax] = sig;
    if (e.args.length < nmin || e.args.length > nmax) {
      this.err(`mauvais nombre de paramètres pour .${e.nom}() (${e.args.length} donnés)`, e.ligne);
    }
    e.cls = cls;
    const nomObj = e.obj.k === 'id' ? e.obj.nom : (e.obj.objGlobal || '?');
    const cle = nomObj + '.' + e.nom;
    if (!this.appelsMethodes.has(cle)) this.appelsMethodes.set(cle, []);
    this.appelsMethodes.get(cle).push(e.ligne);
    if (ret === 'P') {
      if (e.nom === 'print' && e.args.length === 0) this.err('print() sans rien à afficher', e.ligne);
      const a = e.args[0];
      if (a) {
        if (a.ty === 'void') this.err('impossible d\'afficher le résultat d\'une fonction void', e.ligne);
        if (a.ty === 'tab' && a.elem !== 'char' && a.elem !== 'byte') this.err('impossible d\'afficher un tableau entier', e.ligne, 'Affichez les cases une par une : tab[0], tab[1]…');
        if (CLASSES[a.ty]) this.err(`print() ne sait pas afficher un objet ${a.ty}`, e.ligne, a.ty === 'DateTime' ? 'Affichez maintenant.hour(), maintenant.minute()… séparément.' : '');
        if (e.args[1] && !ENTIERS.has(e.args[1].ty)) this.err('le 2e paramètre de print() doit être un entier (nombre de décimales ou base)', e.ligne);
        if (CLASSES[cls] && CLASSES[cls].lcd) this.verifTexteLcd(a, e);
      }
      return 'uint';
    }
    if (CLASSES[cls] && CLASSES[cls].lcd && e.nom === 'setCursor') {
      const c = this.valConst(e.args[0]), r = this.valConst(e.args[1]);
      if (c !== undefined && r !== undefined && c < r && r > 1 && c <= 1) {
        this.diag('alerte', e.ligne, 'setcursor-ordre', 'setCursor(colonne, ligne) : ordre des paramètres',
          `setCursor(${c}, ${r}) place le curseur colonne ${c}, ligne ${r}. Sur un écran 16×2, les lignes sont 0 et 1.`, 'Le premier nombre est la colonne (0 à 15), le second la ligne (0 ou 1).');
      }
    }
    if (cls === 'Servo' && e.nom === 'attach') this.noterBroche('servo', e.args, e.ligne);
    if (cls === 'HX711' && e.nom === 'begin') { this.noterBroche('hx711-dt', [e.args[0]], e.ligne); this.noterBroche('hx711-sck', [e.args[1]], e.ligne); }
    if (cls === 'String' && ['trim', 'toUpperCase', 'toLowerCase', 'replace', 'remove', 'setCharAt', 'concat'].includes(e.nom)) {
      if (!(e.obj.k === 'id' || e.obj.k === 'index')) this.err(`.${e.nom}() modifie la String : appelez-la sur une variable`, e.ligne);
      e.modifie = true;
    }
    return ret;
  }

  verifTexteLcd(a, e) {
    let texte = null;
    if (a.k === 'str') texte = a.v;
    else if (a.k === 'appel' && a.nom === 'F' && a.args[0].k === 'str') texte = a.args[0].v;
    if (texte === null) return;
    const nonAscii = [...new TextDecoder().decode(Uint8Array.from(texte, c => c.charCodeAt(0)))].filter(ch => ch.charCodeAt(0) > 126);
    if (nonAscii.length) {
      const uniques = [...new Set(nonAscii)];
      const deg = uniques.includes('°');
      this.diag('alerte', e.ligne, 'lcd-accent', `caractères ${uniques.map(c => '« ' + c + ' »').join(', ')} sur l'écran LCD`,
        `L'écran LCD (puce HD44780) ne connaît pas les accents ni le symbole °. Chaque caractère accentué est envoyé sous forme de 2 octets UTF-8, que l'écran affiche comme 2 caractères japonais (par exemple « é » devient « テゥ »).`,
        (deg ? 'Pour le symbole degré, écrivez lcd.print((char)223); puis lcd.print("C");. ' : '') + 'Pour les accents, écrivez les lettres sans accent (e au lieu de é).');
    }
    const n = texte.length;
    if (n > 16) {
      const lisible = new TextDecoder().decode(Uint8Array.from(texte, c => c.charCodeAt(0)));
      this.diag('alerte', e.ligne, 'lcd-long', `texte trop long pour l'écran (${n} cases pour 16 colonnes)`,
        `« ${lisible} » occupe ${n} cases${n !== [...lisible].length ? ' (chaque lettre accentuée en prend 2)' : ''} : l'écran n'en affiche que 16 par ligne, la fin est coupée (elle ne passe pas toute seule à la ligne suivante).`,
        'Raccourcissez le texte ou coupez-le en deux avec setCursor(0, 1).');
    }
  }

  verifModifiable(g, ligne) {
    if (g.k === 'id') {
      if (g.cst !== undefined) this.err(`« ${g.nom} » est une constante Arduino : on ne peut pas la modifier`, ligne);
      if (g.fn) this.err(`« ${g.nom} » est une fonction`, ligne);
      if (g.objGlobal) this.err(`« ${g.nom} » ne peut pas être modifié`, ligne);
      if (g.sym && g.sym.const) this.err(`affectation de la variable en lecture seule « ${g.nom} »`, ligne, 'Elle est déclarée « const » : sa valeur ne peut pas changer.');
    } else if (g.k === 'index') {
      let o = g.obj; while (o.k === 'index') o = o.obj;
      if (o.k === 'id' && o.sym && o.sym.const) this.err(`le tableau « ${o.nom} » est constant`, ligne);
      if (g.obj.ty === 'cstr') this.err('impossible de modifier un texte entre guillemets', ligne);
    }
  }

  typerBin(e) {
    const tg = this.typer(e.g), td = this.typer(e.d), op = e.op;
    const nt = t => nomType(t === 'tab' ? 'tab' : t);
    if (tg === 'void' || td === 'void') this.err(`une fonction void ne donne pas de valeur (opérateur « ${op} »)`, e.ligne);
    if (op === '&&' || op === '||') {
      for (const t of [tg, td]) if (!NUMERIQUES.has(t) && t !== 'cstr' && t !== 'String') this.err(`« ${op} » impossible avec ${nt(t)}`, e.ligne);
      return 'bool';
    }
    if ((tg === 'tab' || td === 'tab') && !(op === '+' && false)) {
      const tab = tg === 'tab' ? e.g : e.d;
      if (!(tab.elem === 'char' && (op === '==' || op === '!='))) this.err(`opérateur « ${op} » impossible sur un tableau`, e.ligne, 'Utilisez les cases du tableau : tab[i].');
      this.diag('alerte', e.ligne, 'compare-tableau', 'comparaison de textes avec « == »', 'Comparer deux tableaux de char avec == compare leurs adresses mémoire, pas leur contenu : le résultat est presque toujours faux.', 'Utilisez strcmp(a, b) == 0 ou des String.');
      e.opTy = 'ptr'; return 'bool';
    }
    const estTexte = t => t === 'String' || t === 'cstr';
    if (op === '+' && (tg === 'String' || td === 'String')) {
      const autre = tg === 'String' ? td : tg;
      if (!(NUMERIQUES.has(autre) || estTexte(autre))) this.err(`impossible d'ajouter ${nt(autre)} à une String`, e.ligne);
      e.opTy = 'String'; return 'String';
    }
    if (estTexte(tg) || estTexte(td)) {
      if ((op === '==' || op === '!=' || op === '<' || op === '>' || op === '<=' || op === '>=') && (tg === 'String' || td === 'String')) {
        const autre = tg === 'String' ? td : tg;
        if (!estTexte(autre)) this.err(`comparaison impossible entre une String et ${nt(autre)}`, e.ligne);
        e.opTy = 'String'; return 'bool';
      }
      if (tg === 'cstr' && td === 'cstr') {
        if (op === '+') this.err('impossible d\'additionner deux textes entre guillemets', e.ligne,
          'En C++, "abc" + "def" ne colle pas les textes. Écrivez String("abc") + "def", ou faites deux print() à la suite.');
        if (op === '==' || op === '!=') {
          this.diag('alerte', e.ligne, 'compare-cstr', 'comparaison de deux textes avec « == »', 'Comparer deux textes char* avec == compare leurs adresses mémoire, pas leur contenu.', 'Utilisez strcmp(a, b) == 0 ou des String.');
          e.opTy = 'ptr'; return 'bool';
        }
      }
      if (op === '+' && (ENTIERS.has(tg) || ENTIERS.has(td))) {
        this.diag('alerte', e.ligne, 'texte-plus-nombre', '« "texte" + nombre » ne colle pas le nombre au texte',
          'En C++, un texte entre guillemets est une adresse en mémoire : y ajouter un nombre décale le début du texte (« "Distance" + 3 » donne « tance ») et peut afficher n\'importe quoi.',
          'Faites deux print() à la suite, ou écrivez String("Distance : ") + valeur.');
        e.opTy = 'ptr'; return 'cstr';
      }
      this.err(`opérandes invalides (${nt(tg)} et ${nt(td)}) pour l'opérateur « ${op} »`, e.ligne,
        op === '+' ? 'Pour assembler un texte et un nombre, utilisez String("texte") + nombre ou deux print().' : '');
    }
    for (const t of [tg, td]) if (!NUMERIQUES.has(t)) this.err(`opérandes invalides (${nt(tg)} et ${nt(td)}) pour l'opérateur « ${op} »`, e.ligne);
    if (op === '==' || op === '!=') { this.noterLecture(e.g, e.d, op); this.noterLecture(e.d, e.g, op); }
    if (op === '%' && (tg === 'float' || td === 'float')) this.err('opérateur « % » impossible avec un float', e.ligne, 'Le reste de division (%) ne fonctionne qu\'avec des entiers. Utilisez fmod() pour les float.');
    if (['&', '|', '^', '<<', '>>'].includes(op) && (tg === 'float' || td === 'float')) this.err(`opérateur « ${op} » impossible avec un float`, e.ligne);
    if (op === '<<' || op === '>>') { e.opTy = promu(tg); return e.opTy; }
    e.opTy = commun(tg, td);
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
      if ((op === '==' || op === '!=') && e.opTy === 'float' && (e.g.k === 'num' && e.g.flottant || e.d.k === 'num' && e.d.flottant)) {
        this.diag('info', e.ligne, 'egalite-float', 'égalité exacte entre nombres à virgule', 'Un float n\'est presque jamais exactement égal à une valeur (0.1 + 0.2 ≠ 0.3).', 'Comparez avec une marge : abs(a - b) < 0.01.');
      }
      if ((tg === 'uint' || tg === 'ulong') !== (td === 'uint' || td === 'ulong') && (e.g.k === 'un' || e.d.k === 'un' || (e.g.k === 'num' && e.g.v < 0) || (e.d.k === 'num' && e.d.v < 0))) {
        this.diag('alerte', e.ligne, 'signe', 'comparaison entre un nombre signé et non signé', 'Le nombre négatif est converti en un très grand nombre positif : la comparaison donne un résultat inattendu.', '');
      }
      return 'bool';
    }
    return e.opTy;
  }

  verifsGlobales() {
    const m = this.appelsMethodes;
    const a = cle => m.has(cle);
    for (const o of this.objets) {
      const n = o.nom;
      if (o.cls === 'LiquidCrystal_I2C' && !a(n + '.init') && !a(n + '.begin')) {
        this.diag('erreur', o.ligne, 'lcd-init', `l'écran « ${n} » n'est jamais initialisé`,
          'Sans lcd.init() (ou lcd.begin()), l\'écran reste avec une ligne de rectangles noirs et n\'affiche rien.', `Ajoutez ${n}.init(); dans setup().`);
      }
      if (o.cls === 'LiquidCrystal_I2C' && (a(n + '.init') || a(n + '.begin')) && !a(n + '.backlight') && !a(n + '.setBacklight')) {
        this.diag('alerte', o.ligne, 'lcd-backlight', `rétroéclairage de « ${n} » jamais allumé`,
          'Avec la bibliothèque LiquidCrystal_I2C, init() éteint le rétroéclairage : l\'écran reste sombre, le texte se lit très mal.', `Ajoutez ${n}.backlight(); juste après ${n}.init();`);
      }
      if ((o.cls === 'LiquidCrystal' || o.cls === 'Adafruit_LiquidCrystal') && !a(n + '.begin')) {
        this.diag('erreur', o.ligne, 'lcd-begin', `l'écran « ${n} » n'est jamais initialisé`, 'Il faut appeler lcd.begin(16, 2); dans setup().', `Ajoutez ${n}.begin(16, 2); dans setup().`);
      }
      if (o.cls === 'Servo' && !a(n + '.attach')) this.diag('erreur', o.ligne, 'servo-attach', `servomoteur « ${n} » jamais attaché à une broche`, 'Sans attach(), le servomoteur ne reçoit aucun signal.', `Ajoutez ${n}.attach(9); dans setup().`);
      if (o.cls === 'HX711' && !a(n + '.begin')) this.diag('erreur', o.ligne, 'hx-begin', `HX711 « ${n} » jamais démarré`, 'Il faut indiquer les broches avec begin(DT, SCK).', `Ajoutez ${n}.begin(DT, SCK); dans setup().`);
      if (o.cls === 'DHT' && !a(n + '.begin')) this.diag('alerte', o.ligne, 'dht-begin', `capteur « ${n} » : begin() manquant`, 'Sans dht.begin(), la broche n\'est pas préparée et les premières lectures échouent (nan).', `Ajoutez ${n}.begin(); dans setup().`);
      if (o.cls === 'DHT' && (a(n + '.readTemperature') || a(n + '.readHumidity')) && !m.has('__isnan')) {
        const lignes = [...(m.get(n + '.readTemperature') || []), ...(m.get(n + '.readHumidity') || [])];
        if (!this.utiliseIsnan) this.diag('info', lignes[0], 'dht-nan', 'lecture DHT sans vérification', 'Si le capteur ne répond pas (fil mal branché, lecture trop rapprochée), readTemperature() renvoie « nan » (pas un nombre) et l\'écran affiche « nan ».',
          'Testez : if (isnan(t) || isnan(h)) { lcd.print("Erreur capteur"); return; }');
      }
      if (o.cls === 'Adafruit_BMP085' && !a(n + '.begin')) this.diag('erreur', o.ligne, 'bmp-begin', `capteur « ${n} » : begin() manquant`, 'Sans bmp.begin(), le capteur n\'est pas étalonné : les pressions lues sont fausses.', `Ajoutez if (!${n}.begin()) { … } dans setup().`);
      if ((o.cls === 'RTC_DS3231' || o.cls === 'RTC_DS1307') && !a(n + '.adjust')) {
        this.diag('alerte', o.ligne, 'rtc-jamais-reglee', 'l\'horloge DS3231 n\'est jamais mise à l\'heure',
          'Un module DS3231 neuf (ou dont la pile a été retirée) démarre au 1er janvier 2000 à 00:00. Sans rtc.adjust(), il n\'affichera jamais la bonne heure et les rappels ne se déclencheront pas au bon moment.',
          `Dans setup() : if (${n}.lostPower()) { ${n}.adjust(DateTime(F(__DATE__), F(__TIME__))); }`);
      }
    }
    const serialUtil = [...m.keys()].some(k => /^Serial\.(print|println|write|read|available|parseInt)/.test(k));
    if (serialUtil && !a('Serial.begin')) {
      const l = [...m.entries()].find(([k]) => /^Serial\./.test(k))[1][0];
      this.diag('alerte', l, 'serial-begin', 'Serial utilisé sans Serial.begin()', 'Sans Serial.begin(9600); dans setup(), rien n\'apparaît dans le moniteur série.', 'Ajoutez Serial.begin(9600); au début de setup().');
    }
  }
}

/* ---------------------------------------------------------------------
   Estimation mémoire (comme le message de l'IDE Arduino)
   --------------------------------------------------------------------- */
function estimerMemoire(an, nbNoeuds) {
  const inc = an.includes;
  let flash = 444 + nbNoeuds * 5 + an.litteraux;
  let ram = 9 + (an.ramGlobales || 0) + an.litteraux;
  const libs = { Wire: [1900, 210], LiquidCrystal_I2C: [1300, 12], LiquidCrystal: [1100, 15], Adafruit_LiquidCrystal: [1500, 20],
    Servo: [1000, 55], HX711: [700, 12], DHT: [1100, 15], Adafruit_BMP085: [2600, 30], RTClib: [2000, 10] };
  for (const [b, [f, r]] of Object.entries(libs)) if (inc.has(b) || (b === 'Wire' && an.wire)) { flash += f; ram += r; }
  if ([...an.appelsMethodes.keys()].some(k => k.startsWith('Serial.'))) { flash += 1500; ram += 175; }
  return { flash: Math.round(flash), ram: Math.round(ram) };
}

function compter(n) {
  if (!n || typeof n !== 'object') return 0;
  if (Array.isArray(n)) return n.reduce((s, x) => s + compter(x), 0);
  let c = n.k ? 1 : 0;
  for (const k in n) if (k !== 'sym' && k !== 'ty' && typeof n[k] === 'object') c += compter(n[k]);
  return c;
}

/* ---------------------------------------------------------------------
   Point d'entrée : compiler(texte) -> { ok, prog, diags, erreur, memoire }
   --------------------------------------------------------------------- */
function compiler(source) {
  const diags = [];
  try {
    const jetons = lexer(source);
    const pp = pretraiter(jetons, diags);
    const classes = new Set(Object.keys(CLASSES).filter(c => !CLASSES[c].interne));
    const parseur = new Parseur(pp.jetons, classes);
    const prog = parseur.programme();
    const an = new Analyseur(prog, pp, diags);
    an.utiliseIsnan = /\bisnan\s*\(/.test(source);
    an.analyser();
    const memoire = estimerMemoire(an, compter(prog.fonctions.size ? [...prog.fonctions.values()] : []));
    return { ok: true, prog, diags, memoire, broches: an.broches, lectures: an.lectures, objets: an.objets, includes: pp.includes, methodes: an.appelsMethodes };
  } catch (e) {
    if (e instanceof ErreurCompil) return { ok: false, erreur: e, diags };
    throw e;
  }
}

return { compiler, lexer, ErreurCompil, CLASSES, FONCTIONS, CONSTANTES, ENTIERS, NUMERIQUES, commun, promu, nomType, TAILLE, versOctets };
})();

if (typeof module !== 'undefined') module.exports = Langage;
