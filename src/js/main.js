import { activate, deactivate, getActiveSection } from './layout.js';
import { init as initContent, loadSection, cancelLoad } from './content-loader.js';

const contentInner = document.getElementById('content-inner');
const blocks = document.querySelectorAll('.block');

function getSectionFromHash() {
  // Strip any trailing querystring (used by lifecal: #lifecal?b=YYYY-MM-DD)
  const hash = location.hash.replace('#', '').split('?')[0];
  return hash || null;
}

function handleRoute() {
  const section = getSectionFromHash();

  if (section) {
    activate(section);
    loadSection(section, contentInner);
  } else {
    cancelLoad();
    deactivate();
    contentInner.innerHTML = '';
  }
}

// Block clicks: if already active, deactivate (go home)
blocks.forEach(block => {
  block.addEventListener('click', (e) => {
    const section = block.dataset.section;
    if (getActiveSection() === section) {
      e.preventDefault();
      history.pushState(null, '', location.pathname);
      handleRoute();
    }
    // Otherwise, the <a href="#section"> navigates normally,
    // triggering hashchange.
  });
});

// Click outside content pane or blocks → return to grid. A drag that starts in
// the paper and ends outside it (selecting text) also fires a click out here,
// so remember where the press began.
let pressedInPane = false;
document.addEventListener('pointerdown', (e) => {
  pressedInPane = !!e.target.closest('.content-pane');
});
document.addEventListener('click', (e) => {
  if (!getActiveSection()) return;
  if (pressedInPane) return;
  if (e.target.closest('.content-pane') || e.target.closest('.block')) return;
  e.preventDefault();
  history.pushState(null, '', location.pathname);
  handleRoute();
});

window.addEventListener('hashchange', handleRoute);

document.addEventListener('DOMContentLoaded', async () => {
  await initContent();
  handleRoute();
});
