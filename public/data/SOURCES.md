# Data sources

- **Copernicus DEM GLO-30:** produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
- **ESA WorldCover 2021 v200:** © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0.
- **Bathymetry:** Sea-floor depth is synthetic (distance-based) and not survey data.
- **OpenStreetMap:** © OpenStreetMap contributors, ODbL 1.0.
- **Footprints of buildings missing from OpenStreetMap:** Overture Maps Foundation buildings theme, ODbL 1.0 (release 2026-12-16.0), limited to the machine-detected footprints from Google Open Buildings (CC BY 4.0) and Microsoft Global ML Building Footprints (ODbL). Nobody has checked them on the ground.
- **Presence and height of those buildings:** Google Open Buildings 2.5D Temporal, 2023, CC BY 4.0.
Philippines administrative boundaries (PSA/NAMRIA via OCHA HDX COD-AB), CC BY-IGO.
Weather and sea-level data by Open-Meteo.com (Historical Weather and Marine APIs), CC BY 4.0.
- **Satellite ortho imagery:** Esri World Imagery (Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community). These images are not included in this repository; `public/data/ortho/` is ignored by Git. To fetch them for local use, subject to Esri's terms, run the existing pipeline step from the repository root (needs network access):

  ```powershell
  uv run --project pipeline python -m floodtrace_pipeline ortho
  ```

  Without them, the 3D view uses plain land-cover and roof colors.
