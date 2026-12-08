// Ссылки в элементах набора. Адрес мог прийти от сервера (из кабинета маркетплейса, из заметки), то есть это чужой текст:
// «javascript:…» или «data:…» в href выполнили бы чужой код по клику. Пропускаем только обычные адреса.

const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/** Адрес для href, если он безопасен: внутренний путь, якорь, http(s), mailto, tel. Иначе undefined (ссылка не будет нажиматься). */
export function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined
  const value = href.trim()
  // Относительные пути, якоря и строки запроса: схемы у них нет. Начало «//» — это уже чужой сайт без схемы, его проверяем как адрес.
  if (/^(?:\/(?!\/)|#|\?|\.{1,2}\/)/.test(value)) return value
  try {
    return SAFE_SCHEMES.has(new URL(value, window.location.origin).protocol) ? value : undefined
  } catch {
    return undefined
  }
}
