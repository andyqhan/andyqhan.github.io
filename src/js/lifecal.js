/* Life Calendar — 52×90 grid of weeks. Each cell is one week of a (very
   optimistic) 90-year life. See plan + content/lifecal/data.yaml.

   Row = year-of-life starting on the birthday; col = week 0..51 within that
   year. We ignore the 0.18-week-per-year drift (52.18 actual) so the grid
   stays a clean 52 cols. Over 90 years that drift accumulates to ~16 weeks,
   which is irrelevant for a memento-mori UI. */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const COLS = 52;
// Default row count (i.e. life expectancy in years) for "stochastic
// parrots" mode. AGI-pilled modes truncate to (agi_year - birth) + 4.
const MAX_ROWS = 80;

const CAT_LABEL = {
  literature: 'lit',
  music: 'music',
  science: 'sci',
  philosophy: 'phil',
  ai: 'ai',
  personal: 'me',
};

// AGI pillèdness modes. Each names an absolute calendar year past which
// the grid fades to zero opacity over AGI_FADE_YEARS years and then
// truncates entirely. `parrots` opts out — full 80-year calendar, no fade.
const AGI_MODES = {
  experts: { label: 'Leading experts',                    year: 2030 },
  mom:     { label: 'My mom',                             year: 2035 },
  parrots: { label: "Don't you mean stochastic parrots?", year: null },
};
const AGI_FADE_YEARS = 4;
// Floor of the fade ramp — the last visible row sits around this opacity
// rather than going all the way to 0. Going to 0 made the bottom rows
// disappear into the paper, which over-sold the AGI singularity vibe.
const AGI_FADE_FLOOR = 0.2;

const BIRTHDAY_QUOTES = [
  ['Mary Oliver',     'Tell me, what is it you plan to do / with your one wild and precious life?'],
  ['Annie Dillard',   'How we spend our days is, of course, how we spend our lives.'],
];

const STORAGE_BDAY = 'lifecal:bday';
const STORAGE_AGI  = 'lifecal:agi';
const SESSION_EASTER = 'lifecal:bday-seen';

let cleanupFns = [];
let pulseRAF = null;
let visibilityHandler = null;

// ─── helpers ────────────────────────────────────────────────────────────

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// In italic contexts (era labels), browsers apply a synthetic oblique
// skew to emoji because the system emoji font has no italic variant —
// the pictographs lean over and look broken. Wrap any emoji run in a
// span we can `font-style: normal` so they render upright.
// The regex covers single pictographs, ZWJ sequences, and VS-16
// presentation selectors.
const EMOJI_RX = /(?:\p{Extended_Pictographic}(?:\u{FE0F}|\u{200D}\p{Extended_Pictographic})*\u{FE0F}?)+/gu;
function wrapEmoji(escaped) {
  return escaped.replace(EMOJI_RX, m => `<span class="lifecal__emoji">${m}</span>`);
}

function parseISODate(s) {
  // Treat YYYY-MM-DD as local midnight (avoids UTC off-by-one).
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
}

// YYYY-MM -> local midnight on the 1st. The site's own calendar is anchored
// this way rather than to a real birthday: every date the page renders is
// derived from the anchor, so a month-granular anchor means a month-granular
// page. See the note at the top of content/lifecal/data.yaml.
function parseMonthAnchor(s) {
  const [y, m] = String(s).split('-').map(Number);
  return new Date(y, m - 1, 1);
}

function sameMonth(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

function fmtPlain(n) { return String(n); }

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function fmtDate(d) { return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; }
function fmtRange(a, b) {
  const sameYear = a.getFullYear() === b.getFullYear();
  const sameMonth = sameYear && a.getMonth() === b.getMonth();
  if (sameMonth) return `${MONTHS[a.getMonth()]} ${a.getDate()}–${b.getDate()}, ${a.getFullYear()}`;
  if (sameYear)  return `${MONTHS[a.getMonth()]} ${a.getDate()} – ${MONTHS[b.getMonth()]} ${b.getDate()}, ${a.getFullYear()}`;
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}

function weekStart(birth, idx) { return new Date(birth.getTime() + idx * WEEK_MS); }
function weekEnd(birth, idx)   { return new Date(birth.getTime() + (idx + 1) * WEEK_MS - 86400000); }

function dateToWeekIdx(date, birth) {
  return Math.floor((date.getTime() - birth.getTime()) / WEEK_MS);
}

function ageYearsToWeekIdx(years) {
  return Math.round(years * 52);
}

// Deterministic small alpha jitter per cell, so the lived band doesn't read
// flat. Mulberry32-ish; no library dependency.
function jitter(idx) {
  let h = (idx * 2654435761) >>> 0;
  h = (h ^ (h >>> 15)) * 0x9e3779b9 >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return ((h & 0xffff) / 0xffff); // 0..1
}

// Pick which era (if any) a date falls in. Returns era object or null.
function eraFor(date, eras) {
  for (const e of eras) {
    if (date >= e.start && date < e.end) return e;
  }
  return null;
}

// ─── data normalization ─────────────────────────────────────────────────

function normalizeData(raw) {
  const meAnchor = parseMonthAnchor(raw.me.birth_month);
  const eras = (raw.eras || []).map(e => ({
    label: e.label,
    start: parseISODate(e.start),
    end: parseISODate(e.end),
    color: e.color,
  }));
  const annotations = (raw.annotations || []).map((a, i) => ({
    id: i,
    title: a.title,
    sub: a.sub || '',
    cat: a.cat || 'personal',
    age_years: typeof a.age_years === 'number' ? a.age_years : null,
    date: a.date ? parseISODate(a.date) : null,
    is_estimate: !!a.is_estimate,
  }));
  return {
    meAnchor,
    meName: raw.me.name || 'Andy',
    eras,
    annotations,
    lifeExp: raw.life_expectancy_years ?? null,
    aiUpdated: raw.ai_futures_last_updated || null,
  };
}

// Per render, compute the week index of every annotation given the active
// birthdate. age_years anchors travel with the visitor; absolute dates
// don't (their position depends on how old the visitor was on that date).
// `rows` is the active row count — annotations past the AGI horizon flip
// `inGrid` to false so they don't draw cells in the truncated grid.
function placeAnnotations(annotations, birth, rows) {
  return annotations.map(a => {
    let idx;
    if (a.age_years !== null) idx = ageYearsToWeekIdx(a.age_years);
    else                      idx = dateToWeekIdx(a.date, birth);
    const row = Math.floor(idx / COLS);
    const col = idx % COLS;
    return { ...a, weekIdx: idx, row, col, inGrid: row >= 0 && row < rows };
  });
}

// ─── grid build ─────────────────────────────────────────────────────────

function buildGrid(gridEl, birth, eras, annotations, now, rows, agiWeekIdx) {
  const livedIdx = dateToWeekIdx(now, birth);
  const fill = ((now.getTime() - birth.getTime()) % WEEK_MS) / WEEK_MS;

  // Map week idx → annotation (first-wins for cell ring).
  const annByIdx = new Map();
  for (const a of annotations) if (a.inGrid && !annByIdx.has(a.weekIdx)) annByIdx.set(a.weekIdx, a);

  // Build a single HTML string and parse it once. With ~4k cells this is
  // several times faster than per-element createElement+appendChild even
  // via a fragment — we skip 4k JS↔DOM round trips and let the parser
  // bulk-allocate.
  const fillStr = fill.toFixed(3);
  const fadeLen = AGI_FADE_YEARS * COLS;
  // In AGI modes, the calendar ends exactly at the horizon + 4y. The
  // last partial row is short some cells; we skip them so they don't
  // surface tooltips on blank space.
  const endIdx = agiWeekIdx === null ? rows * COLS : agiWeekIdx + fadeLen;
  const parts = new Array(COLS * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      if (idx >= endIdx) { parts[idx] = ''; continue; }
      const isLived = idx < livedIdx;
      const isCurrent = idx === livedIdx;

      let cls = 'lifecal__cell';
      const styles = [];
      let dataAttr = '';

      if (isLived || isCurrent) {
        cls += ' lifecal__cell--lived';
        const era = eraFor(weekStart(birth, idx), eras);
        if (era) styles.push(`--era:var(--${era.color})`);
        styles.push(`--cell-alpha:${(0.85 + jitter(idx) * 0.15).toFixed(3)}`);
      }
      if (isCurrent) {
        cls += ' lifecal__cell--current';
        styles.push(`--fill:${fillStr}`);
      }

      const ann = annByIdx.get(idx);
      if (ann) {
        cls += ` lifecal__cell--annotated lifecal__cell--cat-${ann.cat}`;
        if (ann.is_estimate) cls += ' lifecal__cell--estimate';
        dataAttr = ` data-ann-id="${ann.id}"`;
      }

      // AGI fade band — linear ramp from 1 at agiWeekIdx down to
      // AGI_FADE_FLOOR at the end. CSS multiplies this with --cell-alpha
      // for lived cells, so the jitter texture survives in the fading
      // region.
      if (agiWeekIdx !== null && idx >= agiWeekIdx) {
        const t = (idx - agiWeekIdx) / fadeLen;
        const fade = 1 - (1 - AGI_FADE_FLOOR) * t;
        styles.push(`--fade:${fade.toFixed(3)}`);
      }

      const styleAttr = styles.length ? ` style="${styles.join(';')}"` : '';
      parts[idx] = `<div class="${cls}" data-idx="${idx}"${dataAttr}${styleAttr}></div>`;
    }
  }
  gridEl.innerHTML = parts.join('');
  return { livedIdx, fill };
}

// ─── background: era bands + decade lines + life-expectancy ─────────────
// All HTML divs absolutely positioned by row percentage. Two layers:
//   bgEl       — bands and lines (behind the grid)
//   labelsEl   — decade numbers (left gutter) + era labels (right gutter)
//                + life-expectancy label, in front of the grid

function buildBg(bgEl, labelsEl, birth, eras, lifeExp, rows) {
  bgEl.innerHTML = '';
  labelsEl.innerHTML = '';

  // Era bands behind the grid + their labels in the right gutter.
  for (const e of eras) {
    const startIdx = dateToWeekIdx(e.start, birth);
    const endIdx = dateToWeekIdx(e.end, birth);
    const startRow = Math.max(0, startIdx / COLS);
    const endRow = Math.min(rows, endIdx / COLS);
    if (endRow <= startRow) continue;

    const band = document.createElement('div');
    band.className = `lifecal__era lifecal__era--${e.color}`;
    band.style.top = `${(startRow / rows) * 100}%`;
    band.style.height = `${((endRow - startRow) / rows) * 100}%`;
    bgEl.appendChild(band);

    const label = document.createElement('div');
    label.className = 'lifecal__era-label';
    const naturalPct = ((startRow + endRow) / 2 / rows) * 100;
    label.dataset.natural = naturalPct;
    label.style.top = `${naturalPct}%`;
    // innerHTML (not textContent) so wrapEmoji's spans actually mount.
    label.innerHTML = wrapEmoji(escapeHtml(e.label));
    labelsEl.appendChild(label);
  }

  // 5-year ticks — thin paper-colored stripes painted *over* the grid
  // at every 5-year boundary, breaking the calendar into 5-year groups
  // so the eye doesn't have to count cells. Drawn in the labels layer
  // (z-index above the grid) instead of the bg layer (which is behind
  // the cells and would be invisible). Era bands stay aligned because
  // they're percentage-positioned independently of the ticks.
  for (let y = 5; y < rows; y += 5) {
    const tick = document.createElement('div');
    tick.className = 'lifecal__year-tick';
    if (y % 10 === 0) tick.classList.add('lifecal__year-tick--decade');
    tick.style.top = `${(y / rows) * 100}%`;
    labelsEl.appendChild(tick);
  }

  // Decade numbers (left gutter). The decade dashed-line that used to
  // sit behind the grid is now covered by the year-tick stripe at the
  // same boundary, so it's been retired in favor of just the gutter num.
  for (let r = 10; r < rows; r += 10) {
    const num = document.createElement('div');
    num.className = 'lifecal__decade-num';
    num.style.top = `${(r / rows) * 100}%`;
    num.textContent = r;
    labelsEl.appendChild(num);
  }

  // Life expectancy marker — only when it lands inside the visible grid
  // (i.e. stochastic-parrots mode); AGI-pilled modes truncate before 80.
  if (typeof lifeExp === 'number' && lifeExp > 0 && lifeExp < rows) {
    const line = document.createElement('div');
    line.className = 'lifecal__lifeexp-line';
    line.style.top = `${(lifeExp / rows) * 100}%`;
    bgEl.appendChild(line);

    const label = document.createElement('div');
    label.className = 'lifecal__lifeexp-label';
    label.style.top = `${(lifeExp / rows) * 100}%`;
    label.textContent = 'average American lifespan';
    labelsEl.appendChild(label);
  }
}

// ─── right-gutter labels for AI estimates ──────────────────────────────
// Same gutter as the era labels (childhood / college / PhD) but in
// monospace and red — visually rhymes with the glowing forecast cells.
// Labels for forecasts that are close together (< minGap) get pushed down
// so they stack without overlapping.

function buildEstimateLabels(labelsEl, annotations, rows) {
  // Just place at natural positions — collision avoidance happens in
  // packGutterLabels (which also collision-checks against era labels).
  for (const a of annotations) {
    if (!a.is_estimate || !a.inGrid) continue;
    const naturalPct = (a.weekIdx / (COLS * rows)) * 100;
    const el = document.createElement('div');
    el.className = 'lifecal__estimate-label';
    el.dataset.natural = naturalPct;
    el.style.top = `${naturalPct}%`;
    el.innerHTML = wrapEmoji(escapeHtml(`${a.title}?`));
    labelsEl.appendChild(el);
  }
}

// ─── gutter label collision avoidance ──────────────────────────────────
// All right-gutter labels (era + estimate) get packed together so they
// don't overlap. When a cluster is too tight, labels shift symmetrically
// — earlier ones move up, later ones move down. This is what the user
// asked for: e.g. "high school" can shift up into the childhood band.

function packGutterLabels(labelsEl, minGapPct) {
  const labels = labelsEl.querySelectorAll('.lifecal__era-label, .lifecal__estimate-label');
  if (labels.length === 0) return;

  const items = Array.from(labels)
    .map(el => ({ el, natural: parseFloat(el.dataset.natural) }))
    .sort((a, b) => a.natural - b.natural);
  const n = items.length;
  const pos = items.map(it => it.natural);

  // Pair-relaxation. For small n (<20), this converges in a few iterations.
  for (let iter = 0; iter < 50; iter++) {
    let moved = false;
    for (let i = 0; i < n - 1; i++) {
      const gap = pos[i + 1] - pos[i];
      if (gap < minGapPct - 0.001) {
        const half = (minGapPct - gap) / 2;
        pos[i]     -= half;
        pos[i + 1] += half;
        moved = true;
      }
    }
    if (!moved) break;
  }

  // Soft-clamp inside the visible range, then a single forward pass to
  // restore minGap if the clamp pulled something inward.
  for (let i = 0; i < n; i++) pos[i] = Math.max(1, Math.min(99, pos[i]));
  for (let i = 1; i < n; i++) {
    if (pos[i] < pos[i - 1] + minGapPct) pos[i] = pos[i - 1] + minGapPct;
  }

  for (let i = 0; i < n; i++) items[i].el.style.top = `${pos[i]}%`;
}

// ─── stats card ─────────────────────────────────────────────────────────

function buildStats(statsEl, birth, now, isOwnerView, totalWeeks) {
  const lived = Math.max(0, dateToWeekIdx(now, birth));
  const total = totalWeeks;
  // In AGI-pilled modes the visitor can be older than the truncated
  // calendar; clamp pct so we don't print >100%.
  const pct = total > 0 ? Math.min(100, (lived / total) * 100) : 0;
  const remaining = Math.max(0, total - lived);
  const subject = isOwnerView ? 'I' : 'You';
  const ahead = remaining > 0
    ? `${fmtPlain(remaining)} to go (?)`
    : `past the marker (?)`;
  statsEl.innerHTML = `
    <div class="lifecal__stat-line">
      ${escapeHtml(subject)} have lived
      <strong class="lifecal__stat-num">${fmtPlain(lived)}</strong> weeks
    </div>
    <div class="lifecal__stat-pct">${pct.toFixed(1)}% of ${fmtPlain(total)}</div>
    <div class="lifecal__stat-sub">${ahead}</div>
  `;
}

// ─── interactions: hover tooltip ────────────────────────────────────────

function attachInteractions(gridEl, tooltipEl, birth, annotations) {
  // Index annotations by id so cell hovers can look them up cheaply.
  const annById = new Map();
  for (const a of annotations) annById.set(a.id, a);

  // wrapRect only changes on resize/scroll — cache it. Saves one
  // layout-forcing getBoundingClientRect call on every cell enter.
  const wrapEl = gridEl.parentElement;
  let wrapRect = wrapEl.getBoundingClientRect();
  const invalidateWrapRect = () => { wrapRect = wrapEl.getBoundingClientRect(); };
  window.addEventListener('resize', invalidateWrapRect, { passive: true });
  window.addEventListener('scroll', invalidateWrapRect, { passive: true, capture: true });

  const onCellEnter = (e) => {
    const cell = e.target.closest('.lifecal__cell');
    if (!cell) return;
    const idx = +cell.dataset.idx;
    const a = weekStart(birth, idx);
    const b = weekEnd(birth, idx);
    const age = (idx / 52).toFixed(1);

    // If the cell carries an annotation, surface it in the tooltip.
    let annBlock = '';
    if (cell.dataset.annId !== undefined) {
      const ann = annById.get(+cell.dataset.annId);
      if (ann) {
        const tag = ann.is_estimate ? '~' : '';
        annBlock = `
          <div class="lifecal__tt-ann">
            <div class="lifecal__tt-ann-cat">${escapeHtml(CAT_LABEL[ann.cat] || ann.cat)}${tag ? ` <span class="lifecal__tt-ann-est">${tag}</span>` : ''}</div>
            <div class="lifecal__tt-ann-title">${escapeHtml(ann.title)}</div>
            ${ann.sub ? `<div class="lifecal__tt-ann-sub">${escapeHtml(ann.sub)}</div>` : ''}
          </div>
        `;
      }
    }

    tooltipEl.innerHTML = `
      ${annBlock}
      <div class="lifecal__tt-head">week ${idx + 1} · age ${age}</div>
      <div class="lifecal__tt-range">${fmtRange(a, b)}</div>
    `;
    tooltipEl.hidden = false;

    // Position above the cell, clamped to grid-wrap bounds.
    const cellRect = cell.getBoundingClientRect();
    const ttRect = tooltipEl.getBoundingClientRect();
    let left = cellRect.left - wrapRect.left + cellRect.width / 2 - ttRect.width / 2;
    let top  = cellRect.top  - wrapRect.top  - ttRect.height - 8;
    if (top < 0) top = cellRect.bottom - wrapRect.top + 8; // flip below
    left = Math.max(4, Math.min(left, wrapRect.width - ttRect.width - 4));
    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top  = `${top}px`;
  };
  const onCellLeave = (e) => {
    const cell = e.target.closest('.lifecal__cell');
    if (!cell) return;
    tooltipEl.hidden = true;
  };

  gridEl.addEventListener('mouseover', onCellEnter);
  gridEl.addEventListener('mouseout', onCellLeave);

  cleanupFns.push(() => {
    gridEl.removeEventListener('mouseover', onCellEnter);
    gridEl.removeEventListener('mouseout', onCellLeave);
    window.removeEventListener('resize', invalidateWrapRect);
    window.removeEventListener('scroll', invalidateWrapRect, { capture: true });
  });
}

// ─── current-week pulse: refresh fill if user leaves the tab open ───────

function startVisibilityRefresh(refresh) {
  visibilityHandler = () => { if (!document.hidden) refresh(); };
  document.addEventListener('visibilitychange', visibilityHandler);
  cleanupFns.push(() => document.removeEventListener('visibilitychange', visibilityHandler));
}

// ─── querystring birthday: #lifecal?b=YYYY-MM-DD ────────────────────────

function getHashBirthday() {
  const hash = location.hash; // e.g. "#lifecal?b=2000-01-01"
  const q = hash.indexOf('?');
  if (q < 0) return null;
  const params = new URLSearchParams(hash.slice(q + 1));
  const b = params.get('b');
  if (!b || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const d = parseISODate(b);
  if (isNaN(d)) return null;
  return d;
}

// ─── AGI pillèdness select ──────────────────────────────────────────────

function attachAgiSelect(selectEl, currentMode, onChange) {
  // Populate from the canonical AGI_MODES map so labels stay in sync.
  selectEl.innerHTML = '';
  for (const [key, m] of Object.entries(AGI_MODES)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = m.label;
    if (key === currentMode) opt.selected = true;
    selectEl.appendChild(opt);
  }
  const onSelect = (e) => onChange(e.target.value);
  selectEl.addEventListener('change', onSelect);
  cleanupFns.push(() => selectEl.removeEventListener('change', onSelect));
}

// ─── No u form ──────────────────────────────────────────────────────────

function attachNoU(formEl, onSet, onReset, hasEntered) {
  const input = formEl.querySelector('[data-lifecal-input]');
  const resetBtn = formEl.querySelector('[data-lifecal-reset]');

  // Always start blank — never reveal Andy's birthday in the input.
  input.value = '';
  // Reset is only meaningful once something's been entered — including when
  // Andy enters his own date, which reads as the owner view but is still a
  // stored override.
  resetBtn.hidden = !hasEntered;

  const onSubmit = (e) => {
    e.preventDefault();
    if (!input.value) return;
    const newBirth = parseISODate(input.value);
    if (isNaN(newBirth)) return;
    onSet(newBirth);
  };
  const onResetClick = () => onReset();

  formEl.addEventListener('submit', onSubmit);
  resetBtn.addEventListener('click', onResetClick);
  cleanupFns.push(() => {
    formEl.removeEventListener('submit', onSubmit);
    resetBtn.removeEventListener('click', onResetClick);
  });
}

// ─── birthday easter egg ────────────────────────────────────────────────

function isBirthdayToday(birth, now) {
  return birth.getMonth() === now.getMonth() && birth.getDate() === now.getDate();
}

function fireBirthdayOverlay(overlayEl) {
  if (sessionStorage.getItem(SESSION_EASTER) === '1') return;
  const [who, line] = BIRTHDAY_QUOTES[Math.floor(Math.random() * BIRTHDAY_QUOTES.length)];

  overlayEl.innerHTML = `
    <div class="lifecal__bday-confetti" data-confetti></div>
    <div class="lifecal__bday-card" role="alertdialog" aria-modal="true">
      <div class="lifecal__bday-cake">🎂</div>
      <div class="lifecal__bday-shout">IT IS YOUR BIRTHDAY.</div>
      <div class="lifecal__bday-quote">
        <em>${escapeHtml(line)}</em>
        <div class="lifecal__bday-attr">— ${escapeHtml(who)}</div>
      </div>
      <button type="button" class="lifecal__bday-dismiss" data-bday-dismiss>thank you</button>
    </div>
  `;
  overlayEl.hidden = false;

  // Confetti: pure CSS particles, ~120 of them, falling for 6s.
  const confettiHost = overlayEl.querySelector('[data-confetti]');
  const colors = ['red', 'orange', 'yellow', 'green', 'cyan', 'purple'];
  for (let i = 0; i < 120; i++) {
    const p = document.createElement('span');
    p.className = `lifecal__confetti-piece lifecal__confetti-piece--${colors[i % colors.length]}`;
    p.style.left = `${Math.random() * 100}%`;
    p.style.animationDelay = `${(Math.random() * 1.2).toFixed(2)}s`;
    p.style.animationDuration = `${(3.5 + Math.random() * 2.5).toFixed(2)}s`;
    p.style.transform = `rotate(${(Math.random() * 360).toFixed(0)}deg)`;
    confettiHost.appendChild(p);
  }

  // Dismiss only hides — clearing innerHTML synchronously here would detach
  // the click target mid-event and trip main.js's click-outside navigation.
  // The actual DOM clear happens on next init via cleanupFns.
  const dismiss = () => {
    overlayEl.hidden = true;
    sessionStorage.setItem(SESSION_EASTER, '1');
  };
  overlayEl.querySelector('[data-bday-dismiss]').addEventListener('click', dismiss);
  overlayEl.addEventListener('click', (e) => { if (e.target === overlayEl) dismiss(); });
  cleanupFns.push(() => { overlayEl.hidden = true; overlayEl.innerHTML = ''; });
}

// ─── teardown ───────────────────────────────────────────────────────────

function cleanup() {
  cleanupFns.forEach(fn => { try { fn(); } catch {} });
  cleanupFns = [];
  if (pulseRAF) { cancelAnimationFrame(pulseRAF); pulseRAF = null; }
  visibilityHandler = null;
}

// ─── entry point ────────────────────────────────────────────────────────

export async function initLifeCal(container, rawData) {
  cleanup();

  const root = container.querySelector('[data-lifecal]');
  if (!root) return;

  const data = normalizeData(rawData);

  // Resolve the active anchor: querystring > localStorage > Andy's month.
  // An exact day only exists if this visitor supplied one; it lives in their
  // browser and is never anything the site knows.
  const hashBday = getHashBirthday();
  const stored = localStorage.getItem(STORAGE_BDAY);
  let entered = hashBday;
  if (!entered && stored) {
    const d = parseISODate(stored);
    if (!isNaN(d)) entered = d;
  }
  const hasEntered = entered !== null;
  const birth = hasEntered ? entered : data.meAnchor;
  // Andy typing his own birthday in should still read as *his* calendar —
  // title and era bands intact. Testing against the anchor month reveals
  // nothing the anchor hasn't already published.
  const isOwnerView = !hasEntered || sameMonth(entered, data.meAnchor);

  // AGI pillèdness mode (Leading experts | My mom | Stochastic parrots).
  // Persisted across navigations; defaults to "experts" on first visit.
  let agiMode = localStorage.getItem(STORAGE_AGI) || 'experts';
  if (!AGI_MODES[agiMode]) agiMode = 'experts';

  const titleEl     = root.querySelector('[data-lifecal-title]');
  const gridEl      = root.querySelector('[data-lifecal-grid]');
  const gridWrapEl  = root.querySelector('[data-lifecal-grid-wrap]');
  const bgEl        = root.querySelector('[data-lifecal-bg]');
  const labelsEl    = root.querySelector('[data-lifecal-labels]');
  const tooltipEl   = root.querySelector('[data-lifecal-tooltip]');
  const statsEl     = root.querySelector('[data-lifecal-stats]');
  const formEl      = root.querySelector('[data-lifecal-nou]');
  const agiSelectEl = root.querySelector('[data-lifecal-agi-select]');
  const overlayEl   = root.querySelector('[data-lifecal-bday]');

  // Translate the active AGI mode into geometry: how many rows the grid
  // shows, and at which week index the fade band starts. `agiWeekIdx` is
  // null in stochastic-parrots mode (no fade).
  function getAgiInfo() {
    const m = AGI_MODES[agiMode];
    if (!m.year) return { rows: MAX_ROWS, agiWeekIdx: null };
    const agiWeekIdx = dateToWeekIdx(new Date(m.year, 0, 1), birth);
    const endWeekIdx = agiWeekIdx + AGI_FADE_YEARS * COLS;
    const rows = Math.max(1, Math.ceil(endWeekIdx / COLS));
    return { rows, agiWeekIdx };
  }

  function render() {
    const now = new Date();
    const { rows, agiWeekIdx } = getAgiInfo();
    // Effective calendar length: AGI horizon + 4y, or the full grid
    // for stochastic-parrots. Stats use this; the grid uses it to skip
    // the trailing slots in the rounded-up last row.
    const endIdx = agiWeekIdx === null
      ? rows * COLS
      : agiWeekIdx + AGI_FADE_YEARS * COLS;
    const placed = placeAnnotations(data.annotations, birth, rows);

    titleEl.textContent = isOwnerView ? 'My life' : 'Your life';

    // Andy's eras are personal — don't impose them on a visitor's life.
    const eras = isOwnerView ? data.eras : [];

    buildBg(bgEl, labelsEl, birth, eras, data.lifeExp, rows);
    buildEstimateLabels(labelsEl, placed, rows);
    // 3.4% ≈ 15.6px on a 460px gutter — clears the era-label cap height.
    packGutterLabels(labelsEl, 3.4);
    buildGrid(gridEl, birth, eras, placed, now, rows, agiWeekIdx);
    buildStats(statsEl, birth, now, isOwnerView, endIdx);

    // Drive the wrap's aspect-ratio + cqw/cqh fit math from JS so the
    // grid resizes when the user flips AGI modes.
    gridWrapEl.style.setProperty('--rows', rows);
  }

  // Tooltip's annById is keyed by id and reads only cat/title/sub/is_estimate
  // — none of which depend on rows or birth — so we attach once and
  // re-render under it freely.
  attachInteractions(gridEl, tooltipEl, birth, data.annotations);

  // "No u" form. Submit/reset persist + full re-init so all module state
  // (listeners, easter-egg gating) starts cleanly.
  attachNoU(formEl,
    (newBirth) => {
      localStorage.setItem(STORAGE_BDAY, formatISO(newBirth));
      sessionStorage.removeItem(SESSION_EASTER); // new birthday → new chance at the egg
      initLifeCal(container, rawData);
    },
    () => {
      localStorage.removeItem(STORAGE_BDAY);
      sessionStorage.removeItem(SESSION_EASTER);
      initLifeCal(container, rawData);
    },
    hasEntered
  );

  // AGI pillèdness select — re-render only (no re-init), so listeners and
  // gridEl stay put while the geometry shifts.
  attachAgiSelect(agiSelectEl, agiMode, (newMode) => {
    agiMode = newMode;
    localStorage.setItem(STORAGE_AGI, newMode);
    render();
  });

  // Easter egg: birthday today. Gated on someone having actually entered a
  // date. The default view is anchored to a month, so there's no real "today"
  // for it to match — and firing on the anchor would both announce Andy's
  // birthday to every visitor who happened to load the page that day and tell
  // them, wrongly, that it was theirs.
  if (hasEntered && isBirthdayToday(birth, new Date())) {
    // Defer so layout settles before the overlay paints.
    requestAnimationFrame(() => fireBirthdayOverlay(overlayEl));
  }

  // Refresh on tab visibility so a long-open tab doesn't stay on yesterday.
  startVisibilityRefresh(render);

  render();
}

function formatISO(d) {
  const y = d.getFullYear().toString().padStart(4, '0');
  const m = (d.getMonth() + 1).toString().padStart(2, '0');
  const day = d.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${day}`;
}
