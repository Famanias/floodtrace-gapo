# FloodTrace Olongapo 3D Flood Analysis Prototype

## Purpose

FloodTrace is a standalone, client-side web application for replaying and exploring flood events in Olongapo City, Zambales, Philippines. It reconstructs how a flood developed hour by hour, shows where water went and how deep it got, and shows what sensors and response units were doing at each moment.

The look and interaction model replicate the FireTrace reference video (`I9C5fnlHLSd31oxb.mp4`):

- a stylized, art-directed 3D world that holds up from city overview down to street-level zoom;
- a warm off-white inspector panel on the right;
- a timeline dock with synchronized charts and a key-events list;
- picture-in-picture camera feeds;
- a ride-along camera that follows response units.

Success criteria, in order:

1. **Visual fidelity.** Side-by-side screenshots of FloodTrace and the reference video read as the same visual style.
2. **Credible, repeatable hydrology.** Flood extent and depth are derived from terrain and a documented rainfall–runoff model, never hand-drawn. The same inputs always produce the same output.
3. **Self-contained.** The default experience runs entirely from bundled data, with no API keys and no runtime network dependency.

## Scope

In scope:

- Event replay of one historical Olongapo flood event (default mode).
- A secondary live 48-hour forecast mode.
- Stylized 3D scene of the Olongapo study area: terrain, buildings, vegetation, rivers, sea, and modelled flood water.
- A 2D topographic map view.
- Event, Sensors, and Resources workspaces mirroring the reference's Incident, Drones, and Resources tabs.
- Simulated river gauges with camera feeds, and simulated response units with ride-along.
- An offline data pipeline that produces every runtime asset.

Out of scope:

- backend, authentication, or persisted user sessions;
- mobile and narrow-screen layouts (desktop only, like the reference);
- real CCTV, gauge, or dispatch connections;
- any claim of authoritative flood-risk or cadastral accuracy.

## Technology decisions

| Concern | Choice | Reason |
|---|---|---|
| Build / dev server | Vite | Static client app; no server routes needed. |
| UI | React 19 + TypeScript | Owns the shell. The 3D renderer and 2D map stay imperative islands. |
| Styling | Tailwind 4 + CSS variables | Utility layout plus the warm design tokens. |
| State | Zustand | Small shared state surface; narrow selectors keep playback from rerendering the shell. |
| 3D view | Raw Three.js, own renderer and camera | The reference look needs shadow maps, ambient occlusion, height fog, tone mapping, and post-processing, which require full control of the renderer. A MapLibre custom layer shares MapLibre's WebGL context and camera and makes these impractical. |
| Post-processing | `postprocessing` + N8AO | Mature, performant AO and effect composer for Three.js. |
| 3D picking | `three-mesh-bvh` | Fast terrain raycasts for hover readouts. |
| 2D view | MapLibre GL JS with a fully local style | Crisp vector labels, graticule, and topo styling, matching the reference's 2D mode. |
| Projection | `proj4` | Converts between WGS84 and the scene's UTM frame. |
| Charts | Inline SVG | Small chart vocabulary; full control over the past/future styling. |
| Data pipeline | Python (uv) with rasterio, WhiteboxTools, shapely, and trimesh | Mature tooling for DEM conditioning, HAND, landcover sampling, and mesh export. |
| Tests | Vitest (app), pytest (pipeline) | Hydrology and coordinate math are pure and testable. |

Mapbox, hosted vector tiles, and runtime terrain tiles are not used.

## Architecture

```
pipeline/ (Python, offline) ──► public/data/ (bundled assets) ──► app (browser)
```

The app is organized around six boundaries:

1. **Geo module** (`src/geo/`). The single source of truth for the study-area bounds, the scene origin, and conversion between WGS84 lon/lat, UTM zone 51N (EPSG:32651), and local scene metres. Every other module converts through it.
2. **Hydrology engine** (`src/hydrology/`). Pure functions that turn rainfall, tide, and basin parameters into `HydroStep[]`, plus samplers that interpolate between steps.
3. **Flood store** (`src/store/useFloodStore.ts`). Timeline time, playback, view mode, tabs, selections, ride-along, and layer state.
4. **3D scene** (`src/scene/`). One Three.js renderer: terrain, buildings, vegetation, water, labels, markers, camera controller, post-processing, and secondary camera views. Subscribes to the store imperatively; never remounts during playback.
5. **2D map** (`src/map2d/`). One MapLibre instance with a local style built from bundled data.
6. **UI shell** (`src/ui/`). Top bar, inspector, timeline dock, charts, overlays. Dispatches store actions and owns no duplicate timeline state.

### Coordinate system

- The pipeline reprojects all inputs to UTM 51N.
- The scene origin is one fixed UTM point near the city centre (initially near lon `120.2865`, lat `14.8386`), defined once in `src/geo/bounds.ts` and mirrored in `pipeline/config.toml`.
- Scene axes: +X = east, +Y = up, −Z = north, in metres. Elevation is metres above MSL and never exaggerated, so water depths and terrain share units.
- The hover readout, 2D view, markers, labels, and resource tracks all convert through the geo module. Known landmarks such as bridges and the shoreline are verified against both views.

## Data pipeline

`pipeline/` is a set of scripts run once by a developer. Their outputs are committed to `public/data/`. The browser never contacts the original sources.

| Input | Source | Output |
|---|---|---|
| Elevation | Copernicus DEM GLO-30 | Terrain heightmap (Float32 binary or 16-bit PNG) with metadata (origin, cell size, min/max) |
| Drainage | Derived from the conditioned DEM with WhiteboxTools | Stream network, basin-ID raster, HAND raster |
| Coast | DEM + OSM coastline | Tidal-influence weight raster (0–1, decays with distance upstream from the coast) |
| Buildings | OSM via Overpass | Footprints with heights from `building:levels`, or class defaults, as merged GLB batches by tile |
| Vegetation | ESA WorldCover 10 m | Tree scatter points (position, scale, rotation, species index) as a binary instance buffer |
| Roads, waterways, places | OSM | GeoJSON for 2D and label anchors for 3D |
| Barangays | PSA/NAMRIA boundaries, or OSM `admin_level=10` | GeoJSON |
| Hazard zones | Indicative 5/25/100-year flood hazard polygons (MGB/Project NOAH if licensable, otherwise derived from HAND) | GeoJSON |
| 2D basemap | DEM + OSM | Hillshade raster tiles and contour GeoJSON |
| Replay weather | Open-Meteo Historical Weather API | `event-<id>.json` with hourly rainfall, temperature, humidity, wind |
| Replay tide | Open-Meteo Marine API (`sea_level_height_msl`, `cell_selection=sea`), with harmonic fallback | Hourly tide series in the same event file |

The HAND, basin-ID, and tidal-weight rasters are packed into one RGBA texture on the same grid as the heightmap, so the water shader reads them in a single fetch.

Pipeline tests cover projection round-trips, raster alignment, and the HAND output on a small synthetic DEM.

## Hydrology model

### Inputs

- Hourly rainfall `P(t)` in mm/h. It is spatially uniform for the prototype, from one grid point at the scene origin.
- Hourly tide `η(t)` in m relative to MSL.
- A per-basin parameter table in `src/hydrology/basins.ts`. Candidate basins are Kalaklan, Sta. Rita, and Mabayuan. The final set is chosen from the derived stream network in Milestone 0.

| Parameter | Symbol | Unit | Meaning |
|---|---|---|---|
| Area | `A` | km² | Contributing basin area from the pipeline |
| Curve number | `CN` | – | SCS runoff curve number from landcover |
| Initial abstraction ratio | `λ` | – | Default 0.2 |
| Reservoir constant | `k` | h | Linear-reservoir lag |
| Baseflow | `Qb` | m³/s | Dry-weather discharge |
| Rating curve | `a`, `b`, `h0` | – | `Q = a·(h − h0)^b` |
| Thresholds | – | m | Monitor / alert / critical stage |

All parameter values are prototype placeholders. They are tuned once so the replay event's peak matches reported conditions, and are labelled as calibrated placeholders in the UI's About panel.

### Equations (per basin, hourly step Δt = 1 h)

1. **Runoff (SCS-CN, cumulative form).** `S = 25400/CN − 254` (mm), `Ia = λ·S`, cumulative runoff `R(t) = (Pc − Ia)² / (Pc − Ia + S)` when `Pc > Ia`, otherwise 0. Incremental runoff `r(t) = R(t) − R(t−1)`. `Pc` is cumulative event rainfall.
2. **Routing (linear reservoir).** `Sᵣ(t) = Sᵣ(t−1) + r(t) − O(t−1)·Δt`, with `O(t) = Sᵣ(t)/k` (mm/h).
3. **Discharge.** `Q(t) = O(t)·A / 3.6 + Qb` (m³/s).
4. **Stage.** Inverted rating curve: `h(t) = h0 + (Q(t)/a)^(1/b)` (m above channel bed).
5. **Alarm.** Classified from `h(t)` against the basin's thresholds.

### Tide

- **Replay:** the bundled Marine API series.
- **Forecast:** the live Marine API series.
- **Fallback:** if Marine data is missing or rejected, a harmonic model `η(t) = Σ Hᵢ·cos(ωᵢ·t − gᵢ)` with M2, S2, K1, and O1 constituents. Amplitudes and phases are documented placeholders for Subic Bay.
- The UI always labels which tide source is active.

### Flood depth (per grid cell)

The effective water level above the nearest drainage for a cell in basin `b` is:

`h_eff = h_b(t) + w · max(0, η(t) − η_ref)`

- `w` is the cell's tidal-influence weight.
- `η_ref` is the tide level below which backwater has no effect.

Depth is `d = max(0, h_eff − HAND)`. A cell counts as flooded when `d > 0.1 m`.

- **GPU:** the water shader evaluates this with per-basin stages passed as a `vec4` uniform.
- **CPU:** the same function runs over the downloaded rasters once per step at load. It produces flooded area (km²), maximum depth, per-barangay flooded area, and each cell's first-flooded time. The charts and the map therefore always agree.

### Time

- Store time `t` is a continuous number of hours from event start.
- Steps are hourly. `sampleHydro(steps, t)` linearly interpolates every field, so water rises smoothly during playback.
- Playback speed: 1× = 1 event-hour per second, with 2× and 4× options.

### Modes

- **Replay (default).** Bundled event data, with no network.
  - Default event: Typhoon Carina (Gaemi) with the enhanced southwest monsoon, late July 2024.
  - The exact window is confirmed against archive rainfall in Milestone 1. If the event does not produce meaningful flooding in the archive data, another documented Olongapo event replaces it.
  - The event file also carries the Key Events list.
- **Forecast.** Live Open-Meteo request:
  - hourly `precipitation`, `temperature_2m`, `relative_humidity_2m`, `wind_speed_10m`, and `wind_direction_10m`;
  - `forecast_days=2` and `timezone=Asia/Manila`;
  - plus Marine tide.
  - If the request fails or is malformed, the app stays on the replay and shows a non-blocking status message. Forecast mode shows no key events, and its charts render entirely as "future" styling.

### Tests

Vitest covers:

- SCS-CN runoff against hand-computed values;
- mass balance of the linear reservoir;
- the rating-curve inverse round-trip;
- threshold classification;
- harmonic tide periodicity;
- depth evaluation on a synthetic HAND grid;
- interpolation;
- Open-Meteo response parsing and rejection of malformed input.

## Domain types

Defined in `src/types/flood.ts`:

```ts
export type AlarmLevel = 'normal' | 'monitor' | 'alert' | 'critical';
export type HazardZone = '5-year' | '25-year' | '100-year';
export type HydroMode = 'replay' | 'forecast';
export type TideSource = 'marine-api' | 'harmonic';
export type BasinId = string; // keys of the basin table

export interface BasinState {
  runoffMm: number;
  dischargeM3s: number;
  stageM: number;
  alarm: AlarmLevel;
}

export interface HydroStep {
  time: string;            // ISO 8601, Asia/Manila
  rainfallMm: number;      // hourly total
  temperatureC: number;
  humidityPct: number;
  windKph: number;
  windDirDeg: number;
  tideM: number;           // relative to MSL
  tideSource: TideSource;
  basins: Record<BasinId, BasinState>;
  floodedAreaKm2: number;
  maxDepthM: number;
}

export interface KeyEvent {
  id: string;
  t: number;               // hours from event start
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
  track: TrackPoint[];     // a single point for fixed sites
  statusTimeline: { t: number; status: string; assignment: string }[];
}
```

### Store

`useFloodStore` holds:

- `mode`, `steps`, `events`, and `sourceStatus` (`ok | loading | error` with a message);
- `t`, `isPlaying`, and `speed` (`1 | 2 | 4`);
- `viewMode` (`'3d' | '2d'`);
- `activeTab` (`'event' | 'sensors' | 'resources'`) and `inspectorTab` (`'layers' | 'analysis' | 'evidence' | 'notes'`);
- `selectedGaugeId`, `selectedResourceId`, `rideAlongId`, and `pipOpen`;
- `layers`, a record of `{ visible: boolean; opacity: number }` for terrain, imagery tint, flood depth, hazard zones, rivers, buildings, vegetation, barangays, and roads;
- `hover`, the latest picked point or null.

Actions cover scrubbing, play/pause/step, speed, mode switch, tab and selection changes, layer toggles and opacity, ride-along start/stop, adding a custom key event, and the PiP open/close state.

Components subscribe with narrow selectors. The scene and the 2D map subscribe with `useFloodStore.subscribe` outside React, so playback updates are imperative.

## 3D scene and visual direction

### Look

The target is the reference's painterly-realistic miniature style:

- warm earth tones;
- dense, readable vegetation;
- soft directional light with long shadows;
- atmospheric haze toward the horizon;
- clean, slightly desaturated colour.

The scene is adapted to a tropical coastal city: broadleaf trees and palms instead of conifers, a dense low-rise building fabric, and Subic Bay water.

### Components

- **Terrain**
  - A chunked heightmap mesh with distance-based level of detail.
  - Material: blend of rock, soil, and grass by slope, elevation, and landcover.
  - Baked hillshade and ambient occlusion, plus tiling detail noise so surfaces stay interesting at close zoom.
- **Buildings**
  - Merged per-tile batches with flat-shaded walls and roofs and slight colour variation per building.
  - Landmark buildings and bridges may be hand-authored GLBs placed by coordinate.
- **Vegetation**
  - `InstancedMesh` with 3–4 low-poly species models (broadleaf, palm, shrub).
  - Instances are culled per tile. Distant tiles drop to reduced density, then to a baked canopy tint on the terrain.
- **Sea**
  - A large plane at the current tide level.
  - Depth-based colour against the terrain, fresnel, and subtle animated normals.
- **Flood water**
  - A second draped copy of the terrain grid. Its vertex shader raises each vertex to `ground + d` and its fragment shader discards where `d ≤ 0`.
  - Shading: muddy brown-to-teal tint by depth, foam at shallow edges, animated flow normals aligned to the downstream direction.
  - Layer opacity is a uniform.
- **Rivers**
  - Channel geometry from the stream network, with a water surface at the current stage.
- **Overlays**
  - Hazard-zone fills and barangay outlines are draped onto the terrain as a decal texture regenerated when layers change.
  - Labels (rivers, barangays, landmarks, peaks) are screen-space HTML anchored to world positions, with collision culling.
- **Markers**
  - Gauge and resource markers are HTML labels in the reference's pill style, anchored to world positions.
  - Resource 3D proxies are simple low-poly boats and trucks.
- **Flood-front labels**
  - The flood equivalent of the reference's timestamped fire-progression markers.
  - Isochrone lines from the first-flooded-time grid at selected hours, labelled with timestamps and revealed as the playhead passes them.
- **Lighting and post-processing**
  - Directional sun with a shadow frustum fitted to the view, plus hemisphere fill.
  - N8AO, exponential height fog, and AgX tone mapping.
  - A light colour-grade LUT and a subtle vignette.

### Camera

- Map-style controls: pan, orbit, zoom, and tilt between 0° and 75°, with terrain collision.
- The zoom readout shows the scale relative to the default view, like the reference's `2.5×`.
- `flyTo(target, options)` eases position and target over 1.2–2.0 s (ease-in-out cubic). Any user input cancels it.
- Initial view: an oblique overview of the city and bay from the southwest. Hero viewpoints are tuned in Milestone 0.

### Hover

- A BVH raycast against the terrain (or water when present) runs at most once per animation frame.
- The dark tooltip shows ground elevation · slope · aspect, modelled depth (or "dry"), HAND, barangay, hazard zone, and lat/lon.
- The weather card switches to "at cursor" while hovering and returns to "at gauge" or "city" otherwise.

### Performance budget

On the demo laptop at 1080p:

- 60 fps target and 30 fps floor;
- under 300 draw calls;
- at most about 150k visible tree instances;
- under 150 MB of bundled assets.

## 2D view

- MapLibre with a local style:
  - hillshade raster;
  - contour lines;
  - OSM waterways, roads, and buildings;
  - barangays and hazard zones;
  - the flood-depth layer as a raster image source updated per step from the CPU depth grid.
- A lon/lat graticule with edge labels, as in the reference.
- **Toggling 2D:** the 3D camera eases to straight top-down above the current centre, then crossfades to MapLibre at the matching centre, zoom, and bearing.
- **Toggling back:** the reverse transition, restoring the previous 3D pitch.

## UI and interaction

The layout mirrors the reference:

- a slim top bar;
- the full-bleed map;
- a fixed warm off-white inspector (about 250 px) on the right;
- a timeline dock (about 200 px) across the bottom.

### Visual tokens

- Panels: `#f5f2eb` on a soft border.
- Text: dark ink.
- Accent: the reference's red-orange for the active state and alarms.
- Amber for alert and red for critical.
- Charts: muted sage and gray fills.

### Top bar

- FloodTrace identity, event selector, location, and date range.
- Workspace tabs: **Event**, **Sensors**, and **Resources**, with count badges.
- View, Analysis, and Share menus, and settings.
- A mode chip showing Replay or Forecast, plus the source status.

### Event workspace

- **Inspector sub-tabs**
  - **Layers:** rows with checkbox, thumbnail, name, and opacity slider.
  - **Analysis:** per-barangay flooded area at the current time, and basin stages against thresholds.
  - **Evidence:** simulated field reports and photos pinned to locations; selecting one flies to it.
  - **Notes:** local free text.
- **Cards below:** an Event Overview card (name, ID, window, peak rainfall, peak flooded area, status) and a Weather & Flood Behaviour card.
- **Dock charts:** river stage (selected basin, threshold bands), rainfall bars with the tide line, and flooded area, plus a **Key Events** side panel with an Add button.
  - Each chart draws solid up to the playhead and dashed/faded after it, with a playhead line and value dot.
  - Clicking or dragging any chart scrubs `t`.

### Sensors workspace

The flood analog of the reference's Drones tab.

- **Gauge list:** status pill, current stage, and a percentage-to-critical bar.
- **Selecting a gauge**
  - flies to it;
  - shows its detail card (stage, trend, thresholds, last reading, camera info);
  - opens the camera PiP.
- **Dock charts:** stage history for the selected gauge, rate of rise, and rainfall at the gauge, plus a **Readings** side panel listing threshold crossings.
- **Camera PiP**
  - It renders a secondary Three.js camera of the same scene at the gauge's camera pose into a render target, so the feed shows the actual modelled water level.
  - Modes:
    - **Optical**;
    - **Flood mask**: water highlighted via a stencil/material pass;
    - **Thermal**: a palette remap.
  - HUD: REC timer, gauge ID, timestamp, stage readout, and crosshair.
  - Controls: zoom, fullscreen, and close.
  - It is always labelled as simulated.

### Resources workspace

- **Stats strip:** units deployed, people evacuated, evacuation-centre occupancy, and personnel.
- **Grouped list:** rescue boats, 6×6 trucks, ambulances, and evacuation centres.
- **Selecting a unit**
  - flies to it;
  - shows its detail card (speed, personnel, agency, assignment, position);
  - offers **Ride along** and **Overview**.
- **Ride along**
  - The camera follows behind the unit's heading along its track, interpolated at `t`.
  - Releasing it eases back to the previous view.
- **Dock charts:** units deployed, evacuees over time, and cumulative rescues, plus an **Ops Log** side panel.

### Viewport controls

- Compass (click to reset north), scale bar, 2D/3D toggle, zoom readout with presets, and fullscreen.

### Playback

- Play/pause, step, a speed selector, a full-width scrubber with day/hour ticks, a timestamp pill, and event markers on the track.
- A single `requestAnimationFrame` loop at the app root advances `t` and stops at the end.

## Milestones

Every milestone ends with a clean `npm run build`, passing tests, and a screenshot comparison against matching reference frames, kept in `docs/visual-checks/`.

### Milestone 0: Visual spike (throwaway)

A standalone page with no UI shell, store, or hydrology. It contains:

- terrain from the DEM;
- OSM buildings for the city centre;
- a few thousand instanced trees;
- a sea plane;
- a flat flood plane on a slider;
- haze, shadows, AO, and grading;
- orbit controls and 2–3 saved hero angles.

Exit criteria:

- screenshots read as the same style as the reference at overview and close zoom;
- the performance budget holds;
- OSM building coverage is adequate, or the gaps are documented with a mitigation;
- the basin set is chosen from the derived stream network.

Record the findings and any architecture changes in `docs/decisions/0001-visual-spike.md` before continuing.

### Milestone 1: Data pipeline, geo module, hydrology

- Production pipeline scripts and committed assets.
- The geo module with round-trip tests.
- Hydrology engine, basin table, harmonic tide, depth evaluation, and the CPU flood-statistics pass.
- The replay event file, with the event window confirmed.
- Vitest and pytest suites.

### Milestone 2: Production 3D scene

- Chunked terrain with LOD.
- Buildings, vegetation, sea, rivers, and the HAND-driven flood water bound to a test `t` slider.
- Overlay decals, labels, markers, and flood-front isochrones.
- Camera controls, `flyTo`, hover raycast, and post-processing.
- Verify the performance budget and the alignment of landmarks.

### Milestone 3: App shell, timeline, 2D view

- Store, top bar, Event workspace inspector and cards, timeline dock, SVG charts, key events, and playback.
- The 2D MapLibre view and the 2D/3D transition.
- Verify that scrubbing a chart moves the water, that layer toggles and opacity apply in both views, and that playback speeds work.

### Milestone 4: Sensors and Resources

- Gauge and resource fixtures, and the Sensors and Resources workspaces.
- PiP render-target camera with its three modes, and fullscreen.
- Ride-along, Ops Log, and Readings panels.

### Milestone 5: Forecast mode and polish

- Live forecast adapter with its error state.
- Evidence and Notes tabs, and the About panel with model assumptions and data attributions.
- Final visual pass and a full smoke test: replay play/scrub, 2D/3D, every layer, PiP modes, ride-along, forecast success, and forecast failure.

## Risks and mitigations

- **Stylized look not achieved.** Milestone 0 tests it before anything else is built on top. Hand-authored landmark assets and art-directed hero angles are the fallback levers.
- **Coarse DEM (about 30 m, metres of vertical error) versus flood depths of 0.5–3 m.**
  - HAND reduces sensitivity to absolute elevation error.
  - Depths are labelled as modelled.
  - Calibration targets the reported event peak.
- **Patchy OSM building coverage.**
  - Measured in Milestone 0.
  - Gaps are filled with procedural low-rise blocks inside built-up landcover, which are visually marked as inferred in the Layers legend.
- **Historical rainfall underestimates local convective peaks** (reanalysis is coarse). The calibrated basin parameters absorb part of this. The About panel states the source and its limits.
- **Frame rate on the demo laptop.** Instancing, tile culling, LOD, a fitted shadow frustum, and the draw-call budget. Post-processing quality steps down automatically when frame time exceeds budget.
- **Coordinate drift between 3D, 2D, and data.** One geo module, one origin constant mirrored in the pipeline config, and landmark checks in each milestone.
- **Playback rerender cost.** Imperative subscriptions for the scene and map, and narrow selectors for React.
- **Prototype output mistaken for authoritative flood maps.** A persistent "Modelled prototype data" label, an About panel with assumptions, and attribution for every source.

## Open questions

- Confirm the replay event window and whether public reports give a peak flood depth or extent to calibrate against.
- Gauge thresholds: use real CDRRMO/PAGASA values if obtainable, otherwise keep the documented placeholders.
- Licensing for official hazard maps (MGB, Project NOAH) versus the HAND-derived zones.
- Demo hardware: the exact laptop and GPU that set the performance budget.
