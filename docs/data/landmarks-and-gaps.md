# Landmarks and missing buildings

## Landmarks

Every landmark is drawn by our own code in `spike/landmarks`. No 3D models, textures or photos are used, and no photo is in this repository. Each landmark has its own file, which lists what comes from a source (`source`) and what is guessed (`guessed`).

`public/data/landmarks.json` holds only map facts: position, turn, outline, and the plain buildings that the model replaces. The pipeline stage `landmarks` writes it. Outlines come from OpenStreetMap and heights from Google Open Buildings 2.5D Temporal, 2023.

| Landmark | Front matched to | Biggest guesses |
|---|---|---|
| Ulo ng Apo | Photos [1](https://commons.wikimedia.org/wiki/File:Head_of_Apo_Monument,_Olongapo_City,_Aug_2025.jpg), [2](https://commons.wikimedia.org/wiki/File:Ulo_ng_Apo.JPG) | Direction it looks, the two rear warriors |
| Spanish Gate | [Marker database](https://www.hmdb.org/m.asp?m=68100) photos, side [photo](https://commons.wikimedia.org/wiki/File:Side_view_of_Spanish_Gate_1.jpg) | Heights, guardrooms behind the front |
| Kalaklan Lighthouse | [Lighthouse Directory](https://www.ibiblio.org/lighthouse/phlnw.htm) for place and 15 m height, visitor photo on beautyofthephilippines.com | Seaward side, length of the walk |
| Subic Bay Marina Lighthouse | Lighthouse Directory for 27 m, distant [photo](https://commons.wikimedia.org/wiki/File:Lighthouse_Marina,_Subic_Bay_-_panoramio.jpg) | Ground floor, garden |
| Olongapo City Hall | [Photo](https://commons.wikimedia.org/wiki/File:Olongapo_City_Hall.jpg) of the front | Sides, back, roof |
| St. Columban Church | Dark street photo from a blog | Everything below the parapets, colors of the roof |
| Subic Bay Exhibition and Convention Center | Photo of the entrance on juancarlo.ph | Ends of the wings, sides, back |
| Harbor Point | Night [photo](https://commons.wikimedia.org/wiki/File:Harbor_Point,Subicjf7556.JPG) of one entrance, newspaper texts | Which entrance that is, all other facades, roof |
| Hellships Memorial | Marker database text and photos | Exact sizes, planting |
| Hands That Freed the Nation (Inang Laya) | Marker database text and photos | Exact sizes, back of the figure, planting |
| SM City Olongapo Central | Pictures sent by the project owner: a photo of the main entrance, a drone photo of the building site and two design drawings (looked at only, not in this repository) | Sides away from the park, machinery on the roof, shop names, banner |
| SM City Olongapo Downtown | Storeys, helipad, walkway and parking from texts | The whole look |
| St. Joseph Parish Church | Only the outline and heights | The whole style |
| Marikit Park jet | Text only, plus the published size of the aircraft | Direction, markings, platform painting |

SM City Olongapo Downtown, St. Joseph Parish Church and the Marikit Park jet have not been compared with any photo, so they need a look by someone who knows the city. The advertisements and most shop names are invented.

The ground data puts the shoreline on Waterfront Road, so the two seaside monuments carry their own strip of park at a fixed height, level with the road. They are drawn 3 m closer to the sea than their published positions, to stay clear of the road.

### Drawing them

- `surfaces.ts` computes every surface in the shader: stained masonry, plaster, panels, glass with curtains and night lights, granite, paving, leaves, bronze.
- `kit.ts`, `facades.ts` and `props.ts` hold the shapes that the landmarks share.
- City trees and weeds keep out of the land each landmark fills (`landmarkGrounds`), because the models bring their own gardens.
- Power poles and cables keep away from the smaller landmarks (`landmarkClearings`), so that none hangs in front of them.
- All landmarks together take three draw calls. The full version has about 430,000 triangles. The version for phones, `loadLandmarks(sample, false)`, has about 122,000.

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

Taken in the full city, in `docs/visual-checks/landmarks/`: `landmarks-1.jpg` and `landmarks-2.jpg` at 16:30 scene time, `landmarks-night-storm.jpg`, and `missing-buildings.jpg`.
