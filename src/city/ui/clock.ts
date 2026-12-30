/** Times of day to choose from. Each is an hour of the clock in Olongapo. */
export const TIMES_OF_DAY: ReadonlyArray<{ label: string; hours: number }> = [
  { label: 'Dawn', hours: 5.75 },
  { label: 'Morning', hours: 8.5 },
  { label: 'Noon', hours: 12.25 },
  { label: 'Sunset', hours: 17.85 },
  { label: 'Night', hours: 21 },
];

/** An hour of the day as people say it: 15.5 is "3:30 PM". */
export function friendlyTime(hours: number): string {
  const minutes = ((Math.round(hours * 60) % 1440) + 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The choice that a clock time stands for, if it is one of them. */
export function timeOfDayAt(hours: number): string | undefined {
  return TIMES_OF_DAY.find((time) => Math.abs(time.hours - hours) < 0.02)?.label;
}
