'use strict';

/**
 * Маршруты витрины: /api/shop (версия 1.1)
 *
 *   GET    /api/shop/products      — товары витрины (доступно всем, в том числе гостю);
 *   GET    /api/shop/products/:id  — сведения об одном товаре;
 *   POST   /api/shop/orders        — оформить товар в пункт выдачи (только клиент);
 *   DELETE /api/shop/orders/:id    — отменить свой заказ, пока он «В пути».
 *
 * Параметры списка товаров, все необязательные:
 *   category — Электроника | Одежда и аксессуары | Дом и досуг (или all);
 *   search   — часть названия или описания;
 *   sort     — default | priceAsc | priceDesc | title.
 */

const express = require('express');

const shopService = require('../services/shopService');
const { requireAuth } = require('../middleware/authenticate');

const router = express.Router();

/**
 * GET /api/shop/products
 * Ответы: 200 { products, categories, total, shown, filters };
 *         400 — недопустимое значение параметра (код BAD_FILTER).
 */
router.get('/products', (req, res, next) => {
  try {
    const { products, categories, total, filters } = shopService.listProducts(req.query);
    res.status(200).json({
      success: true, products, categories, total, shown: products.length, filters,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/shop/products/:id
 * Ответы: 200 { product }; 400 — идентификатор не число; 404 — товара нет.
 */
router.get('/products/:id', (req, res, next) => {
  try {
    res.status(200).json({ success: true, product: shopService.getProduct(req.params.id) });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/shop/orders
 * Оформление заказа с витрины. Тело запроса: { "productId": 3 }.
 *
 * Ответы:
 *   201 — заказ создан со статусом «В пути»: { order, product, inTransit, limit };
 *   400 — товар не указан;
 *   401 — пользователь не вошёл в систему;
 *   403 — заказ оформляет не клиент (код CLIENTS_ONLY);
 *   404 — товар не найден (код PRODUCT_NOT_FOUND);
 *   409 — в пути уже 5 заказов с витрины (код ORDER_LIMIT).
 */
router.post('/orders', requireAuth(), (req, res, next) => {
  try {
    const result = shopService.placeOrder(req.body || {}, req.user);

    // Состояние заказов изменилось — ответ не кешируется
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      success: true,
      message: `Заказ оформлен: «${result.product.title}» едет в пункт выдачи. `
        + `Трек-номер ${result.order.trackNumber}.`,
      ...result,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/shop/orders/:id
 * Отмена своего заказа с витрины, пока он «В пути».
 * Ответы: 200 { order }; 404 — заказа нет или он чужой;
 *         409 — заказ уже принят, выдан или оформлен не на витрине.
 */
router.delete('/orders/:id', requireAuth(), (req, res, next) => {
  try {
    const order = shopService.cancelOrder(req.params.id, req.user);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ success: true, message: `Заказ ${order.trackNumber} отменён.`, order });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
