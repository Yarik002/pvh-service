'use strict';

/**
 * Разметка страницы администратора.
 *
 * Данные загружаются сценарием (public/js/admin.js) через API:
 *   GET /api/admin/overview — сводка по состоянию пункта выдачи
 *                             и данные диаграмм (версия 1.1, public/js/charts.js);
 *   GET /api/admin/users    — список пользователей;
 *   GET /api/cells          — справочник ячеек хранения.
 *
 * Разметка формируется на сервере, поэтому страница читается даже
 * при отключённых сценариях: на ней видны заголовки и разделы.
 */

/**
 * Содержимое страницы администратора.
 * @returns {string}
 */
function renderAdminContent() {
  return `      <div class="page-header">
        <div class="page-header__text">
          <p class="eyebrow">Администратор · сводка</p>
          <h1>Администрирование</h1>
          <p class="page-header__subtitle">
            Сводка по состоянию пункта выдачи, учётные записи и справочник ячеек.
          </p>
        </div>
        <div class="page-header__actions">
          <a class="btn btn--accent btn--inline" href="/receive">Принять посылку</a>
          <a class="btn btn--secondary btn--inline" href="/orders">Все заказы</a>
        </div>
      </div>

      <h2>Состояние пункта выдачи</h2>
      <div class="grid grid--4" id="overview-stats">
        <div class="stat">
          <div class="stat__value" id="stat-users">—</div>
          <div class="stat__label">пользователей</div>
        </div>
        <div class="stat">
          <div class="stat__value" id="stat-cells">—</div>
          <div class="stat__label">ячеек хранения</div>
        </div>
        <div class="stat stat--accent">
          <div class="stat__value" id="stat-free">—</div>
          <div class="stat__label">свободно ячеек</div>
        </div>
        <div class="stat">
          <div class="stat__value" id="stat-orders">—</div>
          <div class="stat__label">заказов</div>
        </div>
      </div>

      <div class="grid grid--3 charts" style="margin-top: var(--space-5);">
        <div class="card chart">
          <h3 class="card__title">Занятость склада</h3>
          <p class="chart__hero"><span id="chart-occupancy">—</span> <small>ячеек занято</small></p>
          <div class="meter" id="chart-meter" role="img" aria-label="Занятость склада">
            <div class="meter__bar" id="chart-meter-bar" style="width: 0;"></div>
          </div>
          <p class="text-muted text-small" id="users-summary">Загрузка сведений…</p>
        </div>

        <div class="card chart">
          <h3 class="card__title">Заказы по статусам</h3>
          <div class="segbar" id="chart-status" role="img" aria-label="Заказы по статусам"></div>
          <ul class="chart-list">
            <li><i class="swatch swatch--transit" aria-hidden="true"></i>в пути <strong id="orders-transit">—</strong></li>
            <li><i class="swatch swatch--ready" aria-hidden="true"></i>готовы к выдаче <strong id="orders-ready">—</strong></li>
            <li><i class="swatch swatch--issued" aria-hidden="true"></i>выдано <strong id="orders-issued">—</strong></li>
          </ul>
          <p class="text-muted text-small">Оформлено на витрине: <strong id="orders-shop">—</strong></p>
        </div>

        <div class="card chart">
          <h3 class="card__title">Учётные записи</h3>
          <ul class="chart-list">
            <li>всего <strong id="users-total">—</strong></li>
            <li>подтверждено адресов <strong id="users-confirmed">—</strong></li>
            <li>ожидают подтверждения <strong id="users-unconfirmed">—</strong></li>
            <li>администраторов <strong id="users-admins">—</strong></li>
            <li>клиентов <strong id="users-clients">—</strong></li>
            <li>активных сессий <strong id="sessions-active">—</strong></li>
          </ul>
        </div>
      </div>

      <div class="card chart" style="margin-top: var(--space-4);">
        <div class="chart__head">
          <div>
            <h3 class="card__title">Приём и выдача за 7 дней</h3>
            <p class="text-muted text-small" id="activity-summary">Загрузка сведений…</p>
          </div>
          <ul class="legend" aria-label="Обозначения">
            <li><i class="swatch swatch--ready" aria-hidden="true"></i>принято</li>
            <li><i class="swatch swatch--issued" aria-hidden="true"></i>выдано</li>
          </ul>
        </div>
        <div class="columns" id="chart-activity" role="group" aria-label="Приём и выдача за 7 дней"></div>
        <details class="chart__details">
          <summary>Показать таблицей</summary>
          <div class="table-wrap">
            <table class="table" id="activity-table">
              <thead><tr><th>День</th><th>Принято</th><th>Выдано</th></tr></thead>
              <tbody></tbody>
            </table>
          </div>
        </details>
      </div>

      <h2 style="margin-top: var(--space-6);">Пользователи системы</h2>
      <div class="table-wrap">
        <table class="table" id="users-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Имя</th>
              <th>Адрес электронной почты</th>
              <th>Роль</th>
              <th>Адрес подтверждён</th>
              <th class="table__actions">Действия</th>
            </tr>
          </thead>
          <tbody>
            <tr><td colspan="6" class="text-muted">Загрузка сведений…</td></tr>
          </tbody>
        </table>
      </div>

      <h2 style="margin-top: var(--space-6);">Ячейки хранения</h2>
      <p class="text-muted" id="cells-summary">Загрузка сведений…</p>
      <div class="table-wrap">
        <table class="table" id="cells-table">
          <thead>
            <tr>
              <th>Номер ячейки</th>
              <th>Состояние</th>
            </tr>
          </thead>
          <tbody>
            <tr><td colspan="2" class="text-muted">Загрузка сведений…</td></tr>
          </tbody>
        </table>
      </div>`;
}

module.exports = { renderAdminContent };
