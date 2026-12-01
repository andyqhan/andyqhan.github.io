/* Section-specific render functions.
   Each takes fetched data and returns an HTML string. */

const PORTRAITS = [
  'assets/portraits/baby.jpeg',
  'assets/portraits/gym.jpeg',
  'assets/portraits/street.jpeg',
  'assets/portraits/license.jpeg',
  'assets/portraits/restaurant.jpeg',
  'assets/portraits/sunglasses.jpeg',
];

function renderProse(html, metadata) {
  const title = metadata?.title ? `<h1>${metadata.title}</h1>` : '';
  return title + html;
}

function renderAbout(html, metadata) {
  const portrait = PORTRAITS[Math.floor(Math.random() * PORTRAITS.length)];
  const title = metadata?.title ? `<h1>${metadata.title}</h1>` : '';
  const slot = `
    <div class="favorites-slot" data-slot-machine>
      <div class="favorites-slot__viewport">
        <div class="favorites-slot__reel" data-slot-reel></div>
      </div>
      <button class="favorites-slot__reroll" type="button" aria-label="Reroll" title="Reroll">
        <span aria-hidden="true">⟲</span>
      </button>
    </div>
  `;
  return `<img class="about-portrait" src="${portrait}" alt="Andy Han">${title}${html}${slot}`;
}

function renderBlog(data) {
  const url = data.url || '#';
  return `
    <h1>Blog</h1>
    <p>Please read my blog I write it for you!</p>
    <a class="blog-link" href="${url}" target="_blank" rel="noopener">
      fine
    </a>
  `;
}

function renderResearch(data) {
  const items = Array.isArray(data) ? data : (data.publications || data.items || []);
  if (!items || items.length === 0) {
    return `<h1>Research</h1><p>Coming soon.</p>`;
  }

  const list = items.map(item => {
    const titleText = item.title || 'Untitled';
    const title = item.url
      ? `<a href="${item.url}">${titleText}</a>`
      : titleText;
    const badge = item.featured
      ? `<div class="research-item__badge">Featured</div>`
      : '';
    const authors = item.authors
      ? `<div class="research-item__authors">${item.authors}</div>`
      : '';
    const venueLabel = item.venue
      ? (item.venue_url ? `<a href="${item.venue_url}">${item.venue}</a>` : item.venue)
      : '';
    const venue = venueLabel ? `<span class="research-item__venue">${venueLabel}</span>` : '';
    const year = item.year ? `<span class="research-item__year">${item.year}</span>` : '';
    const sep = venue && year ? ' | ' : '';
    const meta = (venue || year)
      ? `<div class="research-item__meta">${venue}${sep}${year}</div>`
      : '';
    const desc = item.description
      ? `<p class="research-item__desc">${item.description}</p>`
      : '';
    const cls = item.featured ? 'research-item research-item--featured' : 'research-item';
    return `<article class="${cls}">
        ${badge}
        <h2 class="research-item__title">${title}</h2>
        ${authors}
        ${meta}
        ${desc}
      </article>`;
  }).join('');

  return `<h1>Research</h1><div class="research-list">${list}</div>`;
}

function rot47(text) {
  return text.replace(/[!-~]/g, ch => {
    const code = ch.charCodeAt(0);
    return String.fromCharCode(33 + (code - 33 + 47) % 94);
  });
}

function renderLifeCal() {
  // Scaffold only — initLifeCal (post-render hook) builds the grid, populates
  // annotations, wires interaction. Data comes through the post-render hook,
  // not embedded HTML, so we don't double-render after "No u" recalculations.
  return `
    <section class="lifecal" data-lifecal>
      <header class="lifecal__head">
        <h1 class="lifecal__title" data-lifecal-title></h1>
      </header>

      <div class="lifecal__body">
        <div class="lifecal__main">
          <div class="lifecal__grid-wrap" data-lifecal-grid-wrap>
            <div class="lifecal__bg" data-lifecal-bg aria-hidden="true"></div>
            <div class="lifecal__grid" data-lifecal-grid role="grid" aria-label="Life in weeks"></div>
            <div class="lifecal__labels" data-lifecal-labels aria-hidden="true"></div>
            <div class="lifecal__tooltip" data-lifecal-tooltip hidden></div>
          </div>
        </div>

        <aside class="lifecal__panel" data-lifecal-panel>
          <form class="lifecal__agi" data-lifecal-agi onsubmit="return false">
            <label class="lifecal__agi-lead" for="lifecal-agi-select">
              AGI pill<span class="lifecal__agi-lead-accent">è</span>dness
            </label>
            <select id="lifecal-agi-select" class="lifecal__agi-select" data-lifecal-agi-select></select>
          </form>
          <div class="lifecal__stats" data-lifecal-stats></div>
          <form class="lifecal__nou" data-lifecal-nou>
            <label class="lifecal__nou-lead">No u</label>
            <div class="lifecal__nou-row">
              <input type="date" class="lifecal__nou-input" data-lifecal-input required>
              <button type="submit" class="lifecal__nou-btn">go</button>
              <button type="button" class="lifecal__nou-reset" data-lifecal-reset hidden>reset</button>
            </div>
          </form>
        </aside>
      </div>

      <div class="lifecal__bday-overlay" data-lifecal-bday hidden></div>
    </section>
  `;
}

function renderPotd(data) {
  const poems = Array.isArray(data) ? data : data.poems;
  if (!poems || poems.length === 0) return '<p>No poems yet.</p>';

  const poem = poems[Math.floor(Math.random() * poems.length)];
  const lines = rot47(poem.text)
    .split('\n')
    .map(line => `<div class="potd-line">${line || ' '}</div>`)
    .join('');
  return `<div class="potd-entry">
      <div class="potd-entry__text">${lines}</div>
    </div>`;
}

const renderers = {
  about: renderAbout,
  research: renderResearch,
  blog: renderBlog,
  potd: renderPotd,
  lifecal: renderLifeCal,
};

export function getRenderer(sectionId, type) {
  return renderers[sectionId] || (type === 'prose' ? renderProse : () => '<p>Unknown section.</p>');
}
