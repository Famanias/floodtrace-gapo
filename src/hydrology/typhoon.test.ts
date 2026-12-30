import { describe, expect, it } from 'vitest';
import { centralPressure, eyeShare, isSeaWind, stormRain, weatherAt, type Monsoon, type Typhoon } from './typhoon';
import { CITY, followPath, isOverLuzon, seaRise, TRACKS, TYPHOON_PRESETS, typhoonStorm, type TyphoonSettings } from './typhoonStorm';

const KPH_PER_KNOT = 1.852;
/** JMA best tracks, six hours apart: latitude, longitude, knots. Typical size, because the records give none. */
const storm = (rows: [number, number, number][]): Typhoon => ({
  radiusKm: 35, track: rows.map(([lat, lng, knots], index) => ({ hour: index * 6, lngLat: [lng, lat], windKph: knots * KPH_PER_KNOT })),
});
const ROSING_1995 = storm([[14, 124.3, 105], [14.1, 123.2, 90], [14.2, 121.9, 85], [14.4, 120.2, 75], [14.6, 119, 75], [14.5, 118, 75]]);
const GLENDA_2014 = storm([[13.4, 123.4, 85], [14, 121.9, 85], [14.2, 120.4, 70], [15.1, 119, 65], [15.1, 117.6, 60], [15.6, 116.8, 60]]);
const SANTI_2013 = storm([[15.3, 124.5, 70], [15.3, 123.3, 70], [15.4, 122.4, 70], [15.5, 120.5, 65], [15.2, 119, 65], [15.2, 118.2, 70], [15, 117, 70]]);
const PEDRING_2011 = storm([[15.4, 125, 70], [15.8, 124, 75], [16.2, 122.9, 80], [16.3, 121.5, 75], [16.5, 120.2, 65], [16.9, 119.1, 65], [17.2, 117.9, 65], [17.1, 116.6, 65]]);

function inTheCity(typhoon: Typhoon, monsoon: Monsoon) {
  const last = typhoon.track[typhoon.track.length - 1].hour;
  const hours = Array.from({ length: last }, (_, hour) => weatherAt(typhoon, hour + 0.5, CITY, monsoon));
  const windiest = hours.reduce((best, now) => (now.gustKph > best.gustKph ? now : best));
  const day = Math.max(...hours.map((_, from) => hours.slice(from, from + 24).reduce((sum, { rainMmPerHour }) => sum + rainMmPerHour, 0)));
  return { gustKph: windiest.gustKph, fromDeg: windiest.windFromDeg, lowestHpa: Math.min(...hours.map(({ pressureHpa }) => pressureHpa)), dayMm: day };
}

describe('typhoons that Cubi Point measured', () => {
  it('Rosing, passing just south: 144 km/h from the east-northeast and 983.2 hPa', () => {
    const { gustKph, fromDeg, lowestHpa } = inTheCity(ROSING_1995, 'none');
    expect(Math.abs(gustKph - 144)).toBeLessThan(15);
    expect(Math.abs(fromDeg - 67.5)).toBeLessThan(20);
    expect(Math.abs(lowestHpa - 983.2)).toBeLessThan(5);
  });

  it('Glenda, passing close: 104 km/h, 987.0 hPa and about 90 mm in a day', () => {
    const { gustKph, lowestHpa, dayMm } = inTheCity(GLENDA_2014, 'normal');
    expect(Math.abs(gustKph - 104)).toBeLessThan(20);
    expect(Math.abs(lowestHpa - 987)).toBeLessThan(5);
    expect(dayMm).toBeLessThan(90 * 1.6);
  });

  it('Santi, passing north: at most 108 km/h, 991.9 hPa and at most 176 mm in a day', () => {
    const { gustKph, lowestHpa, dayMm } = inTheCity(SANTI_2013, 'none');
    expect(gustKph).toBeLessThan(115);
    expect(Math.abs(lowestHpa - 991.9)).toBeLessThan(7);
    expect(dayMm).toBeLessThan(190);
  });

  it('Pedring, far north in a strong monsoon: 122 km/h from the west-southwest and 401 mm in a day', () => {
    const { gustKph, fromDeg, dayMm } = inTheCity(PEDRING_2011, 'strong');
    expect(Math.abs(gustKph - 122)).toBeLessThan(25);
    expect(Math.abs(fromDeg - 247.5)).toBeLessThan(20);
    expect(Math.abs(dayMm - 401)).toBeLessThan(100);
  });
});

describe('a moving typhoon', () => {
  const settings: TyphoonSettings = { ...TYPHOON_PRESETS[1].settings, monsoon: 'none' };
  const tide = { z0: 0, epoch: '2000-01-01T00:00:00Z', constituents: [] };
  const run = (change: Partial<TyphoonSettings>) => typhoonStorm({ ...settings, ...change }, tide, { id: 'test', name: 'Test' });
  const pathOf = (id: string) => TRACKS.find((track) => track.id === id)!.path;
  const windiest = ({ label }: ReturnType<typeof run>) => label.windDirDeg[label.windKph.indexOf(Math.max(...label.windKph))];

  it('brings sea wind when it passes north and land wind when it passes south', () => {
    expect(isSeaWind(windiest(run({ path: pathOf('north') })))).toBe(true);
    expect(isSeaWind(windiest(run({ path: pathOf('south') })))).toBe(false);
  });

  it('is calm in the eye', () => {
    const typhoon = followPath({ ...settings, path: pathOf('over'), radiusKm: 40, windKph: 200 });
    const winds = typhoon.track.map(({ hour }) => weatherAt(typhoon, hour, CITY));
    const eye = winds.reduce((best, now) => (now.distanceKm < best.distanceKm ? now : best));
    expect(eye.distanceKm).toBeLessThan(15);
    expect(eye.windKph).toBeLessThan(Math.max(...winds.map(({ windKph }) => windKph)) / 2);
    expect(eye.rainMmPerHour).toBeLessThan(0.5);
    expect(eyeShare(0, 40, 80)).toBe(0); // a tropical storm has no clear eye
  });

  it('weakens over Luzon and keeps its strength at sea', () => {
    expect(isOverLuzon([121, 15.5])).toBe(true);
    expect(isOverLuzon([125, 15])).toBe(false);
    const { track } = followPath({ ...settings, windKph: 200 });
    expect(track.find(({ lngLat }) => lngLat[0] < 125)?.windKph).toBe(200);
    expect(track[track.length - 1].windKph).toBeLessThan(180);
  });

  it('rains longer when it moves slowly, and more in a strong monsoon', () => {
    const total = (change: Partial<TyphoonSettings>) => run(change).storm.rainfallMm.reduce((sum, mm) => sum + mm, 0);
    expect(total({ travelKph: 12 })).toBeGreaterThan(total({ travelKph: 30 }) * 1.3);
    expect(total({ monsoon: 'strong' })).toBeGreaterThan(total({ monsoon: 'normal' }));
  });

  it('names the eye when it crosses the city, and the closest moment when it does not', () => {
    const textOf = (change: Partial<TyphoonSettings>) => run(change).label.typhoon?.moments.map(({ text }) => text);
    expect(textOf({ path: pathOf('over'), windKph: 200 })).toEqual([
      'The eye reaches the city. Wind and rain stop for a while', expect.stringContaining('Strong wind returns from the south'),
    ]);
    expect(textOf({ path: pathOf('north') })).toEqual([expect.stringMatching(/^The storm passes closest, 1\d\d km away$/)]);
  });

  it('gives one weather value for each hour, and storm positions up to the end', () => {
    for (const { path } of TRACKS) {
      const { storm: weather, label } = run({ path });
      expect(label.typhoon?.hours).toHaveLength(weather.rainfallMm.length + 1);
      expect(weather.tideM).toHaveLength(weather.rainfallMm.length);
      expect(weather.rainfallMm.every((mm) => mm >= 0 && mm < 150)).toBe(true);
    }
  });

  it('lifts the sea with low pressure and wind into the bay, and lowers it with wind from the land', () => {
    expect(seaRise(1008, 0, 200)).toBe(0);
    expect(seaRise(950, 0, 200)).toBeCloseTo(0.58);
    expect(seaRise(1008, 150, 200)).toBeGreaterThan(0.3);
    expect(seaRise(1008, 150, 20)).toBeLessThan(0);
  });

  it('has lower pressure and more rain in stronger storms', () => {
    expect(centralPressure(100)).toBeGreaterThan(centralPressure(200));
    expect(stormRain(40, 200)).toBeGreaterThan(stormRain(40, 100));
    expect(stormRain(400, 200)).toBeLessThan(stormRain(40, 200) / 5);
  });
});
