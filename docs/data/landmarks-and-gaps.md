# Landmarks and missing buildings

## Landmarks

Every landmark is drawn by our own code in `src/city/landmarks`. No 3D models, textures or photos are used, and no photo is in this repository. Each landmark has its own file, which lists what comes from a source (`source`) and what is guessed (`guessed`).

`public/data/landmarks.json` holds only map facts: position, turn, outline, and the plain buildings that the model replaces. The pipeline stage `landmarks` writes it. Outlines come from OpenStreetMap and heights from Google Open Buildings 2.5D Temporal, 2023.

| Landmark | Front matched to | Biggest guesses |
|---|---|---|
| Ulo ng Apo | Photos [1](https://commons.wikimedia.org/wiki/File:Head_of_Apo_Monument,_Olongapo_City,_Aug_2025.jpg), [2](https://commons.wikimedia.org/wiki/File:Ulo_ng_Apo.JPG) | Direction it looks, the two rear warriors |
| Spanish Gate | [Marker database](https://www.hmdb.org/m.asp?m=68100) photos, side [photo](https://commons.wikimedia.org/wiki/File:Side_view_of_Spanish_Gate_1.jpg) | Heights, guardrooms behind the front |
| Kalaklan Lighthouse and its rock | [Lighthouse Directory](https://www.ibiblio.org/lighthouse/phlnw.htm) for place and 15 m height, three photos from the project's owner for the tower, rock, walkway and breakwater | Height of the rock, walkway up to the hill, length of the breakwater, all stones and plants |
| Subic Bay Marina Lighthouse | Lighthouse Directory for 27 m, distant [photo](https://commons.wikimedia.org/wiki/File:Lighthouse_Marina,_Subic_Bay_-_panoramio.jpg). It stands 6.6 m farther from the hotel than on the map, after an aerial photo from the project's owner | Ground floor, garden |
| Olongapo City Hall | [Photo](https://commons.wikimedia.org/wiki/File:Olongapo_City_Hall.jpg) of the front | Sides, back, roof |
| St. Columban Church | Dark street photo from a blog | Everything below the parapets, colors of the roof |
| Subic Bay Exhibition and Convention Center | Photo of the entrance on juancarlo.ph | Ends of the wings, sides, back |
| Harbor Point | Night [photo](https://commons.wikimedia.org/wiki/File:Harbor_Point,Subicjf7556.JPG) of one entrance, newspaper texts | Which entrance that is, all other facades, roof |
| Hellships Memorial | Marker database text and photos | Exact sizes, planting |
| Hands That Freed the Nation (Inang Laya) | Marker database text and photos | Exact sizes, back of the figure, planting |
| SM City Olongapo Central | Pictures sent by the project owner: a photo of the main entrance, a drone photo of the building site and two design drawings (looked at only, not in this repository) | Sides away from the park, machinery on the roof, shop names, banner |
| SM City Olongapo Downtown | Storeys, helipad, walkway and parking from texts | The whole look, the river walk on the south side |
| St. Joseph Parish Church | Only the outline and heights | The whole style |
| Marikit Park jet | Photo from the project owner (2024), plus the published size of the aircraft | Exact spot, height of the pillars |
| Marikit Park | Photos from the project owner (2015 to 2024): gate, mural, train, covered seats | Where each thing stands in the park, the paths, the fountain, the scenes on the mural |
| Gordon College | Two photos from the project owner: the track and the college | Sides and backs of the buildings, the schools around the oval |
| Marina hotel and old pier | Two photos from the project owner | Back of the hotel, depth of the pier, the boats |
| Olongapo City Public Market | Two street photos from the project owner (April 2024) | Sizes, sides, back, the roofs behind the first one |
| Rizal Triangle Park | One blog photo of the top of the stone; the outline of the court is mapped | Statue, inside and colors of the court, paths, playground, name wall |

SM City Olongapo Downtown, St. Joseph Parish Church and most of Rizal Triangle Park have not been compared with any photo, so they need a look by someone who knows the city. The advertisements and most shop names are invented. The owner's photos were looked at only and are not in this repository. Pag-asa Public Market is not drawn yet.

The ground data puts the shoreline on Waterfront Road, so the two seaside monuments carry their own strip of park at a fixed height, level with the road. They are drawn 3 m closer to the sea than their published positions, to stay clear of the road.

### Drawing them

- `surfaces.ts` computes every surface in the shader: stained masonry, plaster, panels, glass with curtains and night lights, granite, paving, leaves, bronze.
- `kit.ts`, `facades.ts` and `props.ts` hold the shapes that the landmarks share.
- City trees and weeds keep out of the land each landmark fills (`landmarkGrounds`), because the models bring their own gardens.
- Power poles and cables keep away from the smaller landmarks (`landmarkClearings`), so that none hangs in front of them.
- Roads end where the old pier at the marina begins (`endAtQuays` in `roadNetwork.ts`), and no parked or moving vehicle is placed there (`nearQuay`).
- All landmarks together take three draw calls. The full version has about 675,000 triangles. The version for phones, `loadLandmarks(sample, false)`, has about 171,000. A test keeps them under 690,000 and 175,000.

## Missing buildings

`pipeline/reports/osm-coverage.json` lists five 1 km tiles with built-up land but few buildings. They are not missing buildings. Four are mostly the Subic Bay airport, the container terminal and the grain terminal, and the fifth, `(1, 3)`, is mostly industrial yards. The land-cover map counts paving as built-up.

The real gaps are spread over the hillside barangays and the edges of the city. The pipeline stage `gapfill` adds 20,891 buildings there:

1. It takes the 31,800 machine-detected footprints (Google and Microsoft) that Overture Maps could not match to an OpenStreetMap building.
2. It keeps a footprint only if Google's separate 2023 building-presence map scores at least 0.2 under it. In a sample of 8,357 mapped buildings of similar size, 91% reach that score.
3. It drops footprints in the sea or on top of a mapped building.
4. It takes the height from the same Google data. That gives 18,399 heights. The other 2,492 are guessed from neighbouring buildings.

Nobody has checked these buildings on the ground, so some will be wrong. The result is `pipeline/work/osm/buildings_ml.gpkg`. It is committed because Overture keeps only its latest releases online. Counts per tile are in `pipeline/reports/building-gaps.json`.

The stage `vegetation-clear` then removes trees that stand in a building, a road or a landmark. It works on the committed tree files and needs no network.

## Buildings on roads and in rivers

Footprints, roads and rivers were drawn by different people from different pictures, and most road and river widths are estimates. So some buildings overlapped a road or a river. The stage `placement` corrects them by fixed rules, after the roads and rivers are final:

1. Real cases stay: roofs over a road, gates and halls that a road runs through, buildings on piers, and buildings mapped inside mapped water.
2. Other buildings move by the shortest way that frees them, at most 2.5 m, without touching a neighbour.
3. Where there is no room, the part in the way is cut off along a straight line, at most a quarter of the footprint. A mapped building that is still stuck after that may lose up to half.
4. A machine-detected footprint is removed if it stands mostly on a road, in the water or in another building. A mapped building is removed only if it is mapped twice, if it lies inside or mostly inside another building, if it floats in the open sea, or if it is the outline of a compound whose buildings are mapped as well.
5. Where a road comes out on the other side of a building of up to 1,000 m², the building is drawn as an open roof.
6. Houses keep off the garden and paving of the smaller landmarks. One hall in the sea beside the Wawandue Fish Dock stands on a quay that is a guess.

Large buildings on steep ground are not changed in the data. The app draws them in steps down the hill (`src/city/buildingTerraces.ts`), because the ground heights are too coarse to show the real terraces.

Some 37 houses used to lie more than 1 m below the low water of a stream beside them, because the 30 m elevation model puts dips in narrow valley floors. The `ground` stage now keeps every stream below its lower bank and fills the dips that are left, by at most 2.5 m. Hillsides stay as measured. Six halls on posts over the old base's canal are the only buildings still below the water beside them, and a test checks that.

The corrected positions are estimates, not a survey. `pipeline/reports/placement.json` lists every building that was changed, kept on purpose or left in conflict. The mapped files are not changed: the corrections are in `pipeline/work/osm/placement.gpkg`.

The machine-detected footprints were compared with Google's building-presence map to see if they are shifted. They do lie up to 10 m off the mapped buildings, but the direction differs between parts of the city, and moving them that way would put more of them on roads and on their neighbours. So they get no general shift.

## Screenshots

Taken in the full city, in `docs/visual-checks/landmarks/`: `landmarks-1.jpg` and `landmarks-2.jpg` at 16:30 scene time, `landmarks-night-storm.jpg`, and `missing-buildings.jpg`.
