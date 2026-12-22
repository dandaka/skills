# Content schema

The content folder:

```
<dir>/
  content.ts        default export of type Research (or content.json with the same shape)
  capture.json      brands to capture: [{ id, name, url, pages?: [{ id, url }] }]
  captures/<id>/    written by capture.ts
  probes/*.html     bespoke probe markup
  dist/             written by build.ts
  review/           written by review.ts
```

The authority is `scripts/lib/types.ts` (every field is commented there) and the complete worked
example is `example/content.ts`. This page is the map.

## Rules that hold everywhere

- Every text is plain text. A line break in a string is a line break on the page. No HTML, no Markdown.
- Image paths are relative to the content folder: `captures/halvorn/first.webp`. If
  `first-720.webp` lies beside an image, the page uses it for small slots by itself.
- Ids are lowercase latin, digits and dashes. Sections refer to brands and sources by id.
- Unknown fields are an error (they are usually typos). Run `validate.ts` often.

## Top level

```ts
const content: Research = {
  meta: {
    brand: 'Tendril',                       // our brand; huge on the cover
    title: 'Market and competitor research', // above it on the cover
    description: '…',                       // share text, one sentence
    lang: 'en',                             // 'en' | 'ru': language of the interface strings
    date: '2026-01-14', version: '1.0',     // sidebar
    captured: '2026-01-12',                 // capture date, shown in sources
    agency: 'Studio name',                  // optional
    url: 'https://host/name-hash/',         // optional; makes the share image URL absolute
    mark: 'mark.svg',                       // optional small SVG for the sidebar
  },
  theme: { … },        // optional, see below
  rules: { forbidden: ['Name'], allowLatin: ['payroll'] },
  sources: [{ id, title, url, date?, kind? }],  // kind: site | press | studio | registry | social | other
  brands: [{ id, name, url, color, group, why, first?, distance?, anti?, self? }],
  sections: [ … ],     // rendered in this order; each is optional
};
```

`brands[].color` is the brand's own key colour (its dot on maps). `group` is `direct | adjacent | far`.
`first` is its first-screen capture. `anti: true` marks a brand we must not resemble.

## Theme

```ts
theme: {
  colors: { background, foreground, muted, surface, accent, cover, coverText },  // any subset
  fonts: { display: 'oswald', text: 'inter', accent: 'source-serif', mono: 'jetbrains-mono' },
  display: { weight: 600, uppercase: true, tracking: -0.01, leading: 0.92 },
  radius: 0,
}
```

Bundled open-licence families, all with Latin and Cyrillic: `inter`, `onest` (sans), `source-serif`
(serif, with italic), `unbounded` (wide display), `oswald` (condensed display), `jetbrains-mono`.
`display` sets the cover and direction letters, `text` everything else, `accent` the large statements
and quotes. To bring your own font, give an object instead of a name:

```ts
display: { family: 'Golos', fallback: 'sans-serif',
  files: [{ path: 'fonts/golos-var.woff2', weight: '400 900' }] }   // woff2 in the content folder
```

Only open-licence fonts, with the licence file beside them. Pick the cover colour from what the
research found free, not from a competitor. `validate.ts` checks contrast: text 7:1, muted and accent
4.5:1, cover 3:1.

## Sections

Every section has `type`, `id` (the anchor), `nav` (sidebar name) and `title` (the opener, a claim),
plus optional `text`. The intro has `thesis` instead of `title`.

| `type` | Holds | Key fields |
|---|---|---|
| `intro` | cover, thesis, conclusions | `thesis`, `conclusions[{ title, text, to }]` |
| `brief` | what the brand is | `facts[{ label, text }]`, `character[]`, `offLimits[]`, `source` |
| `field` | wall of first screens, orbit | `groups[{ group, title, text }]`, `orbit?{ title, text, rings[3] }`, `note` |
| `maps` | 1 to 3 positioning maps | `maps[{ id, title, x{low,high}, y{low,high}, points[{brand,x,y}], target?, reading[], basis }]` |
| `colour` | colour landscape | `groups[{ name, status, note?, swatches[{brand,hex}] }]`, `free[{ name, hex, why, risk }]`, `basis`, `soWhat` |
| `findings` | any section made of blocks | `blocks[{ id?, title, text?, visual?, soWhat?, note?, sources? }]` |
| `rebrands` | recent rebrands | `items[{ brand, when, author{name,confirmed}, idea, takeaway, images?, sources[] }]` |
| `profiles` | identity profile per competitor | `items[Profile]` |
| `references` | work from outside the category | `groups[{ title, direction?, take, avoid?, items[{ image, credit, note, href? }] }]` |
| `directions` | three routes with probes | `items[Direction]` |
| `decisions` | questions to settle | `items[{ question, why, options?, owner? }]` |
| `sources` | method, limits, links | `method[{ title, text }]`, `limits[]` (links come from `sources`) |

`conclusions[].to` is an anchor: a section id, a block id (`id` you gave it, or `<section>-<n>`), a
map id, `profile-<brand>` or `direction-<id>`.

Maps: `x` and `y` run 0 to 100, y upward. `target` is `{ x, y, w, h, label }` with `x, y` the
bottom-left corner. If `validate.ts` reports colliding labels, move one point by a few units: the
placement is a judgement, legibility wins.

Use `findings` for type and form, language, clichés and social presence. A block shows one `visual`:

| `kind` | For | Shape |
|---|---|---|
| `gallery` | screens side by side | `columns?: 2\|3\|4`, `ratio?`, `items[{ image, brand?, credit?, caption?, href? }]` |
| `cards` | patterns, clichés | `items[{ title, text, brands?[] }]` |
| `quotes` | headlines verbatim, by tone | `groups[{ title, text?, items[{ brand, text, lang?, basis: 'capture'\|'source', source? }] }]` |
| `words` | overused words | `items[{ word, brands[] }]`, `left?[]` (what is left to say) |
| `type` | typefaces across the field | `items[{ brand, family, style, specimen?, basis }]` |
| `table` | anything tabular | `columns[]`, `rows[][]` |

A `Profile`:

```ts
{
  brand: 'halvorn', kind: 'Direct · all-in-one controller',
  logo: 'captures/halvorn/logo.svg',           // white logo: add logoGround: 'dark'
  palette: [{ hex: '#1E9E5A', role: 'Button, mark', basis: 'css' }, …],        // 2 to 6
  type: { family: 'Helvetica Neue', style: 'Bold grotesque, tight tracking.',
          specimen: 'captures/halvorn/headline.webp', basis: 'css' },
  imageStyle: '…', device: '…',
  screens: [{ image: 'captures/halvorn/first.webp', caption: 'Home, first screen',
              full: 'captures/halvorn/full.webp' }, …],                        // 1 to 5, first is large
  promise: '…', tone: '…', take: '…', avoid: '…', forUs: '…',
  sources: ['halvorn-site'],
}
```

A `Direction`:

```ts
{
  id: 'ledger', letter: 'A', name: 'The night log', recommended: true,
  idea: '…', principle: '…', why: '…', risk: '…', test: '…',
  palette: [{ name: 'Paper', hex: '#F4EFE4', role: 'paper' },   // paper and ink are required
            { name: 'Soot', hex: '#1B1814', role: 'ink' },
            { name: 'Clay red', hex: '#C8502B', role: 'accent' },
            { name: 'Twine', hex: '#DDD2BB', role: 'support' }],
  type: { display: 'oswald', text: 'inter', weight: 600, uppercase: true, note: '…' },
  probes: [ … ],
}
```

## Style probes

A probe is a live composition in the direction's colours and type. Built-in kinds take text only:

| `kind` | Looks like | Fields |
|---|---|---|
| `hero` | first screen of a site (full width) | `brand, nav?[], headline, text, cta` |
| `document` | invoice, report, certificate | `brand, label, number, rows[[k, v]], total[k, v], stamp?` |
| `message` | alert, email, notification | `brand, headline, lines[], signature` |
| `sign` | sign, billboard, packaging face | `brand, line, detail?` |
| `social` | square post | `brand, headline, tag?` |

All take `title` (what it shows), `note?` (what to look at) and `wide?`.

`hero`, `message` and `social` also take a photo: `image: 'images/field.webp', credit: 'Photo: A. Name,
Unsplash licence'`. In `hero` it fills the right panel, in `message` it is the banner of the card, in
`social` it lies under the text with a dark veil. The credit is printed under the probe. A photo
without a credit is a warning.

### Writing a bespoke probe

When the idea needs its own layout, write markup:

```ts
{ kind: 'custom', title: 'First screen', file: 'probes/ledger-hero.html',
  ratio: '16 / 9', ratioNarrow: '3 / 5', wide: true, note: '…' }
```

`probes/ledger-hero.html` is an HTML fragment: a `<style>` and the markup. It is placed inside
`<div class="root">` in its own shadow root, so:

- Its CSS cannot leak out and the page's CSS cannot get in. Use any class names you like.
- These custom properties are set from the direction: `--paper`, `--ink`, `--accent`, `--support`,
  `--on-accent`, `--on-support`, `--display`, `--text`, `--mono` (font stacks), `--dw` (display
  weight), `--dcase` (`uppercase` or `none`).
- Helper classes exist: `.display` (display font, weight and case), `.mono` (small capitals in mono),
  `.btn` (accent button). `.root` is the frame: paper background, ink text, `overflow: hidden`.
- Size everything in `cqw` and `cqh` (1% of the frame's width and height). A probe is shown from
  about 350 to 1150 px wide and must hold at both. Never use `px` for type.
- For a phone layout add `@container (max-width: 480px) { … }` and give `ratioNarrow`; without it the
  frame keeps `ratio` and simply gets smaller.
- No `<script>`, no event handlers, no remote URLs, no `@import`, no `@font-face`, no `<iframe>`.
  Fonts come from the direction's `type` (bundled or custom).
- Pictures: inline SVG, CSS shapes, or LOCAL raster files of the content folder (webp, jpg, png, avif),
  written relative to the content folder: `<img src="images/field.webp" alt="">` or
  `background: url(images/field.webp) center / cover`. The build copies them and rewrites the path;
  `validate.ts` fails a file that is missing, remote, outside the folder or not raster. No `srcset`.
  Keep each under about 300 KB (1600 px wide is plenty). Give the probe a `credit`.
- Text must fit: `review.ts` fails a probe whose text is cut by the frame.

`example/probes/ledger-hero.html` is a full example with a narrow layout; `ledger-label.html` is a
minimal one.

## What `validate.ts` enforces

Errors: wrong shape or unknown field; missing image; unknown brand, source or anchor; a brand without
`url`; a rebrand without sources, or confirmed authorship without a studio, press or brand source; a
quote "from source" without one, or "from capture" for a brand with no capture; map labels or phone
dots that collide; a target zone off the map; not exactly one recommended direction; a direction
without paper and ink, or with ink on paper under 7:1; theme contrast; an unsafe probe; a forbidden
word in any text, probe, file name or URL.

Warnings: a block without `soWhat` or visual; a topic-word title; filler words; English in a Russian
text or Cyrillic in an English one (quotes and names are exempt); a direct competitor without a
profile; fewer than three probes; a colour row that mixes hues; a reference without a link. Use
`--strict` to fail on warnings too.
