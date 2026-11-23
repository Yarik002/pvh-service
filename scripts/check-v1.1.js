'use strict';

/**
 * Проверка версии 1.1: витрина и путь заказа.
 *
 * Что добавлено после релиза 1.0:
 *   • витрина — клиент сам оформляет товар с доставкой в пункт выдачи;
 *   • путь заказа по шагам и отмена заказа, пока он в пути;
 *   • сводка на главной странице, список ожидаемых посылок на приёмке;
 *   • диаграммы на странице администратора.
 *
 * Сценарий проходит полный круг так, как его показывают на защите:
 * клиент оформляет товар на витрине → администратор принимает посылку →
 * система назначает ячейку → клиент видит номер ячейки → выдача.
 * Отдельно проверяется, что всё, что работало в версии 1.0, работает и дальше.
 *
 * Запуск:  node scripts/check-v1.1.js   (или npm run check)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('node:vm');

const TMP_DB = path.join(os.tmpdir(), `pvh-check-v11-${process.pid}.db`);
process.env.DB_FILE = TMP_DB;
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.LOGIN_LIMIT_MAX = process.env.LOGIN_LIMIT_MAX || '500';
process.env.MAIL_TRANSPORT = 'log';

const config = require('../src/config');
const logger = require('../src/utils/logger');
const { createApp } = require('../src/app');
const { getDb, closeDb } = require('../src/db/connection');
const { runMigrations, getAppliedMigrations } = require('../src/db/migrate');
const { hashPassword } = require('../src/utils/password');
const userRepository = require('../src/repositories/userRepository');
const orderService = require('../src/services/orderService');

const PORT = Number.parseInt(process.env.CHECK_PORT || '3132', 10);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Kp7#zR4!wq';
const results = [];

function check(name, passed, detail = '') {
  results.push({ name, passed, detail });
  console.log(`[${passed ? 'ПРОЙДЕНО' : 'ОШИБКА  '}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function section(title) {
  console.log(`\n--- ${title} ${'-'.repeat(Math.max(0, 70 - title.length))}`);
}

async function request(method, address, token, { body, accept = 'application/json' } = {}) {
  const headers = { Accept: accept };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${BASE}${address}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual',
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, text, body: json, headers: response.headers };
}

const page = (address, token) => request('GET', address, token, { accept: 'text/html' });
const login = async (email, password) => (await request('POST', '/api/auth/login', null, { body: { email, password } })).body;

/** Загружает браузерный сценарий без страницы и возвращает объект window. */
function loadScript(name) {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(config.rootDir, 'public', 'js', name), 'utf8'),
    { window, URLSearchParams });
  return window;
}

async function main() {
  console.log('='.repeat(78));
  console.log(`ПРОВЕРКА ВЕРСИИ v${config.version} — витрина и путь заказа`);
  console.log('='.repeat(78));

  getDb();
  runMigrations();

  section('1. Версия и база данных');
  check('Версия сборки 1.1.0', config.version === '1.1.0', config.version);
  check('Миграция 005_shop.sql применена',
    getAppliedMigrations().some((item) => item.name === '005_shop.sql'));
  check('На витрине 12 товаров в трёх разделах',
    getDb().prepare('SELECT COUNT(*) AS n FROM Products').get().n === 12
      && getDb().prepare('SELECT COUNT(DISTINCT category) AS n FROM Products').get().n === 3);
  check('В справочнике по-прежнему 20 ячеек хранения',
    getDb().prepare('SELECT COUNT(*) AS n FROM Storage_Cells').get().n === 20);

  const passwordHash = await hashPassword(PASSWORD);
  userRepository.create({
    name: 'Администратор ПВЗ', email: config.seed.adminEmail,
    passwordHash: await hashPassword('admin'), role: 'admin', isConfirmed: true,
  });
  userRepository.create({ name: 'Мария Клиентова', email: 'maria@mail.ru', passwordHash, role: 'client', isConfirmed: true });
  userRepository.create({ name: 'Олег Соседов', email: 'oleg@mail.ru', passwordHash, role: 'client', isConfirmed: true });

  const server = await new Promise((resolve, reject) => {
    const s = createApp().listen(PORT, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });

  try {
    const client = await login('maria@mail.ru', PASSWORD);
    const neighbour = await login('oleg@mail.ru', PASSWORD);
    const admin = await login('admin', 'admin');

    section('2. Витрина для гостя');
    const guestShop = await page('/shop');
    check('Страница «Витрина» открыта гостю', guestShop.status === 200 && guestShop.text.includes('data-role="guest"'));
    check('Гостю предлагается войти', guestShop.text.includes('Чтобы оформить заказ, войдите в систему'));
    const products = await request('GET', '/api/shop/products');
    check('Список товаров доступен без входа', products.status === 200 && products.body.products.length === 12);
    const filtered = await request('GET', `/api/shop/products?category=${encodeURIComponent('Электроника')}&sort=priceAsc`);
    const prices = filtered.body.products.map((product) => product.price);
    check('Фильтр по разделу и сортировка по цене',
      prices.length === 4 && prices.every((price, index) => index === 0 || price >= prices[index - 1]));
    const found = await request('GET', `/api/shop/products?search=${encodeURIComponent('ЗОНТ')}`);
    check('Поиск по названию без учёта регистра', found.body.products.length === 1 && found.body.products[0].title === 'Зонт');
    const firstProduct = products.body.products[0];
    check('Гость оформить заказ не может (401)',
      (await request('POST', '/api/shop/orders', null, { body: { productId: firstProduct.id } })).status === 401);
    let images = 0;
    for (const product of products.body.products) {
      if ((await request('GET', product.image, null, { accept: 'image/svg+xml' })).status === 200) images += 1;
    }
    check('У каждого товара есть рисунок', images === 12, `${images} из 12`);

    section('3. Клиент оформляет заказ');
    const placed = await request('POST', '/api/shop/orders', client.token, { body: { productId: firstProduct.id } });
    const order = placed.body?.order;
    check('Заказ оформлен со статусом «В пути» (201)', placed.status === 201 && order.status === 'В пути');
    check('Трек-номер выдан автоматически', /^SHOP-[2-9A-HJ-NP-Z]{8}$/.test(order.trackNumber), order.trackNumber);
    check('В заказе сохранены товар и дата оформления',
      order.product.id === firstProduct.id && Boolean(order.orderedAt) && order.description === firstProduct.title);
    const mineTransit = await request('GET', '/api/orders/my?status=transit', client.token);
    check('Заказ появился в «Моих заказах»', mineTransit.body.orders.some((item) => item.id === order.id));
    check('Администратор оформить заказ не может (403)',
      (await request('POST', '/api/shop/orders', admin.token, { body: { productId: firstProduct.id } })).body?.error?.code === 'CLIENTS_ONLY');
    check('Несуществующий товар — 404',
      (await request('POST', '/api/shop/orders', client.token, { body: { productId: 99999 } })).status === 404);

    section('4. Лимит и отмена');
    const extra = [];
    for (let index = 0; index < 4; index += 1) {
      extra.push((await request('POST', '/api/shop/orders', client.token, { body: { productId: products.body.products[index + 1].id } })).body.order);
    }
    const sixth = await request('POST', '/api/shop/orders', client.token, { body: { productId: firstProduct.id } });
    check('Шестой заказ в пути отклонён (409 ORDER_LIMIT)', sixth.status === 409 && sixth.body.error.code === 'ORDER_LIMIT');
    check('Чужой заказ отменить нельзя (404)',
      (await request('DELETE', `/api/shop/orders/${extra[0].id}`, neighbour.token)).status === 404);
    const cancelled = await request('DELETE', `/api/shop/orders/${extra[0].id}`, client.token);
    check('Клиент отменяет свой заказ, пока он в пути', cancelled.status === 200 && /отменён/.test(cancelled.body.message));
    for (const item of extra.slice(1)) await request('DELETE', `/api/shop/orders/${item.id}`, client.token);
    check('После отмены в пути остался один заказ',
      (await request('GET', '/api/orders/my?status=transit', client.token)).body.total === 1);

    section('5. Приёмка и путь заказа');
    const transit = await request('GET', '/api/orders?status=transit', admin.token);
    check('Администратор видит заказ с витрины в «Все заказы»',
      transit.body.orders.length === 1 && transit.body.orders[0].product.title === firstProduct.title);
    const received = await request('POST', '/api/orders', admin.token,
      { body: { trackNumber: order.trackNumber, clientEmail: 'maria@mail.ru' } });
    check('Приёмка переводит заказ в «Готов к выдаче», ячейка № 1',
      received.status === 201 && received.body.fromTransit === true && received.body.order.cell.cellNumber === 1);
    check('Товар и описание после приёмки сохранились',
      received.body.order.product.id === firstProduct.id && received.body.order.description === firstProduct.title);
    check('Клиенту отправлено письмо о поступлении', ['sent', 'logged'].includes(received.body.notification.status));
    check('Принятый заказ отменить нельзя (409)',
      (await request('DELETE', `/api/shop/orders/${order.id}`, client.token)).body?.error?.code === 'CANCEL_NOT_ALLOWED');

    const card = loadScript('orderCard.js').PVH_ORDER_CARD;
    const ready = (await request('GET', `/api/orders/${order.id}`, client.token)).body.order;
    const timeline = card.buildTimeline(ready);
    check('Путь заказа: «В пути» пройден, «Готов к выдаче» — текущий шаг',
      timeline.map((step) => step.state).join(',') === 'done,current,todo');
    check('В пути заказа указан номер ячейки', /ячейка № 1/.test(timeline[1].text));

    const clientHome = await page('/', client.token);
    check('Сводка клиента на главной: номер ячейки с заказом',
      clientHome.text.includes('Здравствуйте, Мария Клиентова') && clientHome.text.includes('№ 1')
        && clientHome.text.includes('dash__tile--accent'));

    section('6. Выдача и сводка администратора');
    const issued = await request('POST', `/api/orders/${order.id}/issue`, admin.token);
    check('Выдача: «Выдан», ячейка № 1 свободна', issued.status === 200 && issued.body.cell.status === 'Свободна');
    const done = card.buildTimeline(issued.body.order);
    check('Путь заказа пройден полностью', done.every((step) => step.state === 'done'));

    const overview = (await request('GET', '/api/admin/overview?tzOffset=180', admin.token)).body.overview;
    check('Сводка: заказ с витрины учтён', overview.orders.fromShop === 1 && overview.orders.issued === 1);
    const today = overview.activity[overview.activity.length - 1];
    check('Работа за неделю: 7 дней, сегодня принята и выдана 1 посылка',
      overview.activity.length === 7 && today.received === 1 && today.issued === 1);
    const charts = loadScript('charts.js').PVH_CHARTS;
    check('Диаграмма статусов: доли в сумме дают 100 %',
      charts.statusShares(overview.orders).reduce((sum, part) => sum + part.percent, 0) === 100);
    check('Клиенту сводка администратора недоступна (403)',
      (await request('GET', '/api/admin/overview', client.token)).status === 403);

    section('7. Страницы');
    const shopClient = await page('/shop', client.token);
    check('Витрина клиента: окно оформления заказа', shopClient.text.includes('id="shop-dialog"'));
    const shopAdmin = await page('/shop', admin.token);
    check('Витрина администратора: пояснение без оформления',
      shopAdmin.status === 200 && !shopAdmin.text.includes('id="shop-dialog"'));
    const orders = await page('/orders', client.token);
    check('«Мои заказы»: карточка с путём заказа',
      orders.text.includes('id="order-card-timeline"') && orders.text.includes('/js/orderCard.js'));
    const receive = await page('/receive', admin.token);
    check('Приёмка: список ожидаемых посылок', receive.text.includes('id="expected-list"'));
    const adminPage = await page('/admin', admin.token);
    check('Администрирование: диаграммы и таблица с теми же числами',
      adminPage.text.includes('id="chart-activity"') && adminPage.text.includes('id="activity-table"'));
    const guestHome = await page('/');
    const navigation = guestHome.text.slice(guestHome.text.indexOf('<nav'), guestHome.text.indexOf('</nav>'));
    check('Главная: раздел «Витрина» в меню и блок с товарами',
      navigation.includes('href="/shop"') && guestHome.text.includes('products--teaser'));
    const redirect = await page('/shop.html');
    check('Адрес /shop.html ведёт на /shop', redirect.status === 301 && redirect.headers.get('location') === '/shop');

    section('8. Возможности версии 1.0 работают по-прежнему');
    const expected = await request('POST', '/api/orders/expected', admin.token,
      { body: { trackNumber: 'RA110000001BY', clientEmail: 'oleg@mail.ru', description: 'Книга' } });
    check('Ожидаемый заказ администратора «В пути»', expected.status === 201 && expected.body.order.product === null);
    const manual = await request('POST', '/api/orders', admin.token,
      { body: { trackNumber: 'RA110000001BY', clientEmail: 'oleg@mail.ru', cellMode: 'manual', cellNumber: 7 } });
    check('Приёмка с ручным выбором ячейки № 7', manual.body?.order?.cell?.cellNumber === 7);
    check('Посылку не с витрины клиент отменить не может (409)',
      (await request('DELETE', `/api/shop/orders/${manual.body.order.id}`, neighbour.token)).status === 409
        && orderService.listMyOrders({}, { id: manual.body.order.client.id }).orders.length === 1);
    const injection = await request('GET', `/api/shop/products?sort=${encodeURIComponent('price; DROP TABLE Products')}`);
    check('Внедрение SQL через сортировку витрины отклонено',
      injection.status === 400 && getDb().prepare('SELECT COUNT(*) AS n FROM Products').get().n === 12);
    const health = await request('GET', '/health');
    check('Эндпоинт /health: сервер и база данных в порядке', health.body?.status === 'OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    closeDb();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${TMP_DB}${suffix}`, { force: true });
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${'-'.repeat(78)}`);
  console.log(`Всего проверок: ${results.length}, пройдено: ${results.length - failed.length}, ошибок: ${failed.length}`);
  if (failed.length === 0) {
    console.log(`РЕЗУЛЬТАТ: версия v${config.version} работает без ошибок — `
      + 'витрина, путь заказа и диаграммы проверены.');
    console.log('='.repeat(78));
    return 0;
  }
  console.log('РЕЗУЛЬТАТ: версия НЕ прошла проверку. Не пройденные проверки:');
  failed.forEach((r) => console.log(`  • ${r.name} (${r.detail})`));
  console.log('='.repeat(78));
  return 1;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    logger.error('Ошибка выполнения проверки:', error);
    closeDb();
    process.exit(1);
  });
