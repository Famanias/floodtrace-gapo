import * as THREE from 'three';
import { lngLatToScene } from '../src/geo/projection';

interface Basin { name: string; outletLngLat: [number, number] }
interface StreamFeature { geometry?: { type: string; coordinates: unknown } }

function labelSprite(text: string): THREE.Sprite { const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 96; const context = canvas.getContext('2d')!; context.fillStyle = 'rgba(31,45,56,.88)'; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = '#f5e9c9'; context.font = 'bold 30px ui-monospace, monospace'; context.fillText(text, 16, 60); const texture = new THREE.CanvasTexture(canvas); const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false })); sprite.scale.set(160, 30, 1); return sprite; }

export async function createOverlays(sample: (x: number, z: number) => number): Promise<THREE.Group> {
  const group = new THREE.Group(); group.name = 'overlays'; const streams = await (await fetch('/data/hydro/streams.geojson')).json() as { features: StreamFeature[] }; const positions: number[] = [];
  for (const feature of streams.features ?? []) { if (feature.geometry?.type !== 'LineString' || !Array.isArray(feature.geometry.coordinates)) continue; const points = feature.geometry.coordinates as [number, number][]; for (let i = 0; i < points.length - 1; i++) { const a = lngLatToScene(points[i]); const b = lngLatToScene(points[i + 1]); positions.push(a[0], sample(a[0], a[2]) + 2, a[2], b[0], sample(b[0], b[2]) + 2, b[2]); } }
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#2f6f9f', transparent: true, opacity: 0.95 })); lines.name = 'streams'; group.add(lines);
  const basins = await (await fetch('/data/hydro/basins.json')).json() as Basin[]; const outletRanks = new Map<string, number>(); for (const basin of basins) { const [baseX, , baseZ] = lngLatToScene(basin.outletLngLat); const key = `${baseX.toFixed(1)}:${baseZ.toFixed(1)}`; const rank = outletRanks.get(key) ?? 0; outletRanks.set(key, rank + 1); const groundY = sample(baseX, baseZ); const marker = new THREE.Mesh(new THREE.SphereGeometry(10, 8, 6), new THREE.MeshBasicMaterial({ color: '#f3c08b' })); marker.position.set(baseX, groundY + 2, baseZ); marker.name = `basin-outlet-${basin.name}`; group.add(marker); // Keep the marker at the source outlet; stack the 160 m label cards with deterministic spacing.
    const label = labelSprite(basin.name); label.position.set(baseX + rank * 185, groundY + 40 + rank * 34, baseZ); group.add(label); }
  return group;
}
