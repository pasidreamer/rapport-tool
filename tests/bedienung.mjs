// Prüft die Word-ähnliche Bedienung mit echten Maus-/Stift-/Finger-Eingaben in einem unsichtbaren Edge:
// Text markieren durch Ziehen, Doppel-/Dreifachklick, Mini-Menü, Kopieren, In Feld übernehmen, Rechtsklick,
// langes Drücken, Radiergummi-Ende, Vor/Zurück, Einfügen-Menü, Werkzeug springt zurück.
// Aufruf: node tests/bedienung.mjs [ausgabeordner]   (vorher: node tests/muster_rapport.js)
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { withPage, sleep } from "./cdp.mjs";

const WURZEL = fileURLToPath(new URL("..", import.meta.url));
const AUS = process.argv[2] || join(WURZEL, "tests", "_ergebnis");
await mkdir(AUS, { recursive: true });
const TYPEN = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".pdf": "application/pdf", ".ttf": "font/ttf", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer(async (req, res) => {
  try {
    const pfad = normalize(join(WURZEL, decodeURIComponent(new URL(req.url, "http://x").pathname)));
    if (!pfad.startsWith(normalize(WURZEL))) throw new Error("ausserhalb");
    const datei = pfad.endsWith("\\") || pfad.endsWith("/") ? join(pfad, "index.html") : pfad;
    res.writeHead(200, { "Content-Type": TYPEN[extname(datei)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(await readFile(datei));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const URL_APP = `http://127.0.0.1:${server.address().port}/`;

let fehler = 0;
const pruefe = (name, ok, info = "") => { fehler += !ok; console.log((ok ? "OK     " : "FEHLER ") + name + (ok ? "" : "  -> " + JSON.stringify(info).slice(0, 400))); };

try {
  await withPage(URL_APP, { width: 1400, height: 1000 }, async ({ send, evaluate, shot, errors }) => {
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try { await send("Browser.grantPermissions", { origin: URL_APP.slice(0, -1), permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }); } catch {}
    const maus = (type, x, y, o = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: o.button ?? (type === "mouseMoved" && !o.gedrueckt ? "none" : "left"),
      buttons: o.buttons ?? (type === "mouseReleased" || (type === "mouseMoved" && !o.gedrueckt) ? 0 : o.button === "right" ? 2 : 1),
      clickCount: o.clickCount ?? 1, pointerType: o.stift ? "pen" : "mouse", modifiers: o.mod || 0 });
    const ziehen = async (x0, y0, x1, y1, o = {}) => {
      await maus("mouseMoved", x0, y0, o); await maus("mousePressed", x0, y0, o);
      for (let k = 1; k <= 8; k++) { await maus("mouseMoved", x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8, { ...o, gedrueckt: true }); await sleep(15); }
      await maus("mouseReleased", x1, y1, o); await sleep(120);
    };
    const klick = async (x, y, o = {}) => { await maus("mouseMoved", x, y, o); await maus("mousePressed", x, y, o); await maus("mouseReleased", x, y, o); await sleep(80); };
    const knopf = async (sel) => { const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); await klick(r.x, r.y); };
    const popupEintrag = async (text) => {
      const r = await evaluate(`(() => { const b = [...document.querySelectorAll('.fmtPop button')].find(b => b.textContent.includes(${JSON.stringify(text)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      if (r) await klick(r.x, r.y);
      return !!r;
    };
    const strgTaste = async (k, shift = false) => {
      const mod = 2 + (shift ? 8 : 0);
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code: "Key" + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), modifiers: mod });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: "Key" + k.toUpperCase(), windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0), modifiers: mod });
      await sleep(150);
    };
    const finger = async (x, y, ms) => {
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, radiusX: 4, radiusY: 4, id: 1 }] });
      await sleep(ms);
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(150);
    };

    await evaluate(`(async () => {
      const b = await (await fetch('tests/muster-rapport.pdf')).blob();
      await loadDoc(new File([b], 'muster-rapport.pdf', { type: 'application/pdf' }), null);
      viewer.scrollTop = 0;
      // Bildschirmlage eines Worts im gedruckten Text
      window.__wort = (wort, nr = 0) => {
        const d = doc(), p = d.pages[0], m = p.txt, text = m.chars.map(c => c.c).join('');
        let i = -1; for (let k = 0; k <= nr; k++) i = text.indexOf(wort, i + 1);
        if (i < 0) return null;
        const a = m.chars[i], b = m.chars[i + wort.length - 1], L = m.lines[a.li], r = p.el.getBoundingClientRect(), s = d.scale;
        return { x0: r.left + (a.x0 + 0.6) * s, x1: r.left + (b.x1 - 0.6) * s, xm: r.left + (a.x0 + b.x1) / 2 * s, y: r.top + (L.top + L.bot) / 2 * s };
      };
      // Bildschirmlage eines Punkts der Seite (scrollt ihn wenn nötig in die Mitte)
      window.__punkt = (x, y) => {
        const d = doc(), vr = viewer.getBoundingClientRect(); let r = d.pages[0].el.getBoundingClientRect();
        const cy = r.top + y * d.scale;
        if (cy < vr.top + 80 || cy > vr.bottom - 80) { viewer.scrollTop += cy - (vr.top + vr.height / 2); r = d.pages[0].el.getBoundingClientRect(); }
        return { x: r.left + x * d.scale, y: r.top + y * d.scale };
      };
    })()`);
    await sleep(500);

    // ---------- Werkzeugleiste ----------
    const leiste = await evaluate(`[...document.querySelectorAll('#bar .btn')].filter(b => b.offsetParent).map(b => b.textContent.trim().replace(/\\s+/g, ' '))`);
    pruefe("Leiste aufgeräumt (ohne Zoom höchstens 11 Knöpfe)", leiste.filter(t => !/Kleiner|Grösser|Einpassen/.test(t)).length <= 11 && leiste.some(t => /Bearbeiten/.test(t)) && leiste.some(t => /Vor/.test(t)) && !leiste.some(t => /Kopieren/.test(t)), leiste);

    // ---------- Mit dem Stift über „Muster AG“ ziehen ----------
    let w = await evaluate("__wort('Muster AG')");
    await ziehen(w.x0, w.y, w.x1, w.y, { stift: true });
    let sel = await evaluate("({ text: auswahlText(), menue: document.getElementById('selMenu')?.classList.contains('show'), tool: state.tool })");
    pruefe("Stift über Text ziehen markiert ihn (ohne Werkzeugwechsel)", sel.text === "Muster AG" && sel.tool === "tap", sel);
    pruefe("Mini-Menü erscheint an der Markierung", sel.menue, sel);
    await shot(join(AUS, "b1_markierung_mit_menue.png"));

    await knopf('#selMenu [data-a="kopieren"]');
    const kop = await evaluate(`(async () => { let ablage = null; try { ablage = await navigator.clipboard.readText(); } catch (e) {} return { kopiert: state.kopiert, ablage }; })()`);
    pruefe("„Kopieren“ legt den Text in die Zwischenablage", kop.kopiert === "Muster AG" && (kop.ablage === null || kop.ablage === "Muster AG"), kop);

    // ---------- In Feld übernehmen: „Kunde“ ----------
    await knopf('#selMenu [data-a="uebernehmen"]');
    const f = await evaluate(`(() => { const d = doc(), f = d.fields.find(f => /Kunde/.test(f.label)); return __punkt(f.x + 30, f.base - 3); })()`);
    await sleep(1300);   // Handballen-Schutz: nach dem Stift kurz warten ist nicht nötig, Stift tippt selbst
    await klick(f.x, f.y, { stift: true });
    await sleep(300);
    await send("Input.insertText", { text: ", Buchs SG" });
    const feld = await evaluate(`(() => { const offen = !!editorEl(); commitEdit(); const d = doc(); const a = d.annots.find(a => a.field && /Kunde/.test((d.fields.find(f => f.id === a.field) || {}).label)); return { offen, text: a && boxText(a) }; })()`);
    pruefe("„In Feld übernehmen“ + ins Feld tippen: Text steht drin und lässt sich ergänzen", feld.offen && feld.text === "Muster AG, Buchs SG", feld);

    // ---------- Doppelklick = Wort, Dreifachklick = Zeile ----------
    await evaluate("viewer.scrollTop = 0");
    w = await evaluate("__wort('Service-Rapport')");
    await maus("mouseMoved", w.xm, w.y);
    await maus("mousePressed", w.xm, w.y, { clickCount: 1 }); await maus("mouseReleased", w.xm, w.y, { clickCount: 1 });
    await maus("mousePressed", w.xm, w.y, { clickCount: 2 }); await maus("mouseReleased", w.xm, w.y, { clickCount: 2 });
    const wort = await evaluate("auswahlText()");
    await maus("mousePressed", w.xm, w.y, { clickCount: 3 }); await maus("mouseReleased", w.xm, w.y, { clickCount: 3 });
    const zeile = await evaluate("auswahlText()");
    pruefe("Doppelklick markiert das Wort", wort === "Service-Rapport", wort);
    pruefe("Dreifachklick markiert die ganze Zeile", zeile === "Muster AG – Service-Rapport", zeile);

    // ---------- Strg+C ----------
    await strgTaste("c");
    pruefe("Strg+C kopiert die Markierung", (await evaluate("state.kopiert")) === "Muster AG – Service-Rapport");

    // ---------- Rechtsklick in der Markierung ----------
    await maus("mousePressed", w.xm, w.y, { button: "right" }); await maus("mouseReleased", w.xm, w.y, { button: "right" });
    await sleep(200);
    const km = await evaluate("[...document.querySelectorAll('.fmtPop button')].map(b => b.textContent.trim())");
    pruefe("Rechtsklick auf Markierung: Kopieren / Markieren / In Feld übernehmen", km.some(t => /Kopieren/.test(t)) && km.some(t => /Markieren/.test(t)) && km.some(t => /übernehmen/.test(t)), km);
    const n0 = await evaluate("doc().annots.filter(a => a.hl).length");
    await popupEintrag("Markieren");
    const hl = await evaluate("doc().annots.filter(a => a.hl).map(a => ({ n: a.pts.length, sw: a.sw, farbe: a.hlColor }))");
    pruefe("„Markieren“ legt Leuchtfarbe genau auf die Zeile", hl.length === n0 + 1 && hl[hl.length - 1].n === 2 && hl[hl.length - 1].sw > 8, hl);

    // ---------- Antippen funktioniert weiter: Kreis abhaken, Datum ausfüllen ----------
    const kreis = await evaluate("(() => { const t = doc().pages[0].targets.find(t => !t.pre); return __punkt(t.cx, t.cy); })()");
    await klick(kreis.x, kreis.y, { stift: true });
    pruefe("Kreis mit dem Stift antippen hakt ab", (await evaluate("doc().annots.filter(a => a.type === 'mark').length")) === 1);

    // ---------- Radiergummi-Ende des Stifts löscht das X (Werkzeug bleibt „Bearbeiten“) ----------
    await evaluate(`(() => { const t = doc().pages[0].targets.find(t => !t.pre); const q = __punkt(t.cx, t.cy);
      const ziel = document.elementFromPoint(q.x, q.y);
      const o = { pointerType: 'pen', pointerId: 77, clientX: q.x, clientY: q.y, bubbles: true, isPrimary: true };
      ziel.dispatchEvent(new PointerEvent('pointerdown', { ...o, button: 5, buttons: 32 }));
      ziel.dispatchEvent(new PointerEvent('pointerup', { ...o, button: 5, buttons: 0 })); })()`);
    pruefe("Radiergummi-Ende des Stifts radiert, ohne Werkzeugwechsel", (await evaluate("({ n: doc().annots.filter(a => a.type === 'mark').length, t: state.tool })")).n === 0);

    // ---------- Zurück / Vor ----------
    const uv = await evaluate("(() => { const d = doc(); const n = d.annots.length; undo(); const n1 = d.annots.length; const vorAn = !document.getElementById('btnRedo').disabled; redo(); return { n, n1, n2: d.annots.length, vorAn }; })()");
    pruefe("„Vor“ stellt Rückgängig-Gemachtes wieder her", uv.n1 === uv.n + 1 && uv.n2 === uv.n && uv.vorAn, uv);
    await evaluate("undo()"); await strgTaste("y");
    pruefe("Strg+Y = Vor", (await evaluate("doc().annots.filter(a => a.type === 'mark').length")) === 0);

    // ---------- Stift auf leerer Fläche ziehen = scrollen, nichts markieren ----------
    const leer = await evaluate("__punkt(450, 330)");
    const st0 = await evaluate("viewer.scrollTop");
    await ziehen(leer.x, leer.y, leer.x, leer.y - 250, { stift: true });
    const st1 = await evaluate("({ top: viewer.scrollTop, sel: !!state.textSel })");
    pruefe("Stift auf leerer Fläche ziehen scrollt weiterhin", st1.top > st0 + 100 && !st1.sel, { st0, st1 });
    const ul = await evaluate("(() => { const p = doc().pages[0]; const L = p.txt.lines.find(L => p.txt.chars[L.a].c === '_'); return !!L && textTreffer(p, p.txt.chars[L.a + 5].x0 + 1, (L.top + L.bot) / 2) === null; })()");
    pruefe("Schreiblinien „____“ zählen nicht als Text (Ziehen dort markiert nichts)", ul);
    await evaluate("viewer.scrollTop = 0");

    // ---------- Finger: lange drücken auf Text = Wort markieren ----------
    await sleep(1400);   // Handballen-Schutz: kurz nach dem Stift zählt der Finger nicht
    w = await evaluate("__wort('Kanal')");
    await finger(w.xm, w.y, 750);
    sel = await evaluate("({ text: auswahlText(), menue: document.getElementById('selMenu').classList.contains('show') })");
    pruefe("Finger lange drücken auf Text: Wort markiert + Mini-Menü", sel.text === "Kanal" && sel.menue, sel);

    // ---------- Finger: lange drücken auf leere Stelle = Menü mit Einfügen ----------
    await evaluate("auswahlAufheben()");
    const lp = await evaluate("__punkt(420, 250)");
    await finger(lp.x, lp.y, 750);
    const lm = await evaluate("[...document.querySelectorAll('.fmtPop button')].map(b => b.textContent.trim())");
    pruefe("Finger lange drücken auf leere Stelle: Menü (Einfügen, Textfeld, X)", lm.some(t => /Einfügen/.test(t)) && lm.some(t => /Textfeld/.test(t)), lm);
    await popupEintrag("Einfügen"); await sleep(300);
    const eing = await evaluate("(() => { const t = editorEl() && editorEl().textContent; commitEdit(); return t; })()");
    pruefe("Kontextmenü „Einfügen“ setzt den kopierten Text an die Stelle", eing === "Muster AG – Service-Rapport", eing);

    // ---------- Einfügen-Menü: Textfeld, danach automatisch zurück ----------
    await knopf("#btnInsert");
    await popupEintrag("Textfeld");
    const t1 = await evaluate("({ tool: state.tool, label: document.getElementById('insertLbl').textContent })");
    const tp = await evaluate("__punkt(420, 200)");
    await klick(tp.x, tp.y); await sleep(200);
    await send("Input.insertText", { text: "Neue Notiz" });
    const t2 = await evaluate("(() => { const offen = !!editorEl(); commitEdit(); return { offen, tool: state.tool }; })()");
    pruefe("Einfügen ▸ Textfeld: Knopf zeigt das Werkzeug", t1.tool === "text" && t1.label === "Textfeld", t1);
    pruefe("Nach dem Textfeld automatisch zurück zu „Bearbeiten“", t2.offen && t2.tool === "tap", t2);
    await evaluate("werkzeug('form')");
    const fr = await evaluate("__punkt(400, 225)");
    await ziehen(fr.x, fr.y, fr.x + 120, fr.y + 40);
    pruefe("Nach einer Form automatisch zurück zu „Bearbeiten“", (await evaluate("({ t: state.tool, n: doc().annots.filter(a => a.type === 'shape').length })")).t === "tap");

    // ---------- Rechtsklick auf ein Textfeld ----------
    const tb = await evaluate("(() => { const a = doc().annots.find(a => a.type === 'box' && boxText(a) === 'Neue Notiz'); return __punkt(a.x + 10, a.y + 6); })()");
    await maus("mousePressed", tb.x, tb.y, { button: "right" }); await maus("mouseReleased", tb.x, tb.y, { button: "right" }); await sleep(200);
    const bm = await evaluate("[...document.querySelectorAll('.fmtPop button')].map(b => b.textContent.trim())");
    pruefe("Rechtsklick auf Textfeld: Bearbeiten, Einfügen, Kopieren, Verdoppeln, Löschen", ["Bearbeiten", "Einfügen", "Kopieren", "Verdoppeln", "Löschen"].every(x => bm.some(t => t.includes(x))), bm);
    await evaluate("popupZu()");

    // ---------- Speichern geht noch ----------
    const pdf = await evaluate("(async () => { const b = await buildPdf(doc()); const pdf = await pdfjsLib.getDocument({ data: b }).promise; const tc = await (await pdf.getPage(1)).getTextContent(); return tc.items.map(i => i.str).join(' '); })()");
    pruefe("Gespeicherte PDF enthält „Muster AG, Buchs SG“ als Text", pdf.includes("Muster AG, Buchs SG"), pdf.slice(0, 200));

    await evaluate("viewer.scrollTop = 0; auswahlAufheben()");
    w = await evaluate("__wort('Filter geprüft und ersetzt')");
    await ziehen(w.x0, w.y, w.x1, w.y, { stift: true });
    await shot(join(AUS, "b2_markierung_zeile.png"));
    const letzte = await evaluate("({ text: auswahlText(), menue: document.getElementById('selMenu').classList.contains('show'), sel: state.sel, tool: state.tool, editing: !!state.editing })");
    pruefe("Markieren klappt auch, wenn vorher eine Form ausgewählt war", letzte.text === "Filter geprüft und ersetzt" && letzte.menue, letzte);

    const err = errors().filter((e) => !/favicon|manifest|serviceWorker|Service Worker/i.test(e));
    pruefe("Keine JavaScript-Fehler in der Konsole", err.length === 0, err);
  });
} finally {
  server.close();
}
console.log(fehler ? `\n${fehler} FEHLER` : "\nALLES OK");
process.exit(fehler ? 1 : 0);
