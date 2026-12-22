/** Small helpers for writing HTML as strings. */

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(value: string | number | undefined): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c] as string);
}

/** Escaped text where a line break stays a line break. */
export function text(value: string | undefined): string {
  return esc(value).replace(/\n/g, '<br>');
}

/** Joins parts, dropping empty ones. */
export function join(parts: (string | false | undefined | null)[], glue = ''): string {
  return parts.filter(Boolean).join(glue);
}

/** `style="..."` from custom properties and declarations; empty values are dropped. */
export function style(props: Record<string, string | number | undefined>): string {
  const body = Object.entries(props)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
  return body ? ` style="${esc(body)}"` : '';
}

/** Two digits: 1 becomes 01. */
export function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `12.01.2026` for Russian, `12 Jan 2026` for English. */
export function formatDate(iso: string, lang: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m) return iso;
  if (!d) return new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
  if (lang === 'ru') return `${pad(d)}.${pad(m)}.${y}`;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(y, m - 1, d),
  );
}

export function host(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}
