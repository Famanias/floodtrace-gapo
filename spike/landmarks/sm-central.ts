import { massing } from './facades';
import { clipRing, type Point } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';
import { roofMachines } from './props';

export const SM_CENTRAL: LandmarkModel = {
  name: 'SM City Olongapo Central',
  height: 31,
  source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
  guessed: 'Facades, colours, and which part is the car park.',
  build: (m, outline) => {
    // The east wing is turned against the rest, so cut it off along its own wall.
    const wing: Point[] = [[52, -32.5], [67.8, -60.3], [134, -33.2], [121, 1.3]];
    massing(m, outline, [
      { box: { u1: -42 }, height: 26, wall: '#e8e6df', units: 11 },
      { box: { u0: -42, v0: 5 }, height: 30.5, wall: '#f1efe9', glass: true, units: 12 },
      { box: { u0: -42, u1: 16, v1: 5 }, height: 25, wall: '#e2dfd6', units: 13 },
    ], '#1f4e9c');
    const deck = clipRing(outline, { u0: 16, u1: 78, v1: 5 });
    m.building(deck, 20.5, '#d3d0c7', '#8f9090', 1.1);
    m.windows(deck, { from: 1, to: 19, floors: 6, bay: 7, width: 0.93, height: 0.42 });
    m.building(wing, 29, '#1d4a3f', '#f0f0ec', 1.1);
    m.band(wing, 26.4, 27.6, '#e9ece8');
    m.windows(wing, { from: 1, to: 25, floors: 6, bay: 4, width: 0.8, height: 0.5 });
    roofMachines(m, wing, 27.9, 12);
  },
};
