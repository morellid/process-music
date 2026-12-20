import './studio-shell.css';

/** The introduction is separate from the studio: showing it never resets the player or its controls. */
export function mountStudio(header: HTMLElement, ...views: HTMLElement[]) {
  const studio = document.createElement('div');
  studio.className = 'studio';
  const heading = document.createElement('div');
  heading.className = 'studio-heading';
  const title = header.querySelector('h1')!;
  title.tabIndex = -1;
  heading.append(title);
  header.classList.add('studio-header');
  header.prepend(heading);
  studio.append(header, ...views);

  const intro = document.getElementById('studio-intro');
  const open = document.querySelector<HTMLButtonElement>('#open-studio');
  if (intro && open) {
    studio.hidden = true;
    const help = document.createElement('button');
    help.type = 'button';
    help.className = 'studio-help';
    help.textContent = 'How it works';
    help.setAttribute('aria-controls', intro.id);
    help.setAttribute('aria-expanded', 'false');
    heading.append(help);

    open.disabled = false;
    open.onclick = () => {
      if (open.dataset.openRequested) {
        delete open.dataset.openRequested;
        intro.querySelector('#studio-load-status')?.setAttribute('hidden', '');
        intro.querySelector('#studio-reload')?.setAttribute('hidden', '');
      }
      intro.hidden = true;
      studio.hidden = false;
      help.setAttribute('aria-expanded', 'false');
      title.focus();
    };
    help.onclick = () => {
      intro.hidden = !intro.hidden;
      help.setAttribute('aria-expanded', String(!intro.hidden));
      if (!intro.hidden) document.getElementById('intro-title')?.focus();
    };
  }
  document.body.append(studio);
  if (open?.dataset.openRequested && intro) open.click();
}
