import { config } from './config.js';
import { bearing, destination, distance, headingDelta, normalizeHeading } from './utils/geo.js';

export const routeNames = ['По точкам', 'Круговое патрулирование', 'Прямолинейный пролёт', 'Случайное блуждание'];

// Шаблоны маршрутов по точкам, которые пересекают условные зоны: так вход и выход
// можно показать на защите. Первый объект seed по умолчанию летит через «Альфу».
// Индекс шаблона совпадает с порядком зон в config.js.
const zoneCrossings = [
  [{ lat: 55.735, lon: 37.490 }, { lat: 55.735, lon: 37.545 }, { lat: 55.748, lon: 37.545 }, { lat: 55.748, lon: 37.490 }],
  [{ lat: 55.796, lon: 37.560 }, { lat: 55.804, lon: 37.595 }, { lat: 55.812, lon: 37.625 }, { lat: 55.790, lon: 37.620 }],
  [{ lat: 55.772, lon: 37.695 }, { lat: 55.772, lon: 37.722 }, { lat: 55.773, lon: 37.750 }, { lat: 55.760, lon: 37.725 }],
  [{ lat: 55.696, lon: 37.645 }, { lat: 55.696, lon: 37.700 }, { lat: 55.708, lon: 37.700 }, { lat: 55.708, lon: 37.645 }],
  [{ lat: 55.710, lon: 37.445 }, { lat: 55.732, lon: 37.480 }, { lat: 55.735, lon: 37.455 }],
  [{ lat: 55.790, lon: 37.750 }, { lat: 55.808, lon: 37.782 }, { lat: 55.812, lon: 37.760 }],
];
// Порядок маршрутов по точкам: зона, произвольный квадрат (null), следующие зоны…
const waypointPlan = [0, null, 1, 2, 3, null, 4, 5];

function waypoints(random, ordinal, center) {
  // Маршруты по точкам выдаются на шагах 0, 4, 8…; варианты идут по плану waypointPlan.
  // Раньше условие ordinal % 2 всегда было истинным, и все маршруты совпадали.
  const variant = waypointPlan[Math.floor(ordinal / 4) % waypointPlan.length];
  if (variant === null) {
    const size = 900 + random() * 900, turn = random() * 90;
    return [0, 90, 180, 270].map((angle) => destination(center, angle + turn, size));
  }
  const template = zoneCrossings[variant];
  // Небольшой сдвиг (до ~120 м) делает повторные маршруты разными, не уводя их из зоны.
  return template.map((point) => destination(point, random() * 360, random() * 120));
}

export function createRoute(kind, random, ordinal) {
  const center = destination(config.center, random() * 360, 1000 + random() * 5000);
  if (kind === 0) {
    const points = waypoints(random, ordinal, center);
    return { kind, position: { ...points[0] }, points, index: 1, heading: bearing(points[0], points[1]) };
  }
  if (kind === 1) {
    const radius = 600 + random() * 900, angle = random() * 360;
    return { kind, position: destination(center, angle, radius), center, radius, angle, heading: normalizeHeading(angle + 90) };
  }
  const heading = random() * 360;
  return { kind, position: kind === 2 ? destination(config.center, heading + 180, 11000) : center, heading, targetHeading: heading };
}

// Возврат на свой маршрут после полёта по прямой вне покрытия: движение продолжается из текущей
// точки; у кругового патрулирования окружность сдвигается так, чтобы курс не менялся скачком.
export function resumeRoute(route, position, heading) {
  route.position = { lat: position.lat, lon: position.lon };
  route.heading = heading;
  if (route.kind === 1) {
    route.center = destination(position, heading + 90, route.radius);
    route.angle = normalizeHeading(heading - 90);
  }
  if (route.kind === 3) route.targetHeading = heading;
}

export function moveRoute(route, meters, random) {
  const before = { ...route.position };
  if (route.kind === 0) {
    let remaining = meters;
    while (remaining > 0) {
      const target = route.points[route.index], segment = distance(route.position, target);
      if (segment <= remaining) {
        route.position = { ...target };
        remaining -= segment;
        route.index = (route.index + 1) % route.points.length;
      } else {
        route.position = destination(route.position, bearing(route.position, target), remaining);
        remaining = 0;
      }
    }
  } else if (route.kind === 1) {
    route.angle += meters / route.radius * 180 / Math.PI;
    route.position = destination(route.center, route.angle, route.radius);
  } else {
    if (route.kind === 3) {
      route.targetHeading = normalizeHeading(route.targetHeading + (random() - .5) * 9);
      if (distance(route.position, config.center) > 12000) route.targetHeading = bearing(route.position, config.center);
      route.heading = normalizeHeading(route.heading + Math.max(-3, Math.min(3, headingDelta(route.heading, route.targetHeading))));
    }
    route.position = destination(route.position, route.heading, meters);
  }
  if (distance(before, route.position) > .001) route.heading = bearing(before, route.position);
  return { ...route.position, heading_deg: route.heading };
}
