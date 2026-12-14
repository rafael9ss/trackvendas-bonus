// Regenerate committed map geometry: node --use-system-ca scripts/build-world-map.mjs
// Natural Earth boundaries are public domain. Google DSPL coordinates supplement small territories.
import { mkdir, writeFile } from 'node:fs/promises';

const boundariesUrl = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson';
const coordinatesUrl = 'https://raw.githubusercontent.com/google/dspl/master/samples/google/canonical/countries.csv';
async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.text();
}
const [geojson, csv] = await Promise.all([download(boundariesUrl), download(coordinatesUrl)]);
const project = (lon, lat) => [Number((30 + (lon + 180) * 2.5).toFixed(1)), Number((18 + (85 - lat) * 2.5).toFixed(1))];
const locations = {};
for (const row of csv.trim().split(/\r?\n/).slice(1)) {
  const [code, latitude, longitude] = row.split(',');
  if (/^[A-Z]{2}$/.test(code) && latitude && longitude && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))) {
    locations[code] = project(Number(longitude), Number(latitude));
  }
}
// Representative country positions for ISO entries absent from the older CSV.
for (const [code, lon, lat] of [['BQ', -68.26, 12.2], ['CW', -68.99, 12.17], ['SX', -63.05, 18.04], ['SS', 29.69, 7.86], ['XK', 20.9, 42.58], ['AX', 19.9, 60.2], ['BL', -62.833, 17.9], ['MF', -63.066, 18.0833], ['UM', -177.37, 28.2]]) locations[code] = project(lon, lat);
const features = JSON.parse(geojson).features.map(feature => {
  const properties = feature.properties;
  const code = /^[A-Z]{2}$/.test(properties.ISO_A2_EH) ? properties.ISO_A2_EH : properties.ADM0_A3 === 'KOS' ? 'XK' : '';
  if (code) locations[code] = project(properties.LABEL_X, properties.LABEL_Y);
  const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  const path = polygons.flatMap(polygon => polygon.map(ring => {
    const points = ring.map(([lon, lat]) => project(lon, lat));
    return points.map(([x, y], index) => `${index ? 'L' : 'M'}${x},${y}`).join('') + 'Z';
  })).join('');
  return { code, path };
});
if (features.length < 170 || Object.keys(locations).length < 240) throw new Error('Incomplete world map source data');
await mkdir(new URL('../src/data/', import.meta.url), { recursive: true });
await writeFile(new URL('../src/data/worldMap.json', import.meta.url), JSON.stringify({ width: 960, height: 460, features, locations }));
console.log(`World map generated: ${features.length} boundaries, ${Object.keys(locations).length} country positions`);
