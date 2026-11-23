'use strict';

/**
 * Доступ к данным товаров витрины (таблица Products, версия 1.1).
 *
 * Цена хранится в копейках целым числом. В ответе она отдаётся дважды:
 * price — число копеек (для расчётов) и priceText — готовая строка
 * «89,00 BYN» (для вывода на странице).
 */

const { getDb } = require('../db/connection');

/** Разделы витрины в порядке показа. */
const CATEGORIES = ['Электроника', 'Одежда и аксессуары', 'Дом и досуг'];

/**
 * Цена словами: 8900 → «89,00 BYN».
 * @param {number} kopecks цена в копейках
 * @returns {string}
 */
function formatPrice(kopecks) {
  const value = Number(kopecks) || 0;
  const rubles = Math.floor(value / 100);
  const rest = String(value % 100).padStart(2, '0');
  return `${rubles},${rest} BYN`;
}

/** Приводит строку базы данных к удобному для клиента виду. */
function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    sku: row.sku,
    title: row.title,
    description: row.description,
    category: row.category,
    price: row.price,
    priceText: formatPrice(row.price),
    image: `/img/products/${row.image}.svg`,
  };
}

/** Находит товар, который показывается на витрине. */
function findById(id) {
  return mapRow(getDb()
    .prepare('SELECT * FROM Products WHERE id = ? AND is_active = 1')
    .get(id));
}

/**
 * Список товаров витрины.
 *
 * @param {{category?: string, search?: string, sort?: string}} [filters]
 *   category — только товары раздела;
 *   search   — часть названия или описания (регистр не учитывается);
 *   sort     — 'priceAsc' | 'priceDesc' | 'title'; по умолчанию — порядок витрины.
 * @returns {object[]}
 */
function findMany({ category, search, sort } = {}) {
  const conditions = ['is_active = 1'];
  const params = {};

  if (category) {
    conditions.push('category = @category');
    params.category = category;
  }
  if (search) {
    // Знаки % и _ в запросе ищутся как обычные символы
    conditions.push(`(lower_ru(title) LIKE @search ESCAPE '\\'
      OR lower_ru(description) LIKE @search ESCAPE '\\')`);
    params.search = `%${String(search).toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  }

  // Выражение сортировки берётся только из этой таблицы, а не из запроса
  const orderBy = {
    priceAsc: 'price ASC, id ASC',
    priceDesc: 'price DESC, id ASC',
    title: 'title COLLATE NOCASE ASC',
  }[sort] || 'id ASC';

  return getDb()
    .prepare(`SELECT * FROM Products WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy}`)
    .all(params)
    .map(mapRow);
}

/**
 * Количество товаров по разделам — для счётчиков на вкладках витрины.
 * @returns {{name: string, count: number}[]}
 */
function countByCategory() {
  const rows = getDb()
    .prepare('SELECT category, COUNT(*) AS n FROM Products WHERE is_active = 1 GROUP BY category')
    .all();
  const counts = Object.fromEntries(rows.map((row) => [row.category, row.n]));
  return CATEGORIES.map((name) => ({ name, count: counts[name] || 0 }));
}

/** Общее количество товаров на витрине. */
function count() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM Products WHERE is_active = 1').get().n;
}

module.exports = {
  findById,
  findMany,
  countByCategory,
  count,
  formatPrice,
  CATEGORIES,
};
