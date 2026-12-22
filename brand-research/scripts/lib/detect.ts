/** Decides whether a loaded page is the real site, a bot wall, an error or a blank page. */

export interface PageFacts {
  /** HTTP status of the document, 0 when unknown. */
  status: number;
  title: string;
  /** Visible text of the body, the first few thousand characters. */
  text: string;
  /** Length of the whole visible text. */
  textLength: number;
  elements: number;
  images: number;
  /** A captcha or challenge frame is on the page. */
  challenge: boolean;
}

export type Verdict = { kind: 'ok' } | { kind: 'blocked' | 'blank' | 'error'; reason: string };

const WALL_TITLE =
  /just a moment|attention required|access denied|are you a robot|security check|verif(?:y|ying) (?:that )?you are (?:a )?human|pardon our interruption|ddos-guard|bot verification|request blocked|403 forbidden|human verification|доступ ограничен|доступ запрещ[её]н|проверка браузера|вы не робот|подтвердите, что вы не робот/i;

const WALL_TEXT =
  /checking your browser|enable javascript and cookies to continue|unusual traffic|verify you are human|complete the security check|press and hold|why have i been blocked|you have been blocked|automated (?:access|requests)|подозрительн\S+ (?:трафик|активност)|запросы,? похожие на автоматические|докажите, что вы не робот|я не робот/i;

export function classify(facts: PageFacts): Verdict {
  const text = facts.text.replace(/\s+/g, ' ').trim();
  const short = facts.textLength < 900;
  if (WALL_TITLE.test(facts.title))
    return { kind: 'blocked', reason: `bot wall or access page: "${facts.title.trim()}"` };
  if (short && WALL_TEXT.test(text)) return { kind: 'blocked', reason: `bot wall: "${text.slice(0, 80)}"` };
  if (short && facts.challenge) return { kind: 'blocked', reason: 'only a captcha challenge is shown' };
  if ([401, 403, 429, 503].includes(facts.status) && short) {
    return { kind: 'blocked', reason: `HTTP ${facts.status} with almost no content` };
  }
  if (facts.status >= 400) return { kind: 'error', reason: `HTTP ${facts.status}` };
  if (facts.textLength < 60 && facts.images < 2) {
    return { kind: 'blank', reason: `page is blank: ${facts.textLength} characters of text, ${facts.images} images` };
  }
  return { kind: 'ok' };
}

/** A screenshot with almost no variation is a blank or unloaded page. `deviation` is 0 to 1. */
export function isFlat(deviation: number, limit = 0.012): boolean {
  return deviation < limit;
}

/**
 * A media panel that shows (almost) one colour did not paint, or a film stands on a blank frame.
 * `dominant` is the share of the most common colour after reducing the crop to a few colours.
 */
export function isEmptyPanel(kind: string, deviation: number, dominant: number): boolean {
  if (isFlat(deviation, 0.006)) return true;
  // A still picture may be mostly one colour by design (a screenshot on white). A film or a canvas may not.
  return kind !== 'img' && dominant >= 0.86;
}
