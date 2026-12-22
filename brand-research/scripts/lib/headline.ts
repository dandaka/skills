/**
 * Finds the headline of a first screen: the visually largest block of text, with the box of all its
 * lines. `pickHeadline` is pure and tested; `HEADLINE` gathers the blocks inside the page.
 */

export interface TextBlock {
  text: string;
  /** Font size of most of its characters, px. */
  size: number;
  weight: string;
  family: string;
  /** Nearest heading tag, or the tag of the block. */
  tag: string;
  /** Union of its line boxes, in window coordinates, not clipped. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Inside a menu, a sidebar, a pinned bar or a layer on top of the page. */
  chrome: boolean;
  /** The block is itself a link, a button or a tab. */
  control: boolean;
}

export interface HeadlinePick {
  /** The chosen block with merged neighbours, or undefined when nothing looks like a headline. */
  block?: TextBlock;
  /** Why the crop must not be used as a type specimen. */
  unsure?: string;
}

const words = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));

/** Joins lines of one headline that the page built as separate blocks. */
export function mergeLines(blocks: TextBlock[]): TextBlock[] {
  const sorted = [...blocks].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: TextBlock[] = [];
  for (const b of sorted) {
    const prev = out.findLast(
      (p) =>
        p.chrome === b.chrome &&
        p.control === b.control &&
        p.family === b.family &&
        p.weight === b.weight &&
        Math.abs(p.size - b.size) <= p.size * 0.04 &&
        b.y - (p.y + p.h) <= p.size * 0.6 &&
        b.y + b.h > p.y &&
        b.x < p.x + p.w + p.size * 0.6 &&
        b.x + b.w > p.x - p.size * 0.6 &&
        // Two cards side by side are not one headline: lines of a headline share an edge or a centre.
        (b.y >= p.y + p.h - p.size * 0.5
          ? Math.abs(b.x - p.x) < p.size ||
            Math.abs(b.x + b.w / 2 - (p.x + p.w / 2)) < p.size ||
            Math.abs(b.x + b.w - (p.x + p.w)) < p.size
          : true),
    );
    if (!prev || (prev.tag !== b.tag && /^h[1-6]$/.test(prev.tag) && /^h[1-6]$/.test(b.tag))) {
      out.push({ ...b });
      continue;
    }
    const right = Math.max(prev.x + prev.w, b.x + b.w);
    const bottom = Math.max(prev.y + prev.h, b.y + b.h);
    prev.x = Math.min(prev.x, b.x);
    prev.y = Math.min(prev.y, b.y);
    prev.w = right - prev.x;
    prev.h = bottom - prev.y;
    prev.text = `${prev.text} ${b.text}`.trim();
  }
  return out;
}

export function pickHeadline(blocks: TextBlock[], vw: number, vh: number): HeadlinePick {
  const merged = mergeLines(blocks.filter((b) => b.w > 2 && b.h > 2 && b.text.trim()));
  const letters = (b: TextBlock) => b.text.replace(/[^\p{L}\p{N}]/gu, '').length;
  const score = (b: TextBlock) =>
    b.size * Math.sqrt(Math.min(1, letters(b) / 14)) * (b.control ? 0.6 : 1) * (b.tag === 'h1' ? 1.15 : 1);
  const content = merged.filter((b) => !b.chrome && b.size >= 18 && letters(b) >= 2);
  const best = content.sort((a, b) => score(b) - score(a) || a.y - b.y)[0];
  if (!best) {
    const any = merged.sort((a, b) => b.size - a.size)[0];
    return any && any.size >= 18
      ? { block: any, unsure: 'the largest text on the first screen is part of a menu or a sidebar' }
      : { unsure: 'no headline-sized text on the first screen' };
  }
  const short = letters(best) < 8 || words(best.text).length < 2;
  if (short) return { block: best, unsure: `the largest text on the first screen is only "${best.text.trim()}"` };
  if (best.x < -1 || best.x + best.w > vw + 1) return { block: best, unsure: 'the headline is wider than the window' };
  if (best.y < -1 || best.y + best.h > vh + 1)
    return { block: best, unsure: 'the headline does not fit the first screen' };
  if (best.control) return { block: best, unsure: 'the largest text on the first screen is a link or a button' };
  return { block: best };
}

/** The crop of a headline in a 1× screenshot: the whole line box with air around it. */
export function headlineCrop(block: TextBlock, vw: number, vh: number, pad = 28) {
  // Ascenders, descenders and optical overshoot reach past the line box of tight headlines.
  const air = Math.max(12, Math.round(block.size * 0.18));
  const x = Math.max(0, Math.floor(block.x - pad));
  const y = Math.max(0, Math.floor(block.y - air));
  return {
    x,
    y,
    width: Math.min(vw - x, Math.ceil(block.x + block.w + pad) - x),
    height: Math.min(vh - y, Math.ceil(block.y + block.h + air) - y),
  };
}

/** Gathers the text blocks of the first screen. Returns `{ blocks, vw, vh }`. */
export const HEADLINE = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const groups = new Map();
  const HEAD = /^H[1-6]$/;
  const up = (el) => el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
  const chromeCache = new Map();
  const isChrome = (el) => {
    if (chromeCache.has(el)) return chromeCache.get(el);
    let result = false;
    for (let n = el; n && n.nodeType === 1; n = up(n)) {
      if (/^(NAV|ASIDE|MENU|FOOTER|DIALOG)$/.test(n.tagName) || /^(navigation|menu|menubar|tablist|dialog|alertdialog|banner|complementary)$/.test(n.getAttribute('role') || '') && n.tagName !== 'HEADER') { result = true; break; }
      const s = getComputedStyle(n);
      if (s.position === 'fixed' || s.position === 'sticky') {
        const r = n.getBoundingClientRect();
        // A pinned bar, a sidebar or a small floating layer; a pinned full-screen hero is content.
        if (r.height < 240 || r.width < vw * 0.4 || (r.width * r.height) / (vw * vh) < 0.35) { result = true; break; }
      }
    }
    chromeCache.set(el, result);
    return result;
  };
  const clipCache = new Map();
  const clipOf = (el) => {
    if (!el || el.nodeType !== 1 || el.tagName === 'BODY' || el.tagName === 'HTML') return { l: -1e6, t: -1e6, r: 1e6, b: 1e6 };
    if (clipCache.has(el)) return clipCache.get(el);
    const outer = clipOf(up(el));
    const s = getComputedStyle(el);
    let box = outer;
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const r = el.getBoundingClientRect();
      box = { l: s.overflowX !== 'visible' ? Math.max(outer.l, r.left) : outer.l, t: s.overflowY !== 'visible' ? Math.max(outer.t, r.top) : outer.t, r: s.overflowX !== 'visible' ? Math.min(outer.r, r.right) : outer.r, b: s.overflowY !== 'visible' ? Math.min(outer.b, r.bottom) : outer.b };
    }
    clipCache.set(el, box);
    return box;
  };
  const blockOf = (el) => {
    let block = null;
    for (let n = el; n && n.nodeType === 1; n = up(n)) {
      if (HEAD.test(n.tagName)) return n;
      if (!block && !/^inline/.test(getComputedStyle(n).display) && getComputedStyle(n).display !== 'contents') block = n;
      if (n.tagName === 'BODY') break;
    }
    return block || el;
  };
  const visit = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent.replace(/\\s+/g, ' ');
      if (!value.trim()) continue;
      const parent = node.parentElement;
      if (!parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA)$/.test(parent.tagName)) continue;
      if (parent.checkVisibility && !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const style = getComputedStyle(parent);
      if (Number(style.opacity) < 0.1) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const clip = clipOf(parent);
      const rects = [];
      for (const r of range.getClientRects()) {
        if (r.width <= 1 || r.height <= 1) continue;
        // A line counts when most of it is inside what its ancestors let through (a word carousel shows one).
        const l = Math.max(r.left, clip.l), t = Math.max(r.top, clip.t), rr = Math.min(r.right, clip.r), b = Math.min(r.bottom, clip.b);
        if (rr - l <= 1 || b - t <= 1 || (rr - l) * (b - t) < r.width * r.height * 0.6) continue;
        if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
        rects.push(r);
      }
      if (!rects.length) continue;
      const block = blockOf(parent);
      let g = groups.get(block);
      if (!g) { g = { el: block, parts: [], l: Infinity, t: Infinity, r: -Infinity, b: -Infinity, sizes: new Map() }; groups.set(block, g); }
      for (const r of rects) { g.l = Math.min(g.l, r.left); g.t = Math.min(g.t, r.top); g.r = Math.max(g.r, r.right); g.b = Math.max(g.b, r.bottom); }
      g.parts.push(value);
      const size = parseFloat(style.fontSize);
      const key = size + '|' + style.fontWeight + '|' + style.fontFamily;
      const entry = g.sizes.get(key) || { n: 0, el: parent };
      entry.n += value.trim().length;
      g.sizes.set(key, entry);
    }
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
  };
  visit(document.body);
  const hex = (value) => { const m = (value || '').match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return '#' + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const blocks = [];
  for (const g of groups.values()) {
    const text = g.parts.join(' ').replace(/\\s+/g, ' ').trim();
    if (!text || text.length > 400) continue;
    const [key, main] = [...g.sizes.entries()].sort((a, b) => b[1].n - a[1].n)[0];
    const [size, weight, family] = key.split('|');
    const s = getComputedStyle(main.el);
    blocks.push({
      text, size: Number(size), weight, family: family.split(',')[0].replace(/["']/g, '').trim(),
      tag: g.el.tagName.toLowerCase(), x: g.l, y: g.t, w: g.r - g.l, h: g.b - g.t,
      chrome: isChrome(g.el), control: !!g.el.closest('a, button, [role=button], [role=tab], [role=menuitem], label, summary') && !HEAD.test(g.el.tagName),
      font: { family: family.split(',')[0].replace(/["']/g, '').trim(), stack: s.fontFamily, weight: s.fontWeight, size: Math.round(Number(size)), style: s.fontStyle, transform: s.textTransform, tracking: s.letterSpacing, color: hex(s.color) },
    });
  }
  return { blocks, vw, vh };
})()`;
