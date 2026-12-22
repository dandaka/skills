/** A positioning map or a proximity orbit: brand-coloured dots with labels that do not collide. */
import { textOn } from './color.ts';
import { esc, style } from './html.ts';
import { type Box, LABELLED, type Layout, type LayoutPoint, layoutLabels, NUMBERED, project } from './maplayout.ts';
import type { Axis, Brand, PositionMap } from './types.ts';

export interface PlotPoint {
  brand: Brand;
  x: number;
  y: number;
  /** Coordinates for the numbered (phone) canvas when they differ. */
  xn?: number;
  yn?: number;
}

const CAPTION = { size: 11, char: 0.64, height: 14 };
const captionWidth = (label: string) => Math.ceil(label.length * CAPTION.size * CAPTION.char) + 16;

/** The boxes axis captions take on the labelled canvas. */
function axisObstacles(x: Axis, y: Axis): Box[] {
  const { width: w, height: h } = LABELLED;
  return [
    { x: w / 2 + 6, y: 6, w: captionWidth(y.high), h: CAPTION.height + 4 },
    { x: w / 2 + 6, y: h - CAPTION.height - 10, w: captionWidth(y.low), h: CAPTION.height + 4 },
    { x: 6, y: h / 2 - CAPTION.height - 10, w: captionWidth(x.low), h: CAPTION.height + 4 },
    { x: w - 6 - captionWidth(x.high), y: h / 2 - CAPTION.height - 10, w: captionWidth(x.high), h: CAPTION.height + 4 },
  ];
}

function targetCaption(target: NonNullable<PositionMap['target']>): Box {
  const corner = project({ x: target.x, y: target.y + target.h }, LABELLED);
  return { x: corner.cx + 4, y: corner.cy + 4, w: captionWidth(target.label) + 4, h: 22 };
}

export function mapPoints(map: PositionMap, brands: Map<string, Brand>): PlotPoint[] {
  return map.points.flatMap((p) => {
    const brand = brands.get(p.brand);
    return brand ? [{ brand, x: p.x, y: p.y }] : [];
  });
}

export function mapLayout(map: PositionMap, points: PlotPoint[]): Layout {
  const obstacles = axisObstacles(map.x, map.y);
  if (map.target) obstacles.push(targetCaption(map.target));
  return layoutLabels(toLayout(points), { ...LABELLED, obstacles });
}

function toLayout(points: PlotPoint[]): LayoutPoint[] {
  return points.map((p) => ({ id: p.brand.id, label: p.brand.name, x: p.x, y: p.y }));
}

function dots(points: PlotPoint[], layout: Layout): string {
  const placed = new Map(layout.placed.map((p) => [p.id, p]));
  return points
    .map((p, i) => {
      const at = placed.get(p.brand.id);
      const shift = at?.anchor === 'end' ? '-100%' : at?.anchor === 'middle' ? '-50%' : '0';
      return `<li class="pt${p.brand.anti ? ' pt-anti' : ''}${p.brand.self ? ' pt-self' : ''}"${style({
        '--x': p.x,
        '--y': p.y,
        '--xn': p.xn ?? p.x,
        '--yn': p.yn ?? p.y,
        '--c': p.brand.color,
        '--on': textOn(p.brand.color),
      })}><i class="pt-dot"><b>${i + 1}</b></i><span class="pt-label" data-map-label${style({
        left: `${at?.dx ?? 10}px`,
        top: `${at?.dy ?? -8}px`,
        transform: `translateX(${shift})`,
      })}>${esc(p.brand.name)}</span></li>`;
    })
    .join('');
}

function legend(points: PlotPoint[]): string {
  return `<ol class="plot-legend">${points
    .map(
      (p) =>
        `<li${style({ '--c': p.brand.color, '--on': textOn(p.brand.color) })}><i class="pt-dot"><b></b></i>${esc(p.brand.name)}</li>`,
    )
    .join('')}</ol>`;
}

export function renderMap(map: PositionMap, points: PlotPoint[]): string {
  const layout = mapLayout(map, points);
  const t = map.target;
  const zone = t
    ? `<div class="plot-target"${style({ '--x': t.x, '--y': t.y, '--w': t.w, '--h': t.h })}><span>${esc(t.label)}</span></div>`
    : '';
  return `<div class="plot-wrap"><div class="plot" data-stage>
<i class="axis axis-x"></i><i class="axis axis-y"></i>
<span class="cap cap-top">${esc(map.y.high)}</span><span class="cap cap-bottom">${esc(map.y.low)}</span>
<span class="cap cap-left">${esc(map.x.low)}</span><span class="cap cap-right">${esc(map.x.high)}</span>
${zone}<ul class="pts">${dots(points, layout)}</ul></div>
<p class="plot-axes"><span>${esc(map.x.low)}</span><i class="arrow-x"></i><span>${esc(map.x.high)}</span><span>${esc(map.y.low)}</span><i class="arrow-y"></i><span>${esc(map.y.high)}</span></p>${legend(points)}</div>`;
}

const RINGS = [0.36, 0.66, 0.96];
const GROUP_RING = { direct: 0, adjacent: 1, far: 2 } as const;

/** Brands on three rings around our brand. Closer means more overlap in task and audience. */
export function orbitPoints(brands: Brand[]): PlotPoint[] {
  const inner = { w: LABELLED.width - 2 * LABELLED.inset, h: LABELLED.height - 2 * LABELLED.inset };
  const innerN = NUMBERED.width - 2 * NUMBERED.inset;
  const byRing = [0, 1, 2].map((ring) => brands.filter((b) => !b.self && GROUP_RING[b.group] === ring));
  // Ring captions sit at the top; turn each ring until no dot lands on one.
  const top = Math.PI / 2;
  const clear = (start: number, n: number) =>
    Array.from({ length: n }, (_, i) => (start + (i / n) * Math.PI * 2) % (Math.PI * 2)).every(
      (a) => Math.abs(a - top) > 0.45,
    );
  return byRing.flatMap((ring, ringIndex) => {
    const base = ringIndex * 0.9 + 0.5;
    const start = [0, 0.5, 1, 1.5, 2, 2.5].map((turn) => base + turn).find((s) => clear(s, ring.length)) ?? base;
    return ring.map((brand, i) => {
      const d = brand.distance === undefined ? (RINGS[ringIndex] as number) : 0.25 + 0.71 * brand.distance;
      const angle = (start + (i / ring.length) * Math.PI * 2) % (Math.PI * 2);
      const radius = (d * 0.96 * inner.h) / 2;
      const radiusN = (d * 0.96 * innerN) / 2;
      return {
        brand,
        x: 50 + ((radius * Math.cos(angle)) / inner.w) * 100,
        y: 50 + ((radius * Math.sin(angle)) / inner.h) * 100,
        xn: 50 + ((radiusN * Math.cos(angle)) / innerN) * 100,
        yn: 50 + ((radiusN * Math.sin(angle)) / innerN) * 100,
      };
    });
  });
}

export function orbitLayout(points: PlotPoint[], centre: string, rings: string[]): Layout {
  const { width: w, height: h, inset } = LABELLED;
  const core = Math.max(64, captionWidth(centre) + 8);
  const obstacles: Box[] = [{ x: w / 2 - core / 2, y: h / 2 - 32, w: core, h: 64 }];
  rings.forEach((label, i) => {
    const top = h / 2 - ((RINGS[i] as number) * 0.96 * (h - 2 * inset)) / 2;
    obstacles.push({ x: w / 2 - captionWidth(label) / 2, y: top - 9, w: captionWidth(label), h: 18 });
  });
  return layoutLabels(toLayout(points), { ...LABELLED, obstacles });
}

export function renderOrbit(points: PlotPoint[], centre: string, rings: string[]): string {
  const layout = orbitLayout(points, centre, rings);
  const circles = RINGS.map(
    (d, i) => `<i class="ring"${style({ '--d': d * 0.96 })}><span class="cap">${esc(rings[i])}</span></i>`,
  ).join('');
  return `<div class="plot-wrap"><div class="plot plot-orbit" data-stage>${circles}
<b class="orbit-core">${esc(centre)}</b><ul class="pts">${dots(points, layout)}</ul></div>${legend(points)}</div>`;
}
