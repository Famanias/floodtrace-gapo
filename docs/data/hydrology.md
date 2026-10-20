# FloodTrace hydrology

FloodTrace uses a deterministic hourly replay model. Rainfall is converted to runoff with the SCS curve-number method:

`S = 25400 / CN − 254`, `Ia = λS`, and `R = (P - Ia)² / (P - Ia + S)` once cumulative rainfall `P` exceeds `Ia`.

Incremental runoff is routed through a linear reservoir with `O(t) = Sᵣ(t) / k` and `Sᵣ(t) = Sᵣ(t−1) + r(t) − O(t−1)`. Basin discharge is `Q = O·A / 3.6 + Qb`. Stage comes from the inverse rating curve `h = h0 + (Q/a)^(1/b)`.

| Parameter | Prototype value | Status |
|---|---:|---|
| Initial abstraction ratio λ | 0.2 | provisional |
| Reservoir constant k | 3 h | provisional |
| Baseflow Qb | 2 m³/s | provisional |
| Monitor / alert / critical | 1.8 / 2.6 / 3.5 m | provisional |
| Largest-basin peak target | 3.8 m | provisional calibration |
| Other-basin peak target | 3.0 m | provisional calibration |

Flood depth uses HAND (height above nearest drainage) and a tidal backwater term: `h_eff = h_b + w·max(0, η − 0.6)`, `d = max(0, h_eff − HAND)`. Cells deeper than 0.1 m are counted as flooded.

The replay event uses Open-Meteo Historical Weather and Marine APIs. Terrain is from Copernicus DEM, landcover from ESA WorldCover, drainage and HAND are derived offline, and indicative hazard zones are HAND-derived.

The model is a prototype. Reanalysis rainfall is coarse, HAND is derived from a DSM, bathymetry is synthetic where DEM cells are below sea level, and tidal reach uses a Euclidean influence weight. Calibration targets are provisional placeholders until an authoritative gauge record is available.
