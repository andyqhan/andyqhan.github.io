/* Slot-machine "favorites" picker for the About page.

   Each time the About section is rendered, initSlot generates a fresh random
   permutation of the items in content/about/rolls.json. Scrolling rows are
   fed from that permutation in order via a cursor, so the sequence the user
   sees zoom past is stable for the lifetime of the page view. Navigating
   away and back, or reloading, regenerates the permutation.

   The landing target of each spin is sampled uniformly from `items`, *not*
   taken from the cursor. If we used the cursor for the target, every spin
   would land at a fixed stride within `order`, which collapses to a tiny
   cycle when items.length shares a factor with the stride (with 123 items
   and a stride of 41, only 3 distinct positions ever come up).

   The reel is append-only: each spin appends new rows to the existing reel
   and animates further down. Surrounding rows therefore stay continuous from
   one spin to the next instead of shuffling. After settling, the reel is
   trimmed back to PAD rows above and below the centered target. */

const PAD = 14;          // rows above/below at rest (gradient depth)
const SPIN_ITEMS = 26;   // rows that scroll past during a spin
const SPIN_MS = 2400;
const EASE = 'cubic-bezier(.16, .68, .26, 1)';

let items = [];          // base set, fetched once
let order = [];          // shuffled permutation, regenerated per initSlot
let orderCursor = 0;

let viewport, reel, rerollBtn;
let centeredRowEl = null;
let isSpinning = false;
let cleanupFns = [];
let pendingTransitionEnd = null;  // {target, handler} for the in-flight spin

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

function nextItem() {
  const item = order[orderCursor % order.length];
  orderCursor++;
  return item;
}

function sentenceHtml(item, withLink) {
  const cat = escapeHtml(item.category);
  const title = escapeHtml(item.title);
  const opener = item.singular ? 'My favorite' : 'One of my favorite';
  const titleHtml = withLink && item.link
    ? `<a href="${escapeHtml(item.link)}" target="_blank" rel="noopener" class="slot-link">${title}</a>`
    : `<span class="slot-title">${title}</span>`;
  return (
    `<span class="slot-prefix">` +
      `<span class="slot-lead">${opener}</span> ` +
      `<span class="slot-category">${cat}</span> ` +
      `<span class="slot-lead">is</span>` +
    `</span>` +
    `<span class="slot-thing">${titleHtml}</span>`
  );
}

function rowHtml(item) {
  // Always render with the linked form so the red "link" styling shows up
  // while the row scrolls past, not just after the spin lands. Click-ability
  // is restricted to the centered row via the .is-centered class.
  return `<div class="favorites-slot__row">${sentenceHtml(item, true)}</div>`;
}

function appendRows(itemList) {
  const before = reel.children.length;
  reel.insertAdjacentHTML(
    'beforeend',
    itemList.map(item => rowHtml(item)).join('')
  );
  return Array.from(reel.children).slice(before);
}

function centerOnElement(rowEl, animate) {
  if (!rowEl) return;
  // Subpixel-accurate offset of the row within the reel. Both rects include
  // the reel's current transform identically, so their top-difference is the
  // un-transformed row offset. This avoids the integer rounding that
  // accumulates when summing offsetHeight per row (Safari rounds offsetHeight
  // hardest, which is why the old code's animation landed a few pixels off
  // and then snapped back when trimToCentered re-measured).
  const reelRect = reel.getBoundingClientRect();
  const rowRect = rowEl.getBoundingClientRect();
  const viewportRect = viewport.getBoundingClientRect();
  const offsetWithinReel = rowRect.top - reelRect.top;
  const ty = viewportRect.height / 2 - (offsetWithinReel + rowRect.height / 2);
  reel.style.transition = animate ? `transform ${SPIN_MS}ms ${EASE}` : 'none';
  reel.style.transform = `translateY(${ty}px)`;
}

function trimToCentered() {
  const idx = Array.prototype.indexOf.call(reel.children, centeredRowEl);
  if (idx < 0) return;
  const total = reel.children.length;
  const removeStart = Math.max(0, idx - PAD);
  const removeEnd = Math.max(0, total - idx - 1 - PAD);
  for (let i = 0; i < removeStart; i++) reel.removeChild(reel.firstChild);
  for (let i = 0; i < removeEnd; i++) reel.removeChild(reel.lastChild);
  centerOnElement(centeredRowEl, false);
}

function spin() {
  if (isSpinning || order.length === 0) return;
  isSpinning = true;

  // First spin: seed the reel so there's a "current center" to start from.
  if (!centeredRowEl) {
    const seed = [];
    for (let i = 0; i <= PAD; i++) seed.push(nextItem());
    const seedRows = appendRows(seed);
    centeredRowEl = seedRows[PAD];
  }

  // Append the spin tail: scroll items + newTarget + trailing pad.
  const tail = [];
  for (let i = 0; i < SPIN_ITEMS; i++) tail.push(nextItem());
  tail.push(items[Math.floor(Math.random() * items.length)]); // uniform target
  for (let i = 0; i < PAD; i++) tail.push(nextItem());
  const tailRows = appendRows(tail);
  const newTargetEl = tailRows[SPIN_ITEMS];

  // Promote to a compositor layer for the duration of the animation only —
  // leaving will-change on permanently keeps a layer pinned in memory.
  reel.style.willChange = 'transform';

  void reel.offsetWidth;
  centerOnElement(centeredRowEl, false); // snap to current visible center
  void reel.offsetWidth;
  centerOnElement(newTargetEl, true);    // animate to the new target

  const onEnd = () => {
    pendingTransitionEnd = null;
    isSpinning = false;
    if (centeredRowEl) centeredRowEl.classList.remove('is-centered');
    centeredRowEl = newTargetEl;
    centeredRowEl.classList.add('is-centered');
    trimToCentered();
    reel.style.willChange = '';
  };
  // Track the in-flight handler so initSlot can detach it if the user
  // navigates away mid-spin (otherwise it would dangle on a detached reel).
  // Only one spin is in flight at a time (guarded by isSpinning), so a single
  // slot is enough — no per-spin accumulation in cleanupFns.
  pendingTransitionEnd = { target: reel, handler: onEnd };
  reel.addEventListener('transitionend', onEnd, { once: true });
}

export async function initSlot(container) {
  cleanupFns.forEach(fn => fn());
  cleanupFns = [];
  if (pendingTransitionEnd) {
    pendingTransitionEnd.target.removeEventListener('transitionend', pendingTransitionEnd.handler);
    pendingTransitionEnd = null;
  }

  const root = container.querySelector('[data-slot-machine]');
  if (!root) return;

  viewport = root.querySelector('.favorites-slot__viewport');
  reel = root.querySelector('.favorites-slot__reel');
  rerollBtn = root.querySelector('.favorites-slot__reroll');

  if (items.length === 0) {
    try {
      const res = await fetch('content/about/rolls.json');
      const data = await res.json();
      items = data.categories.flatMap(cat =>
        cat.items.map(item => ({
          category: cat.name,
          singular: cat.singular === true,
          title: item.title,
          link: item.link || null,
        }))
      );
    } catch (e) {
      console.warn('Could not load favorites:', e);
      return;
    }
  }

  if (items.length === 0) return;

  // Fresh shuffle every time the About section is opened.
  order = shuffled(items);
  orderCursor = 0;

  reel.innerHTML = '';
  centeredRowEl = null;
  isSpinning = false;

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

  spin();

  const onReroll = () => spin();
  rerollBtn.addEventListener('click', onReroll);
  cleanupFns.push(() => rerollBtn.removeEventListener('click', onReroll));
}
