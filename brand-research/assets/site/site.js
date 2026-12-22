/* Sidebar state, the phone menu and click-to-copy. No dependencies. */
(() => {
  const header = document.querySelector('[data-nav]');
  const toggle = document.querySelector('[data-nav-toggle]');
  const links = [...document.querySelectorAll('[data-nav-link]')];

  function setOpen(open) {
    if (!header || !toggle) return;
    header.toggleAttribute('data-open', open);
    document.body.style.overflow = open ? 'hidden' : '';
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? toggle.dataset.closeLabel : toggle.dataset.openLabel;
  }
  toggle?.addEventListener('click', () => setOpen(!header.hasAttribute('data-open')));
  header?.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
  window.matchMedia('(min-width: 64rem)').addEventListener('change', () => setOpen(false));

  /* The current section is the last one whose top has passed the upper third of the screen. */
  const sections = links.map((link) => document.getElementById(link.dataset.navLink)).filter(Boolean);
  let queued = false;
  function markCurrent() {
    queued = false;
    const line = window.innerHeight / 3;
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    const passed = sections.filter((section) => section.getBoundingClientRect().top <= line);
    const current = atEnd ? sections.at(-1) : (passed.at(-1) ?? sections[0]);
    for (const link of links) {
      if (link.dataset.navLink === current?.id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }
  document.addEventListener(
    'scroll',
    () => {
      if (!queued) requestAnimationFrame(markCurrent);
      queued = true;
    },
    { passive: true },
  );
  markCurrent();

  /* The brand name on the cover takes the full width, whatever the font. */
  const name = document.querySelector('.cover-name');
  function fitName() {
    if (!name) return;
    name.style.fontSize = '';
    const box = name.parentElement;
    const room = box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) * 2;
    const limit = window.innerHeight * 0.46;
    // Twice: the first pass measures a small size, the second corrects its rounding.
    for (let pass = 0; pass < 2; pass++) {
      const size = parseFloat(getComputedStyle(name).fontSize);
      const width = name.getBoundingClientRect().width;
      name.style.fontSize = `${Math.min(limit, Math.floor((size * room * 10) / width) / 10)}px`;
    }
  }
  if (name) {
    name.style.width = 'max-content';
    fitName();
    document.fonts?.ready.then(fitName);
    document.fonts?.addEventListener?.('loadingdone', fitName);
    window.addEventListener('resize', fitName);
    window.addEventListener('load', fitName);
    // The window can settle after the resize event (phones, emulated sizes): follow the box itself.
    if ('ResizeObserver' in window) new ResizeObserver(fitName).observe(name.parentElement);
  }

  /* Click a colour to copy its HEX. */
  const status = document.querySelector('[data-copy-status]');
  const copied = document.body.dataset.copied ?? 'Copied';
  document.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-copy]');
    if (!target) return;
    const value = target.dataset.copy;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    if (status) status.textContent = `${copied}: ${value}`;
    const label = target.querySelector('[data-copy-label]');
    if (!label || label.dataset.original) return;
    label.dataset.original = label.textContent;
    label.textContent = copied;
    setTimeout(() => {
      label.textContent = label.dataset.original;
      delete label.dataset.original;
    }, 1200);
  });
})();
