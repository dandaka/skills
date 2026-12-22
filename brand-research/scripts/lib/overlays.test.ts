import { expect, test } from 'bun:test';
import { consentInSnapshot, type Layer, layerKind } from './overlays.ts';

const layer = (over: Partial<Layer>): Layer => ({
  tag: 'div',
  ident: '',
  text: '',
  role: '',
  position: 'fixed',
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  vw: 1440,
  vh: 900,
  links: 0,
  buttons: [],
  ...over,
});

test('a consent dialog is known by its text and buttons, wherever it sits', () => {
  const dialog = layer({
    x: 160,
    y: 620,
    w: 1080,
    h: 250,
    text: 'cookies we use cookies and similar technologies',
    buttons: ['accept all', 'reject all'],
  });
  expect(layerKind(dialog)).toBe('consent');
  // Full-width bar at the top with a choice is still consent, not navigation.
  expect(layerKind(layer({ w: 1440, h: 90, text: 'this site uses cookies', buttons: ['ok'] }))).toBe('consent');
  // A frame of a consent tool that cannot be read.
  expect(layerKind(layer({ tag: 'iframe', ident: 'sp_message_iframe_123', x: 300, y: 200, w: 800, h: 500 }))).toBe(
    'consent',
  );
});

test('navigation stays in the picture', () => {
  expect(layerKind(layer({ w: 1440, h: 72, text: 'products pricing log in', links: 9 }))).toBe('nav');
  expect(
    layerKind(layer({ position: 'sticky', x: 60, y: 0, w: 1320, h: 64, text: 'products cookie policy', links: 14 })),
  ).toBe('nav');
  expect(layerKind(layer({ w: 220, h: 900, text: 'live basketball soccer' }))).toBe('nav');
});

test('chat, badge, toast and consent buttons are widgets', () => {
  expect(layerKind(layer({ ident: 'hubspot-messages-iframe-container', x: 1160, y: 560, w: 260, h: 320 }))).toBe(
    'chat',
  );
  expect(layerKind(layer({ ident: 'intercom-lightweight-app-launcher', x: 1360, y: 820, w: 60, h: 60 }))).toBe('chat');
  expect(layerKind(layer({ ident: 'grecaptcha-badge', x: 1370, y: 800, w: 70, h: 60 }))).toBe('badge');
  expect(layerKind(layer({ ident: 'cky-btn-revisit-wrapper', x: 16, y: 836, w: 48, h: 48 }))).toBe('consent-reopen');
  expect(
    layerKind(layer({ ident: 'x1', role: 'status', x: 20, y: 760, w: 380, h: 70, text: 'an engineer just got paid' })),
  ).toBe('toast');
  // No telling name at all: small and floating at the bottom is enough.
  expect(
    layerKind(layer({ ident: 'css-1x2y3z', x: 380, y: 790, w: 680, h: 70, text: 'industry report get the report' })),
  ).toBe('float');
  expect(layerKind(layer({ ident: 'a', x: 1380, y: 840, w: 44, h: 44 }))).toBe('float');
});

test('a large layer is reported, not hidden; page parts are left alone', () => {
  expect(
    layerKind(layer({ x: 320, y: 150, w: 800, h: 600, text: 'subscribe to our newsletter', buttons: ['subscribe'] })),
  ).toBe('modal');
  expect(layerKind(layer({ position: 'static', x: 100, y: 300, w: 400, h: 200, text: 'hello' }))).toBe('other');
});

test('the accessibility tree shows a consent dialog and its accepting button', () => {
  const refs = {
    e1: { role: 'link', name: 'Cookies' },
    e16: { role: 'region', name: 'cookie consent banner' },
    e58: { role: 'button', name: 'Accept all' },
    e59: { role: 'button', name: 'Reject all' },
  };
  expect(consentInSnapshot(refs)).toEqual({ accept: 'e58', name: 'cookie consent banner' });
  expect(
    consentInSnapshot({ e1: { role: 'link', name: 'Cookie policy' }, e2: { role: 'button', name: 'Accept' } }),
  ).toBeUndefined();
  expect(
    consentInSnapshot({ e1: { role: 'heading', name: 'Our cookies recipe' }, e2: { role: 'button', name: 'Buy' } }),
  ).toBeUndefined();
});
