import { config, drone_types, observation_posts, zones } from './config.js';
import { createRoute, moveRoute, resumeRoute } from './routes.js';
import { clamp, destination, distance, pointInPolygon, radarAhead, seededRandom } from './utils/geo.js';

export function createSimulator({ seed = config.seed, startTime, maxObjects = config.defaultObjects, nextDroneId = 1, nextPointId = 1, nextEventId = 1 }) {
  const random = seededRandom(seed);
  const actors = new Map();
  let clock = new Date(startTime).getTime(), ordinal = 0, nextAppearance = 0;
  let limit = clamp(Math.round(maxObjects), 1, 20);
  let droneId = nextDroneId, pointId = nextPointId, eventId = nextEventId;
  const time = () => new Date(clock).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const packet = () => ({ simulation_time: time(), drones: [], track_points: [], detection_events: [] });
  function event(batch, actor, event_type, zone_id = null, details = {}) {
    batch.detection_events.push({ id: eventId++, drone_id: actor.row.id, ts: time(), event_type, zone_id, post_id: actor.post_id, details });
  }
  function observe(batch, actor, position) {
    const age = (clock - actor.born) / 1000;
    const type = drone_types[actor.row.type_id - 1];
    const altitude = clamp(actor.baseAltitude + 35 * Math.sin(age / 48 + actor.phase), 20, type.max_altitude);
    const speed = clamp(actor.baseSpeed + 8 * Math.sin(age / 35 + actor.phase), 10, type.max_speed);
    const posts = observation_posts.map((post) => ({ post, meters: distance(position, post) })).filter(({ post, meters }) => meters <= post.radius_m).sort((a, b) => a.meters - b.meters);
    actor.post_id = posts[0]?.post.id ?? null;
    const inside = new Set(zones.filter((zone) => pointInPolygon(position, zone.polygon_geojson)).map((zone) => zone.id));
    for (const id of inside) if (!actor.zones.has(id)) event(batch, actor, 'zone_enter', id);
    for (const id of actor.zones) if (!inside.has(id)) event(batch, actor, 'zone_exit', id);
    const warning = altitude > config.thresholds.altitude_m || speed > config.thresholds.speed_kmh;
    if (warning && !actor.warning) event(batch, actor, 'threshold_exceeded', null, { altitude_m: +altitude.toFixed(1), speed_kmh: +speed.toFixed(1) });
    actor.warning = warning;
    actor.zones = inside;
    actor.row.status = inside.size ? 'in_zone' : warning ? 'warning' : 'active';
    actor.row.last_seen = time();
    const point = { id: pointId++, drone_id: actor.row.id, ts: time(), lat: position.lat, lon: position.lon, altitude_m: +altitude.toFixed(1), speed_kmh: +speed.toFixed(1), heading_deg: (+position.heading_deg.toFixed(1)) % 360, post_id: actor.post_id };
    actor.point = point;
    batch.track_points.push(point);
  }
  function spawn(batch) {
    if (actors.size >= limit) return false;
    const route = createRoute(ordinal % 4, random, ordinal);
    const type_id = ordinal % 3 + 1;
    const id = droneId++;
    const actor = {
      row: { id, code: `UAV-${String(id).padStart(4, '0')}`, type_id, first_seen: time(), last_seen: time(), status: 'active' },
      route, born: clock, life: 180 + Math.floor(random() * 420), phase: random() * Math.PI * 2,
      // Базовые значения подобраны так, чтобы предупреждения были заметны, но не у большинства объектов.
      baseAltitude: type_id === 1 ? 60 + random() * 190 : type_id === 2 ? 160 + random() * 190 : 110 + random() * 200,
      baseSpeed: type_id === 1 ? 22 + random() * 26 : type_id === 2 ? 62 + random() * 36 : 40 + random() * 40,
      zones: new Set(), warning: false, post_id: null, stopped: false, lostAt: null, covered: false, outbound: null,
    };
    ordinal += 1;
    actors.set(id, actor);
    actor.post_id = observation_posts.map((post) => ({ post, meters: distance(route.position, post) })).filter(({ post, meters }) => meters <= post.radius_m).sort((a, b) => a.meters - b.meters)[0]?.post.id ?? null;
    event(batch, actor, 'detected', null, { route: route.kind });
    observe(batch, actor, { ...route.position, heading_deg: route.heading });
    batch.drones.push({ ...actor.row });
    return true;
  }
  return {
    initialize() {
      const batch = packet();
      while (actors.size < limit) spawn(batch);
      nextAppearance = clock + (6 + random() * 10) * 1000;
      return batch;
    },
    tick() {
      clock += 1000;
      const batch = packet();
      for (const [id, actor] of actors) {
        const age = (clock - actor.born) / 1000;
        if (age >= actor.life) actor.stopped = true;
        if (!actor.stopped) {
          const speed = clamp(actor.baseSpeed + 8 * Math.sin(age / 35 + actor.phase), 10, drone_types[actor.row.type_id - 1].max_speed);
          // Вне покрытия постов объект летит по прямой с курсом, с которым покинул покрытие.
          const next = actor.outbound
            ? { ...destination(actor.point, actor.outbound.heading, speed / 3.6), heading_deg: actor.outbound.heading }
            : moveRoute(actor.route, speed / 3.6, random);
          if (distance(config.center, next) > config.radius_m) actor.stopped = true;
          else {
            observe(batch, actor, next);
            if (actor.post_id !== null) {
              actor.covered = true;
              // Долетел до покрытия другого поста — продолжает свой маршрут.
              if (actor.outbound) { resumeRoute(actor.route, next, actor.outbound.heading); actor.outbound = null; }
            } else if (actor.covered && !actor.outbound) {
              // Вышел из покрытия: проверяем, есть ли пост на прямой по курсу.
              const ahead = radarAhead(next, next.heading_deg, observation_posts);
              actor.outbound = { heading: next.heading_deg, post_id: ahead?.post.id ?? null, since: clock };
            }
          }
        }
        // Поста по курсу нет — через 30 с вне покрытия объект теряется.
        if (!actor.stopped && actor.outbound && actor.outbound.post_id === null && clock - actor.outbound.since >= config.thresholds.lost_after_s * 1000) {
          actor.stopped = true;
          actor.row.status = 'lost';
          actor.lostAt = clock;
          event(batch, actor, 'lost');
        }
        if ((clock - Date.parse(actor.row.last_seen)) / 1000 > config.thresholds.lost_after_s && actor.row.status !== 'lost') {
          actor.row.status = 'lost';
          actor.lostAt = clock;
          event(batch, actor, 'lost');
        }
        batch.drones.push({ ...actor.row });
        if (actor.lostAt && clock - actor.lostAt >= 10000) actors.delete(id);
      }
      if (clock >= nextAppearance) {
        spawn(batch);
        nextAppearance = clock + (6 + random() * 10) * 1000;
      }
      return batch;
    },
    addDrone() { const batch = packet(); spawn(batch); return batch; },
    setMaxObjects(count) {
      limit = clamp(Math.round(count), 1, 20);
      // Снижение лимита завершает лишние полёты, сохраняя их точки и события.
      const batch = packet();
      for (const actor of [...actors.values()].slice(limit)) {
        const alreadyLost = actor.row.status === 'lost';
        actor.row.status = 'lost';
        if (!alreadyLost) event(batch, actor, 'lost');
        batch.drones.push({ ...actor.row });
        actors.delete(actor.row.id);
      }
      return batch;
    },
    activeIds() { return [...actors.keys()]; },
    nextIds() { return { nextDroneId: droneId, nextPointId: pointId, nextEventId: eventId }; },
    simulationTime() { return time(); },
  };
}
