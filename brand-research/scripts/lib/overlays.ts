/**
 * Layers that sit on top of a page and spoil a screenshot: consent dialogs, chat launchers, captcha
 * badges, toasts and promo bars. `layerKind` decides what a layer is from a plain description, so it can
 * be tested here and run inside the page (it is sent there as source: it must not use anything outside
 * its own body).
 *
 * Hiding is for the picture only. A wall that blocks the page (login, captcha challenge) is never
 * touched here: `detect.ts` reports it.
 */

export interface Layer {
  tag: string;
  /** id, class, aria-label, title, name and src of the element, lower case. */
  ident: string;
  /** Visible text, lower case, the first few hundred characters. Empty for a frame we cannot read. */
  text: string;
  role: string;
  position: string;
  /** The painted box inside the window. */
  x: number;
  y: number;
  w: number;
  h: number;
  vw: number;
  vh: number;
  /** Number of links inside. */
  links: number;
  /** Labels of the buttons inside, lower case. */
  buttons: string[];
}

export type LayerKind = 'consent' | 'consent-reopen' | 'chat' | 'badge' | 'toast' | 'float' | 'nav' | 'modal' | 'other';

/** Kinds that are removed from the picture. A `consent` layer is first answered, then hidden. */
export const HIDDEN_KINDS: LayerKind[] = ['consent', 'consent-reopen', 'chat', 'badge', 'toast', 'float'];

export function layerKind(l: Layer): LayerKind {
  const CMP =
    /onetrust|ot-sdk|cookiebot|cybot|usercentrics|didomi|osano|truste|trustarc|iubenda|cookieyes|cky-|cookie-?script|termly|complianz|cmplz|klaro|sp_message|quantcast|qc-cmp|cookie|consent|gdpr|ccpa|(?:^|[\s_-])cmp(?:$|[\s_-])|hs-eu-|ketch|transcend|axeptio|tarteaucitron|borlabs|privacy-?(?:banner|center|manager|notice|settings|preferences)|куки/;
  const COOKIE_TEXT =
    /cookie|куки|consent preferences|privacy preferences|your privacy choices|we value your privacy|tracking technolog|файл\S* cookie/;
  const CHOICE =
    /^(?:accept|allow|agree|i agree|got it|ok|okay|reject|decline|deny|refuse|customi[sz]e|manage|preferences|settings|necessary|essential|save|confirm|принять|принимаю|соглас|хорошо|понятно|отклонить|настро|разрешить|akzeptieren|ablehnen|accepter|refuser|aceptar|rechazar|accetta|rifiuta)/;
  const CHAT =
    /intercom|drift|hubspot-messages|hs-chat|crisp|zendesk|zopim|zewidget|tawk|livechat|live-chat|chat-?(?:widget|bubble|button|launcher|frame|icon|bot|box|window|toggle)|chatbot|chatbase|chatwoot|messenger|tidio|freshchat|fc_frame|olark|helpscout|beacon|gorgias|jivo|carrot|usedesk|bitrix|b24-|whatsapp|wa-widget|qualified|kommunicate|landbot|userlike|smartsupp|podium|botpress|voiceflow|webim|convai|elevenlabs|launcher|callback-widget|help-?widget|support-?widget|ai-?assistant|ask-?ai|kapa|(?:^|[\s_-])chat(?:$|[\s_-])/;
  const CHAT_TEXT =
    /chat with|open chat|start (?:a )?chat|need (?:any )?help|how can (?:we|i) help|talk to (?:us|sales)|ask (?:us|ai)|написать нам|онлайн-чат|задать вопрос|чат с/;
  const BADGE = /grecaptcha-badge|recaptcha|hcaptcha|turnstile|trustpilot-widget|trustedsite/;
  const TOAST =
    /toast|snackbar|notif|sonner|pop-?up|promo|announcement|newsletter|sticky-?cta|sticky-?bar|floating|social-?proof|proof|fomo|nudge|back-?to-?top|scroll-?(?:to-)?top|to-top|feedback/;

  const share = (l.w * l.h) / (l.vw * l.vh);
  const right = l.vw - (l.x + l.w);
  const below = l.vh - (l.y + l.h);
  const cookieText = COOKIE_TEXT.test(l.text);
  const cmp = CMP.test(l.ident);
  const choice = l.buttons.some((b) => CHOICE.test(b.trim()));
  const top = l.y <= 8 && l.w >= l.vw * 0.6 && l.h <= 220;
  const pinned = l.position === 'fixed' || l.position === 'sticky';

  // The small button that reopens consent settings.
  if (
    l.w <= 150 &&
    l.h <= 150 &&
    (cmp || /privacy|cookie|consent/.test(l.ident + ' ' + l.text) || BADGE.test(l.ident))
  ) {
    return BADGE.test(l.ident) && !cmp ? 'badge' : 'consent-reopen';
  }
  if (BADGE.test(l.ident) && share < 0.05) return 'badge';
  if (cookieText && choice && l.text.length < 3000) return 'consent';
  // A consent frame we cannot read, or a known consent tool without the usual buttons.
  if (cmp && pinned && !top && (l.text === '' || cookieText)) return 'consent';
  const side = (right <= 4 || l.x <= 4) && l.h >= l.vh * 0.8 && l.w <= l.vw * 0.3;
  if ((top || side) && pinned) return 'nav';
  if (cookieText && pinned && share < 0.5 && l.text.length < 1500 && l.links < 12) return 'consent';
  if (!pinned) return 'other';
  if ((CHAT.test(l.ident) || CHAT_TEXT.test(l.text.slice(0, 200))) && share < 0.3) return 'chat';
  if ((TOAST.test(l.ident) || l.role === 'alert' || l.role === 'status') && share < 0.2) return 'toast';
  // Anything small that floats in a bottom corner or along the bottom edge is a widget, not content.
  const corner = (right <= 48 || l.x <= 48) && below <= 200 && share <= 0.2 && l.w <= l.vw * 0.4;
  const bottom = below <= 160 && l.y >= l.vh * 0.5 && share <= 0.1 && l.w <= l.vw * 0.7;
  const sideTab = (right <= 4 || l.x <= 4) && l.w <= 90 && l.h <= l.vh * 0.5 && l.y > 220;
  if (corner || bottom || sideTab) return 'float';
  if (share > 0.2) return 'modal';
  return 'other';
}

/**
 * Page code shared by the scripts below: a walk through the page including open shadow roots and
 * same-origin frames, and a description of every layer on top of it.
 */
const PAGE_LIB = `
const layerKind = ${layerKind.toString()};
const HIDDEN = ${JSON.stringify(HIDDEN_KINDS)};
const frameOf = (doc) => { try { return doc.defaultView && doc.defaultView.frameElement; } catch (e) { return null; } };
/** Offset of a document inside the top window. */
const offsetOf = (el) => {
  let x = 0, y = 0;
  for (let f = frameOf(el.ownerDocument); f; f = frameOf(f.ownerDocument)) { const r = f.getBoundingClientRect(); x += r.left; y += r.top; }
  return { x, y };
};
const up = (el) => el.parentElement || (el.getRootNode && el.getRootNode().host) || frameOf(el.ownerDocument) || null;
function* deep(root) {
  const all = root.querySelectorAll('*');
  for (const el of all) {
    yield el;
    if (el.shadowRoot) yield* deep(el.shadowRoot);
    if (el.tagName === 'IFRAME') { let doc = null; try { doc = el.contentDocument; } catch (e) {} if (doc && doc.body) yield* deep(doc); }
  }
}
const styleOf = (el) => el.ownerDocument.defaultView.getComputedStyle(el);
const shown = (el) => {
  const s = styleOf(el);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false;
  return true;
};
const shownDeep = (el) => { for (let n = el; n; n = up(n)) if (n.nodeType === 1 && !shown(n)) return false; return true; };
const deepText = (node, out, limit) => {
  for (const child of node.childNodes) {
    if (out.length >= limit) return;
    if (child.nodeType === 3) { const t = child.textContent.replace(/\\s+/g, ' '); if (t.trim()) out.push(t); }
    else if (child.nodeType === 1 && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(child.tagName)) {
      if (!shown(child)) continue;
      if (child.shadowRoot) deepText(child.shadowRoot, out, limit);
      if (child.tagName === 'IFRAME') { try { if (child.contentDocument && child.contentDocument.body) deepText(child.contentDocument.body, out, limit); } catch (e) {} }
      deepText(child, out, limit);
    }
  }
};
const textOf = (el, limit) => { const out = []; deepText(el.shadowRoot || el, out, 400); if (el.shadowRoot) deepText(el, out, 400); if (el.tagName === 'IFRAME') { try { deepText(el.contentDocument.body, out, 400); } catch (e) {} } return out.join(' ').replace(/\\s+/g, ' ').trim().slice(0, limit); };
const solid = (el) => {
  if (/^(IFRAME|IMG|VIDEO|CANVAS|SVG|svg|BUTTON|INPUT|A)$/.test(el.tagName)) return true;
  const s = styleOf(el);
  if (s.backgroundImage !== 'none' || s.boxShadow !== 'none' || parseFloat(s.borderTopWidth) > 0) return true;
  const m = s.backgroundColor.match(/rgba?\\(([^)]+)\\)/);
  if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); if (p.length < 4 || p[3] > 0.05) return true; }
  for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
  return false;
};
/** The box an element really paints: a see-through wrapper is as large as what is inside it. */
const paintBox = (el, depth) => {
  const r = el.getBoundingClientRect();
  if (!shown(el)) return null;
  if ((r.width > 1 && r.height > 1 && solid(el)) || depth > 5) return r.width > 1 && r.height > 1 ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null;
  let box = null;
  const kids = [...el.children, ...(el.shadowRoot ? el.shadowRoot.children : [])];
  for (const kid of kids) {
    if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(kid.tagName)) continue;
    const k = paintBox(kid, depth + 1);
    if (!k) continue;
    box = box ? { l: Math.min(box.l, k.l), t: Math.min(box.t, k.t), r: Math.max(box.r, k.r), b: Math.max(box.b, k.b) } : k;
  }
  return box;
};
const identOf = (el) => [el.id, typeof el.className === 'string' ? el.className : (el.getAttribute('class') || ''), el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('name'), el.tagName === 'IFRAME' ? el.getAttribute('src') : '', el.tagName.includes('-') ? el.tagName : '', el.getAttribute('data-testid')].filter(Boolean).join(' ').toLowerCase().slice(0, 400);
const BUTTONS = 'button, a, [role=button], input[type=button], input[type=submit]';
const buttonsOf = (el) => {
  const out = [];
  const roots = [el];
  if (el.shadowRoot) roots.push(el.shadowRoot);
  if (el.tagName === 'IFRAME') { try { if (el.contentDocument) roots.push(el.contentDocument); } catch (e) {} }
  for (const root of roots) for (const b of deep(root)) {
    if (!b.matches || !b.matches(BUTTONS) || !shown(b)) continue;
    const label = (b.innerText || b.value || b.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ');
    if (label && label.length <= 40) out.push({ el: b, label });
    if (out.length >= 24) return out;
  }
  return out;
};
/** Every layer that lies on top of the page now, with its kind. */
const layers = () => {
  const vw = innerWidth, vh = innerHeight;
  const found = [];
  for (const el of deep(document)) {
    if (/^(SCRIPT|STYLE|LINK|META|HEAD|HTML|BODY)$/.test(el.tagName)) continue;
    const s = styleOf(el);
    const role = (el.getAttribute('role') || '').toLowerCase();
    const dialog = (el.tagName === 'DIALOG' && el.open) || role === 'dialog' || role === 'alertdialog' || el.getAttribute('aria-modal') === 'true';
    const ident = identOf(el);
    const named = /onetrust|cookiebot|cybot|usercentrics|didomi|osano|truste|iubenda|cookie|consent|gdpr|sp_message|grecaptcha-badge/.test(ident) && s.position === 'absolute';
    if (s.position !== 'fixed' && s.position !== 'sticky' && !dialog && !named) continue;
    if (!shownDeep(el)) continue;
    const box = paintBox(el, 0);
    if (!box) continue;
    const off = offsetOf(el);
    const l = Math.max(0, box.l + off.x), t = Math.max(0, box.t + off.y), r = Math.min(vw, box.r + off.x), b = Math.min(vh, box.b + off.y);
    if (r - l < 4 || b - t < 4) continue;
    // A sticky element that is not stuck is part of the page.
    if (s.position === 'sticky' && !dialog) { const top = parseFloat(s.top), bottom = parseFloat(s.bottom); const rect = el.getBoundingClientRect(); const stuck = (!isNaN(top) && Math.abs(rect.top - top) < 2) || (!isNaN(bottom) && Math.abs(vh - rect.bottom - bottom) < 2); if (!stuck) continue; }
    const buttons = buttonsOf(el);
    const layer = { tag: el.tagName.toLowerCase(), ident, text: textOf(el, 600).toLowerCase(), role, position: dialog && s.position !== 'fixed' && s.position !== 'sticky' ? 'fixed' : s.position, x: Math.round(l), y: Math.round(t), w: Math.round(r - l), h: Math.round(b - t), vw, vh, links: el.querySelectorAll('a').length, buttons: buttons.map((x) => x.label.toLowerCase()) };
    found.push({ el, layer, buttons, kind: layerKind(layer) });
  }
  return found;
};
/** A consent tool that keeps its dialog in a sealed shadow root: nothing inside can be read or measured. */
const sealed = () => [...document.querySelectorAll('[id*=consent i], [id*=cookie i], [id*=transcend i], [id*=usercentrics i], [id*=cmp i]')].filter((el) => !el.shadowRoot && el.children.length === 0 && !el.textContent.trim() && /^(DIV|SECTION|ASIDE)$/.test(el.tagName) || el.tagName.includes('-') && !el.shadowRoot && el.children.length === 0).filter((el) => { const s = styleOf(el); return s.display !== 'none' && s.visibility !== 'hidden' && (s.position === 'fixed' || s.position === 'absolute'); });
const brief = (f) => f.kind + ': ' + (f.layer.text.slice(0, 50) || f.layer.ident.slice(0, 50) || f.layer.tag);
`;

/**
 * Answers a consent dialog like a visitor would (the accepting button), wherever it lives: the page,
 * an open shadow root or a same-origin frame. Returns what it pressed.
 */
export const CONSENT = `(() => {
${PAGE_LIB}
  const ACCEPT = /^(accept( all)?( cookies)?|allow( all)?( cookies)?|(i )?agree|got it!?|ok(ay)?|accept (&|and) (close|continue)|i understand|i accept|agree (&|and) (close|continue|proceed)|yes,? i agree|принять( вс[её])?|принимаю|согласен|согласна|соглашаюсь|хорошо|понятно|ясно|ок|разрешить( вс[её])?|alle akzeptieren|akzeptieren|aceptar( todo)?|tout accepter|accepter|accetta( tutti)?)$/i;
  for (const f of layers()) {
    if (f.kind !== 'consent') continue;
    const button = f.buttons.find((b) => ACCEPT.test(b.label));
    if (button) { button.el.click(); return { action: 'accepted', label: button.label }; }
  }
  // A banner that is part of the page flow, not a layer.
  const about = (el) => /cookie|consent|gdpr|onetrust|cookiebot|cmp-|cc-window|куки/i.test(identOf(el)) || /cookie|куки/i.test(textOf(el, 800));
  for (const el of deep(document)) {
    if (!el.matches(BUTTONS) || !shown(el)) continue;
    const label = (el.innerText || el.value || '').trim().replace(/\\s+/g, ' ');
    if (!label || label.length > 40 || !ACCEPT.test(label)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || !shownDeep(el)) continue;
    let box = up(el), hit = false;
    for (let i = 0; box && box.tagName !== 'BODY' && box.tagName !== 'HTML' && i < 10; i++, box = up(box)) {
      if (about(box) && textOf(box, 3200).length < 3000) { hit = true; break; }
    }
    if (!hit) continue;
    el.click();
    return { action: 'accepted', label };
  }
  return { action: sealed().length ? 'sealed' : 'none', label: '' };
})()`;

/**
 * Right before a shot: hides what must not be in the picture and reports what is still in the way.
 * `hidden` lists what was hidden, `consent` a consent dialog that is still visible, `cover` the largest
 * remaining layer.
 */
export const CLEAR = `(async () => {
${PAGE_LIB}
  const hidden = [];
  const pass = () => {
    for (const f of layers()) {
      if (!HIDDEN.includes(f.kind)) continue;
      f.el.style.setProperty('visibility', 'hidden', 'important');
      f.el.style.setProperty('opacity', '0', 'important');
      f.el.style.setProperty('pointer-events', 'none', 'important');
      hidden.push(brief(f));
    }
  };
  pass();
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)));
  pass();
  let consent = '';
  let share = 0, what = '';
  for (const f of layers()) {
    if (f.kind === 'consent') consent = f.layer.text.slice(0, 60) || f.layer.ident.slice(0, 60);
    if (f.kind !== 'modal' && f.kind !== 'other') continue;
    const s = styleOf(f.el);
    if (s.pointerEvents === 'none' && !solid(f.el)) continue;
    const part = (f.layer.w * f.layer.h) / (innerWidth * innerHeight);
    // A pinned full-window element without a dialog role is the page itself (a pinned hero, an app shell).
    if (part >= 0.9 && f.layer.role !== 'dialog' && f.layer.role !== 'alertdialog' && f.el.getAttribute('aria-modal') !== 'true' && f.el.tagName !== 'DIALOG') continue;
    if (part > share) { share = part; what = f.layer.text.slice(0, 60) || f.layer.ident.slice(0, 60) || f.layer.tag; }
  }
  // Last look: a consent button on screen that no layer explained.
  if (!consent) {
    for (const el of deep(document)) {
      if (!el.matches(BUTTONS)) continue;
      const label = (el.innerText || el.value || '').trim().replace(/\\s+/g, ' ');
      if (!/^(accept all|reject all|accept( all)? cookies|allow all( cookies)?|decline all|принять вс[её]|отклонить вс[её]|alle akzeptieren|tout accepter)$/i.test(label)) continue;
      const r = el.getBoundingClientRect();
      const off = offsetOf(el);
      if (r.width < 8 || r.height < 8 || r.bottom + off.y <= 0 || r.top + off.y >= innerHeight || !shownDeep(el)) continue;
      consent = 'button "' + label + '"';
      break;
    }
  }
  // A consent frame from another origin cannot be read: it is known by its address alone.
  for (const frame of document.querySelectorAll('iframe')) {
    if (!/consent|cookie|cmp|privacy|sp_message|trustarc|onetrust/i.test((frame.src || '') + ' ' + frame.id + ' ' + (frame.title || ''))) continue;
    const r = frame.getBoundingClientRect();
    if (r.width < 150 || r.height < 60 || r.bottom <= 0 || r.top >= innerHeight || !shownDeep(frame)) continue;
    let readable = false; try { readable = !!frame.contentDocument; } catch (e) {}
    if (!readable) { frame.style.setProperty('visibility', 'hidden', 'important'); hidden.push('consent: frame ' + (frame.id || frame.title || 'from another origin')); }
  }
  for (const el of sealed()) { el.style.setProperty('display', 'none', 'important'); hidden.push('consent: sealed ' + (el.id || el.tagName.toLowerCase())); }
  return { hidden: [...new Set(hidden)], consent, cover: { share: Math.round(share * 100) / 100, what } };
})()`;

export interface SnapshotRef {
  role?: string;
  name?: string;
}

const ACCEPT_NAME =
  /^(accept( all)?( cookies)?|allow( all)?( cookies)?|(i )?agree|got it!?|ok(ay)?|i understand|i accept|принять( вс[её])?|принимаю|согласен|хорошо|понятно|разрешить( вс[её])?|alle akzeptieren|akzeptieren|aceptar( todo)?|tout accepter|accepter|accetta( tutti)?)$/i;

/**
 * Reads the accessibility tree, which also sees into sealed (closed) shadow roots: is a consent dialog
 * on the page, and which button accepts it. `undefined` when there is none.
 */
export function consentInSnapshot(refs: Record<string, SnapshotRef>): { accept?: string; name: string } | undefined {
  const entries = Object.entries(refs);
  const about = entries.find(
    ([, r]) =>
      /^(region|dialog|alertdialog|heading|banner|group)$/.test(r.role ?? '') &&
      /cookie|consent|куки|privacy (?:preferences|settings|choices)/i.test(r.name ?? '') &&
      (r.name ?? '').length < 80,
  );
  if (!about) return undefined;
  const accept = entries.find(([, r]) => r.role === 'button' && ACCEPT_NAME.test((r.name ?? '').trim()));
  const choice = entries.some(
    ([, r]) =>
      r.role === 'button' && /^(reject|decline|deny|accept|allow|отклонить|принять)/i.test((r.name ?? '').trim()),
  );
  if (!accept && !choice) return undefined;
  return { accept: accept?.[0], name: about[1].name ?? '' };
}

/** Lists the layers without touching them: for diagnosis. */
export const LAYERS = `(() => {
${PAGE_LIB}
  return layers().map((f) => ({ kind: f.kind, ...f.layer }));
})()`;
