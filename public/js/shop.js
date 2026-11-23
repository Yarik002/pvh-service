'use strict';

/**
 * Страница «Витрина» (версия 1.1).
 *
 * Сценарий загружает товары через API и строит карточки. Раздел, поиск
 * и сортировка выполняются на сервере: страница только передаёт параметры
 * category, search и sort. Выбранные условия записываются в адрес страницы,
 * поэтому по ссылке открывается тот же вид витрины.
 *
 * Оформление заказа — в окне подтверждения: клиент видит товар и цену,
 * после подтверждения получает трек-номер. Заказ создаётся со статусом
 * «В пути» и дальше идёт обычным путём: приёмка, ячейка, выдача.
 *
 * Все тексты из базы данных выводятся через textContent.
 */

(function () {
  'use strict';

  /** Допустимые значения сортировки (как на сервере). */
  var SORT_KEYS = ['default', 'priceAsc', 'priceDesc', 'title'];

  /**
   * Читает условия показа из строки запроса адреса.
   * @param {string} search строка вида «?category=…&sort=…»
   * @returns {{category: string, search: string, sort: string}}
   */
  function readState(search) {
    var params = new URLSearchParams(search || '');
    var sort = params.get('sort') || 'default';
    return {
      category: params.get('category') || 'all',
      search: (params.get('search') || '').slice(0, 100),
      sort: SORT_KEYS.indexOf(sort) !== -1 ? sort : 'default',
    };
  }

  /**
   * Строка запроса из условий показа. Значения по умолчанию в адрес
   * не попадают — он остаётся коротким.
   * @returns {string} без знака «?»
   */
  function buildQuery(state) {
    var params = new URLSearchParams();
    if (state.category && state.category !== 'all') params.set('category', state.category);
    if (state.search) params.set('search', state.search);
    if (state.sort && state.sort !== 'default') params.set('sort', state.sort);
    return params.toString();
  }

  /** Подпись под списком: «Показано товаров: 4 из 12». */
  function summaryText(shown, total) {
    if (!shown) return '';
    return 'Показано товаров: ' + shown + ' из ' + total + '.';
  }

  // Функции без обращения к странице открыты для модульных тестов
  window.PVH_SHOP = {
    readState: readState,
    buildQuery: buildQuery,
    summaryText: summaryText,
    SORT_KEYS: SORT_KEYS,
  };

  if (typeof document === 'undefined' || !document.addEventListener) return;

  document.addEventListener('DOMContentLoaded', function () {
    var grid = document.getElementById('shop-grid');
    if (!grid || !window.PVH_API) return;

    var API = window.PVH_API;
    var role = grid.getAttribute('data-role') || 'guest';
    var empty = document.getElementById('shop-empty');
    var summary = document.getElementById('shop-summary');
    var searchInput = document.getElementById('shop-search');
    var sortSelect = document.getElementById('shop-sort');
    var categoryButtons = document.querySelectorAll('[data-category]');
    var transitCounter = document.getElementById('shop-transit');

    var state = readState(window.location.search);
    var products = [];
    var limit = 5;

    /** Создаёт элемент с классом и текстом. */
    function element(tag, className, text) {
      var node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function notify(type, message, title) {
      if (!window.PVH) return;
      (window.PVH.toast || window.PVH.showAlert)(type, message, title);
    }

    // --- Карточка товара --------------------------------------------------------

    /** Действие на карточке зависит от роли посетителя. */
    function createAction(product) {
      if (role === 'client') {
        var button = element('button', 'btn btn--accent btn--sm', 'Заказать');
        button.type = 'button';
        button.setAttribute('data-order', String(product.id));
        button.setAttribute('aria-label', 'Заказать: ' + product.title);
        return button;
      }
      if (role === 'admin') {
        return element('span', 'product__note', 'заказывают клиенты');
      }
      var link = element('a', 'btn btn--secondary btn--sm', 'Войти и заказать');
      link.href = '/login?next=' + encodeURIComponent('/shop');
      return link;
    }

    function createCard(product, index) {
      var card = element('article', 'product');
      card.setAttribute('data-product-id', String(product.id));
      // Карточки появляются по очереди — задержка задаётся номером карточки
      card.style.setProperty('--i', String(Math.min(index, 11)));

      var media = element('div', 'product__media');
      var image = document.createElement('img');
      image.src = product.image;
      image.alt = '';
      image.width = 320;
      image.height = 240;
      image.loading = 'lazy';
      image.decoding = 'async';
      media.appendChild(image);
      media.appendChild(element('span', 'product__category', product.category));
      card.appendChild(media);

      var body = element('div', 'product__body');
      body.appendChild(element('h2', 'product__title', product.title));
      body.appendChild(element('p', 'product__text', product.description || ''));

      var footer = element('div', 'product__footer');
      var price = element('p', 'product__price');
      var parts = String(product.priceText).split(' ');
      price.appendChild(document.createTextNode(parts[0] + ' '));
      price.appendChild(element('small', '', parts[1] || 'BYN'));
      footer.appendChild(price);
      footer.appendChild(createAction(product));
      body.appendChild(footer);

      card.appendChild(body);
      return card;
    }

    // --- Список ------------------------------------------------------------------

    function updateControls(data) {
      Array.prototype.forEach.call(categoryButtons, function (button) {
        button.setAttribute('aria-pressed', String(button.getAttribute('data-category') === state.category));
      });
      sortSelect.value = state.sort;

      var all = document.getElementById('shop-count-all');
      if (all) all.textContent = String(data.total || 0);
      (data.categories || []).forEach(function (category, index) {
        var node = document.getElementById('shop-count-' + index);
        if (node) node.textContent = String(category.count);
      });
    }

    function render(data) {
      products = data.products || [];
      grid.textContent = '';
      grid.setAttribute('aria-busy', 'false');

      var fragment = document.createDocumentFragment();
      products.forEach(function (product, index) { fragment.appendChild(createCard(product, index)); });
      grid.appendChild(fragment);

      grid.hidden = products.length === 0;
      empty.hidden = products.length !== 0;
      summary.textContent = summaryText(products.length, data.total || products.length);
      updateControls(data);
    }

    var loadError = document.getElementById('shop-load-error');
    document.getElementById('shop-retry').addEventListener('click', load);
    var requestId = 0;

    function load() {
      var current = ++requestId;
      loadError.hidden = true;
      grid.setAttribute('aria-busy', 'true');

      return API.shopProducts(buildQuery(state))
        .then(function (data) {
          // Ответ на устаревший запрос (условия уже сменили) не показывается
          if (current !== requestId) return;
          render(data);
        })
        .catch(function (error) {
          if (current !== requestId) return;
          grid.setAttribute('aria-busy', 'false');
          var parsed = API.parseError(error);
          // Раздел из старой ссылки мог исчезнуть — показываем всю витрину
          if (parsed.code === 'BAD_FILTER' && state.category !== 'all') {
            state.category = 'all';
            reload();
            return;
          }
          grid.textContent = '';
          grid.hidden = true;
          empty.hidden = true;
          loadError.hidden = false;
          summary.textContent = '';
          if (!error.notified) notify('danger', parsed.message, 'Ошибка загрузки витрины');
        });
    }

    function reload() {
      var query = buildQuery(state);
      window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : ''));
      return load();
    }

    // --- Условия показа ----------------------------------------------------------

    Array.prototype.forEach.call(categoryButtons, function (button) {
      button.addEventListener('click', function () {
        state.category = button.getAttribute('data-category');
        reload();
      });
    });

    var searchTimer = null;
    searchInput.value = state.search;
    searchInput.addEventListener('input', function () {
      // Запрос отправляется, когда посетитель перестал печатать
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () {
        state.search = searchInput.value.trim();
        reload();
      }, 300);
    });

    sortSelect.addEventListener('change', function () {
      state.sort = sortSelect.value;
      reload();
    });

    document.getElementById('shop-reset').addEventListener('click', function () {
      state = { category: 'all', search: '', sort: state.sort };
      searchInput.value = '';
      reload();
    });

    // --- Счётчик заказов в пути (клиент) -----------------------------------------

    function showTransit(count) {
      if (!transitCounter) return;
      transitCounter.textContent = count + ' из ' + limit;
      transitCounter.title = 'Заказов с витрины в пути: ' + count + ' из ' + limit + ' возможных';
    }

    function loadTransit() {
      if (!transitCounter) return;
      API.myOrders('status=transit', { silent: true })
        .then(function (data) {
          var fromShop = (data.orders || []).filter(function (order) { return Boolean(order.product); });
          showTransit(fromShop.length);
        })
        .catch(function () { transitCounter.textContent = '—'; });
    }

    // --- Оформление заказа -------------------------------------------------------

    var dialog = document.getElementById('shop-dialog');
    if (dialog) {
      var stepConfirm = document.getElementById('shop-step-confirm');
      var stepDone = document.getElementById('shop-step-done');
      var confirmButton = document.getElementById('shop-dialog-confirm');
      var errorBox = document.getElementById('shop-dialog-error');
      var current = null;

      var setText = function (id, text) {
        var node = document.getElementById(id);
        if (node) node.textContent = text;
      };

      var openDialog = function (product) {
        current = product;
        stepConfirm.hidden = false;
        stepDone.hidden = true;
        errorBox.hidden = true;
        confirmButton.disabled = false;
        confirmButton.textContent = 'Оформить заказ';
        document.getElementById('shop-dialog-image').src = product.image;
        setText('shop-dialog-product', product.title);
        setText('shop-dialog-price', product.priceText);
        dialog.showModal();
      };

      grid.addEventListener('click', function (event) {
        var button = event.target.closest('[data-order]');
        if (!button) return;
        var id = Number(button.getAttribute('data-order'));
        var product = products.filter(function (item) { return item.id === id; })[0];
        if (product) openDialog(product);
      });

      document.getElementById('shop-dialog-cancel').addEventListener('click', function () { dialog.close(); });
      document.getElementById('shop-done-continue').addEventListener('click', function () { dialog.close(); });

      confirmButton.addEventListener('click', function () {
        if (!current) return;
        confirmButton.disabled = true;
        confirmButton.textContent = 'Оформление…';

        API.placeShopOrder(current.id)
          .then(function (data) {
            limit = data.limit || limit;
            setText('shop-done-text', '«' + data.product.title + '» едет в пункт выдачи. '
              + 'Когда посылка поступит, статус заказа изменится сам и придёт письмо.');
            setText('shop-done-track', data.order.trackNumber);
            setText('shop-done-limit', 'Заказов с витрины в пути: ' + data.inTransit + ' из ' + data.limit + '.');
            stepConfirm.hidden = true;
            stepDone.hidden = false;
            showTransit(data.inTransit);
            notify('success', data.message, 'Заказ оформлен');
          })
          .catch(function (error) {
            // Окно не закрывается: клиент видит причину отказа
            setText('shop-dialog-error-text', API.parseError(error).message);
            errorBox.hidden = false;
            confirmButton.disabled = false;
            confirmButton.textContent = 'Повторить';
          });
      });

      dialog.addEventListener('close', function () { current = null; });
    }

    loadTransit();
    load();
  });
}());
