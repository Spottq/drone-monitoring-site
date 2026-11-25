import { element, eventIcons, flash, eventNames, formatTime, icon, plural, postName, zoneName } from './utils/ui.js';

// Понятное описание события для журнала и уведомлений.
export function eventDetails(event) {
  if (event.zone_id) return zoneName(event.zone_id) ?? `Зона #${event.zone_id}`;
  if (event.event_type === 'threshold_exceeded') return `${event.details.altitude_m} м · ${event.details.speed_kmh} км/ч (порог 300 м / 90 км/ч)`;
  if (event.event_type === 'detected') {
    return postName(event.post_id) ?? 'вне покрытия постов';
  }
  return '';
}

export function createEvents(store, onSelect) {
  const container = document.getElementById('event-list');
  const kinds = document.getElementById('event-kinds');
  const search = document.getElementById('event-search');
  const badge = document.getElementById('events-badge');
  const pageSize = 50;
  let page = 0, renderedKey = '', unread = 0, seen = store.state.detection_events.length;
  // id событий, уже показанных в журнале: новые строки выделяются коротким появлением.
  let shownIds = null, shownKey = '';

  const kind = () => kinds.querySelector('input[name=event-kind]:checked')?.value ?? '';

  function counts() {
    const total = { '': store.state.detection_events.length };
    for (const event of store.state.detection_events) total[event.event_type] = (total[event.event_type] ?? 0) + 1;
    kinds.querySelectorAll('[data-kind-count]').forEach((node) => { node.textContent = String(total[node.dataset.kindCount] ?? 0); });
  }

  function render(force = false) {
    // Журнал перестраивается только при новых событиях или смене фильтра:
    // иначе каждую секунду сбрасывались бы фокус и наведение.
    const key = `${store.state.detection_events.length}|${kind()}|${search.value}|${page}`;
    if (!force && key === renderedKey) return;
    renderedKey = key;
    counts();
    const query = search.value.trim().toLowerCase();
    const rows = store.state.detection_events.filter((event) => (!kind() || event.event_type === kind())
      && (store.state.drones.get(event.drone_id)?.code ?? '').toLowerCase().includes(query))
      .sort((a, b) => b.ts.localeCompare(a.ts) || b.id - a.id);
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    page = Math.max(0, Math.min(page, pages - 1));
    document.getElementById('event-count').textContent = `${rows.length} ${plural(rows.length, ['событие', 'события', 'событий'])} · страница ${page + 1} из ${pages}`;
    document.getElementById('events-prev').disabled = page === 0;
    document.getElementById('events-next').disabled = (page + 1) * pageSize >= rows.length;
    // При смене фильтра или страницы строки не выделяются — только при новых событиях.
    const viewKey = key.slice(key.indexOf('|'));
    const previousIds = viewKey === shownKey ? shownIds : null;
    shownIds = new Set();
    shownKey = viewKey;
    container.replaceChildren();
    if (!rows.length) container.append(element('p', 'empty-row', 'Событий по выбранным условиям нет.'));
    for (const event of rows.slice(page * pageSize, (page + 1) * pageSize)) {
      const button = element('button', `event-row event-${event.event_type}`);
      button.type = 'button';
      const badgeIcon = element('span', 'event-icon');
      badgeIcon.append(icon(eventIcons[event.event_type]));
      const go = icon('chevron', 'icon event-go');
      button.append(badgeIcon, element('time', '', formatTime(event.ts)), element('span', 'event-code', store.state.drones.get(event.drone_id)?.code ?? `#${event.drone_id}`), element('span', 'event-label', eventNames[event.event_type]), element('span', 'event-details', eventDetails(event)), go);
      button.addEventListener('click', () => onSelect(event));
      if (previousIds && !previousIds.has(event.id)) flash(button, 'is-new');
      shownIds.add(event.id);
      container.append(button);
    }
  }

  kinds.addEventListener('change', () => { page = 0; render(); });
  search.addEventListener('input', () => { page = 0; render(); });
  document.getElementById('events-prev').addEventListener('click', () => { page -= 1; render(); });
  document.getElementById('events-next').addEventListener('click', () => { page += 1; render(); });

  return {
    render,
    // Счётчик непросмотренных событий на вкладке «Журнал».
    track(active) {
      const total = store.state.detection_events.length;
      if (active) { unread = 0; seen = total; }
      else if (total > seen) { unread += total - seen; seen = total; }
      else if (total < seen) seen = total;
      badge.hidden = unread === 0;
      const text = unread > 99 ? '99+' : String(unread);
      if (unread && badge.textContent !== text) flash(badge, 'is-bumped');
      badge.textContent = text;
    },
    reset() { unread = 0; seen = store.state.detection_events.length; renderedKey = ''; shownIds = null; badge.hidden = true; },
  };
}

// Короткие всплывающие уведомления о важных событиях текущей симуляции.
export function createToasts(region, onSelect) {
  const limit = 3;
  const styles = { zone_enter: ['enter', 'var(--st-zone)'], lost: ['signal-off', 'var(--st-lost)'] };
  return {
    push(event, code) {
      const style = styles[event.event_type];
      if (!style) return;
      const toast = element('button', 'toast');
      toast.type = 'button';
      toast.style.setProperty('--c', style[1]);
      const text = element('span');
      const title = element('strong', '', `${code}: ${eventNames[event.event_type].toLowerCase()}`);
      const details = eventDetails(event);
      text.append(title, element('span', '', `${details ? `${details} · ` : ''}${formatTime(event.ts).slice(11)}`));
      toast.append(icon(style[0]), text);
      const remove = () => { toast.classList.add('is-leaving'); setTimeout(() => toast.remove(), 220); };
      toast.addEventListener('click', () => { onSelect(event.drone_id); remove(); });
      region.prepend(toast);
      while (region.children.length > limit) region.lastElementChild.remove();
      setTimeout(remove, 6000);
    },
    clear() { region.replaceChildren(); },
  };
}
