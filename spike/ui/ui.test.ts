import { describe, expect, it } from 'vitest';
import { flightMs, flightPose } from '../camera';
import { rainInWords } from '../flood/playback';
import { friendlyTime, timeOfDayAt } from './clock';
import { stepAround } from './landmarkTour';

describe('friendlyTime', () => {
  it('writes hours the way people say them', () => {
    expect([0, 9, 12, 15.5, 23.999].map(friendlyTime)).toEqual(['12:00 AM', '9:00 AM', '12:00 PM', '3:30 PM', '12:00 AM']);
  });
});

describe('timeOfDayAt', () => {
  it('names only the times that can be chosen', () => {
    expect(timeOfDayAt(12.25)).toBe('Noon');
    expect(timeOfDayAt(14)).toBeUndefined();
  });
});

describe('stepAround', () => {
  it('goes around at both ends', () => {
    expect(stepAround(13, 1, 14)).toBe(0);
    expect(stepAround(0, -1, 14)).toBe(13);
  });
});

describe('rainInWords', () => {
  it('uses the hourly amounts of PAGASA', () => {
    expect([0, 1, 5, 10, 21, 45].map(rainInWords)).toEqual(['No rain', 'Light rain', 'Moderate rain', 'Heavy rain', 'Intense rain', 'Torrential rain']);
  });
});

describe('flightPose', () => {
  const from = { position: [0, 50, 100], target: [0, 0, 0] } satisfies Parameters<typeof flightPose>[0];
  const to = { position: [4_000, 50, 100], target: [4_000, 0, 0] } satisfies Parameters<typeof flightPose>[0];
  it('starts and ends exactly at the two views', () => {
    expect(flightPose(from, to, 0)).toEqual(from);
    expect(flightPose(from, to, 1)).toEqual(to);
  });
  it('rises on the way over long distances, and takes longer', () => {
    expect(flightPose(from, to, 0.5).position[1]).toBeCloseTo(1_050);
    expect(flightMs(from, to)).toBeGreaterThan(flightMs(from, from));
  });
});
