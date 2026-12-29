# FloodTrace

A 3D flood replay prototype for Olongapo City, Philippines. The "gapo" in the repository name comes from 'Gapo, a local nickname for Olongapo.

> **This is a prototype, not an official flood-risk or warning tool.** Do not use it to make safety decisions. Follow PAGASA and your local disaster office instead.

![3D view of Olongapo City and Subic Bay, with green mountains behind the city](docs/images/overview.jpg)

The goal is to replay a real storm, the July 2024 rains of Typhoon Carina and the southwest monsoon, and show how water could spread through the city. It does not do that yet.

## Status

**Works today**

- A 3D demo of the city with terrain, buildings, roads, bridges, rivers, trees, sea and time-of-day lighting.
- A flood level slider. It raises one flat sheet of water. It does not use the flood calculations.

**Written, but not connected to the demo**

- Flood calculations for rainfall, rivers, tides and water depth. For now, only the tests and a calibration script use them.
- The storm data for the replay. Some model settings are placeholders that have not been checked against real river gauge records.

**Only planned**

- Water in the 3D view that follows the flood calculations.
- The main app, with a timeline, playback, charts and a 2D map. The main page shows only the project name for now.
- Sensor, resource and forecast views.

## Open the demo

You need [Git](https://git-scm.com/), [Node.js](https://nodejs.org/) 24 or newer (which includes npm), and a browser with WebGL 2, such as a recent Chrome or Edge.

> **The demo is heavy on the graphics card.** It draws millions of triangles. Use a desktop computer or a laptop with a dedicated graphics card if you can.

```sh
git clone https://github.com/Famanias/floodtrace-gapo.git
cd floodtrace-gapo
npm ci
npm run dev
```

Then open <http://localhost:5173/spike/index.html>. If the terminal shows a different port, use that one.

- Drag to move, right-drag to turn, and scroll to zoom.
- The lighting starts at the current time in Olongapo, so the city may be dark. Choose **Morning** in the panel for daylight.
- Press `Ctrl+C` in the terminal to stop.

![Olongapo City from above, with the river running past dense blocks of buildings](docs/images/city.jpg)

![Closer view of city blocks with colored roofs and a few trees](docs/images/street.jpg)

*Map data in all screenshots © OpenStreetMap contributors.*

## How it works

1. A Python pipeline downloads public map, terrain and weather data and turns it into files the browser can load. The results are already in `public/data`, so you do not need to run it.
2. The browser loads those files and draws the city with [Three.js](https://threejs.org/).
3. The flood calculations are separate TypeScript code in `src/hydrology`. The [hydrology notes](docs/data/hydrology.md) explain the method and its limits.

The demo code is in `spike`. The main app will use React. Vite runs the project, and the pipeline uses Rasterio and WhiteboxTools, among others.

## Run the tests

```sh
npm test
```

The pipeline has its own tests, which need [uv](https://docs.astral.sh/uv/):

```sh
uv run --project pipeline pytest pipeline/tests -q
```

The [setup guide](SETUP_GUIDE.md) covers the pipeline and other tools.

## The ground

There are no satellite photos in this project. Land cover data says where forest, grass, farmland, buildings and shore are, and code in `spike/ground.ts` draws each surface. The patterns are generated in `spike/groundTextures.ts` when the demo starts.

## Data credits

Each source has its own terms:

| Data | Source | License or notice |
|---|---|---|
| Buildings, roads, waterways, places | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | ODbL 1.0 |
| Extra building footprints | [Overture Maps](https://docs.overturemaps.org/attribution), from Google Open Buildings and Microsoft Global ML Building Footprints | ODbL 1.0; Google data CC BY 4.0 |
| Building heights (estimates), and the check on extra buildings | Google Open Buildings 2.5D Temporal | CC BY 4.0 |
| Terrain height | Copernicus DEM GLO-30 | Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved |
| Land cover | © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium | CC BY 4.0 |
| Barangay boundaries | PSA/NAMRIA via OCHA HDX COD-AB | CC BY-IGO |
| Weather and sea level | [Open-Meteo.com](https://open-meteo.com/) Historical Weather and Marine APIs | CC BY 4.0 |

Some of what the 3D view shows is estimated and is not survey data:

- The ground near the city is interpolated from 30 m elevation data to 3.75 m, so the extra smoothness is not extra measured detail. Bumps left by rooftops are removed by a calculation.
- River widths, depths, banks and low-water levels are estimates. So are road widths, slopes, lane paint and the shape of bridges.
- Sea-floor depth is made up.
- Nearly all building heights are estimates, and the code invents roof shapes, colors and windows.

## License

The code is under the [MIT License](LICENSE). **MIT covers the code only, not the data.** The data keeps the terms listed above.
