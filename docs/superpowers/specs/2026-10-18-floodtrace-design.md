# FloodTrace Olongapo 3D Flood Analysis Prototype

## Purpose

FloodTrace is a standalone, client-side React application for exploring forecasted and simulated flood inundation in Olongapo City, Zambales, Philippines. It is a prototype for hydrology-aware map analysis and operational visualization. The interaction language follows the supplied FireTrace-style reference video: a warm frosted-glass inspector over a 3D terrain map, synchronized timeline charts, sensor picture-in-picture feeds, and resource ride-along camera mode.

The primary success criterion is credible, repeatable hydrology behavior. Visual fidelity and interaction polish support that goal but must not make the data flow opaque. The app must run without paid map credentials and must remain usable when live weather or hosted map tiles are unavailable.

## Scope and constraints

- Greenfield Vite + React 19 + TypeScript + Tailwind 4 application.
- MapLibre GL JS remains the geospatial and camera foundation. A local Three.js custom layer supplies the authored 3D Olongapo scene. Mapbox GL JS is optional only when `VITE_MAPBOX_TOKEN` is configured.
- Open-Meteo supplies a 48-hour hourly weather forecast when the live mode is selected, with its Marine API supplying sea-level/tide values when available.
- The hydrology model is deterministic and client-side. It derives river stage, tide, discharge, flood area, alarm level, and recurrence interval from forecast inputs.
- A deterministic Typhoon/Habagat mode is available so the rising-water animation is visible even on a sunny day.
- GeoJSON fixtures are prototype geometry bundled with the application. They represent rivers, barangays, recurrence boundaries, and incremental flood polygons around Olongapo.
- CCTV and emergency-resource feeds are simulated local data. No real camera or dispatch endpoints are required.
- Every milestone ends with a clean `npm run build`.
- Pure hydrology transformations are covered by focused Vitest tests; browser-only map and UI behavior is verified with the milestone smoke checks.

The prototype does not include a backend, authentication, persisted user sessions, authoritative cadastral boundaries, or a production flood-risk claim.

## Technology decisions

- **Vite** is the static client build and development server. A server framework is intentionally out of scope because the prototype has no backend, authentication, or server-rendered routes.
- **React 19** owns the UI shell. MapLibre and Three.js remain imperative islands behind focused components so high-frequency camera and timeline updates do not become broad React renders.
- **Tailwind 4 plus CSS variables** provides utility layout and the warm glass design tokens.
- **Zustand** owns the small cross-component state surface: timeline, mode, tab, selections, ride-along, and layer opacity. No state-machine or server-cache library is required for the current flows.
- **MapLibre GL JS** owns the geospatial camera, 2D/3D pitch, coordinate transforms, local vector layers, hover context, and no-token fallback.
- **Raw Three.js** is used inside a MapLibre custom layer for the authored Olongapo terrain, instanced building masses, landmarks, and flood-water shader. React Three Fiber is intentionally not added because the scene needs to share MapLibre's camera and WebGL context rather than run as a separate React-managed renderer.
- **Inline SVG** renders the synchronized charts. A charting framework is deferred until the data volume or chart vocabulary justifies one.
- **Open-Meteo Weather and Marine APIs** are separate adapters. Marine `sea_level_height_msl` values are used for live tide context when the nearshore grid is available; a bounded modeled tide remains the fallback because coastal accuracy is limited.
- **Vitest** covers hydrology parsing, deterministic surge output, stage thresholds, and fallback behavior. `npm run build` remains the required gate at every milestone.

## Architecture

The application is organized around five boundaries:

1. **Hydrology service** (`src/services/hydrologyEngine.ts`) fetches and normalizes weather data, applies the deterministic basin model, and reports live/fallback status.
2. **Flood store** (`src/store/useFloodStore.ts`) owns global timeline, view, selection, mode, and layer-opacity state. Components subscribe to narrow slices so playback does not rerender the entire map.
3. **Map adapter** (`src/components/map/MapCanvas.tsx`) owns one MapLibre instance, its sources/layers, map event listeners, and imperative paint updates. It consumes store state without remounting the map for each timeline step.
4. **Authored scene layer** (`src/components/map/OlongapoSceneLayer.ts`) renders the georeferenced local terrain/building/landmark scene through MapLibre's custom layer interface and Three.js. It reads the same map camera matrix as MapLibre and exposes a water-level uniform driven by the active hydrology step.
5. **UI and simulation components** (`src/components/layout`, `src/components/widgets`, and `src/data`) render controls, charts, local sensor feeds, and resource routes. They dispatch store actions and do not own duplicate timeline state.

The initial map view centers on `[120.2865, 14.8386]`, zoom `13.8`, pitch `62`, and bearing `28`. A 2D toggle changes pitch to `0` and restores the prior 3D pitch when toggled back.

### State model

`src/types/flood.ts` defines the exact required domain interfaces from the project specification:

- `AlarmLevel`, `RecurrenceInterval`, and `InspectorTab` unions.
- `HydroTimeStep` with timestamp, rainfall, stage, tide, area, discharge, alarm, recurrence, wind, temperature, and humidity.
- `StreamGaugeSensor` with thresholds, coordinates, imagery, and status.
- `EmergencyResource` with category, agency, assignment, status, and route coordinates.

The store also defines separate types for `HydrologyMode` (`live` or `simulated`), loading/error status, and layer-opacity state. Required control fields are:

- `currentStepIndex`
- `isPlaying`
- `playbackSpeed`
- `is3DView`
- `activeTab`
- `selectedGaugeId`
- `selectedResourceId`
- `isRideAlongActive`
- layer opacity values for imagery, flood inundation, 5/25/100-year contours, rivers/flow, structures, and barangay boundaries

Actions cover timeline scrubbing, playback, speed changes, mode selection, tab and entity selection, layer opacity changes, and ride-along start/stop. The store holds the computed `HydroTimeStep[]` and source status so the UI can explain when a live request fell back to simulation.

## Hydrology design

`hydrologyEngine.ts` exposes four layers of behavior:

- `fetchLiveForecast()` requests Open-Meteo hourly `precipitation`, `temperature_2m`, `relative_humidity_2m`, and `wind_speed_10m` for latitude `14.8386`, longitude `120.2842`, with `forecast_days=2` and `timezone=Asia/Manila`. The response is validated and clamped to 48 records.
- `fetchMarineTide()` requests `sea_level_height_msl` from the Open-Meteo Marine API at a nearby Subic Bay sea grid cell using `cell_selection=sea`. The response is aligned to the weather timestamps and may be absent or rejected when coastal coverage is unsuitable.
- `buildHydroTimeSteps()` maps forecast values into `HydroTimeStep` records. A smoothed rainfall load is computed from recent 3-hour and 6-hour accumulation. Stage begins from a stable basin baseline and rises with that load. A timestamp-based modeled tidal cycle adds Subic Bay backflow during high tide. Discharge follows stage and accumulated rain. Inundated area grows from stage above the bank-full threshold and is clamped to the prototype basin envelope.
- `buildSimulatedSurge()` uses a seeded, repeatable Typhoon/Habagat curve: rainfall ramps to a peak, river stage crosses monitor (`1.8 m`), alert (`2.6 m`), and critical (`3.5 m`) thresholds, modeled tide peaks near the high-water phase, and all values recede smoothly.

Both paths return the same exact `HydroTimeStep` interface. Alarm classification is based on stage thresholds. Recurrence classification maps the same rising severity to `5-Year`, `25-Year`, and `100-Year` zones. The live path labels Marine API tide values as forecast context and uses the modeled tide function when the Marine request is unavailable or unsuitable for the coast.

If the live request fails, is malformed, or is aborted by a newer request, the app keeps the shell and switches to the deterministic simulated series. The store records the fallback status for the top bar and weather card.

## Map, authored scene, and data design

`src/data/olongapoGeoJson.ts` is the single source of truth for prototype geometry. It exports representative features for:

- Sta. Rita, Kalaklan, Mabayuan, and Binictican river centerlines.
- Low-lying barangay boundaries such as Sta. Rita, New Kababae, Bajac-Bajac, and Mabayuan.
- 5-year, 25-year, and 100-year recurrence polygons.
- Incremental flood basins used by the fill-extrusion layer.

`MapCanvas` registers a source/layer map after `load` and mounts `OlongapoSceneLayer` when the 3D view is active:

- Terrarium DEM terrain with exaggeration `1.35` when tiles are available.
- ESRI World Imagery raster with attribution.
- A local georeferenced terrain mesh with an art-directed warm-earth material.
- Instanced simplified building masses generated from local footprints, with authored landmarks for Sta. Rita Bridge, Kalaklan Bridge, Mabayuan, the bay edge, and selected civic structures.
- Local rivers, barangays, recurrence contours, and flood polygons.
- Animated resource markers and gauge markers.

The authored scene is georeferenced to the same Olongapo coordinate envelope as the GeoJSON fixtures. The terrain mesh is a compact local height grid derived from the selected DEM envelope; building masses use instancing and level-of-detail groups so the scene remains responsive on a laptop. The flood surface is a separate low-poly water volume whose height, translucency, and edge tint are driven by the active `HydroTimeStep`. The custom layer is responsible for visual materials and landmark emphasis, while MapLibre remains responsible for the camera, coordinate transforms, hover context, 2D view, and local vector overlays.

The authored scene may be stored as compact GLB assets plus local height/footprint data. Draco/Meshopt/KTX2 compression and instancing are used only when they reduce load cost without making the build pipeline opaque. The AWS Terrarium URL is `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`. Hosted building/vector sources are treated as optional because public demo endpoints can rate-limit; the local authored scene and representative polygons keep the prototype renderable. If the custom layer or a remote terrain/style source fails, MapLibre falls back to local GeoJSON plus its basic terrain/building layers. A minimal empty style preserves the map container and all local overlays. The UI shows scene/map-source status and preserves the inspector/timeline in that case.

The active `HydroTimeStep` updates both the custom water uniform and the fallback flood fill-extrusion height with `setPaintProperty`. A depth expression clamps the resulting height to the modeled water surface and avoids negative or unbounded extrusions. Layer opacity sliders write to the store and then update the corresponding MapLibre layer paint property or custom-layer material opacity.

Hovering the map produces a dark badge with elevation, modeled flood depth, barangay, recurrence zone, and latitude/longitude. `MapViewportControls` owns the 2D/3D pitch toggle, compass/scale affordances, and stage readout.

## UI and interaction design

The shell follows the reference proportions: compact top navigation, full-height map, fixed warm off-white inspector on the right, and a roughly 200 px timeline dock. The palette uses `#f5f2eb` glass panels over a dark map, dark text and controls, amber/red alarm states, and restrained sage/gray chart fills.

`TopNavbar` renders the FloodTrace identity, incident selector, live/simulated status, time range, and Analysis/Gauges & CCTV/Resources tabs. `RightInspector` renders:

- **Analysis:** layer rows with opacity controls, basin overview, and weather/flood behavior metrics.
- **Gauges & CCTV:** gauge list; selecting a gauge flies to its coordinate and opens `SensorPiPModal`.
- **Resources:** grouped rescue boats, 6x6 units, and evacuation centers; selecting a mobile unit exposes Ride Along.

`BottomTimelineDock` contains play/pause, step controls, 1x/2x/4x speed, a full-width scrubber, timestamp pill, event bookmarks, and inline SVG charts. Pointer interactions on the scrubber or charts map directly to `currentStepIndex`. Analysis mode shows stage, rainfall/tide, and inundated-area/cross-section charts. Sensor mode changes to stage history, flow velocity, and telemetry. Playback uses one requestAnimationFrame loop at the app boundary with cleanup.

`SensorPiPModal` uses local deterministic scene frames and CSS filters for Optical RGB, AI flood-mask, and Thermal IR. It includes the reference-style recording HUD, gauge label, filter tabs, zoom/close/fullscreen controls, and a fullscreen layout. It never implies a live external CCTV connection.

`RideAlongController` interpolates the selected resource route at the current step, updates the marker, and eases the camera behind the route heading. It owns listener and animation cleanup and releases camera control when ride-along ends.

On narrow screens the inspector becomes a bottom sheet and the dock collapses to one primary chart while preserving playhead and tab controls.

## Milestones and verification

### Milestone 1: scaffold, store, and hydrology

Create the Vite/Tailwind 4 project, install React 19, TypeScript, Zustand, MapLibre, Three.js, Tailwind utilities, icons, and Vitest; add exact domain types, the store, hydrology adapters, fixtures, focused tests, and a minimal shell with mode switching. Run `npm run test` and `npm run build` and confirm the live/simulated series can populate the timeline without map dependencies.

### Milestone 2: authored Olongapo scene, map overlays, and viewport controls

Implement MapLibre initialization, the georeferenced Three.js custom scene, local terrain/building/landmark meshes or GLB assets, local GeoJSON layers, recurrence contours, river network, dynamic flood water, hover readout, markers, and 2D/3D controls. Run `npm run build` and manually verify authored-scene initialization, no-token startup, local overlay rendering, timeline-driven water height, and MapLibre-only fallback behavior.

### Milestone 3: navigation, inspector, and synchronized timeline

Build the top bar, inspector tabs, weather card, opacity bindings, event bookmarks, SVG hydrographs, playback, and scrubbing. Run `npm run build` and verify chart clicks/drags update map water level, playback speeds, layer opacity, and tabs.

### Milestone 4: PiP sensors and ride-along resources

Add sensor/resource fixtures, PiP filter/fullscreen behavior, rescue markers, route interpolation, ride-along camera, responsive polish, and status messaging. Run `npm run build` and perform a final smoke pass covering live success, live fallback, map fallback, play/scrub, 2D/3D, PiP, and ride-along.

## Risks and mitigations

- **Open-Meteo or tile outage:** deterministic hydrology fallback and local GeoJSON preserve the demonstration.
- **Hosted vector rate limits:** local representative building polygons are the primary fallback; attribution remains visible for remote sources.
- **Terrain/extrusion unit mismatch:** stage and depth expressions are clamped and documented in the map adapter.
- **Authored scene size or frame rate:** keep terrain low-poly, instance repeated building masses, use landmark-only detail, and disable the custom layer cleanly on low-memory or initialization failure.
- **Coordinate drift between the scene and analysis data:** derive the scene envelope and fixture coordinates from one shared bounds constant and verify known bridges/shoreline points against the map in the smoke pass.
- **Playback rerender cost:** Zustand selectors and imperative MapLibre paint updates avoid remounting or broad React updates.
- **Prototype geometry being mistaken for authoritative flood boundaries:** labels and status copy identify the geometry and tide series as modeled prototype data.
