import { config, drone_types, observation_posts, zones } from '../config.js';

export const statusNames = { active: 'Активен', warning: 'Предупреждение', in_zone: 'В зоне', lost: 'Потерян' };
export const eventNames = { detected: 'Обнаружение', zone_enter: 'Вход в зону', zone_exit: 'Выход из зоны', threshold_exceeded: 'Превышение порога', lost: 'Потеря объекта' };
export const eventIcons = { detected: 'detect', zone_enter: 'enter', zone_exit: 'exit', threshold_exceeded: 'alert', lost: 'signal-off' };

const formatter = new Intl.DateTimeFormat('ru-RU', { timeZone: config.timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const clockFormatter = new Intl.DateTimeFormat('ru-RU', { timeZone: config.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

// Формат задания: ДД.ММ.ГГГГ ЧЧ:ММ:СС, московское время.
export function formatTime(value) { return value ? formatter.format(new Date(value)).replace(', ', ' ') : '—'; }
export function formatClock(value) { return value ? clockFormatter.format(new Date(value)) : '—'; }
// Таймер в формате М:СС.
export function formatCountdown(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
// Форма слова после числа: plural(752, ['точка', 'точки', 'точек']) → «точки».
export function plural(count, [one, few, many]) {
  const mod10 = count % 10, mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), rest = total % 60;
  return hours ? `${hours} ч ${minutes} мин` : `${minutes} мин ${String(rest).padStart(2, '0')} с`;
}
// Москва живёт по UTC+3 без перехода на летнее время, поэтому смещение постоянное.
export function localInput(value) { return new Date(new Date(value).getTime() + 3 * 3600000).toISOString().slice(0, 19); }
export function inputTime(value) { return value ? new Date(`${value}+03:00`).toISOString().replace(/\.\d{3}Z$/, 'Z') : null; }
export function isoSecond(value) { return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z'); }

export const typeName = (id) => drone_types.find((type) => type.id === id)?.name ?? 'Неизвестный тип';
export const postName = (id) => observation_posts.find((post) => post.id === id)?.name ?? null;
export const zoneName = (id) => zones.find((zone) => zone.id === id)?.name ?? null;
export const postCode = (id) => id ? `П-${String(id).padStart(2, '0')}` : '—';

export function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}
// Запись в DOM только при изменении: при ×10 карточки обновляются 10 раз в секунду.
export function setText(node, text) {
  const value = String(text);
  if (node.textContent !== value) node.textContent = value;
}
export function icon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export function csvValue(value) {
  const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

// Запускает (или перезапускает) разовую CSS-анимацию: класс снимается, когда она закончится.
export function flash(node, className) {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
  const done = (event) => {
    if (event.target !== node) return;
    node.classList.remove(className);
    node.removeEventListener('animationend', done);
  };
  node.addEventListener('animationend', done);
}
