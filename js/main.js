// Точка входа: создаёт хранилище, источник данных и экраны, связывает их между собой.
import { DATA_VERSION, config, observation_posts, zones } from './config.js';
import { createMap } from './map.js';
import { createRadarTracker } from './radar.js';
import { loadUavIcons, getRadarIcon } from './uavIcons.js';
import { createDataSource } from './dataSource.js';
import { createStore } from './store.js';
import { createCards } from './cards.js';
import { createDetails } from './details.js';
import { createFilters } from './filters.js';
import { createEvents, createToasts } from './events.js';
import { createHistory } from './history.js';
import { createStats, ensureHistory } from './stats.js';
import { createLayout } from './layout.js';
import { createTabLock } from './tabLock.js';
import { distance, pointInPolygon } from './utils/geo.js';
import { element, formatClock, formatTime, icon, isoSecond, setText } from './utils/ui.js';

const $ = (id) => document.getElementById(id);
const source = createDataSource();
const radar = createRadarTracker(observation_posts);
let store = null, filters = null, cards = null, details = null, eventsUI = null, toasts = null, historyUI = null, statsUI = null;
let selectedId = null, following = false, resumeAfterHistory = false;
let showAllTracks = true, trackMinutes = 5;
let settingsTimer = null, statsTimer = null, radarFrame = null, radarLastFrame = null;

function appMessage(message, error = false) {
  const node = $('app-message');
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle('is-error', error);
}
function reportError(error) {
  appMessage(typeof error === 'string' ? error : error?.message ?? 'Неизвестная ошибка', true);
}
const simSpeed = () => Number(document.querySelector('input[name=sim-speed]:checked')?.value ?? 1);

await loadUavIcons().catch(reportError);

// ---------- Каркас: вкладки и выдвижные панели ----------
const layout = createLayout({
  beforeViewChange(previous, next) {
    // История работает со стабильным набором данных: симулятор на это время ставится на паузу.
    if (previous === 'history') {
      historyUI?.leave();
      if (resumeAfterHistory) source.start();
      resumeAfterHistory = false;
    }
    if (next === 'history') {
      resumeAfterHistory = source.isRunning();
      source.pause();
    }
  },
  onViewChange(name) {
    if (name === 'monitoring') requestAnimationFrame(() => mapController?.refresh());
    if (name === 'history') historyUI?.enter();
    if (name === 'stats') statsUI?.show();
    if (name === 'events') eventsUI?.render(true);
    renderLive();
  },
});

// ---------- Оперативная карта ----------
const notice = $('map-notice');
function displayNotice(message, visible) {
  notice.replaceChildren();
  notice.hidden = !visible;
  if (!visible) return;
  const reload = element('button', 'button', 'Перезагрузить страницу');
  reload.type = 'button';
  reload.addEventListener('click', () => window.location.reload());
  notice.append(element('p', '', message), reload);
}
const mapController = createMap($('map'), {
  radar: true,
  onNotice: displayNotice,
  onDetails: (id) => selectDrone(id, { fly: false }),
  onUserMove: () => details?.stopFollowing(),
});
mapController?.setRadarAngles(radar.angles());

// Объекты, существующие в симуляторе сейчас (включая ещё не зафиксированные постами).
function liveRows() {
  if (!store) return [];
  return source.activeIds().map((id) => {
    const drone = store.state.drones.get(id);
    return drone ? { ...drone, point: store.latest(id) } : null;
  }).filter((row) => row?.point);
}

// Трек для карты: посекундные точки полёта в покрытии постов, начиная с первой фиксации.
// Участки вне покрытия не рисуются (их никто не видел) — разрыв соединяется прямой.
function trails(rows) {
  const result = new Map();
  for (const row of rows) {
    const first = radar.tracks().get(row.id)?.[0]?.ts ?? row.radar_fix_at;
    const last = row.reckoned || row.status === 'lost' ? row.radar_fix_at : row.point.ts;
    result.set(row.id, (store.state.tracks.get(row.id) ?? []).filter((point) => point.post_id !== null && point.ts >= first && point.ts <= last));
  }
  return result;
}

function renderObserved() {
  if (!store || !filters) return;
  const fixed = radar.rows();
  const visible = filters.apply(fixed);
  const visibleIds = new Set(visible.map((row) => row.id));
  const moving = radar.motionRows().filter((row) => visibleIds.has(row.id));
  const outside = new Map(moving.map((row) => [row.id, row.outOfCoverage]));
  cards.render(visible.map((row) => ({ ...row, outOfCoverage: outside.get(row.id) ?? null })), selectedId);
  mapController?.renderDrones(moving, trails(moving), {
    selectedId, showAllTracks, time: source.simulationTime(), trackMinutes,
    animate: source.isRunning(), animationSpeed: simSpeed(),
  });
  const counts = { active: 0, warning: 0, in_zone: 0, lost: 0 };
  visible.forEach((row) => { counts[row.status] += 1; });
  for (const [status, count] of Object.entries(counts)) setText($(`count-${status}`), count);
  setText($('visible-count'), `Показано ${visible.length} из ${fixed.length}`);
  setText($('pane-drone-count'), visible.length);
  setText($('mobile-object-count'), visible.length);
  updateZoneCounts(visible);
  if (selectedId !== null) {
    const row = radar.motionRows().find((item) => item.id === selectedId);
    if (!row) clearSelection();
    else {
      details.update(row, radar.tracks().get(selectedId) ?? []);
      if (following) mapController?.follow(selectedId);
    }
  }
}

function renderLive() {
  if (!store || !filters) return;
  radar.updateRows(liveRows());
  renderObserved();
  const running = source.isRunning(), time = source.simulationTime();
  const state = running ? 'running' : 'paused';
  $('sim-state').dataset.state = state;
  setText($('sim-state'), running ? 'Симуляция работает' : 'Симуляция на паузе');
  setText($('sim-clock'), formatTime(time));
  $('sim-badge').dataset.state = state;
  setText($('sim-badge-label'), running ? `Симуляция ×${simSpeed()}` : 'Пауза');
  setText($('sim-badge-time'), formatClock(time));
  const start = $('sim-start');
  if (start.dataset.state !== state) {
    start.dataset.state = state;
    start.replaceChildren(icon(running ? 'pause' : 'play'), element('span', '', running ? 'Пауза' : 'Старт'));
  }
  $('sim-add').disabled = source.activeIds().length >= Number($('sim-count').value);
  const view = layout.currentView();
  if (view === 'events') eventsUI?.render();
  eventsUI?.track(view === 'events');
}

// ---------- Выбор объекта и панель «Подробнее» ----------
function selectDrone(id, { fly = true } = {}) {
  selectedId = Number(id);
  layout.closePanel(false);
  const row = radar.motionRows().find((item) => item.id === selectedId);
  if (row) details.show(row, radar.tracks().get(selectedId) ?? []);
  renderLive();
  if (fly) mapController?.focusDrone(selectedId, { openPopup: false });
  else mapController?.closePopups();
}
function clearSelection() {
  selectedId = null;
  details?.hide();
}

// ---------- Списки зон и постов ----------
function sceneButton(className, glyph, title, subtitle, meta) {
  const button = element('button', `scene-item ${className}`);
  button.type = 'button';
  button.disabled = !mapController;
  const content = element('span', 'scene-content');
  content.append(element('strong', '', title), element('small', '', subtitle));
  const metaNode = element('span', 'scene-meta', meta);
  button.append(glyph, content, metaNode);
  return { button, metaNode };
}
function selectSceneItem(button) {
  document.querySelectorAll('.scene-item').forEach((item) => item.classList.toggle('is-selected', item === button));
}
const zoneMeta = new Map();
// Пост, в покрытии которого лежит зона (по первой вершине полигона).
function zonePost(zone) {
  const [lon, lat] = zone.polygon_geojson.coordinates[0][0];
  return observation_posts.find((post) => distance(post, { lat, lon }) <= post.radius_m)?.name ?? '';
}
for (const zone of zones) {
  const { button, metaNode } = sceneButton('zone-item', icon('zone', 'icon zone-glyph'), zone.name, zonePost(zone), `З-${String(zone.id).padStart(2, '0')}`);
  zoneMeta.set(zone.id, metaNode);
  button.addEventListener('click', () => {
    layout.closePanel(false);
    setZonesVisible(true);
    selectSceneItem(button);
    mapController.focusZone(zone.id);
  });
  $('zone-list').append(button);
}
function updateZoneCounts(rows) {
  for (const zone of zones) {
    const inside = rows.filter((row) => row.status === 'in_zone' && pointInPolygon(row.point, zone.polygon_geojson)).length;
    const node = zoneMeta.get(zone.id);
    setText(node, inside ? `${inside} внутри` : `З-${String(zone.id).padStart(2, '0')}`);
    node.classList.toggle('is-busy', inside > 0);
  }
}
for (const post of observation_posts) {
  const stationIcon = getRadarIcon() ?? icon('post');
  stationIcon.classList.add('icon', 'radar-station-icon');
  const { button } = sceneButton('post-item', stationIcon, post.name, `${post.lat.toFixed(5)}, ${post.lon.toFixed(5)}`, `R ${(post.radius_m / 1000).toFixed(1)} км`);
  button.addEventListener('click', () => {
    layout.closePanel(false);
    $('layer-posts').checked = true;
    mapController.setLayerVisible('posts', true);
    selectSceneItem(button);
    mapController.focusPost(post.id);
  });
  $('post-list').append(button);
}

// ---------- Слои и кнопки карты ----------
function setZonesVisible(visible) {
  $('layer-zones').checked = visible;
  const button = $('toggle-zones');
  button.setAttribute('aria-pressed', String(visible));
  // На узких экранах подпись скрыта, поэтому то же действие показывается во всплывающей подсказке.
  button.title = button.querySelector('span').textContent = visible ? 'Скрыть зоны' : 'Показать зоны';
  mapController?.setLayerVisible('zones', visible);
}
function setTracksVisible(visible) {
  showAllTracks = visible;
  $('layer-tracks').checked = visible;
  const button = $('show-tracks');
  button.setAttribute('aria-pressed', String(visible));
  button.querySelector('span').textContent = visible ? 'Все треки' : 'Трек выбранного';
}
$('layer-zones').addEventListener('change', (event) => setZonesVisible(event.target.checked));
$('toggle-zones').addEventListener('click', () => setZonesVisible(!$('layer-zones').checked));
$('layer-posts').addEventListener('change', (event) => mapController?.setLayerVisible('posts', event.target.checked));
$('layer-boundary').addEventListener('change', (event) => mapController?.setLayerVisible('boundary', event.target.checked));
$('layer-tracks').addEventListener('change', (event) => { setTracksVisible(event.target.checked); renderLive(); settingsChanged(); });
$('show-tracks').addEventListener('click', () => { setTracksVisible(!showAllTracks); renderLive(); settingsChanged(); });
$('track-minutes').addEventListener('change', (event) => { trackMinutes = Number(event.target.value); renderLive(); settingsChanged(); });
$('center-map').addEventListener('click', () => {
  selectSceneItem(null);
  details?.stopFollowing();
  mapController?.center();
});
if (!mapController) document.querySelectorAll('.map-toolbar button, .switch').forEach((control) => { control.disabled = true; });

// ---------- Радарные лучи: фиксация объектов при проходе луча ----------
// Таймер (~30 кадров/с), а не requestAnimationFrame: кадры анимации не приходят, пока
// страница не отрисовывается, а луч должен вращаться вместе с модельным временем.
function scanRadars() {
  const now = performance.now();
  const elapsed = radarLastFrame === null ? 0 : now - radarLastFrame;
  radarLastFrame = now;
  if (!source.isRunning()) return;
  const hits = radar.advance(elapsed, simSpeed());
  if (document.hidden) { if (hits.length) renderObserved(); return; }
  mapController?.setRadarAngles(radar.angles());
  if (hits.length) renderObserved();
  else mapController?.setEstimatedIds(new Set(radar.motionRows().filter((row) => row.estimated).map((row) => row.id)));
}
radarFrame = setInterval(scanRadars, 33);

// ---------- Настройки и управление симулятором ----------
async function persistSettings() {
  if (!store || !filters) return;
  await store.saveBatch({}, { filters: filters.values(), maxObjects: Number($('sim-count').value), simSpeed: simSpeed(), showAllTracks, trackMinutes });
}
function settingsChanged() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => persistSettings().catch(reportError), 250);
}
// Сброс повторяет демонстрацию с тем же seed (config.seed или сохранённым), начиная с текущего времени.
function simulationOptions() {
  const seed = store.state.meta.get('seed') ?? config.seed;
  return { seed, startTime: isoSecond(Date.now()), maxObjects: Number($('sim-count').value), ...store.nextIds() };
}
function controlsReady(ready) {
  $('sim-controls').disabled = !ready;
  $('filter-controls').disabled = !ready;
}
function setSpeedControl(value) {
  const input = document.querySelector(`input[name=sim-speed][value="${value}"]`) ?? document.querySelector('input[name=sim-speed][value="1"]');
  input.checked = true;
}
function paintRange(input) { input.style.setProperty('--fill', `${(input.value - input.min) / (input.max - input.min) * 100}%`); }

$('sim-start').addEventListener('click', () => {
  if (source.isRunning()) source.pause(); else source.start();
  renderLive();
});
document.querySelectorAll('input[name=sim-speed]').forEach((input) => input.addEventListener('change', () => { source.setSpeed(simSpeed()); renderLive(); settingsChanged(); }));
$('sim-count').addEventListener('input', (event) => {
  $('sim-count-value').textContent = event.target.value;
  paintRange(event.target);
  source.setMaxObjects(event.target.value).then(() => { renderLive(); settingsChanged(); }).catch(reportError);
});
$('sim-add').addEventListener('click', () => source.addDrone().catch(reportError));
$('sim-reset').addEventListener('click', async () => {
  try {
    const options = simulationOptions();
    source.pause(); await source.idle(); controlsReady(false);
    radar.reset();
    mapController?.setRadarAngles(radar.angles());
    clearTimeout(settingsTimer);
    clearSelection();
    toasts.clear();
    appMessage('Сброс локальных тестовых наблюдений и создание архива…');
    await store.clear();
    historyUI.reset(); statsUI.reset(); eventsUI.reset();
    await ensureHistory(store, options.seed, (day, total) => appMessage(`Создание тестового архива: ${day} из ${total} дней…`));
    await source.reset({ ...options, ...store.nextIds() });
    await store.saveBatch({}, { seed: options.seed, startTime: options.startTime });
    await persistSettings();
    source.setSpeed(simSpeed());
    source.start(); controlsReady(true); appMessage(''); renderLive();
  } catch (error) { reportError(error); controlsReady(Boolean(store)); }
});

function openEvent(event) {
  if (source.activeIds().includes(event.drone_id) && radar.rows().some((row) => row.id === event.drone_id)) {
    filters.reset();
    layout.selectView('monitoring', true);
    selectDrone(event.drone_id);
  } else {
    layout.selectView('history', true);
    historyUI.jump(event.drone_id, event.ts);
  }
}

// Полёты прошлого сеанса (вкладка была закрыта или перезагружена) завершаются событием потери,
// иначе в базе они навсегда остались бы «активными».
async function closeOrphanFlights() {
  const orphans = [...store.state.drones.values()].filter((drone) => drone.status !== 'lost');
  if (!orphans.length) return;
  let { nextEventId } = store.nextIds();
  const batch = { drones: [], detection_events: [] };
  for (const drone of orphans) {
    const ts = new Date(Date.parse(drone.last_seen) + 31000).toISOString().replace('.000Z', 'Z');
    batch.drones.push({ ...drone, status: 'lost' });
    batch.detection_events.push({ id: nextEventId++, drone_id: drone.id, ts, event_type: 'lost', zone_id: null, post_id: null, details: {} });
  }
  await store.saveBatch(batch);
}

async function boot() {
  try {
    store = await createStore();
    // Архив старого формата (другие маршруты и посты) пересоздаётся: все данные тестовые.
    if (store.state.meta.get('history_seeded') && store.state.meta.get('data_version') !== DATA_VERSION) {
      appMessage('Формат тестовых данных обновлён — локальный архив создаётся заново…');
      const keep = Object.fromEntries(['filters', 'maxObjects', 'simSpeed', 'showAllTracks', 'trackMinutes', 'seed'].filter((key) => store.state.meta.has(key)).map((key) => [key, store.state.meta.get(key)]));
      await store.clear();
      await store.saveBatch({}, keep);
    }
    await closeOrphanFlights();
    const seed = store.state.meta.get('seed') ?? config.seed;
    await ensureHistory(store, seed, (day, total) => appMessage(`Первый запуск: создано ${day} из ${total} дней тестового архива…`));
    const maximum = store.state.meta.get('maxObjects') ?? config.defaultObjects;
    $('sim-count').value = maximum;
    $('sim-count-value').textContent = maximum;
    paintRange($('sim-count'));
    setSpeedControl(store.state.meta.get('simSpeed') ?? 1);
    setTracksVisible(store.state.meta.get('showAllTracks') ?? true);
    trackMinutes = store.state.meta.get('trackMinutes') ?? 5;
    $('track-minutes').value = trackMinutes;
    filters = createFilters(() => { renderLive(); settingsChanged(); }, store.state.meta.get('filters'));
    cards = createCards($('drone-list'), (id) => selectDrone(id));
    details = createDetails($('drone-details'), {
      store,
      onClose: () => { clearSelection(); renderLive(); },
      onHistory: (id) => { const drone = store.state.drones.get(id); layout.selectView('history', true); historyUI.jump(id, drone?.last_seen ?? new Date().toISOString()); },
      onFollow: (value) => { following = value; if (value && selectedId !== null) mapController?.follow(selectedId); },
    });
    historyUI = createHistory(store, reportError);
    statsUI = createStats(store, liveRows);
    eventsUI = createEvents(store, openEvent);
    toasts = createToasts($('toast-region'), (id) => { layout.selectView('monitoring'); if (radar.rows().some((row) => row.id === id)) selectDrone(id); });
    source.subscribe(async (batch) => {
      await store.saveBatch(batch);
      renderLive();
      // Уведомления только о том, что оператор видит на карте.
      const observed = new Set(radar.rows().map((row) => row.id));
      for (const event of batch.detection_events) {
        if (observed.has(event.drone_id)) toasts.push(event, store.state.drones.get(event.drone_id)?.code ?? `#${event.drone_id}`);
      }
    });
    source.setErrorHandler((error) => { reportError(`Симуляция остановлена: ${error.message}`); renderLive(); });
    // Перезагрузка создаёт новые полёты с уникальными ID; сохранённая история остаётся.
    await source.initialize({ seed, startTime: new Date().toISOString(), maxObjects: maximum, ...store.nextIds() });
    source.setSpeed(simSpeed());
    if (layout.currentView() !== 'history') source.start();
    eventsUI.reset();
    controlsReady(true); appMessage(''); renderLive();
    statsTimer = setInterval(() => { if (layout.currentView() === 'stats') statsUI.render(); }, 5000);
    layout.openFromHash();
  } catch (error) {
    reportError(`Не удалось подготовить проект: ${error.message}. Проверьте доступ к IndexedDB и перезагрузите страницу.`);
  }
}
// ---------- Одна вкладка — один симулятор ----------
const tabLock = createTabLock();
const TAKEOVER_KEY = 'drone-monitoring-takeover';
function showTabLock(title, text, action, onAction) {
  setText($('tab-lock-title'), title);
  setText($('tab-lock-text'), text);
  const button = $('tab-lock-action');
  button.hidden = !action;
  button.disabled = false;
  setText(button, action ?? '');
  button.onclick = onAction;
  $('tab-lock').hidden = false;
  if (action) button.focus();
}
function takeoverHere() {
  tabLock.requestTakeover();
  $('tab-lock-action').disabled = true;
  setText($('tab-lock-text'), 'Ожидание остановки симуляции в другой вкладке…');
}
// Другая вкладка забрала симулятор: останавливаемся и сохраняем настройки до освобождения блокировки.
tabLock.onTakeover(async () => {
  source.pause();
  await source.idle();
  renderLive();
  await persistSettings().catch(() => {});
  clearInterval(statsTimer);
  controlsReady(false);
  clearSelection();
  store?.close();
  store = null;
  showTabLock('Симуляция перенесена в другую вкладку',
    'Здесь она остановлена, чтобы две вкладки не создавали объекты с одинаковыми ID. История сохранена и доступна в активной вкладке.',
    'Вернуть в эту вкладку',
    () => { try { sessionStorage.setItem(TAKEOVER_KEY, '1'); } catch { /* приватный режим */ } window.location.reload(); });
});
tabLock.acquire({
  onWaiting() {
    appMessage('');
    let pending = false;
    try { pending = sessionStorage.getItem(TAKEOVER_KEY) === '1'; sessionStorage.removeItem(TAKEOVER_KEY); } catch { /* приватный режим */ }
    showTabLock('Симуляция уже открыта в другой вкладке',
      'Две работающие вкладки одного адреса создавали бы объекты с одинаковыми ID. Закройте другую вкладку — эта запустится сама — или перенесите симуляцию сюда.',
      tabLock.canTakeover() ? 'Работать в этой вкладке' : null,
      takeoverHere);
    if (pending) takeoverHere();
  },
}).catch(() => null).then(() => {
  try { sessionStorage.removeItem(TAKEOVER_KEY); } catch { /* приватный режим */ }
  $('tab-lock').hidden = true;
  boot();
});

window.addEventListener('pagehide', (event) => {
  // bfcache сохраняет живую страницу; освобождаем ресурсы только при полном уходе.
  if (event.persisted) return;
  layout.dispose();
  clearInterval(statsTimer);
  clearTimeout(settingsTimer);
  clearInterval(radarFrame);
  source.dispose(); historyUI?.dispose(); statsUI?.dispose(); store?.close();
  mapController?.dispose();
  tabLock.dispose();
});
