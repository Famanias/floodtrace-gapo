import { apoBust, warrior } from './head';
import { circle, FOUNDATION_M, hash, type ModelBuilder, type Point } from './kit';
import { OSM, PHOTO, type LandmarkModel } from './model';
import { arc, clump, hedge, metalRail } from './props';
import { place } from './shape';

const RAD = Math.PI / 180;

function ulo(m: ModelBuilder): void {
  const ring = m.detailed ? 56 : 32;
  m.block(circle(6.6, ring), -FOUNDATION_M, 0.16, '#d9a63a', '#d9a63a', 'paint');
  m.turned('paint', '#3f7a38', [[6.42, 0.16], [6.36, 0.32], [6.2, 0.34]], ring);
  m.turned('wall', '#8cc152', [[6.2, 0.34], [6.05, 0.52], [5.9, 0.6], [5.42, 1.24]], ring);
  m.turned('wall', '#dfe3d8', [[5.42, 1.24], [5.5, 1.28], [5.5, 1.42], [5.2, 1.46]], ring);
  m.cap('grass', '#5d5138', circle(5.2, ring), 1.44);
  metalRail(m, circle(5.32, m.detailed ? 30 : 16), 1.44, 1, '#e4e8e4', 3, true);
  // Dark granite plinth with a red line, under a wide pale disc with lights.
  m.turned('granite', '#3c4147', [[2.78, 1.3], [2.36, 3.7]], 32);
  m.turned('granite', '#84352b', [[2.38, 3.7], [2.34, 3.88]], 32);
  m.turned('granite', '#3c4147', [[2.34, 3.88], [2.18, 4.75]], 32);
  m.turned('concrete', '#a6a69f', [[2.18, 4.75], [2.95, 5.08]], ring);
  m.turned('concrete', '#dcdcd4', [[2.95, 5.08], [3.04, 5.14], [3.04, 5.28], [2.5, 5.44], [0, 5.5]], ring);
  const turn = 225; // Looks south-west, at traffic coming up Rizal Avenue.
  place(m, 'skin', apoBust(2, m.detailed), turn, 0, 0, 5.46);
  const at = (angle: number, radius: number): Point => [Math.cos(angle * RAD) * radius, Math.sin(angle * RAD) * radius];
  for (const offset of [-28, 28]) {
    const [u, v] = at(turn + offset, 2.72);
    m.box(u, v, 5.42, 0.26, 0.26, 0.2, '#22262a', 'paint');
    m.box(u, v, 5.6, 0.2, 0.2, 0.05, '#fff0cf', 'lamp');
  }
  for (const offset of [45, 135, 225, 315]) {
    const angle = turn + offset;
    m.block(circle(0.6, 4, ...at(angle, 3.75), (angle + 45) * RAD), 1.4, 2.05, '#c9c8c0', '#c9c8c0', 'concrete');
    place(m, 'skin', warrior(2.45, m.detailed), angle, ...at(angle, 3.75), 2.05);
    hedge(m, arc(4.65, angle + 9, angle + 81, 6), 1.4, 0.55);
    hedge(m, arc(3.8, angle + 14, angle + 76, 5), 1.42, 0.68);
    if (!m.detailed) continue;
    // Loose shoots and flowers over the clipped leaves.
    for (let i = 0; i < 9; i += 1) {
      const [u, v] = at(angle + 12 + i * 8, 4.2 + hash(i, angle) * 0.7);
      clump(m, u, v, 2.05 + hash(angle, i) * 0.35, 0.16, i % 3 ? '#6b9a3e' : '#c8443c');
    }
  }
}

export const ULO: LandmarkModel = {
  name: 'Ulo ng Apo',
  height: 8.6,
  source: `Position and island size: the "Apo Rotonda" roundabout in ${OSM}. Shape and colours: photos from 2025 and earlier on ${PHOTO}.`,
  guessed: 'The direction it looks, and the back of the statues. Heights are estimated from a photo.',
  build: ulo,
};
