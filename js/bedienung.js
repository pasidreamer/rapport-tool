'use strict';
/* ================= Bedienung wie in Word =================
   - Gedruckten Text markieren, ohne Werkzeug zu wechseln: mit Stift oder Maus darüberziehen,
     doppelt tippen = Wort, dreimal tippen = Zeile, lange drücken = Wort (Finger, Stift).
   - An der Markierung erscheint ein Mini-Menü: Kopieren, Markieren (Leuchtfarbe), In Feld übernehmen.
   - Rechtsklick / lange drücken / Stifttaste öffnet überall das passende Menü.
   Die Markierung ist selbst gebaut (nicht die des Browsers): sie springt nicht und funktioniert mit dem Stift. */

/* ---------- Textmodell je Seite: jedes Zeichen mit Lage, in Lesereihenfolge ---------- */
function textModellBauen(p, tc) {
  const items = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string' || !it.str.length) continue;
    const t = pdfjsLib.Util.transform(p.vp1.transform, it.transform);
    if (Math.abs(t[1]) > 0.01 || Math.abs(t[2]) > 0.01) continue;   // nur waagrechter Text
    const size = Math.abs(t[3]); if (size < 2) continue;
    const roh = [...it.str];
    const breiten = roh.map(c => textWidth(c, size));
    const summe = breiten.reduce((u, v) => u + v, 0) || 1;
    const k = (it.width > 0 ? it.width : summe) / summe;
    let x = t[4]; const zeichen = [];
    roh.forEach((c, i) => { const w = breiten[i] * k; zeichen.push({ c, x0: x, x1: x + w }); x += w; });
    items.push({ x: t[4], base: t[5], size, top: t[5] - size * 0.82, bot: t[5] + size * 0.24, zeichen });
  }
  items.sort((a, b) => a.base - b.base || a.x - b.x);
  const zeilen = [];
  for (const it of items) {
    const z = zeilen.find(z => Math.abs(z.base - it.base) < Math.min(z.size, it.size) * 0.45);
    if (z) { z.items.push(it); z.top = Math.min(z.top, it.top); z.bot = Math.max(z.bot, it.bot); z.size = Math.max(z.size, it.size); }
    else zeilen.push({ base: it.base, size: it.size, top: it.top, bot: it.bot, items: [it] });
  }
  zeilen.sort((a, b) => a.base - b.base);
  const chars = [], lines = [];
  for (const z of zeilen) {
    z.items.sort((a, b) => a.x - b.x);
    const a = chars.length;
    for (const it of z.items) {
      const letzt = chars.length > a ? chars[chars.length - 1] : null;
      // Lücke zwischen zwei Textstücken: Leerzeichen einsetzen, damit „Muster AG“ nicht „MusterAG“ wird
      if (letzt && it.zeichen.length && !/\s/.test(letzt.c) && !/\s/.test(it.zeichen[0].c) && it.x - letzt.x1 > it.size * 0.12)
        chars.push({ c: ' ', x0: letzt.x1, x1: it.x, li: lines.length, frei: true });
      for (const ch of it.zeichen) chars.push({ ...ch, li: lines.length });
    }
    if (chars.length === a) continue;
    lines.push({ top: z.top, bot: z.bot, a, b: chars.length - 1, x0: chars[a].x0, x1: chars[chars.length - 1].x1 });
  }
  return { chars, lines };
}

function zeileBei(m, y, streng) {
  let best = null, bd = Infinity;
  for (const L of m.lines) {
    const dd = y < L.top ? L.top - y : y > L.bot ? y - L.bot : 0;
    if (dd < bd) { bd = dd; best = L; }
  }
  return streng && bd > 1.5 ? null : best;
}
// Liegt der Punkt (Seitenkoordinaten) auf gedrucktem Text? Grosse Lücken zwischen Spalten zählen nicht.
function textTreffer(p, x, y) {
  const m = p && p.txt; if (!m) return null;
  let best = null, bd = Infinity;
  for (const L of m.lines) {
    if (y < L.top - 1.5 || y > L.bot + 1.5 || x < L.x0 - 2 || x > L.x1 + 2) continue;
    // nächstes echtes Zeichen (Leerzeichen und Schreiblinien „____“ zählen nicht als Text)
    for (let i = L.a; i <= L.b; i++) {
      const c = m.chars[i]; if (/[_\s]/.test(c.c)) continue;
      const dd = x < c.x0 ? c.x0 - x : x > c.x1 ? x - c.x1 : 0;
      if (dd < bd) { bd = dd; best = { L, i }; }
    }
  }
  return bd <= 1.5 ? best : null;
}
// Schreibmarken-Position (zwischen zwei Zeichen) an einem Punkt
function caretBei(p, x, y) {
  const m = p.txt; const L = m && zeileBei(m, y, false); if (!L) return 0;
  for (let i = L.a; i <= L.b; i++) { const c = m.chars[i]; if (x < (c.x0 + c.x1) / 2) return i; }
  return L.b + 1;
}
const WORTZEICHEN = /[\p{L}\p{N}@&_\-\/.'’]/u;
function wortGrenzen(m, i) {
  const L = m.lines[m.chars[i].li], w = k => WORTZEICHEN.test(m.chars[k].c);
  if (!w(i)) return [i, i + 1];
  let a = i, b = i;
  while (a > L.a && w(a - 1)) a--;
  while (b < L.b && w(b + 1)) b++;
  while (b > a && /[.\-\/']/.test(m.chars[b].c)) b--;   // Satzzeichen am Ende gehören nicht zum Wort
  while (a < b && /[.\-\/']/.test(m.chars[a].c)) a++;
  return [a, b + 1];
}

/* ---------- Die Markierung ---------- */
// state.textSel = { d, p, anker, fokus, wort } – anker/fokus sind Schreibmarken-Positionen
function auswahlBereich() { const s = state.textSel; return s ? [Math.min(s.anker, s.fokus), Math.max(s.anker, s.fokus)] : [0, 0]; }
function auswahlText() {
  const s = state.textSel; if (!s) return '';
  const m = s.p.txt, [a, b] = auswahlBereich();
  const zeilen = []; let li = -1;
  for (let i = a; i < b; i++) {
    const c = m.chars[i];
    if (c.li !== li) { zeilen.push(''); li = c.li; }
    zeilen[zeilen.length - 1] += c.c;
  }
  return zeilen.map(z => z.replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}
function auswahlRechtecke() {
  const s = state.textSel; if (!s) return [];
  const m = s.p.txt, [a, b] = auswahlBereich(), out = [];
  if (b <= a) return out;
  for (const L of m.lines) {
    const i0 = Math.max(a, L.a), i1 = Math.min(b - 1, L.b);
    if (i0 > i1) continue;
    out.push({ x0: m.chars[i0].x0, x1: m.chars[i1].x1, y0: L.top, y1: L.bot });
  }
  return out;
}
function auswahlEbene(p) {
  if (!p.selSvg) {
    p.selSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    p.selSvg.setAttribute('class', 'ov tsel'); p.selSvg.setAttribute('preserveAspectRatio', 'none');
    p.el.insertBefore(p.selSvg, p.svg.nextSibling);
  }
  p.selSvg.setAttribute('viewBox', `0 0 ${p.w} ${p.h}`);
  return p.selSvg;
}
function auswahlSetzen(d, p, anker, fokus, wort) {
  if (state.textSel && state.textSel.p !== p) auswahlEbene(state.textSel.p).innerHTML = '';
  state.textSel = { d, p, anker, fokus, wort: wort || null };
  auswahlZeichnen(false);
}
function auswahlZeichnen(mitMenue = true) {
  const s = state.textSel;
  if (!s) { selMenue().classList.remove('show'); return; }
  auswahlEbene(s.p).innerHTML = auswahlRechtecke().map(r =>
    `<rect x="${r.x0 - 0.4}" y="${r.y0}" width="${r.x1 - r.x0 + 0.8}" height="${r.y1 - r.y0}" fill="rgba(29,78,216,.30)" style="mix-blend-mode:multiply"/>`).join('');
  if (mitMenue) selMenueZeigen(); else selMenue().classList.remove('show');
}
function auswahlAufheben() {
  const s = state.textSel; if (!s) return;
  state.textSel = null;
  if (s.p.selSvg) s.p.selSvg.innerHTML = '';
  selMenue().classList.remove('show');
}
function imAuswahl(p, x, y) {
  const s = state.textSel; if (!s || s.p !== p) return false;
  return auswahlRechtecke().some(r => x >= r.x0 - 2 && x <= r.x1 + 2 && y >= r.y0 - 2 && y <= r.y1 + 2);
}
function wortWaehlen(d, p, i) { const [a, b] = wortGrenzen(p.txt, i); auswahlSetzen(d, p, a, b, [a, b]); }
function zeileWaehlen(d, p, i) { const L = p.txt.lines[p.txt.chars[i].li]; auswahlSetzen(d, p, L.a, L.b + 1); }

/* ---------- Mini-Menü an der Markierung ---------- */
function selMenue() {
  let m = document.getElementById('selMenu');
  if (m) return m;
  m = document.createElement('div'); m.id = 'selMenu';
  m.innerHTML = `<button data-a="kopieren" title="Kopieren (Strg+C)">⧉ Kopieren</button><i class="trenn"></i>
    <button data-a="markieren" title="Mit Leuchtfarbe markieren"><span class="mk"></span>Markieren</button><button data-a="farbe" class="schmal" title="Leuchtfarbe wählen">▾</button><i class="trenn"></i>
    <button data-a="uebernehmen" title="Danach auf ein Feld oder eine Stelle tippen – der Text kommt dorthin">↧ In Feld übernehmen</button>`;
  for (const t of ['pointerdown', 'mousedown']) m.addEventListener(t, e => e.preventDefault());
  m.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.a === 'kopieren') auswahlKopieren();
    else if (b.dataset.a === 'markieren') auswahlMarkieren();
    else if (b.dataset.a === 'farbe') popup(b, Object.entries(MARKER_COLORS).map(([k, v]) => ({
      html: `<span class="mk" style="background:${v.css}"></span>${v.name}`, tun: () => { state.hlColor = k; savePrefs(); auswahlMarkieren(); } })));
    else if (b.dataset.a === 'uebernehmen') auswahlUebernehmen();
  });
  document.body.appendChild(m);
  return m;
}
function selMenueZeigen() {
  const s = state.textSel, m = selMenue();
  const rs = auswahlRechtecke();
  if (!s || !rs.length) { m.classList.remove('show'); return; }
  m.querySelector('.mk').style.background = MARKER_COLORS[state.hlColor].css;
  m.classList.add('show');
  const pr = s.p.el.getBoundingClientRect(), k = s.d.scale;
  const oben = Math.min(...rs.map(r => r.y0)), unten = Math.max(...rs.map(r => r.y1)), links = Math.min(...rs.map(r => r.x0));
  const grenze = $('#bar').getBoundingClientRect().bottom + 6, vr = viewer.getBoundingClientRect();
  let top = pr.top + oben * k - m.offsetHeight - 10;
  if (top < grenze) top = pr.top + unten * k + 10;
  top = Math.max(grenze, Math.min(top, vr.bottom - m.offsetHeight - 8));
  m.style.top = top + 'px';
  m.style.left = Math.max(8, Math.min(pr.left + links * k - 10, innerWidth - m.offsetWidth - 8)) + 'px';
}
document.getElementById('viewer').addEventListener('scroll', () => { if (state.textSel && selMenue().classList.contains('show')) selMenueZeigen(); });

/* ---------- Aktionen mit der Markierung ---------- */
async function textKopieren(t) {
  if (!t) return;
  state.kopiert = t; state.ablage = null;
  let ok = false;
  try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {}
  if (!ok) {   // ältere Wege, falls der Browser die Zwischenablage sperrt
    const ta = document.createElement('textarea'); ta.value = t; Object.assign(ta.style, { position: 'fixed', opacity: '0', left: '0', top: '0' });
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove();
  }
  toast('Kopiert: ' + (t.length > 60 ? t.slice(0, 60) + ' …' : t));
}
function auswahlKopieren() { textKopieren(auswahlText()); }
function auswahlMarkieren() {
  const s = state.textSel; if (!s) return;
  const rs = auswahlRechtecke(); if (!rs.length) return;
  const { d, p } = s;
  pushUndo(d);
  for (const r of rs) {
    const y = +((r.y0 + r.y1) / 2).toFixed(2);
    d.annots.push({ id: uid(), type: 'ink', hl: true, hlColor: state.hlColor, page: p.i, pts: [[+r.x0.toFixed(2), y], [+r.x1.toFixed(2), y]], sw: +(r.y1 - r.y0).toFixed(2) });
  }
  auswahlAufheben(); changed(d);
}
function auswahlUebernehmen() {
  const t = auswahlText(); if (!t) return;
  auswahlAufheben();
  state.kopiert = t; state.pendingText = t; state.pendingBaustein = null; state.pendingSig = null;
  if (state.tool !== 'tap') werkzeug('tap');
  updateUI();
}
// Übernommenen / eingefügten Text an einer Stelle ablegen: ins angetippte Feld oder Textfeld (ans Ende), sonst neues Textfeld
function textAblegen(d, p, x, y, t) {
  const hit = hitAnnot(d, p, x, y, 4);
  if (hit && (hit.type === 'box' || hit.type === 'text')) boxBearbeiten(d, p, hit.type === 'text' ? textZuBox(d, hit) : hit);
  else { const f = feldBei(p, x, y); if (f) feldBearbeiten(d, p, f); else boxBearbeiten(d, p, boxNeu(p, x, y)); }
  einfuegenAmEnde(t);
}
function einfuegenAmEnde(t) {
  const el = editorEl(); if (!el || !t) return;
  if (state.editing.feld) t = t.replace(/\s*\n\s*/g, ' ');   // Formularfeld: eine Zeile
  const vorher = el.textContent.replace(/​/g, '');
  if (vorher.trim() && !/\s$/.test(vorher)) t = ' ' + t;
  textEinfuegen(t);
}
// Text aus der Windows-Zwischenablage; wenn der Browser das sperrt: zuletzt in der App kopierter Text
async function ablageLesen() {
  try { const t = await navigator.clipboard.readText(); if (t) return t; } catch (e) {}
  return state.kopiert || '';
}

/* ---------- Kontextmenü: Rechtsklick, lange drücken, Stifttaste ---------- */
let letzterKontext = 0;
function popupAmPunkt(cx, cy, eintraege) {
  popup({ getBoundingClientRect: () => ({ left: cx, right: cx, top: cy, bottom: cy }) }, eintraege);
}
function objLoeschen(d, a) {
  pushUndo(d); d.annots.splice(d.annots.indexOf(a), 1);
  if (state.sel === a.id) state.sel = null;
  changed(d);
}
function auswahlEintraege() {
  return [
    { html: '⧉ Kopieren', tun: auswahlKopieren },
    { html: `<span class="mk" style="background:${MARKER_COLORS[state.hlColor].css}"></span>Markieren`, tun: auswahlMarkieren },
    { html: '↧ In Feld übernehmen', tun: auswahlUebernehmen },
  ];
}
function kontextMenue(cx, cy, zeigerTyp) {
  const d = doc(); if (!d) return;
  letzterKontext = performance.now();
  commitEdit();
  const hp = pageAt(d, cx, cy); if (!hp) return;
  const { p, x, y } = hp, tol = zeigerTyp === 'touch' ? 6 : 3;
  // 1. In der Markierung
  if (imAuswahl(p, x, y)) { selMenue().classList.remove('show'); popupAmPunkt(cx, cy, auswahlEintraege()); return; }
  auswahlAufheben();
  const einfuegenHier = { html: '⎘ Einfügen', tun: async () => { const t = await ablageLesen(); if (t) textAblegen(d, p, x, y, t); else toast('Die Zwischenablage ist leer.'); } };
  // 2. Auf einem Eintrag
  const a = hitAnnot(d, p, x, y, tol);
  if (a && (a.type === 'box' || a.type === 'text')) {
    const box = () => a.type === 'text' ? textZuBox(d, a) : a;
    popupAmPunkt(cx, cy, [
      { html: '✎ Bearbeiten', tun: () => boxBearbeiten(d, p, box(), { punkt: { x: cx, y: cy } }) },
      { html: '⎘ Einfügen', tun: async () => { const t = await ablageLesen(); if (!t) { toast('Die Zwischenablage ist leer.'); return; } boxBearbeiten(d, p, box()); einfuegenAmEnde(t); } },
      { html: '⧉ Kopieren', tun: () => textKopieren(boxText(box())) },
      { html: '⧉⧉ Verdoppeln', tun: () => objVerdoppeln(d, box()) },
      { html: '🗑 Löschen', tun: () => objLoeschen(d, a) },
    ]);
    return;
  }
  if (a && BEWEGBAR.has(a.type)) {
    state.sel = a.id; redrawAll(d);
    const e = [];
    if (a.type !== 'sig') e.push({ html: '⧉ Kopieren', tun: () => { state.sel = a.id; objektKopieren(); } }, { html: '⧉⧉ Verdoppeln', tun: () => objVerdoppeln(d, a) });
    e.push({ html: '🗑 Löschen', tun: () => objLoeschen(d, a) });
    popupAmPunkt(cx, cy, e);
    return;
  }
  if (a && a.type === 'mark') {
    const anders = a.style === 'check' ? 'x' : 'check';
    popupAmPunkt(cx, cy, [
      { html: '🗑 Löschen', tun: () => objLoeschen(d, a) },
      { html: anders === 'check' ? '✓ Ab jetzt mit Haken abhaken' : '✕ Ab jetzt mit X abhaken', tun: () => {
        state.markStyle = anders; savePrefs(); pushUndo(d); a.style = anders; changed(d); } },
    ]);
    return;
  }
  if (a) { popupAmPunkt(cx, cy, [{ html: '🗑 Löschen', tun: () => objLoeschen(d, a) }]); return; }
  // 3. Erkanntes, noch leeres Feld
  const f = feldBei(p, x, y);
  if (f) {
    popupAmPunkt(cx, cy, [
      { html: '✎ Ausfüllen', tun: () => feldBearbeiten(d, p, f) },
      { html: '⎘ Einfügen', tun: async () => { const t = await ablageLesen(); if (!t) { toast('Die Zwischenablage ist leer.'); return; } feldBearbeiten(d, p, f); einfuegenAmEnde(t); } },
    ]);
    return;
  }
  // 4. Gedruckter Text: Wort markieren
  const tt = textTreffer(p, x, y);
  if (tt) { wortWaehlen(d, p, tt.i); auswahlZeichnen(); return; }
  // 5. Leere Stelle
  popupAmPunkt(cx, cy, [
    einfuegenHier,
    { html: 'T Textfeld hier', tun: () => boxBearbeiten(d, p, boxNeu(p, x, y)) },
    { html: '✕ X hier setzen', tun: () => { pushUndo(d); d.annots.push(newMark(p.i, x, y, 4.2, null)); changed(d); } },
  ]);
}
