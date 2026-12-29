import { massing } from './facades';
import { rect, type Point } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { roofMachines } from './props';

export const HARBOR_POINT: LandmarkModel = {
  name: 'Harbor Point',
  height: 18.5,
  source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
  guessed: 'Facades, colours and the skylight. The stone entrance, sign and canopy follow a photo on Wikimedia Commons, but which entrance it shows is a guess.',
  build: (m, outline) => {
    const [stone, wood] = ['#e6dfd0', '#a77a4f'];
    massing(m, outline, [
      { box: { u0: -51, u1: 76 }, height: 12, wall: stone, glass: true, units: 13 },
      { box: { u0: 76 }, height: 12.5, wall: '#d9d0bd', glass: true },
      { box: { u1: -51, v1: 14 }, height: 12.5, wall: '#d9d0bd', glass: true, units: 12 },
      { box: { u1: -51, v0: 14 }, height: 14, wall: stone, glass: true },
    ], wood);
    // Raised roof over the atrium, with a long skylight.
    const atrium = rect(-30, 58, -25, 37);
    m.block(atrium, 10.5, 16.8, '#efeae0', '#d4d5d0');
    m.windows(atrium, { from: 12.6, to: 16.4, floors: 1, bay: 5, width: 0.88, height: 0.6 });
    for (let u = -22; u < 50; u += 9) {
      m.quad('litGlass', '#4d6a78', [u, 1, 16.9], [u + 7.6, 1, 16.9], [u + 7.6, 6, 18.4], [u, 6, 18.4]);
      m.quad('litGlass', '#4d6a78', [u + 7.6, 11, 16.9], [u, 11, 16.9], [u, 6, 18.4], [u + 7.6, 6, 18.4]);
    }
    m.box(-70, 7, 11, 26, 13, 4.2, wood);
    // Entrance tower of brown stone with the lit name and a steel canopy.
    m.block(rect(-0.4, 16, -54.4, -46), -1, 15.5, '#8a6a45', '#8a6a45', 'stone');
    m.sign('HARBOR POINT', 7.8, -54.4, 9.2, 1.15, [0, -1], '#2f7fd6', 'litGlass');
    m.block(rect(2.8, 12.8, -58.4, -54.4), 5.2, 5.6, '#3a332c');
    m.pane(7.8, -54.4, 0, 6.6, 4.8, [0, -1]);
    roofMachines(m, rect(20, 56, -24, -2), 16.8, 9);
  },
};

export const HARBOR_POINT_EAST: LandmarkModel = {
  name: '',
  height: 12.5,
  source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
  guessed: 'Facades and colours.',
  build: (m, outline) => {
    massing(m, outline, [
      { box: { u1: -17 }, height: 12, wall: '#e6dfd0', glass: true, units: 12 },
      { box: { u0: -17, u1: 61 }, height: 9.8, wall: '#d9d0bd', glass: true, units: 13 },
    ], '#a77a4f');
    m.block(rect(60, 125, -14, -8.6), 3.4, 3.8, '#efeae0', '#e2e2dc');
    for (let u = 64; u < 125; u += 7.5) for (const v of [-13.4, -9.2]) m.box(u, v, -1, 0.3, 0.3, 4.4, '#a77a4f');
  },
};
