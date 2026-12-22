import type { Lang } from './types.ts';

/** Every word the engine itself puts on the page. Content brings the rest. */
const en = {
  menu: 'Menu',
  close: 'Close',
  skip: 'Skip to content',
  copied: 'Copied',
  copyHex: 'Copy HEX',
  version: 'Version',
  evidence: 'Evidence',
  forBrand: 'For {brand}',
  character: 'Character',
  offLimits: 'Off-limits',
  briefSource: 'From the brief',
  direct: 'Direct',
  adjacent: 'Adjacent',
  far: 'Far',
  brands: ['brand', 'brands', 'brands'],
  antiReference: 'Must not resemble',
  targetZone: 'Target zone',
  status: { crowded: 'Crowded', taken: 'Taken', free: 'Free', neutral: 'Neutral', 'off-limits': 'Off-limits' },
  freeColours: 'Free to take',
  why: 'Why',
  risk: 'Risk',
  leftToSay: 'Left to say',
  ofBrands: '{n} of {total}',
  brand: 'Brand',
  typeface: 'Typeface',
  style: 'Style',
  whenWho: 'When and who',
  idea: 'Idea',
  takeaway: 'Takeaway',
  authorUnconfirmed: 'author not confirmed',
  basis: {
    capture: 'from capture',
    css: 'from CSS',
    source: 'from source',
    estimate: 'approximate',
    judgement: 'our judgement',
    unconfirmed: 'not confirmed',
  },
  promise: 'Promise',
  tone: 'Tone',
  imageStyle: 'Image style',
  device: 'Graphic device',
  take: 'Take',
  avoid: 'Avoid',
  sources: 'Sources',
  fullPage: 'Full page',
  ofTotal: '{n} of {total}',
  profile: 'Profile',
  whatWeTake: 'What we take',
  whatWeAvoid: 'What we avoid',
  feeds: 'Feeds direction',
  direction: 'Direction',
  recommended: 'Recommended',
  principle: 'Principle',
  whyWins: 'Why it wins',
  howToTest: 'How to test',
  palette: 'Palette',
  type: 'Type',
  probes: 'Style probes',
  options: 'Options',
  owner: 'Decides',
  method: 'Method',
  limits: 'Limits',
  links: 'Links',
  capturedOn: 'Sites captured on {date}',
  kinds: {
    site: 'Brand sites',
    press: 'Press',
    studio: 'Studios',
    registry: 'Registries',
    social: 'Social',
    other: 'Other',
  },
  disclaimer:
    'Names, marks and screenshots belong to their owners and are shown for analysis. Positions on maps are our judgement.',
  open: 'Open',
};

type Strings = typeof en;

const ru: Strings = {
  menu: 'Меню',
  close: 'Закрыть',
  skip: 'К содержанию',
  copied: 'Скопировано',
  copyHex: 'Скопировать HEX',
  version: 'Версия',
  evidence: 'Доказательство',
  forBrand: 'Для {brand}',
  character: 'Характер',
  offLimits: 'Нельзя',
  briefSource: 'Из брифа',
  direct: 'Прямые',
  adjacent: 'Соседние',
  far: 'Дальние',
  brands: ['бренд', 'бренда', 'брендов'],
  antiReference: 'Нельзя быть похожим',
  targetZone: 'Целевая зона',
  status: { crowded: 'Тесно', taken: 'Занят', free: 'Свободен', neutral: 'Нейтральные', 'off-limits': 'Нельзя' },
  freeColours: 'Свободные цвета',
  why: 'Почему',
  risk: 'Риск',
  leftToSay: 'Что ещё не сказано',
  ofBrands: '{n} из {total}',
  brand: 'Бренд',
  typeface: 'Шрифт',
  style: 'Стиль',
  whenWho: 'Когда и кто',
  idea: 'Идея',
  takeaway: 'Вывод',
  authorUnconfirmed: 'автор не подтверждён',
  basis: {
    capture: 'со скриншота',
    css: 'из CSS',
    source: 'из источника',
    estimate: 'приблизительно',
    judgement: 'наша оценка',
    unconfirmed: 'не подтверждено',
  },
  promise: 'Обещание',
  tone: 'Тон',
  imageStyle: 'Изображения',
  device: 'Графический приём',
  take: 'Берём',
  avoid: 'Избегаем',
  sources: 'Источники',
  fullPage: 'Вся страница',
  ofTotal: '{n} из {total}',
  profile: 'Профиль',
  whatWeTake: 'Что берём',
  whatWeAvoid: 'Чего избегаем',
  feeds: 'Под направление',
  direction: 'Направление',
  recommended: 'Рекомендуем',
  principle: 'Принцип',
  whyWins: 'Почему сработает',
  howToTest: 'Как проверить',
  palette: 'Палитра',
  type: 'Шрифты',
  probes: 'Пробы стиля',
  options: 'Варианты',
  owner: 'Решает',
  method: 'Метод',
  limits: 'Ограничения',
  links: 'Ссылки',
  capturedOn: 'Сайты сняты {date}',
  kinds: {
    site: 'Сайты брендов',
    press: 'Пресса',
    studio: 'Студии',
    registry: 'Реестры',
    social: 'Соцсети',
    other: 'Другое',
  },
  disclaimer:
    'Названия, знаки и скриншоты принадлежат их владельцам и показаны для анализа. Позиции на картах отражают нашу оценку.',
  open: 'Открыть',
};

export const STRINGS: Record<Lang, Strings> = { en, ru };

export function strings(lang: Lang): Strings {
  return STRINGS[lang];
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

/** `3 brands`, `3 бренда`, `5 брендов`. */
export function plural(n: number, forms: string[], lang: Lang): string {
  const [one, few, many] = forms as [string, string, string];
  if (lang === 'en') return `${n} ${n === 1 ? one : many}`;
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}
