'use strict';

/**
 * Витрина товаров (версия 1.1).
 *
 * Клиент выбирает товар и оформляет его с доставкой в пункт выдачи.
 * Заказ с витрины — это обычный заказ со статусом «В пути»: он появляется
 * в «Моих заказах», администратор принимает его при поступлении, система
 * назначает ячейку, клиент получает письмо и забирает посылку.
 *
 *   витрина ──оформление──▶ «В пути» ──приёмка──▶ «Готов к выдаче» ──выдача──▶ «Выдан»
 *
 * Правила:
 *   • оформлять заказы могут только клиенты (не администратор);
 *   • одновременно в пути может быть не больше 5 заказов с витрины —
 *     ячеек на складе 20, один клиент не должен занять их все;
 *   • отменить можно только свой заказ с витрины, пока он «В пути»:
 *     после приёмки посылка уже лежит в ячейке.
 *
 * Оплаты нет: проект учебный, показывается путь заказа, а не платежи.
 */

const crypto = require('crypto');

const logger = require('../utils/logger');
const AppError = require('../utils/AppError');
const { transaction } = require('../db/connection');
const productRepository = require('../repositories/productRepository');
const orderRepository = require('../repositories/orderRepository');

/** Сколько заказов с витрины может быть у клиента в пути одновременно. */
const MAX_ORDERS_IN_TRANSIT = 5;

/** Коды отказов витрины. */
const SHOP_ERRORS = {
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  CLIENTS_ONLY: 'CLIENTS_ONLY',
  ORDER_LIMIT: 'ORDER_LIMIT',
  CANCEL_NOT_ALLOWED: 'CANCEL_NOT_ALLOWED',
};

/** Допустимые значения сортировки витрины. */
const SORT_KEYS = ['default', 'priceAsc', 'priceDesc', 'title'];

/**
 * Буквы и цифры трек-номера. Похожие знаки (0 и O, 1 и I) исключены:
 * клиент называет трек-номер вслух, и перепутать их легко.
 */
const TRACK_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Создаёт трек-номер заказа с витрины: «SHOP-» и 8 случайных знаков,
 * например SHOP-7K2M9QXD. Формат подходит под общее правило трек-номера.
 * @returns {string}
 */
function generateTrackNumber() {
  let code = '';
  for (let index = 0; index < 8; index += 1) {
    code += TRACK_ALPHABET[crypto.randomInt(TRACK_ALPHABET.length)];
  }
  return `SHOP-${code}`;
}

/** Ошибка параметра списка: 400 с указанием параметра в details. */
function badFilter(field, message) {
  return new AppError(message, 400, 'BAD_FILTER', { [field]: { code: 'BAD_FILTER', message } });
}

/**
 * Проверяет идентификатор из адреса или тела запроса.
 * @throws {AppError} 400 — не целое положительное число
 */
function parseId(raw, label) {
  const text = String(raw ?? '').trim();
  const id = /^\d+$/.test(text) ? Number.parseInt(text, 10) : Number.NaN;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw AppError.badRequest(`${label} должен быть целым положительным числом`);
  }
  return id;
}

/**
 * Список товаров витрины с фильтром по разделу, поиском и сортировкой.
 *
 * @param {object} [query] параметры из строки запроса: category, search, sort
 * @returns {{products: object[], categories: object[], total: number, filters: object}}
 * @throws {AppError} 400 BAD_FILTER — недопустимое значение параметра
 */
function listProducts(query = {}) {
  const rawCategory = String(query.category ?? '').trim();
  let category = null;
  if (rawCategory !== '' && rawCategory.toLowerCase() !== 'all') {
    category = productRepository.CATEGORIES
      .find((name) => name.toLowerCase() === rawCategory.toLowerCase()) || null;
    if (!category) {
      throw badFilter('category', `Недопустимый раздел. Допустимые значения: ${productRepository.CATEGORIES.join(', ')}`);
    }
  }

  const search = String(query.search ?? query.q ?? '').trim();
  if ([...search].length > 100) {
    throw badFilter('search', 'Строка поиска должна содержать не более 100 символов');
  }

  const sort = String(query.sort ?? '').trim() || 'default';
  if (!SORT_KEYS.includes(sort)) {
    throw badFilter('sort', `Недопустимая сортировка. Допустимые значения: ${SORT_KEYS.join(', ')}`);
  }

  const products = productRepository.findMany({ category, search, sort });
  return {
    products,
    categories: productRepository.countByCategory(),
    total: productRepository.count(),
    filters: { category, search, sort },
  };
}

/**
 * Сведения об одном товаре.
 * @throws {AppError} 400 — идентификатор не число; 404 — товара нет
 */
function getProduct(rawId) {
  const product = productRepository.findById(parseId(rawId, 'Идентификатор товара'));
  if (!product) {
    throw new AppError('Товар не найден или снят с витрины', 404, SHOP_ERRORS.PRODUCT_NOT_FOUND);
  }
  return product;
}

/** Ошибка уникальности трек-номера от SQLite. */
function isTrackNumberConflict(error) {
  return error?.code === 'SQLITE_CONSTRAINT_UNIQUE' && /track_number/.test(error.message);
}

/**
 * Оформляет заказ с витрины: создаёт заказ «В пути» на имя клиента.
 *
 * Проверка лимита и создание заказа выполняются в одной транзакции,
 * поэтому двумя быстрыми нажатиями нельзя оформить шестой заказ.
 *
 * @param {{productId: *}} payload
 * @param {{id: number, role: string, email?: string}} user текущий пользователь
 * @returns {{order: object, product: object, inTransit: number, limit: number}}
 * @throws {AppError} 400 — нет товара в запросе; 403 CLIENTS_ONLY — не клиент;
 *                    404 PRODUCT_NOT_FOUND; 409 ORDER_LIMIT — уже 5 заказов в пути
 */
function placeOrder(payload = {}, user) {
  if (!user || user.role !== 'client') {
    throw new AppError('Оформлять заказы на витрине могут только клиенты пункта выдачи',
      403, SHOP_ERRORS.CLIENTS_ONLY);
  }

  const product = getProduct(payload.productId);

  const order = transaction(() => {
    const inTransit = orderRepository.countShopInTransitByUser(user.id);
    if (inTransit >= MAX_ORDERS_IN_TRANSIT) {
      throw new AppError(
        `У вас уже ${inTransit} заказов в пути. Дождитесь поступления или отмените один из них.`,
        409, SHOP_ERRORS.ORDER_LIMIT,
      );
    }

    // Случайный трек-номер может совпасть с существующим — тогда берётся новый
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return orderRepository.createInTransit({
          trackNumber: generateTrackNumber(),
          description: product.title,
          userId: user.id,
          productId: product.id,
        });
      } catch (error) {
        if (!isTrackNumberConflict(error)) throw error;
      }
    }
    throw AppError.unavailable('Не удалось подобрать трек-номер. Повторите попытку.');
  });

  logger.info(`Заказ с витрины ${order.trackNumber}: «${product.title}» для ${order.client.email}`);

  return {
    order,
    product,
    inTransit: orderRepository.countShopInTransitByUser(user.id),
    limit: MAX_ORDERS_IN_TRANSIT,
  };
}

/**
 * Отменяет заказ с витрины. Чужой заказ для клиента «не существует» (404),
 * чтобы по ответу нельзя было узнать, есть ли такой заказ.
 *
 * @param {*} rawId идентификатор заказа
 * @param {{id: number, role: string}} user текущий пользователь
 * @returns {object} отменённый заказ
 * @throws {AppError} 404 — заказа нет или он чужой;
 *                    409 CANCEL_NOT_ALLOWED — заказ не с витрины или уже принят
 */
function cancelOrder(rawId, user) {
  const id = parseId(rawId, 'Идентификатор заказа');

  return transaction(() => {
    const order = orderRepository.findById(id);
    if (!order || order.client.id !== user.id) {
      throw AppError.notFound(`Заказ с идентификатором ${id} не найден`);
    }
    if (!order.product) {
      throw new AppError('Отменить можно только заказ, оформленный на витрине',
        409, SHOP_ERRORS.CANCEL_NOT_ALLOWED);
    }
    if (order.status !== 'В пути') {
      throw new AppError(
        order.status === 'Выдан'
          ? `Заказ ${order.trackNumber} уже выдан — отменить его нельзя`
          : `Заказ ${order.trackNumber} уже поступил в пункт выдачи — заберите его из ячейки № ${order.cell?.cellNumber}`,
        409, SHOP_ERRORS.CANCEL_NOT_ALLOWED,
      );
    }

    orderRepository.remove(id);
    logger.info(`Клиент ${order.client.email} отменил заказ с витрины ${order.trackNumber}`);
    return order;
  });
}

module.exports = {
  listProducts,
  getProduct,
  placeOrder,
  cancelOrder,
  generateTrackNumber,
  MAX_ORDERS_IN_TRANSIT,
  SHOP_ERRORS,
  SORT_KEYS,
  TRACK_ALPHABET,
};
