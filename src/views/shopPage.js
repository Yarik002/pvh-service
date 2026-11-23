'use strict';

/**
 * Разметка страницы «Витрина» (версия 1.1).
 *
 * На витрине клиент выбирает товар и оформляет его с доставкой в пункт
 * выдачи. Товары загружает сценарий public/js/shop.js через API:
 *   GET  /api/shop/products — список с фильтром по разделу, поиском и сортировкой;
 *   POST /api/shop/orders   — оформление заказа (только клиент).
 *
 * Страница открыта для всех: гость видит товары и приглашение войти,
 * администратор — пояснение, что заказы оформляют клиенты.
 */

const { icon } = require('./icons');
const productRepository = require('../repositories/productRepository');

/** Экранирует специальные символы HTML. */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Значок лупы в поле поиска. */
const SEARCH_ICON = `<svg class="field__affix-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;

/**
 * Окно оформления заказа. У окна два состояния:
 *   1) подтверждение — товар, цена и что будет дальше;
 *   2) готово — трек-номер оформленного заказа.
 * Фокус при открытии ставится на «Отмена» — безопасное действие.
 */
function renderOrderDialog() {
  return `      <dialog class="modal" id="shop-dialog" aria-labelledby="shop-dialog-title">
        <div class="modal__tape" aria-hidden="true"></div>
        <div id="shop-step-confirm">
          <div class="modal__body">
            <h2 class="modal__title" id="shop-dialog-title">Оформить заказ?</h2>
            <div class="shop-order">
              <img class="shop-order__image" id="shop-dialog-image" src="" alt="" width="320" height="240">
              <div>
                <p class="shop-order__title" id="shop-dialog-product">—</p>
                <p class="shop-order__price" id="shop-dialog-price">—</p>
              </div>
            </div>
            <ul class="shop-order__notes">
              <li>${icon('truck', { size: 20 })}<span>Заказ получит статус «В пути» и появится в разделе «Мои заказы».</span></li>
              <li>${icon('mail', { size: 20 })}<span>Когда посылка приедет в пункт выдачи, придёт письмо с номером ячейки.</span></li>
              <li>${icon('handover', { size: 20 })}<span>Оплата при получении. Пока заказ в пути, его можно отменить.</span></li>
            </ul>
            <div class="alert alert--danger" id="shop-dialog-error" role="alert" hidden style="margin-top: 16px;">
              <span class="alert__icon" aria-hidden="true">✕</span>
              <div class="alert__body" id="shop-dialog-error-text"></div>
            </div>
          </div>
          <div class="modal__footer">
            <button class="btn btn--secondary btn--inline" type="button" id="shop-dialog-cancel" autofocus>Отмена</button>
            <button class="btn btn--accent btn--inline" type="button" id="shop-dialog-confirm">Оформить заказ</button>
          </div>
        </div>
        <div id="shop-step-done" hidden>
          <div class="modal__body">
            <h2 class="modal__title">Заказ оформлен</h2>
            <p class="modal__text" id="shop-done-text">Посылка едет в пункт выдачи.</p>
            <div class="shop-done">
              <span class="shop-done__label">трек-номер заказа</span>
              <span class="shop-done__track track" id="shop-done-track">—</span>
            </div>
            <p class="text-muted text-small" id="shop-done-limit" style="margin: 12px 0 0;"></p>
          </div>
          <div class="modal__footer">
            <button class="btn btn--secondary btn--inline" type="button" id="shop-done-continue">Продолжить покупки</button>
            <a class="btn btn--inline" href="/orders?status=transit">Мои заказы</a>
          </div>
        </div>
      </dialog>`;
}

/**
 * Содержимое страницы «Витрина».
 *
 * @param {{isAuthenticated?: boolean, user?: object|null}} [context]
 * @returns {string}
 */
function renderShopContent({ isAuthenticated = false, user = null } = {}) {
  const role = isAuthenticated && user ? user.role : 'guest';

  // Что видит посетитель над товарами — зависит от роли
  let notice = '';
  let actions = '';
  if (role === 'guest') {
    notice = `      <div class="alert alert--info" role="status">
        <span class="alert__icon" aria-hidden="true">i</span>
        <div class="alert__body">
          <strong class="alert__title">Чтобы оформить заказ, войдите в систему</strong>
          Товары можно посмотреть и без входа. Для заказа
          <a href="/login?next=%2Fshop">войдите</a> или
          <a href="/register.html">зарегистрируйтесь</a>.
        </div>
      </div>`;
    actions = '<a class="btn btn--inline" href="/login?next=%2Fshop">Войти</a>';
  } else if (role === 'admin') {
    notice = `      <div class="alert alert--info" role="status">
        <span class="alert__icon" aria-hidden="true">i</span>
        <div class="alert__body">
          <strong class="alert__title">Вы вошли как администратор</strong>
          Заказы на витрине оформляют клиенты. Оформленный заказ появляется
          в разделе <a href="/orders?status=transit">«Все заказы»</a> со статусом «В пути»
          и ждёт приёмки.
        </div>
      </div>`;
    actions = '<a class="btn btn--secondary btn--inline" href="/orders?status=transit">Заказы в пути</a>';
  } else {
    actions = `<a class="btn btn--secondary btn--inline" href="/orders">Мои заказы
            <span class="segmented__count" id="shop-transit" title="Заказов с витрины в пути">…</span></a>`;
  }

  const categories = productRepository.CATEGORIES
    .map((name, index) => `          <button class="segmented__item" type="button" data-category="${escapeHtml(name)}" aria-pressed="false">${escapeHtml(name)} <span class="segmented__count" id="shop-count-${index}">0</span></button>`)
    .join('\n');

  // Заготовки карточек: видны, пока список товаров загружается
  const skeletons = Array.from({ length: 8 }, () => `        <div class="product product--skeleton" aria-hidden="true">
          <div class="product__media"></div>
          <div class="product__body"><span></span><span></span><span></span></div>
        </div>`).join('\n');

  return `      <div class="page-header">
        <div class="page-header__text">
          <p class="eyebrow">Витрина</p>
          <h1>Товары с доставкой в пункт выдачи</h1>
          <p class="page-header__subtitle">Выберите товар — заказ приедет в пункт выдачи,
            система сама подберёт ячейку, а вам придёт письмо с её номером.</p>
        </div>
        <div class="page-header__actions">
          ${actions}
        </div>
      </div>

${notice}
      <details class="shop-guide"><summary>Как получить заказ</summary>
      <ol class="flow" aria-label="Как это работает">
        <li class="flow__step">
          <span class="flow__icon">${icon('bag')}</span>
          <span class="flow__text"><strong>Выберите товар</strong>Заказ оформляется в одно нажатие</span>
        </li>
        <li class="flow__step">
          <span class="flow__icon">${icon('truck')}</span>
          <span class="flow__text"><strong>Заказ в пути</strong>Статус виден в «Моих заказах»</span>
        </li>
        <li class="flow__step">
          <span class="flow__icon">${icon('shelf')}</span>
          <span class="flow__text"><strong>Посылка в ячейке</strong>Письмо с номером ячейки</span>
        </li>
        <li class="flow__step">
          <span class="flow__icon">${icon('handover')}</span>
          <span class="flow__text"><strong>Получение</strong>Назовите трек-номер администратору</span>
        </li>
      </ol>
      </details>

      <div class="toolbar" id="shop-toolbar">
        <div class="segmented" role="group" aria-label="Раздел витрины">
          <button class="segmented__item" type="button" data-category="all" aria-pressed="true">Все <span class="segmented__count" id="shop-count-all">0</span></button>
${categories}
        </div>

        <div class="field field__affix toolbar__search" data-field="search">
          <label class="visually-hidden" for="shop-search">Поиск товаров</label>
          ${SEARCH_ICON}
          <input class="field__input" id="shop-search" name="search" type="search" maxlength="100"
                 placeholder="Название или описание" autocomplete="off">
        </div>

        <div class="field" data-field="sort">
          <label class="visually-hidden" for="shop-sort">Сортировка</label>
          <select class="field__select" id="shop-sort" name="sort">
            <option value="default">По порядку</option>
            <option value="priceAsc">Сначала дешевле</option>
            <option value="priceDesc">Сначала дороже</option>
            <option value="title">По названию</option>
          </select>
        </div>
      </div>

      <div id="shop-load-error" hidden role="status">
        <p>Не удалось загрузить товары.</p>
        <button class="btn btn--secondary btn--inline" type="button" id="shop-retry">Попробовать снова</button>
      </div>
      <div class="products" id="shop-grid" data-role="${escapeHtml(role)}" aria-live="polite">
${skeletons}
      </div>

      <div class="empty" id="shop-empty" hidden>
        <div class="empty__box" aria-hidden="true"></div>
        <p class="empty__title">Ничего не найдено</p>
        <p>Под выбранные условия товары не подходят. Выберите другой раздел или измените строку поиска.</p>
        <button class="btn btn--secondary btn--inline" type="button" id="shop-reset">Показать все товары</button>
      </div>

      <p class="text-muted text-small" id="shop-summary" aria-live="polite"></p>
${role === 'client' ? renderOrderDialog() : ''}`;
}

module.exports = { renderShopContent };
