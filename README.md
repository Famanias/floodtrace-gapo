# FloodTrace

A 3D flood replay prototype for Olongapo City, Philippines. The "gapo" in the repository name comes from 'Gapo, a local nickname for Olongapo.

> **This is a prototype, not an official flood-risk or warning tool.** Do not use it to make safety decisions. Follow PAGASA and your local disaster office instead.

![3D view of Olongapo City and Subic Bay, with green mountains behind the city](docs/images/overview.jpg)

It replays six real storms, from Typhoon Pedring in 2011 to the August 2026 monsoon floods, and shows how the water could spread through the city street by street. Five quick presets run from a day of light rain to a super typhoon over the city.

## Status

**Works today**

- A 3D demo of the city with terrain, buildings, landmarks, roads, bridges, rivers, trees, sea and time-of-day lighting. Every shape and surface is drawn by code in this repository, with no 3D models or photos from elsewhere.
- Clouds that drift with the wind: white heaps with moving shadows on a fair day, and a low, dark, torn sheet in a typhoon. They are drawn by code in `src/city/clouds`. Each storm's rain and wind records decide how closed, low and fast its clouds are, but the shape and place of every cloud is made up.
- A storm player. Pick a storm and press play, or press a quick preset to start it at once, to see the rain, the rivers rise and the streets fill, with bridge levels and the barangays in water over time.
- Typhoons you set yourself. Pick a track, drag its points on a map, and choose the storm's strength, speed and size and how strong the monsoon is. A small map shows the storm on its way while the flood plays. If the eye of a strong typhoon crosses the city, the wind and rain stop, the sky brightens, and then the wind comes back from the other side.
- Rain you set yourself. Choose how much falls and over how many hours, how wet the ground is and how high the sea stands. The browser calculates the flood in the background, in about one to three minutes, and then plays it.
- The next days. A live rain forecast shows what the coming five days could bring: rain, bridge levels, buildings in water and each barangay's chance of flooding. You can calculate its worst two days and watch them in 3D. The forecast comes straight from [Open-Meteo.com](https://open-meteo.com/) when you open it. It is not a flood warning.
- A quick estimate for the storm you are setting up: the likely bridge levels and buildings in water, and each barangay's chance of flooding. A small model that learned from made-up storms answers while you move the sliders, before the real calculation.
- Storm damage. Strong gusts lay trees down and darken parts of the city at night, flooded blocks lose their power, and orange stripes mark steep slopes near houses once enough rain has fallen for landslides. These are rough estimates from published tables, and which tree or block goes first is made up.
- Flood calculations behind the player, for rainfall, rivers, tides and street water. The [flood notes](docs/data/hydrology.md) compare them with reported floods and list what they get wrong. Some settings are assumptions.

**Only planned**

- A 2D map beside the 3D view.
- Sensor and resource views.

## Open the city

You need [Git](https://git-scm.com/), [Bun](https://bun.sh/) 1.3 or newer, and a browser with WebGL 2, such as a recent Chrome or Edge.

> **Full detail is heavy on the graphics card.** It draws about five million triangles. Phones and tablets get a lighter version by themselves. On a slow laptop, add `?quality=light` to the address to get it too.

```sh
git clone https://github.com/Famanias/floodtrace-gapo.git
cd floodtrace-gapo
bun install
bun run dev
```

Then open <http://localhost:5173/explore> for the 3D city, or <http://localhost:5173> for the landing page that introduces it. If the terminal shows a different port, use that one.

- Drag to move, right-drag to turn, and scroll to zoom.
- The buttons along the bottom are the three things to do: **Explore** the city, visit its **Landmarks**, or play one of the **Storms**. Press the lit button again to hide its panel.
- The lighting starts at the current time in Olongapo, so the city may be dark. Choose **Explore**, then **Morning**, for daylight.
- The button in the top right corner opens the settings. Frame rate, camera position and what has loaded are there under **Technical details**.
- Press `Ctrl+C` in the terminal to stop.

### Build it for a web host

```sh
bun run build
```

This writes the finished site to `dist`. Any host for plain files can serve it from the top of an address. On Cloudflare Pages or Netlify, set the build command to `bun install && bun run build` and the output folder to `dist`. To try it on your own computer first, run `bun run preview`.

![Olongapo City from above, with the river running past dense blocks of buildings](docs/images/city.jpg)

![A downtown street between houses and shops, with green hills behind](docs/images/street.jpg)

![The Ulo ng Apo monument in the middle of its roundabout](docs/images/landmark.jpg)

![Olongapo City Hall with its columns, flag and parking area](docs/images/city-hall.jpg)

![Brown water between the houses of Santa Rita during the simulated flood of 28 August 2026](docs/images/flood.jpg)

*Santa Rita at 6:30 AM on 29 August 2026 in the simulation.*

*Map data in all screenshots © OpenStreetMap contributors.*

### The landing page

`public/index.html` is a one-file page that introduces the project, with a 3D model of the city that floods under a typhoon you can drag. It opens at the site's main address, `/`, and its buttons lead to the full 3D city at `/explore`. [landing/README.md](landing/README.md) says how it is built.

## How it works

1. A Python pipeline downloads public map, terrain and weather data and turns it into files the browser can load. The results are already in `public/data`, so you do not need to run it.
2. The browser loads those files and draws the city with [Three.js](https://threejs.org/).
3. The flood calculations are separate TypeScript code in `src/hydrology`. `bun run simulate` runs them ahead of time and saves the results in `public/data/flood`, which `src/city/flood` plays back. The [flood notes](docs/data/hydrology.md) explain the method and its limits.

The city itself is in `src/city`, starting from `explore.html`. Vite runs the project, and the pipeline uses Rasterio and WhiteboxTools, among others.

## Run the tests

```sh
bun run test
```

Include the word `run`. Plain `bun test` starts a different test runner.

The pipeline has its own tests, which need [uv](https://docs.astral.sh/uv/):

```sh
uv run --project pipeline pytest pipeline/tests -q
```

The [setup guide](SETUP_GUIDE.md) covers the pipeline and other tools.

## The ground

There are no satellite photos in this project. Land cover data says where forest, grass, farmland, buildings and shore are, and code in `src/city/ground.ts` draws each surface. The close-up surfaces (grass, soil, sand, gravel, concrete, paving, leaves, rock, mud and asphalt) are painted blade by blade and stone by stone in `src/city/surfaces/` when the demo starts, and roads and landmarks use them too. Near the viewer, `src/city/plants/turf.ts` grows real blades of grass wherever the ground shows grass.

## Data credits

Each source has its own terms. The app shows these credits under **About and credits**, from the list in `src/city/ui/about.ts`, so change both together.

| Data | Source | License or notice |
|---|---|---|
| Buildings, roads, waterways, places | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | ODbL 1.0 |
| Extra building footprints | [Overture Maps](https://docs.overturemaps.org/attribution), from Google Open Buildings and Microsoft Global ML Building Footprints | ODbL 1.0; Google data CC BY 4.0 |
| Building heights (estimates), and the check on extra buildings | Google Open Buildings 2.5D Temporal | CC BY 4.0 |
| Terrain height | Copernicus DEM GLO-30 | Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30 |
| Land cover | © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium | CC BY 4.0 |
| Barangay boundaries | PSA/NAMRIA via OCHA HDX COD-AB | CC BY-IGO |
| Rain totals | PAGASA, the Olongapo City development plan and news reports, listed with each storm in `pipeline/storms.toml` | Facts quoted with their source |
| Hour-by-hour rain pattern and wind | [ERA5](https://doi.org/10.24381/cds.adbb2d47), Copernicus Climate Change Service | Contains modified Copernicus Climate Change Service information 2026. Neither the European Commission nor ECMWF is responsible for any use of it |
| Tide cycles | [Open-Meteo.com](https://open-meteo.com/) Marine API | CC BY 4.0 |
| Forecast for the next days, loaded live and not stored | ECMWF ensemble through [Open-Meteo.com](https://open-meteo.com/) | CC BY 4.0, free for non-commercial use |

Some of what the 3D view shows is estimated and is not survey data:

- The ground near the city is interpolated from 30 m elevation data to 3.75 m, so the extra smoothness is not extra measured detail. Bumps left by rooftops are removed by a calculation.
- River widths, depths, banks and low-water levels are estimates. So are road widths, slopes, corners, lane paint and the shape of bridges.
- The rivers run the way the map says, but how fast they move is an estimate from the fall, depth and width of each stretch. The patterns on the water move faster than that, most of all from high up, so that the current stays visible.
- River walls stand only on banks that a public record, a news photo or a bid puts one on, listed in `pipeline/river-walls.toml`. Their heights, and which kind stands where, are estimates. Other banks stay earth, and some of those may have a wall in real life.
- Crossings, signs, power poles, wires, street lamps and vehicles are placed by code where they are plausible. They do not show what stands there in real life.
- The moving traffic is a simulation. How many vehicles there are, where they go and how fast they drive are made up. The map data has no one-way streets, so only roundabouts and roads with a median are one-way.
- Sea-floor depth is made up.
- Nearly all building heights are estimates, and the code invents roof shapes, colors and windows.

## License

The code is under the [MIT License](LICENSE). **MIT covers the code only, not the data.** The data keeps the terms listed above.
