import { config, observation_posts, zones } from './config.js';
import { formatTime, statusNames, typeName } from './utils/ui.js';
import { headingDelta } from './utils/geo.js';
import { getUavIcon, getRadarIcon, unknownBadge } from './uavIcons.js';
import { createRadarLayer } from './radarLayer.js';

// DOM-узлы вместо HTML-строк: названия выводятся как текст, без риска внедрения разметки.
function popup(title, lines) {
  const container = document.createElement('div');
  const heading = document.createElement('div');
  heading.className = 'popup-title';
  const strong = document.createElement('strong');
  strong.textContent = title;
  heading.append(strong);
  container.append(heading);
  for (const line of lines) {
    const paragraph = document.createElement('p');
    paragraph.className = 'popup-line';
    paragraph.textContent = line;
    container.append(paragraph);
  }
  return container;
}

// Всплывающее окно БПЛА создаётся один раз; при обновлении меняется только текст.
// Раньше окно пересоздавалось каждый такт, и на ×10 кнопка «Подробнее» не успевала нажаться.
function createDronePopup(onDetails) {
  const root = document.createElement('div');
  const head = document.createElement('div');
  head.className = 'popup-title';
  const code = document.createElement('strong');
  const status = document.createElement('span');
  status.className = 'status-pill';
  head.append(code, status);
  const type = document.createElement('p'); type.className = 'popup-line';
  const metrics = document.createElement('p'); metrics.className = 'popup-line';
  const coordinates = document.createElement('p'); coordinates.className = 'popup-line mono';
  const fix = document.createElement('p'); fix.className = 'popup-muted';
  const actions = document.createElement('div'); actions.className = 'popup-actions';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button-primary';
  button.textContent = 'Подробнее';
  actions.append(button);
  root.append(head, type, metrics, coordinates, fix, actions);
  let currentId = null;
  button.addEventListener('click', () => onDetails(currentId));
  return {
    root,
    update(row) {
      const p = row.point;
      currentId = row.id;
      code.textContent = row.code;
      status.textContent = statusNames[row.status];
      status.dataset.status = row.status;
      status.style.setProperty('--c', config.colors[row.status]);
      type.textContent = typeName(row.type_id);
      metrics.textContent = `${Math.round(p.altitude_m)} м · ${p.speed_kmh.toFixed(1)} км/ч · ${Math.round(p.heading_deg) % 360}°`;
      coordinates.textContent = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
      fix.textContent = row.radar_fix_at ? `Фиксация поста: ${formatTime(row.radar_fix_at)}` : formatTime(p.ts);
    },
  };
}

export function createMap(container, { radar = false, onNotice = () => {}, onDetails = () => {}, onUserMove = () => {} } = {}) {
  const L = window.L;
  if (!L) {
    onNotice('Не удалось загрузить Leaflet из папки vendor/. Проверьте, что папка опубликована вместе с сайтом, и перезагрузите страницу.', true);
    return null;
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const map = L.map(container, {
    center: [config.center.lat, config.center.lon], zoom: config.zoom,
    zoomControl: false, minZoom: 9, maxZoom: config.tiles.maxZoom,
  });
  const zoomControl = L.control.zoom({ position: 'bottomright', zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(map);
  const scale = L.control.scale({ position: 'bottomright', imperial: false, metric: true }).addTo(map);
  function localizeScale() {
    scale.getContainer().querySelectorAll('.leaflet-control-scale-line').forEach((line) => {
      line.textContent = line.textContent.replace(' km', ' км').replace(' m', ' м');
    });
  }
  // Подписи зон и постов на мелком масштабе накладываются друг на друга — скрываем их.
  function zoomClasses() {
    container.classList.toggle('map-zoomed-out', map.getZoom() < 11);
    localizeScale();
  }
  map.on('zoomend moveend', zoomClasses);
  map.on('popupopen', ({ popup: activePopup }) => {
    const close = activePopup.getElement()?.querySelector('.leaflet-popup-close-button');
    close?.setAttribute('aria-label', 'Закрыть окно');
    close?.setAttribute('title', 'Закрыть окно');
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');

  let successfulTiles = 0;
  // Таймер сообщает о зависшей загрузке, но не подменяет подложку фиктивной картой.
  const loadingTimer = window.setTimeout(() => {
    if (!successfulTiles) {
      onNotice('Подложка карты не загрузилась. Условные зоны, посты и объекты остаются видимыми. Проверьте подключение к интернету.', true);
    }
  }, 12000);
  const tiles = L.tileLayer(config.tiles.url, { attribution: config.tiles.attribution, className: 'basemap', maxZoom: config.tiles.maxZoom });
  tiles.on('tileload', () => {
    successfulTiles += 1;
    window.clearTimeout(loadingTimer);
    onNotice('', false);
  });
  tiles.addTo(map);

  const zoneLayer = L.layerGroup().addTo(map);
  const postLayer = L.layerGroup().addTo(map);
  const boundaryLayer = L.layerGroup().addTo(map);
  const sceneBounds = L.latLngBounds([]);
  const zoneShapes = new Map();
  const postShapes = new Map();
  const droneMarkers = new Map();
  const ghostLayer = L.layerGroup().addTo(map);
  const trackLayer = L.layerGroup().addTo(map), droneLayer = L.layerGroup().addTo(map);
  let lastRows = new Map();
  let userMoved = false;
  // Во время анимации масштаба Leaflet уже перешёл на новый зум, а слои ещё растянуты
  // CSS-трансформацией старого. Линия или маркер, перерисованные в этот момент,
  // встают не туда («съезжают»), пока зум не закончится. Поэтому на время зума
  // лучи, треки и маркеры замирают, а после — догоняют текущее положение.
  let zooming = false, pendingAngles = null;
  map.on('zoomstart', () => { zooming = true; });
  // moveend — страховка: если зум прервали (map.stop()), слои не останутся замороженными.
  map.on('zoomend moveend', () => {
    if (!zooming) return;
    zooming = false;
    for (const entry of droneMarkers.values()) {
      if (entry.pending) { entry.marker.setLatLng(entry.pending); entry.pending = null; }
      drawTrail(entry);
    }
    if (pendingAngles) { radarController?.render(pendingAngles); pendingAngles = null; }
  });

  // Конец трека «привязан» к маркеру, поэтому линия тянется за дроном без рывков.
  function drawTrail(entry) {
    if (zooming || !entry.line || !entry.trailBase) return;
    const head = entry.marker.getLatLng();
    entry.line.setLatLngs([...entry.trailBase, [head.lat, head.lng]]);
  }
  // Во время зума положение запоминается и применяется на zoomend.
  function place(entry, latlng) {
    if (zooming) { entry.pending = latlng; return; }
    entry.pending = null;
    entry.marker.setLatLng(latlng);
  }
  function moveMarker(entry, to, animate, duration) {
    if (animate && entry.target?.[0] === to[0] && entry.target?.[1] === to[1]) return;
    cancelAnimationFrame(entry.frame);
    clearTimeout(entry.finish);
    entry.target = to;
    const from = entry.pending ? L.latLng(entry.pending) : entry.marker.getLatLng();
    if (!animate || reducedMotion) { place(entry, to); return; }
    const start = performance.now();
    const frame = (now) => {
      const ratio = Math.min(1, (now - start) / duration);
      place(entry, [from.lat + (to[0] - from.lat) * ratio, from.lng + (to[1] - from.lng) * ratio]);
      drawTrail(entry);
      if (ratio < 1) entry.frame = requestAnimationFrame(frame);
    };
    entry.frame = requestAnimationFrame(frame);
    // Если кадры анимации не приходят (вкладка не отрисовывается), маркер всё равно встанет на место.
    entry.finish = setTimeout(() => { cancelAnimationFrame(entry.frame); place(entry, to); drawTrail(entry); }, duration + 60);
  }

  L.circle([config.center.lat, config.center.lon], {
    radius: config.radius_m, color: '#8E949D', weight: 1, opacity: 0.7, dashArray: '4 8',
    fill: false, interactive: false,
  }).addTo(boundaryLayer);

  for (const zone of zones) {
    const shape = L.geoJSON(zone.polygon_geojson, {
      style: { color: config.colors.in_zone, weight: 1.6, fillColor: config.colors.zone, fillOpacity: 0.16, className: 'zone-shape' },
    }).addTo(zoneLayer);
    shape.bindTooltip(zone.name, { permanent: true, direction: 'bottom', offset: [0, 18], className: 'scene-label zone-label' });
    shape.bindPopup(popup(zone.name, ['Контролируемая зона']));
    zoneShapes.set(zone.id, shape);
    sceneBounds.extend(shape.getBounds());
  }

  for (const post of observation_posts) {
    const coverage = L.circle([post.lat, post.lon], {
      radius: post.radius_m, color: config.colors.accent, weight: 1, opacity: 0.55,
      dashArray: '3 6', fillColor: config.colors.accent, fillOpacity: 0.035,
    }).addTo(postLayer);
    const stationIcon = getRadarIcon();
    const station = document.createElement('div');
    station.className = 'radar-station';
    if (stationIcon) station.append(stationIcon);
    const marker = stationIcon ? L.marker([post.lat, post.lon], {
      icon: L.divIcon({ html: station, className: 'radar-marker', iconSize: [32, 32], iconAnchor: [16, 16] }),
      title: post.name, keyboard: true,
    }).addTo(postLayer) : L.circleMarker([post.lat, post.lon], {
      radius: 6, color: '#BBF7D0', weight: 1.5, fillColor: config.colors.accent, fillOpacity: 1,
    }).addTo(postLayer);
    marker.bindTooltip(`П-${String(post.id).padStart(2, '0')}`, { permanent: true, direction: 'top', offset: [0, -18], className: 'scene-label post-label' });
    const lines = [`Радиус покрытия: ${(post.radius_m / 1000).toFixed(1)} км.`, `Координаты: ${post.lat.toFixed(5)}, ${post.lon.toFixed(5)}.`];
    marker.bindPopup(popup(post.name, lines));
    coverage.bindPopup(popup(post.name, lines));
    postShapes.set(post.id, { marker, coverage });
    sceneBounds.extend(coverage.getBounds());
  }

  const layers = { zones: zoneLayer, posts: postLayer, boundary: boundaryLayer };
  // Перетаскивание и масштаб пользователем отключают автоподгонку и слежение.
  map.on('dragstart', () => { userMoved = true; onUserMove(); });
  const markMoved = () => { userMoved = true; };
  container.addEventListener('wheel', markMoved, { passive: true });
  container.addEventListener('touchstart', markMoved, { passive: true });
  zoomControl.getContainer().addEventListener('click', markMoved);

  function fitScene(animate = false) {
    map.fitBounds(sceneBounds, { padding: [24, 24], maxZoom: config.zoom, animate });
  }
  // Пока пользователь не двигал карту, при изменении размера контейнера район вписывается заново.
  const observer = new ResizeObserver(() => {
    map.invalidateSize({ animate: false, debounceMoveend: true });
    if (!userMoved && container.clientWidth > 0 && container.clientHeight > 0) fitScene(false);
  });
  observer.observe(container);
  fitScene(false);
  zoomClasses();

  const radarController = radar ? createRadarLayer(L, map, observation_posts) : null;

  function prepareView() {
    // Скрытая вкладка могла оставить Leaflet с нулевыми размерами: flyTo требует пересчёта.
    map.stop();
    map.invalidateSize({ animate: false });
    return container.clientWidth > 0 && container.clientHeight > 0;
  }

  return {
    setRadarAngles(angles) {
      if (zooming) pendingAngles = angles;
      else radarController?.render(angles);
    },
    setEstimatedIds(ids) {
      for (const [id, entry] of droneMarkers) entry.symbol.classList.toggle('is-estimated', ids.has(id));
    },
    renderDrones(rows, tracks, { selectedId = null, showAllTracks = true, animate = true, animationSpeed = 1, time = new Date().toISOString(), trackMinutes = 5 } = {}) {
      lastRows = new Map(rows.map((row) => [row.id, row]));
      for (const [id, entry] of droneMarkers) if (!lastRows.has(id)) { cancelAnimationFrame(entry.frame); clearTimeout(entry.finish); droneLayer.removeLayer(entry.marker); if (entry.line) trackLayer.removeLayer(entry.line); droneMarkers.delete(id); }
      const since = Date.parse(time) - trackMinutes * 60000;
      for (const row of rows) {
        if (!row.point) continue;
        const p = row.point;
        let entry = droneMarkers.get(row.id);
        if (!entry) {
          const symbol = document.createElement('div');
          symbol.className = 'uav-symbol is-new';
          const typeIcon = getUavIcon(row.type_id);
          if (typeIcon) {
            symbol.classList.add('has-type-icon', `uav-${typeIcon.name}`);
            const heading = document.createElement('div');
            heading.className = 'uav-heading';
            heading.append(typeIcon.svg);
            if (typeIcon.name === 'quadcopter') {
              const vector = document.createElement('span');
              vector.className = 'uav-course-vector';
              vector.setAttribute('aria-hidden', 'true');
              heading.append(vector);
            }
            symbol.append(heading);
            if (typeIcon.name === 'unknown') symbol.append(unknownBadge());
          } else {
            // Запасная стрелка, если файл иконки не загрузился.
            symbol.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 21 21 12 16 3 21Z"/></svg>';
          }
          const size = typeIcon?.name === 'unknown' ? 30 : typeIcon ? 28 : 26;
          const marker = L.marker([p.lat, p.lon], { icon: L.divIcon({ html: symbol, className: 'uav-marker', iconSize: [size, size], iconAnchor: [size / 2, size / 2] }), title: row.code, keyboard: true }).addTo(droneLayer);
          marker.bindTooltip(document.createTextNode(row.code), { direction: 'right', offset: [14, 0], className: 'scene-label uav-label' });
          const card = createDronePopup(onDetails);
          marker.bindPopup(card.root, { minWidth: 220 });
          entry = { marker, symbol, card, rotation: p.heading_deg, frame: null, target: [p.lat, p.lon], pointTime: p.ts };
          droneMarkers.set(row.id, entry);
        }
        entry.rotation += headingDelta(entry.rotation, p.heading_deg);
        entry.symbol.style.setProperty('--drone-color', config.colors[row.status]);
        entry.symbol.style.setProperty('--heading', `${entry.rotation}deg`);
        const interval = Math.max(0, Date.parse(p.ts) - Date.parse(entry.pointTime)) / animationSpeed;
        const duration = Math.max(40, Math.min(1500, interval || 1000 / animationSpeed));
        entry.symbol.style.setProperty('--heading-duration', `${duration}ms`);
        entry.symbol.classList.toggle('is-selected', row.id === selectedId);
        entry.symbol.classList.toggle('is-in-zone', row.status === 'in_zone');
        entry.symbol.classList.toggle('is-estimated', Boolean(row.estimated));
        entry.marker.setZIndexOffset(row.id === selectedId ? 1000 : 0);
        entry.card.update(row);
        // Трек: точки полёта за выбранное окно; последняя вершина — текущее положение маркера.
        const show = showAllTracks || row.id === selectedId;
        // При анимации точка-цель не входит в трек: линию до неё «дорисовывает» сам маркер.
        const points = show ? (tracks.get(row.id) ?? []).filter((point) => Date.parse(point.ts) >= since && point.ts <= time && (!animate || point.ts < p.ts)) : [];
        if (points.length) {
          if (!entry.line) entry.line = L.polyline([], { weight: 2.2, opacity: 0.55, interactive: false, lineJoin: 'round', lineCap: 'round', smoothFactor: 0.5 }).addTo(trackLayer);
          entry.trailBase = points.map((point) => [point.lat, point.lon]);
          const style = `${row.status}/${row.id === selectedId}`;
          if (entry.trailStyle !== style) {
            entry.line.setStyle({ color: config.colors[row.status], opacity: row.id === selectedId ? 0.9 : 0.5, weight: row.id === selectedId ? 3 : 2.2 });
            entry.trailStyle = style;
          }
        } else if (entry.line) { trackLayer.removeLayer(entry.line); entry.line = null; entry.trailStyle = null; }
        moveMarker(entry, [p.lat, p.lon], animate, duration);
        drawTrail(entry);
        entry.pointTime = p.ts;
      }
    },
    // Полные треки периода в истории: тонкие пунктирные линии для контекста.
    setGhostTracks(paths) {
      ghostLayer.clearLayers();
      for (const points of paths) {
        if (points.length < 2) continue;
        L.polyline(points.map((point) => [point.lat, point.lon]), { color: '#86EFAC', weight: 1.4, opacity: 0.35, dashArray: '2 5', interactive: false }).addTo(ghostLayer);
      }
    },
    focusDrone(id, { openPopup = true, zoom = 14 } = {}) {
      const entry = droneMarkers.get(Number(id));
      if (!entry || !prepareView()) return false;
      userMoved = true;
      map.flyTo(entry.marker.getLatLng(), Math.max(map.getZoom(), zoom), { animate: !reducedMotion, duration: 0.35 });
      if (openPopup) { entry.card.update(lastRows.get(Number(id))); entry.marker.openPopup(); }
      return true;
    },
    // Слежение: карта мягко держит выбранный объект в центре.
    follow(id) {
      const entry = droneMarkers.get(Number(id));
      if (!entry || !entry.target || zooming) return;
      map.panTo(entry.target, { animate: !reducedMotion, duration: 0.8, easeLinearity: 1, noMoveStart: true });
    },
    closePopups() { map.closePopup(); },
    setLayerVisible(name, visible) {
      const layer = layers[name];
      if (!layer) return;
      if (visible) layer.addTo(map);
      else map.removeLayer(layer);
      if (name === 'posts' && radarController) {
        if (visible) radarController.layer.addTo(map);
        else map.removeLayer(radarController.layer);
      }
    },
    center() {
      if (!prepareView()) return;
      map.closePopup();
      userMoved = false;
      map.flyToBounds(sceneBounds, { padding: [24, 24], maxZoom: config.zoom, animate: !reducedMotion, duration: 0.35 });
    },
    fitPoints(points) {
      if (!points.length || !prepareView()) return;
      userMoved = true;
      map.fitBounds(L.latLngBounds(points.map((point) => [point.lat, point.lon])), { padding: [40, 40], maxZoom: 15, animate: false });
    },
    focusZone(id) {
      const shape = zoneShapes.get(id);
      if (!shape || !prepareView()) return;
      userMoved = true;
      zoneLayer.addTo(map);
      map.flyToBounds(shape.getBounds(), { padding: [60, 60], maxZoom: 15, animate: !reducedMotion, duration: 0.35 });
      shape.openPopup(shape.getBounds().getCenter());
    },
    focusPost(id) {
      const shapes = postShapes.get(id);
      if (!shapes || !prepareView()) return;
      userMoved = true;
      postLayer.addTo(map);
      map.flyToBounds(shapes.coverage.getBounds(), { padding: [30, 30], animate: !reducedMotion, duration: 0.35 });
      shapes.marker.openPopup();
    },
    refresh() { map.invalidateSize({ animate: false, debounceMoveend: true }); },
    dispose() {
      for (const entry of droneMarkers.values()) { cancelAnimationFrame(entry.frame); clearTimeout(entry.finish); }
      window.clearTimeout(loadingTimer);
      observer.disconnect();
      radarController?.dispose();
      map.remove();
    },
  };
}
