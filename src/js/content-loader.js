import { getRenderer } from './renderers.js';
import { initSlot } from './slot-machine.js';
import { initLifeCal } from './lifecal.js';

let manifest = null;
const fetchCache = new Map();  // caches raw fetched data
let latestLoad = 0;            // bumped per loadSection / cancelLoad


export async function init() {
  try {
    const res = await fetch('content/manifest.json');
    manifest = await res.json();
  } catch {
    console.warn('No manifest found — content loading disabled.');
    manifest = { sections: {} };
  }
}

// Drop whatever section is still loading (the visitor went back to the grid).
export function cancelLoad() {
  latestLoad++;
}

async function fetchOk(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res;
}

export async function loadSection(sectionId, container) {
  // A tile clicked before the manifest arrives: main.js routes again once it has.
  if (!manifest) return;
  const thisLoad = ++latestLoad;
  const section = manifest.sections[sectionId];
  if (!section) {
    container.innerHTML = `<p>Section "${sectionId}" not found.</p>`;
    return;
  }

  const renderer = getRenderer(sectionId, section.type);
  let raw = fetchCache.get(sectionId);

  if (!raw) {
    const file = section.files[0];
    try {
      const res = await fetchOk(file.path);
      if (section.type === 'prose') {
        raw = { text: await res.text(), metadata: file.metadata };
      } else {
        raw = { data: await res.json() };
      }
      fetchCache.set(sectionId, raw);
    } catch (e) {
      console.warn('Could not load section:', e);
    }
    // Another section was opened while this one was loading.
    if (thisLoad !== latestLoad) return;
    if (!raw) {
      container.innerHTML = '<p>Couldn’t load this section. Try reloading the page?</p>';
      return;
    }
  }

  let html;
  if (section.type === 'prose') {
    html = renderer(raw.text, raw.metadata);
  } else {
    html = renderer(raw.data, section);
  }

  container.innerHTML = html;
  // Start at the top, not wherever the last section was scrolled to. The paper
  // scrolls on desktop, the window on mobile.
  container.scrollTop = 0;
  window.scrollTo(0, 0);

  container.querySelectorAll('a[href^="http"]').forEach(a => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener');
  });

  if (sectionId === 'about') {
    initSlot(container);
  } else if (sectionId === 'lifecal') {
    initLifeCal(container, raw.data);
  }
}
