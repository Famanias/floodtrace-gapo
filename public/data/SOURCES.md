# Data sources

- **Copernicus DEM GLO-30:** produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
- **ESA WorldCover 2021 v200:** © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0.
- **City ground (`terrain/ground.f32`, `terrain/city*`):** calculated by the pipeline's `ground` step from the Copernicus DEM, OpenStreetMap roads, waterways and buildings, and the WorldCover water class. The 3.75 m spacing is interpolated, so it is not finer survey data. Removed rooftop bumps, road grades, and river widths, depths, banks and low-water levels are estimates.
- **Bathymetry:** Sea-floor depth is synthetic (distance-based) and not survey data.
- **OpenStreetMap:** © OpenStreetMap contributors, ODbL 1.0.
Philippines administrative boundaries (PSA/NAMRIA via OCHA HDX COD-AB), CC BY-IGO.
Weather and sea-level data by Open-Meteo.com (Historical Weather and Marine APIs), CC BY 4.0.
- **Satellite ortho imagery:** Esri World Imagery (Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community). These images are not included in this repository; `public/data/ortho/` is ignored by Git. To fetch them for local use, subject to Esri's terms, run the existing pipeline step from the repository root (needs network access):

  ```powershell
  uv run --project pipeline python -m floodtrace_pipeline ortho
  ```

  Without them, the 3D view uses plain land-cover and roof colors.
