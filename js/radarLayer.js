import { destination } from './utils/geo.js';

export function createRadarLayer(L, map, posts) {
  const pane = map.createPane('radar-sweeps');
  pane.style.zIndex = '390';
  pane.style.pointerEvents = 'none';
  const layer = L.layerGroup().addTo(map);
  // Географические SVG-секторы обрезаются по окну карты даже при сильном приближении.
  // Большой CSS-диск при приближении потребовал бы огромную растровую поверхность.
  const renderer = L.svg({ pane: 'radar-sweeps', padding: 0.15 });
  const sweeps = posts.map((post) => ({
    post,
    sectors: [0.05, 0.1, 0.2].map((opacity, index) => L.polygon([], {
      renderer, pane: 'radar-sweeps', interactive: false, stroke: false,
      color: '#4ADE80', fillOpacity: opacity,
      className: index === 2 ? 'radar-sweep' : 'radar-trail',
    }).addTo(layer)),
    beam: L.polyline([], { renderer, pane: 'radar-sweeps', interactive: false,
      color: '#86EFAC', weight: 1.4, opacity: 0.85 }).addTo(layer),
  }));
  function sector(post, from, to) {
    const points = [[post.lat, post.lon]];
    for (let angle = from; angle <= to; angle += 6) {
      const point = destination(post, angle, post.radius_m);
      points.push([point.lat, point.lon]);
    }
    return points;
  }
  return {
    layer,
    render(angles) {
      for (const { post, sectors, beam } of sweeps) {
        const heading = angles.find((value) => value.id === post.id).heading;
        sectors.forEach((shape, index) => shape.setLatLngs(sector(post, heading - 36 + index * 12, heading - 24 + index * 12)));
        const edge = destination(post, heading, post.radius_m);
        beam.setLatLngs([[post.lat, post.lon], [edge.lat, edge.lon]]);
        const node = sectors[2].getElement();
        if (node) {
          node.dataset.postId = post.id;
          node.style.setProperty('--radar-angle', `${heading}deg`);
          node.setAttribute('aria-hidden', 'true');
        }
      }
    },
    dispose() { map.removeLayer(layer); map.removeLayer(renderer); },
  };
}
