/**
 * lib/i18n/index.ts — dictionary picker from the `lang` cookie (B45).
 */

import { cookies } from 'next/headers';
import { en, type Dict } from './en';
import { ms } from './ms';

export type Lang = 'en' | 'ms';

export async function getDict(): Promise<Dict> {
  const cookieStore = await cookies();
  const lang = cookieStore.get('lang')?.value;
  return lang === 'ms' ? ms : en;
}

export function dictFor(lang: Lang): Dict {
  return lang === 'ms' ? ms : en;
}

export { en, ms };
export type { Dict };
