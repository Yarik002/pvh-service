'use strict';

/**
 * Значки интерфейса (версия 1.1).
 *
 * Значки нарисованы линиями в одном стиле и вставляются в разметку
 * как встроенный SVG: цвет берётся из цвета текста (currentColor),
 * поэтому значок сам перекрашивается в тёмной теме.
 *
 * Значки декоративные: рядом всегда есть подпись, поэтому программам
 * чтения с экрана они не озвучиваются (aria-hidden).
 */

/** Содержимое значков: только линии внутри поля 24×24. */
const PATHS = {
  // Коробка — посылка
  box: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9M7.7 5.3l8.6 4.5"/>',
  // Стеллаж с ячейками
  shelf: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 12h17M12 3.5v17M7 8h1.5M15.5 8H17M7 16.5h1.5M15.5 16.5H17"/>',
  // Передача посылки из рук в руки
  handover: '<path d="M3 13.5 6.5 10l3.2 1.2 3-2.7h4.8L21 12"/><path d="M3 18.5h3.5l5 2 9.5-4.2c.9-.5.6-2-.6-2.1l-5.4.3"/><path d="m9.5 16 3 .8c1.1.2 1.6-1.3.6-1.8L9.7 13.6"/>',
  // Сумка — витрина
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  // Грузовик — заказ в пути
  truck: '<path d="M2.5 6.5h11v10h-11zM13.5 10h4l3 3v3.5h-7z"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  // Галочка
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  // Письмо
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6.5L20.5 7"/>',
  // Человек — профиль, клиент
  user: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c.7-4 3.6-6 7.5-6s6.8 2 7.5 6"/>',
  // Столбики — сводка
  chart: '<path d="M4 20.5V11M10 20.5V4M16 20.5v-7M21.5 20.5h-19"/>',
  // Список — заказы
  list: '<path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11"/><circle cx="4.5" cy="6.5" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="17.5" r="1"/>',
  // Стрелка вправо
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  // Часы — ожидание
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  // Сканер трек-номера — приёмка
  scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M8 9v6M11 9v6M14 9v6M17 9v6"/>',
  // Замок — защита данных
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
};

/**
 * Возвращает разметку значка.
 *
 * @param {keyof typeof PATHS} name название значка
 * @param {{size?: number, className?: string}} [options]
 * @returns {string} встроенный SVG либо пустая строка, если значка нет
 */
function icon(name, { size = 24, className = 'icon' } = {}) {
  const paths = PATHS[name];
  if (!paths) return '';
  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" `
    + 'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" '
    + `aria-hidden="true" focusable="false">${paths}</svg>`;
}

module.exports = { icon, ICON_NAMES: Object.keys(PATHS) };
