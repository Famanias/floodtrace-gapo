# Data sources

- **Copernicus DEM GLO-30:** produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
- **ESA WorldCover 2021 v200:** © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0.
- **Bathymetry:** Sea-floor depth is synthetic (distance-based) and not survey data.
- **OpenStreetMap:** © OpenStreetMap contributors, ODbL 1.0.
Philippines administrative boundaries (PSA/NAMRIA via OCHA HDX COD-AB), CC BY-IGO.
Weather and sea-level data by Open-Meteo.com (Historical Weather and Marine APIs), CC BY 4.0.

The project uses no satellite photos. ESA WorldCover decides which surface goes where, and code in `spike/ground.ts` draws every surface. Open Copernicus Sentinel-2 images were looked at only to choose realistic colours; no part of them is included.
