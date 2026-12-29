# Landmarks and missing buildings

## Landmarks

Every landmark is drawn by our own code in `spike/landmarks`. No 3D models, textures or photos are used. `models.ts` states the source and the guesses for each one, and `kit.ts` holds the shape tools.

`public/data/landmarks.json` holds only map facts: position, turn, outline, and the OpenStreetMap buildings that the model replaces. The pipeline stage `landmarks` writes it. The height map mentioned below is Google Open Buildings 2.5D Temporal, 2023.

| Landmark | Taken from a source | Guessed |
|---|---|---|
| Ulo ng Apo | Position and island size (roundabout in OpenStreetMap), and that it shows an elder's head | Height, face, colors, plinth, direction it looks |
| Kalaklan Lighthouse | Position, 15 m white concrete post, shelter, large lantern ([Lighthouse Directory](https://www.ibiblio.org/lighthouse/phlnw.htm)) | Proportions |
| Subic Bay Marina Lighthouse | Outline (OpenStreetMap); 27 m, octagonal, white and red, red lantern (Lighthouse Directory) | Taper, windows, gallery height |
| Spanish Gate | Outline (OpenStreetMap); stone, archway, guardrooms, gun ports ([marker database](https://www.hmdb.org/m.asp?m=68100), [Atlas Obscura](https://atlasobscura.com/places/subic-spanish-gate)) | Height, arch size, parapet, stone color |
| St. Joseph Parish Church | Outline, aisles, nave, front and two 15 m bell towers (OpenStreetMap) | Doors, windows, colors, spires, crosses |
| St. Columban Church | Fan-shaped outline (OpenStreetMap), height (height map) | Roof form, colors, windows, cross |
| Olongapo City Hall | Outline (OpenStreetMap), heights (height map) | Facade, columns, colors, porch, flagpole, front side |
| SM City Olongapo Central | Outline (OpenStreetMap), heights of its parts (height map) | Facades, colors, which part is the car park |
| SM City Olongapo Downtown | Outline, storeys, helipad (OpenStreetMap), heights of its parts (height map) | Facades, colors |
| Harbor Point | Outlines (OpenStreetMap), heights of its parts (height map) | Facades, colors, skylight |
| Subic Bay Exhibition and Convention Center | Outline (OpenStreetMap), two long halls and their heights (height map) | Roof curve, glazing, colors |

Photos of the real landmarks could not be opened while this was made, so the guessed parts still need a look by someone who knows the city.

## Missing buildings

`pipeline/reports/osm-coverage.json` lists five 1 km tiles with built-up land but few buildings. They are not missing buildings. Four are mostly the Subic Bay airport, the container terminal and the grain terminal, and the fifth, `(1, 3)`, is mostly industrial yards. The land-cover map counts paving as built-up.

The real gaps are spread over the hillside barangays and the edges of the city. The pipeline stage `gapfill` adds 20,891 buildings there:

1. It takes the 31,800 machine-detected footprints (Google and Microsoft) that Overture Maps could not match to an OpenStreetMap building.
2. It keeps a footprint only if Google's separate 2023 building-presence map scores at least 0.2 under it. In a sample of 8,357 mapped buildings of similar size, 91% reach that score.
3. It drops footprints in the sea or on top of a mapped building.
4. It takes the height from the same Google data. That gives 18,399 heights. The other 2,492 are guessed from neighbouring buildings.

Nobody has checked these buildings on the ground, so some will be wrong. The result is `pipeline/work/osm/buildings_ml.gpkg`. It is committed because Overture keeps only its latest releases online. Counts per tile are in `pipeline/reports/building-gaps.json`.

The stage `vegetation-clear` then removes trees that stand in a building, a road or a landmark. It works on the committed tree files and needs no network.

## Screenshots

Taken at 16:30 scene time in `docs/visual-checks/landmarks/`: `city.jpg`, `landmarks-1.jpg`, `landmarks-2.jpg`, `missing-buildings.jpg`.
