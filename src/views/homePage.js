'use strict';

/**
 * Разметка главной страницы (версия 1.1).
 *
 * Главная страница собирается на сервере по реальным данным:
 *   • схема стеллажа — занятость ячеек из базы;
 *   • сводка вошедшего пользователя — его заказы (клиент) или состояние
 *     пункта выдачи (администратор);
 *   • блок «Витрина» — первые товары из справочника.
 * Поэтому страница показывает актуальное состояние уже при открытии,
 * без дополнительных запросов из браузера.
 */

const { escapeHtml } = require('./layout');
const { icon } = require('./icons');

/**
 * Схема стеллажа: реальная занятость ячеек.
 * Номера заказов и получатели не показываются — только состояние ячеек.
 *
 * @param {{cellNumber: number, status: string}[]} cells
 * @returns {string}
 */
function renderLocker(cells = []) {
  const busy = cells.filter((cell) => cell.status === 'Занята').length;
  const free = cells.length - busy;
  const percent = cells.length ? Math.round((busy / cells.length) * 100) : 0;

  const items = cells.map((cell) => {
    const isBusy = cell.status === 'Занята';
    return `            <li class="locker__cell${isBusy ? ' locker__cell--busy' : ''}"
                title="Ячейка ${cell.cellNumber}: ${escapeHtml(String(cell.status).toLowerCase())}">${cell.cellNumber}</li>`;
  }).join('\n');

  return `        <figure class="locker" aria-label="Состояние склада: занято ${busy} из ${cells.length} ячеек">
          <div class="locker__head">
            <p class="locker__title">Склад сейчас</p>
            <span class="badge badge--success badge--status badge--live">данные из базы</span>
          </div>
          <ul class="locker__grid">
${items || '            <li class="text-muted">Ячейки не заведены</li>'}
          </ul>
          <div class="locker__legend">
            <span><i class="legend-dot" aria-hidden="true"></i>свободно — ${free}</span>
            <span><i class="legend-dot legend-dot--busy" aria-hidden="true"></i>занято — ${busy}</span>
            <span>заполненность — ${percent}%</span>
          </div>
        </figure>`;
}

/** Плитка сводки: значок, число, подпись и ссылка на раздел. */
function renderTile({ href, iconName, value, label, accent = false, extra = '' }) {
  return `          <a class="dash__tile${accent ? ' dash__tile--accent' : ''}" href="${escapeHtml(href)}">
            <span class="dash__icon">${icon(iconName, { size: 22 })}</span>
            <span class="dash__value">${escapeHtml(value)}</span>
            <span class="dash__label">${escapeHtml(label)}</span>${extra}
          </a>`;
}

/**
 * Сводка вошедшего пользователя.
 *
 * Клиент видит свои заказы: сколько в пути, сколько ждёт выдачи (с номерами
 * ячеек) и сколько получено. Администратор — состояние пункта выдачи.
 *
 * @param {object} user  текущий пользователь
 * @param {object} stats данные сводки (см. routes/pages.js)
 * @returns {string}
 */
function renderDashboard(user, stats = {}) {
  const isAdmin = user.role === 'admin';
  const counts = stats.orders || { all: 0, inTransit: 0, ready: 0, issued: 0 };
  let tiles;
  let hint;

  if (isAdmin) {
    tiles = [
      renderTile({
        href: '/orders?status=ready', iconName: 'handover', value: counts.ready,
        label: 'ждут выдачи', accent: counts.ready > 0,
      }),
      renderTile({
        href: '/orders?status=transit', iconName: 'truck', value: counts.inTransit, label: 'в пути',
      }),
      renderTile({
        href: '/cells', iconName: 'shelf', value: stats.freeCells ?? 0, label: 'свободно ячеек',
      }),
      renderTile({
        href: '/admin', iconName: 'user', value: stats.clients ?? 0, label: 'клиентов',
      }),
    ];
    hint = counts.inTransit > 0
      ? 'Есть заказы в пути: когда посылка приедет, примите её на странице «Приёмка товара».'
      : 'Заказов в пути нет. Новые появятся, когда клиент оформит товар на витрине.';
  } else {
    const chips = (stats.readyCells || [])
      .map((number) => `<span class="cell-chip">№ ${escapeHtml(number)}</span>`).join('');
    tiles = [
      renderTile({
        href: '/orders?status=transit', iconName: 'truck', value: counts.inTransit, label: 'в пути',
      }),
      renderTile({
        href: '/orders?status=ready', iconName: 'shelf', value: counts.ready,
        label: 'ждут выдачи', accent: counts.ready > 0,
        extra: chips ? `\n            <span class="dash__cells" aria-label="Ячейки с вашими заказами">${chips}</span>` : '',
      }),
      renderTile({
        href: '/orders?status=issued', iconName: 'check', value: counts.issued, label: 'получено',
      }),
    ];
    if (counts.ready > 0) {
      hint = 'Заказ ждёт в пункте выдачи: назовите трек-номер администратору.';
    } else if (counts.inTransit > 0) {
      hint = 'Заказ в пути. Когда он поступит, придёт письмо с номером ячейки.';
    } else {
      hint = 'Активных заказов нет. Загляните на витрину — заказ приедет прямо в пункт выдачи.';
    }
  }

  return `      <section class="dash${isAdmin ? ' dash--admin' : ''}" aria-label="Сводка">
        <div class="dash__intro">
          <p class="eyebrow">Вы вошли в систему</p>
          <h2 class="dash__title">Здравствуйте, ${escapeHtml(user.name)}</h2>
          <p class="dash__hint">${escapeHtml(hint)}</p>
          <p class="dash__role">Роль: <span class="badge ${isAdmin ? 'badge--info' : 'badge--muted'}">${isAdmin ? 'администратор' : 'клиент'}</span></p>
        </div>
        <div class="dash__tiles">
${tiles.join('\n')}
        </div>
      </section>`;
}

/** Карточка товара в блоке «Витрина» на главной: рисунок, название, цена. */
function renderProductTeaser(product) {
  const [amount, currency = 'BYN'] = String(product.priceText).split(' ');
  return `        <a class="product product--teaser" href="/shop">
          <div class="product__media">
            <img src="${escapeHtml(product.image)}" alt="" width="320" height="240" loading="lazy" decoding="async">
            <span class="product__category">${escapeHtml(product.category)}</span>
          </div>
          <div class="product__body">
            <h3 class="product__title">${escapeHtml(product.title)}</h3>
            <p class="product__price">${escapeHtml(amount)} <small>${escapeHtml(currency)}</small></p>
          </div>
        </a>`;
}

/**
 * Формирует содержимое главной страницы.
 *
 * @param {{
 *   isAuthenticated?: boolean,
 *   user?: object|null,
 *   cells?: object[],     ячейки для схемы стеллажа
 *   stats?: object,       сводка вошедшего пользователя
 *   products?: object[]   товары для блока «Витрина»
 * }} context
 * @returns {string}
 */
function renderHomeContent({
  isAuthenticated = false, user = null, cells = [], stats = {}, products = [],
} = {}) {
  const isAdmin = user?.role === 'admin';

  let actions;
  if (!isAuthenticated || !user) {
    actions = `<a class="btn btn--lg btn--inline" href="/register.html">Создать учётную запись</a>
            <a class="btn btn--secondary btn--lg btn--inline" href="/login.html">Войти</a>`;
  } else if (isAdmin) {
    actions = `<a class="btn btn--accent btn--lg btn--inline" href="/receive">Принять посылку</a>
            <a class="btn btn--secondary btn--lg btn--inline" href="/orders">Все заказы</a>`;
  } else {
    actions = `<a class="btn btn--accent btn--lg btn--inline" href="/shop">Открыть витрину</a>
            <a class="btn btn--secondary btn--lg btn--inline" href="/orders">Мои заказы</a>`;
  }

  const greeting = isAuthenticated && user
    ? renderDashboard(user, stats)
    : `      <div class="alert alert--info" role="status">
         <span class="alert__icon" aria-hidden="true">i</span>
         <div class="alert__body">
           <strong class="alert__title">Требуется вход в систему</strong>
           Чтобы заказывать товары и отслеживать посылки,
           <a href="/login.html">войдите</a> или
           <a href="/register.html">зарегистрируйтесь</a>.
           Витрину можно <a href="/shop">посмотреть без входа</a>.
         </div>
       </div>`;

  const quickLinks = [
    {
      href: '/orders',
      iconName: 'list',
      title: isAdmin ? 'Все заказы' : 'Мои заказы',
      text: 'Статусы посылок, путь каждого заказа, фильтр, поиск и сортировка.',
    },
    {
      href: '/cells',
      iconName: 'shelf',
      title: 'Ячейки хранения',
      text: 'Занятость каждой ячейки стеллажа и сводка по складу.',
    },
    isAdmin
      ? {
        href: '/receive', iconName: 'scan', title: 'Приёмка товара', text: 'Оформление посылки и назначение ячейки за пару секунд.',
      }
      : {
        href: '/shop', iconName: 'bag', title: 'Витрина', text: 'Товары с доставкой в пункт выдачи: заказ в одно нажатие.',
      },
    isAdmin
      ? {
        href: '/admin', iconName: 'chart', title: 'Администрирование', text: 'Диаграммы по складу и заказам, пользователи, справочник ячеек.',
      }
      : {
        href: isAuthenticated ? '/profile' : '/register.html',
        iconName: 'user',
        title: isAuthenticated ? 'Профиль' : 'Регистрация',
        text: isAuthenticated
          ? 'Имя, смена пароля и удаление учётной записи.'
          : 'Учётная запись с подтверждением адреса почты.',
      },
  ].map((item) => `        <a class="card card--link feature" href="${escapeHtml(item.href)}">
          <span class="feature__icon">${icon(item.iconName)}</span>
          <h3 class="card__title">${escapeHtml(item.title)}</h3>
          <p class="text-muted" style="margin: 0;">${escapeHtml(item.text)}</p>
          <span class="feature__arrow">${icon('arrow', { size: 18 })}</span>
        </a>`).join('\n');

  const showcase = products.length > 0
    ? `      <div class="section-title">
        <h2>Витрина</h2>
        <a class="section-title__link" href="/shop">Все товары ${icon('arrow', { size: 16 })}</a>
      </div>
      <div class="products products--teaser">
${products.map(renderProductTeaser).join('\n')}
      </div>`
    : '';

  return `      <section class="hero">
        <div>
          <p class="eyebrow">Пункт выдачи заказов</p>
          <h1 class="hero__title">Каждая посылка&nbsp;— <mark>в&nbsp;своей ячейке</mark></h1>
          <p class="hero__lead">
            Заказ на витрине, приёмка с автоматическим выбором ячейки, письмо клиенту
            о поступлении и выдача в одно нажатие. Клиент видит путь заказа
            и номер ячейки в своём кабинете.
          </p>
          <div class="hero__actions">
            ${actions}
          </div>
          <p class="hero__note">Статусы заказа: «В пути» → «Готов к выдаче» → «Выдан».</p>
        </div>
${renderLocker(cells)}
      </section>

${greeting}

      <div class="section-title"><h2>Как работает пункт выдачи</h2></div>
      <ol class="steps steps--4">
        <li class="step">
          <span class="step__icon">${icon('bag')}</span>
          <h3>Заказ</h3>
          <p>Клиент оформляет товар на витрине — или посылку привозит служба
             доставки. Заказ получает статус «В пути».</p>
        </li>
        <li class="step">
          <span class="step__icon">${icon('scan')}</span>
          <h3>Приёмка</h3>
          <p>Администратор вводит трек-номер. Система сама находит
             первую свободную ячейку — или ту, что выбрана вручную.</p>
        </li>
        <li class="step">
          <span class="step__icon">${icon('shelf')}</span>
          <h3>Хранение</h3>
          <p>Заказ получает статус «Готов к выдаче», ячейка — «Занята».
             Клиенту уходит письмо с номером ячейки.</p>
        </li>
        <li class="step">
          <span class="step__icon">${icon('handover')}</span>
          <h3>Выдача</h3>
          <p>После подтверждения заказ становится «Выдан», а ячейка
             освобождается — всё в одной транзакции.</p>
        </li>
      </ol>

${showcase}

      <div class="section-title"><h2>Основные разделы</h2></div>
      <div class="grid grid--4">
${quickLinks}
      </div>

      <div class="section-title"><h2>Возможности сервиса</h2></div>
      <div class="grid grid--2">
        <div class="card role-card">
          <div class="role-card__head"><h3>Для клиента</h3><span class="badge badge--muted">client</span></div>
          <ul class="ticks">
            <li>витрина: товар оформляется с доставкой в пункт выдачи;</li>
            <li>путь заказа по шагам, статусы обновляются без перезагрузки страницы;</li>
            <li>письмо на почту, когда заказ поступил в пункт выдачи;</li>
            <li>светлая и тёмная тема, удобная работа с телефона.</li>
          </ul>
        </div>
        <div class="card role-card">
          <div class="role-card__head"><h3>Для администратора</h3><span class="badge badge--info">admin</span></div>
          <ul class="ticks">
            <li>приёмка посылок с назначением ячейки хранения;</li>
            <li>выдача заказа с окном подтверждения и освобождением ячейки;</li>
            <li>редактирование и удаление заказов, ожидаемые поступления;</li>
            <li>диаграммы занятости склада и работы за неделю.</li>
          </ul>
        </div>
      </div>

      <div class="section-title"><h2>Что внутри</h2></div>
      <ul class="facts">
        <li class="fact">
          <span class="fact__icon">${icon('lock')}</span>
          <p><strong>Защита данных</strong>Пароли хранятся как хеш scrypt с солью,
             сессия — в cookie HttpOnly, доступ к разделам — по ролям.</p>
        </li>
        <li class="fact">
          <span class="fact__icon">${icon('shelf')}</span>
          <p><strong>Транзакции</strong>Приёмка и выдача выполняются целиком
             или не выполняются вовсе: ячейка и заказ не расходятся.</p>
        </li>
        <li class="fact">
          <span class="fact__icon">${icon('mail')}</span>
          <p><strong>Своя почта</strong>Письма отправляет собственный SMTP-клиент
             на модулях Node.js, без сторонних библиотек.</p>
        </li>
        <li class="fact">
          <span class="fact__icon">${icon('check')}</span>
          <p><strong>Автотесты</strong>Сервер, страницы и правила проверки полей
             покрыты сотнями автоматических тестов.</p>
        </li>
      </ul>`;
}

module.exports = { renderHomeContent, renderLocker, renderDashboard };
