import { DATA_VERSION, drone_types } from './config.js';
import { generateHistory } from './dataSource.js';
import { element, icon, plural } from './utils/ui.js';

const HOUR = 3600000, DAY = 86400000;
export const dayKey = (value) => new Date(Date.parse(value) + 3 * HOUR).toISOString().slice(0, 10);
export const weekdayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
// Интервалы гистограммы высоты (шаг 50 м); такие же диапазоны в запросе 11 db/queries.sql.
export const altitudeBins = Array.from({ length: 10 }, (_, index) => `${index * 50}–${index * 50 + 49} м`);
altitudeBins[0] = '20–49 м';
altitudeBins[9] = '450–500 м';
// Категориальные цвета типов проверены валидатором палитры (различимость при дальтонизме) на тёмном фоне.
export const typeColors = ['#199E70', '#3987E5', '#D95926'];
const heatSteps = ['#14532D', '#15803D', '#22C55E', '#86EFAC'];

export function calculateStats(state, from, to, liveRows = []) {
  const drones = [...state.drones.values()].filter((row) => row.first_seen >= from && row.first_seen <= to);
  const points = state.track_points.filter((point) => point.ts >= from && point.ts <= to);
  const events = state.detection_events.filter((event) => event.ts >= from && event.ts <= to);
  const days = new Map();
  for (let stamp = Date.parse(from); stamp <= Date.parse(to); stamp += DAY) days.set(dayKey(new Date(stamp).toISOString()), 0);
  drones.forEach((drone) => days.set(dayKey(drone.first_seen), (days.get(dayKey(drone.first_seen)) ?? 0) + 1));
  const hours = Array.from({ length: 24 }, () => new Set());
  // Тепловая карта 7×24: уникальные объекты в ячейке «день недели (Пн…Вс) × час» по МСК.
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => new Set()));
  const heights = Array(10).fill(0), types = [0, 0, 0];
  let totalSpeed = 0, maxAltitude = 0;
  for (const point of points) {
    const moscow = new Date(Date.parse(point.ts) + 3 * HOUR);
    const hour = moscow.getUTCHours(), weekday = (moscow.getUTCDay() + 6) % 7;
    hours[hour].add(point.drone_id);
    heat[weekday][hour].add(point.drone_id);
    heights[Math.min(9, Math.floor(point.altitude_m / 50))] += 1;
    totalSpeed += point.speed_kmh; maxAltitude = Math.max(maxAltitude, point.altitude_m);
  }
  drones.forEach((drone) => { types[drone.type_id - 1] += 1; });
  return {
    active: liveRows.filter((row) => row.status !== 'lost').length,
    detected: drones.length,
    meanSpeed: points.length ? totalSpeed / points.length : 0,
    maxAltitude,
    zoneEntries: events.filter((event) => event.event_type === 'zone_enter').length,
    days, hours: hours.map((set) => set.size), heat: heat.map((row) => row.map((set) => set.size)),
    heights, types, pointCount: points.length,
  };
}

export async function ensureHistory(store, seed, onProgress) {
  if (store.state.meta.get('history_seeded') && store.state.meta.get('data_version') === DATA_VERSION) return;
  const batch = await generateHistory({ seed, onProgress });
  // История и отметка записываются одной транзакцией: частичная генерация не считается успешной.
  await store.saveBatch(batch, { history_seeded: true, seed, data_version: DATA_VERSION });
}

export function createStats(store, getLiveRows) {
  const fromInput = document.getElementById('stats-from'), toInput = document.getElementById('stats-to');
  const charts = new Map();
  let tooltip = null;
  // intro — отрисовка при открытии раздела: графики вырастают, KPI считают от нуля.
  // Периодические обновления раз в 5 с идут без анимации.
  let intro = false, introTimer = null;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const view = document.getElementById('view-stats');

  function preset(value) {
    const today = dayKey(new Date().toISOString());
    toInput.value = today;
    if (value === 'all') fromInput.value = store.state.track_points.length ? dayKey(store.state.track_points[0].ts) : today;
    else fromInput.value = dayKey(new Date(Date.now() - (Number(value) - 1) * DAY).toISOString());
    document.querySelectorAll('[data-stats-preset]').forEach((button) => button.classList.toggle('is-active', button.dataset.statsPreset === value));
  }
  preset('15');

  function theme() {
    const chart = window.Chart;
    chart.defaults.font.family = 'Inter, "Segoe UI", Roboto, sans-serif';
    chart.defaults.color = '#8E949D';
    chart.defaults.borderColor = '#262A31';
  }

  function chart(id, type, labels, data, colors, title) {
    document.getElementById(`${id}-summary`).textContent = labels.map((label, index) => `${label}: ${data[index]}`).join(' · ');
    if (!window.Chart) return;
    if (charts.has(id)) {
      const instance = charts.get(id);
      instance.data.labels = labels;
      instance.data.datasets[0].data = data;
      instance.update(intro && !reducedMotion.matches ? undefined : 'none');
      return;
    }
    theme();
    const tooltipStyle = { backgroundColor: '#1A1D22', borderColor: '#323740', borderWidth: 1, titleColor: '#E8EAED', bodyColor: '#BEC3CA', padding: 10, cornerRadius: 8, displayColors: type === 'doughnut', titleFont: { weight: '600' }, bodyFont: { family: '"JetBrains Mono", Consolas, monospace' } };
    charts.set(id, new window.Chart(document.getElementById(id), {
      type,
      data: { labels, datasets: [{ label: title, data, backgroundColor: colors, hoverBackgroundColor: type === 'doughnut' ? colors : '#4ADE80', borderColor: '#15181C', borderWidth: type === 'doughnut' ? 2 : 0, borderRadius: type === 'bar' ? { topLeft: 4, topRight: 4 } : 0, borderSkipped: 'start', maxBarThickness: 34 }] },
      options: {
        responsive: true, maintainAspectRatio: false, locale: 'ru-RU',
        animation: reducedMotion.matches ? false : { duration: 700, easing: 'easeOutQuart' },
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: tooltipStyle },
        ...(type === 'doughnut' ? { cutout: '68%' } : {
          scales: {
            x: { grid: { display: false }, border: { color: '#323740' }, ticks: { maxRotation: 0, autoSkipPadding: 8, font: { size: 11 } } },
            y: { beginAtZero: true, border: { display: false }, grid: { color: 'rgba(50, 55, 64, 0.55)' }, ticks: { precision: 0, font: { size: 11 } } },
          },
        }),
      },
    }));
  }

  function heatColor(value, max) {
    if (!value) return '';
    return heatSteps[Math.min(heatSteps.length - 1, Math.floor(value / max * heatSteps.length - 1e-9))];
  }

  function heatmap(matrix) {
    const node = document.getElementById('stats-heatmap');
    const max = Math.max(1, ...matrix.flat());
    const cells = [element('span', 'heat-day')];
    for (let hour = 0; hour < 24; hour++) cells.push(element('span', 'heat-hour', String(hour).padStart(2, '0')));
    matrix.forEach((row, weekday) => {
      cells.push(element('span', 'heat-day', weekdayNames[weekday]));
      row.forEach((value, hour) => {
        const cell = element('span', 'heat-cell');
        const color = heatColor(value, max);
        if (color) cell.style.setProperty('--heat', color);
        cell.dataset.tip = `${weekdayNames[weekday]}, ${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59`;
        cell.dataset.value = String(value);
        cell.style.setProperty('--h', String(hour));
        cells.push(cell);
      });
    });
    node.replaceChildren(...cells);
    document.getElementById('stats-heatmap-summary').textContent = matrix.map((row, weekday) => `${weekdayNames[weekday]}: ${row.map((value, hour) => value ? `${hour}ч=${value}` : '').filter(Boolean).join(', ') || 'нет данных'}`).join(' · ');
  }

  // Подсказка для ячеек тепловой карты (Chart.js здесь не используется).
  const heatNode = document.getElementById('stats-heatmap');
  heatNode.addEventListener('mousemove', (event) => {
    const cell = event.target.closest('.heat-cell');
    if (!cell) { tooltip?.remove(); tooltip = null; return; }
    tooltip ??= document.body.appendChild(element('div', 'chart-tooltip'));
    tooltip.replaceChildren(document.createTextNode(`${cell.dataset.tip}: `), element('b', '', cell.dataset.value), document.createTextNode(` ${plural(Number(cell.dataset.value), ['объект', 'объекта', 'объектов'])}`));
    tooltip.style.left = `${Math.min(window.innerWidth - tooltip.offsetWidth - 8, event.clientX + 12)}px`;
    tooltip.style.top = `${event.clientY - 36}px`;
  });
  heatNode.addEventListener('mouseleave', () => { tooltip?.remove(); tooltip = null; });

  function kpis(result) {
    const items = [
      ['Активно сейчас', String(result.active), '', 'Объекты текущей симуляции', 'radar', false],
      ['Всего обнаружено', String(result.detected), '', 'Новые объекты за период', 'detect', false],
      ['Средняя скорость', result.meanSpeed.toFixed(1), 'км/ч', `По ${result.pointCount} измерениям`, 'follow', false],
      ['Максимальная высота', result.maxAltitude.toFixed(0), 'м', 'Среди измерений периода', 'chart', false],
      ['Входов в зоны', String(result.zoneEntries), '', 'События «Вход в зону»', 'zone', true],
    ];
    document.getElementById('stats-kpis').replaceChildren(...items.map(([label, value, unit, note, iconName, alert], index) => {
      const card = element('article', `panel kpi${alert && result.zoneEntries ? ' is-alert' : ''}`);
      card.style.setProperty('--i', String(index));
      const top = element('div', 'kpi-top');
      const badge = element('span', 'kpi-icon');
      badge.append(icon(iconName));
      top.append(element('span', 'kpi-label', label), badge);
      const number = element('strong', 'kpi-value', value);
      if (unit) number.append(element('span', '', unit));
      if (intro) countUp(number.firstChild, value);
      card.append(top, number);
      return card;
    }));
  }

  // Число в KPI плавно набирается от нуля до значения (с тем же числом знаков).
  function countUp(node, text) {
    const target = Number(text), decimals = text.split('.')[1]?.length ?? 0;
    if (!target || reducedMotion.matches) return;
    const start = performance.now(), duration = 800;
    node.nodeValue = (0).toFixed(decimals);
    const frame = (now) => {
      const ratio = Math.min(1, (now - start) / duration);
      node.nodeValue = (target * (1 - (1 - ratio) ** 3)).toFixed(decimals);
      if (ratio < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  function typeLegend(counts) {
    const total = counts.reduce((sum, value) => sum + value, 0);
    document.getElementById('chart-types-legend').replaceChildren(...drone_types.map((type, index) => {
      const item = element('li');
      const swatch = element('i');
      swatch.style.background = typeColors[index];
      item.append(swatch, element('span', '', type.name), element('b', '', String(counts[index])), element('span', '', total ? `${(counts[index] / total * 100).toFixed(1)}%` : '—'));
      return item;
    }));
  }

  function render() {
    if (!intro) view.classList.remove('is-intro');
    const error = document.getElementById('stats-error');
    if (!fromInput.value || !toInput.value || fromInput.value > toInput.value) { error.textContent = 'Задайте корректный период статистики.'; return; }
    const from = new Date(`${fromInput.value}T00:00:00+03:00`).toISOString().replace('.000Z', 'Z');
    const to = new Date(`${toInput.value}T23:59:59+03:00`).toISOString().replace('.000Z', 'Z');
    const result = calculateStats(store.state, from, to, getLiveRows());
    error.textContent = window.Chart ? '' : 'Chart.js не загрузилась из папки vendor/. Числовые данные графиков доступны ниже; перезагрузите страницу.';
    kpis(result);
    chart('chart-days', 'bar', [...result.days.keys()].map((day) => `${day.slice(8)}.${day.slice(5, 7)}`), [...result.days.values()], '#2FA866', 'Обнаружено объектов');
    chart('chart-hours', 'bar', result.hours.map((_, hour) => String(hour).padStart(2, '0')), result.hours, '#2FA866', 'Уникальных объектов');
    chart('chart-altitudes', 'bar', altitudeBins, result.heights, '#2FA866', 'Измерений');
    chart('chart-types', 'doughnut', drone_types.map((type) => type.name), result.types, typeColors, 'Объектов');
    typeLegend(result.types);
    heatmap(result.heat);
  }

  document.querySelectorAll('[data-stats-preset]').forEach((button) => button.addEventListener('click', () => { preset(button.dataset.statsPreset); render(); }));
  [fromInput, toInput].forEach((input) => input.addEventListener('change', () => document.querySelectorAll('[data-stats-preset]').forEach((button) => button.classList.remove('is-active'))));
  document.getElementById('stats-update').addEventListener('click', render);
  // Открытие раздела: та же отрисовка, но с анимацией появления.
  function show() {
    intro = true;
    view.classList.add('is-intro');
    clearTimeout(introTimer);
    introTimer = setTimeout(() => view.classList.remove('is-intro'), 1400);
    try { render(); } finally { intro = false; }
  }

  return { render, show, reset: () => preset('15'), dispose() { charts.forEach((instance) => instance.destroy()); tooltip?.remove(); } };
}
