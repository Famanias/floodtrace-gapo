# Landmarks and missing buildings

## Landmarks

Every landmark is drawn by our own code in `spike/landmarks`. No 3D models, textures or photos are used. `models.ts` states the source and the guesses for each one, and `kit.ts` holds the shape tools.

`public/data/landmarks.json` holds only map facts: position, turn, outline, and the OpenStreetMap buildings that the model replaces. The pipeline stage `landmarks` writes it. The height map mentioned below is Google Open Buildings 2.5D Temporal, 2023.

| Landmark | Taken from a source | Guessed |
|---|---|---|
| Ulo ng Apo | Position and island size (roundabout in OpenStreetMap); head, headband, hair, earrings, necklace, disc, plinth, warriors, hedge and colors (photos [1](https://commons.wikimedia.org/wiki/File:Head_of_Apo_Monument,_Olongapo_City,_Aug_2025.jpg), [2](https://commons.wikimedia.org/wiki/File:Ulo_ng_Apo.JPG)) | Exact heights (estimated from a photo), direction it looks, the fourth warrior (three are visible) |
| Kalaklan Lighthouse | Position, 15 m white concrete post, shelter, large lantern ([Lighthouse Directory](https://www.ibiblio.org/lighthouse/phlnw.htm)) | Proportions |
| Subic Bay Marina Lighthouse | Outline (OpenStreetMap); 27 m, octagonal (Lighthouse Directory); tiers and colors (distant [photo](https://commons.wikimedia.org/wiki/File:Lighthouse_Marina,_Subic_Bay_-_panoramio.jpg)) | Door, small details |
| Spanish Gate | Outline (OpenStreetMap); archway, guardrooms, gun ports ([marker database](https://www.hmdb.org/m.asp?m=68100)); turrets, broken rear wall, stone, cannon (side [photo](https://commons.wikimedia.org/wiki/File:Side_view_of_Spanish_Gate_1.jpg)) | Heights, arch size, middle of the front, second cannon |
| St. Joseph Parish Church | Outline, aisles, nave, front and two 15 m bell towers (OpenStreetMap) | Doors, windows, colors, spires, crosses |
| St. Columban Church | Fan-shaped outline (OpenStreetMap), height (height map) | Roof form, colors, windows, cross |
| Olongapo City Hall | Outline (OpenStreetMap), heights (height map); gable, columns, balcony, sign, color ([photo](https://commons.wikimedia.org/wiki/File:Olongapo_City_Hall.jpg)) | Sides, back, and which side is the front |
| SM City Olongapo Central | Outline (OpenStreetMap), heights of its parts (height map) | Facades, colors, which part is the car park |
| SM City Olongapo Downtown | Outline, storeys, helipad (OpenStreetMap), heights of its parts (height map) | Facades, colors |
| Harbor Point | Outlines (OpenStreetMap), heights of its parts (height map); entrance stone, sign and canopy ([photo](https://commons.wikimedia.org/wiki/File:Harbor_Point,Subicjf7556.JPG)) | Other facades, skylight, and which entrance the photo shows |
| Subic Bay Exhibition and Convention Center | Outline (OpenStreetMap), two long halls and their heights (height map) | Roof curve, glazing, colors |

The photos were only looked at. None of them is in this repository. No photo was seen for the other six landmarks, so their guessed parts still need a look by someone who knows the city.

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
