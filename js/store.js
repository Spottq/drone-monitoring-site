import { drone_types, observation_posts, zones } from './config.js';
const tableNames = ['drone_types', 'drones', 'observation_posts', 'zones', 'track_points', 'detection_events', 'meta'];
const requestValue = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const complete = (transaction) => new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error || new Error('Транзакция отменена')); });

export async function createStore() {
  if (!globalThis.indexedDB) throw new Error('IndexedDB недоступна в этом браузере');
  const request = indexedDB.open('drone-monitoring-demo', 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const name of tableNames) {
      const table = db.createObjectStore(name, { keyPath: name === 'meta' ? 'key' : 'id' });
      if (name === 'drones') table.createIndex('code', 'code', { unique: true });
      if (name === 'track_points') table.createIndex('drone_ts', ['drone_id', 'ts'], { unique: true });
      if (name === 'detection_events') table.createIndex('ts', 'ts');
    }
  };
  request.onblocked = () => { console.warn('Закройте другие вкладки приложения для обновления базы'); };
  const db = await requestValue(request);
  db.onversionchange = () => db.close();
  const state = { drones: new Map(), track_points: [], detection_events: [], tracks: new Map(), meta: new Map() };
  const listeners = new Set();
  async function load() {
    const transaction = db.transaction(['drones', 'track_points', 'detection_events', 'meta'], 'readonly');
    const done = complete(transaction);
    const [drones, points, events, meta] = await Promise.all(['drones', 'track_points', 'detection_events', 'meta'].map((name) => requestValue(transaction.objectStore(name).getAll())));
    await done;
    state.drones = new Map(drones.map((drone) => [drone.id, drone]));
    state.track_points = points.sort((a, b) => a.ts.localeCompare(b.ts) || a.id - b.id);
    state.detection_events = events.sort((a, b) => a.ts.localeCompare(b.ts) || a.id - b.id);
    state.meta = new Map(meta.map(({ key, value }) => [key, value]));
    state.tracks.clear();
    for (const point of state.track_points) {
      if (!state.tracks.has(point.drone_id)) state.tracks.set(point.drone_id, []);
      state.tracks.get(point.drone_id).push(point);
    }
  }
  const refs = db.transaction(['drone_types', 'observation_posts', 'zones'], 'readwrite');
  const refsDone = complete(refs);
  for (const [name, rows] of [['drone_types', drone_types], ['observation_posts', observation_posts], ['zones', zones]]) for (const row of rows) refs.objectStore(name).put(row);
  await refsDone;
  await load();
  const notify = () => listeners.forEach((listener) => listener(state));
  return {
    state,
    subscribe(handler) { listeners.add(handler); return () => listeners.delete(handler); },
    async saveBatch(batch, meta = {}) {
      const names = ['drones', 'track_points', 'detection_events', 'meta'];
      const transaction = db.transaction(names, 'readwrite');
      const done = complete(transaction);
      for (const name of names.slice(0, 3)) for (const row of batch[name] ?? []) transaction.objectStore(name).put(row);
      for (const [key, value] of Object.entries(meta)) transaction.objectStore('meta').put({ key, value });
      await done;
      for (const drone of batch.drones ?? []) state.drones.set(drone.id, drone);
      let chronological = true;
      for (const point of batch.track_points ?? []) {
        const previous = state.track_points.at(-1);
        state.track_points.push(point);
        // Заданное пользователем стартовое время может оказаться раньше архива.
        if (previous && previous.ts > point.ts) chronological = false;
        if (!state.tracks.has(point.drone_id)) state.tracks.set(point.drone_id, []);
        const track = state.tracks.get(point.drone_id), latest = track.at(-1);
        track.push(point);
        if (latest && latest.ts > point.ts) track.sort((a, b) => a.ts.localeCompare(b.ts) || a.id - b.id);
      }
      if (!chronological) state.track_points.sort((a, b) => a.ts.localeCompare(b.ts) || a.id - b.id);
      state.detection_events.push(...(batch.detection_events ?? []));
      Object.entries(meta).forEach(([key, value]) => state.meta.set(key, value));
      notify();
    },
    async setting(key, value) { await this.saveBatch({}, { [key]: value }); },
    async clear() {
      const transaction = db.transaction(['drones', 'track_points', 'detection_events', 'meta'], 'readwrite');
      const done = complete(transaction);
      for (const name of ['drones', 'track_points', 'detection_events', 'meta']) transaction.objectStore(name).clear();
      await done;
      await load();
      notify();
    },
    nextIds() {
      const max = (rows) => rows.reduce((value, row) => Math.max(value, row.id), 0) + 1;
      return { nextDroneId: max([...state.drones.values()]), nextPointId: max(state.track_points), nextEventId: max(state.detection_events) };
    },
    track(id, from = '', to = '\uffff') { return (state.tracks.get(Number(id)) ?? []).filter((point) => point.ts >= from && point.ts <= to); },
    latest(id) { return state.tracks.get(Number(id))?.at(-1) ?? null; },
    close() { db.close(); listeners.clear(); },
  };
}
