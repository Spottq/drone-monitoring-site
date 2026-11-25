import { inputTime } from './utils/ui.js';

export const filterDefaults = Object.freeze({ search: '', statuses: ['active', 'warning', 'in_zone', 'lost'], type: '', altMin: 0, altMax: 500, speedMin: 0, speedMax: 120, from: '', to: '', sort: 'first_seen' });

// Все условия применяются одновременно; пустой набор статусов означает «все статусы».
export function filterRows(rows, values) {
  const from = inputTime(values.from), to = inputTime(values.to);
  const search = values.search.trim().toLowerCase();
  return rows.filter((row) => {
    const point = row.point;
    return row.code.toLowerCase().includes(search)
      && (!values.statuses.length || values.statuses.includes(row.status))
      && (!values.type || row.type_id === Number(values.type))
      && point && point.altitude_m >= values.altMin && point.altitude_m <= values.altMax
      && point.speed_kmh >= values.speedMin && point.speed_kmh <= values.speedMax
      && (!from || row.first_seen >= from) && (!to || row.first_seen <= to);
  // Потерянные объекты идут в конце списка, внутри групп — выбранная сортировка.
  }).sort((a, b) => (a.status === 'lost') - (b.status === 'lost')
    || (values.sort === 'first_seen' ? b.first_seen.localeCompare(a.first_seen) : b.point[values.sort] - a.point[values.sort])
    || a.id - b.id);
}

export function createFilters(onChange, saved = {}) {
  const controls = { search: 'search-id', type: 'filter-type', altMin: 'filter-alt-min', altMax: 'filter-alt-max', speedMin: 'filter-speed-min', speedMax: 'filter-speed-max', from: 'filter-from', to: 'filter-to', sort: 'filter-sort' };
  const form = document.getElementById('filter-controls');
  const node = (name) => document.getElementById(controls[name]);
  let values = { ...filterDefaults, ...saved, statuses: [...(saved.statuses ?? filterDefaults.statuses)] };

  // Закрашенная часть дорожки двойного ползунка между двумя бегунками.
  function paintRange(min, max) {
    const minInput = node(min), box = minInput.parentElement;
    const span = Number(minInput.max) - Number(minInput.min);
    box.style.setProperty('--from', `${(values[min] - Number(minInput.min)) / span * 100}%`);
    box.style.setProperty('--to', `${(values[max] - Number(minInput.min)) / span * 100}%`);
  }
  function labels() {
    document.getElementById('altitude-range-value').textContent = `${values.altMin}–${values.altMax} м`;
    document.getElementById('speed-range-value').textContent = `${values.speedMin}–${values.speedMax} км/ч`;
    paintRange('altMin', 'altMax');
    paintRange('speedMin', 'speedMax');
    document.getElementById('filter-error').textContent = values.from && values.to && values.from > values.to ? 'Начало периода позже конца: объекты не будут показаны.' : '';
  }
  function assign() {
    for (const name of Object.keys(controls)) node(name).value = values[name];
    form.querySelectorAll('input[name=status]').forEach((input) => { input.checked = values.statuses.includes(input.value); });
    labels();
  }
  function read(event) {
    for (const name of Object.keys(controls)) values[name] = node(name).value;
    for (const name of ['altMin', 'altMax', 'speedMin', 'speedMax']) values[name] = Number(values[name]);
    // Бегунки не могут «перепрыгнуть» друг друга: сдвигается второй.
    for (const [min, max] of [['altMin', 'altMax'], ['speedMin', 'speedMax']]) {
      if (values[min] > values[max]) {
        if (event.target.id === controls[min]) values[max] = values[min];
        else values[min] = values[max];
        node(min).value = values[min];
        node(max).value = values[max];
      }
    }
    values.statuses = [...form.querySelectorAll('input[name=status]:checked')].map((input) => input.value);
    labels();
    onChange(values);
  }
  form.addEventListener('input', read);
  document.getElementById('reset-filters').addEventListener('click', () => {
    values = { ...filterDefaults, statuses: [...filterDefaults.statuses] };
    assign();
    onChange(values);
  });
  assign();
  return {
    apply(rows) { return filterRows(rows, values); },
    values() { return { ...values, statuses: [...values.statuses] }; },
    reset() { document.getElementById('reset-filters').click(); },
    isDefault() { return JSON.stringify(values) === JSON.stringify({ ...filterDefaults }); },
  };
}
