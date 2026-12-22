/**
 * Places a text label beside every dot of a positioning map so that labels do not cover each other,
 * other dots or the axis captions. The page positions dots in percent and labels in fixed pixels, so a
 * layout that is clean at the smallest canvas stays clean at any larger one.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Which edge of the label the offset points at, so a label left of its dot hugs it at any real text width. */
export type Anchor = 'start' | 'middle' | 'end';

export interface LayoutPoint {
  id: string;
  label: string;
  /** 0 to 100, left to right. */
  x: number;
  /** 0 to 100, bottom to top. */
  y: number;
}

export interface LayoutOptions {
  width: number;
  height: number;
  /** Inset of the plot inside the canvas, px. */
  inset: number;
  fontSize: number;
  lineHeight: number;
  /** Average glyph width as a share of the font size. */
  charWidth: number;
  /** Dot radius and the gap between dot and label, px. */
  dot: number;
  gap: number;
  /** Areas labels must stay out of: axis captions, the target caption. */
  obstacles?: Box[];
}

export interface Placed {
  id: string;
  cx: number;
  cy: number;
  /** Offset from the dot centre to the label's anchor edge (x) and its top (y), px. */
  dx: number;
  dy: number;
  anchor: Anchor;
  box: Box;
}

export interface Layout {
  placed: Placed[];
  /** Pairs that still overlap: label with label, or label with another brand's dot. */
  collisions: [string, string][];
}

/** The smallest canvas the labelled map is shown at; below it the page switches to numbered dots. */
export const LABELLED: LayoutOptions = {
  width: 600,
  height: 450,
  inset: 28,
  fontSize: 13,
  lineHeight: 16,
  charWidth: 0.62,
  dot: 5,
  gap: 5,
};

/** Numbered dots on a phone: the label is the number inside the dot. */
export const NUMBERED = { width: 326, height: 326, inset: 22, dot: 10 };

export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function project(point: { x: number; y: number }, o: { width: number; height: number; inset: number }) {
  return {
    cx: o.inset + (point.x / 100) * (o.width - 2 * o.inset),
    cy: o.inset + (1 - point.y / 100) * (o.height - 2 * o.inset),
  };
}

interface Candidate {
  dx: number;
  dy: number;
  anchor: Anchor;
}

/** Positions around a dot, the preferred ones first: beside, above and below, diagonal, then further out. */
function candidates(h: number, o: LayoutOptions): Candidate[] {
  const list: Candidate[] = [];
  for (const k of [1, 2.4]) {
    const far = o.dot + o.gap * k;
    const near = o.dot * 0.7 + o.gap * 0.6 * k;
    list.push(
      { dx: far, dy: -h / 2, anchor: 'start' },
      { dx: -far, dy: -h / 2, anchor: 'end' },
      { dx: 0, dy: -far - h, anchor: 'middle' },
      { dx: 0, dy: far, anchor: 'middle' },
      { dx: near, dy: -near - h, anchor: 'start' },
      { dx: near, dy: near, anchor: 'start' },
      { dx: -near, dy: -near - h, anchor: 'end' },
      { dx: -near, dy: near, anchor: 'end' },
      { dx: -o.dot, dy: -far - h, anchor: 'start' },
      { dx: o.dot, dy: -far - h, anchor: 'end' },
      { dx: -o.dot, dy: far, anchor: 'start' },
      { dx: o.dot, dy: far, anchor: 'end' },
    );
  }
  return list;
}

function boxOf(cx: number, cy: number, w: number, h: number, c: Candidate): Box {
  const x = cx + c.dx - (c.anchor === 'end' ? w : c.anchor === 'middle' ? w / 2 : 0);
  return { x, y: cy + c.dy, w, h };
}

function outside(box: Box, o: LayoutOptions): number {
  const dx = Math.max(0, -box.x) + Math.max(0, box.x + box.w - o.width);
  const dy = Math.max(0, -box.y) + Math.max(0, box.y + box.h - o.height);
  return dx + dy;
}

export function layoutLabels(points: LayoutPoint[], o: LayoutOptions): Layout {
  const options = candidates(o.lineHeight, o);
  const first = options[0] as Candidate;
  const items = points.map((p) => {
    const { cx, cy } = project(p, o);
    const w = Math.ceil(p.label.length * o.fontSize * o.charWidth);
    const dotBox: Box = { x: cx - o.dot, y: cy - o.dot, w: o.dot * 2, h: o.dot * 2 };
    return { ...p, cx, cy, w, dotBox, choice: first, box: boxOf(cx, cy, w, o.lineHeight, first) };
  });
  type Item = (typeof items)[number];
  const obstacles = o.obstacles ?? [];

  const cost = (item: Item, box: Box, rank: number, placed: Set<string> | null) => {
    let total = outside(box, o) * 1000 + rank * 4;
    for (const other of items) {
      if (other.id === item.id) continue;
      total += overlap(box, other.dotBox) * 3;
      if (!placed || placed.has(other.id)) total += overlap(box, other.box) * 2;
    }
    for (const obstacle of obstacles) total += overlap(box, obstacle) * 2;
    return total;
  };

  const choose = (item: Item, placed: Set<string> | null) => {
    let bestCost = Number.POSITIVE_INFINITY;
    options.forEach((option, rank) => {
      const box = boxOf(item.cx, item.cy, item.w, o.lineHeight, option);
      const c = cost(item, box, rank, placed);
      if (c < bestCost) {
        bestCost = c;
        item.choice = option;
        item.box = box;
      }
    });
  };

  // The most crowded points choose first; then every label is reconsidered against all the others.
  const crowd = (item: Item) => items.filter((other) => Math.hypot(other.cx - item.cx, other.cy - item.cy) < 90).length;
  const order = [...items].sort((a, b) => crowd(b) - crowd(a));
  const placed = new Set<string>();
  for (const item of order) {
    choose(item, placed);
    placed.add(item.id);
  }
  for (let pass = 0; pass < 4; pass++) for (const item of order) choose(item, null);

  const collisions: [string, string][] = [];
  items.forEach((a, i) => {
    for (const b of items.slice(i + 1)) {
      const dots = Math.hypot(a.cx - b.cx, a.cy - b.cy) < o.dot * 2;
      if (dots || overlap(a.box, b.box) > 0 || overlap(a.box, b.dotBox) > 0 || overlap(b.box, a.dotBox) > 0) {
        collisions.push([a.id, b.id]);
      }
    }
  });
  return {
    placed: items.map(({ id, cx, cy, choice, box }) => ({ id, cx, cy, ...choice, box })),
    collisions,
  };
}

/** Pairs of numbered dots that would touch on a phone. */
export function numberedCollisions(points: LayoutPoint[]): [string, string][] {
  const dots = points.map((p) => ({ id: p.id, ...project(p, NUMBERED) }));
  const pairs: [string, string][] = [];
  dots.forEach((a, i) => {
    for (const b of dots.slice(i + 1)) {
      if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < NUMBERED.dot * 2) pairs.push([a.id, b.id]);
    }
  });
  return pairs;
}
