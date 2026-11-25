const R = 6371008.8;
const rad = (value) => value * Math.PI / 180;
const deg = (value) => value * 180 / Math.PI;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const normalizeHeading = (value) => (value % 360 + 360) % 360;

// Haversine устойчив для малых расстояний и возвращает метры.
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(clamp(h, 0, 1)));
}
export function bearing(a, b) {
  const p1 = rad(a.lat), p2 = rad(b.lat), d = rad(b.lon - a.lon);
  return normalizeHeading(deg(Math.atan2(Math.sin(d) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(d))));
}
export function destination(point, heading, meters) {
  const p = rad(point.lat), l = rad(point.lon), b = rad(heading), d = meters / R;
  const latitude = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b));
  const longitude = l + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(latitude));
  return { lat: deg(latitude), lon: ((deg(longitude) + 540) % 360) - 180 };
}
export function headingDelta(from, to) { return ((to - from + 540) % 360) - 180; }

// Расстояние (м) по прямой от точки с курсом heading до входа в круг; 0 — точка уже внутри,
// null — прямая круг не пересекает. Локальная плоская проекция достаточна в пределах города.
export function rayToCircle(point, heading, center, radius) {
  const north = distance(point, { lat: center.lat, lon: point.lon }) * Math.sign(center.lat - point.lat);
  const east = distance(point, { lat: point.lat, lon: center.lon }) * Math.sign(center.lon - point.lon);
  const squared = east * east + north * north;
  if (squared <= radius * radius) return 0;
  const along = east * Math.sin(rad(heading)) + north * Math.cos(rad(heading));
  const offset = squared - along * along;
  if (along <= 0 || offset >= radius * radius) return null;
  return along - Math.sqrt(radius * radius - offset);
}

// Ближайший пост, в покрытие которого объект попадёт, продолжая лететь по прямой.
export function radarAhead(point, heading, posts, maxDistance = 30000) {
  let best = null;
  for (const post of posts) {
    const meters = rayToCircle(point, heading, post, post.radius_m);
    if (meters !== null && meters <= maxDistance && (!best || meters < best.meters)) best = { post, meters };
  }
  return best;
}

function inRing(point, ring) {
  const x = point.lon, y = point.lat;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    const cross = (x - xi) * (yj - yi) - (y - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-10 && x >= Math.min(xi, xj) - 1e-10 && x <= Math.max(xi, xj) + 1e-10 && y >= Math.min(yi, yj) - 1e-10 && y <= Math.max(yi, yj) + 1e-10) return true;
    if (((yi > y) !== (yj > y)) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function pointInPolygon(point, polygon) {
  if (polygon.type !== 'Polygon' || !polygon.coordinates.length) return false;
  return inRing(point, polygon.coordinates[0]) && !polygon.coordinates.slice(1).some((ring) => inRing(point, ring));
}
// Одинаковый seed даёт одинаковую последовательность независимо от часов браузера.
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value ^= value + Math.imul(value ^ value >>> 7, 61 | value);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}
