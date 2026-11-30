'use strict';
/* =====================================================================
   Simulateur Arduino STI2D — app.js
   Interface : éditeur, téléversement / exécution, montage (carte + fils),
   câblage, diagnostic réel / simulation, fiche projet, moniteur série.
   ===================================================================== */
(() => {
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const { Carte, TYPES, creer, LBL, IDX, h, fmt } = Composants;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------------- Stockage local ---------------- */
const PREFIXE = 'simArduino.v1.';
const lire = (cle, def) => { try { const v = localStorage.getItem(PREFIXE + cle); return v === null ? def : JSON.parse(v); } catch (e) { return def; } };
const ecrire = (cle, v) => { try { localStorage.setItem(PREFIXE + cle, JSON.stringify(v)); } catch (e) { /* stockage plein ou bloqué */ } };

/* ---------------- État ---------------- */
const E = {
  projet: null, carte: null, compil: null, diagsCablage: [], version: 'origine',
  vm: null, gen: null, marche: false, pause: false, vitesse: 1, tR0: 0, tV0: 0, tPrec: 0, lent: false,
  dernierCompil: null, ongletMontage: 'montage', voirFils: lire('voirFils', true),
};
const ta = $('#code'), pre = $('#coloration'), gout = $('#gouttiere');
const LH = 20, PAD = 8;

/* ---------------- Son (buzzers) ---------------- */
const audio = {
  ctx: null, sons: new Map(), muet: lire('muet', false),
  activer() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; } }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  regler(id, f, vol) {
    if (!this.ctx || this.muet || !f || !vol) { this.couper(id); return; }
    let s = this.sons.get(id);
    const t = this.ctx.currentTime;
    if (!s) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'square'; g.gain.value = 0; o.connect(g).connect(this.ctx.destination); o.start();
      s = { o, g }; this.sons.set(id, s);
    }
    s.o.frequency.setTargetAtTime(Math.min(f, 8000), t, 0.005);
    s.g.gain.setTargetAtTime(0.035 * vol, t, 0.01);
  },
  couper(id) { const s = this.sons.get(id); if (s) { try { s.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01); s.o.stop(this.ctx.currentTime + 0.1); } catch (e) { } this.sons.delete(id); } },
  tout() { for (const id of [...this.sons.keys()]) this.couper(id); },
  clic() {
    if (!this.ctx || this.muet) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.type = 'square'; o.frequency.value = 180; g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + 0.05);
  }
};

/* =====================================================================
   PROJETS
   ===================================================================== */
function remplirProjets() {
  const sel = $('#choixProjet');
  sel.innerHTML = '';
  const g1 = h('optgroup', { label: 'Projets du dossier Arduino' }), g2 = h('optgroup', { label: 'Exemples et outils' });
  for (const p of Projets) (p.exemple ? g2 : g1).append(h('option', { value: p.id }, `${p.icone} ${esc(p.titre)}`));
  sel.append(g1, g2);
  sel.addEventListener('change', () => ouvrirProjet(sel.value));
}

function nouvelleCarte() {
  const c = new Carte();
  c.realiste = $('#modeReel').checked;
  c.vcc = c.realiste ? 4.85 : 5.0;
  c.sousTension = false;
  c.surDiag = planifierDiag;
  c.surSerie = recevoirSerie;
  c.surAlim = on => { if (on) { mettreSousTension(); if (E.dernierCompil) demarrerVM(E.dernierCompil); } else couperAlim('Interrupteur sur ARRÊT : la carte n\'est plus alimentée.'); };
  c.surClic = () => audio.clic();
  return c;
}

function ouvrirProjet(id) {
  arreterVM(); couperAlim();
  const p = Projets.find(x => x.id === id) || Projets[0];
  E.projet = p;
  $('#choixProjet').value = p.id;
  const s = lire('projet.' + p.id, null);
  E.carte = nouvelleCarte();
  const comps = s && Array.isArray(s.comps) ? s.comps : p.composants;
  for (const c of comps) { try { E.carte.ajouter(creer(c.type, c.id, c.props, c.fils, c.nom)); } catch (e) { console.warn(e); } }
  if (!(s && s.comps) && p.reglages) for (const [cid, r] of Object.entries(p.reglages)) { const c = E.carte.comp(cid); if (c) Object.assign(c, r); }
  ta.value = s && typeof s.code === 'string' ? s.code : p.codeOrigine;
  E.version = s && s.version ? s.version : 'origine';
  ta.scrollTop = 0;
  E.dernierCompil = null;
  majVersion();
  $('#nomFichier').textContent = p.id + '.ino';
  ecrire('dernier', p.id);
  viderSerie();
  sortie(`<span class="inf">Projet « ${esc(p.titre)} » chargé. Cliquez sur ▶ Téléverser pour lancer le programme.</span>`, true);
  colorer();
  construireMontage();
  construireCablage();
  construireFiche();
  verifier(false);
}

function sauverProjet() {
  clearTimeout(sauverProjet.t);
  sauverProjet.t = setTimeout(() => {
    if (!E.projet) return;
    ecrire('projet.' + E.projet.id, {
      code: ta.value, version: E.version,
      comps: E.carte.comps.map(c => ({ type: c.type, id: c.id, nom: c.nom, props: c.props, fils: c.fils }))
    });
  }, 300);
}

function majVersion() {
  const et = $('#etiquetteVersion');
  const v = E.version;
  et.className = 'etiquette-version ' + v;
  et.textContent = v === 'origine' ? 'code de la fiche' : v === 'corrige' ? 'code corrigé' : 'modifié';
  $('#btnCodeCorrige').classList.toggle('cache', !E.projet.codeCorrige);
}

function chargerCode(quel) {
  const p = E.projet;
  const code = quel === 'corrige' ? p.codeCorrige : p.codeOrigine;
  if (!code) return;
  if (E.version === 'perso' && !confirm('Remplacer votre programme modifié ?')) return;
  ta.value = code; E.version = quel; majVersion(); colorer(); sauverProjet(); verifier(false);
}

/* =====================================================================
   ÉDITEUR (coloration, numéros de ligne, raccourcis)
   ===================================================================== */
const MOTS = {
  kw: new Set(['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'sizeof', 'true', 'false', 'const', 'static', 'volatile', 'enum', 'struct', 'class', 'new']),
  type: new Set(['void', 'int', 'long', 'short', 'unsigned', 'signed', 'char', 'float', 'double', 'bool', 'boolean', 'byte', 'word', 'String', 'size_t', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t',
    'LiquidCrystal_I2C', 'LiquidCrystal', 'Adafruit_LiquidCrystal', 'Servo', 'HX711', 'DHT', 'Adafruit_BMP085', 'RTC_DS3231', 'RTC_DS1307', 'DateTime']),
  cst: new Set(['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'HEX', 'DEC', 'BIN', 'PI', 'CHANGE', 'RISING', 'FALLING', 'DHT11', 'DHT22', 'Serial', 'Wire']),
};
function surligner(src) {
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b\d[\w.]*|\.\d+)|([A-Za-z_]\w*)(\s*\()?/gm;
  let out = '', i = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(i, m.index));
    const t = m[0];
    if (m[1]) out += `<span class="hl-com">${esc(t)}</span>`;
    else if (m[2]) out += `<span class="hl-str">${esc(t)}</span>`;
    else if (m[3]) out += `<span class="hl-pp">${esc(t)}</span>`;
    else if (m[4]) out += `<span class="hl-num">${esc(t)}</span>`;
    else {
      const id = m[5], suite = m[6] || '';
      const cl = MOTS.kw.has(id) ? 'hl-kw' : MOTS.type.has(id) ? 'hl-type' : MOTS.cst.has(id) ? 'hl-cst' : (suite && (Langage.FONCTIONS[id] || /^(print|println|begin|init|write|read|setCursor|clear|backlight|attach|tare|get_units|set_scale|now|adjust|readTemperature|readHumidity|readPressure)$/.test(id))) ? 'hl-fn' : '';
      out += cl ? `<span class="${cl}">${id}</span>${esc(suite)}` : esc(t);
    }
    i = m.index + t.length;
    if (t.length === 0) re.lastIndex++;
  }
  return out + esc(src.slice(i));
}
let marques = { err: 0, alt: new Set(), exec: 0 };
function colorer() {
  pre.innerHTML = surligner(ta.value) + '\n';
  majGouttiere();
  synchro();
}
function majGouttiere() {
  const n = ta.value.split('\n').length;
  let s = '';
  for (let i = 1; i <= n; i++) s += `<div data-l="${i}" class="${i === marques.err ? 'err' : marques.alt.has(i) ? 'alt' : ''}">${i}</div>`;
  gout.innerHTML = s;
  gout.scrollTop = ta.scrollTop;
}
function synchro() {
  pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gout.scrollTop = ta.scrollTop;
  placerBarre($('#ligneErreur'), marques.err);
  placerBarre($('#ligneExec'), marques.exec);
}
function placerBarre(el, l) {
  if (!l) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.style.top = (PAD + (l - 1) * LH - ta.scrollTop) + 'px';
}
function allerLigne(l) {
  if (!l) return;
  const lignes = ta.value.split('\n');
  let pos = 0;
  for (let i = 0; i < l - 1 && i < lignes.length; i++) pos += lignes[i].length + 1;
  ta.focus();
  ta.setSelectionRange(pos, pos + (lignes[l - 1] || '').length);
  ta.scrollTop = Math.max(0, (l - 4) * LH);
  synchro();
}
let colTimer = 0;
ta.addEventListener('input', () => {
  if (E.version !== 'perso') { E.version = 'perso'; majVersion(); }
  cancelAnimationFrame(colTimer); colTimer = requestAnimationFrame(colorer);
  sauverProjet();
  clearTimeout(ta.tVerif); ta.tVerif = setTimeout(() => verifier(false), 900);
});
ta.addEventListener('scroll', synchro);
gout.addEventListener('click', e => { const l = +e.target.dataset.l; if (l) allerLigne(l); });
ta.addEventListener('keydown', e => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const d = ta.selectionStart, f = ta.selectionEnd;
    if (d === f && !e.shiftKey) { ta.setRangeText('  ', d, f, 'end'); }
    else {
      const debLigne = ta.value.lastIndexOf('\n', d - 1) + 1;
      const bloc = ta.value.slice(debLigne, f);
      const nv = e.shiftKey ? bloc.replace(/^ {1,2}/gm, '') : bloc.replace(/^/gm, '  ');
      ta.setRangeText(nv, debLigne, f, 'select');
    }
    ta.dispatchEvent(new Event('input'));
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault(); televerser();
  } else if (e.key === 'Enter') {
    const d = ta.selectionStart;
    const debLigne = ta.value.lastIndexOf('\n', d - 1) + 1;
    const ligne = ta.value.slice(debLigne, d);
    let ind = /^\s*/.exec(ligne)[0];
    if (/\{\s*$/.test(ligne)) ind += '  ';
    e.preventDefault();
    ta.setRangeText('\n' + ind, d, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input'));
  } else if (e.key === '}' && /^\s+$/.test(ta.value.slice(ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1, ta.selectionStart))) {
    const d = ta.selectionStart, deb = ta.value.lastIndexOf('\n', d - 1) + 1;
    const ind = ta.value.slice(deb, d);
    ta.setRangeText(ind.slice(0, Math.max(0, ind.length - 2)), deb, d, 'end');
  } else if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey)) {
    e.preventDefault(); sauverProjet(); verifier(true);
  }
});

/* =====================================================================
   SORTIE (messages de compilation)
   ===================================================================== */
function sortie(html, vider) {
  const s = $('#sortie');
  if (vider) s.innerHTML = '';
  s.insertAdjacentHTML('beforeend', `<div>${html}</div>`);
  s.scrollTop = s.scrollHeight;
}
$('#sortie').addEventListener('click', e => { const l = e.target.dataset && +e.target.dataset.l; if (l) allerLigne(l); });
const lienLigne = l => l ? `<a data-l="${l}">ligne ${l}</a>` : '';

/* =====================================================================
   COMPILATION + VÉRIFICATIONS DU CÂBLAGE
   ===================================================================== */
function verifier(afficher) {
  const r = Langage.compiler(ta.value);
  E.compil = r;
  marques.err = r.ok ? 0 : r.erreur.ligne;
  marques.alt = new Set(r.diags.filter(d => d.niv !== 'info').map(d => d.ligne));
  majGouttiere(); synchro();
  if (afficher) {
    if (!r.ok) {
      sortie(`<span class="err">Erreur de compilation ${lienLigne(r.erreur.ligne)} : ${esc(r.erreur.message)}</span>${r.erreur.aide ? `<span class="aide">💡 ${esc(r.erreur.aide)}</span>` : ''}<span class="inf">Le programme n'a pas été téléversé.</span>`, true);
      allerLigne(r.erreur.ligne);
      basOnglet('sortie');
    } else {
      const m = r.memoire;
      const pf = Math.round(m.flash / 32256 * 100), pr = Math.round(m.ram / 2048 * 100);
      let html = `<span class="ok">Compilation terminée.</span><br><span class="inf">Le croquis utilise environ ${m.flash} octets (${pf} %) de l'espace de stockage (maximum 32 256). Les variables globales utilisent environ ${m.ram} octets (${pr} %) de mémoire dynamique (maximum 2 048).</span>`;
      if (pr > 75) html += `<br><span class="alt">Attention : peu de mémoire disponible, des problèmes de stabilité peuvent survenir. Utilisez F("…") pour les textes affichés.</span>`;
      const nb = r.diags.filter(d => d.niv !== 'info').length;
      if (nb) html += `<br><span class="alt">${nb} avertissement${nb > 1 ? 's' : ''} : voir l'onglet « Réel / simulation ».</span>`;
      sortie(html, true);
    }
  }
  verifierCablage();
  majDiag();
  return r;
}

const SIGNAUX_SORTIE = { led: ['A'], buzzer: ['P'], relais: ['IN'], servo: ['SIG'] };
function verifierCablage() {
  const d = [], carte = E.carte, r = E.compil;
  carte.calculerNets();
  const ajout = (niv, code, titre, texte, solution, ligne) => d.push({ niv, code, titre, texte, solution, ligne: ligne || 0, src: 'câblage' });
  const lbl = p => LBL[p];
  const usage = new Map();
  const noter = (p, fn, ligne) => { if (p === undefined || p === null || isNaN(p)) return; if (!usage.has(p)) usage.set(p, []); usage.get(p).push({ fn, ligne }); };
  const viaLib = new Set();
  let i2cCode = false;
  if (r && r.ok) {
    for (const b of r.broches) {
      let p = b.broche;
      if (p === undefined) continue;
      if (b.fn === 'analogRead' && p < 14) p += 14;
      if (b.fn === 'pinMode' && b.val === 0 && false) continue;
      noter(p, b.fn, b.ligne);
    }
    for (const o of r.objets) {
      if (o.cls === 'LiquidCrystal') {
        const a = o.args;
        const pins = a.length === 6 ? a : a.length === 7 ? [a[0], a[1], a[2], ...a.slice(3)] : a;
        for (const p of pins) if (p !== undefined) { viaLib.add(p); noter(p, 'LiquidCrystal', o.ligne); }
      }
      if (o.cls === 'DHT' && o.args[0] !== undefined) { viaLib.add(o.args[0]); noter(o.args[0], 'DHT', o.ligne); }
      if (['LiquidCrystal_I2C', 'Adafruit_LiquidCrystal', 'RTC_DS3231', 'RTC_DS1307', 'Adafruit_BMP085'].includes(o.cls)) i2cCode = true;
    }
    if (r.includes && r.includes.has('Wire')) i2cCode = true;
  }
  const ecrites = [...usage.entries()].filter(([, u]) => u.some(x => ['digitalWrite', 'analogWrite', 'tone', 'servo'].includes(x.fn)));
  const lues = [...usage.entries()].filter(([, u]) => u.some(x => ['digitalRead', 'analogRead', 'pulseIn', 'pulseInLong'].includes(x.fn)));
  const vides = [];
  if (r && r.ok) {
    for (const [p, u] of ecrites) {
      const n = carte.net(lbl(p));
      if (!n || !n.comps.length) { vides.push(p); }
    }
    for (const [p, u] of lues) {
      const n = carte.net(lbl(p));
      if (!n || !n.comps.length) ajout('alerte', 'lu-vide-' + p, `le programme lit ${lbl(p)} mais rien n'y est branché`, `Le code lit la broche ${lbl(p)} (${u[0].fn}), mais aucun composant n'est relié à ${lbl(p)} dans le câblage : la valeur lue sera n'importe quoi.`, 'Vérifiez le numéro de broche dans le code et dans le câblage.', u[0].ligne);
    }
  }
  // Composants branchés sur des broches que le code n'utilise pas
  const nonUtilises = [];
  for (const c of carte.comps) {
    for (const b of c.def.broches) {
      const cible = c.fils[b.id];
      if (!(cible in IDX)) continue;
      const p = IDX[cible];
      if (p === 18 || p === 19) { if (c.repondI2C) continue; }
      if (c.type === 'lcd_par' || c.type === 'hx711' && false) continue;
      if (r && r.ok && !usage.has(p) && !viaLib.has(p)) {
        if (c.type === 'hx711' && r.broches.some(x => x.fn.startsWith('hx711'))) continue;
        nonUtilises.push({ c, b, p });
      }
    }
  }
  for (const p of vides) {
    const u = usage.get(p);
    const candidats = nonUtilises.filter(x => SIGNAUX_SORTIE[x.c.type] && SIGNAUX_SORTIE[x.c.type].includes(x.b.id));
    ajout('erreur', 'ecrit-vide-' + p, `le programme commande ${lbl(p)}, mais rien n'y est branché`,
      `Le code agit sur la broche ${lbl(p)} (${u.find(x => x.fn !== 'pinMode').fn}, ${lienTexte(u[0].ligne)}) alors que le câblage ne relie aucun composant à ${lbl(p)}.` + (candidats.length ? ` Dans le câblage, ${candidats.map(x => `« ${x.c.nom} » est sur ${lbl(x.p)}`).join(', ')}.` : ''),
      candidats.length ? `Mettez le code et le câblage d'accord : soit changez le numéro de broche dans le code, soit déplacez le fil.` : 'Vérifiez le numéro de broche.', u[0].ligne);
  }
  for (const { c, b, p } of nonUtilises) {
    const sortieComp = SIGNAUX_SORTIE[c.type] && SIGNAUX_SORTIE[c.type].includes(b.id);
    ajout(sortieComp ? 'erreur' : 'alerte', 'non-utilise-' + c.id + b.id, `« ${c.nom} » est branché sur ${lbl(p)}, mais le code n'utilise jamais ${lbl(p)}`,
      `La broche ${b.nom} de « ${c.nom} » est reliée à ${lbl(p)}, mais aucune ligne du programme n'utilise ${lbl(p)}. ${sortieComp ? 'Sur le vrai montage, ce composant ne fera rien.' : 'Ce composant est ignoré par le programme.'}`,
      'Vérifiez le tableau des connexions et les numéros de broches du code.');
  }
  // Capteurs actifs à l'état bas
  if (r && r.ok) {
    for (const lec of r.lectures) {
      const n = carte.net(lbl(lec.broche));
      if (!n) continue;
      const pl = n.comps.find(([c, b]) => c.type === 'pluie' && b === 'DO');
      const autres = r.lectures.filter(x => x.broche === lec.broche && x.valeur === 0);
      if (pl && lec.valeur === 1 && !autres.length) {
        ajout('erreur', 'pluie-inverse', 'le capteur de pluie fonctionne à l\'envers de ce que suppose le code',
          `Le code compare la sortie DO du capteur de pluie à HIGH (${lienTexte(lec.ligne)}). Sur les vrais modules (comparateur LM393), DO passe à LOW quand la plaque est MOUILLÉE et reste à HIGH par temps sec. Si ce test veut dire « il pleut », le système réagit par temps sec.`,
          'Testez « digitalRead(capteur) == LOW » pour détecter la pluie.', lec.ligne);
      }
    }
  }
  // Composants
  const adrs = new Map();
  for (const c of carte.comps) {
    const def = c.def;
    const alimB = def.broches.find(b => /^(VCC|VDD)$/.test(b.id));
    const gndB = def.broches.find(b => /^(GND|VSS)$/.test(b.id));
    if (alimB && gndB && c.type !== 'source') {
      const nv = carte.net(c.id + '.' + alimB.id), ng = carte.net(c.id + '.' + gndB.id);
      const okV = nv && nv.rails.some(x => x !== 'GND'), okG = ng && ng.rails.includes('GND');
      if (!okV || !okG) ajout('erreur', 'alim-' + c.id, `« ${c.nom} » n'est pas alimenté`, `${!okV ? `${alimB.nom} n'est pas relié au 5V` : ''}${!okV && !okG ? ' et ' : ''}${!okG ? `${gndB.nom} n'est pas relié au GND` : ''} : le composant ne fonctionne pas.`, `Reliez ${alimB.nom} → 5V et ${gndB.nom} → GND.`);
      else if (nv.rails.includes('3V3') && ['lcd_i2c', 'lcd_par', 'servo', 'hcsr04', 'relais'].includes(c.type)) ajout('alerte', 'alim33-' + c.id, `« ${c.nom} » alimenté en 3,3 V`, 'Ce composant a besoin de 5 V : en 3,3 V il fonctionne mal ou pas du tout (écran vide, capteur muet).', 'Reliez son alimentation au 5V.');
    }
    if (c.type === 'led' && (+c.props.R || 0) < 100) ajout('erreur', 'led-r-' + c.id, `« ${c.nom} » sans résistance suffisante (${c.props.R || 0} Ω)`, 'Une LED branchée directement sur une broche laisse passer un courant énorme : la LED grille et la broche de l\'Arduino peut être détruite.', 'Mettez une résistance de 220 Ω (ou 330 Ω) en série avec la LED.');
    if (c.repondI2C) {
      if (!c.busOk()) ajout('erreur', 'i2c-bus-' + c.id, `« ${c.nom} » : SDA et SCL mal branchés`, `Sur Arduino Uno, le bus I2C est sur SDA → A4 et SCL → A5. Ici SDA → ${c.fils.SDA || 'rien'}, SCL → ${c.fils.SCL || 'rien'}.`, 'Reliez SDA à A4 et SCL à A5 (sans les inverser).');
      const a = c.type === 'lcd_i2c' ? c.adresse() : c.type === 'bmp180' ? 0x77 : 0x68;
      if (adrs.has(a)) ajout('alerte', 'i2c-double', 'deux modules I2C à la même adresse', `« ${adrs.get(a)} » et « ${c.nom} » répondent tous les deux à 0x${a.toString(16)} : conflit sur le bus.`, 'Changez l\'adresse d\'un des modules (cavaliers A0–A2).');
      adrs.set(a, c.nom);
    }
    if (c.type === 'lcd_par') {
      const v0 = carte.net(c.id + '.V0');
      if (!v0 || (v0.comps.length <= 1 && !v0.rails.length)) ajout('alerte', 'v0-' + c.id, 'écran LCD : V0 (contraste) non branché', 'Sans tension sur V0, le contraste est mauvais : l\'écran paraît vide même si le programme fonctionne.', 'Reliez V0 au curseur d\'un potentiomètre de 10 kΩ (ou au GND via une résistance de 1 à 2 kΩ).');
    }
    if (c.type === 'source') {
      const g = carte.net(c.id + '.GND');
      if (!g || !g.rails.includes('GND')) ajout('erreur', 'masse-commune', 'masse non commune', 'Le moins (−) de la tension à mesurer n\'est pas relié au GND de l\'Arduino : la tension sur A0 n\'a pas de référence, la mesure est fausse.', 'Reliez la masse de la source au GND de l\'Arduino.');
    }
    if (c.type === 'inter' && c.props.role !== 'contact' && E.projet && E.projet.id === 'multimetre') {
      ajout('info', 'vin-5v', 'interrupteur : ne pas relier 5V à VIN', 'Le tableau de la fiche propose « interrupteur entre 5V et VIN ». VIN demande au moins 7 V (régulateur) : alimenter VIN avec 5 V donne une carte sous-alimentée (≈ 3,8 V) et des mesures fausses.', 'Placez l\'interrupteur sur l\'alimentation externe (pile 9 V ou bloc 7–12 V vers le jack ou VIN).');
    }
    for (const b of def.broches) if (c.fils[b.id] === 'D0' || c.fils[b.id] === 'D1') ajout('alerte', 'd01-' + c.id, `« ${c.nom} » branché sur ${c.fils[b.id]}`, 'D0 (RX) et D1 (TX) servent au téléversement et au moniteur série : un composant branché dessus peut empêcher de téléverser.', 'Utilisez une autre broche.');
  }
  // Vérifications croisées code / câblage
  if (r && r.ok) {
    for (const o of r.objets) {
      if (o.cls === 'LiquidCrystal' && o.args.length === 6) {
        const lcd = carte.comps.find(c => c.type === 'lcd_par');
        if (lcd) {
          const noms = ['RS', 'E', 'D4', 'D5', 'D6', 'D7'];
          const diff = noms.map((n, k) => [n, o.args[k], lcd.pinArduino(n)]).filter(([, a, p]) => a !== undefined && a !== p);
          if (diff.length) ajout('erreur', 'lcd-par-code', 'LiquidCrystal lcd(…) ne correspond pas au câblage', 'Différences : ' + diff.map(([n, a, p]) => `${n} → code ${LBL[a] || a}, fil ${p >= 0 ? LBL[p] : 'non branché'}`).join(' ; ') + '.', 'L\'ordre est : LiquidCrystal lcd(RS, E, D4, D5, D6, D7);', o.ligne);
        }
      }
      if (o.cls === 'DHT') {
        const dht = carte.comps.find(c => c.type === 'dht');
        if (dht && o.args[0] !== undefined && dht.pinArduino('DATA') !== o.args[0]) ajout('erreur', 'dht-broche', 'DHT : broche du code ≠ câblage', `Le code lit le DHT sur ${LBL[o.args[0]]}, mais DATA est branché sur ${dht.fils.DATA || 'rien'}.`, '', o.ligne);
        if (dht && o.args[1] !== undefined && ((o.args[1] === 11) !== (dht.props.modele === 'DHT11'))) ajout('alerte', 'dht-type', 'DHT : type du code ≠ capteur', `Le code indique DHT${o.args[1]} et le capteur est un ${dht.props.modele} : valeurs fausses.`, '', o.ligne);
      }
    }
    const sv = r.broches.filter(b => b.fn === 'servo');
    const servo = carte.comps.find(c => c.type === 'servo');
    if (servo && sv.length && sv.every(b => b.broche !== servo.pinArduino('SIG'))) ajout('erreur', 'servo-broche', 'servomoteur : broche du code ≠ câblage', `Le code attache le servomoteur à ${LBL[sv[0].broche]}, le fil signal est sur ${servo.fils.SIG || 'rien'}.`, '', sv[0].ligne);
    const hdt = r.broches.find(b => b.fn === 'hx711-dt'), hsck = r.broches.find(b => b.fn === 'hx711-sck');
    const hx = carte.comps.find(c => c.type === 'hx711');
    if (hx && hdt && hsck && hdt.broche !== undefined && (hdt.broche !== hx.pinArduino('DT') || hsck.broche !== hx.pinArduino('SCK'))) ajout('erreur', 'hx-broches', 'HX711 : broches du code ≠ câblage', `Le code : DT = ${LBL[hdt.broche]}, SCK = ${LBL[hsck.broche]}. Le câblage : DT → ${hx.fils.DT}, SCK → ${hx.fils.SCK}. Le programme restera bloqué en attendant le module.`, '', hdt.ligne);
    const bz = carte.comps.filter(c => c.type === 'buzzer' && c.props.sorte === 'actif');
    for (const b of bz) {
      const p = b.pinArduino('P');
      if (p >= 0 && (usage.get(p) || []).some(x => x.fn === 'tone')) ajout('info', 'tone-actif-' + b.id, `tone() sur un buzzer actif (« ${b.nom} »)`, 'Un buzzer actif contient son propre oscillateur : il sonne avec digitalWrite(HIGH). Avec tone(), il grésille au lieu de jouer la note.', 'Utilisez digitalWrite, ou un buzzer passif si vous voulez choisir la fréquence.');
    }
  }
  E.diagsCablage = d;
}
const lienTexte = l => l ? `ligne ${l}` : '';

/* =====================================================================
   EXÉCUTION
   ===================================================================== */
function mettreSousTension() {
  const c = E.carte;
  c.sousTension = true;
  c.cablageModifie();
  for (const comp of c.comps) { comp.eteindre(); if (comp.type === 'pir') comp.tAlim = 0; }
}
function couperAlim(msg) {
  arreterVM();
  const c = E.carte;
  if (!c) return;
  c.sousTension = false;
  c.reinitialiser();
  for (const comp of c.comps) comp.eteindre();
  audio.tout();
  majBoutons();
  if (msg) sortie(`<span class="inf">${esc(msg)}</span>`);
}
function arreterVM() {
  E.marche = false; E.pause = false; E.vm = null; E.gen = null;
  marques.exec = 0; synchro();
  majBoutons();
}

function televerser() {
  audio.activer();
  const r = verifier(true);
  if (!r.ok) return;
  arreterVM();
  const inter = E.carte.comps.find(c => c.type === 'inter' && c.props.role !== 'contact');
  if (inter && !inter.ferme) {
    sortie('<span class="alt">L\'interrupteur d\'alimentation est sur ARRÊT : basculez-le sur MARCHE pour démarrer la carte.</span>');
    E.dernierCompil = r; return;
  }
  if (!E.carte.sousTension) mettreSousTension();
  E.carte.diags.clear();
  sortie('<span class="inf">Téléversement…</span>');
  E.televersement = performance.now();
  $('#btnTeleverser').disabled = true;
  setTimeout(() => {
    $('#btnTeleverser').disabled = false;
    sortie('<span class="ok">Téléversement terminé.</span>');
    E.dernierCompil = r;
    demarrerVM(r);
  }, E.carte.realiste ? 900 : 300);
}

function demarrerVM(r) {
  const carte = E.carte;
  if (!carte.sousTension) return;
  carte.reinitialiser();
  for (const c of carte.comps) c.reinitCarte(carte);
  carte.diags.clear();
  E.vm = new Machine.VM(r, carte);
  E.gen = E.vm.demarrer();
  E.marche = true; E.pause = false;
  E.tR0 = performance.now(); E.tV0 = 0; E.tPrec = 0; E.lent = false;
  serieTexte('\n');
  majBoutons(); majDiag();
}

function erreurExec(e) {
  const l = e.ligne || (E.vm && E.vm.ligne);
  if (e instanceof Machine.ErreurExec || e instanceof Langage.ErreurCompil) {
    sortie(`<span class="err">Le programme s'est arrêté ${lienLigne(l)} : ${esc(e.message)}</span>${e.aide ? `<span class="aide">💡 ${esc(e.aide)}</span>` : ''}`);
  } else {
    console.error(e);
    sortie(`<span class="err">Erreur interne du simulateur ${lienLigne(l)} : ${esc(e.message)}</span><span class="aide">Cette instruction n'est peut-être pas prise en charge par le simulateur.</span>`);
  }
  basOnglet('sortie');
  arreterVM();
  marques.exec = l; synchro();
}

function majBoutons() {
  $('#btnPause').disabled = !E.marche;
  $('#btnPause').textContent = E.pause ? '▶ Reprendre' : '⏸ Pause';
  $('#btnStop').disabled = !(E.carte && E.carte.sousTension);
}

function boucle(now) {
  requestAnimationFrame(boucle);
  const carte = E.carte;
  if (!carte) return;
  if (E.marche && !E.pause && E.vm) {
    const vm = E.vm;
    const cible = E.tV0 + (now - E.tR0) * 1000 * E.vitesse;
    vm.tStop = cible;
    const fin = performance.now() + 11;
    try {
      while (vm.t < cible) {
        vm.pas = 0;
        const x = E.gen.next();
        if (x.done) break;
        if (performance.now() > fin) break;
      }
    } catch (e) { erreurExec(e); return; }
    if (vm.t < cible - 150000) { E.tR0 = now; E.tV0 = vm.t; E.lent = true; } else if (vm.t >= cible) E.lent = false;
    const dt = Math.max(0, Math.min(0.25, (vm.t - E.tPrec) / 1e6));
    E.tPrec = vm.t;
    carte.maj(vm.t, dt);
    marques.exec = vm.ligne;
  } else {
    carte.maj(E.vm ? E.vm.t : 0, 0);
  }
  dessiner(now);
}

/* =====================================================================
   MONTAGE : carte Arduino Uno (SVG), cartes des composants, fils
   ===================================================================== */
const POS = {};
(() => {
  const haut = ['SCL', 'SDA', 'AREF', 'GND2', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8'];
  haut.forEach((n, i) => POS[n] = [128 + i * 14, 34]);
  ['D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'].forEach((n, i) => POS[n] = [272 + i * 14, 34]);
  ['NC', 'IOREF', 'RESET', '3V3', '5V', 'GND', 'GND3', 'VIN'].forEach((n, i) => POS[n] = [150 + i * 14, 258]);
  ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'].forEach((n, i) => POS[n] = [272 + i * 14, 258]);
})();
const NOM_BROCHE = { D3: '~3', D5: '~5', D6: '~6', D9: '~9', D10: '~10', D11: '~11', GND2: 'GND', GND3: 'GND', D0: 'RX0', D1: 'TX1' };
function svgCarte() {
  let pins = '';
  for (const [n, [x, y]] of Object.entries(POS)) {
    const lab = NOM_BROCHE[n] || n.replace(/^D/, '');
    const bas = y > 100;
    pins += `<g class="broche-uno" data-b="${n}"><rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="1.5" fill="#1b1b1b" stroke="#555" stroke-width=".8"/><rect class="etat" x="${x - 3}" y="${y - 3}" width="6" height="6" fill="#444"/>
      <text x="${x}" y="${bas ? y - 9 : y + 9}" font-size="7.2" font-weight="600" fill="#fff" text-anchor="start" transform="rotate(${bas ? -90 : 90} ${x} ${bas ? y - 9 : y + 9})" dy="2.5">${lab}</text></g>`;
  }
  return `<svg viewBox="0 0 400 290" role="img" aria-label="Carte Arduino Uno">
    <rect x="12" y="16" width="380" height="258" rx="12" fill="var(--pcb)" stroke="var(--pcb-bord)" stroke-width="2"/>
    <rect x="0" y="54" width="52" height="44" rx="3" fill="#b9bec6" stroke="#8a9099"/><rect x="6" y="62" width="40" height="28" fill="#9ca2ab"/>
    <rect x="0" y="198" width="44" height="38" rx="4" fill="#202226"/><circle cx="22" cy="217" r="9" fill="#3a3d43"/>
    <rect x="118" y="27" width="144" height="14" rx="2" fill="#141414"/><rect x="264" y="27" width="116" height="14" rx="2" fill="#141414"/>
    <rect x="140" y="251" width="116" height="14" rx="2" fill="#141414"/><rect x="264" y="251" width="88" height="14" rx="2" fill="#141414"/>
    <rect x="196" y="160" width="170" height="34" rx="3" fill="#1d1d1f"/><circle cx="204" cy="177" r="4" fill="#2c2c2e"/>
    <text x="281" y="181" font-size="9" fill="#9aa" text-anchor="middle">ATMEGA328P</text>
    <g transform="translate(250 112)"><circle cx="-14" cy="0" r="12" fill="none" stroke="#fff" stroke-width="3.2"/><circle cx="14" cy="0" r="12" fill="none" stroke="#fff" stroke-width="3.2"/><path d="M-19 0h10M9 0h10M14 -5v10" stroke="#fff" stroke-width="2.6"/></g>
    <text x="300" y="118" font-size="17" font-weight="800" fill="#fff" font-family="sans-serif">UNO</text>
    <text x="262" y="138" font-size="8" fill="#cde" font-family="sans-serif">ARDUINO</text>
    <text x="140" y="84" font-size="7" fill="#cde">DIGITAL (PWM ~)</text><text x="160" y="240" font-size="7" fill="#cde">POWER</text><text x="285" y="240" font-size="7" fill="#cde">ANALOG IN</text>
    <g id="ledON"><rect x="352" y="96" width="10" height="5" rx="1" fill="#2a3"/><text x="349" y="92" font-size="6.5" fill="#fff">ON</text></g>
    <g><rect id="ledL" x="104" y="64" width="9" height="5" rx="1" fill="#530"/><text x="94" y="69" font-size="6.5" fill="#fff">L</text>
       <rect id="ledTX" x="104" y="76" width="9" height="5" rx="1" fill="#530"/><text x="88" y="81" font-size="6.5" fill="#fff">TX</text>
       <rect id="ledRX" x="104" y="88" width="9" height="5" rx="1" fill="#530"/><text x="88" y="93" font-size="6.5" fill="#fff">RX</text></g>
    <g id="btnReset" style="cursor:pointer"><title>RESET : redémarre le programme</title><rect x="24" y="22" width="22" height="22" rx="3" fill="#ccc"/><circle cx="35" cy="33" r="7" fill="#d22"/></g>
    <text x="60" y="36" font-size="6.5" fill="#fff">RESET</text>
    ${pins}
  </svg>`;
}
const ANCRE = { GND: 'GND', '5V': '5V', '3V3': '3V3', VIN: 'VIN' };
function construireMontage() {
  const zone = $('#carteArduino');
  zone.innerHTML = svgCarte();
  zone.querySelector('#btnReset').addEventListener('click', () => {
    if (E.dernierCompil && E.carte.sousTension) { sortie('<span class="inf">RESET : le programme redémarre.</span>'); demarrerVM(E.dernierCompil); }
  });
  zone.querySelectorAll('.broche-uno').forEach(g => {
    g.addEventListener('pointerenter', e => infobulle(e, etatBroche(g.dataset.b)));
    g.addEventListener('pointerleave', () => infobulle(null));
  });
  E.brochesSvg = [...zone.querySelectorAll('.broche-uno')].map(g => ({ n: g.dataset.b, r: g.querySelector('.etat') }));
  const conteneur = $('#composants');
  conteneur.innerHTML = '';
  for (const c of E.carte.comps) conteneur.append(carteComposant(c));
  $('#montage').classList.toggle('sans-fils', !E.voirFils);
  $('#voirFils').checked = E.voirFils;
  requestAnimationFrame(dessinerFils);
}
function carteComposant(c) {
  const el = h('div', { class: 'comp' + (['lcd_i2c', 'lcd_par', 'son'].includes(c.type) ? ' large' : ''), 'data-id': c.id });
  el.innerHTML = `<div class="comp-tete"><span class="ic">${c.def.icone || '▪'}</span><span class="nm" title="${esc(c.def.desc)}">${esc(c.nom)}</span><span class="alim cache">non alimenté</span></div>`;
  const corps = h('div', { class: 'comp-corps' });
  try { c.vueCorps(corps); } catch (e) { console.warn(e); }
  el.append(corps);
  const br = h('div', { class: 'comp-broches' });
  for (const b of c.def.broches) {
    const cible = c.fils[b.id];
    const inverse = !cible && E.carte.comps.find(o => o !== c && Object.values(o.fils).includes(c.id + '.' + b.id));
    const lib = cible ? (cible.includes('.') ? nomCible(cible) : cible) : inverse ? `${inverse.nom} (${inverse.def.broches.find(x => inverse.fils[x.id] === c.id + '.' + b.id).nom})` : 'non branché';
    const s = h('span', { class: 'bro' + (cible || inverse ? '' : ' libre'), 'data-ep': c.id + '.' + b.id, title: `${b.nom} → ${lib}` });
    s.innerHTML = `<i class="pt" style="background:${couleurFil(cible || (inverse ? c.id + '.' + b.id : ''))}"></i>${esc(b.nom.replace(/ \(.*\)/, ''))} → <b>${esc(lib)}</b>`;
    br.append(s);
  }
  el.append(br);
  el.addEventListener('pointerenter', () => { E.survol = c.id; dessinerFils(); });
  el.addEventListener('pointerleave', () => { E.survol = null; dessinerFils(); });
  c.el = el;
  return el;
}
function nomCible(cible) {
  const [id, b] = cible.split('.');
  const c = E.carte.comp(id);
  if (!c) return cible;
  const bd = c.def.broches.find(x => x.id === b);
  return `${c.nom} (${bd ? bd.nom : b})`;
}
const PALETTE = ['#1c7ed6', '#2f9e44', '#e67700', '#ae3ec9', '#0c8599', '#d6336c', '#5c7cfa', '#74b816', '#f76707', '#7048e8'];
function couleurFil(cible) {
  if (!cible) return 'var(--muted)';
  if (cible === 'GND') return 'var(--fil-gnd)';
  if (cible === '5V') return '#e03131';
  if (cible === '3V3') return '#f08c00';
  if (cible === 'VIN') return '#9c36b5';
  let n = 0; for (const ch of cible) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[n % PALETTE.length];
}
function dessinerFils() {
  const svg = $('#fils'), mont = $('#montage');
  if (!svg || !E.carte || $('#onglet-montage').classList.contains('cache')) return;
  const R = mont.getBoundingClientRect();
  svg.setAttribute('width', mont.scrollWidth); svg.setAttribute('height', mont.scrollHeight);
  svg.style.width = mont.scrollWidth + 'px'; svg.style.height = mont.scrollHeight + 'px';
  const carteSvg = $('#carteArduino svg');
  if (!carteSvg) return;
  const CR = carteSvg.getBoundingClientRect();
  const k = CR.width / 400;
  const posUno = n => { const p = POS[n]; return p ? [CR.left - R.left + p[0] * k, CR.top - R.top + p[1] * k] : null; };
  const posEp = ep => {
    const el = mont.querySelector(`.bro[data-ep="${CSS.escape(ep)}"] .pt`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [r.left - R.left + r.width / 2, r.top - R.top + r.height / 2];
  };
  let html = '';
  const vus = new Set();
  for (const c of E.carte.comps) {
    for (const b of c.def.broches) {
      const cible = c.fils[b.id];
      if (!cible) continue;
      const a = posEp(c.id + '.' + b.id);
      if (!a) continue;
      let z;
      if (cible.includes('.')) { const cle = [c.id + '.' + b.id, cible].sort().join('|'); if (vus.has(cle)) continue; vus.add(cle); z = posEp(cible); }
      else z = posUno(ANCRE[cible] || cible);
      if (!z) continue;
      const vers = z[1] > a[1] ? 1 : -1;
      const hautUno = !cible.includes('.') && POS[ANCRE[cible] || cible] && POS[ANCRE[cible] || cible][1] < 100;
      const c2y = cible.includes('.') ? z[1] - 30 : hautUno ? z[1] - 34 : z[1] + 34;
      const d = `M${a[0].toFixed(1)} ${a[1].toFixed(1)} C${a[0].toFixed(1)} ${(a[1] - 40 * (vers < 0 ? 1 : -1) * 0 - 34).toFixed(1)} ${z[0].toFixed(1)} ${c2y.toFixed(1)} ${z[0].toFixed(1)} ${z[1].toFixed(1)}`;
      const vif = E.survol === c.id || (cible.includes('.') && E.survol === cible.split('.')[0]);
      html += `<path d="${d}" stroke="${couleurFil(cible)}" class="${vif ? 'vif' : ''}"/>`;
    }
  }
  svg.innerHTML = html;
  svg.classList.toggle('attenue', !!E.survol);
}
new ResizeObserver(() => dessinerFils()).observe($('#montage'));
window.addEventListener('resize', () => dessinerFils());

function etatBroche(n) {
  const carte = E.carte;
  if (n in IDX) {
    const p = IDX[n], s = carte.pins[p];
    const nomP = p < 14 ? 'D' + p : 'A' + (p - 14);
    if (!carte.sousTension) return `${nomP} : carte non alimentée`;
    let t;
    if (s.mode === 1) {
      if (s.tone) t = `sortie, son ${s.tone} Hz (tone)`;
      else if (carte.servos.has(p)) t = `sortie, signal servomoteur ${s.servoUs} µs`;
      else if (s.pwm >= 0) t = `sortie PWM, rapport ${Math.round(s.pwm * 255)}/255 (${fmt(s.pwm * carte.vcc)} V en moyenne)`;
      else t = `sortie, ${s.out ? 'HIGH (' + fmt(carte.vcc) + ' V)' : 'LOW (0 V)'}`;
    } else {
      const v = carte.tension(n, E.vm ? E.vm.t : 0);
      t = `entrée${s.out ? ' avec résistance de tirage (INPUT_PULLUP)' : ''}, ${v ? fmt(v.v) + ' V' : 'en l\'air (rien ne fixe la tension)'}`;
    }
    const n2 = carte.net(n);
    const comps = n2 ? n2.comps.map(([c, b]) => `${c.nom} (${b})`) : [];
    return `<b>${nomP}</b> : ${t}${comps.length ? '<br>reliée à : ' + esc(comps.join(', ')) : ''}${p === 18 ? '<br>(A4 = SDA du bus I2C)' : p === 19 ? '<br>(A5 = SCL du bus I2C)' : ''}`;
  }
  const info = { '5V': `alimentation ${fmt(carte.vcc)} V (USB)`, '3V3': '3,3 V (100 mA max)', GND: 'masse 0 V', GND2: 'masse 0 V', GND3: 'masse 0 V', VIN: 'entrée d\'alimentation externe (7 à 12 V)', SDA: 'SDA (relié à A4)', SCL: 'SCL (relié à A5)', AREF: 'référence analogique', IOREF: 'IOREF', RESET: 'RESET', NC: 'non connectée' };
  return `<b>${n.replace(/\d$/, '')}</b> : ${info[n] || ''}`;
}
let bulle = null;
function infobulle(e, html) {
  if (!e) { if (bulle) bulle.remove(); bulle = null; return; }
  if (!bulle) { bulle = h('div', { class: 'infobulle' }); document.body.append(bulle); }
  bulle.innerHTML = html;
  bulle.style.left = Math.min(window.innerWidth - 300, e.clientX + 12) + 'px';
  bulle.style.top = (e.clientY + 14) + 'px';
}

let derniereConso = 0;
function dessiner(now) {
  const carte = E.carte, vm = E.vm;
  // horloge
  const hz = $('#horloge');
  if (!carte.sousTension) { hz.textContent = 'carte débranchée'; hz.classList.remove('lent'); }
  else if (E.marche && vm) {
    hz.textContent = `t = ${(vm.t / 1e6).toFixed(vm.t < 6e7 ? 2 : 0)} s${E.pause ? ' (pause)' : ''}${E.lent ? ' — ralenti' : ''}`;
    hz.classList.toggle('lent', E.lent);
    hz.title = E.lent ? 'Le programme demande trop de calculs : la simulation tourne moins vite que le temps réel.' : '';
  } else hz.textContent = 'sous tension, pas de programme';
  // ligne exécutée
  if (E.marche) { if (now - (E.tLigne || 0) > 120) { E.tLigne = now; placerBarre($('#ligneExec'), marques.exec); } }
  // son
  for (const c of carte.comps) if (c.type === 'buzzer') { if (carte.sousTension && E.marche && !E.pause) audio.regler(c.id, c.freq, c.vol); else audio.couper(c.id); }
  if ($('#onglet-montage').classList.contains('cache')) return;
  // broches de la carte
  if (E.brochesSvg) {
    for (const { n, r } of E.brochesSvg) {
      let f = '#444';
      if (carte.sousTension) {
        if (n === '5V') f = '#e03131'; else if (n === '3V3') f = '#f08c00'; else if (/^GND/.test(n)) f = '#222';
        else if (n in IDX) {
          const s = carte.pins[IDX[n]];
          if (s.mode === 1) f = s.tone ? '#b04cff' : carte.servos.has(IDX[n]) ? '#22b8cf' : s.pwm >= 0 ? `rgba(255,140,0,${0.25 + 0.75 * s.pwm})` : s.out ? '#ff3b3b' : '#1a5cff';
          else if (s.out) f = '#ffd43b';
          else f = '#8a8f98';
        }
      }
      if (r.getAttribute('fill') !== f) r.setAttribute('fill', f);
    }
    const sv = $('#carteArduino svg');
    if (sv) {
      const on = carte.sousTension;
      sv.querySelector('#ledON rect').setAttribute('fill', on ? '#3f3' : '#141');
      const l13 = carte.pins[13];
      const lOn = on && (l13.mode === 1 ? (l13.pwm >= 0 ? l13.pwm > 0.1 : l13.out) : false);
      const boot = on && E.televersement && now - E.televersement < (carte.realiste ? 900 : 300);
      sv.querySelector('#ledL').setAttribute('fill', boot ? (Math.floor(now / 120) % 2 ? '#fb0' : '#530') : lOn ? '#fb0' : '#530');
      sv.querySelector('#ledTX').setAttribute('fill', boot && Math.floor(now / 60) % 2 || (on && now - (carte.activite.tx || 0) < 60) ? '#fb0' : '#530');
      sv.querySelector('#ledRX').setAttribute('fill', boot && Math.floor(now / 70) % 2 || (on && now - (E.rxAct || 0) < 60) ? '#fb0' : '#530');
    }
  }
  // composants
  for (const c of carte.comps) {
    if (!c.el) continue;
    try { c.majVue(); } catch (e) { /* affichage */ }
    const alim = c.el.querySelector('.alim');
    const besoin = c.def.broches.some(b => b.id === 'VCC' || b.id === 'VDD');
    if (besoin) alim.classList.toggle('cache', !carte.sousTension || c.alimente(c.bVcc || 'VCC', c.bGnd || 'GND'));
  }
  // consommation
  if (now - derniereConso > 300) {
    derniereConso = now;
    const mA = carte.consommation();
    const el = $('#conso');
    el.innerHTML = carte.sousTension ? `Consommation sur le 5 V : <b>${Math.round(mA)} mA</b> / 500 mA (USB)` : 'Carte non alimentée';
    el.classList.toggle('trop', mA > 450);
    if (mA > 450 && E.marche) carte.diag('conso', 'alerte', `consommation élevée (${Math.round(mA)} mA)`, 'Le port USB ne fournit que 500 mA. Avec les moteurs et le rétroéclairage, la tension chute et l\'Arduino peut redémarrer tout seul.', 'Alimentez les servomoteurs / relais par une alimentation 5 V séparée (masses reliées).', 0);
  }
}

/* =====================================================================
   CÂBLAGE (fils, propriétés, ajout / retrait de composants)
   ===================================================================== */
function optionsCibles(c, b, valeur) {
  let s = `<option value="">— non branché —</option><optgroup label="Alimentation">`;
  for (const r of ['5V', '3V3', 'GND', 'VIN']) s += `<option${valeur === r ? ' selected' : ''}>${r}</option>`;
  s += `</optgroup><optgroup label="Broches numériques">`;
  for (let i = 0; i < 14; i++) s += `<option value="D${i}"${valeur === 'D' + i ? ' selected' : ''}>D${i}${[3, 5, 6, 9, 10, 11].includes(i) ? ' ~ (PWM)' : i < 2 ? (i ? ' (TX)' : ' (RX)') : i === 13 ? ' (LED L)' : ''}</option>`;
  s += `</optgroup><optgroup label="Broches analogiques">`;
  for (let i = 0; i < 6; i++) s += `<option value="A${i}"${valeur === 'A' + i ? ' selected' : ''}>A${i}${i === 4 ? ' (SDA)' : i === 5 ? ' (SCL)' : ''}</option>`;
  s += `</optgroup>`;
  const autres = E.carte.comps.filter(x => x !== c);
  if (autres.length) {
    s += `<optgroup label="Autres composants">`;
    for (const o of autres) for (const ob of o.def.broches) { const v = o.id + '.' + ob.id; s += `<option value="${esc(v)}"${valeur === v ? ' selected' : ''}>${esc(o.nom)} : ${esc(ob.nom)}</option>`; }
    s += `</optgroup>`;
  }
  return s;
}
function construireCablage() {
  const p = $('#onglet-cablage');
  const cats = {};
  for (const C of Object.values(TYPES)) (cats[C.def.categorie] = cats[C.def.categorie] || []).push(C);
  let html = `<div class="outil-ajout"><b>Ajouter un composant :</b><select id="typeAjout">`;
  for (const [cat, L] of Object.entries(cats)) html += `<optgroup label="${cat}">${L.map(C => `<option value="${C.type}">${C.def.icone} ${esc(C.def.nom)}</option>`).join('')}</optgroup>`;
  html += `</select><button class="btn mini" id="btnAjout">Ajouter</button><span class="espace"></span><button class="btn mini secondaire" id="btnCablageFiche">↺ Câblage de la fiche</button></div><div class="blocs-cablage">`;
  for (const c of E.carte.comps) {
    html += `<div class="bloc-cablage" data-id="${c.id}"><div class="entete"><span>${c.def.icone}</span><input value="${esc(c.nom)}" data-champ="nom" aria-label="Nom du composant"><button class="btn mini discret" data-suppr="${c.id}" title="Retirer ce composant">Retirer</button></div>
      <p class="desc">${esc(c.def.desc)}</p><table>`;
    for (const b of c.def.broches) {
      const inv = E.carte.comps.filter(o => o !== c && Object.values(o.fils).includes(c.id + '.' + b.id)).map(o => o.nom);
      html += `<tr><td>${esc(b.nom)}</td><td><select data-broche="${b.id}">${optionsCibles(c, b, c.fils[b.id])}</select>${inv.length ? `<div class="petit">reliée aussi à : ${esc(inv.join(', '))}</div>` : ''}</td></tr>`;
    }
    html += `</table>`;
    for (const pr of c.def.props || []) {
      const v = c.props[pr.id];
      html += `<label class="prop"><span>${esc(pr.nom)}</span>${pr.type === 'choix'
        ? `<select data-prop="${pr.id}">${pr.options.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : `<input type="number" data-prop="${pr.id}" value="${esc(v)}"${pr.aide ? ` title="${esc(pr.aide)}"` : ''}>`}</label>`;
    }
    html += `</div>`;
  }
  if (!E.carte.comps.length) html += `<p class="petit">Aucun composant. Ajoutez-en avec la liste ci-dessus.</p>`;
  html += `</div>`;
  p.innerHTML = html;
}
$('#onglet-cablage').addEventListener('change', e => {
  const bloc = e.target.closest('.bloc-cablage');
  if (!bloc) return;
  const c = E.carte.comp(bloc.dataset.id);
  if (e.target.dataset.broche) { c.fils[e.target.dataset.broche] = e.target.value; E.carte.cablageModifie(); }
  else if (e.target.dataset.prop) {
    const pr = c.def.props.find(x => x.id === e.target.dataset.prop);
    c.props[pr.id] = pr.type === 'nombre' ? +e.target.value : e.target.value;
    if (c.type === 'lcd_i2c' && pr.id === 'puce') {
      const sel = bloc.querySelector('[data-prop="adr"]');
      const def = e.target.value === 'PCF8574A' ? '0x3F' : e.target.value.startsWith('MCP') ? '0x20' : '0x27';
      c.props.adr = def; if (sel) sel.value = def;
    }
  } else if (e.target.dataset.champ === 'nom') { c.nom = e.target.value || c.def.nom; }
  apresCablage();
});
$('#onglet-cablage').addEventListener('input', e => {
  if (e.target.dataset.champ !== 'nom') return;
  const c = E.carte.comp(e.target.closest('.bloc-cablage').dataset.id);
  c.nom = e.target.value; if (c.el) c.el.querySelector('.nm').textContent = c.nom;
  sauverProjet();
});
$('#onglet-cablage').addEventListener('click', e => {
  if (e.target.id === 'btnAjout') {
    const type = $('#typeAjout').value;
    let n = 1; while (E.carte.comp(type + n)) n++;
    const c = creer(type, type + n);
    E.carte.ajouter(c);
    if (E.carte.sousTension) c.reinitCarte(E.carte);
    construireCablage(); apresCablage();
    const bloc = $(`.bloc-cablage[data-id="${type + n}"]`); if (bloc) bloc.scrollIntoView({ block: 'nearest' });
  } else if (e.target.dataset.suppr) {
    const id = e.target.dataset.suppr;
    E.carte.retirer(id);
    for (const c of E.carte.comps) for (const k in c.fils) if (c.fils[k] && c.fils[k].startsWith(id + '.')) c.fils[k] = '';
    construireCablage(); apresCablage();
  } else if (e.target.id === 'btnCablageFiche') {
    if (!confirm('Remettre les composants et les fils de la fiche ? (le programme n\'est pas modifié)')) return;
    const anc = E.carte;
    E.carte = nouvelleCarte();
    E.carte.sousTension = anc.sousTension;
    for (const c of E.projet.composants) E.carte.ajouter(creer(c.type, c.id, c.props, c.fils, c.nom));
    if (E.projet.reglages) for (const [cid, r] of Object.entries(E.projet.reglages)) { const c = E.carte.comp(cid); if (c) Object.assign(c, r); }
    if (E.marche) { couperAlim('Câblage remplacé : la carte a été débranchée.'); }
    construireCablage(); apresCablage();
  }
});
function apresCablage() {
  E.carte.cablageModifie();
  sauverProjet();
  construireMontage();
  verifierCablage(); majDiag();
}

/* =====================================================================
   DIAGNOSTIC RÉEL / SIMULATION
   ===================================================================== */
let diagPrevu = false;
function planifierDiag() { if (diagPrevu) return; diagPrevu = true; setTimeout(() => { diagPrevu = false; majDiag(); }, 250); }
function majDiag() {
  const r = E.compil;
  const tous = [];
  if (r && !r.ok) tous.push({ niv: 'erreur', titre: 'le programme ne compile pas : ' + r.erreur.message, texte: r.erreur.aide || 'Le compilateur Arduino refuse ce programme : il ne pourra pas être téléversé sur la carte.', ligne: r.erreur.ligne, src: 'compilation' });
  if (r) for (const d of r.diags) tous.push({ ...d, src: 'compilation' });
  for (const d of E.diagsCablage) tous.push(d);
  const lignesLong = new Set(r && r.diags ? r.diags.filter(d => d.code === 'lcd-long').map(d => d.ligne) : []);
  if (E.carte) for (const d of E.carte.diags.values()) {
    if (d.code.startsWith('lcd-debord') && lignesLong.has(d.ligne)) continue;
    tous.push({ ...d, src: 'exécution' });
  }
  const ordre = { erreur: 0, alerte: 1, info: 2 };
  tous.sort((a, b) => ordre[a.niv] - ordre[b.niv] || (a.ligne || 999) - (b.ligne || 999));
  const nbE = tous.filter(d => d.niv === 'erreur').length, nbA = tous.filter(d => d.niv === 'alerte').length;
  const past = $('#pastilleDiag');
  past.textContent = nbE + nbA || '';
  past.classList.toggle('rouge', nbE > 0);
  const reel = $('#modeReel').checked;
  let html = `<p class="intro-diag">Tout ce qui empêcherait le montage <b>réel</b> de fonctionner comme prévu, même si une simulation idéale semble marcher. Les points marqués « exécution » apparaissent pendant que le programme tourne.${reel ? '' : ' <b>Mode idéal actif :</b> certains comportements réels ne sont pas simulés.'}</p>`;
  if (!tous.length) html += `<div class="vide-diag">Aucun problème détecté pour l'instant. Téléversez le programme et testez le montage : les problèmes rencontrés pendant l'exécution s'ajouteront ici.</div>`;
  const groupes = [['erreur', '⛔ Ne fonctionnera pas sur la vraie carte'], ['alerte', '⚠️ Fonctionnera différemment en vrai'], ['info', '💡 Conseils']];
  for (const [niv, titre] of groupes) {
    const L = tous.filter(d => d.niv === niv);
    if (!L.length) continue;
    html += `<div class="groupe-diag"><h3>${titre} (${L.length})</h3>`;
    for (const d of L) {
      html += `<div class="diag ${niv}"><div class="t">${esc(cap(d.titre))} <span class="src">${d.src}</span>${d.ligne ? `<span class="lg" data-l="${d.ligne}">ligne ${d.ligne}</span>` : ''}${d.n > 1 ? `<span class="n">× ${d.n}</span>` : ''}</div>
        ${d.texte ? `<p>${esc(d.texte)}</p>` : ''}${d.solution ? `<p class="sol">💡 ${esc(d.solution)}</p>` : ''}</div>`;
    }
    html += `</div>`;
  }
  $('#onglet-diag').innerHTML = html;
  // bandeau dans l'onglet Montage
  const band = $('#bandeauMontage');
  if (nbE + nbA) band.innerHTML = `<div class="bandeau ${nbE ? 'erreur' : 'alerte'}"><span>${nbE ? '⛔' : '⚠️'}</span><span><b>${nbE + nbA} écart${nbE + nbA > 1 ? 's' : ''} entre ce montage et le réel</b> (${nbE} bloquant${nbE > 1 ? 's' : ''}). Voir l'onglet « Réel / simulation ».</span><button class="btn mini secondaire" data-aller="diag">Voir</button></div>`;
  else band.innerHTML = '';
  requestAnimationFrame(dessinerFils);
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
$('#onglet-diag').addEventListener('click', e => { const l = +e.target.dataset.l; if (l) allerLigne(l); });
$('#bandeauMontage').addEventListener('click', e => { if (e.target.dataset.aller) ongletMontage(e.target.dataset.aller); });

/* =====================================================================
   FICHE PROJET
   ===================================================================== */
function construireFiche() {
  const p = E.projet, f = p.fiche || {};
  let html = `<div class="fiche"><h2>${p.icone} ${esc(p.titre)}</h2><p class="resume">${esc(p.resume)}</p>
    <div class="boutons-fiche"><button class="btn mini secondaire" data-code="origine">Charger le code de la fiche</button>${p.codeCorrige ? '<button class="btn mini" data-code="corrige">Charger le code corrigé</button>' : ''}<button class="btn mini secondaire" data-code="ino">Télécharger le code corrigé (.ino)</button></div>`;
  if (f.objectif) html += `<h3>Objectif</h3><p>${esc(f.objectif)}</p>`;
  if (f.materiel && f.materiel.length) html += `<h3>Matériel</h3><ul>${f.materiel.map(m => `<li>${esc(m)}</li>`).join('')}</ul>`;
  if (f.connexions && f.connexions.length) html += `<h3>Récapitulatif des connexions (fiche)</h3><table><tr><th>Élément</th><th>Broche</th><th>Arduino</th></tr>${f.connexions.map(r => `<tr>${r.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table>`;
  if (f.ecarts && f.ecarts.length) html += `<h3>Pourquoi le code de la fiche ne marche pas (bien) sur le vrai montage</h3>${f.ecarts.map(([t, x]) => `<div class="ecart"><b>${esc(t)}</b>${esc(x)}</div>`).join('')}`;
  if (f.bibliotheques && f.bibliotheques.length) html += `<h3>Bibliothèques à installer dans l'IDE Arduino</h3><p class="petit">Menu Outils → Gérer les bibliothèques, puis chercher le nom :</p><ul>${f.bibliotheques.map(b => `<li>${esc(b)}</li>`).join('')}</ul>`;
  html += `</div>`;
  $('#onglet-fiche').innerHTML = html;
  $('#btnCodeCorrige').classList.toggle('cache', !p.codeCorrige);
}
$('#onglet-fiche').addEventListener('click', e => {
  const q = e.target.dataset.code;
  if (q === 'ino') telecharger(E.projet.id + '_corrige.ino', E.projet.codeCorrige || E.projet.codeOrigine);
  else if (q) chargerCode(q);
});

/* =====================================================================
   MONITEUR SÉRIE
   ===================================================================== */
let decodeur = new TextDecoder();
function viderSerie() { $('#serie').textContent = ''; $('#pastilleSerie').textContent = ''; }
function serieTexte(t) {
  const el = $('#serie');
  el.textContent += t;
  if (el.textContent.length > 30000) el.textContent = el.textContent.slice(-20000);
  if ($('#serieDefil').checked) el.scrollTop = el.scrollHeight;
}
function recevoirSerie(s, baud, type) {
  if (type !== 'tx' || !s) return;
  const bMon = +$('#serieBaud').value;
  let txt;
  if (baud !== bMon) {
    txt = ''; for (let i = 0; i < s.length; i++) txt += '⸮xø¿ÿ~�'[(s.charCodeAt(i) * 7 + i) % 7];
    E.carte.diag('baud-' + baud, 'alerte', `moniteur série à ${bMon} bauds, programme à ${baud} bauds`, `Les deux vitesses doivent être identiques, sinon le moniteur affiche des caractères incompréhensibles (« ⸮⸮⸮ »).`, `Réglez le moniteur série sur ${baud} bauds (liste en haut du moniteur).`, 0);
  } else {
    const octets = Uint8Array.from(s, c => c.charCodeAt(0) & 255);
    txt = decodeur.decode(octets, { stream: true }).replace(/\r\n/g, '\n').replace(/\r/g, '');
  }
  serieTexte(txt);
  if ($('#bas-serie').classList.contains('cache')) { const p = $('#pastilleSerie'); p.textContent = '•'; }
}
function envoyerSerie() {
  const inp = $('#serieEntree');
  const fin = $('#serieFin').value.replace('\\n', '\n').replace('\\r', '\r').replace('\\r\\n', '\r\n');
  const txt = inp.value + fin;
  inp.value = '';
  if (!E.vm) { serieTexte('[aucun programme en marche]\n'); return; }
  const ser = E.vm.objGlobaux.Serial;
  const bMon = +$('#serieBaud').value;
  const octets = Langage.versOctets(txt);
  for (let i = 0; i < octets.length; i++) ser.rx.push(ser.debut && ser.baud === bMon ? octets.charCodeAt(i) : (octets.charCodeAt(i) * 13 + 7) & 255);
  if (ser.rx.length > 64) { ser.rx = ser.rx.slice(0, 64); E.carte.diag('rx-plein', 'info', 'tampon de réception plein', 'L\'Arduino ne garde que 64 caractères reçus en attente : les suivants sont perdus si le programme ne les lit pas.', 'Lisez Serial.available() / Serial.read() régulièrement.', 0); }
  E.rxAct = performance.now();
}
$('#serieEnvoyer').addEventListener('click', envoyerSerie);
$('#serieEntree').addEventListener('keydown', e => { if (e.key === 'Enter') envoyerSerie(); });
$('#serieEffacer').addEventListener('click', viderSerie);
$('#serieBaud').addEventListener('change', () => { decodeur = new TextDecoder(); ecrire('baud', $('#serieBaud').value); });

/* =====================================================================
   ONGLETS, MENU, BOUTONS
   ===================================================================== */
function basOnglet(n) {
  $$('[data-bas]').forEach(b => b.classList.toggle('actif', b.dataset.bas === n));
  $('#bas-sortie').classList.toggle('cache', n !== 'sortie');
  $('#bas-serie').classList.toggle('cache', n !== 'serie');
  if (n === 'serie') $('#pastilleSerie').textContent = '';
}
$$('[data-bas]').forEach(b => b.addEventListener('click', () => basOnglet(b.dataset.bas)));
function ongletMontage(n) {
  $$('[data-onglet]').forEach(b => b.classList.toggle('actif', b.dataset.onglet === n));
  for (const k of ['montage', 'cablage', 'diag', 'fiche']) $('#onglet-' + k).classList.toggle('cache', k !== n);
  $('#piedMontage').classList.toggle('cache', n !== 'montage');
  if (n === 'montage') requestAnimationFrame(dessinerFils);
}
$$('[data-onglet]').forEach(b => b.addEventListener('click', () => ongletMontage(b.dataset.onglet)));

$('#btnTeleverser').addEventListener('click', televerser);
$('#btnVerifier').addEventListener('click', () => verifier(true));
$('#btnPause').addEventListener('click', () => {
  if (!E.marche) return;
  E.pause = !E.pause;
  if (!E.pause) { E.tR0 = performance.now(); E.tV0 = E.vm.t; }
  majBoutons();
});
$('#btnStop').addEventListener('click', () => couperAlim('Carte débranchée.'));
$('#btnCodeOrigine').addEventListener('click', () => chargerCode('origine'));
$('#btnCodeCorrige').addEventListener('click', () => chargerCode('corrige'));
$('#vitesse').addEventListener('change', e => {
  E.vitesse = +e.target.value;
  if (E.vm) { E.tR0 = performance.now(); E.tV0 = E.vm.t; }
  ecrire('vitesse', E.vitesse);
});
$('#modeReel').addEventListener('change', e => {
  const re = e.target.checked;
  $('#libMode').textContent = re ? 'Mode réaliste' : 'Mode idéal';
  E.carte.realiste = re; E.carte.vcc = re ? 4.85 : 5.0;
  ecrire('realiste', re);
  verifierCablage(); majDiag();
  if (E.dernierCompil && E.carte.sousTension) { sortie(`<span class="inf">${re ? 'Mode réaliste' : 'Mode idéal'} : le programme redémarre.</span>`); demarrerVM(E.dernierCompil); }
});
$('#voirFils').addEventListener('change', e => { E.voirFils = e.target.checked; ecrire('voirFils', E.voirFils); $('#montage').classList.toggle('sans-fils', !E.voirFils); dessinerFils(); });
$('#btnAide').addEventListener('click', () => $('#aide').showModal());

const menu = $('#menu');
$('#btnMenu').addEventListener('click', e => { e.stopPropagation(); menu.classList.toggle('cache'); $('#btnMenu').setAttribute('aria-expanded', !menu.classList.contains('cache')); majMenu(); });
document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.classList.add('cache'); });
function majMenu() {
  menu.querySelector('[data-action="son"]').textContent = audio.muet ? '🔇 Son coupé (cliquer pour activer)' : '🔊 Son activé (cliquer pour couper)';
  const th = lire('theme', 'auto');
  menu.querySelector('[data-action="theme"]').textContent = '🌓 Thème : ' + ({ auto: 'automatique', light: 'clair', dark: 'sombre' }[th]);
}
menu.addEventListener('click', e => {
  const a = e.target.dataset.action;
  if (!a) return;
  if (a === 'importer') $('#fichierIno').click();
  if (a === 'exporter') telecharger((E.projet ? E.projet.id : 'programme') + '.ino', ta.value);
  if (a === 'origine') {
    if (!confirm('Rétablir le code et le câblage de la fiche ? Vos modifications seront perdues.')) return;
    try { localStorage.removeItem(PREFIXE + 'projet.' + E.projet.id); } catch (er) { }
    ouvrirProjet(E.projet.id);
  }
  if (a === 'son') { audio.muet = !audio.muet; ecrire('muet', audio.muet); if (audio.muet) audio.tout(); else audio.activer(); majMenu(); return; }
  if (a === 'theme') {
    const suiv = { auto: 'light', light: 'dark', dark: 'auto' }[lire('theme', 'auto')];
    ecrire('theme', suiv); appliquerTheme(); majMenu(); return;
  }
  menu.classList.add('cache');
});
function appliquerTheme() {
  const t = lire('theme', 'auto');
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
}
$('#fichierIno').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => { ta.value = String(rd.result).replace(/\r\n/g, '\n'); E.version = 'perso'; majVersion(); colorer(); sauverProjet(); verifier(true); };
  rd.readAsText(f);
  e.target.value = '';
});
function telecharger(nom, texte) {
  const a = h('a', { href: URL.createObjectURL(new Blob([texte], { type: 'text/plain' })), download: nom });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') menu.classList.add('cache'); });

/* =====================================================================
   DÉMARRAGE
   ===================================================================== */
appliquerTheme();
$('#modeReel').checked = lire('realiste', true);
$('#libMode').textContent = $('#modeReel').checked ? 'Mode réaliste' : 'Mode idéal';
E.vitesse = lire('vitesse', 1);
$('#vitesse').value = String(E.vitesse);
$('#serieBaud').value = lire('baud', '9600');
remplirProjets();
const demande = new URLSearchParams(location.search).get('projet');
ouvrirProjet(demande || lire('dernier', 'pluie'));
requestAnimationFrame(boucle);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { });
window.SimArduino = E;
})();
