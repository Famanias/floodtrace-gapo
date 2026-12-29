import type { GridInfo } from '../geo/grid';

export type AlarmLevel = 'normal' | 'monitor' | 'alert' | 'critical';
export type HazardZone = '5-year' | '25-year' | '100-year';
export type HydroMode = 'replay' | 'forecast';
export type TideSource = 'marine-api' | 'harmonic';
export type BasinId = string;

export interface BasinState {
  runoffMm: number;
  dischargeM3s: number;
  stageM: number;
  alarm: AlarmLevel;
}

export interface HydroStep {
  time: string;
  rainfallMm: number;
  temperatureC: number;
  humidityPct: number;
  windKph: number;
  windDirDeg: number;
  tideM: number;
  tideSource: TideSource;
  basins: Record<BasinId, BasinState>;
  floodedAreaKm2: number;
  maxDepthM: number;
}

export interface KeyEvent {
  id: string;
  t: number;
  kind: 'rain-onset' | 'threshold' | 'peak' | 'tide' | 'evacuation' | 'recession' | 'custom';
  label: string;
  lngLat?: [number, number];
}

export interface Gauge {
  id: string;
  name: string;
  basin: BasinId;
  lngLat: [number, number];
  thresholds: { monitor: number; alert: number; critical: number };
  camera: { position: [number, number, number]; target: [number, number, number]; fovDeg: number };
}

export interface TrackPoint { t: number; lngLat: [number, number] }

export interface Resource {
  id: string;
  callsign: string;
  category: 'rescue-boat' | 'truck-6x6' | 'ambulance' | 'evac-center';
  agency: string;
  personnel: number;
  track: TrackPoint[];
  statusTimeline: { t: number; status: string; assignment: string }[];
}

export interface WeatherSeries {
  time: string[];
  rainfallMm: number[];
  temperatureC: number[];
  humidityPct: number[];
  windKph: number[];
  windDirDeg: number[];
}
export interface TideSeries { source: TideSource; valuesMsl: number[] }
export interface TideConstituent { name: string; speedDegPerHour: number; amplitudeM: number; phaseDeg: number }
export interface TideConstants { z0: number; epoch: string; constituents: TideConstituent[] }
export interface BasinGeometry {
  index: number; id: BasinId; name: string; outletLngLat: [number, number];
  areaKm2: number; curveNumber: number; touchesEdge: boolean;
}
export interface RatingCurve { a: number; b: number; h0: number }
export interface Thresholds { monitor: number; alert: number; critical: number }
export interface BasinCalibration {
  lambda: number; kHours: number; baseflowM3sPerKm2: number;
  rating: RatingCurve; thresholds: Thresholds; provisional: boolean;
}
export type BasinModel = BasinGeometry & BasinCalibration & { baseflowM3s: number };
export interface HydroRaster {
  width: number; height: number; cellSize: number; hand: Float32Array;
  basin: Int8Array; tidalWeight: Float32Array; flowAngle: Float32Array; packed: Float32Array;
}
export interface FloodStats {
  floodedAreaKm2: number[]; maxDepthM: number[];
  barangayFloodedKm2: number[][]; firstFloodedT: Float32Array;
}
export interface EventFile {
  id: string; name: string; location: string; utcOffsetSeconds: number;
  start: string; hours: number; weather: WeatherSeries; tide: TideSeries; authoredEvents: KeyEvent[];
  /** Whether days of rain had already soaked the ground when the event began. */
  wetGround: boolean;
  sources: { name: string; url: string; retrieved: string }[];
}
export interface ReplayAssets {
  grid: GridInfo; raster: HydroRaster; barangayRaster: Uint8Array;
  barangayNames: string[]; basins: BasinGeometry[]; tideConstants: TideConstants; event: EventFile;
}
export interface Replay {
  event: EventFile; basins: BasinModel[]; steps: HydroStep[];
  stats: FloodStats; events: KeyEvent[];
}
