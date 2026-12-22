/**
 * Scripts that run inside a captured page. They only read the page and do what a visitor would:
 * scroll and wait. Layers on top of the page are handled in overlays.ts, the headline in headline.ts.
 * Nothing here works around a login or a bot check.
 */

/** Facts for `classify`. */
export const FACTS = `(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const text = (document.body && document.body.innerText) || '';
  return {
    status: (nav && nav.responseStatus) || 0,
    title: document.title || '',
    text: text.slice(0, 4000),
    textLength: text.trim().length,
    elements: document.querySelectorAll('*').length,
    images: [...document.images].filter((i) => i.naturalWidth > 40).length + document.querySelectorAll('svg, video, canvas').length,
    challenge: !!document.querySelector('iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha"], iframe[src*="recaptcha/api2/bframe"], iframe[src*="captcha"], #challenge-form, .g-recaptcha, .h-captcha'),
    url: location.href,
    height: document.documentElement.scrollHeight,
  };
})()`;

/** Scrolls through the page so lazy and scroll-triggered content loads, then returns to the top. */
export const SCROLL_THROUGH = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const started = Date.now();
  let y = 0;
  while (Date.now() - started < 9000) {
    const height = document.documentElement.scrollHeight;
    if (y >= height - innerHeight || y > 30000) break;
    y += Math.round(innerHeight * 0.8);
    window.scrollTo(0, y);
    await sleep(140);
  }
  await sleep(250);
  window.scrollTo(0, 0);
  await sleep(350);
  const pending = [...document.images].filter((i) => !i.complete && i.getBoundingClientRect().top < innerHeight * 3);
  await Promise.race([Promise.all(pending.map((i) => i.decode().catch(() => {}))), sleep(2500)]);
  if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, sleep(1500)]);
  return { height: document.documentElement.scrollHeight };
})()`;

export const scrollTo = (y: number) => `(async () => {
  window.scrollTo(0, ${y});
  await new Promise((r) => setTimeout(r, 450));
  return window.scrollY;
})()`;

/**
 * Waits, for a few seconds at most, until the large pictures and videos of the first screen have
 * painted, and lists them so the shot can be checked for an empty panel.
 */
export const MEDIA = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const vw = innerWidth, vh = innerHeight;
  const panels = () => {
    const out = [];
    const visit = (root) => {
      for (const el of root.querySelectorAll('video, canvas, img, iframe, lottie-player, dotlottie-player, dotlottie-wc, [data-lottie], [class*=lottie i]')) {
        const r = el.getBoundingClientRect();
        const x = Math.max(0, r.left), y = Math.max(0, r.top), w = Math.min(vw, r.right) - x, h = Math.min(vh, r.bottom) - y;
        if (w < 200 || h < 120 || (w * h) / (vw * vh) < 0.06) continue;
        if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'iframe' && !/youtube|vimeo|wistia|player|video|loom|mux|vidyard|jwplayer|brightcove/i.test(el.src || '')) continue;
        let ready = true;
        if (tag === 'video') ready = el.readyState >= 2 || (!!el.poster && el.videoWidth === 0 && el.readyState === 0 ? false : el.readyState >= 2);
        if (tag === 'img') ready = el.complete && el.naturalWidth > 0;
        out.push({ el, kind: tag, x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h), ready, poster: tag === 'video' && !!el.poster });
      }
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
    };
    visit(document);
    return out;
  };
  const started = Date.now();
  let list = panels();
  for (const p of list) if (p.kind === 'video' && p.el.paused && p.el.muted) { try { p.el.play().catch(() => {}); } catch (e) {} }
  while (list.some((p) => !p.ready) && Date.now() - started < 4500) { await sleep(250); list = panels(); }
  // A video that just became ready needs a frame or two to reach the screen.
  if (list.some((p) => p.kind === 'video')) await sleep(350);
  return list.map(({ el, ...rest }) => rest);
})()`;

/** Reads the identity facts of the page. Run at the top of the page. */
export const EXTRACT = `(() => {
  const hex = (value) => {
    const m = (value || '').match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    if (p.length > 3 && p[3] < 0.5) return null;
    return '#' + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.1;
  };
  const fontOf = (el) => {
    const s = getComputedStyle(el);
    return {
      family: s.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      stack: s.fontFamily,
      weight: s.fontWeight,
      size: Math.round(parseFloat(s.fontSize)),
      style: s.fontStyle,
      transform: s.textTransform,
      tracking: s.letterSpacing,
      color: hex(s.color),
    };
  };
  const bgOf = (el) => {
    for (let node = el; node; node = node.parentElement) {
      const c = hex(getComputedStyle(node).backgroundColor);
      if (c) return c;
    }
    return '#FFFFFF';
  };
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\\s+/g, ' ').trim();
  const clean = (value) => (value || '').replace(/\\s+/g, ' ').trim();
  const meta = (selector) => { const el = document.querySelector(selector); return el ? clean(el.getAttribute('content')) : ''; };

  // Buttons on the first screens.
  const seen = new Set();
  const ctas = [];
  for (const el of document.querySelectorAll('a, button, [role=button], input[type=submit]')) {
    const r = el.getBoundingClientRect();
    if (r.top > innerHeight * 1.2 || r.height < 26 || r.height > 96 || r.width < 60 || !visible(el)) continue;
    const s = getComputedStyle(el);
    const bg = hex(s.backgroundColor);
    const label = clean(el.innerText || el.value);
    if (!bg || label.length < 2 || label.length > 40) continue;
    const key = bg + s.color;
    if (seen.has(key)) continue;
    seen.add(key);
    ctas.push({ text: label, background: bg, color: hex(s.color), radius: s.borderRadius, top: Math.round(r.top), area: Math.round(r.width * r.height) });
  }
  ctas.sort((a, b) => a.top - b.top);

  // The logo: an SVG or an image at the top-left that links home or says "logo".
  const logoCandidates = [...document.querySelectorAll('header a[href="/"] svg, header a[href="/"] img, a[href="/"] svg, a[href="/"] img, [class*=logo i] svg, [class*=logo i] img, svg[class*=logo i], img[class*=logo i], img[alt*=logo i], [aria-label*=logo i] svg, header a svg, header a img, nav a svg, nav a img, a[href="' + location.origin + '/"] svg, a[href="' + location.origin + '/"] img, a[href="' + location.origin + '"] svg, a[href="' + location.origin + '"] img')];
  let logo = null;
  for (const el of logoCandidates) {
    const r = el.getBoundingClientRect();
    if (r.top > 220 || r.top < -5 || r.width < 16 || r.width > 420 || r.height < 8 || r.height > 160 || !visible(el)) continue;
    if (el.tagName.toLowerCase() === 'img') {
      logo = { kind: 'image', src: el.currentSrc || el.src, width: Math.round(r.width), height: Math.round(r.height) };
    } else {
      const copy = el.cloneNode(true);
      for (const use of copy.querySelectorAll('use')) {
        const id = (use.getAttribute('href') || use.getAttribute('xlink:href') || '').replace(/^.*#/, '');
        const target = id && document.getElementById(id);
        if (target) {
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          g.innerHTML = target.innerHTML;
          if (!copy.getAttribute('viewBox') && target.getAttribute('viewBox')) copy.setAttribute('viewBox', target.getAttribute('viewBox'));
          use.replaceWith(g);
        }
      }
      for (const bad of copy.querySelectorAll('script, foreignObject')) bad.remove();
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', '0 0 ' + Math.round(r.width) + ' ' + Math.round(r.height));
      copy.setAttribute('width', Math.round(r.width));
      copy.setAttribute('height', Math.round(r.height));
      copy.removeAttribute('class');
      copy.setAttribute('style', 'color:' + getComputedStyle(el).color + ';fill:' + getComputedStyle(el).fill);
      const markup = copy.outerHTML;
      if (markup.length < 200000) logo = { kind: 'svg', svg: markup, width: Math.round(r.width), height: Math.round(r.height), on: bgOf(el) };
    }
    if (logo) break;
  }

  const paragraph = [...document.querySelectorAll('p')].find((p) => visible(p) && clean(p.innerText).length > 60);
  const firstH2 = [...document.querySelectorAll('h2')].find(visible);
  const variables = [];
  const rootStyle = getComputedStyle(document.documentElement);
  for (let i = 0; i < rootStyle.length && variables.length < 40; i++) {
    const name = rootStyle[i];
    if (!name.startsWith('--') || !/color|brand|primary|accent|bg|background|text/i.test(name)) continue;
    const value = rootStyle.getPropertyValue(name).trim();
    if (/^#[0-9a-f]{3,8}$/i.test(value) || /^rgb/i.test(value)) variables.push({ name, value });
  }
  const social = [...new Set([...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => /(linkedin\\.com|twitter\\.com|\\/\\/x\\.com|instagram\\.com|facebook\\.com|youtube\\.com|t\\.me\\/|vk\\.com|tiktok\\.com|github\\.com|behance\\.net|dribbble\\.com|threads\\.net)/i.test(h)))].slice(0, 16);

  return {
    url: location.href,
    title: clean(document.title),
    description: meta('meta[name="description"]'),
    ogTitle: meta('meta[property="og:title"]'),
    ogDescription: meta('meta[property="og:description"]'),
    ogImage: meta('meta[property="og:image"]'),
    themeColor: meta('meta[name="theme-color"]'),
    lang: document.documentElement.lang || '',
    h1: [...document.querySelectorAll('h1')].filter(visible).map((h) => clean(h.innerText)).filter(Boolean).slice(0, 3),
    headings: [...document.querySelectorAll('h2, h3')].filter(visible).map((h) => clean(h.innerText)).filter((t) => t.length > 3 && t.length < 160).slice(0, 24),
    fonts: {
      h2: firstH2 ? fontOf(firstH2) : null,
      body: fontOf(paragraph || document.body),
      loaded: [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')))],
    },
    colors: { background: bgOf(document.body), text: hex(getComputedStyle(paragraph || document.body).color), variables },
    ctas: ctas.slice(0, 6),
    logo,
    social,
  };
})()`;
