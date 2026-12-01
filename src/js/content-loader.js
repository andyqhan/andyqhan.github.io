import { getRenderer } from './renderers.js';
import { initSlot } from './slot-machine.js';
import { initLifeCal } from './lifecal.js';

let manifest = null;
const fetchCache = new Map();  // caches raw fetched data


export async function init() {
  try {
    const res = await fetch('content/manifest.json');
    manifest = await res.json();
  } catch {
    console.warn('No manifest found — content loading disabled.');
    manifest = { sections: {} };
  }
}

export async function loadSection(sectionId, container) {
  const section = manifest.sections[sectionId];
  if (!section) {
    container.innerHTML = `<p>Section "${sectionId}" not found.</p>`;
    return;
  }

  const renderer = getRenderer(sectionId, section.type);
  let raw = fetchCache.get(sectionId);

  if (!raw) {
    const file = section.files[0];
    const res = await fetch(file.path);
    if (section.type === 'prose') {
      raw = { text: await res.text(), metadata: file.metadata };
    } else {
      raw = { data: await res.json() };
    }
    fetchCache.set(sectionId, raw);
  }

  let html;
  if (section.type === 'prose') {
    html = renderer(raw.text, raw.metadata);
  } else {
    html = renderer(raw.data, section);
  }

  container.innerHTML = html;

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
