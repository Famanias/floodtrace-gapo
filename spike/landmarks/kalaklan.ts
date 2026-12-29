import { circle, hash, rect, type ModelBuilder, type Point } from './kit';
import { DIRECTORY, WHITE, type LandmarkModel } from './model';
import { clump, lampPost, logFence, metalRail, rock } from './props';

function kalaklan(m: ModelBuilder): void {
  // Round stone terrace on a rocky point.
  m.turned('stone', '#a08872', [[4.7, -5], [4.35, 0.75]], 28);
  m.turned('concrete', '#c3b8a6', [[4.5, 0.75], [4.5, 0.95], [4.1, 0.95], [0, 0.95]], 28);
  for (let i = 0; i < (m.detailed ? 34 : 14); i += 1) {
    const angle = -2.9 + (i / (m.detailed ? 34 : 14)) * 5.6 - 0.2;
    const r = 5.2 + hash(i, 4) * 3.2;
    const [u, v] = [Math.cos(angle) * r, Math.sin(angle) * r - 0.6];
    if (v < 3.4) rock(m, u, v, Math.max(-1.6, m.ground(u, v)), 0.6 + hash(i, 9) * 0.8, '#94897a');
  }
  metalRail(m, circle(4.2, 18).slice(5).concat(circle(4.2, 18).slice(0, 4)), 0.95, 1.15, '#b7bcbd', 4);

  // One-storey shelter: a square room with a door and louvred openings.
  const y = 0.95;
  m.block(rect(-1.7, 1.7, -1.7, 1.7), y, y + 2.75, WHITE, WHITE, 'wall');
  m.block(rect(-2, 2, -2, 2), y + 2.75, y + 3, WHITE, WHITE, 'wall');
  m.block(rect(-1.8, 1.8, -1.8, 1.8), y, y + 0.35, '#c9c6bd', '#c9c6bd', 'concrete');
  m.pane(0, 1.7, y + 0.35, 0.95, 2.05, [0, 1], false, 'paint', '#5b6a6e');
  for (const n of [[1, 0], [-1, 0], [0, -1]] as Point[]) {
    m.pane(n[0] * 1.7, n[1] * 1.7, y + 1.15, 1.5, 1, n, false, 'paint', '#39444a');
    for (let i = 0; i < 4 && m.detailed; i += 1) m.box(n[0] * 1.84, n[1] * 1.84, y + 1.2 + i * 0.25, n[0] ? 0.06 : 1.5, n[1] ? 0.06 : 1.5, 0.1, WHITE, 'paint');
  }

  // Square tapering column.
  m.loft('wall', WHITE, rect(-0.95, 0.95, -0.95, 0.95), y + 3, rect(-0.62, 0.62, -0.62, 0.62), 9.7);
  m.block(rect(-1.05, 1.05, -1.05, 1.05), y + 3, y + 3.22, WHITE, WHITE, 'wall');
  m.turned('wall', WHITE, [[0.75, 9.2], [1.9, 9.85], [2.15, 9.9], [2.15, 10.12], [0, 10.12]], 28);
  metalRail(m, circle(2.05, 16), 10.12, 1.1, '#dfe3e3', 3, true);
  // Posts that carry the flat round roof over the beacon.
  for (const [u, v] of circle(1.55, 6)) m.bar('paint', WHITE, [u, v, 10.1], [u, v, 13], 0.09, 0.09, 8);
  m.turned('wall', '#d9d6cd', [[0, 12.94], [2.35, 13], [2.5, 13.05]], 32);
  m.turned('wall', WHITE, [[2.5, 13.05], [2.5, 13.32], [2.1, 13.42], [1.1, 13.66], [0, 13.72]], 32);
  m.turned('paint', '#cfd4d5', [[0.42, 10.12], [0.42, 10.3], [0.2, 10.4], [0.2, 11.3], [0.46, 11.36]], 14);
  m.turned('lamp', '#fff1c4', [[0.44, 11.36], [0.5, 11.7], [0.44, 12.06]], 14);
  m.turned('paint', '#8c2a22', [[0.5, 12.06], [0.3, 12.3], [0, 12.4]], 14);
  m.bar('paint', '#c9cecf', [0.4, 0.4, 13.5], [0.4, 0.4, 15], 0.035, 0.02, 5);
  m.bar('paint', '#c9cecf', [-0.6, 0.2, 13.5], [-0.6, 0.2, 14.4], 0.025, 0.02, 5);

  // Ladder on one side, warning horns on the other.
  const rung = m.detailed ? 0.32 : 0.9;
  for (const v of [-0.25, 0.25]) m.bar('paint', '#d5d9da', [1.5, v, y], [1.5, v, 11.1], 0.035, 0.035, 5);
  for (let h = y + 0.4; h < 10.9; h += rung) m.bar('paint', '#d5d9da', [1.5, -0.25, h], [1.5, 0.25, h], 0.022, 0.022, 4);
  for (const h of [5.4, 7.6, 9.4]) m.bar('paint', '#d5d9da', [0.7, 0, h], [1.5, 0, h], 0.03, 0.03, 4);
  for (const v of [-0.5, 0.5]) m.bar('paint', '#8d9496', [-1.35, v, y + 3.2], [-1.35, v, 9.6], 0.04, 0.04, 5);
  for (let i = 0; i < 4; i += 1) {
    const h = 5 + i * 1.2;
    m.bar('paint', '#8d9496', [-0.7, 0, h], [-1.35, 0, h], 0.035, 0.035, 4);
    for (const v of [-0.5, 0.5]) {
      m.bar('paint', '#c4c8c4', [-1.4, v, h], [-1.95, v * 1.35, h - 0.04], 0.07, 0.3, m.detailed ? 12 : 6);
      m.disc(-1.95, v * 1.35, h - 0.04, 0.29, [-1, 0], '#3a3f41', 'paint', 1, m.detailed ? 12 : 6);
    }
  }

  // The concrete walk from the north, between fences of painted logs.
  const line: Point[] = [[-0.6, 4], [-1.6, 9], [-2.2, 15], [-3.4, 21], [-3.8, 27], [-3.2, 33]];
  const side = (s: number): Point[] => line.map(([u, v], i) => {
    const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [u + ((b[1] - a[1]) / length) * s, v - ((b[0] - a[0]) / length) * s];
  });
  const [right, left] = [side(1.75), side(-1.75)];
  for (let i = 0; i < line.length - 1; i += 1) m.drape('concrete', '#c0ad90', [left[i]!, right[i]!, right[i + 1]!, left[i + 1]!], 0.24, 3);
  const dense = (points: Point[]) => points.flatMap((p, i): Point[] => {
    const q = points[i + 1];
    return q ? [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]] : [p];
  });
  logFence(m, dense(right));
  logFence(m, dense(left));
  lampPost(m, 2, 15, 4.4, true);
  lampPost(m, -5.4, 27, 4.4, true);
  for (let i = 0; i < 14; i += 1) {
    const s = i % 2 ? 1 : -1;
    const [u, v] = [-2.6 + s * (3 + hash(i, 3) * 2.4), 6 + i * 1.9];
    clump(m, u, v, m.ground(u, v), 0.6 + hash(i, 7) * 0.7, hash(i, 2) > 0.75 ? '#8a7340' : undefined);
  }
}

export const KALAKLAN: LandmarkModel = {
  name: 'Kalaklan Lighthouse',
  height: 15,
  source: `Position, 15 m height and one-storey shelter: ${DIRECTORY}. The column, round roof on posts, railing, ladder, horns and the walk with its log fence follow a visitor's photo (search result on the web, 2010s).`,
  guessed: 'The shelter’s openings, the length of the walk and the rocks.',
  build: (m) => kalaklan(m),
};
