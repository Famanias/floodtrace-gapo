/** The weather that a moving typhoon brings to one place: wind, pressure and rain, hour by hour. */

export interface TrackPoint {
  /** Hours since the storm's first point. */
  hour: number;
  lngLat: readonly [number, number];
  /** Strongest sustained wind near the centre, averaged over 10 minutes as PAGASA and the JMA do. */
  windKph: number;
}

export interface Typhoon {
  track: readonly TrackPoint[];
  /** Distance from the centre to its strongest wind. */
  radiusKm: number;
}

export interface TyphoonWeather {
  distanceKm: number;
  /** Compass bearing from the place to the centre. */
  bearingDeg: number;
  windKph: number;
  /** Compass direction that the wind comes from. */
  windFromDeg: number;
  gustKph: number;
  pressureHpa: number;
  /** Rain in the hills above the city, from the storm and the monsoon together. */
  rainMmPerHour: number;
  /** 1 inside a clear eye, 0 outside it or in a storm too weak to have one. */
  eye: number;
}

/** Pressure around a storm in the Philippine Sea. */
const OUTER_HPA = 1008;
/** Central pressure for each wind speed, in knots, read from the JMA best tracks of Rosing 1995 and Pedring 2011. */
const PRESSURE_AT_KNOTS: readonly (readonly [number, number])[] = [
  [0, 1008], [35, 1000], [40, 994], [45, 990], [50, 985], [55, 980], [65, 970], [75, 960], [80, 950], [90, 935], [105, 920], [115, 910], [140, 885],
];
const KPH_PER_KNOT = 1.852;
/**
 * Wind that reaches the city over the hills is slower. Boose et al. (2004) use 0.8. The lower value brings the gusts of
 * Rosing 1995 and Glenda 2014 closer to those that Cubi Point recorded.
 */
const LAND_WIND = 0.7;
/** Wind over land also turns further in towards the centre. Boose et al. (2004). */
const INFLOW_SEA_DEG = 20;
const INFLOW_LAND_DEG = 40;
/** The city's open side: wind from these directions reaches it over the sea. */
const SEA_FROM_DEG = [170, 290] as const;
/** Strongest 3 seconds against the 10-minute mean, for wind off the sea and off the land. WMO, Harper et al. (2010). */
const GUST_OFF_SEA = 1.38;
const GUST_OFF_LAND = 1.52;
/** Share of the travel speed added on the storm's right side. */
const TRAVEL_SHARE = 0.5;

/** The land rises 26 m per kilometre away from the sea, on average over the model's ground. */
const HILL_SLOPE = 0.026;
const UPHILL_DEG = 55;
/** Air that sinks on the lee side dries much less than rising air wets. Lonfat et al. (2007). */
const SINKING_SHARE = 0.2;
/** Pedring blew twice as hard from the sea as August 2026 and rained about as hard, so the monsoon rain stops growing here. */
const MONSOON_WIND_LIMIT_KPH = 30;

/**
 * The southwest monsoon: its own wind, and the rain that each km/h of wind from the sea brings. "Strong" is fitted to
 * August 2026, Carina 2024 and Pedring 2011, which brought 0.4 to 0.7 mm an hour for each km/h. "Normal" gives an
 * ordinary August day of about 35 mm.
 */
export const MONSOONS = {
  none: { windKph: 0, rainPerKph: 0 },
  normal: { windKph: 12, rainPerKph: 0.12 },
  strong: { windKph: 20, rainPerKph: 0.5 },
} as const;
export type Monsoon = keyof typeof MONSOONS;
const MONSOON_FROM_DEG = 235;

const RAD = Math.PI / 180;
const bearing = (degrees: number) => ((degrees % 360) + 360) % 360;

/** East and north from a to b, in kilometres. */
function offsetKm(a: readonly [number, number], b: readonly [number, number]): [number, number] {
  return [(b[0] - a[0]) * 111.32 * Math.cos((a[1] + b[1]) / 2 * RAD), (b[1] - a[1]) * 110.57];
}

export function centralPressure(windKph: number): number {
  const knots = windKph / KPH_PER_KNOT;
  const next = PRESSURE_AT_KNOTS.findIndex(([at]) => at >= knots);
  if (next === -1) return PRESSURE_AT_KNOTS[PRESSURE_AT_KNOTS.length - 1][1];
  if (next === 0) return OUTER_HPA;
  const [lowKnots, high] = PRESSURE_AT_KNOTS[next - 1];
  const [highKnots, low] = PRESSURE_AT_KNOTS[next];
  return high + (low - high) * (knots - lowKnots) / (highKnots - lowKnots);
}

/** Where the centre is, how strong it is and how fast it travels, in km/h east and north. */
export function centreAt({ track }: Typhoon, hour: number): { lngLat: [number, number]; windKph: number; travelKph: [number, number] } {
  const found = track.findIndex((point) => point.hour > hour);
  const next = found === -1 ? track.length - 1 : Math.max(1, found);
  const [from, to] = [track[next - 1], track[next]];
  const span = to.hour - from.hour;
  const share = Math.min(1, Math.max(0, (hour - from.hour) / span));
  const [east, north] = offsetKm(from.lngLat, to.lngLat);
  return {
    lngLat: [from.lngLat[0] + (to.lngLat[0] - from.lngLat[0]) * share, from.lngLat[1] + (to.lngLat[1] - from.lngLat[1]) * share],
    windKph: from.windKph + (to.windKph - from.windKph) * share,
    travelKph: [east / span, north / span],
  };
}

/** Holland's B, which sets how sharply the wind falls away from its peak. Holland (2008), equation 11, for a steady storm. */
function sharpness(dropHpa: number, latitude: number, travelMs: number): number {
  const b = -4.4e-5 * dropHpa ** 2 + 0.01 * dropHpa - 0.014 * Math.abs(latitude) + 0.15 * travelMs ** (0.6 * (1 - dropHpa / 215)) + 1;
  return Math.min(2.5, Math.max(1, b));
}

/** R-CLIPER rain rate: strongest near the eyewall, then falling with distance. Tuleya et al. (2007), table 2. */
export function stormRain(distanceKm: number, windKph: number): number {
  const strength = 1 + (windKph / KPH_PER_KNOT / 0.88 - 35) / 33; // the formula was made for 1-minute winds
  const centre = -1.10 + 3.96 * strength;
  const peak = -1.60 + 4.80 * strength;
  const peakKm = 64.5 - 13 * strength;
  const reachKm = 150 - 16 * strength;
  const inchesPerDay = distanceKm <= peakKm ? centre + (peak - centre) * distanceKm / peakKm : peak * Math.exp(-(distanceKm - peakKm) / reachKm);
  return Math.max(0, inchesPerDay) * 25.4 / 24;
}

const ramp = (low: number, high: number, value: number) => {
  const share = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return share * share * (3 - 2 * share);
};

/**
 * How far a place is inside the eye. Only a storm near typhoon strength clears one. The strongest wind blows in the
 * ring of cloud around it, so the eye ends a little before that. The rain formula is an average over many storms and
 * leaves the eye wet, which is why this is separate.
 */
export function eyeShare(distanceKm: number, radiusKm: number, windKph: number): number {
  return ramp(95, 125, windKph) * (1 - ramp(0.45, 0.85, distanceKm / radiusKm));
}

export function isSeaWind(fromDeg: number): boolean {
  return bearing(fromDeg) >= SEA_FROM_DEG[0] && bearing(fromDeg) <= SEA_FROM_DEG[1];
}

export function weatherAt(typhoon: Typhoon, hour: number, place: readonly [number, number], monsoon: Monsoon = 'none'): TyphoonWeather {
  const { lngLat, windKph: peakKph, travelKph } = centreAt(typhoon, hour);
  const [east, north] = offsetKm(lngLat, place); // from the centre to the place
  const distanceKm = Math.max(1, Math.hypot(east, north));
  const fromCentreDeg = Math.atan2(east, north) / RAD;
  const travel = Math.hypot(...travelKph);
  const dropHpa = OUTER_HPA - centralPressure(peakKph);
  const b = sharpness(dropHpa, lngLat[1], travel / 3.6);
  const { radiusKm } = typhoon;
  const ratio = (radiusKm / distanceKm) ** b;
  // Holland et al. (2010): the exponent is 0.5 at the peak and changes so that the wind far out fits its usual reach.
  const outerRatio = (radiusKm / 300) ** b;
  const outer = Math.max(0.4, Math.log(Math.min(0.9, 61 / peakKph)) / Math.log(outerRatio * Math.exp(1 - outerRatio)));
  const exponent = 0.5 + Math.max(0, distanceKm - radiusKm) * (outer - 0.5) / (300 - radiusKm);
  // The peak in the records already includes the push of the travel on the right side.
  const shape = (ratio * Math.exp(1 - ratio)) ** Math.min(1, Math.max(0.4, exponent));
  const around = Math.max(0, peakKph - TRAVEL_SHARE * travel) * shape;

  const { windKph: monsoonKph, rainPerKph } = MONSOONS[monsoon];
  const windFrom = (inflowDeg: number): [number, number] => {
    // Counterclockwise around the centre, turned inwards.
    const towards = (fromCentreDeg - 90 - inflowDeg) * RAD;
    return [
      around * Math.sin(towards) + TRAVEL_SHARE * shape * travelKph[0] - monsoonKph * Math.sin(MONSOON_FROM_DEG * RAD),
      around * Math.cos(towards) + TRAVEL_SHARE * shape * travelKph[1] - monsoonKph * Math.cos(MONSOON_FROM_DEG * RAD),
    ];
  };
  const fromDeg = ([u, v]: [number, number]) => bearing(Math.atan2(-u, -v) / RAD);
  let wind = windFrom(INFLOW_SEA_DEG);
  const overSea = isSeaWind(fromDeg(wind));
  if (!overSea) wind = windFrom(INFLOW_LAND_DEG);
  const uphillKph = wind[0] * Math.sin(UPHILL_DEG * RAD) + wind[1] * Math.cos(UPHILL_DEG * RAD);
  // Lonfat et al. (2007) and its later tests: each kilometre that air climbs in an hour adds the storm's own rain once more.
  const climb = HILL_SLOPE * uphillKph;
  const hills = Math.max(0, 1 + (climb > 0 ? climb : climb * SINKING_SHARE));
  const eye = eyeShare(distanceKm, radiusKm, peakKph);
  const windKph = Math.hypot(...wind) * (overSea ? 1 : LAND_WIND);
  return {
    distanceKm, bearingDeg: bearing(fromCentreDeg + 180), windKph, windFromDeg: fromDeg(wind),
    gustKph: windKph * (overSea ? GUST_OFF_SEA : GUST_OFF_LAND),
    pressureHpa: OUTER_HPA - dropHpa * (1 - Math.exp(-ratio)),
    rainMmPerHour: (1 - eye) * (stormRain(distanceKm, peakKph) * hills + rainPerKph * Math.min(MONSOON_WIND_LIMIT_KPH, Math.max(0, uphillKph))),
    eye,
  };
}
