import { createSimulator } from './simulator.js';
import { config } from './config.js';
import { seededRandom } from './utils/geo.js';

// Только этот адаптер связывает симулятор с приложением. Источник можно заменить.
export function createDataSource({ timing = {
  now: () => performance.now(),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (id) => clearTimeout(id),
} } = {}) {
  let simulator = null, running = false, multiplier = 1, timer = null, busy = false;
  let nextTickAt = null;
  const listeners = new Set();
  async function publish(batch) { for (const listener of listeners) await listener(batch); }
  function schedule() {
    if (!running || busy) return;
    timer = timing.setTimeout(async () => {
      timer = null;
      if (!running) return;
      const startedAt = timing.now();
      busy = true;
      try {
        // Один модельный шаг: на ×10 точки поступают каждые 100 мс, без секундных рывков.
        await publish(simulator.tick());
      } catch (error) {
        running = false;
        onError?.(error);
      } finally {
        busy = false;
        nextTickAt = startedAt + 1000 / multiplier;
        schedule();
      }
    }, Math.max(0, nextTickAt - timing.now()));
  }
  let onError = null;
  return {
    async initialize(options) { simulator = createSimulator(options); await publish(simulator.initialize()); },
    subscribe(handler) { listeners.add(handler); return () => listeners.delete(handler); },
    setErrorHandler(handler) { onError = handler; },
    start() {
      if (!running && simulator) {
        running = true;
        nextTickAt = timing.now() + 1000 / multiplier;
        schedule();
      }
    },
    pause() { running = false; timing.clearTimeout(timer); timer = null; },
    isRunning() { return running; },
    setSpeed(value) {
      if (![1, 2, 5, 10].includes(Number(value))) return;
      multiplier = Number(value);
      if (running) {
        timing.clearTimeout(timer);
        timer = null;
        nextTickAt = timing.now() + 1000 / multiplier;
        schedule();
      }
    },
    async setMaxObjects(value) { await publish(simulator.setMaxObjects(value)); },
    async addDrone() { await publish(simulator.addDrone()); },
    activeIds() { return simulator?.activeIds() ?? []; },
    simulationTime() { return simulator?.simulationTime() ?? new Date().toISOString(); },
    async reset(options) { this.pause(); await this.initialize(options); },
    dispose() { this.pause(); listeners.clear(); },
    async idle() { while (busy) await new Promise((resolve) => setTimeout(resolve, 20)); },
  };
}

// Относительная «загруженность» часов суток (МСК) для архива: ночью полётов нет,
// пики утром и вечером. Это учебное допущение, а не статистика реальных полётов.
export const HOUR_WEIGHTS = Object.freeze([0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 5, 4, 4, 4, 5, 6, 6, 5, 4, 3, 2, 1, 0]);

// Выбирает count разных часов с весами HOUR_WEIGHTS; результат отсортирован.
export function pickSessionHours(random, count) {
  const pool = HOUR_WEIGHTS.map((weight, hour) => ({ hour, weight })).filter((item) => item.weight > 0);
  const hours = [];
  while (hours.length < count && pool.length) {
    let ticket = random() * pool.reduce((sum, item) => sum + item.weight, 0);
    const index = pool.findIndex((item) => (ticket -= item.weight) < 0);
    hours.push(pool.splice(index === -1 ? pool.length - 1 : index, 1)[0].hour);
  }
  return hours.sort((a, b) => a - b);
}

// Архив за 14 предыдущих полных московских суток. Каждые сутки — 3–6 сеансов в разное
// время дня (в выходные чаще), длительностью 8–15 минут; точки сохраняются раз в 10 с.
export async function generateHistory({ seed = config.seed, now = new Date(), onProgress = () => {} } = {}) {
  const day = 86400000, hour = 3600000;
  const moscow = new Date(now.getTime() + 3 * hour);
  const midnight = Date.UTC(moscow.getUTCFullYear(), moscow.getUTCMonth(), moscow.getUTCDate()) - 3 * hour;
  const data = { drones: [], track_points: [], detection_events: [] };
  let ids = { nextDroneId: 1, nextPointId: 1, nextEventId: 1 };
  for (let index = 0; index < 14; index++) {
    const dayStart = midnight - (14 - index) * day;
    const random = seededRandom(seed + index * 97);
    const weekday = new Date(dayStart + 3 * hour).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const hours = pickSessionHours(random, (weekend ? 4 : 3) + Math.floor(random() * 3));
    for (const [session, sessionHour] of hours.entries()) {
      const start = dayStart + sessionHour * hour + Math.floor(random() * 30) * 60000;
      const duration = 480 + Math.floor(random() * 8) * 60;
      const maxObjects = 2 + Math.floor(random() * 3) + (weekend ? 1 : 0);
      const sim = createSimulator({ seed: seed + index * 97 + session * 11 + 1, startTime: new Date(start).toISOString(), maxObjects, ...ids });
      const rows = new Map();
      const lastPoints = new Map(), savedPointIds = new Set();
      const accept = (batch, sample) => {
        batch.drones.forEach((drone) => rows.set(drone.id, drone));
        for (const point of batch.track_points) {
          lastPoints.set(point.drone_id, point);
          if (sample || batch.detection_events.some((event) => event.drone_id === point.drone_id && event.event_type === 'detected')) {
            data.track_points.push(point); savedPointIds.add(point.id);
          }
        }
        data.detection_events.push(...batch.detection_events);
      };
      accept(sim.initialize(), true);
      for (let second = 1; second <= duration; second++) accept(sim.tick(), second % 10 === 0);
      ids = sim.nextIds();
      // Сохраняем также конечные точки: last_seen всегда имеет соответствующую запись.
      for (const point of lastPoints.values()) if (!savedPointIds.has(point.id)) data.track_points.push(point);
      for (const drone of rows.values()) {
        if (drone.status !== 'lost') {
          data.detection_events.push({ id: ids.nextEventId++, drone_id: drone.id, ts: new Date(Date.parse(drone.last_seen) + 31000).toISOString().replace('.000Z', 'Z'), event_type: 'lost', zone_id: null, post_id: null, details: {} });
          drone.status = 'lost';
        }
        data.drones.push(drone);
      }
    }
    onProgress(index + 1, 14);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  data.track_points.sort((a, b) => a.ts.localeCompare(b.ts) || a.id - b.id);
  data.detection_events.sort((a, b) => a.ts.localeCompare(b.ts) || a.id - b.id);
  return data;
}
