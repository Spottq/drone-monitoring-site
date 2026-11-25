import { config, zones } from './config.js';
import { createMap } from './map.js';
import { headingDelta, normalizeHeading, pointInPolygon } from './utils/geo.js';
import { download, element, formatDuration, formatTime, icon, inputTime, isoSecond, localInput, plural, postCode } from './utils/ui.js';
import { serializeTrack } from './utils/export.js';

// Двоичный поиск не перебирает весь трек при каждом кадре воспроизведения.
export function pointAt(points, timestamp) {
  if (!points.length || timestamp < Date.parse(points[0].ts)) return null;
  let low = 0, high = points.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Date.parse(points[middle].ts) <= timestamp) low = middle;
    else high = middle - 1;
  }
  const a = points[low], b = points[low + 1];
  // Разрыв больше 30 с не заполняется придуманным движением.
  if (!b || Date.parse(b.ts) - Date.parse(a.ts) > 30000) return { ...a };
  const ratio = (timestamp - Date.parse(a.ts)) / (Date.parse(b.ts) - Date.parse(a.ts));
  const point = { ...a };
  for (const key of ['lat', 'lon', 'altitude_m', 'speed_kmh']) point[key] = a[key] + (b[key] - a[key]) * ratio;
  point.heading_deg = normalizeHeading(a.heading_deg + headingDelta(a.heading_deg, b.heading_deg) * ratio);
  return point;
}

// Статус вычисляется для выбранного исторического момента, а не берётся из итоговой строки drones.
export function historyRows(store, ids, timestamp) {
  const rows = [];
  for (const id of ids) {
    const drone = store.state.drones.get(id), points = store.state.tracks.get(id) ?? [];
    if (!drone || timestamp < Date.parse(drone.first_seen) || timestamp > Date.parse(drone.last_seen) + 40000) continue;
    const point = pointAt(points, timestamp);
    if (!point) continue;
    const status = timestamp - Date.parse(point.ts) > 30000 ? 'lost'
      : zones.some((zone) => pointInPolygon(point, zone.polygon_geojson)) ? 'in_zone'
        : point.altitude_m > config.thresholds.altitude_m || point.speed_kmh > config.thresholds.speed_kmh ? 'warning' : 'active';
    rows.push({ ...drone, status, point });
  }
  return rows;
}

export function createHistory(store, onError) {
  const selection = document.getElementById('history-drone');
  const from = document.getElementById('history-from'), to = document.getElementById('history-to');
  const timeline = document.getElementById('history-timeline');
  const play = document.getElementById('history-play');
  const speed = document.getElementById('history-speed');
  const body = document.getElementById('history-table-body');
  const pageSize = 100;
  let controller = null, ids = [], points = [], start = 0, end = 0, cursor = 0, frameId = null, page = 0;
  let entered = false, loadedDroneCount = -1, currentRow = null;

  function setPlaying(playing) {
    play.replaceChildren(icon(playing ? 'pause' : 'play'));
    play.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
  }
  function stop() { clearInterval(frameId); frameId = null; setPlaying(false); }

  function options() {
    if (loadedDroneCount === store.state.drones.size) return;
    const selected = selection.value;
    selection.replaceChildren(new Option('Все объекты', ''));
    [...store.state.drones.values()].sort((a, b) => b.first_seen.localeCompare(a.first_seen))
      .forEach((drone) => selection.append(new Option(`${drone.code} · ${formatTime(drone.first_seen)}`, String(drone.id))));
    selection.value = store.state.drones.has(Number(selected)) ? selected : '';
    loadedDroneCount = store.state.drones.size;
  }

  function summary() {
    const node = document.getElementById('history-summary');
    const objects = new Set(points.map((point) => point.drone_id)).size;
    node.replaceChildren(...[['Точек', points.length], ['Объектов', objects], ['Длительность', end > start ? formatDuration((end - start) / 1000) : '—']].map(([label, value]) => {
      const box = element('div');
      box.append(element('dt', '', label), element('dd', '', String(value)));
      return box;
    }));
  }

  function renderTable() {
    body.replaceChildren();
    const pages = Math.max(1, Math.ceil(points.length / pageSize));
    page = Math.max(0, Math.min(page, pages - 1));
    if (!points.length) {
      const row = element('tr');
      const cell = element('td', 'empty-cell', 'За выбранный период точек нет. Выберите другой период или объект.');
      cell.colSpan = 8;
      row.append(cell);
      body.append(row);
    }
    for (const point of points.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = element('tr');
      tr.dataset.ts = point.ts;
      tr.dataset.droneId = point.drone_id;
      for (const value of [store.state.drones.get(point.drone_id)?.code, formatTime(point.ts), point.lat.toFixed(5), point.lon.toFixed(5), point.altitude_m.toFixed(1), point.speed_kmh.toFixed(1), point.heading_deg.toFixed(1), postCode(point.post_id)]) tr.append(element('td', '', value));
      body.append(tr);
    }
    currentRow = null;
    document.getElementById('history-point-count').textContent = `${points.length} ${plural(points.length, ['точка', 'точки', 'точек'])} · страница ${page + 1} из ${pages}`;
    document.getElementById('history-prev').disabled = page === 0;
    document.getElementById('history-next').disabled = (page + 1) * pageSize >= points.length;
    document.querySelectorAll('[data-export]').forEach((button) => { button.disabled = !points.length; });
  }

  function frame() {
    timeline.value = Math.round((cursor - start) / 1000);
    timeline.style.setProperty('--fill', `${end > start ? (cursor - start) / (end - start) * 100 : 0}%`);
    document.getElementById('history-current').textContent = formatTime(cursor);
    const rows = historyRows(store, ids, cursor);
    document.getElementById('history-visible').textContent = `${rows.length} ${plural(rows.length, ['объект', 'объекта', 'объектов'])} в этот момент`;
    controller?.renderDrones(rows, store.state.tracks, { time: isoSecond(cursor), selectedId: Number(selection.value) || null, animate: false, trackMinutes: 30 });
  }

  function load({ fit = true } = {}) {
    stop();
    options();
    const a = inputTime(from.value), b = inputTime(to.value);
    if (!a || !b || a > b) { onError('Для истории задайте корректное начало и конец периода.'); return; }
    start = Date.parse(a); end = Date.parse(b); cursor = start;
    ids = selection.value ? [Number(selection.value)] : [...store.state.drones.keys()];
    const selected = new Set(ids);
    points = store.state.track_points.filter((point) => selected.has(point.drone_id) && point.ts >= a && point.ts <= b);
    // Кадры начинаются с первой точки периода, чтобы карта не была пустой.
    if (points.length) cursor = Math.max(start, Date.parse(points[0].ts));
    page = 0;
    timeline.max = Math.max(0, Math.floor((end - start) / 1000));
    play.disabled = !points.length || end <= start;
    timeline.disabled = !points.length;
    document.getElementById('history-start-label').textContent = formatTime(start);
    document.getElementById('history-end-label').textContent = formatTime(end);
    // Полные треки периода показываются пунктиром, если объектов немного.
    const byDrone = new Map();
    for (const point of points) { if (!byDrone.has(point.drone_id)) byDrone.set(point.drone_id, []); byDrone.get(point.drone_id).push(point); }
    controller?.setGhostTracks(byDrone.size <= 25 ? [...byDrone.values()] : []);
    if (fit && points.length) controller?.fitPoints(points);
    summary(); renderTable(); frame();
  }

  // Период по умолчанию — последние 15 минут с данными: текущая симуляция или последний архивный сеанс.
  function setPreset(name) {
    const all = store.state.track_points;
    const latest = all.length ? Date.parse(all.at(-1).ts) : Date.now();
    const drone = store.state.drones.get(Number(selection.value));
    if (name === 'all') {
      from.value = localInput(drone ? drone.first_seen : all[0]?.ts ?? Date.now());
      to.value = localInput(drone ? Date.parse(drone.last_seen) + 40000 : latest);
    } else if (name === 'today') {
      const moscow = new Date(latest + 3 * 3600000);
      from.value = localInput(Date.UTC(moscow.getUTCFullYear(), moscow.getUTCMonth(), moscow.getUTCDate()) - 3 * 3600000);
      to.value = localInput(latest);
    } else {
      const minutes = name === '1h' ? 60 : 15;
      const anchor = drone ? Date.parse(drone.last_seen) + 40000 : latest;
      from.value = localInput(anchor - minutes * 60000);
      to.value = localInput(anchor);
    }
    document.querySelectorAll('[data-history-preset]').forEach((button) => button.classList.toggle('is-active', button.dataset.historyPreset === name));
    load();
  }

  function enter() {
    options();
    if (!controller) {
      controller = createMap(document.getElementById('history-map'), { onNotice(message, visible) { const node = document.getElementById('history-map-notice'); node.textContent = message; node.hidden = !visible; } });
    }
    requestAnimationFrame(() => controller?.refresh());
    if (!entered) { entered = true; setPreset('15m'); }
  }

  selection.addEventListener('change', () => {
    const drone = store.state.drones.get(Number(selection.value));
    if (drone) { from.value = localInput(drone.first_seen); to.value = localInput(Date.parse(drone.last_seen) + 40000); }
    document.querySelectorAll('[data-history-preset]').forEach((button) => button.classList.remove('is-active'));
    if (drone) load(); else setPreset('15m');
  });
  document.querySelectorAll('[data-history-preset]').forEach((button) => button.addEventListener('click', () => setPreset(button.dataset.historyPreset)));
  document.getElementById('history-load').addEventListener('click', () => {
    document.querySelectorAll('[data-history-preset]').forEach((button) => button.classList.remove('is-active'));
    load();
  });
  timeline.addEventListener('input', () => { stop(); cursor = start + Number(timeline.value) * 1000; frame(); });
  play.addEventListener('click', () => {
    if (frameId) { stop(); return; }
    if (cursor >= end) cursor = start;
    setPlaying(true);
    let previous = performance.now();
    // Около 30 кадров в секунду: маркеры движутся плавно при любой скорости воспроизведения.
    frameId = setInterval(() => {
      const now = performance.now();
      cursor = Math.min(end, cursor + (now - previous) * Number(speed.value));
      previous = now;
      frame();
      if (cursor >= end) stop();
    }, 33);
  });
  body.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-ts]');
    if (!row) return;
    stop();
    currentRow?.classList.remove('is-current');
    row.classList.add('is-current');
    currentRow = row;
    cursor = Date.parse(row.dataset.ts);
    frame();
  });
  document.getElementById('history-prev').addEventListener('click', () => { page -= 1; renderTable(); });
  document.getElementById('history-next').addEventListener('click', () => { page += 1; renderTable(); });
  document.querySelectorAll('[data-export]').forEach((button) => button.addEventListener('click', () => {
    const format = button.dataset.export;
    const code = store.state.drones.get(Number(selection.value))?.code ?? 'all';
    const stamp = from.value.replaceAll(':', '-').replace('T', '_');
    download(`test-track_${code}_${stamp}.${format}`, serializeTrack(points, store.state.drones, format), format === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8');
  }));

  return {
    enter, leave: stop,
    jump(id, ts) {
      enter();
      options();
      selection.value = String(id);
      from.value = localInput(Date.parse(ts) - 60000); to.value = localInput(Date.parse(ts) + 60000);
      document.querySelectorAll('[data-history-preset]').forEach((button) => button.classList.remove('is-active'));
      load({ fit: false });
      cursor = Date.parse(ts); frame();
      requestAnimationFrame(() => controller?.focusDrone(id, { zoom: 14 }));
    },
    reset() { stop(); entered = false; loadedDroneCount = -1; selection.value = ''; },
    dispose() { stop(); controller?.dispose(); },
  };
}
