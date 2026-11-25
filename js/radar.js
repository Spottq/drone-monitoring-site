import { bearing, distance, normalizeHeading } from './utils/geo.js';

// Интервал (from, from + travel] учитывает переход через север и пропуск кадров.
export function sweptBearing(from, travel, target) {
  if (travel <= 0) return false;
  if (travel >= 360) return true;
  const ahead = normalizeHeading(target - from);
  return ahead > 1e-8 && ahead <= travel + 1e-8;
}

// lostTtlMs — сколько миллисекунд работы симуляции потерянный объект остаётся в списке и на карте
// (пауза не считается); keepLost — запасной предел числа потерянных объектов.
export function createRadarTracker(posts, { periodMs = 6000, lostTtlMs = 60000, keepLost = 50 } = {}) {
  let turn = 0, elapsedWallMs = 0;
  let latest = [];
  const observed = new Map(), tracks = new Map(), lastFixWall = new Map(), lostSince = new Map(), shown = new Map(), coveredAt = new Map();
  const forget = (id) => { observed.delete(id); tracks.delete(id); lastFixWall.delete(id); lostSince.delete(id); shown.delete(id); coveredAt.delete(id); };
  const angle = (index) => normalizeHeading(turn + (posts[index].scan_phase_deg ?? index * 90));
  return {
    angles() { return posts.map((post, index) => ({ id: post.id, heading: angle(index) })); },
    updateRows(rows) {
      latest = rows;
      const ids = new Set(rows.map((row) => row.id));
      // Время последней точки в покрытии: от него идёт отсчёт до потери вне зоны радаров.
      for (const row of rows) if (row.point?.post_id !== null && row.point?.post_id !== undefined) coveredAt.set(row.id, row.point.ts);
      // Объект, ушедший из симулятора, остаётся со статусом «Потерян» и последней фиксацией.
      for (const [id, row] of observed) if (!ids.has(id) && row.status !== 'lost') observed.set(id, { ...row, status: 'lost' });
      // Потеря — состояние источника, а не новое измерение положения.
      for (const row of rows) if (row.status === 'lost' && observed.has(row.id)) {
        observed.set(row.id, { ...observed.get(row.id), status: 'lost' });
      }
      // Через минуту после потери объект убирается из списка и с карты.
      for (const [id, row] of observed) {
        if (row.status !== 'lost') continue;
        if (!lostSince.has(id)) lostSince.set(id, elapsedWallMs);
        else if (elapsedWallMs - lostSince.get(id) >= lostTtlMs) forget(id);
      }
      const lost = [...observed.values()].filter((row) => row.status === 'lost').sort((a, b) => lostSince.get(a.id) - lostSince.get(b.id) || a.id - b.id);
      for (const row of lost.slice(0, Math.max(0, lost.length - keepLost))) forget(row.id);
    },
    advance(elapsedMs, speed = 1) {
      elapsedWallMs += Math.max(0, elapsedMs);
      const travel = Math.max(0, elapsedMs) * speed / periodMs * 360;
      const hits = [];
      for (const row of latest) {
        if (!row.point || row.status === 'lost') continue;
        const post = posts.find((candidate, index) => distance(candidate, row.point) <= candidate.radius_m
          && sweptBearing(angle(index), travel, bearing(candidate, row.point)));
        if (!post) continue;
        const previous = observed.get(row.id);
        // Один и тот же пакет может пересечь несколько лучей; повтор не продлевает трек.
        if (previous?.point.ts === row.point.ts && previous?.point.id === row.point.id) continue;
        const point = { ...row.point, post_id: post.id };
        observed.set(row.id, { ...row, point, last_seen: point.ts });
        lastFixWall.set(row.id, elapsedWallMs);
        const samples = tracks.get(row.id) ?? [];
        samples.push(point);
        const cutoff = Date.parse(point.ts) - 30 * 60000;
        tracks.set(row.id, samples.filter((sample) => Date.parse(sample.ts) >= cutoff));
        hits.push(row.id);
      }
      turn = normalizeHeading(turn + travel);
      return hits;
    },
    rows() { return [...observed.values()]; },
    // До первой фиксации объекта нет. Дальше маркер следует модельному полёту: в покрытии — по
    // маршруту, вне покрытия — по прямой. Для объекта вне покрытия считается время вне зоны радаров.
    // Потерянный объект остаётся в последней показанной точке.
    motionRows() {
      const live = new Map(latest.map((row) => [row.id, row]));
      return [...observed.values()].map((row) => {
        const current = live.get(row.id)?.point;
        let point = current ?? row.point;
        if (row.status === 'lost') point = shown.get(row.id) ?? row.point;
        shown.set(row.id, point);
        const outside = row.status !== 'lost' && Boolean(current) && current.post_id === null;
        const seconds = outside ? Math.max(0, (Date.parse(current.ts) - Date.parse(coveredAt.get(row.id) ?? row.point.ts)) / 1000 - 1) : 0;
        return {
          ...row, point, reckoned: outside, outOfCoverage: outside ? { seconds } : null,
          estimated: row.status !== 'lost' && (outside || elapsedWallMs - lastFixWall.get(row.id) > 3000),
          radar_fix_at: row.last_seen,
        };
      });
    },
    tracks() { return tracks; },
    reset() { turn = 0; elapsedWallMs = 0; latest = []; observed.clear(); tracks.clear(); lastFixWall.clear(); lostSince.clear(); shown.clear(); coveredAt.clear(); },
  };
}
