const shell = document.getElementById('shell');
const blocks = document.querySelectorAll('.block');

let activeSection = null;

export function activate(sectionId) {
  if (activeSection === sectionId) return;

  activeSection = sectionId;
  shell.classList.add('shell--active');

  blocks.forEach(block => {
    block.classList.toggle('block--active', block.dataset.section === sectionId);
  });
}

export function deactivate() {
  if (!activeSection) return;

  activeSection = null;
  shell.classList.remove('shell--active');
  blocks.forEach(block => block.classList.remove('block--active'));
}

export function getActiveSection() {
  return activeSection;
}
