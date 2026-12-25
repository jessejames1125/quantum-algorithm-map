// Loads the map data, draws the map, and runs the search, the filters, the details card and the list.
{
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const a in attrs) e.setAttribute(a, attrs[a]); e.append(...kids); return e; };
const num = n => Math.round(n).toLocaleString('en-US');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FACE = '"Barlow Semi Condensed","Arial Narrow",Arial,sans-serif';
const FIRST = 1982, LAST = 2026, PAPERS_MB = 2.6;

const CLASSES = {
  X: { name: 'Superpolynomial', about: 'Far faster than any known classical method, on paper', color: 'x' },
  P: { name: 'Polynomial', about: 'Faster by a power, like the square root in Grover’s search', color: 'p' },
  H: { name: 'Unproven', about: 'No proven speedup: heuristics and experiments', color: 'h' },
  B: { name: 'Building block', about: 'A part used inside other algorithms', color: 'n' },
  Q: { name: 'Quantum input', about: 'Works on quantum states or devices, so there is no classical rival', color: 'n' },
  Z: { name: 'Claim fell', about: 'Withdrawn, refuted, or matched by a classical method', color: 'n' },
};
const ALL = Object.keys(CLASSES);
const MACHINES = { F: 'Error-corrected quantum computer', N: 'Near-term quantum device', A: 'Annealer or analog simulator', O: 'Photonic or continuous-variable' };

function glyph(kind) {
  const c = `var(--${CLASSES[kind].color})`;
  const shape = {
    X: ['circle', { cx: 8, cy: 8, r: 5.6, fill: c }], P: ['path', { d: 'M8 1.8 14.6 13.4H1.4z', fill: c }],
    H: ['circle', { cx: 8, cy: 8, r: 4.5, fill: 'none', stroke: c, 'stroke-width': 3 }], B: ['path', { d: 'M3 3h10v10H3z', fill: c }],
    Q: ['path', { d: 'M8 1 15 8 8 15 1 8z', fill: c }], Z: ['path', { d: 'M3 3l10 10M13 3 3 13', fill: 'none', stroke: c, 'stroke-width': 2.8 }],
  }[kind];
  return svg('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, svg(...shape));
}

// ---- state
const view = { x: 6600, y: 5200, k: 1 };                       // the map point in the middle of the picture, and the zoom
const state = { on: new Set(ALL), machine: '', from: FIRST, to: LAST, dots: true, sure: false };
const list = { kind: 'named', sort: 'when', dir: -1, page: 0 };
let regions = [], families = [], named = [], papers = [], picked = null, hovered = null;
let W = 0, H = 0, CX = 0, CY = 0, base = 1, box = [0, 0, 13200, 10400], col = {}, queued = false, flight = 0;
const cv = $('map'), ctx = cv.getContext('2d');
const byId = {};

// ---- colours, read from the style sheet so that both themes work
function readColours() {
  const probe = el('i'); document.body.append(probe);
  for (const c of ['sea', 'shoal', 'land', 'ink', 'ink-2', 'border', 'dot', 'wash', 'x', 'p', 'h', 'n']) { probe.style.color = `var(--${c})`; col[c] = getComputedStyle(probe).color; }
  probe.remove(); redraw();
}
new MutationObserver(readColours).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColours);

// ---- a lookup grid, for drawing only what is in sight and for finding what is under the pointer
const CELL = 200;
class Grid {
  constructor(items) { this.cells = new Map(); for (const i of items) { const c = (i.x / CELL | 0) + (i.y / CELL | 0) * 1000; this.cells.has(c) ? this.cells.get(c).push(i) : this.cells.set(c, [i]); } }
  *within(x0, y0, x1, y1) {
    for (let b = Math.max(0, y0 / CELL | 0); b <= y1 / CELL; b++) for (let a = Math.max(0, x0 / CELL | 0); a <= x1 / CELL; a++) { const c = this.cells.get(a + b * 1000); if (c) yield* c; }
  }
  nearest(x, y, r) {
    let best = null, d = r * r;
    for (const i of this.within(x - r, y - r, x + r, y + r)) if (i.shown) { const e = (i.x - x) ** 2 + (i.y - y) ** 2; if (e < d) { d = e; best = i; } }
    return best;
  }
}
let namedGrid = new Grid([]), paperGrid = new Grid([]);

// a coarse picture of the land: which region is where, to keep names out of the sea and out of the neighbours
const LM = 20; let landMask = null, landW = 0, landH = 0;
function drawMask() {
  const c = el('canvas'); landW = c.width = Math.ceil(13200 / LM) + 20; landH = c.height = Math.ceil(10400 / LM) + 20;
  const g = c.getContext('2d', { willReadFrequently: true }); g.scale(1 / LM, 1 / LM); g.lineWidth = 150; g.lineJoin = 'round';
  for (const r of regions) g.stroke(r.path);
  regions.forEach((r, i) => { r.code = 20 * (i + 1); g.fillStyle = `rgb(${r.code},0,0)`; g.fill(r.path); });
  landMask = g.getImageData(0, 0, landW, landH).data;
}
const landAt = (x, y) => { const a = x / LM | 0, b = y / LM | 0, i = (b * landW + a) * 4; return a >= 0 && b >= 0 && a < landW && b < landH && landMask[i + 3] ? landMask[i] : -1; };   // -1 is the sea

// ---- view
const scale = () => base * view.k;
const toMap = (px, py) => [view.x + (px - CX) / scale(), view.y + (py - CY) / scale()];
function hold() {                                               // keep the land in the picture
  view.k = clamp(view.k, 1, 60);
  const mx = (box[0] + box[2]) / 2, my = (box[1] + box[3]) / 2, room = 1 - 1 / view.k;
  const rx = (box[2] - box[0]) / 2 * room + 200 * room, ry = (box[3] - box[1]) / 2 * room + 200 * room;
  view.x = clamp(view.x, mx - rx, mx + rx); view.y = clamp(view.y, my - ry, my + ry);
  cv.classList.toggle('zoomed', view.k > 1.02);
}
function redraw() { if (!queued) { queued = true; requestAnimationFrame(draw); } }
function zoomAt(px, py, by) { const [x, y] = toMap(px, py); view.k = clamp(view.k * by, 1, 60); const s = scale(); view.x = x - (px - CX) / s; view.y = y - (py - CY) / s; hold(); redraw(); }
function fly(x, y, k, ms = 650) {
  k = clamp(k, 1, 60); const id = ++flight;
  if (calm || ms === 0) { Object.assign(view, { x, y, k }); hold(); redraw(); return; }
  const a = { ...view }, t0 = performance.now(), dk = Math.log(k / a.k);
  const step = t => {
    if (id !== flight) return;
    const u = clamp((t - t0) / ms, 0, 1), e = u < .5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2, w = Math.abs(dk) < .02 ? e : (1 - Math.exp(-dk * e)) / (1 - Math.exp(-dk));
    view.k = a.k * Math.exp(dk * e); view.x = a.x + (x - a.x) * w; view.y = a.y + (y - a.y) * w; hold(); redraw();
    if (u < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function flyToArea(a) { const [x0, y0, x1, y1] = a.box; fly((x0 + x1) / 2, (y0 + y1) / 2, Math.min(W * .86 / (x1 - x0), H * .82 / (y1 - y0)) / base); }
function flyToItem(i, k = 9) {
  const z = Math.max(view.k, k), s = base * z, c = $('card'), beside = innerWidth >= 620;
  fly(i.x + (beside ? c.offsetWidth / 2 / s : 0), i.y + (beside ? 0 : c.offsetHeight / 2 / s), z);
}
function resize() {
  const r = $('stage').getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
  W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const wide = innerWidth >= 1000, side = W < 700 ? 8 : wide ? 24 : 20, top = wide ? 24 : 10, low = wide ? 44 : 62;
  base = Math.min((W - 2 * side) / (box[2] - box[0]), (H - top - low) / (box[3] - box[1])); CX = W / 2; CY = (top + H - low) / 2;
  fitCache.clear(); hold(); redraw();
}

// ---- text on the map
const widths = new Map(), fitCache = new Map();
function width(text, font) { const key = font + text; let w = widths.get(key); if (w === undefined) { ctx.font = font; w = ctx.measureText(text).width; widths.set(key, w); } return w; }
function fit(a, text, weight, max, loose = 1) {                            // largest size at which a name fits inside its area, on as many lines as needed
  const s = Math.round(Math.log2(scale()) * 12), key = a.id + weight + text + s + loose; if (fitCache.has(key)) return fitCache.get(key);
  const w = a.label[2] * 1.8 * scale() * loose, h = a.label[3] * 1.65 * scale(); let out = null;
  for (let size = Math.max(Math.min(max, h | 0), loose > 1 ? 13 : 0); size >= 13 && !out; size--) {
    const font = `${weight} ${size}px ${FACE}`, lines = []; let line = '';
    for (const word of text.split(' ')) { const t = line ? line + ' ' + word : word; if (line && width(t, font) > w) { lines.push(line); line = word; } else line = t; }
    lines.push(line); const wide = Math.max(...lines.map(t => width(t, font)));
    if (wide <= w && (lines.length * size * 1.1 <= h || loose > 1 && lines.length === 1)) out = { font, lines, wide, size };
  }
  fitCache.set(key, out); return out;
}

// ---- drawing
// Where a name may go, best first: [inside its own region, without covering another marker]
const PASSES = [[true, true], [true, false], [false, true], [false, false]];
function shape(kind, x, y, r) {
  if (kind === 'X') { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 7); }
  else if (kind === 'H') { const q = r * .82; ctx.moveTo(x + q, y); ctx.arc(x, y, q, 0, 7); }
  else if (kind === 'P') { const q = r * 1.18; ctx.moveTo(x, y - q); ctx.lineTo(x + q, y + q * .78); ctx.lineTo(x - q, y + q * .78); ctx.closePath(); }
  else if (kind === 'B') { const q = r * .84; ctx.rect(x - q, y - q, 2 * q, 2 * q); }
  else if (kind === 'Q') { const q = r * 1.22; ctx.moveTo(x, y - q); ctx.lineTo(x + q, y); ctx.lineTo(x, y + q); ctx.lineTo(x - q, y); ctx.closePath(); }
  else { const q = r * .85; ctx.moveTo(x - q, y - q); ctx.lineTo(x + q, y + q); ctx.moveTo(x + q, y - q); ctx.lineTo(x - q, y + q); }
}
function draw() {
  queued = false; if (!W || !regions.length) return;
  const s = scale(), k = view.k, dpr = cv.width / W, ox = CX - view.x * s, oy = CY - view.y * s;
  const [vx0, vy0] = toMap(-20, -20), [vx1, vy1] = toMap(W + 20, H + 20);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);

  // land, with shallow water around it
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy); ctx.lineJoin = 'round';
  for (const [wide, a] of [[20, .10], [11, .12], [5, .16]]) { ctx.globalAlpha = a; ctx.strokeStyle = col.shoal; ctx.lineWidth = wide * Math.min(k, 3) ** .5 / s; for (const r of regions) ctx.stroke(r.path); }
  ctx.globalAlpha = 1; ctx.fillStyle = col.land; for (const r of regions) ctx.fill(r.path);
  const lit = hovered && hovered.path ? hovered : null;
  if (lit) { ctx.fillStyle = col.wash; ctx.fill(lit.path); }
  ctx.strokeStyle = col.border; ctx.lineWidth = Math.min(1.6, .8 + k * .08) / s; for (const f of families) ctx.stroke(f.path);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // papers: small grey dots, fainter when it is less sure that they put forward an algorithm
  if (state.dots) {
    const d = clamp(.75 + .5 * k, 1.25, 8), groups = [[], [], []];
    for (const p of paperGrid.within(vx0, vy0, vx1, vy1)) if (p.shown) groups[p.chance >= 80 ? 0 : p.chance >= 50 ? 1 : 2].push(p.x * s + ox, p.y * s + oy);
    ctx.fillStyle = col.dot;
    groups.forEach((g, i) => {
      ctx.globalAlpha = [.8, .55, .33][i];
      if (d < 2.6) for (let j = 0; j < g.length; j += 2) ctx.fillRect(g[j] - d / 2, g[j + 1] - d / 2, d, d);
      else { ctx.beginPath(); for (let j = 0; j < g.length; j += 2) { ctx.moveTo(g[j] + d / 2, g[j + 1]); ctx.arc(g[j], g[j + 1], d / 2, 0, 7); } ctx.fill(); }
    });
    ctx.globalAlpha = 1;
  }

  // named algorithms: shape and colour show the speedup
  const sets = {}, sight = []; for (const a of namedGrid.within(vx0, vy0, vx1, vy1)) if (a.shown) { (sets[a.speed] ||= []).push(a); sight.push(a); }
  const few = sight.length < 170, r = clamp((W < 700 ? 1.9 : 2.5) * k ** .62, few ? 4 : 1.9, 7);          // few in sight (a filter is on): larger, and all named
  for (const c of ['B', 'Q', 'Z', 'H', 'P', 'X']) if (sets[c]) {
    ctx.beginPath(); for (const a of sets[c]) shape(c, a.x * s + ox, a.y * s + oy, r);
    const line = c === 'H' ? r * .62 : c === 'Z' ? r * .55 : 0, ring = Math.min(2, r * .4);
    ctx.strokeStyle = col.land; ctx.lineWidth = line + 2 * ring; ctx.stroke();
    if (line) { ctx.strokeStyle = col[CLASSES[c].color]; ctx.lineWidth = line; ctx.stroke(); } else { ctx.fillStyle = col[CLASSES[c].color]; ctx.fill(); }
  }

  // names, most important first; a name is left out when there is no room for it
  const taken = []; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const free = (x0, y0, x1, y1) => !taken.some(t => x0 < t[2] && x1 > t[0] && y0 < t[3] && y1 > t[1]);
  const write = (text, x, y, font, ink, alpha = 1) => { ctx.font = font; ctx.globalAlpha = alpha; ctx.lineWidth = 4; ctx.strokeStyle = col.land; ctx.strokeText(text, x, y); ctx.fillStyle = ink; ctx.fillText(text, x, y); ctx.globalAlpha = 1; };
  const jobs = [];
  const areaName = (a, text, weight, max, ink, alpha, loose) => {
    const f = fit(a, text, weight, max, loose); if (!f) return false;
    const x = a.label[0] * s + ox, y = a.label[1] * s + oy, h = f.lines.length * f.size * 1.1;
    if (x + f.wide / 2 < 0 || x - f.wide / 2 > W || y + h / 2 < 0 || y - h / 2 > H || !free(x - f.wide / 2 - 3, y - h / 2 - 2, x + f.wide / 2 + 3, y + h / 2 + 2)) return false;
    taken.push([x - f.wide / 2 - 3, y - h / 2 - 2, x + f.wide / 2 + 3, y + h / 2 + 2]);
    jobs.push(() => { ctx.textAlign = 'center'; f.lines.forEach((t, i) => write(t, x, y - h / 2 + (i + .5) * f.size * 1.1, f.font, ink, alpha)); }); return true;
  };
  const air = W < 700 && k < 2 ? 5 : 2, land = (px, py) => landAt(view.x + (px - CX) / s, view.y + (py - CY) / s);
  const itemName = (a, text, font, ink, must) => {
    const x = a.x * s + ox, y = a.y * s + oy, w = width(text, font), h = 13 + air, g = r + 5; if (x < -r || x > W + r || y < 0 || y > H) return;
    const own = a.family.region.code, places = [[x + g, y, 'left'], [x - g, y, 'right'], [x, y + g + 6, 'center'], [x, y - g - 6, 'center']];
    for (const [strict, clear] of k < 1.8 && a.order > -990 && !few ? PASSES.slice(0, 2) : PASSES) for (const [px, py, side] of places) {
      const l = side === 'left' ? px : side === 'right' ? px - w : px - w / 2, e = l + w;
      if (!must) {
        if (l < 2 || e > W - 2 || !free(l - air, py - h / 2, e + air, py + h / 2)) continue;
        if (clear && marks.some(m => m[0] > l - r && m[0] < e + r && Math.abs(m[1] - py) < h / 2 + r - 1 && (m[0] !== x || m[1] !== y))) continue;
        const ends = [land(l + 3, py), land(l + w / 2, py), land(e - 3, py)]; if (strict ? ends.some(c => c !== own) : ends.includes(-1)) continue;
      }
      taken.push([l - air, py - h / 2, e + air, py + h / 2]); jobs.push(() => { ctx.textAlign = side; write(text, px, py, font, ink); }); return;
    }
  };
  const marks = sight.length < 400 ? sight.map(a => [a.x * s + ox, a.y * s + oy]) : [];
  const spot = [picked, hovered].filter(i => i && i.kind);
  for (const i of spot) if (i.kind === 'named') itemName(i, i.name, `600 15px ${FACE}`, col.ink, i === picked);
  if (k < 2.2) for (const g of regions) {                       // the full name, else the short one, else the short one a little wider than its region
    const look = [600, W < 700 ? 17 : 23, col.ink, clamp((2.2 - k) / .4, 0, 1) * .92];
    areaName(g, g.name, ...look) || areaName(g, g.short, ...look) || areaName(g, g.short, ...look, 1.7);
  }
  const small = `500 ${k > 4 ? 15 : 14}px ${FACE}`;
  const areas = () => { for (const f of families) areaName(f, f.name, 600, k > 5 ? 22 : k > 1.9 ? 17 : 15, col['ink-2'], clamp((k - 1.35) / .25, 0, 1)); };
  if (k >= 1.9) areas();
  sight.sort((a, b) => a.order - b.order);
  const first = (W < 700 ? 26 : W < 900 ? 48 : 95) * k * k - 1000;          // landmarks have orders from -1000 up, by importance
  for (const a of sight) if (a.short && a.order < first && !spot.includes(a)) itemName(a, k < 3 ? a.short : a.name, small, col.ink);
  if (k >= 1.35 && k < 1.9) areas();
  if (k >= 2 || few) for (const a of sight) if (!a.short && !spot.includes(a)) itemName(a, a.name, small, col.ink);
  if (k >= 9 && state.dots) {
    const near = [...paperGrid.within(vx0, vy0, vx1, vy1)].filter(p => p.shown).sort((a, b) => b.chance - a.chance).slice(0, 260);
    for (const p of near) itemName(p, p.title.length > 44 ? p.title.slice(0, 42).trimEnd() + '…' : p.title, `500 13px ${FACE}`, col['ink-2']);
  }
  for (const j of jobs.reverse()) j();
  for (const i of spot) { ctx.beginPath(); ctx.arc(i.x * s + ox, i.y * s + oy, (i.kind === 'paper' ? 5 : r) + 5, 0, 7); ctx.lineWidth = i === picked ? 3 : 2; ctx.strokeStyle = col.ink; ctx.stroke(); }

  where();
}
let hereText = '', urgent = true;                              // urgent: loading, an error or a hint that must show at any zoom
function where() {
  let t = '';
  if (view.k > 1.7) { ctx.setTransform(1, 0, 0, 1, 0, 0); const f = picked ? picked.family : families.find(f => ctx.isPointInPath(f.path, view.x, view.y)); if (f) t = view.k > 3.2 ? `${f.region.name}: ${f.name}` : f.region.name; }
  if (t !== hereText) $('here').textContent = hereText = t;
  $('note').hidden = view.k > 1.7 && !urgent;
}

// ---- pointer, wheel and keyboard
const fingers = new Map(); let moved = 0;
function areaAt(x, y) { ctx.setTransform(1, 0, 0, 1, 0, 0); const f = families.find(f => ctx.isPointInPath(f.path, x, y)); return f && (view.k < 1.8 ? f.region : f); }
function under(px, py, touch) {
  const [x, y] = toMap(px, py), s = scale(), k = view.k;
  if (touch && k < 1.8) return areaAt(x, y) || null;
  return namedGrid.nearest(x, y, (touch ? 20 : k < 1.8 ? 5 : 12) / s) || (state.dots && k >= 4.5 ? paperGrid.nearest(x, y, (touch ? 22 : 11) / s) : null) || (k < 4.5 ? areaAt(x, y) : null) || null;
}
function hover(px, py) {
  const i = under(px, py), tip = $('tip');
  if (i !== hovered) { hovered = i; redraw(); cv.classList.toggle('over', !!i); tip.hidden = !i; if (i) tip.textContent = i.kind === 'named' ? `${i.name}, ${i.year}` : i.kind === 'paper' ? i.title : `${i.name}: ${num(i.count)} algorithms, ${num(i.papers)} papers`; }
  if (i) { const w = tip.offsetWidth, h = tip.offsetHeight; tip.style.transform = `translate(${clamp(px + 14, 4, W - w - 4)}px,${py + 20 + h > H ? py - h - 12 : py + 20}px)`; }
}
function unhover() { if (hovered) { hovered = null; redraw(); } $('tip').hidden = true; cv.classList.remove('over'); }
cv.addEventListener('pointerdown', e => { if (e.button) return; flight++; cv.setPointerCapture(e.pointerId); if (!fingers.size) moved = 0; fingers.set(e.pointerId, [e.offsetX, e.offsetY]); });
cv.addEventListener('pointermove', e => {
  const old = fingers.get(e.pointerId), now = [e.offsetX, e.offsetY]; if (!old) { if (e.pointerType === 'mouse') hover(...now); return; }
  const dx = now[0] - old[0], dy = now[1] - old[1]; moved += Math.abs(dx) + Math.abs(dy); fingers.set(e.pointerId, now); if (moved < 6) return;
  unhover(); cv.classList.add('drag');
  if (fingers.size === 1) { view.x -= dx / scale(); view.y -= dy / scale(); hold(); redraw(); }
  else { const o = [...fingers].find(([id]) => id !== e.pointerId)[1], far = p => Math.hypot(p[0] - o[0], p[1] - o[1]); view.x -= dx / 2 / scale(); view.y -= dy / 2 / scale(); zoomAt((now[0] + o[0]) / 2, (now[1] + o[1]) / 2, far(now) / Math.max(far(old), 1)); moved = 99; }
});
const lift = e => { const was = fingers.delete(e.pointerId); if (!fingers.size) cv.classList.remove('drag'); return was; };
cv.addEventListener('pointerup', e => {
  if (!lift(e) || fingers.size || moved >= 6) return;
  const i = under(e.offsetX, e.offsetY, e.pointerType !== 'mouse'); if (!i) { shut(); return; }
  if (i.kind) pick(i); else { shut(); unhover(); flyToArea(i); }
});
cv.addEventListener('pointercancel', lift); cv.addEventListener('pointerleave', unhover);
for (const t of ['touchstart', 'touchmove']) cv.addEventListener(t, e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
let hint = 0;
cv.addEventListener('wheel', e => {
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); flight++; unhover(); zoomAt(e.offsetX, e.offsetY, Math.exp(-clamp(e.deltaY, -60, 60) * .011)); }
  else { clearTimeout(hint); urgent = true; $('note').textContent = 'Hold Ctrl or ⌘ while scrolling to zoom'; $('note').hidden = false; hint = setTimeout(guide, 1800); }
}, { passive: false });
cv.addEventListener('dblclick', e => { const [x, y] = toMap(e.offsetX, e.offsetY); if (!picked) fly(x, y, view.k * 2); });
const middle = by => { const [x, y] = [view.x, view.y]; fly(x, y, view.k * by, 260); };
$('zin').onclick = () => middle(1.8); $('zout').onclick = () => middle(1 / 1.8); $('zfit').onclick = () => fly((box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 1);
cv.addEventListener('keydown', e => {
  const d = 70 / scale(), m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
  if (m) { flight++; view.x += m[0]; view.y += m[1]; hold(); redraw(); } else if (e.key === '+' || e.key === '=') middle(1.5); else if (e.key === '-') middle(1 / 1.5); else if (e.key === '0') $('zfit').click(); else return;
  e.preventDefault();
});
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('card').hidden) { shut(); cv.focus({ preventScroll: true }); } });
const filtered = () => state.on.size < ALL.length || !!state.machine || state.from !== FIRST || state.to !== LAST || !state.dots || state.sure;
function guide() { urgent = false; where(); $('note').textContent = filtered() ? $('shown').textContent : matchMedia('(pointer: coarse)').matches ? 'Tap a region to go closer. Pinch to zoom.' : W < 700 ? 'Click a region to go closer.' : 'Click a region to go closer. Drag to move, Ctrl + scroll to zoom.'; }

// ---- the card
function source(ref) {
  if (ref.startsWith('doi:')) return ['https://doi.org/' + ref.slice(4), 'doi.org/' + ref.slice(4)];
  if (ref.startsWith('eprint:')) return ['https://eprint.iacr.org/' + ref.slice(7), 'IACR ePrint ' + ref.slice(7)];
  if (ref.startsWith('url:')) return [/^https?:/.test(ref.slice(4)) ? ref.slice(4) : '#', new URL(ref.slice(4)).hostname];
  return ['https://arxiv.org/abs/' + ref, 'arXiv:' + ref];
}
function show(i) {
  const c = $('card'), shutter = el('button', { className: 'close', onclick: () => { shut(); cv.focus({ preventScroll: true }); } }, svg('svg', { width: 16, height: 16, viewBox: '0 0 16 16', stroke: 'currentColor', 'stroke-width': 2 }, svg('path', { d: 'M2 2l12 12M14 2 2 14' })));
  shutter.setAttribute('aria-label', 'Close');
  const place = el('button', { className: 'pill', textContent: `${i.family.region.name}: ${i.family.name}`, onclick: () => { shut(); flyToArea(i.family); } });
  const [href, label] = source(i.kind === 'named' ? i.ref : i.id), out = text => el('a', { href, target: '_blank', rel: 'noopener', textContent: text });
  if (i.kind === 'named') {
    const near = i.near.map(n => named[n]).filter(Boolean).map(n => el('button', { className: 'pill', textContent: n.name, onclick: () => pick(n) }));
    c.replaceChildren(shutter, el('h2', { textContent: i.name }), el('div', { className: 'facts' }, el('span', {}, glyph(i.speed), CLASSES[i.speed].name), el('span', { textContent: i.date }), el('span', { textContent: MACHINES[i.machine] })),
      el('p', { textContent: i.what }), ...(i.note ? [el('p', { className: 'warn', textContent: i.note })] : []),
      el('p', { className: 'src' }, 'Source: ', out(i.title || label), i.authors ? `, ${i.authors}` : '', i.title ? ` (${label})` : ''),
      el('p', {}, place), ...(near.length ? [el('h3', { textContent: 'Similar algorithms', style: 'margin-top:14px' }), el('div', { className: 'near' }, ...near)] : []));
  } else c.replaceChildren(shutter, el('h2', { textContent: i.title }), el('div', { className: 'facts' }, el('span', { textContent: i.date }), el('span', { textContent: i.authors })),
      el('p', {}, out('Read it on arXiv'), ` (${label})`), el('p', { textContent: i.chance === 100 ? 'An AI reader judged from the abstract that this paper puts forward an algorithm.' : `Chance that this paper puts forward an algorithm: ${i.chance}%, judged by software from the abstract.` }), el('p', { className: 'src', textContent: 'Placed by software in' }), el('p', { style: 'margin-top:4px' }, place));
  c.hidden = false; c.scrollTop = 0; $('stage').classList.add('open');
}
function pick(i, go = true) {
  picked = i; unhover(); show(i); if (go) flyToItem(i); redraw();
  address(i.kind === 'named' ? '#' + i.slug : '');
}
function shut() { if (!picked) return; picked = null; $('card').hidden = true; $('stage').classList.remove('open'); address(''); redraw(); }
function address(hash) { try { history.replaceState(null, '', hash || location.pathname + location.search); } catch { /* the frame may not allow it */ } }

// ---- filters
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function setDate(i, id) {                                       // arXiv numbers start with year and month; other sources give the year alone
  const m = /(?:^|\/)(\d\d)(\d\d)\.?(\d+)$/.exec(id), same = m && !id.includes(':') && yearOf(id) === i.year;
  i.date = same ? `${MONTHS[m[2] - 1]} ${i.year}` : String(i.year); i.when = i.year + (same ? (m[2] - 1) / 12 + m[3] / 1e7 : 0);
  return i;
}
const yearOf = id => { const n = +id.split('/').pop().slice(0, 2); return n > 90 ? 1900 + n : 2000 + n; };
function apply() {
  let a = 0, b = 0;
  for (const i of named) { i.shown = state.on.has(i.speed) && (!state.machine || i.machine === state.machine) && i.year >= state.from && i.year <= state.to; a += i.shown; }
  for (const i of papers) { i.shown = i.year >= state.from && i.year <= state.to && (!state.sure || i.chance >= 80); b += i.shown; }
  $('shown').textContent = `Showing ${num(a)} named algorithms` + (state.dots && papers.length ? ` and ${num(b)} papers` : '');
  $('reset').hidden = !filtered(); if (!urgent) guide();
  $('fresh').setAttribute('aria-pressed', state.from === LAST && state.to === LAST);
  $('yl').textContent = state.from === state.to ? `Year ${state.from}` : `Years ${state.from} to ${state.to}`;
  for (const b of $('classes').children) b.setAttribute('aria-pressed', state.on.has(b.value));
  $('y0').value = state.from; $('y1').value = state.to; $('y0').style.zIndex = state.from > (FIRST + LAST) / 2 ? 2 : 1; $('machine').value = state.machine; $('dots').checked = state.dots; $('sure').checked = state.sure;
  for (const r of $('spark').children) r.setAttribute('fill', +r.dataset.y >= state.from && +r.dataset.y <= state.to ? 'var(--link)' : 'var(--border)');
  if (picked && !picked.shown) shut();
  list.page = 0; table(); redraw();
}
function setClass(c) {                                          // the first choice shows that class alone; further ones add or remove
  if (state.on.size === ALL.length) state.on = new Set([c]);
  else if (state.on.has(c)) { state.on.delete(c); if (!state.on.size) state.on = new Set(ALL); } else state.on.add(c);
  apply();
}
$('dots').onchange = e => { state.dots = e.target.checked; apply(); };
$('sure').onchange = e => { state.sure = e.target.checked; apply(); };
$('machine').onchange = e => { state.machine = e.target.value; apply(); };
for (const id of ['y0', 'y1']) { Object.assign($(id), { min: FIRST, max: LAST, step: 1 }); $(id).oninput = () => { stop(); const a = +$('y0').value, b = +$('y1').value; state.from = id === 'y0' ? Math.min(a, b) : a; state.to = id === 'y1' ? Math.max(a, b) : b; apply(); }; }
$('fresh').onclick = () => { stop(); const only = state.from === LAST && state.to === LAST; state.from = only ? FIRST : LAST; state.to = LAST; apply(); };
let playing = 0;
function stop() { clearInterval(playing); playing = 0; $('play').textContent = 'Play the years'; }
$('play').onclick = () => {
  if (playing) { stop(); return; }
  state.from = FIRST; state.to = 1993; $('play').textContent = 'Stop'; apply();
  playing = setInterval(() => { if (state.to >= LAST) { stop(); return; } state.to++; apply(); }, 320);
};
$('reset').onclick = () => { stop(); Object.assign(state, { on: new Set(ALL), machine: '', from: FIRST, to: LAST, dots: true, sure: false }); apply(); };

// ---- search
let hits = [], at = -1;
function search(q) {
  q = q.toLowerCase().trim(); if (q.length < 2) return [];
  const words = q.split(/\s+/), has = t => words.every(w => t.includes(w));
  const a = named.map(i => { const n = i.name.toLowerCase(); return [i, n === q || i.short.toLowerCase() === q ? 0 : n.startsWith(q) ? 1 : has(n) ? 2 : has(i.key) ? 3 : 9]; }).filter(x => x[1] < 9).sort((x, y) => x[1] - y[1] || !x[0].short - !y[0].short || x[0].order - y[0].order).slice(0, 7).map(x => x[0]);
  const b = []; for (const p of papers) { if (p.id.startsWith(q) || has(p.key)) b.push(p); if (b.length > 400) break; }
  return [...a, ...b.sort((x, y) => y.chance - x.chance || y.year - x.year).slice(0, a.length ? 6 : 12)];
}
function offer() {
  const q = $('q').value; hits = search(q); at = -1; const open = q.trim().length > 1;
  $('hits').replaceChildren(...hits.map((i, n) => { const li = el('li', { id: 'hit' + n, role: 'option', onpointerdown: e => { e.preventDefault(); choose(n); } }, i.kind === 'named' ? i.name : i.title, el('small', { textContent: i.kind === 'named' ? `${i.family.region.name}, ${i.year}` : `Paper, ${i.authors}, ${i.year}` })); return li; }),
    ...(open && !hits.length ? [el('li', { className: 'none', textContent: papers.length ? 'Nothing on the map matches that.' : 'No named algorithm matches. The papers are still loading.' })] : []));
  $('hits').hidden = !open; $('q').setAttribute('aria-expanded', open);
}
function closeHits() { $('hits').hidden = true; $('q').setAttribute('aria-expanded', false); $('q').removeAttribute('aria-activedescendant'); }
function choose(n) { const i = hits[n]; if (!i) return; closeHits(); if (!i.shown) $('reset').onclick(); pick(i); if (innerWidth < 1000) $('stage').scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' }); }
$('q').oninput = offer; $('q').onfocus = () => { if ($('q').value.trim().length > 1) offer(); }; $('q').onblur = closeHits;
$('q').onkeydown = e => {
  if (e.key === 'Escape') { closeHits(); return; }
  if (e.key === 'Enter') { e.preventDefault(); choose(Math.max(at, 0)); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' || !hits.length) return;
  e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
  [...$('hits').children].forEach((li, n) => { li.setAttribute('aria-selected', n === at); if (n === at) li.scrollIntoView({ block: 'nearest' }); }); $('q').setAttribute('aria-activedescendant', 'hit' + at);
};

// ---- the list
const COLUMNS = {
  named: [['Algorithm', 'name'], ['Region', 'field'], ['Speedup', 'speed'], ['Date', 'when'], ['Source', '']],
  papers: [['Paper', 'title'], ['Region', 'field'], ['Chance', 'chance'], ['Date', 'when'], ['Source', '']],
};
const PAGE = innerWidth < 700 ? 12 : 25;
const sorters = { name: i => i.name, title: i => i.title, field: i => i.family.region.name + i.family.name, speed: i => ALL.indexOf(i.speed), when: i => i.when, chance: i => i.chance };
function rows() {
  const words = $('lq').value.toLowerCase().trim().split(/\s+/).filter(Boolean), f = $('lf').value, by = sorters[list.sort];
  const out = (list.kind === 'named' ? named : papers).filter(i => i.shown && (!f || i.family.id === f || i.family.region.id === f) && words.every(w => i.key.includes(w)));
  return out.sort((a, b) => { const x = by(a), y = by(b); return (x < y ? -1 : x > y ? 1 : 0) * list.dir || (b.order ?? 0) * -1 + (a.order ?? 0); });
}
function table() {
  if (!named.length) return;
  const all = rows(), from = list.page * PAGE, part = all.slice(from, from + PAGE), cols = COLUMNS[list.kind];
  $('th').replaceChildren(el('tr', {}, ...cols.map(([t, key]) => {
    const th = el('th', { scope: 'col' }); if (!key) { th.textContent = t; return th; }
    if (list.sort === key) th.setAttribute('aria-sort', list.dir > 0 ? 'ascending' : 'descending');
    th.append(el('button', { textContent: t + (list.sort === key ? (list.dir > 0 ? ' ↑' : ' ↓') : ''), onclick: () => { list.dir = list.sort === key ? -list.dir : key === 'when' || key === 'chance' ? -1 : 1; list.sort = key; list.page = 0; table(); } })); return th;
  })));
  $('tb').replaceChildren(...part.map(i => {
    const go = () => { $('stage').scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' }); pick(i); }, [href, label] = source(i.kind === 'named' ? i.ref : i.id), a = el('a', { href, target: '_blank', rel: 'noopener', textContent: label });
    const cells = i.kind === 'named'
      ? [[el('button', { textContent: i.name, onclick: go }), el('em', { textContent: i.what + (i.note ? ` ${i.note}` : '') })], [i.family.region.name, el('em', { textContent: i.family.name })], [el('span', { className: 'm' }, glyph(i.speed), CLASSES[i.speed].name), el('em', { textContent: MACHINES[i.machine] })], [i.date], [a]]
      : [[el('button', { textContent: i.title, onclick: go }), el('em', { textContent: i.authors })], [i.family.region.name, el('em', { textContent: i.family.name })], [i.chance === 100 ? 'Read' : i.chance + '%'], [i.date], [a]];
    return el('tr', {}, ...cells.map((c, n) => { const td = el('td', { className: n === 3 ? 'y' : '' }, ...c); td.dataset.l = cols[n][0]; return td; }));
  }));
  $('page').textContent = all.length ? `${num(from + 1)} to ${num(from + part.length)} of ${num(all.length)}` : 'Nothing matches these filters.';
  $('prev').disabled = !list.page; $('next').disabled = from + PAGE >= all.length;
}
$('prev').onclick = () => { list.page--; table(); }; $('next').onclick = () => { list.page++; table(); $('list').scrollIntoView({ block: 'start' }); };
$('lq').oninput = $('lf').onchange = () => { list.page = 0; table(); };
function setList(kind) { list.kind = kind; list.page = 0; if (!COLUMNS[kind].some(c => c[1] === list.sort)) { list.sort = 'when'; list.dir = -1; } $('l-named').setAttribute('aria-pressed', kind === 'named'); $('l-papers').setAttribute('aria-pressed', kind === 'papers'); table(); }
$('l-named').onclick = () => setList('named'); $('l-papers').onclick = () => setList('papers');

// ---- the two charts
function fieldsChart() {
  const row = g => { const m = named.filter(i => i.family.region === g), n = c => m.filter(i => c.includes(i.speed)).length; return { g, all: m.length, parts: [['x', n('X')], ['p', n('P')], ['h', n('H')], ['n', n('BQZ')]] }; };
  $('fields').replaceChildren(...regions.map(row).sort((a, b) => b.parts[0][1] / b.all - a.parts[0][1] / a.all).map(({ g, all, parts }) => {
    const bar = el('div', { className: 'bar' }, ...parts.filter(p => p[1]).map(([c, n]) => { const pc = 100 * n / all; return el('span', { style: `background:var(--${c});flex:${n} 0 0`, textContent: pc >= 11 ? Math.round(pc) + '%' : '' }); }));
    bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', `Superpolynomial ${parts[0][1]}, polynomial ${parts[1][1]}, unproven ${parts[2][1]}, other ${parts[3][1]}`);
    return el('li', {}, el('button', { textContent: g.name, onclick: () => { shut(); $('stage').scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' }); flyToArea(g); } }), bar, el('small', {}, el('span', { textContent: `${num(all)} named` }), el('span', { textContent: `${num(g.papers)} papers` })));
  }));
}
let perYear = {};
function growthChart() {
  const s = $('growth'), w = s.clientWidth, h = s.clientHeight; if (!w || !Object.keys(perYear).length) return;
  const y0 = 1994, n = LAST - y0 + 1, L = 40, B = 24, T = 26, top = 3000, step = (w - L) / n, y = v => h - B - v / top * (h - B - T); s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const parts = [];
  for (const v of [0, 1000, 2000, 3000]) parts.push(svg('line', { x1: L, x2: w, y1: y(v), y2: y(v), stroke: 'var(--line)' }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
  for (let k = 0; k < n; k++) { const v = perYear[y0 + k] || 0, x = L + k * step, r = svg('rect', { x: x + 1, y: y(v), width: Math.max(step - 2, 1), height: Math.max(h - B - y(v), 0), rx: 2, fill: 'var(--link)' }); r.append(svg('title', {}, `${y0 + k}: about ${num(v)}`)); parts.push(r); }
  for (const t of [1994, 2000, 2010, 2020, 2026]) parts.push(svg('text', { x: L + (t - y0 + .5) * step, y: h - 6, 'text-anchor': t === 1994 ? 'start' : t === 2026 ? 'end' : 'middle', dx: t === 2026 ? step / 2 : t === 1994 ? -step / 2 : 0 }, String(t)));
  parts.push(svg('text', { class: 'big', x: w, y: y(perYear[LAST]) - 8, 'text-anchor': 'end' }, `About ${num(Math.round(perYear[LAST] / 100) * 100)} in 2026`));
  s.replaceChildren(...parts);
}

// ---- start
async function load(file, bytes) {
  const r = await fetch(file); if (!r.ok) throw new Error(`${file}: ${r.status}`); if (!bytes || !r.body) return r.json();
  const reader = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); bytes(n += value.length); }
  return JSON.parse(await new Blob(parts).text());
}
function prepare(areas) {
  const path = rings => { const p = new Path2D(); for (const r of rings) { p.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]); p.closePath(); } return p; };
  for (const a of areas) {
    const r = a.rings[0]; a.box = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < r.length; i += 2) { a.box[0] = Math.min(a.box[0], r[i]); a.box[2] = Math.max(a.box[2], r[i]); a.box[1] = Math.min(a.box[1], r[i + 1]); a.box[3] = Math.max(a.box[3], r[i + 1]); }
    a.path = path(a.rings); a.count = a.papers = 0; byId[a.id] = a; (a.kind === 'region' ? regions : families).push(a); delete a.kind;
  }
  for (const f of families) f.region = byId[f.region];
  box = [0, 1, 2, 3].map(i => (i < 2 ? Math.min : Math.max)(...regions.map(r => r.box[i]))); view.x = (box[0] + box[2]) / 2; view.y = (box[1] + box[3]) / 2;
}
const slug = t => t.normalize('NFKD').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function follow() { const h = location.hash.slice(1); const i = h && named.find(i => i.slug === h); if (i && i !== picked) { pick(i); return true; } }
const keep = () => ({ v: [view.x, view.y, view.k], on: [...state.on].join(''), m: state.machine, y: [state.from, state.to], d: state.dots, s: state.sure, q: $('q').value, p: picked && (picked.kind === 'named' ? picked.slug : picked.id), l: { ...list, q: $('lq').value, f: $('lf').value } });

async function start(old) {
  readColours();
  try {
    prepare(await load('map.json')); drawMask(); resize();
    named = (await load('algorithms.json')).map((r, i) => { const [name, f, year, speed, machine, ref, what, note, x, y, short, order, title, authors, near] = r; return setDate({ kind: 'named', i, name, family: byId[f], year, speed, machine, ref, what, note, x, y, short, order, title, authors, near, slug: slug(name), key: `${name} ${short} ${what} ${title} ${authors} ${ref} ${byId[f].name} ${byId[f].region.name}`.toLowerCase() }, ref); });
    for (const i of named) { i.family.count++; i.family.region.count++; }
    namedGrid = new Grid(named); $('n-named').textContent = num(named.length); $('n-fresh').textContent = num(named.filter(i => i.year === LAST).length);
    $('classes').replaceChildren(...ALL.map(c => { const b = el('button', { value: c, onclick: () => setClass(c) }, glyph(c), el('b', { textContent: CLASSES[c].name }), el('i', { textContent: num(named.filter(i => i.speed === c).length) }), el('small', { textContent: CLASSES[c].about })); return b; }));
    $('lf').append(...regions.map(g => { const o = el('optgroup', { label: g.name }, el('option', { value: g.id, textContent: `All of ${g.name}` }), ...families.filter(f => f.region === g).map(f => el('option', { value: f.id, textContent: f.name }))); return o; }));
    if (old && old.v) { [view.x, view.y, view.k] = old.v; Object.assign(state, { on: new Set(old.on), machine: old.m, from: old.y[0], to: old.y[1], dots: old.d, sure: old.s }); $('q').value = old.q; $('lq').value = old.l.q; $('lf').value = old.l.f; Object.assign(list, { kind: old.l.kind, sort: old.l.sort, dir: old.l.dir }); hold(); }
    apply(); fieldsChart(); setList(list.kind);
    if (!old || !old.v) follow(); else if (old.p) { const i = named.find(i => i.slug === old.p); if (i) pick(i, false); }
    const raw = await load('papers.json', n => { $('note').textContent = `Loading the papers: ${(n / 1e6).toFixed(1)} of about ${PAPERS_MB} MB`; });
    papers = raw.map(r => { const [id, x, y, f, chance, title, authors] = r; return setDate({ kind: 'paper', id, x, y, family: byId[f], chance, title, authors, year: yearOf(id), key: `${title} ${authors} ${id}`.toLowerCase() }, id); });
    const seen = new Set();
    for (const p of papers) { p.family.papers++; p.family.region.papers++; perYear[p.year] = (perYear[p.year] || 0) + p.chance / 100; }
    for (const i of named) if (/^[a-z\-]*(\.[A-Z]{2})?\/?\d{4}/.test(i.ref) && !i.ref.includes(':') && !seen.has(i.ref)) { seen.add(i.ref); const y = yearOf(i.ref); perYear[y] = (perYear[y] || 0) + 1; }
    paperGrid = new Grid(papers); $('n-dots').textContent = num(papers.length);
    const bars = {}; for (const i of [...named, ...papers]) bars[i.year] = (bars[i.year] || 0) + 1; const most = Math.max(...Object.values(bars)); $('spark').setAttribute('viewBox', `0 0 ${LAST - FIRST + 1} 48`);
    $('spark').replaceChildren(...Object.entries(bars).map(([y, n]) => { const h = Math.max(1.5, 46 * Math.sqrt(n / most)), r = svg('rect', { x: y - FIRST + .08, width: .84, y: 48 - h, height: h }); r.dataset.y = y; return r; }));
    apply(); fieldsChart(); growthChart(); guide();
    if (old && old.p && !picked) { const i = papers.find(i => i.id === old.p); if (i) pick(i, false); }
  } catch (err) { urgent = true; $('note').hidden = false; $('note').textContent = 'The map data did not load. Reload the page to try again.'; console.error(err); }
}
new ResizeObserver(resize).observe($('stage')); const growthSize = new ResizeObserver(growthChart); growthSize.observe($('growth'));
document.fonts?.load(`600 16px ${FACE}`).then(() => document.fonts.load(`500 14px ${FACE}`)).then(() => { widths.clear(); fitCache.clear(); redraw(); }).catch(() => {});
addEventListener('hashchange', follow);
window.claude?.hot?.snapshot(keep);
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data);
}
