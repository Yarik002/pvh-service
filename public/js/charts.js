'use strict';

/**
 * Диаграммы страницы администратора (версия 1.1).
 *
 * Диаграммы строятся из обычных элементов страницы, без сторонних библиотек:
 *   • занятость склада — полоса заполненности с крупным числом;
 *   • заказы по статусам — полоса, разделённая на части, и список с числами;
 *   • приём и выдача за 7 дней — столбики по дням с подсказкой при наведении.
 *
 * Цвет никогда не единственный признак: рядом с каждой частью есть подпись
 * и число, а данные за неделю можно открыть таблицей.
 */

(function () {
  'use strict';

  /** Короткие названия дней недели: 0 — воскресенье. */
  var WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

  /**
   * Подпись дня под столбиками: «2026-11-16» → { weekday: 'пн', date: '16.11' }.
   * Дата разбирается по частям строки, чтобы часовой пояс её не сдвинул.
   */
  function dayLabel(isoDate) {
    var parts = String(isoDate || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(function (part) { return !Number.isFinite(part); })) {
      return { weekday: '', date: '' };
    }
    var weekday = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
    var two = function (value) { return (value < 10 ? '0' : '') + value; };
    return { weekday: WEEKDAYS[weekday], date: two(parts[2]) + '.' + two(parts[1]) };
  }

  /** Наибольшее значение за неделю (не меньше 1, чтобы не делить на ноль). */
  function maxValue(activity) {
    var max = 1;
    (activity || []).forEach(function (day) {
      max = Math.max(max, Number(day.received) || 0, Number(day.issued) || 0);
    });
    return max;
  }

  /**
   * Высота столбика в процентах от наибольшего значения.
   * Ненулевое значение не ниже 4 %, чтобы столбик было видно.
   */
  function barPercent(value, max) {
    var number = Number(value) || 0;
    if (number <= 0) return 0;
    return Math.max(4, Math.round((number / (max || 1)) * 100));
  }

  /**
   * Доли заказов по статусам в процентах (в сумме 100).
   * @param {{inTransit?: number, readyForPickup?: number, issued?: number}} orders
   * @returns {{key: string, label: string, count: number, percent: number}[]}
   */
  function statusShares(orders) {
    var data = orders || {};
    var parts = [
      { key: 'transit', label: 'в пути', count: Number(data.inTransit) || 0 },
      { key: 'ready', label: 'готовы к выдаче', count: Number(data.readyForPickup) || 0 },
      { key: 'issued', label: 'выдано', count: Number(data.issued) || 0 },
    ];
    var total = parts.reduce(function (sum, part) { return sum + part.count; }, 0);
    return parts.map(function (part) {
      return {
        key: part.key,
        label: part.label,
        count: part.count,
        percent: total ? Math.round((part.count / total) * 100) : 0,
      };
    });
  }

  /** Заполненность склада в процентах. */
  function occupancyPercent(cells) {
    var total = Number(cells && cells.total) || 0;
    var busy = Number(cells && cells.busy) || 0;
    return total ? Math.round((busy / total) * 100) : 0;
  }

  // --- Построение диаграмм на странице -----------------------------------------

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** Полоса заполненности склада. */
  function renderOccupancy(cells) {
    var percent = occupancyPercent(cells);
    var value = document.getElementById('chart-occupancy');
    var bar = document.getElementById('chart-meter-bar');
    var meter = document.getElementById('chart-meter');
    if (value) value.textContent = percent + ' %';
    if (bar) bar.style.width = percent + '%';
    if (meter) {
      meter.setAttribute('aria-label', 'Занято ячеек: ' + (cells.busy || 0) + ' из ' + (cells.total || 0));
    }
  }

  /** Полоса «заказы по статусам»: части пропорциональны числу заказов. */
  function renderStatus(orders) {
    var bar = document.getElementById('chart-status');
    if (!bar) return;
    var shares = statusShares(orders);

    bar.textContent = '';
    bar.setAttribute('aria-label', shares.map(function (part) {
      return part.label + ': ' + part.count;
    }).join(', '));

    var hasOrders = shares.some(function (part) { return part.count > 0; });
    bar.classList.toggle('segbar--empty', !hasOrders);

    shares.forEach(function (part) {
      if (part.count <= 0) return;
      var segment = element('span', 'segbar__part segbar__part--' + part.key);
      segment.style.flexGrow = String(part.count);
      segment.title = part.label + ': ' + part.count + ' (' + part.percent + ' %)';
      bar.appendChild(segment);
    });
  }

  /** Столбики «приём и выдача за 7 дней» и таблица с теми же числами. */
  function renderActivity(activity) {
    var chart = document.getElementById('chart-activity');
    var tableBody = document.querySelector('#activity-table tbody');
    if (!chart) return;

    var days = activity || [];
    var max = maxValue(days);
    var totalReceived = 0;
    var totalIssued = 0;

    chart.textContent = '';
    if (tableBody) tableBody.textContent = '';

    days.forEach(function (day, index) {
      var label = dayLabel(day.date);
      var isToday = index === days.length - 1;
      totalReceived += day.received;
      totalIssued += day.issued;

      var column = element('div', 'columns__day' + (isToday ? ' columns__day--today' : ''));
      column.tabIndex = 0;
      column.setAttribute('aria-label', label.date + ': принято ' + day.received + ', выдано ' + day.issued);

      var bars = element('div', 'columns__bars');
      [['received', day.received], ['issued', day.issued]].forEach(function (pair) {
        var slot = element('span', 'columns__slot');
        if (pair[1] > 0) {
          var bar = element('span', 'columns__bar columns__bar--' + pair[0]);
          bar.style.height = barPercent(pair[1], max) + '%';
          bar.appendChild(element('span', 'columns__value', String(pair[1])));
          slot.appendChild(bar);
        }
        bars.appendChild(slot);
      });
      column.appendChild(bars);

      var caption = element('span', 'columns__label');
      caption.appendChild(element('strong', '', isToday ? 'сегодня' : label.weekday));
      caption.appendChild(element('span', '', label.date));
      column.appendChild(caption);

      // Подсказка при наведении и при переходе клавишей Tab
      var tip = element('span', 'columns__tip');
      tip.appendChild(element('strong', '', label.weekday + ', ' + label.date));
      tip.appendChild(element('span', '', 'принято: ' + day.received));
      tip.appendChild(element('span', '', 'выдано: ' + day.issued));
      column.appendChild(tip);

      chart.appendChild(column);

      if (tableBody) {
        var row = document.createElement('tr');
        row.appendChild(element('td', '', label.weekday + ', ' + label.date));
        row.appendChild(element('td', '', String(day.received)));
        row.appendChild(element('td', '', String(day.issued)));
        tableBody.appendChild(row);
      }
    });

    chart.setAttribute('aria-label', 'За 7 дней принято посылок: ' + totalReceived + ', выдано: ' + totalIssued);

    var summary = document.getElementById('activity-summary');
    if (summary) {
      summary.textContent = totalReceived + totalIssued > 0
        ? 'За неделю принято: ' + totalReceived + ', выдано: ' + totalIssued + '.'
        : 'За неделю посылок не было.';
    }
  }

  window.PVH_CHARTS = {
    dayLabel: dayLabel,
    maxValue: maxValue,
    barPercent: barPercent,
    statusShares: statusShares,
    occupancyPercent: occupancyPercent,
    renderOccupancy: renderOccupancy,
    renderStatus: renderStatus,
    renderActivity: renderActivity,
  };
}());
