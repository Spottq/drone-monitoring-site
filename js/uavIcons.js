const definitions = new Map([
  [1, { name: 'quadcopter', url: new URL('../icons/uav-quadcopter.svg', import.meta.url) }],
  [2, { name: 'plane', url: new URL('../icons/uav-plane.svg', import.meta.url) }],
  // Тип «Неизвестный»: стрелка курса со знаком «?» внутри.
  [3, { name: 'unknown', url: new URL('../icons/uav-unknown.svg', import.meta.url) }],
  ['radar', { name: 'radar', url: new URL('../icons/radar-station.svg', import.meta.url) }],
]);
const templates = new Map();
let loading = null;

// SVG загружаются один раз до создания карты, а не при каждом обновлении курса.
export function loadUavIcons() {
  loading ??= Promise.all([...definitions].map(async ([id, definition]) => {
    const response = await fetch(definition.url);
    if (!response.ok) throw new Error(`Не удалось загрузить иконку ${definition.name}: HTTP ${response.status}`);
    const document = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
    const svg = document.documentElement;
    if (svg.localName !== 'svg' || document.querySelector('parsererror')) throw new Error('Некорректный SVG');
    // В предоставленных иконках нужны только svg/path; активное содержимое не вставляется.
    if ([svg, ...svg.querySelectorAll('*')].some((node) => !['svg', 'path'].includes(node.localName)
      || [...node.attributes].some((attribute) => /^on/i.test(attribute.name)))) throw new Error('Неожиданное содержимое SVG');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    templates.set(id, svg);
  }));
  return loading;
}

export function getUavIcon(typeId) {
  const template = templates.get(typeId);
  return template ? { name: definitions.get(typeId).name, svg: template.cloneNode(true) } : null;
}

export function getRadarIcon() { return getUavIcon('radar')?.svg ?? null; }

// Знак «?» внутри стрелки неизвестного типа. Он стоит точно в центре поворота маркера,
// поэтому при любом курсе остаётся внутри стрелки и не переворачивается.
export function unknownBadge() {
  const badge = document.createElement('span');
  badge.className = 'uav-unknown-mark';
  badge.textContent = '?';
  badge.setAttribute('aria-hidden', 'true');
  return badge;
}
