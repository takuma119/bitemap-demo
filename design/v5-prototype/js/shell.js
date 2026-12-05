/* Review shell: live phone, pins, verdicts, saving to the artifact db, Send to Claude. */
(() => {
"use strict";
const V5 = window.V5;
const $ = (s, el = document) => el.querySelector(s);
const esc = V5.esc;
const IDS = V5.order.slice();
const SC = V5.screens;
const VERD = { ok: { label: "Looks right", key: "a", sub: "A" }, tweak: { label: "Small changes", key: "s", sub: "S" }, redo: { label: "Rethink", key: "r", sub: "R" } };
const KINDS = { change: { label: "Change", ph: "What should change here?" }, remove: { label: "Remove", ph: "Why should it go? (optional)" }, keep: { label: "Keep", ph: "What works here? (optional)" } };
const FROM = { v2: "from v2", v3: "from v3", mix: "v2 + v3", new: "new" };
const OLDV = { ok: "You said ok in v4", tweak: "Small changes in v4", redo: "You asked to rethink it in v4" };

const blank = () => ({ verdict: null, note: "", pins: [] });
const state = { s: Object.fromEntries(IDS.map(id => [id, blank()])), general: "", status: "open", doneAt: null };
const ui = { view: "page", cur: IDS[0], mode: "use", open: null };
let OLD = { pages: {} };
const clamp01 = n => Math.min(1, Math.max(0, n));
const uid = () => Math.random().toString(36).slice(2, 9);
const iso = () => new Date().toISOString();
const clean = s => String(s || "").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "");
function norm(d) {
  const o = blank();
  if (!d || typeof d !== "object") return o;
  if (VERD[d.verdict]) o.verdict = d.verdict;
  if (typeof d.note === "string") o.note = d.note.slice(0, 4000);
  if (Array.isArray(d.pins)) o.pins = d.pins.filter(x => x && Number.isFinite(+x.x) && Number.isFinite(+x.y)).slice(0, 60).map(x => ({ id: typeof x.id === "string" && x.id ? x.id : uid(), x: clamp01(+x.x), y: clamp01(+x.y), kind: KINDS[x.kind] ? x.kind : "change", note: typeof x.note === "string" ? x.note.slice(0, 2000) : "", theme: x.theme === "dark" ? "dark" : "light" }));
  return o;
}
const hasContent = d => !!(d.verdict || d.note || d.pins.length);

/* ---------------------------------------------------- local + db saving */
const LS = "bm-v5-review-1", LS_UI = "bm-v5-ui-1";
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage off */ } };
const saveLocal = () => lsSet(LS, { s: state.s, general: state.general, status: state.status, doneAt: state.doneAt });
let db = null, comments = null, dbState = "connecting", saveErr = "";
const timers = new Map(), dirty = new Set(), inflight = new Map();
function touch(key, delay = 500) { dirty.add(key); saveLocal(); clearTimeout(timers.get(key)); timers.set(key, setTimeout(() => flush(key), delay)); showSave(); }
function bodyFor(key) {
  if (key === "review/status") return { status: state.status, general: clean(state.general), doneAt: state.doneAt || null, at: iso() };
  const id = key.slice(8), s = SC[id], d = state.s[id];
  return { title: s.zh + " · " + s.en, section: s.sec, from: s.from, verdict: d.verdict, note: clean(d.note), pins: d.pins.map(x => ({ id: x.id, x: +x.x.toFixed(4), y: +x.y.toFixed(4), kind: x.kind, note: clean(x.note), theme: x.theme })), at: iso() };
}
async function flush(key, retried) {
  clearTimeout(timers.get(key)); timers.delete(key);
  if (!db) { dirty.delete(key); showSave(); return; }
  while (inflight.has(key)) { try { await inflight.get(key); } catch (e) { /* owner handles */ } }
  if (!dirty.has(key)) return;
  dirty.delete(key);
  const p = db.doc(key).set(bodyFor(key));
  inflight.set(key, p); showSave();
  try { await p; saveErr = ""; }
  catch (e) {
    dirty.add(key);
    const code = e && e.code;
    if ((code === "unavailable" || !code) && !retried) { inflight.delete(key); setTimeout(() => flush(key, true), 800 + Math.random() * 1200); return; }
    saveErr = code === "quota_exceeded" ? "Storage is full" : code === "invalid_argument" ? "Saving isn't allowed for you here" : "Couldn't save (" + (code || "error") + ")";
  } finally { if (inflight.get(key) === p) inflight.delete(key); showSave(); }
}
const flushAll = () => Promise.all([...new Set([...dirty, ...timers.keys()])].map(k => flush(k)));
function showSave() {
  const el = $("#save"); el.classList.toggle("err", !!saveErr);
  el.textContent = saveErr || (dbState === "local" ? "Saved in this browser only" : dbState === "connecting" ? "Loading your review…" : dbState === "slow" ? "Can't reach saved review yet" : (dirty.size || inflight.size) ? "Saving…" : "All changes saved");
}

/* -------------------------------------------------------------- render */
const vchip = v => v ? `<span class="vd vd-${v}">${v === "ok" ? "ok" : v}</span>` : `<span class="vd vd-open">open</span>`;
function counts() { const c = { done: 0, ok: 0, tweak: 0, redo: 0, pins: 0 }; IDS.forEach(id => { const d = state.s[id]; if (d.verdict) { c.done++; c[d.verdict]++; } c.pins += d.pins.length; }); return c; }
function renderTop() {
  const c = counts(), n = IDS.length, w = k => (c[k] / n * 100).toFixed(2) + "%";
  $("#bar").innerHTML = `<span style="width:${w("ok")};background:var(--ok)"></span><span style="width:${w("tweak")};background:var(--tweak)"></span><span style="width:${w("redo")};background:var(--redo)"></span>`;
  $("#prog-t").innerHTML = `<b>${c.done}</b> of ${n} reviewed · ${c.pins} pin${c.pins === 1 ? "" : "s"}`;
  document.querySelectorAll("[data-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === ui.mode)));
  document.querySelectorAll("[data-ptheme]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.ptheme === "dark") === V5.dark)));
  showSave();
}
function renderRail() {
  let h = "";
  for (const [sid, zh, en] of V5.SECTIONS) {
    const items = IDS.filter(id => SC[id].sec === sid);
    h += `<div class="rail-h">${zh}<span>${en}</span></div>`;
    for (const id of items) {
      const s = SC[id], d = state.s[id], on = ui.view === "page" && id === ui.cur;
      h += `<button type="button" class="ri${on ? " on" : ""}" data-goto="${id}"${on ? ' aria-current="page"' : ""}><span class="ri-t"><span class="ri-zh" lang="zh-Hant">${esc(s.zh)}</span><span class="ri-en">${s.key ? "★ " : ""}${esc(s.en)}${OLD.pages[id] && OLD.pages[id].verdict ? " · v4 " + OLD.pages[id].verdict : ""}</span></span><span class="ri-m">${d.pins.length ? `<span class="pc">${d.pins.length}</span>` : ""}${vchip(d.verdict)}</span></button>`;
    }
  }
  h += `<button type="button" class="ri ri-fin${ui.view === "finish" ? " on" : ""}" data-goto="finish">Finish and send to Claude</button>`;
  $("#rail").innerHTML = h;
  const on = $(".ri.on", $("#rail")); if (on) on.scrollIntoView({ block: "nearest" });
  $("#jump").innerHTML = V5.SECTIONS.map(([sid, zh, en]) => `<optgroup label="${zh} ${en}">` + IDS.filter(id => SC[id].sec === sid).map(id => `<option value="${id}"${id === ui.cur && ui.view === "page" ? " selected" : ""}>${esc(SC[id].zh)} · ${esc(SC[id].en)} — ${state.s[id].verdict || "open"}</option>`).join("") + `</optgroup>`).join("") + `<option value="finish"${ui.view === "finish" ? " selected" : ""}>Finish and send to Claude</option>`;
}
function oldBlock(id) {
  const o = OLD.pages[id];
  if (!o) return `<div class="old"><div class="old-h"><span class="old-pick">New</span>New in v5.</div></div>`;
  if (o.isGeneral) return `<div class="old"><div class="old-h"><span class="old-pick">Overall</span>Your overall note on v4</div><p class="old-note">“${esc(o.note)}”</p></div>`;
  const pins = (o.pins || []).map((p, i) => Object.assign({ n: i + 1 }, p));
  const v4 = `<div class="thumb"><img src="shots/v4/${id}-light.jpg" alt="v4 screen you reviewed" loading="lazy">${pins.map(p => `<span class="tp k-${p.kind}" style="left:${(p.x * 100).toFixed(1)}%;top:${(p.y * 100).toFixed(1)}%">${p.n}</span>`).join("")}<small>v4 · your pins</small></div>`;
  const refs = (o.refs || []).map(r => `<div class="thumb"><img src="shots/${r.side}/${r.route}-light.jpg" alt="${r.side} screen you pointed to" loading="lazy"><small>${r.side} · the one you pointed to</small></div>`).join("");
  const list = pins.length ? `<ul class="olds">${pins.map(p => `<li><i class="k-${p.kind}">${p.n}</i><span><b>${KINDS[p.kind].label}</b>${p.note ? ": " + esc(p.note) : ""}</span></li>`).join("")}</ul>` : "";
  const v = o.verdict;
  return `<div class="old"><div class="old-h">${v ? `<span class="vd vd-${v}">${v}</span>` : `<span class="old-pick">open</span>`}${v ? OLDV[v] : "Not reviewed in v4"}</div>${o.note ? `<p class="old-note">“${esc(o.note)}”</p>` : ""}<div class="thumbs">${v4}${refs}</div>${list}</div>`;
}
function renderPanel() {
  const id = ui.cur, s = SC[id], d = state.s[id], idx = IDS.indexOf(id);
  const sec = V5.SECTIONS.find(x => x[0] === s.sec);
  $("#panel").innerHTML =
    `<div><div class="eyebrow">${sec[1]} ${sec[2]} · ${idx + 1} / ${IDS.length}${s.key ? " · ★ key screen" : ""}</div><h2><span lang="zh-Hant">${esc(s.zh)}</span><span class="en">${esc(s.en)}</span><span class="from">${FROM[s.from] || s.from}</span></h2></div>` +
    `<div class="blk"><h3>What changed in v5</h3><ul class="chg">${s.changes.map(c => `<li>${esc(c)}</li>`).join("")}</ul></div>` +
    `<div class="blk"><h3>Your v4 review</h3>${oldBlock(id)}</div>` +
    `<div class="blk"><h3>Your pins on v5</h3><div id="pl"></div></div>` +
    `<div class="blk" style="display:flex;flex-direction:column;gap:6px"><label for="note" style="font-weight:600;font-size:13px">Notes on this screen</label><textarea id="note" class="tfield" rows="3" maxlength="4000" placeholder="Flow, wording, anything the pins don't cover"></textarea></div>` +
    `<div class="verdict" role="group" aria-label="Your verdict"><div class="vbtns">${Object.entries(VERD).map(([k, v]) => `<button type="button" class="vb" data-v="${k}" aria-pressed="${d.verdict === k}">${v.label}<small>key ${v.sub}</small></button>`).join("")}</div>` +
    `<div class="vnav"><button type="button" class="btn" data-act="prev">← Back</button><button type="button" class="btn" data-act="next">Next →</button></div></div>`;
  $("#note").value = d.note;
  $("#stage-t").innerHTML = `<b lang="zh-Hant">${esc(s.zh)}</b> · ${idx + 1}/${IDS.length}`;
  renderPins();
}
function renderPins() {
  if (ui.view !== "page") return;
  const d = state.s[ui.cur];
  $("#pinlayer").innerHTML = d.pins.map((x, i) => `<button type="button" class="pin k-${x.kind}${ui.open && ui.open.id === x.id ? " on" : ""}" data-pin="${x.id}" style="left:${(x.x * 100).toFixed(2)}%;top:${(x.y * 100).toFixed(2)}%" aria-label="Pin ${i + 1}, ${KINDS[x.kind].label}${x.note ? ": " + esc(x.note) : ""}">${i + 1}</button>`).join("");
  const pl = $("#pl");
  if (pl) pl.innerHTML = d.pins.length ? `<ol class="pl">${d.pins.map((x, i) => `<li><button type="button" data-pin="${x.id}"><span class="pd k-${x.kind}">${i + 1}</span><b>${KINDS[x.kind].label}</b><span class="n">${x.note ? esc(x.note) : "<em>No note</em>"}</span></button></li>`).join("")}</ol>` : `<p class="empty">Switch to Pin (or press P), then click the phone to mark what to change, remove or keep.</p>`;
}
function renderLive() {
  renderTop(); renderRail();
  if (ui.view === "page") {
    const d = state.s[ui.cur];
    document.querySelectorAll(".vb").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === d.verdict)));
    const n = $("#note"); if (n && document.activeElement !== n && n.value !== d.note) n.value = d.note;
    if (!ui.open) renderPins();
  } else { renderFinishLists(); const g = $("#general"); if (g && document.activeElement !== g && g.value !== state.general) g.value = state.general; }
}

/* ---------------------------------------------------------------- pins */
function addPin(x, y) {
  const d = state.s[ui.cur]; if (d.pins.length >= 60) return;
  const pin = { id: uid(), x: clamp01(x), y: clamp01(y), kind: "change", note: "", theme: V5.dark ? "dark" : "light" };
  d.pins.push(pin); touch("screens/" + ui.cur); openPin(pin.id, true); renderTop(); renderRail();
}
function openPin(id, isNew) {
  closePop(true);
  const d = state.s[ui.cur], pin = d.pins.find(x => x.id === id); if (!pin) return;
  ui.open = { id, isNew: !!isNew };
  const wrap = $("#ph-wrap"), num = d.pins.indexOf(pin) + 1;
  const el = document.createElement("div");
  el.className = "pop"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Pin " + num);
  el.innerHTML = `<div class="pop-h"><span class="pd k-${pin.kind}">${num}</span><span class="w">${esc(SC[ui.cur].zh)}</span><button type="button" class="x" data-pact="close" aria-label="Close">×</button></div>` +
    `<div class="kinds">${Object.keys(KINDS).map(k => `<button type="button" data-kind="${k}" aria-pressed="${pin.kind === k}">${KINDS[k].label}</button>`).join("")}</div>` +
    `<textarea id="pop-text" rows="3" maxlength="2000" aria-label="Note for this pin" placeholder="${esc(KINDS[pin.kind].ph)}"></textarea>` +
    `<div class="pop-f"><button type="button" class="del" data-pact="del">Delete pin</button><button type="button" class="btn primary" data-pact="done">Done</button></div>`;
  wrap.appendChild(el);
  const W = wrap.clientWidth, H = wrap.clientHeight, pw = el.offsetWidth, ph = el.offsetHeight;
  el.style.left = Math.min(Math.max(pin.x * W - pw / 2, -40), W - pw + 40) + "px";
  let top = pin.y * H + 20; if (top + ph > H) top = pin.y * H - ph - 20;
  el.style.top = Math.max(0, top) + "px";
  const ta = $("#pop-text", el); ta.value = pin.note; ta.focus({ preventScroll: true });
  renderPins();
}
function closePop(commit) {
  const el = $("#ph-wrap .pop"); if (el) el.remove();
  if (!ui.open) return;
  const o = ui.open; ui.open = null;
  const d = state.s[ui.cur];
  if (!commit && o.isNew) { const p = d.pins.find(x => x.id === o.id); if (p && !p.note.trim()) { d.pins = d.pins.filter(x => x.id !== o.id); touch("screens/" + ui.cur); } }
  renderPins(); renderTop(); renderRail();
}
const curPin = () => ui.open ? state.s[ui.cur].pins.find(x => x.id === ui.open.id) : null;

/* -------------------------------------------------------------- finish */
function shortSummary() {
  const c = counts();
  const head = [`BiteMap v5 review is done. Please read my verdicts and pins, then make the changes.`, `Reviewed ${c.done}/${IDS.length}: looks right ${c.ok} · small changes ${c.tweak} · rethink ${c.redo} · ${c.pins} pins.`];
  const g = clean(state.general).trim(); if (g) head.push("Overall: " + (g.length > 1200 ? g.slice(0, 1200) + "…" : g));
  const rows = IDS.filter(id => hasContent(state.s[id])).map(id => { const d = state.s[id]; return `- ${id}: ${d.verdict || "open"}${d.pins.length ? ", " + d.pins.length + " pin" + (d.pins.length > 1 ? "s" : "") : ""}${d.note ? ", note" : ""}`; });
  const tail = "Everything (pin positions, notes) is saved in this page's data: collection screens, doc review/status.";
  let out = head.concat(rows).concat([tail]).join("\n");
  if (out.length > 3800) out = head.join("\n") + "\n" + rows.slice(0, 30).join("\n") + "\n…\n" + tail;
  return out;
}
function fullSummary() {
  const c = counts(), out = [`BiteMap v5 review`, `Reviewed ${c.done}/${IDS.length}: ok ${c.ok} · tweak ${c.tweak} · rethink ${c.redo} · ${c.pins} pins.`];
  if (state.general.trim()) out.push("", "Overall: " + state.general.trim());
  IDS.forEach(id => { const d = state.s[id]; if (!hasContent(d)) return; out.push("", `${id} (${SC[id].zh}): ${d.verdict || "open"}`); d.pins.forEach((x, i) => out.push(`  - pin ${i + 1} · ${KINDS[x.kind].label} @ x ${Math.round(x.x * 100)}%, y ${Math.round(x.y * 100)}%${x.note ? ": " + x.note.replace(/\n+/g, " ") : ""}`)); if (d.note) out.push("  - Note: " + d.note.replace(/\n+/g, " ")); });
  return out.join("\n");
}
function renderFinish() {
  $("#stage").hidden = true; $("#panel").hidden = true;
  let f = $("#fin"); if (!f) { f = document.createElement("section"); f.id = "fin"; f.className = "fin"; $("#layout").appendChild(f); }
  f.hidden = false;
  f.innerHTML = `<div class="jump"><label for="jump2" class="eyebrow">Screen</label><select id="jump2">${$("#jump").innerHTML}</select></div><div><div class="eyebrow">Last step</div><h2>Send your review to Claude</h2></div>` +
    `<p class="lede">Claude reads every verdict, pin and note from this page, then makes the changes. You can keep editing after you send and send again.</p>` +
    `<div class="tally" id="tally"></div><div style="display:flex;flex-direction:column;gap:6px"><label for="general" style="font-weight:600">Overall notes for Claude</label><textarea id="general" class="tfield" rows="5" maxlength="4000" placeholder="The big picture: what works, what still feels off, what to build first."></textarea></div>` +
    `<div class="send-row"><button type="button" class="btn primary big" id="send">Send to Claude</button><button type="button" class="btn big" id="copy">Copy summary</button></div><p class="note" id="send-note">Checking whether Claude is listening…</p><div id="copy-wrap"></div><div class="frs" id="fin-list"></div>`;
  $("#general").value = state.general;
  renderFinishLists(); checkSend();
}
function renderFinishLists() {
  const c = counts(), t = $("#tally"); if (!t) return;
  t.innerHTML = [[`${c.done}/${IDS.length}`, "reviewed"], [c.ok, "looks right"], [c.tweak, "small changes"], [c.redo, "rethink"], [c.pins, "pins"]].map(([n, l]) => `<div class="tl"><b>${n}</b><span>${l}</span></div>`).join("");
  $("#fin-list").innerHTML = IDS.map(id => { const d = state.s[id]; const bits = d.pins.map(x => `${KINDS[x.kind].label.toLowerCase()}${x.note ? ": " + x.note : ""}`); if (d.note) bits.push("note: " + d.note); const det = bits.join(" · ");
    return `<button type="button" class="fr" data-goto="${id}"><span lang="zh-Hant"><b>${esc(SC[id].zh)}</b> <small style="color:var(--faint)">${esc(SC[id].en)}</small></span><span>${d.pins.length ? `<span class="pc">${d.pins.length}</span> ` : ""}${vchip(d.verdict)}</span>${det ? `<span class="fr-d">${esc(det.length > 240 ? det.slice(0, 240) + "…" : det)}</span>` : ""}</button>`; }).join("");
}
let canSend = "off";
async function checkSend() {
  const btn = $("#send"), note = $("#send-note"); if (!btn) return;
  canSend = "off";
  if (comments) { try { canSend = await comments.canSendToClaude(); } catch (e) { canSend = "off"; } }
  if (!$("#send")) return;
  const msg = { available: "Claude is watching this page and gets a note the moment you send.", no_session: "No Claude session is watching this page right now. Sending marks the review done; then tell Claude in the terminal.", writers_only: "Only editors of this page can send to Claude. Sending marks the review done.", off: db ? "Sending to Claude isn't available in this view. Sending marks the review done; then tell Claude in the terminal." : "This view can't save to the page. Use Copy summary and paste it to Claude." };
  btn.textContent = canSend === "available" ? "Send to Claude" : "Mark review done";
  btn.disabled = !db && canSend !== "available";
  if (!note.dataset.fresh) { note.className = "note"; note.textContent = msg[canSend] || msg.off; }
}
async function onSend(btn) {
  const note = $("#send-note"); note.dataset.fresh = "1"; closePop(true);
  state.status = "done"; state.doneAt = iso(); dirty.add("review/status"); saveLocal();
  const saving = flushAll();
  if (canSend !== "available" || !comments) { await saving; note.className = "note good"; note.textContent = db ? "Marked done and saved. Tell Claude in the terminal: “v5 review is done.”" : "Saved in this browser only. Use Copy summary and paste it to Claude."; renderTop(); return; }
  btn.disabled = true; note.className = "note"; note.textContent = "Sending… If claude.ai asks, allow this page to post a comment for you.";
  try { const anchor = await comments.anchorFor(btn); await comments.sendToClaude({ anchor, text: shortSummary() }); note.className = "note good"; note.textContent = "Sent. Claude got a note and is reading your review. Its reply shows up as a comment on this page."; }
  catch (e) { const code = e && e.code; note.className = "note bad"; note.textContent = ({ consent_required: "Not sent: the page isn't allowed to comment for you yet. Press Send again and choose Allow.", forbidden: "Commenting from this page is off for you. Your review is saved; tell Claude in the terminal that you're done.", claude_unavailable: "No Claude session could take it right now. Your review is saved; tell Claude in the terminal.", rate_limited: "Too many sends in a row. Wait a few seconds and send again." })[code] || "Not sent (" + (code || "error") + "). Your review is saved; tell Claude in the terminal."; }
  finally { btn.disabled = false; await saving; renderTop(); }
}
async function onCopy(btn) {
  const text = fullSummary();
  try { await navigator.clipboard.writeText(text); btn.textContent = "Copied"; setTimeout(() => { if (btn.isConnected) btn.textContent = "Copy summary"; }, 1600); }
  catch (e) { $("#copy-wrap").innerHTML = `<label for="copy-text" class="note">Copying is blocked here. Select the text and copy it:</label><textarea id="copy-text" class="tfield" style="min-height:160px;font:12px ui-monospace,Menlo,monospace" readonly></textarea>`; const ta = $("#copy-text"); ta.value = text; ta.focus(); ta.select(); }
}

/* ---------------------------------------------------------- navigation */
function goto(id) { const h = id === "finish" ? "#finish" : "#s-" + id; if (location.hash !== h) location.hash = h; else route(); }
function route() {
  closePop(true);
  const h = location.hash.slice(1);
  if (h === "finish") { ui.view = "finish"; renderFinish(); renderTop(); renderRail(); return; }
  ui.view = "page";
  const id = h.startsWith("s-") ? h.slice(2) : ""; if (SC[id]) ui.cur = id;
  $("#stage").hidden = false; $("#panel").hidden = false; const f = $("#fin"); if (f) f.hidden = true;
  if (V5.cur !== ui.cur) V5.go(ui.cur, { silent: true });
  renderPanel(); renderTop(); renderRail(); fit();
}
V5.onNav = id => { closePop(true); ui.cur = id; history.replaceState(null, "", "#s-" + id); renderPanel(); renderTop(); renderRail(); };
function step(dir) { const i = IDS.indexOf(ui.cur), n = IDS[i + dir]; if (n) { V5.stack = []; goto(n); } else if (dir > 0) goto("finish"); }
function setVerdict(k) { const d = state.s[ui.cur]; d.verdict = d.verdict === k ? null : k; touch("screens/" + ui.cur, 200); renderLive(); }
function setMode(m) { ui.mode = m; $("#ph-wrap").dataset.pinmode = m === "pin" ? "on" : "off"; renderTop(); lsSet(LS_UI, { mode: ui.mode, dark: V5.dark }); }
const sysDark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
V5.setDark = v => { V5.dark = v === null || v === undefined ? sysDark() : !!v; V5.rerender(); renderTop(); lsSet(LS_UI, { mode: ui.mode, dark: V5.dark }); };

/* ---------------------------------------------------------- phone fit */
function fit() {
  const wrap = $("#ph-wrap"), stage = $("#stage");
  if (!wrap || stage.hidden) return;
  const narrow = innerWidth <= 820;
  const availH = narrow ? 853 : innerHeight - $("#top").offsetHeight - 110;
  const availW = stage.clientWidth - 40;
  const s = Math.max(.5, Math.min(1, availH / 853, availW / 394));
  wrap.style.width = 394 * s + "px"; wrap.style.height = 853 * s + "px";
  wrap.style.setProperty("--s", s);
  $("#phone").style.transform = `scale(${s})`;
}
const setTopH = () => document.documentElement.style.setProperty("--top-h", $("#top").offsetHeight + "px");

/* -------------------------------------------------------------- events */
document.addEventListener("click", e => {
  const t = e.target;
  const pop = t.closest("#ph-wrap .pop");
  if (pop) {
    const pin = curPin(), kind = t.closest("[data-kind]"), act = t.closest("[data-pact]");
    if (kind && pin) { pin.kind = kind.dataset.kind; touch("screens/" + ui.cur); pop.querySelectorAll("[data-kind]").forEach(b => b.setAttribute("aria-pressed", String(b === kind))); $(".pop-h .pd", pop).className = "pd k-" + pin.kind; $("#pop-text", pop).placeholder = KINDS[pin.kind].ph; renderPins(); }
    else if (act && act.dataset.pact === "del" && pin) { const d = state.s[ui.cur]; d.pins = d.pins.filter(x => x.id !== pin.id); ui.open = null; pop.remove(); touch("screens/" + ui.cur); renderPins(); renderTop(); renderRail(); }
    else if (act && act.dataset.pact === "done") closePop(true);
    else if (act && act.dataset.pact === "close") closePop(false);
    return;
  }
  const pinEl = t.closest("[data-pin]"); if (pinEl) { e.stopPropagation(); openPin(pinEl.dataset.pin, false); return; }
  if (t.closest("#pinlayer")) { if (ui.open) { closePop(true); return; } const r = $("#pinlayer").getBoundingClientRect(); addPin((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); return; }
  if (ui.open && !t.closest("#phone")) closePop(true);
  const g = t.closest("[data-goto]"); if (g) { V5.stack = []; goto(g.dataset.goto); return; }
  const v = t.closest(".vb"); if (v) { setVerdict(v.dataset.v); return; }
  const a = t.closest("[data-act]"); if (a && !a.closest("#phone")) { if (a.dataset.act === "prev") step(-1); if (a.dataset.act === "next") step(1); return; }
  const m = t.closest("[data-mode]"); if (m) { setMode(m.dataset.mode); return; }
  const pt = t.closest("[data-ptheme]"); if (pt) { V5.setDark(pt.dataset.ptheme === "dark"); return; }
  if (t.closest("#send")) { onSend(t.closest("#send")); return; }
  if (t.closest("#copy")) { onCopy(t.closest("#copy")); return; }
}, true);
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "note") { state.s[ui.cur].note = t.value; touch("screens/" + ui.cur, 700); }
  else if (t.id === "pop-text") { const p = curPin(); if (p) { p.note = t.value; touch("screens/" + ui.cur, 700); if (ui.open) ui.open.isNew = ui.open.isNew && !t.value.trim(); const pl = $("#pl"); if (pl) { const keep = ui.open; ui.open = null; renderPins(); ui.open = keep; } } }
  else if (t.id === "general") { state.general = t.value; touch("review/status", 700); }
});
document.addEventListener("change", e => { if (e.target.id === "jump" || e.target.id === "jump2") { V5.stack = []; goto(e.target.value); } });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && ui.open) { e.preventDefault(); closePop(false); return; }
  const t = e.target;
  if (t.id === "pop-text" && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); closePop(true); return; }
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.metaKey || e.ctrlKey || e.altKey || ui.open) return;
  if (e.key === "ArrowRight") { e.preventDefault(); step(1); return; }
  if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); return; }
  const k = e.key.toLowerCase();
  if (k === "p") { e.preventDefault(); setMode(ui.mode === "pin" ? "use" : "pin"); return; }
  if (ui.view !== "page") return;
  const hit = Object.keys(VERD).find(x => VERD[x].key === k); if (hit) { e.preventDefault(); setVerdict(hit); }
});
window.addEventListener("hashchange", route);
window.addEventListener("resize", () => { setTopH(); fit(); });
if (window.ResizeObserver) new ResizeObserver(() => { setTopH(); fit(); }).observe($("#top"));

/* ---------------------------------------------------------------- boot */
async function boot() {
  const su = lsGet(LS_UI);
  V5.dark = su && typeof su.dark === "boolean" ? su.dark : sysDark();
  if (su && su.mode === "pin") ui.mode = "pin";
  const local = lsGet(LS);
  if (local && local.s) { IDS.forEach(id => { if (local.s[id]) state.s[id] = norm(local.s[id]); }); if (typeof local.general === "string") state.general = local.general; if (local.status === "done") { state.status = "done"; state.doneAt = local.doneAt || null; } }
  V5.mountPhone($("#phone"));
  await Promise.all([V5.loadManifest(), fetch("data/old.json").then(r => r.ok ? r.json() : { pages: {} }).then(j => { OLD = j; }).catch(() => {})]);
  setMode(ui.mode); setTopH();
  if (!location.hash) history.replaceState(null, "", "#s-" + IDS[0]);
  route();
  connect();
}
async function connect() {
  const use = window.claude && window.claude.use;
  if (!use) { dbState = "local"; showSave(); return; }
  let api = null;
  try { api = await use("db"); } catch (e) { api = null; }
  try { comments = await use("comments"); } catch (e) { comments = null; }
  if (!api) { dbState = "local"; showSave(); if (ui.view === "finish") checkSend(); return; }
  db = api;
  let confirmed = false, seeded = false;
  const slow = setTimeout(() => { if (!confirmed) { dbState = "slow"; showSave(); } }, 10000);
  db.collection("screens").onSnapshot(snap => {
    const fromServer = !snap.metadata.fromCache;
    if (fromServer && !confirmed) { confirmed = true; clearTimeout(slow); dbState = "ok"; }
    let changed = false; const seen = new Set();
    snap.docs.forEach(doc => {
      if (!SC[doc.id]) return; seen.add(doc.id);
      const k = "screens/" + doc.id;
      if (dirty.has(k) || inflight.has(k) || timers.has(k)) return;
      if (ui.open && doc.id === ui.cur) return;
      state.s[doc.id] = norm(doc.data()); changed = true;
    });
    if (fromServer && !seeded) { seeded = true; IDS.forEach(id => { if (!seen.has(id) && hasContent(state.s[id])) touch("screens/" + id, 50); }); }
    if (changed) saveLocal();
    renderLive(); showSave();
  }, err => { clearTimeout(slow); dbState = "ok"; saveErr = "Saved review can't load (" + (err && err.code || "error") + ")"; showSave(); });
  db.doc("review/status").onSnapshot(s => {
    const k = "review/status"; if (dirty.has(k) || inflight.has(k) || timers.has(k)) return;
    if (s.exists) { const d = s.data() || {}; state.status = d.status === "done" ? "done" : "open"; state.general = typeof d.general === "string" ? d.general : ""; state.doneAt = typeof d.doneAt === "string" ? d.doneAt : null; saveLocal(); renderLive(); }
  }, () => {});
  if (ui.view === "finish") checkSend();
}
boot();
})();
