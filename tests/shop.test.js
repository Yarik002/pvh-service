'use strict';

/**
 * Тесты витрины (версия 1.1).
 *
 * Проверяется серверная часть: справочник товаров, оформление заказа
 * с витрины, ограничение числа заказов в пути, отмена заказа, полный путь
 * заказа от витрины до выдачи, а также API /api/shop и сводка администратора.
 *
 * Запуск:  node tests/shop.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.DB_FILE = ':memory:';
process.env.LOG_LEVEL = 'error';
process.env.MAIL_TRANSPORT = 'log';
process.env.LOGIN_LIMIT_MAX = '500';
process.env.RATE_LIMIT_MAX = '500';

const { getDb, closeDb } = require('../src/db/connection');
const { runMigrations } = require('../src/db/migrate');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/utils/password');
const userRepository = require('../src/repositories/userRepository');
const productRepository = require('../src/repositories/productRepository');
const orderRepository = require('../src/repositories/orderRepository');
const cellRepository = require('../src/repositories/cellRepository');
const orderService = require('../src/services/orderService');
const shopService = require('../src/services/shopService');
const { TRACK_NUMBER_PATTERN } = require('../src/validators/schemas');

const PASSWORD = 'Xk9#mQ2$vL7p';
const IMAGES_DIR = path.join(__dirname, '..', 'public', 'img', 'products');

/** Чистая база: 20 свободных ячеек, два клиента и администратор. */
async function prepare() {
  runMigrations();
  const db = getDb();
  db.exec('DELETE FROM Sessions; DELETE FROM Orders; DELETE FROM Users; DELETE FROM Storage_Cells;');
  const insert = db.prepare("INSERT INTO Storage_Cells (cell_number, status) VALUES (?, 'Свободна')");
  for (let number = 1; number <= 20; number += 1) insert.run(number);

  const passwordHash = await hashPassword(PASSWORD);
  const ivanov = userRepository.create({ name: 'Иванов Иван', email: 'ivanov@mail.ru', passwordHash, role: 'client', isConfirmed: true });
  const petrov = userRepository.create({ name: 'Петров Пётр', email: 'petrov@mail.ru', passwordHash, role: 'client', isConfirmed: true });
  const admin = userRepository.create({ name: 'Администратор', email: 'admin@mail.ru', passwordHash, role: 'admin', isConfirmed: true });
  return { ivanov, petrov, admin };
}

/** Поднимает сервер и выполняет сценарий с функциями входа и запроса. */
async function withServer(run) {
  const users = await prepare();
  const server = await new Promise((resolve) => {
    const s = createApp().listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const login = async (email) => {
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    return (await response.json()).token;
  };

  const call = async (method, address, { token, body } = {}) => {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${base}${address}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  try {
    await run({ login, call, users });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// ---------------------------------------------------------------------------
//  Справочник товаров
// ---------------------------------------------------------------------------

test('миграция создаёт витрину: 12 товаров, по четыре в каждом разделе', async () => {
  await prepare();

  assert.equal(productRepository.count(), 12);
  assert.deepEqual(productRepository.countByCategory(), [
    { name: 'Электроника', count: 4 },
    { name: 'Одежда и аксессуары', count: 4 },
    { name: 'Дом и досуг', count: 4 },
  ]);
});

test('у каждого товара есть название, цена и файл рисунка', async () => {
  await prepare();

  for (const product of productRepository.findMany()) {
    assert.ok(product.title.length >= 2, `название товара ${product.sku}`);
    assert.ok(Number.isInteger(product.price) && product.price > 0, `цена товара ${product.sku}`);
    assert.match(product.image, /^\/img\/products\/[a-z]+\.svg$/);
    assert.ok(fs.existsSync(path.join(IMAGES_DIR, path.basename(product.image))),
      `рисунок ${product.image} лежит в public/img/products`);
  }
});

test('цена хранится в копейках и выводится как «89,00 BYN»', () => {
  assert.equal(productRepository.formatPrice(8900), '89,00 BYN');
  assert.equal(productRepository.formatPrice(5990), '59,90 BYN');
  assert.equal(productRepository.formatPrice(105), '1,05 BYN');
  assert.equal(productRepository.formatPrice(0), '0,00 BYN');
});

test('список товаров: фильтр по разделу, поиск без учёта регистра, сортировка', async () => {
  await prepare();

  const electronics = shopService.listProducts({ category: 'электроника' });
  assert.equal(electronics.products.length, 4);
  assert.ok(electronics.products.every((product) => product.category === 'Электроника'));
  assert.equal(electronics.total, 12, 'общее число товаров не зависит от фильтра');

  const found = shopService.listProducts({ search: 'РЮКЗАК' }).products;
  assert.deepEqual(found.map((product) => product.title), ['Городской рюкзак']);

  const byDescription = shopService.listProducts({ search: 'хлопок' }).products;
  assert.deepEqual(byDescription.map((product) => product.title), ['Футболка']);

  const cheapFirst = shopService.listProducts({ sort: 'priceAsc' }).products.map((product) => product.price);
  assert.deepEqual(cheapFirst, [...cheapFirst].sort((a, b) => a - b));

  const expensiveFirst = shopService.listProducts({ sort: 'priceDesc' }).products.map((product) => product.price);
  assert.deepEqual(expensiveFirst, [...expensiveFirst].sort((a, b) => b - a));

  assert.equal(shopService.listProducts({ search: '100%' }).products.length, 0,
    'знак % ищется как обычный символ');
});

test('недопустимые параметры списка отклоняются с кодом BAD_FILTER', async () => {
  await prepare();

  assert.throws(() => shopService.listProducts({ category: 'Мебель' }), { status: 400, code: 'BAD_FILTER' });
  assert.throws(() => shopService.listProducts({ sort: 'price; DROP TABLE Products' }), { status: 400, code: 'BAD_FILTER' });
  assert.throws(() => shopService.listProducts({ search: 'а'.repeat(101) }), { status: 400, code: 'BAD_FILTER' });
  assert.equal(productRepository.count(), 12, 'таблица товаров на месте');
});

test('товар по идентификатору: найден, не найден, неверный идентификатор', async () => {
  await prepare();
  const first = productRepository.findMany()[0];

  assert.equal(shopService.getProduct(first.id).sku, first.sku);
  assert.throws(() => shopService.getProduct(99999), { status: 404, code: 'PRODUCT_NOT_FOUND' });
  assert.throws(() => shopService.getProduct('abc'), { status: 400 });
  assert.throws(() => shopService.getProduct(undefined), { status: 400 });
});

// ---------------------------------------------------------------------------
//  Оформление заказа
// ---------------------------------------------------------------------------

test('трек-номер витрины подходит под общее правило трек-номера', () => {
  const seen = new Set();
  for (let index = 0; index < 200; index += 1) {
    const track = shopService.generateTrackNumber();
    assert.match(track, /^SHOP-[2-9A-HJ-NP-Z]{8}$/, 'без похожих знаков 0, O, 1, I');
    assert.match(track, TRACK_NUMBER_PATTERN);
    seen.add(track);
  }
  assert.ok(seen.size > 190, 'трек-номера случайные');
});

test('заказ с витрины создаётся «В пути»: товар и дата оформления сохранены', async () => {
  const { ivanov } = await prepare();
  const product = productRepository.findMany()[0];

  const { order, inTransit, limit } = shopService.placeOrder({ productId: product.id }, ivanov);

  assert.equal(order.status, 'В пути');
  assert.equal(order.client.id, ivanov.id);
  assert.equal(order.description, product.title);
  assert.equal(order.cell, null, 'ячейка назначается при приёмке');
  assert.equal(order.receivedAt, null);
  assert.ok(order.orderedAt, 'дата оформления заполнена');
  assert.deepEqual(order.product, {
    id: product.id, title: product.title, image: product.image, price: product.price,
  });
  assert.equal(inTransit, 1);
  assert.equal(limit, shopService.MAX_ORDERS_IN_TRANSIT);
  assert.equal(cellRepository.countByStatus('Занята'), 0, 'ячейки не заняты');
});

test('заказ с витрины виден в «Моих заказах» только своему клиенту', async () => {
  const { ivanov, petrov } = await prepare();
  const { order } = shopService.placeOrder({ productId: productRepository.findMany()[2].id }, ivanov);

  const mine = orderService.listMyOrders({ status: 'transit' }, ivanov);
  assert.deepEqual(mine.orders.map((item) => item.trackNumber), [order.trackNumber]);
  assert.equal(mine.counts.inTransit, 1);
  assert.equal(orderService.listMyOrders({}, petrov).orders.length, 0);
});

test('администратор и гость оформить заказ не могут', async () => {
  const { admin } = await prepare();
  const productId = productRepository.findMany()[0].id;

  assert.throws(() => shopService.placeOrder({ productId }, admin), { status: 403, code: 'CLIENTS_ONLY' });
  assert.throws(() => shopService.placeOrder({ productId }, null), { status: 403, code: 'CLIENTS_ONLY' });
  assert.equal(orderRepository.count(), 0);
});

test('несуществующий товар и пустой запрос заказ не создают', async () => {
  const { ivanov } = await prepare();

  assert.throws(() => shopService.placeOrder({ productId: 99999 }, ivanov), { status: 404, code: 'PRODUCT_NOT_FOUND' });
  assert.throws(() => shopService.placeOrder({}, ivanov), { status: 400 });
  assert.equal(orderRepository.count(), 0);
});

test('в пути не больше 5 заказов с витрины; после отмены можно заказать снова', async () => {
  const { ivanov, petrov } = await prepare();
  const productId = productRepository.findMany()[0].id;

  const orders = [];
  for (let index = 0; index < shopService.MAX_ORDERS_IN_TRANSIT; index += 1) {
    orders.push(shopService.placeOrder({ productId }, ivanov).order);
  }
  assert.throws(() => shopService.placeOrder({ productId }, ivanov), { status: 409, code: 'ORDER_LIMIT' });
  assert.equal(orderRepository.countShopInTransitByUser(ivanov.id), 5);

  // Лимит считается для каждого клиента отдельно
  assert.equal(shopService.placeOrder({ productId }, petrov).inTransit, 1);

  shopService.cancelOrder(orders[0].id, ivanov);
  assert.equal(shopService.placeOrder({ productId }, ivanov).inTransit, 5);
});

test('ожидаемые заказы администратора в лимит витрины не входят', async () => {
  const { ivanov } = await prepare();
  for (let index = 1; index <= 6; index += 1) {
    orderService.createExpectedOrder({ trackNumber: `PVZ30000000${index}`, clientEmail: 'ivanov@mail.ru' });
  }

  assert.equal(orderRepository.countShopInTransitByUser(ivanov.id), 0);
  assert.equal(shopService.placeOrder({ productId: productRepository.findMany()[0].id }, ivanov).inTransit, 1);
});

// ---------------------------------------------------------------------------
//  Отмена заказа
// ---------------------------------------------------------------------------

test('клиент отменяет свой заказ с витрины, пока он в пути', async () => {
  const { ivanov } = await prepare();
  const { order } = shopService.placeOrder({ productId: productRepository.findMany()[0].id }, ivanov);

  const cancelled = shopService.cancelOrder(order.id, ivanov);

  assert.equal(cancelled.trackNumber, order.trackNumber);
  assert.equal(orderRepository.findById(order.id), null);
});

test('чужой заказ отменить нельзя: для клиента его «не существует»', async () => {
  const { ivanov, petrov } = await prepare();
  const { order } = shopService.placeOrder({ productId: productRepository.findMany()[0].id }, ivanov);

  assert.throws(() => shopService.cancelOrder(order.id, petrov), { status: 404 });
  assert.throws(() => shopService.cancelOrder(99999, ivanov), { status: 404 });
  assert.throws(() => shopService.cancelOrder('abc', ivanov), { status: 400 });
  assert.ok(orderRepository.findById(order.id), 'заказ остался');
});

test('нельзя отменить посылку не с витрины, принятый и выданный заказ', async () => {
  const { ivanov } = await prepare();

  const expected = orderService.createExpectedOrder({ trackNumber: 'PVZ300000010', clientEmail: 'ivanov@mail.ru' });
  assert.throws(() => shopService.cancelOrder(expected.id, ivanov), { status: 409, code: 'CANCEL_NOT_ALLOWED' });

  const { order } = shopService.placeOrder({ productId: productRepository.findMany()[0].id }, ivanov);
  await orderService.receiveOrder({ trackNumber: order.trackNumber, clientEmail: 'ivanov@mail.ru' });
  assert.throws(() => shopService.cancelOrder(order.id, ivanov), { status: 409, code: 'CANCEL_NOT_ALLOWED' });
  assert.equal(cellRepository.countByStatus('Занята'), 1, 'посылка осталась в ячейке');

  orderService.issueOrder(order.id);
  assert.throws(() => shopService.cancelOrder(order.id, ivanov), { status: 409, code: 'CANCEL_NOT_ALLOWED' });
});

// ---------------------------------------------------------------------------
//  Полный путь заказа
// ---------------------------------------------------------------------------

test('путь заказа: витрина → «В пути» → приёмка в ячейку → выдача', async () => {
  const { ivanov } = await prepare();
  const product = productRepository.findMany()[4];

  // 1. Клиент оформляет товар
  const { order } = shopService.placeOrder({ productId: product.id }, ivanov);
  assert.equal(order.status, 'В пути');

  // 2. Администратор принимает посылку с тем же трек-номером
  const received = await orderService.receiveOrder({
    trackNumber: order.trackNumber, clientEmail: 'ivanov@mail.ru',
  });
  assert.equal(received.fromTransit, true, 'принят ожидаемый заказ, а не создан новый');
  assert.equal(received.order.id, order.id);
  assert.equal(received.order.status, 'Готов к выдаче');
  assert.equal(received.order.cell.cellNumber, 1, 'первая свободная ячейка');
  assert.equal(received.order.description, product.title, 'описание сохранилось');
  assert.equal(received.order.product.id, product.id, 'товар сохранился');
  assert.equal(orderRepository.countShopInTransitByUser(ivanov.id), 0, 'принятый заказ лимит не занимает');

  // 3. Выдача освобождает ячейку
  const issued = orderService.issueOrder(order.id);
  assert.equal(issued.order.status, 'Выдан');
  assert.equal(issued.cell.status, 'Свободна');
  assert.equal(orderRepository.count(), 1, 'заказ один на всём пути');
});

test('заказ с витрины нельзя принять на другого клиента', async () => {
  const { ivanov } = await prepare();
  const { order } = shopService.placeOrder({ productId: productRepository.findMany()[0].id }, ivanov);

  await assert.rejects(
    orderService.receiveOrder({ trackNumber: order.trackNumber, clientEmail: 'petrov@mail.ru' }),
    { status: 409, code: 'TRACK_OTHER_CLIENT' },
  );
  assert.equal(cellRepository.countByStatus('Занята'), 0);
});

test('обычная посылка товара не имеет', async () => {
  await prepare();
  const { order } = await orderService.receiveOrder({ trackNumber: 'RA300000011BY', clientEmail: 'ivanov@mail.ru' });

  assert.equal(order.product, null);
  assert.equal(order.orderedAt, null);
  assert.equal(orderRepository.countFromShop(), 0);
});

// ---------------------------------------------------------------------------
//  Работа по дням (диаграмма администратора)
// ---------------------------------------------------------------------------

test('работа по дням: 7 дней подряд, сегодняшние посылки — в последнем', async () => {
  await prepare();
  const first = (await orderService.receiveOrder({ trackNumber: 'PVZ300000020', clientEmail: 'ivanov@mail.ru' })).order;
  await orderService.receiveOrder({ trackNumber: 'PVZ300000021', clientEmail: 'petrov@mail.ru' });
  orderService.issueOrder(first.id);

  const days = orderRepository.activityByDay({ days: 7 });

  assert.equal(days.length, 7);
  assert.ok(days.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.date)));
  assert.deepEqual([...days].sort((a, b) => a.date.localeCompare(b.date)), days, 'дни идут по порядку');
  assert.equal(new Set(days.map((day) => day.date)).size, 7, 'дни не повторяются');
  assert.deepEqual({ received: days[6].received, issued: days[6].issued }, { received: 2, issued: 1 });
  assert.ok(days.slice(0, 6).every((day) => day.received === 0 && day.issued === 0));
});

test('работа по дням: старые посылки в неделю не попадают, смещение пояса ограничено', async () => {
  await prepare();
  const { order } = await orderService.receiveOrder({ trackNumber: 'PVZ300000022', clientEmail: 'ivanov@mail.ru' });
  getDb().prepare("UPDATE Orders SET received_at = datetime('now', '-10 days') WHERE id = ?").run(order.id);

  const total = (days) => days.reduce((sum, day) => sum + day.received, 0);
  assert.equal(total(orderRepository.activityByDay({ days: 7 })), 0);

  // Недопустимое смещение не ломает запрос: значение приводится к диапазону
  for (const offsetMinutes of [180, -300, 999999, 'abc', undefined]) {
    assert.equal(orderRepository.activityByDay({ days: 7, offsetMinutes }).length, 7);
  }
});

// ---------------------------------------------------------------------------
//  API
// ---------------------------------------------------------------------------

test('API: товары витрины открыты гостю', async () => {
  await withServer(async ({ call }) => {
    const list = await call('GET', `/api/shop/products?category=${encodeURIComponent('Дом и досуг')}&sort=priceAsc`);

    assert.equal(list.status, 200);
    assert.equal(list.body.success, true);
    assert.equal(list.body.products.length, 4);
    assert.equal(list.body.shown, 4);
    assert.equal(list.body.total, 12);
    assert.equal(list.body.categories.length, 3);
    assert.match(list.body.products[0].priceText, /^\d+,\d{2} BYN$/);

    const one = await call('GET', `/api/shop/products/${list.body.products[0].id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.product.title, list.body.products[0].title);

    assert.equal((await call('GET', '/api/shop/products/99999')).status, 404);
    assert.equal((await call('GET', '/api/shop/products?sort=wrong')).body.error.code, 'BAD_FILTER');
  });
});

test('API: оформление заказа — гостю 401, администратору 403, клиенту 201', async () => {
  await withServer(async ({ login, call }) => {
    const productId = productRepository.findMany()[0].id;

    const guest = await call('POST', '/api/shop/orders', { body: { productId } });
    assert.equal(guest.status, 401);

    const admin = await call('POST', '/api/shop/orders', { token: await login('admin@mail.ru'), body: { productId } });
    assert.equal(admin.status, 403);
    assert.equal(admin.body.error.code, 'CLIENTS_ONLY');

    const client = await call('POST', '/api/shop/orders', { token: await login('ivanov@mail.ru'), body: { productId } });
    assert.equal(client.status, 201);
    assert.equal(client.body.order.status, 'В пути');
    assert.match(client.body.order.trackNumber, /^SHOP-/);
    assert.match(client.body.message, /Заказ оформлен/);
    assert.equal(client.body.inTransit, 1);
    assert.equal(client.body.limit, 5);
  });
});

test('API: шестой заказ — 409, отмена — 200, чужая отмена — 404', async () => {
  await withServer(async ({ login, call }) => {
    const productId = productRepository.findMany()[0].id;
    const ivanov = await login('ivanov@mail.ru');
    const petrov = await login('petrov@mail.ru');

    let last;
    for (let index = 0; index < 5; index += 1) {
      last = await call('POST', '/api/shop/orders', { token: ivanov, body: { productId } });
      assert.equal(last.status, 201);
    }
    const sixth = await call('POST', '/api/shop/orders', { token: ivanov, body: { productId } });
    assert.equal(sixth.status, 409);
    assert.equal(sixth.body.error.code, 'ORDER_LIMIT');

    const foreign = await call('DELETE', `/api/shop/orders/${last.body.order.id}`, { token: petrov });
    assert.equal(foreign.status, 404);
    assert.equal((await call('DELETE', `/api/shop/orders/${last.body.order.id}`)).status, 401);

    const cancelled = await call('DELETE', `/api/shop/orders/${last.body.order.id}`, { token: ivanov });
    assert.equal(cancelled.status, 200);
    assert.match(cancelled.body.message, /отменён/);
  });
});

test('API: заказ с витрины приходит администратору в «Все заказы» и принимается', async () => {
  await withServer(async ({ login, call }) => {
    const client = await login('ivanov@mail.ru');
    const admin = await login('admin@mail.ru');
    const productId = productRepository.findMany()[1].id;

    const placed = await call('POST', '/api/shop/orders', { token: client, body: { productId } });
    const track = placed.body.order.trackNumber;

    const transit = await call('GET', '/api/orders?status=transit', { token: admin });
    assert.deepEqual(transit.body.orders.map((order) => order.trackNumber), [track]);
    assert.equal(transit.body.orders[0].product.id, productId);

    const received = await call('POST', '/api/orders', {
      token: admin, body: { trackNumber: track, clientEmail: 'ivanov@mail.ru' },
    });
    assert.equal(received.status, 201);
    assert.equal(received.body.fromTransit, true);

    const mine = await call('GET', '/api/orders/my?status=ready', { token: client });
    assert.equal(mine.body.orders[0].trackNumber, track);
    assert.equal(mine.body.orders[0].cell.cellNumber, 1);
  });
});

test('API: сводка администратора считает заказы с витрины и работу за неделю', async () => {
  await withServer(async ({ login, call }) => {
    const client = await login('ivanov@mail.ru');
    const admin = await login('admin@mail.ru');
    await call('POST', '/api/shop/orders', { token: client, body: { productId: productRepository.findMany()[0].id } });
    await call('POST', '/api/orders', { token: admin, body: { trackNumber: 'PVZ300000030', clientEmail: 'ivanov@mail.ru' } });

    const { status, body } = await call('GET', '/api/admin/overview?tzOffset=180', { token: admin });

    assert.equal(status, 200);
    assert.equal(body.overview.orders.fromShop, 1);
    assert.equal(body.overview.orders.total, 2);
    assert.equal(body.overview.activity.length, 7);
    assert.equal(body.overview.activity.reduce((sum, day) => sum + day.received, 0), 1);

    // Клиенту сводка недоступна, неверное смещение пояса запрос не ломает
    assert.equal((await call('GET', '/api/admin/overview', { token: client })).status, 403);
    assert.equal((await call('GET', '/api/admin/overview?tzOffset=abc', { token: admin })).status, 200);
  });
});

test('справка API перечисляет адреса витрины', async () => {
  await withServer(async ({ call }) => {
    const { body } = await call('GET', '/api');

    for (const key of ['shopProducts', 'shopProduct', 'shopOrder', 'shopCancel']) {
      assert.ok(body.endpoints[key], `в справке есть ${key}`);
    }
    assert.ok(body.pages.shop);
  });
});

test.after(() => closeDb());
