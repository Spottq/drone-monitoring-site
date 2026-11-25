import { config } from './config.js';
import { getUavIcon, unknownBadge } from './uavIcons.js';
import { element, flash, formatCountdown, formatDuration, formatTime, icon, postName, setText, statusNames, typeName } from './utils/ui.js';

// Маленькая иконка типа для карточки; поворачивается по курсу, как маркер на карте.
export function typeGlyph(typeId) {
  const glyph = element('span', 'dc-glyph');
  glyph.setAttribute('aria-hidden', 'true');
  const typeIcon = getUavIcon(typeId);
  if (typeIcon) glyph.append(typeIcon.svg);
  else glyph.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 2 21 21 12 16 3 21Z"/></svg>';
  if (typeIcon?.name === 'unknown') glyph.append(unknownBadge());
  return glyph;
}

function metric(label, unit) {
  const box = element('span', 'metric');
  const value = element('b');
  // Знак градуса пишется вплотную к числу: 91°, но 120 м.
  const suffix = element('span', unit === '°' ? 'unit-tight' : '', unit);
  const number = document.createTextNode('—');
  value.append(number, suffix);
  box.append(element('small', '', label), value);
  return { box, number };
}

function fact(list, label) {
  const value = element('dd');
  list.append(element('dt', '', label), value);
  return value;
}

export function createCards(container, onSelect) {
  const cards = new Map();
  let empty = null;
  return {
    render(rows, selectedId) {
      const ids = new Set(rows.map((row) => row.id));
      for (const [id, card] of cards) if (!ids.has(id)) { card.button.remove(); cards.delete(id); }
      container.querySelector('.empty-state')?.remove();
      if (!rows.length) {
        empty ??= element('div', 'empty-state');
        empty.replaceChildren(element('strong', '', 'Нет объектов'));
        container.append(empty);
        return;
      }
      let created = 0;
      rows.forEach((row, index) => {
        let card = cards.get(row.id);
        if (!card) {
          const button = element('button', 'drone-card');
          button.type = 'button';
          button.dataset.droneId = row.id;
          // Появление только для новой карточки: при пересортировке узлы переставляются, анимация не повторяется.
          button.style.animationDelay = `${Math.min(created++, 10) * 45}ms`;
          flash(button, 'is-new');
          const head = element('span', 'dc-head');
          const glyph = typeGlyph(row.type_id);
          const title = element('span', 'dc-title');
          title.append(element('strong', 'dc-code mono', row.code), element('span', 'dc-type', typeName(row.type_id)));
          const status = element('span', 'status-pill');
          head.append(glyph, title, status);
          const coordinates = element('span', 'dc-coords mono');
          const metrics = element('span', 'dc-metrics');
          const altitude = metric('Высота', 'м'), speed = metric('Скорость', 'км/ч'), heading = metric('Курс', '°');
          metrics.append(altitude.box, speed.box, heading.box);
          const facts = element('dl', 'dc-facts');
          const first = fact(facts, 'Обнаружен'), last = fact(facts, 'Обновлён'), post = fact(facts, 'Пост'), duration = fact(facts, 'Наблюдение');
          // Таймер: сколько объект летит вне зоны радаров.
          const timer = element('span', 'out-timer');
          const timerValue = element('b', 'mono');
          timer.title = 'Время вне зоны радаров';
          timer.append(icon('signal-off'), timerValue);
          timer.hidden = true;
          button.append(head, timer, coordinates, metrics, facts);
          button.addEventListener('click', () => onSelect(row.id));
          card = { button, glyph, status, coordinates, altitude, speed, heading, first, last, post, duration, timer, timerValue };
          cards.set(row.id, card);
        }
        const p = row.point;
        card.button.dataset.status = row.status;
        card.button.style.setProperty('--c', config.colors[row.status]);
        card.button.setAttribute('aria-pressed', String(row.id === selectedId));
        card.button.setAttribute('aria-label', `${row.code}, ${statusNames[row.status]}, открыть подробности`);
        setText(card.status, statusNames[row.status]);
        if (card.lastStatus && card.lastStatus !== row.status) flash(card.status, 'is-changed');
        card.lastStatus = row.status;
        card.timer.hidden = !row.outOfCoverage;
        if (row.outOfCoverage) setText(card.timerValue, formatCountdown(row.outOfCoverage.seconds));
        card.glyph.style.setProperty('--heading', `${p ? Math.round(p.heading_deg) : 0}deg`);
        setText(card.coordinates, p ? `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` : 'Координат нет');
        card.altitude.number.nodeValue = p ? String(Math.round(p.altitude_m)) : '—';
        card.speed.number.nodeValue = p ? p.speed_kmh.toFixed(1) : '—';
        card.heading.number.nodeValue = p ? String(Math.round(p.heading_deg) % 360) : '—';
        setText(card.first, formatTime(row.first_seen));
        setText(card.last, formatTime(row.last_seen));
        setText(card.post, postName(p?.post_id) ?? 'вне покрытия');
        setText(card.duration, formatDuration((Date.parse(row.last_seen) - Date.parse(row.first_seen)) / 1000));
        if (container.children[index] !== card.button) container.insertBefore(card.button, container.children[index] ?? null);
      });
    },
  };
}
