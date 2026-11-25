// Все зоны и посты вымышленные и не описывают реальную инфраструктуру.
export const APP_VERSION = '2.7.2';
// Версия формата тестовых данных: при её изменении локальный архив браузера создаётся заново.
export const DATA_VERSION = 7;

export const config = Object.freeze({
  center: Object.freeze({ lat: 55.75580, lon: 37.61730 }),
  radius_m: 15000,
  zoom: 12,
  seed: 20261005,
  defaultObjects: 8,
  // lost_after_s: потеря, если нет отметок или объект вне покрытия и по курсу нет поста.
  thresholds: Object.freeze({ altitude_m: 300, speed_kmh: 90, lost_after_s: 30 }),
  // Цвета статусов совпадают с CSS-переменными --st-* в styles.css.
  colors: Object.freeze({ active: '#4ADE80', warning: '#FBBF24', in_zone: '#F87171', lost: '#8A9099', accent: '#4ADE80', zone: '#EF4444' }),
  timeZone: 'Europe/Moscow',
  tiles: Object.freeze({
    // Стандартные тайлы OpenStreetMap; тёмно-зелёный вид задаёт CSS-фильтр класса .basemap.
    // Подложка CARTO без ключа API отдаёт заглушку, поэтому используется OSM.
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    maxZoom: 19,
  }),
});

export const drone_types = Object.freeze([
  Object.freeze({ id: 1, name: 'Квадрокоптер', max_speed: 60, max_altitude: 300 }),
  Object.freeze({ id: 2, name: 'Самолётный', max_speed: 120, max_altitude: 500 }),
  // «Неизвестный» — объект, тип которого не определён; на карте — стрелка со знаком «?».
  Object.freeze({ id: 3, name: 'Неизвестный', max_speed: 100, max_altitude: 450 }),
]);

// scan_phase_deg — начальный угол луча на карте; в таблицу SQLite не входит.
export const observation_posts = Object.freeze([
  Object.freeze({ id: 1, name: 'Пост «Север»', lat: 55.81780, lon: 37.57020, radius_m: 5200, scan_phase_deg: 0 }),
  Object.freeze({ id: 2, name: 'Пост «Восток»', lat: 55.78300, lon: 37.74300, radius_m: 5000, scan_phase_deg: 130 }),
  Object.freeze({ id: 3, name: 'Пост «Юг»', lat: 55.71050, lon: 37.64650, radius_m: 5600, scan_phase_deg: 250 }),
  Object.freeze({ id: 4, name: 'Пост «Запад»', lat: 55.74100, lon: 37.48500, radius_m: 4800, scan_phase_deg: 65 }),
]);

// GeoJSON использует порядок [долгота, широта] и замкнутое внешнее кольцо.
// Шесть зон разной формы лежат внутри покрытия постов (в 2–2,6 км от поста), чтобы
// вход в зону наблюдался лучом: «Альфа» и «Эпсилон» — у поста «Запад», «Бета» — у «Севера»,
// «Гамма» и «Дзета» — у «Востока», «Дельта» — у «Юга».
const ring = (points) => ({ type: 'Polygon', coordinates: [[...points, points[0]]] });
export const zones = Object.freeze([
  Object.freeze({ id: 1, name: 'Зона «Альфа»', alert_level: 'high', polygon_geojson: ring([[37.502, 55.731], [37.516, 55.727], [37.530, 55.732], [37.531, 55.740], [37.517, 55.744], [37.503, 55.739]]) }),
  Object.freeze({ id: 2, name: 'Зона «Бета»', alert_level: 'high', polygon_geojson: ring([[37.578, 55.800], [37.593, 55.794], [37.609, 55.801], [37.600, 55.809], [37.584, 55.810]]) }),
  Object.freeze({ id: 3, name: 'Зона «Гамма»', alert_level: 'high', polygon_geojson: ring([[37.708, 55.766], [37.728, 55.763], [37.738, 55.772], [37.729, 55.779], [37.716, 55.778], [37.712, 55.772]]) }),
  Object.freeze({ id: 4, name: 'Зона «Дельта»', alert_level: 'high', polygon_geojson: ring([[37.660, 55.692], [37.672, 55.688], [37.685, 55.692], [37.686, 55.700], [37.676, 55.705], [37.663, 55.702]]) }),
  Object.freeze({ id: 5, name: 'Зона «Эпсилон»', alert_level: 'high', polygon_geojson: ring([[37.452, 55.716], [37.470, 55.714], [37.476, 55.724], [37.462, 55.730], [37.450, 55.725]]) }),
  Object.freeze({ id: 6, name: 'Зона «Дзета»', alert_level: 'high', polygon_geojson: ring([[37.755, 55.795], [37.772, 55.792], [37.778, 55.802], [37.760, 55.806]]) }),
]);
