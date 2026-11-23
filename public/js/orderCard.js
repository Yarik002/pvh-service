'use strict';

/**
 * Карточка заказа: путь заказа по шагам (версия 1.1).
 *
 * Нажатие на трек-номер в таблице заказов открывает окно с путём заказа:
 *
 *   «В пути» ──▶ «Готов к выдаче» ──▶ «Выдан»
 *
 * У каждого шага своё состояние: пройден, текущий или ещё впереди.
 * Рядом — даты и номер ячейки. Для заказа с витрины показывается рисунок
 * товара и цена.
 *
 * Из карточки клиент отменяет заказ с витрины, пока он в пути,
 * а администратор переходит к приёмке посылки.
 */

(function () {
  'use strict';

  /** Статусы заказа в порядке жизненного цикла (как на сервере). */
  var STATUSES = ['В пути', 'Готов к выдаче', 'Выдан'];

  /** Дата в виде «11.11.2026, 09:12». */
  function formatDate(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  /** Цена словами: 8900 → «89,00 BYN». */
  function formatPrice(kopecks) {
    var value = Number(kopecks) || 0;
    var rest = String(value % 100);
    return Math.floor(value / 100) + ',' + (rest.length < 2 ? '0' + rest : rest) + ' BYN';
  }

  /**
   * Номер текущего шага: 0 — в пути, 1 — готов к выдаче, 2 — выдан.
   * Неизвестный статус считается началом пути.
   */
  function stepIndex(status) {
    var index = STATUSES.indexOf(status);
    return index === -1 ? 0 : index;
  }

  /**
   * Строит путь заказа: три шага с состоянием и пояснением.
   *
   * @param {object} order заказ из ответа API
   * @returns {{title: string, text: string, state: 'done'|'current'|'todo'}[]}
   */
  function buildTimeline(order) {
    var index = stepIndex(order.status);
    var finished = order.status === 'Выдан';
    var cell = order.cell ? ', ячейка № ' + order.cell.cellNumber : '';
    var ordered = formatDate(order.orderedAt);
    var received = formatDate(order.receivedAt);
    var issued = formatDate(order.issuedAt);

    var transitText;
    if (order.product) {
      transitText = 'Оформлен на витрине' + (ordered ? ' ' + ordered : '') + '.'
        + (index === 0 ? ' Посылка едет в пункт выдачи.' : '');
    } else {
      transitText = index === 0 ? 'Посылка едет в пункт выдачи.' : 'Посылка доставлена в пункт выдачи.';
    }

    var readyText = received
      ? 'Поступил ' + received + cell + '.'
      : 'Когда посылка приедет, система назначит ячейку и придёт письмо.';

    var issuedText;
    if (issued) issuedText = 'Выдан ' + issued + '.';
    else if (index === 1) issuedText = 'Заказ ждёт получателя: назовите трек-номер администратору.';
    else issuedText = 'Заказ можно будет забрать после поступления.';

    return [
      { title: STATUSES[0], text: transitText },
      { title: STATUSES[1], text: readyText },
      { title: STATUSES[2], text: issuedText },
    ].map(function (step, position) {
      var state = 'todo';
      if (finished || position < index) state = 'done';
      else if (position === index) state = 'current';
      return { title: step.title, text: step.text, state: state };
    });
  }

  /** Можно ли отменить заказ: только заказ с витрины, пока он в пути. */
  function canCancel(order) {
    return Boolean(order && order.product && order.status === 'В пути');
  }

  /** Адрес приёмки с подставленными трек-номером и получателем. */
  function receiveUrl(order) {
    return '/receive?track=' + encodeURIComponent(order.trackNumber)
      + '&client=' + encodeURIComponent(order.client.email);
  }

  // Функции без обращения к странице открыты для модульных тестов
  window.PVH_ORDER_CARD = {
    buildTimeline: buildTimeline,
    stepIndex: stepIndex,
    canCancel: canCancel,
    receiveUrl: receiveUrl,
    formatPrice: formatPrice,
    STATUSES: STATUSES,
  };

  if (typeof document === 'undefined' || !document.addEventListener) return;

  document.addEventListener('DOMContentLoaded', function () {
    var dialog = document.getElementById('order-card');
    var table = document.getElementById('orders-table');
    if (!dialog || !table) return;

    var isAdmin = table.getAttribute('data-admin') === 'true';
    var cancelButton = document.getElementById('order-card-cancel');
    var receiveLink = document.getElementById('order-card-receive');
    var current = null;

    function element(tag, className, text) {
      var node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function setText(id, text) {
      var node = document.getElementById(id);
      if (node) node.textContent = text;
    }

    function notify(type, message, title) {
      if (!window.PVH) return;
      (window.PVH.toast || window.PVH.showAlert)(type, message, title);
    }

    /** Заполняет окно данными заказа. */
    function fill(order) {
      var image = document.getElementById('order-card-image');
      image.hidden = !order.product;
      if (order.product) image.src = order.product.image;

      setText('order-card-source', order.product ? 'Заказ с витрины' : 'Посылка');
      setText('order-card-title', order.trackNumber);
      setText('order-card-description', order.description || 'Без описания');

      var meta = [];
      if (order.product) meta.push(formatPrice(order.product.price));
      if (isAdmin) meta.push('Получатель: ' + order.client.name + ' (' + order.client.email + ')');
      setText('order-card-meta', meta.join(' · '));

      // Номер ячейки показывается крупно, пока посылка лежит в ячейке
      var cellBox = document.getElementById('order-card-cell');
      var inCell = order.status === 'Готов к выдаче' && order.cell;
      cellBox.hidden = !inCell;
      if (inCell) setText('order-card-cell-number', String(order.cell.cellNumber));

      var list = document.getElementById('order-card-timeline');
      list.textContent = '';
      buildTimeline(order).forEach(function (step) {
        var item = element('li', 'timeline__step timeline__step--' + step.state);
        if (step.state === 'current') item.setAttribute('aria-current', 'step');
        item.appendChild(element('span', 'timeline__mark'));
        var body = element('div', 'timeline__body');
        body.appendChild(element('strong', 'timeline__title', step.title));
        body.appendChild(element('span', 'timeline__text', step.text));
        item.appendChild(body);
        list.appendChild(item);
      });

      if (cancelButton) cancelButton.hidden = !canCancel(order);
      if (receiveLink) {
        receiveLink.hidden = order.status !== 'В пути';
        receiveLink.href = receiveUrl(order);
      }
    }

    function open(order) {
      current = order;
      fill(order);
      dialog.showModal();
    }

    // Один обработчик на всю таблицу: строки перерисовываются при обновлении
    table.addEventListener('click', function (event) {
      var button = event.target.closest('[data-open-order]');
      if (!button || !window.PVH_ORDERS) return;
      var order = window.PVH_ORDERS.findOrder(Number(button.getAttribute('data-open-order')));
      if (order) open(order);
    });

    document.getElementById('order-card-close').addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('close', function () { current = null; });

    if (cancelButton) {
      cancelButton.addEventListener('click', function () {
        if (!current || !window.PVH || !window.PVH_API) return;
        var order = current;
        dialog.close();

        window.PVH.confirm({
          title: 'Отменить заказ ' + order.trackNumber + '?',
          text: '«' + (order.description || 'Заказ') + '» не приедет в пункт выдачи. '
            + 'Заказ будет удалён из списка.',
          confirmText: 'Отменить заказ',
          danger: true,
        }).then(function (confirmed) {
          if (!confirmed) return;
          window.PVH_API.cancelShopOrder(order.id)
            .then(function (data) {
              notify('success', data.message, 'Заказ отменён');
              if (window.PVH_ORDERS) window.PVH_ORDERS.load({ silent: true }).catch(function () {});
            })
            .catch(function (error) {
              if (!error.notified) notify('danger', window.PVH_API.parseError(error).message, 'Заказ не отменён');
              if (window.PVH_ORDERS) window.PVH_ORDERS.load({ silent: true }).catch(function () {});
            });
        });
      });
    }
  });
}());
