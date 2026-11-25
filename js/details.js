import { config } from './config.js';
import { typeGlyph } from './cards.js';
import { element, eventNames, formatClock, formatCountdown, formatDuration, formatTime, icon, postName, setText, statusNames, typeName, zoneName } from './utils/ui.js';

// Мини-график без библиотек: линия значения, заливка и пунктир порога.
function sparkline(svg, values, limit) {
  const width = 100, height = 34;
  if (values.length < 2) { svg.replaceChildren(); return; }
  // Порог входит в диапазон шкалы, только если значения рядом с ним; тогда пунктир
  // всегда внутри графика (раньше при значениях выше порога линия уходила под график).
  const max = Math.max(...values), min = Math.min(...values);
  const showLimit = Boolean(limit) && max > limit * 0.8 && min < limit * 1.25;
  const top = showLimit ? Math.max(max, limit) : max;
  const bottom = showLimit ? Math.min(min, limit) : min;
  const span = Math.max(1, top - bottom);
  const y = (value) => (height - 3 - (value - bottom) / span * (height - 6)).toFixed(2);
  const step = width / (values.length - 1);
  const line = values.map((value, index) => `${(index * step).toFixed(2)},${y(value)}`).join(' ');
  const ns = 'http://www.w3.org/2000/svg';
  const area = document.createElementNS(ns, 'polygon');
  area.setAttribute('class', 'spark-area');
  area.setAttribute('points', `0,${height} ${line} ${width},${height}`);
  const path = document.createElementNS(ns, 'polyline');
  path.setAttribute('points', line);
  const nodes = [area, path];
  if (showLimit) {
    const guide = document.createElementNS(ns, 'line');
    guide.setAttribute('class', 'spark-limit');
    guide.setAttribute('x1', '0'); guide.setAttribute('x2', String(width));
    guide.setAttribute('y1', y(limit)); guide.setAttribute('y2', y(limit));
    nodes.unshift(guide);
  }
  svg.replaceChildren(...nodes);
}

function sparkBox(title) {
  const box = element('div', 'spark');
  const head = element('div', 'spark-head');
  const value = element('b');
  head.append(element('span', '', title), value);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 34');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  box.append(head, svg);
  return { box, value, svg };
}

export function createDetails(container, { store, onClose, onHistory, onFollow }) {
  let currentId = null, following = false, built = null;

  function build(row) {
    container.replaceChildren();
    container.dataset.droneId = row.id;
    const head = element('div', 'details-head');
    const glyph = typeGlyph(row.type_id);
    const title = element('div', 'dc-title');
    const code = element('h2', '', row.code);
    code.id = 'details-title';
    const subtitle = element('span', 'dc-type');
    title.append(code, subtitle);
    const status = element('span', 'status-pill');
    const close = element('button', 'icon-button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Закрыть подробности');
    close.append(icon('close'));
    close.addEventListener('click', () => onClose());
    head.append(glyph, title, status, close);

    const body = element('div', 'details-body');
    const metrics = element('div', 'details-metrics');
    const makeMetric = (label, unit) => {
      const box = element('span', 'metric');
      const value = element('b');
      const number = document.createTextNode('—');
      value.append(number, element('span', unit === '°' ? 'unit-tight' : '', unit));
      box.append(element('small', '', label), value);
      metrics.append(box);
      return { value, number };
    };
    const altitude = makeMetric('Высота', 'м'), speed = makeMetric('Скорость', 'км/ч'), heading = makeMetric('Курс', '°');
    const compass = icon('follow', 'compass');
    heading.value.prepend(compass);

    const coordsRow = element('div', 'coords-row');
    const coords = element('span', 'mono');
    const copy = element('button', 'icon-button');
    copy.type = 'button';
    copy.title = 'Скопировать координаты';
    copy.setAttribute('aria-label', 'Скопировать координаты');
    copy.append(icon('copy'));
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(coords.textContent); copy.title = 'Скопировано'; } catch { copy.title = 'Копирование недоступно'; }
    });
    coordsRow.append(coords, copy);

    const facts = element('dl', 'details-facts');
    const fact = (label) => { const value = element('dd'); facts.append(element('dt', '', label), value); return value; };
    const first = fact('Первое обнаружение'), fix = fact('Последняя фиксация'), post = fact('Пост'), duration = fact('Длительность наблюдения');

    const sparks = element('div', 'spark-grid');
    const altitudeSpark = sparkBox('Высота, м'), speedSpark = sparkBox('Скорость, км/ч');
    sparks.append(altitudeSpark.box, speedSpark.box);

    const eventsBox = element('div');
    const eventsList = element('ul', 'mini-events');
    eventsBox.append(element('p', 'details-section-title', 'Последние события'), eventsList);
    // Таймер: сколько объект летит вне зоны радаров.
    const timer = element('div', 'out-timer');
    const timerValue = element('b', 'mono');
    timer.title = 'Время вне зоны радаров';
    timer.append(icon('signal-off'), timerValue);
    timer.hidden = true;
    body.append(metrics, timer, coordsRow, facts, sparks, eventsBox);

    const actions = element('div', 'details-actions');
    const follow = element('button', 'button');
    follow.type = 'button';
    follow.append(icon('follow'), element('span', '', 'Следить'));
    follow.addEventListener('click', () => setFollowing(!following));
    const history = element('button', 'button');
    history.type = 'button';
    history.append(icon('history'), element('span', '', 'В истории'));
    history.addEventListener('click', () => onHistory(currentId));
    actions.append(follow, history);
    container.append(head, body, actions);
    built = { glyph, subtitle, status, altitude, speed, heading, coords, first, fix, post, duration, altitudeSpark, speedSpark, eventsList, follow, timer, timerValue, eventCount: -1 };
  }

  function setFollowing(value) {
    following = value;
    if (built) {
      built.follow.setAttribute('aria-pressed', String(following));
      built.follow.classList.toggle('button-primary', following);
    }
    onFollow(following);
  }

  function update(row, track) {
    if (!row || !built) return;
    const p = row.point;
    container.style.setProperty('--c', config.colors[row.status]);
    container.querySelector('.details-head .dc-glyph').style.setProperty('--heading', `${Math.round(p.heading_deg)}deg`);
    setText(built.subtitle, typeName(row.type_id));
    built.timer.hidden = !row.outOfCoverage;
    if (row.outOfCoverage) setText(built.timerValue, formatCountdown(row.outOfCoverage.seconds));
    setText(built.status, statusNames[row.status]);
    built.altitude.number.nodeValue = String(Math.round(p.altitude_m));
    built.speed.number.nodeValue = p.speed_kmh.toFixed(1);
    built.heading.number.nodeValue = String(Math.round(p.heading_deg) % 360);
    built.heading.value.querySelector('.compass').style.setProperty('--heading', `${Math.round(p.heading_deg)}deg`);
    setText(built.coords, `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`);
    setText(built.first, formatTime(row.first_seen));
    setText(built.fix, formatTime(row.last_seen));
    setText(built.post, postName(p.post_id) ?? 'вне покрытия');
    setText(built.duration, formatDuration((Date.parse(row.last_seen) - Date.parse(row.first_seen)) / 1000));
    const recent = track.slice(-60);
    sparkline(built.altitudeSpark.svg, recent.map((point) => point.altitude_m), config.thresholds.altitude_m);
    sparkline(built.speedSpark.svg, recent.map((point) => point.speed_kmh), config.thresholds.speed_kmh);
    setText(built.altitudeSpark.value, recent.length ? `${Math.round(Math.min(...recent.map((point) => point.altitude_m)))}–${Math.round(Math.max(...recent.map((point) => point.altitude_m)))}` : '—');
    setText(built.speedSpark.value, recent.length ? `${Math.round(Math.min(...recent.map((point) => point.speed_kmh)))}–${Math.round(Math.max(...recent.map((point) => point.speed_kmh)))}` : '—');
    // Список событий перестраивается только при появлении нового события.
    const events = store.state.detection_events.filter((event) => event.drone_id === row.id);
    if (events.length !== built.eventCount) {
      built.eventCount = events.length;
      built.eventsList.replaceChildren(...events.slice(-5).reverse().map((event) => {
        const item = element('li');
        const zone = event.zone_id ? ` · ${zoneName(event.zone_id)}` : '';
        item.append(element('time', '', formatClock(event.ts)), element('span', '', `${eventNames[event.event_type]}${zone}`));
        return item;
      }));
      if (!events.length) built.eventsList.append(element('li', '', 'Событий пока нет'));
    }
  }

  return {
    show(row, track) {
      if (currentId !== row.id) { currentId = row.id; build(row); setFollowing(false); }
      container.hidden = false;
      update(row, track);
    },
    update(row, track) { if (row && row.id === currentId && !container.hidden) update(row, track); },
    hide() { container.hidden = true; currentId = null; if (following) setFollowing(false); },
    stopFollowing() { if (following) setFollowing(false); },
    isFollowing() { return following; },
    currentId() { return container.hidden ? null : currentId; },
  };
}
