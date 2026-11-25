import { csvValue } from './ui.js';

export const trackColumns = ['id', 'drone_id', 'code', 'ts', 'lat', 'lon', 'altitude_m', 'speed_kmh', 'heading_deg', 'post_id'];

// Сериализация отделена от скачивания: выгружается весь выбранный период, а не страница таблицы.
export function serializeTrack(points, drones, format) {
  const rows = points.map((point) => ({ ...point, code: drones.get(point.drone_id)?.code ?? '' }));
  if (format === 'json') return JSON.stringify(rows, null, 2);
  if (format !== 'csv') throw new Error('Неизвестный формат экспорта.');
  return '\uFEFF' + [trackColumns.join(','), ...rows.map((row) => trackColumns.map((key) => csvValue(row[key])).join(','))].join('\r\n');
}
