import * as THREE from 'three';
import { lngLatToScene } from '../src/geo/projection';
import { fetchData } from '../src/data/fetchData';

export interface Basin { name: string; outletLngLat: [number, number] }
export interface StreamFeature { geometry?: { type: string; coordinates: unknown } }

function validCoordinate(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number' && Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

export function validateStreamGeoJson(raw: unknown): StreamFeature[] {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { features?: unknown }).features)) throw new Error('streams GeoJSON is malformed');
  const features = (raw as { features: unknown[] }).features;
  if (features.length === 0) throw new Error('streams GeoJSON is empty');
  for (const [index, feature] of features.entries()) {
    if (typeof feature !== 'object' || feature === null) throw new Error(`stream feature ${index} is malformed`);
    const geometry = (feature as StreamFeature).geometry;
    if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2 || geometry.coordinates.some((point) => !validCoordinate(point))) {
      throw new Error(`stream feature ${index} has invalid LineString coordinates`);
    }
  }
  return features as StreamFeature[];
}

export function validateBasins(raw: unknown): Basin[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('basin overlay manifest is empty or malformed');
  return raw.map((value, index) => {
    if (typeof value !== 'object' || value === null) throw new Error(`basin overlay ${index} is malformed`);
    const basin = value as Record<string, unknown>;
    if (typeof basin.name !== 'string' || basin.name.trim() === '' || !Array.isArray(basin.outletLngLat) || basin.outletLngLat.length < 2 || !validCoordinate(basin.outletLngLat)) {
      throw new Error(`basin overlay ${index} has invalid outlet`);
    }
    return { name: basin.name, outletLngLat: [basin.outletLngLat[0], basin.outletLngLat[1]] as [number, number] };
  });
}

function labelSprite(text: string): THREE.Sprite { const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 96; const context = canvas.getContext('2d')!; context.fillStyle = 'rgba(31,45,56,.88)'; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = '#f5e9c9'; context.font = 'bold 30px ui-monospace, monospace'; context.fillText(text, 16, 60); const texture = new THREE.CanvasTexture(canvas); const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false })); sprite.scale.set(160, 30, 1); return sprite; }

export async function createOverlays(sample: (x: number, z: number) => number): Promise<THREE.Group> {
  const group = new THREE.Group(); group.name = 'overlays'; const streamsResponse = await fetchData('hydro/streams.geojson'); if (!streamsResponse.ok) throw new Error(`streams GeoJSON ${streamsResponse.status}`); const streams = validateStreamGeoJson(await streamsResponse.json()); const positions: number[] = [];
  for (const feature of streams) { const points = feature.geometry!.coordinates as [number, number][]; for (let i = 0; i < points.length - 1; i++) { const a = lngLatToScene(points[i]); const b = lngLatToScene(points[i + 1]); positions.push(a[0], sample(a[0], a[2]) + 2, a[2], b[0], sample(b[0], b[2]) + 2, b[2]); } }
  if (positions.length === 0) throw new Error('streams GeoJSON contains no drawable segments');
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#2f6f9f', transparent: true, opacity: 0.95 })); lines.name = 'streams'; group.add(lines);
  const basinsResponse = await fetchData('hydro/basins.json'); if (!basinsResponse.ok) throw new Error(`basin overlay manifest ${basinsResponse.status}`); const basins = validateBasins(await basinsResponse.json()); const outletRanks = new Map<string, number>(); for (const basin of basins) { const [baseX, , baseZ] = lngLatToScene(basin.outletLngLat); const key = `${baseX.toFixed(1)}:${baseZ.toFixed(1)}`; const rank = outletRanks.get(key) ?? 0; outletRanks.set(key, rank + 1); const groundY = sample(baseX, baseZ); const marker = new THREE.Mesh(new THREE.SphereGeometry(10, 8, 6), new THREE.MeshBasicMaterial({ color: '#f3c08b' })); marker.position.set(baseX, groundY + 2, baseZ); marker.name = `basin-outlet-${basin.name}`; group.add(marker); // Keep the marker at the source outlet; stack the 160 m label cards with deterministic spacing.
    const label = labelSprite(basin.name); label.position.set(baseX + rank * 185, groundY + 40 + rank * 34, baseZ); group.add(label); }
  return group;
}
