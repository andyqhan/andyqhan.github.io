/* Slot-machine "favorites" picker for the About page.

   Two separate random sources:

   - Rows that scroll past come from `order`, a shuffled copy of the items read
     through a cursor, so neighbouring rows are never the same item.
   - The row each spin lands on is drawn from `deck`, which works like a deck of
     cards: every item comes up once before any repeats, and the same category
     doesn't come up twice in a row. (Independent uniform picks are "more
     random" but don't feel it: with ~120 items, a repeat within 14 spins is a
     coin flip.) The deck outlives the About section being closed and reopened.

   The reel is append-only: each spin appends new rows to the existing reel
   and animates further down. Surrounding rows therefore stay continuous from
   one spin to the next instead of shuffling. After settling, the reel is
   trimmed back to PAD rows above and below the centered target.

   Every row but the settled one is `inert`: the links in them would otherwise
   be tab stops, and focusing one scrolls the reel out from under us. */

const PAD = 14;          // rows above/below at rest (gradient depth)
const SPIN_ITEMS = 26;   // rows that scroll past during a spin
const SPIN_MS = 2400;
const EASE = 'cubic-bezier(.16, .68, .26, 1)';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let items = [];          // base set, fetched once
let order = [];          // shuffled permutation, regenerated per initSlot
let orderCursor = 0;
let deck = [];           // items not yet landed on; refilled when empty
let lastTarget = null;

let viewport, reel;
let centeredRowEl = null;
let spinning = null;     // {anim, target} while a spin is in flight
let session = 0;         // bumped per initSlot, so a stale one can bail out
let cleanupFns = [];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Next filler row. Skips `avoid` (the spin's target) so the answer doesn't
// also show up right next to itself.
function nextItem(avoid) {
  let item;
  do {
    item = order[orderCursor % order.length];
    orderCursor++;
  } while (item === avoid && order.length > 1);
  return item;
}

function drawTarget() {
  if (deck.length === 0) deck = shuffled(items);
  // First card from a different category than last time. If only the last
  // category is left, at least don't repeat the exact item.
  let i = deck.findIndex(item => item.category !== lastTarget?.category);
  if (i < 0) i = deck.findIndex(item => item !== lastTarget);
  lastTarget = deck.splice(Math.max(i, 0), 1)[0];
  return lastTarget;
}

function sentenceHtml(item, withLink) {
  const cat = escapeHtml(item.category);
  const title = escapeHtml(item.title);
  const opener = item.singular ? 'My favorite' : 'One of my favorite';
  const verb = item.plural ? 'are' : 'is';
  const titleHtml = withLink && item.link
    ? `<a href="${escapeHtml(item.link)}" target="_blank" rel="noopener" class="slot-link">${title}</a>`
    : `<span class="slot-title">${title}</span>`;
  return (
    `<span class="slot-prefix">` +
      `<span class="slot-lead">${opener}</span> ` +
      `<span class="slot-category">${cat}</span> ` +
      `<span class="slot-lead">${verb}</span>` +
    `</span>` +
    `<span class="slot-thing">${titleHtml}</span>`
  );
}

function rowHtml(item) {
  // Always render with the linked form so the red "link" styling shows up
  // while the row scrolls past, not just after the spin lands. Rows are inert
  // until they settle in the center (see settle).
  return `<div class="favorites-slot__row" inert>${sentenceHtml(item, true)}</div>`;
}

function appendRows(itemList) {
  const before = reel.children.length;
  reel.insertAdjacentHTML(
    'beforeend',
    itemList.map(item => rowHtml(item)).join('')
  );
  return Array.from(reel.children).slice(before);
}

// translateY that puts rowEl in the middle of the viewport.
function centerOffset(rowEl) {
  // Subpixel-accurate offset of the row within the reel. Both rects include
  // the reel's current transform identically, so their top-difference is the
  // un-transformed row offset. This avoids the integer rounding that
  // accumulates when summing offsetHeight per row (Safari rounds offsetHeight
  // hardest).
  const reelRect = reel.getBoundingClientRect();
  const rowRect = rowEl.getBoundingClientRect();
  const viewportRect = viewport.getBoundingClientRect();
  const offsetWithinReel = rowRect.top - reelRect.top;
  return viewportRect.height / 2 - (offsetWithinReel + rowRect.height / 2);
}

function currentOffset() {
  return new DOMMatrix(getComputedStyle(reel).transform).m42;
}

function recenter() {
  if (centeredRowEl) reel.style.transform = `translateY(${centerOffset(centeredRowEl)}px)`;
}

function trimToCentered() {
  const idx = Array.prototype.indexOf.call(reel.children, centeredRowEl);
  if (idx < 0) return;
  const total = reel.children.length;
  const removeStart = Math.max(0, idx - PAD);
  const removeEnd = Math.max(0, total - idx - 1 - PAD);
  for (let i = 0; i < removeStart; i++) reel.removeChild(reel.firstChild);
  for (let i = 0; i < removeEnd; i++) reel.removeChild(reel.lastChild);
}

function settle(rowEl) {
  centeredRowEl = rowEl;
  rowEl.classList.add('is-centered');
  rowEl.inert = false;
  trimToCentered();
  recenter();
}

function unsettle() {
  if (!centeredRowEl) return;
  centeredRowEl.classList.remove('is-centered');
  centeredRowEl.inert = true;
}

function spin() {
  if (order.length === 0) return;

  // First spin: seed the reel so there's something above the target.
  if (!centeredRowEl) {
    const seed = [];
    for (let i = 0; i <= PAD; i++) seed.push(nextItem());
    centeredRowEl = appendRows(seed)[PAD];
    recenter();
  }

  // Rerolling mid-spin carries on from wherever the reel is right now. The
  // item it was heading for was never shown, so it goes back in the deck.
  const from = currentOffset();
  if (spinning) {
    spinning.anim.cancel();
    deck.splice(Math.floor(Math.random() * (deck.length + 1)), 0, spinning.target);
  }
  unsettle();

  // Append the spin tail: scroll items + target + trailing pad.
  const target = drawTarget();
  const tail = [];
  for (let i = 0; i < SPIN_ITEMS; i++) tail.push(nextItem(target));
  tail.push(target);
  for (let i = 0; i < PAD; i++) tail.push(nextItem(target));
  const targetEl = appendRows(tail)[SPIN_ITEMS];

  const to = centerOffset(targetEl);
  reel.style.transform = `translateY(${to}px)`;
  // An Animation rather than a CSS transition: `transitionend` bubbles, so a
  // link's hover-color transition inside the reel would end the spin early.
  const anim = reel.animate(
    [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }],
    // With reduced motion, jump straight to the result.
    { duration: reducedMotion.matches ? 0 : SPIN_MS, easing: EASE }
  );
  spinning = { anim, target };
  anim.onfinish = () => {
    spinning = null;
    settle(targetEl);
  };
}

export async function initSlot(container) {
  cleanupFns.forEach(fn => fn());
  cleanupFns = [];
  spinning?.anim.cancel();
  spinning = null;
  centeredRowEl = null;

  // Everything below an `await` has to check this: the visitor may have left
  // the section, or reopened it, in the meantime.
  const mySession = ++session;
  const isStale = () => mySession !== session || !root.isConnected;

  const root = container.querySelector('[data-slot-machine]');
  if (!root) return;

  viewport = root.querySelector('.favorites-slot__viewport');
  reel = root.querySelector('.favorites-slot__reel');
  const rerollBtn = root.querySelector('.favorites-slot__reroll');

  if (items.length === 0) {
    try {
      const res = await fetch('content/about/rolls.json');
      const data = await res.json();
      items = data.categories.flatMap(cat =>
        cat.items.map(item => ({
          category: cat.name,
          singular: cat.singular === true,
          plural: cat.plural === true,
          title: item.title,
          link: item.link || null,
        }))
      );
    } catch (e) {
      console.warn('Could not load favorites:', e);
      return;
    }
  }

  if (items.length === 0 || isStale()) return;

  // Fresh shuffle every time the About section is opened.
  order = shuffled(items);
  orderCursor = 0;

  // Force-load the specific Cardo variants the slot uses before measuring row
  // heights. Otherwise the italic/bold weights load mid-animation, every row
  // reflows, and the precomputed translateY lands on the wrong row.
  // (`document.fonts.ready` alone isn't enough: it resolves once *currently
  // requested* fonts settle, but variants we haven't yet rendered into the
  // DOM aren't requested at that moment.)
  if (document.fonts?.load) {
    try {
      await Promise.all([
        document.fonts.load('1.25rem Cardo'),
        document.fonts.load('italic 1.25rem Cardo'),
        document.fonts.load('bold 1.25rem Cardo'),
        document.fonts.load('italic bold 1.25rem Cardo'),
      ]);
    } catch {}
  }
  // Yield two frames so the browser actually applies the loaded fonts to
  // layout before we measure row heights.
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (isStale()) return;

  spin();
  rerollBtn.addEventListener('click', spin);

  // Rows rewrap when the width changes (window resize, phone rotation), which
  // moves the settled row. A spin in flight recenters itself when it settles.
  const observer = new ResizeObserver(() => { if (!spinning) recenter(); });
  observer.observe(viewport);
  observer.observe(reel);
  cleanupFns.push(() => observer.disconnect());
}
