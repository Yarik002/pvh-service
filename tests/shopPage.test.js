'use strict';

/**
 * Тесты страниц и сценариев версии 1.1.
 *
 * Проверяются: страница «Витрина» для гостя, клиента и администратора,
 * меню, главная страница со сводкой, карточка заказа с путём по шагам,
 * список ожидаемых посылок на приёмке и диаграммы администратора.
 *
 * Функции браузерных сценариев, не обращающиеся к странице, загружаются
 * в отдельном контексте и проверяются как обычные функции.
 *
 * Запуск:  node tests/shopPage.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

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
const orderService = require('../src/services/orderService');
const shopService = require('../src/services/shopService');
const layout = require('../src/views/layout');
const { renderShopContent } = require('../src/views/shopPage');
const { renderOrdersContent } = require('../src/views/ordersPage');
const { renderHomeContent } = require('../src/views/homePage');
const { renderAdminContent } = require('../src/views/adminPage');
const { renderReceiveContent } = require('../src/views/receivePage');
const { icon, ICON_NAMES } = require('../src/views/icons');

const PASSWORD = 'Xk9#mQ2$vL7p';
const PUBLIC = path.join(__dirname, '..', 'public');
const read = (...parts) => fs.readFileSync(path.join(PUBLIC, ...parts), 'utf8');

const SHOP_JS = read('js', 'shop.js');
const CARD_JS = read('js', 'orderCard.js');
const CHARTS_JS = read('js', 'charts.js');
const ORDERS_JS = read('js', 'orders.js');
const ACTIONS_JS = read('js', 'orderActions.js');
const RECEIVE_JS = read('js', 'receive.js');
const ADMIN_JS = read('js', 'admin.js');
const API_JS = read('js', 'api.js');
const MAIN_CSS = read('css', 'main.css');

/** Загружает браузерный сценарий без страницы и возвращает объект window. */
function loadScript(source) {
  const window = {};
  vm.runInNewContext(source, { window, URLSearchParams });
  return window;
}

/** Сравнение значений, созданных в другом контексте (у них свои прототипы). */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Поднимает сервер с двумя клиентами и администратором. */
async function withServer(run) {
  runMigrations();
  const db = getDb();
  db.exec('DELETE FROM Sessions; DELETE FROM Orders; DELETE FROM Users; DELETE FROM Storage_Cells;');
  const insert = db.prepare("INSERT INTO Storage_Cells (cell_number, status) VALUES (?, 'Свободна')");
  for (let number = 1; number <= 20; number += 1) insert.run(number);

  const passwordHash = await hashPassword(PASSWORD);
  const ivanov = userRepository.create({ name: 'Иванов Иван', email: 'ivanov@mail.ru', passwordHash, role: 'client', isConfirmed: true });
  userRepository.create({ name: 'Администратор', email: 'admin@mail.ru', passwordHash, role: 'admin', isConfirmed: true });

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

  const get = async (address, token) => {
    const headers = { Accept: 'text/html' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${base}${address}`, { headers, redirect: 'manual' });
    return { status: response.status, text: await response.text(), location: response.headers.get('location') };
  };

  try {
    await run({ login, get, ivanov });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// ---------------------------------------------------------------------------
//  Страница «Витрина»: разметка
// ---------------------------------------------------------------------------

test('витрина: панель разделов, поиск, сортировка и сетка товаров', () => {
  const html = renderShopContent({ isAuthenticated: false });

  assert.ok(html.includes('<h1>Товары с доставкой в пункт выдачи</h1>'));
  assert.ok(html.includes('id="shop-grid"'));
  assert.ok(html.includes('data-category="all"'));
  for (const name of productRepository.CATEGORIES) {
    assert.ok(html.includes(`data-category="${name}"`), `вкладка раздела «${name}»`);
  }
  assert.ok(html.includes('id="shop-search"') && html.includes('maxlength="100"'));
  assert.ok(html.includes('id="shop-empty"'), 'сообщение для пустого списка');
});

test('витрина: варианты сортировки на странице допустимы для API', () => {
  const html = renderShopContent({ isAuthenticated: false });
  const options = [...html.matchAll(/<option value="(\w+)"/g)].map((match) => match[1]);

  assert.ok(options.length >= 4);
  for (const key of options) assert.ok(shopService.SORT_KEYS.includes(key), `сортировка ${key} есть в API`);
});

test('витрина для гостя: приглашение войти, окна оформления нет', () => {
  const html = renderShopContent({ isAuthenticated: false });

  assert.ok(html.includes('data-role="guest"'));
  assert.ok(html.includes('Чтобы оформить заказ, войдите в систему'));
  assert.ok(html.includes('href="/login?next=%2Fshop"'), 'после входа гость вернётся на витрину');
  assert.ok(!html.includes('id="shop-dialog"'));
});

test('витрина для клиента: окно оформления и счётчик заказов в пути', () => {
  const html = renderShopContent({ isAuthenticated: true, user: { role: 'client', name: 'Иванов' } });

  assert.ok(html.includes('data-role="client"'));
  assert.ok(html.includes('id="shop-dialog"'));
  assert.ok(html.includes('id="shop-dialog-confirm"') && html.includes('id="shop-done-track"'));
  assert.ok(html.includes('id="shop-transit"'));
  assert.ok(/id="shop-dialog-cancel"[^>]*autofocus/.test(html), 'фокус на безопасной кнопке «Отмена»');
  assert.ok(!html.includes('Чтобы оформить заказ, войдите'));
});

test('витрина для администратора: пояснение вместо оформления', () => {
  const html = renderShopContent({ isAuthenticated: true, user: { role: 'admin', name: 'Админ' } });

  assert.ok(html.includes('data-role="admin"'));
  assert.ok(html.includes('Вы вошли как администратор'));
  assert.ok(html.includes('href="/orders?status=transit"'));
  assert.ok(!html.includes('id="shop-dialog"'));
});

// ---------------------------------------------------------------------------
//  Меню и значки
// ---------------------------------------------------------------------------

test('меню: «Витрина» есть у гостя и клиента, у администратора — нет', () => {
  const page = (user) => layout.renderPage({
    title: 'Проверка', content: '', isAuthenticated: Boolean(user), user,
  });
  const navOf = (html) => html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));

  assert.ok(navOf(page(null)).includes('href="/shop"'));
  assert.ok(navOf(page({ name: 'Иванов', email: 'i@mail.ru', role: 'client' })).includes('href="/shop"'));
  assert.ok(!navOf(page({ name: 'Админ', email: 'a@mail.ru', role: 'admin' })).includes('href="/shop"'));
  assert.ok(layout.isActive('/shop', '/shop'));
});

test('значки: встроенный SVG берёт цвет текста и скрыт от программ чтения', () => {
  assert.ok(ICON_NAMES.length >= 10);
  for (const name of ICON_NAMES) {
    const svg = icon(name);
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), `значок ${name}`);
    assert.ok(svg.includes('stroke="currentColor"') && svg.includes('aria-hidden="true"'));
  }
  assert.equal(icon('нет-такого'), '');
  assert.ok(icon('box', { size: 16 }).includes('width="16"'));
});

// ---------------------------------------------------------------------------
//  Сценарий витрины
// ---------------------------------------------------------------------------

test('сценарий витрины: условия показа читаются из адреса и пишутся в него', () => {
  const shop = loadScript(SHOP_JS).PVH_SHOP;

  assert.deepEqual(plain(shop.readState('')), { category: 'all', search: '', sort: 'default' });
  assert.deepEqual(plain(shop.readState('?category=Электроника&search=часы&sort=priceAsc')),
    { category: 'Электроника', search: 'часы', sort: 'priceAsc' });
  assert.equal(shop.readState('?sort=wrong').sort, 'default', 'неизвестная сортировка не принимается');
  assert.equal(shop.readState(`?search=${'а'.repeat(150)}`).search.length, 100);

  assert.equal(shop.buildQuery({ category: 'all', search: '', sort: 'default' }), '',
    'значения по умолчанию в адрес не попадают');
  const query = new URLSearchParams(shop.buildQuery({ category: 'Дом и досуг', search: 'лампа', sort: 'title' }));
  assert.equal(query.get('category'), 'Дом и досуг');
  assert.equal(query.get('search'), 'лампа');
  assert.equal(query.get('sort'), 'title');

  assert.equal(shop.summaryText(4, 12), 'Показано товаров: 4 из 12.');
  assert.equal(shop.summaryText(0, 12), '');
});

test('сценарий витрины: сортировки совпадают с серверными', () => {
  const shop = loadScript(SHOP_JS).PVH_SHOP;
  assert.deepEqual(plain(shop.SORT_KEYS), shopService.SORT_KEYS);
});

test('сценарий витрины обращается к API и не использует innerHTML', () => {
  assert.ok(API_JS.includes("request('GET', '/shop/products'"), 'метод shopProducts');
  assert.ok(API_JS.includes("request('POST', '/shop/orders'"), 'метод placeShopOrder');
  assert.ok(API_JS.includes("request('DELETE', '/shop/orders/'"), 'метод cancelShopOrder');
  assert.ok(SHOP_JS.includes('API.shopProducts(buildQuery(state))'));
  assert.ok(SHOP_JS.includes('API.placeShopOrder(current.id)'));
  assert.ok(SHOP_JS.includes('history.replaceState'), 'условия показа сохраняются в адресе');
  assert.ok(SHOP_JS.includes('current !== requestId'), 'устаревший ответ не показывается');

  for (const [name, source] of [['shop.js', SHOP_JS], ['orderCard.js', CARD_JS], ['charts.js', CHARTS_JS]]) {
    assert.ok(!/innerHTML\s*=/.test(source), `${name}: данные выводятся через textContent`);
  }
});

// ---------------------------------------------------------------------------
//  Карточка заказа: путь по шагам
// ---------------------------------------------------------------------------

const card = () => loadScript(CARD_JS).PVH_ORDER_CARD;
const states = (order) => plain(card().buildTimeline(order)).map((step) => step.state);

test('путь заказа: три шага в порядке жизненного цикла', () => {
  const steps = plain(card().buildTimeline({ status: 'В пути' }));

  assert.deepEqual(steps.map((step) => step.title), orderService.ORDER_STATUSES);
  assert.deepEqual(plain(card().STATUSES), orderService.ORDER_STATUSES, 'статусы совпадают с серверными');
});

test('путь заказа: состояние шагов зависит от статуса', () => {
  assert.deepEqual(states({ status: 'В пути' }), ['current', 'todo', 'todo']);
  assert.deepEqual(states({ status: 'Готов к выдаче', cell: { cellNumber: 7 } }), ['done', 'current', 'todo']);
  assert.deepEqual(states({ status: 'Выдан' }), ['done', 'done', 'done']);
  assert.deepEqual(states({ status: 'Неизвестный' }), ['current', 'todo', 'todo']);
});

test('путь заказа: в пояснениях — витрина, номер ячейки и даты', () => {
  const fromShop = plain(card().buildTimeline({
    status: 'В пути', product: { id: 1 }, orderedAt: '2026-11-16T09:00:00.000Z',
  }));
  assert.match(fromShop[0].text, /Оформлен на витрине/);
  assert.match(fromShop[0].text, /2026/);

  const ready = plain(card().buildTimeline({
    status: 'Готов к выдаче', receivedAt: '2026-11-16T10:00:00.000Z', cell: { cellNumber: 7 },
  }));
  assert.match(ready[1].text, /ячейка № 7/);
  assert.match(ready[2].text, /трек-номер/);

  const issued = plain(card().buildTimeline({
    status: 'Выдан', receivedAt: '2026-11-16T10:00:00.000Z', issuedAt: '2026-11-16T12:00:00.000Z', cell: { cellNumber: 7 },
  }));
  assert.match(issued[2].text, /^Выдан /);
});

test('отменить можно только заказ с витрины, пока он в пути', () => {
  const { canCancel } = card();

  assert.equal(canCancel({ status: 'В пути', product: { id: 1 } }), true);
  assert.equal(canCancel({ status: 'В пути', product: null }), false, 'посылка не с витрины');
  assert.equal(canCancel({ status: 'Готов к выдаче', product: { id: 1 } }), false);
  assert.equal(canCancel({ status: 'Выдан', product: { id: 1 } }), false);
  assert.equal(canCancel(null), false);
});

test('ссылка на приёмку передаёт трек-номер и получателя', () => {
  const url = card().receiveUrl({ trackNumber: 'SHOP-7K2M9QXD', client: { email: 'ivanov+1@mail.ru' } });
  const params = new URLSearchParams(url.split('?')[1]);

  assert.ok(url.startsWith('/receive?'));
  assert.equal(params.get('track'), 'SHOP-7K2M9QXD');
  assert.equal(params.get('client'), 'ivanov+1@mail.ru', 'знак + в адресе не теряется');
  assert.equal(card().formatPrice(8900), productRepository.formatPrice(8900), 'цена как на сервере');
});

test('страница заказов: карточка заказа есть у клиента и администратора', () => {
  const client = renderOrdersContent({ isAdmin: false });
  const admin = renderOrdersContent({ isAdmin: true });

  for (const html of [client, admin]) {
    assert.ok(html.includes('id="order-card"') && html.includes('id="order-card-timeline"'));
  }
  assert.ok(client.includes('id="order-card-cancel"'), 'клиент может отменить заказ');
  assert.ok(!client.includes('id="order-card-receive"'));
  assert.ok(admin.includes('id="order-card-receive"'), 'администратор переходит к приёмке');
  assert.ok(!admin.includes('id="order-card-cancel"'));
  assert.ok(client.includes('href="/shop"'), 'из «Моих заказов» есть переход на витрину');
});

test('таблица заказов: трек-номер открывает карточку, у статуса — полоска пути', () => {
  assert.ok(ORDERS_JS.includes("setAttribute('data-open-order'"));
  assert.ok(ORDERS_JS.includes('status__path'));
  assert.ok(ORDERS_JS.includes('order.product.image'), 'у заказа с витрины — рисунок товара');
  assert.ok(CARD_JS.includes("closest('[data-open-order]')"));
  assert.ok(CARD_JS.includes('cancelShopOrder'));
  assert.ok(ACTIONS_JS.includes("'/receive?track='"), 'кнопка «Принять» у заказа в пути');
});

// ---------------------------------------------------------------------------
//  Приёмка: ожидаемые посылки
// ---------------------------------------------------------------------------

test('приёмка: список ожидаемых посылок и подстановка из адреса', () => {
  const html = renderReceiveContent();

  assert.ok(html.includes('id="expected-list"') && html.includes('id="expected-count"'));
  assert.ok(RECEIVE_JS.includes("API.allOrders('status=transit"), 'загружаются заказы «В пути»');
  assert.ok(RECEIVE_JS.includes("params.get('track')") && RECEIVE_JS.includes("params.get('client')"));
  assert.ok(RECEIVE_JS.includes('loadExpected();'), 'список обновляется после приёмки');
});

// ---------------------------------------------------------------------------
//  Диаграммы администратора
// ---------------------------------------------------------------------------

const charts = () => loadScript(CHARTS_JS).PVH_CHARTS;

test('диаграммы: подпись дня — день недели и дата', () => {
  assert.deepEqual(plain(charts().dayLabel('2026-11-16')), { weekday: 'пн', date: '16.11' });
  assert.deepEqual(plain(charts().dayLabel('2026-01-04')), { weekday: 'вс', date: '04.01' });
  assert.deepEqual(plain(charts().dayLabel('не дата')), { weekday: '', date: '' });
});

test('диаграммы: высота столбика считается от наибольшего значения', () => {
  const { maxValue, barPercent } = charts();
  const week = [{ received: 2, issued: 1 }, { received: 8, issued: 4 }, { received: 0, issued: 0 }];

  assert.equal(maxValue(week), 8);
  assert.equal(maxValue([]), 1, 'пустая неделя не приводит к делению на ноль');
  assert.equal(barPercent(8, 8), 100);
  assert.equal(barPercent(4, 8), 50);
  assert.equal(barPercent(0, 8), 0, 'нулевого столбика нет');
  assert.equal(barPercent(1, 100), 4, 'малое значение всё равно видно');
});

test('диаграммы: доли заказов по статусам и заполненность склада', () => {
  const { statusShares, occupancyPercent } = charts();
  const shares = plain(statusShares({ inTransit: 1, readyForPickup: 1, issued: 2 }));

  assert.deepEqual(shares.map((part) => part.key), ['transit', 'ready', 'issued']);
  assert.deepEqual(shares.map((part) => part.percent), [25, 25, 50]);
  assert.deepEqual(plain(statusShares({})).map((part) => part.percent), [0, 0, 0], 'заказов нет');

  assert.equal(occupancyPercent({ total: 20, busy: 3 }), 15);
  assert.equal(occupancyPercent({ total: 0, busy: 0 }), 0);
});

test('страница администратора: диаграммы, обозначения и таблица с теми же числами', () => {
  const html = renderAdminContent();

  for (const id of ['chart-occupancy', 'chart-meter-bar', 'chart-status', 'chart-activity',
    'activity-table', 'orders-shop']) {
    assert.ok(html.includes(`id="${id}"`), `элемент ${id}`);
  }
  assert.ok(html.includes('Показать таблицей'), 'данные доступны не только цветом');
  assert.ok(html.includes('принято') && html.includes('выдано'), 'обозначения диаграммы подписаны');
  assert.ok(ADMIN_JS.includes('charts.renderActivity'));
  assert.ok(API_JS.includes('/admin/overview?tzOffset='), 'передаётся смещение часового пояса');
});

test('цвета диаграмм заданы для светлой и тёмной темы', () => {
  for (const name of ['--chart-transit', '--chart-ready', '--chart-issued']) {
    const count = MAIN_CSS.split(`${name}:`).length - 1;
    assert.equal(count, 3, `${name}: светлая тема, тёмная тема и настройка системы`);
  }
});

test('стили новых блоков описаны, анимации отключаются по настройке системы', () => {
  for (const selector of ['.product {', '.products {', '.dash {', '.timeline {', '.columns {',
    '.segbar {', '.expected {', '.status__path', '.flow {']) {
    assert.ok(MAIN_CSS.includes(selector), `стиль ${selector}`);
  }
  assert.ok(MAIN_CSS.split('prefers-reduced-motion: reduce').length - 1 >= 3);
});

// ---------------------------------------------------------------------------
//  Главная страница
// ---------------------------------------------------------------------------

test('главная: сводка клиента показывает его заказы и номера ячеек', () => {
  const html = renderHomeContent({
    isAuthenticated: true,
    user: { name: 'Иванов Иван', role: 'client' },
    stats: { orders: { all: 4, inTransit: 1, ready: 2, issued: 1 }, readyCells: [3, 7] },
  });

  assert.ok(html.includes('Вы вошли в систему'));
  assert.ok(html.includes('Здравствуйте, Иванов Иван'));
  assert.ok(html.includes('№ 3') && html.includes('№ 7'));
  assert.ok(html.includes('dash__tile--accent'), 'плитка «ждут выдачи» выделена');
  assert.ok(html.includes('href="/orders?status=ready"'));
  assert.ok(html.includes('href="/shop"'));
});

test('главная: сводка администратора — заказы пункта выдачи и свободные ячейки', () => {
  const html = renderHomeContent({
    isAuthenticated: true,
    user: { name: 'Администратор', role: 'admin' },
    stats: { orders: { all: 5, inTransit: 2, ready: 0, issued: 3 }, freeCells: 20, clients: 4 },
  });

  assert.ok(html.includes('dash--admin'));
  assert.ok(html.includes('свободно ячеек') && html.includes('клиентов'));
  assert.ok(!html.includes('dash__tile--accent'), 'выдавать нечего — плитка не выделена');
  assert.ok(html.includes('href="/receive"'));
});

test('главная: имя пользователя и названия товаров экранируются', () => {
  const html = renderHomeContent({
    isAuthenticated: true,
    user: { name: '<script>alert(1)</script>', role: 'client' },
    stats: {},
    products: [{ title: '<b>Товар</b>', category: 'Электроника', priceText: '1,00 BYN', image: '/img/products/book.svg' }],
  });

  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<b>Товар</b>'));
});

// ---------------------------------------------------------------------------
//  Страницы на сервере
// ---------------------------------------------------------------------------

test('страница /shop открыта гостю и подключает сценарий витрины', async () => {
  await withServer(async ({ get }) => {
    const page = await get('/shop');

    assert.equal(page.status, 200);
    assert.ok(page.text.includes('Витрина'));
    assert.ok(page.text.includes('/js/shop.js') && page.text.includes('/js/api.js'));
    assert.ok(page.text.includes('data-role="guest"'));

    const redirect = await get('/shop.html');
    assert.equal(redirect.status, 301);
    assert.equal(redirect.location, '/shop');
  });
});

test('страница /shop: клиенту — оформление, администратору — пояснение', async () => {
  await withServer(async ({ login, get }) => {
    const client = await get('/shop', await login('ivanov@mail.ru'));
    assert.ok(client.text.includes('id="shop-dialog"'));

    const admin = await get('/shop', await login('admin@mail.ru'));
    assert.equal(admin.status, 200);
    assert.ok(admin.text.includes('Вы вошли как администратор'));
    assert.ok(!admin.text.includes('id="shop-dialog"'));
  });
});

test('главная: блок «Витрина» и сводка строятся по данным из базы', async () => {
  await withServer(async ({ login, get, ivanov }) => {
    const guest = await get('/');
    assert.ok(guest.text.includes('products--teaser'), 'блок «Витрина» виден гостю');
    assert.ok(guest.text.includes(productRepository.findMany()[0].title));
    assert.ok(guest.text.includes('Требуется вход в систему'));

    const { order } = shopService.placeOrder({ productId: productRepository.findMany()[0].id }, ivanov);
    await orderService.receiveOrder({ trackNumber: order.trackNumber, clientEmail: 'ivanov@mail.ru', cellMode: 'manual', cellNumber: 9 });
    shopService.placeOrder({ productId: productRepository.findMany()[1].id }, ivanov);

    const client = await get('/', await login('ivanov@mail.ru'));
    assert.ok(client.text.includes('Здравствуйте, Иванов Иван'));
    assert.ok(client.text.includes('№ 9'), 'номер ячейки с заказом клиента');
    assert.ok(client.text.includes('dash__tile--accent'));

    const admin = await get('/', await login('admin@mail.ru'));
    assert.ok(admin.text.includes('dash--admin'));
  });
});

test('страницы заказов, приёмки и администратора подключают новые сценарии', async () => {
  await withServer(async ({ login, get }) => {
    const client = await login('ivanov@mail.ru');
    const admin = await login('admin@mail.ru');

    assert.ok((await get('/orders', client)).text.includes('/js/orderCard.js'));
    assert.ok((await get('/orders', admin)).text.includes('/js/orderCard.js'));
    assert.ok((await get('/receive', admin)).text.includes('id="expected-list"'));

    const adminPage = (await get('/admin', admin)).text;
    assert.ok(adminPage.indexOf('/js/charts.js') < adminPage.indexOf('/js/admin.js'),
      'диаграммы подключены до сценария страницы');
  });
});

test('рисунки товаров и сценарии отдаются сервером', async () => {
  await withServer(async ({ get }) => {
    for (const address of ['/img/products/headphones.svg', '/js/shop.js', '/js/orderCard.js', '/js/charts.js']) {
      assert.equal((await get(address)).status, 200, `${address} доступен`);
    }
  });
});

test.after(() => closeDb());
