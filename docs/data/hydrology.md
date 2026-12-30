# How the flood simulation works

The 3D demo plays floods that were calculated ahead of time by `bun run simulate`. No flood is placed by hand. Rain falls on the measured shape of the land, and the water goes where the calculation takes it.

> This is a prototype for learning. It is not a warning tool, and its settings have not been checked by a hydrologist.

## From rain to street water

1. **Rain.** `pipeline/storms.toml` lists six storms with their recorded rain totals. ERA5 weather model data gives the hour-by-hour pattern, which the pipeline scales so that each recorded period adds up to its total.
2. **Hills.** Rain on the hills becomes runoff with the SCS curve-number method, `R = (P − Ia)² / (P − Ia + S)` with `S = 25400 / CN − 254`. Two storage tanks in a row delay it, and larger rivers respond more slowly. Storms in the monsoon start on wet ground.
3. **City.** Below 25 m, water moves between 30 m squares every few seconds. The method is the local inertial form of the shallow water equations (Bates and others, 2010), with rivers narrower than a square handled as channels inside it (Neal and others, 2012). The code is in `src/hydrology/overland.ts` and `src/hydrology/cityFlood.ts`.
4. **Drains and sea.** Street drains remove up to 15 mm an hour. The canal between the city and the Freeport is open to the bay. The tide, calculated from its known cycles, sets the water level at the coast and holds the rivers back when it is high.

Satellite heights leave closed pits on the hillsides that would hold ponds which do not exist. Pits with a rim above 6 m and no built-up land in them are filled to that rim before a run. Every low cell has a path to a river or the sea through the sides of its cells, and ground that drains off the edge of the map is left out. A run stops with an error if it holds more than 15 m of water on land.

Each run checks that no water is created or lost. The river part of the calculation is tested against Manning's formula for steady flow, and halving the time step changes the September 2013 peak by 2 buildings out of about 7,500.

| Setting | Value | Where it comes from |
|---|---:|---|
| Dry-weather flow | 0.022 m³/s per km² | Assumed: 2 m³/s for the whole Kalaklan basin |
| Wet-season flow at the start | 0.1 m³/s per km² | Assumed |
| Response time of the Kalaklan basin | 3 h, less for smaller rivers | Assumed |
| River depth at the city | 3 m | DPWH dredged the Kalaklan to about this depth |
| River width | 3.7 × √(basin area in km²) m, wider where land cover shows open water | Estimated |
| Roughness | 0.07 on land, 0.035 in rivers | Usual textbook values |
| Street drains | 15 mm an hour | Assumed |

River depth and wet-season flow were settled after a first comparison with the August 2026 bridge readings, so those two storms are not an independent test. Typhoon Pedring is.

## Comparison with what was reported

### Bridge levels

The city reads its rivers on a scale where 4.0 m means the river is spilling. News reports quote some of those readings.

| Time | Bridge | Reported | Model | Difference |
|---|---|---:|---:|---:|
| 17 Aug 2026, 05:30 | Del Rosario | 1.8 m | 1.7 m | −0.1 |
| | Sta. Rita | 1.7 m | 1.3 m | −0.4 |
| | Kalaklan | 2.3 m | 1.3 m | −1.0 |
| 17 Aug 2026, 13:00 | Del Rosario | 3.2 m | 3.0 m | −0.2 |
| | Sta. Rita | 3.0 m | 2.3 m | −0.7 |
| | Kalaklan | 3.1 m | 2.3 m | −0.8 |
| 17 Aug 2026, 17:00 | Del Rosario | 4.0 m | 4.7 m | +0.7 |
| | Sta. Rita | 4.0 m | 3.9 m | −0.1 |
| | Kalaklan | 4.0 m | 3.5 m | −0.5 |
| 28 Aug 2026, 09:30 | Del Rosario | 2.9 m | 2.7 m | −0.2 |
| | Sta. Rita | 3.2 m | 2.1 m | −1.1 |
| | Kalaklan | 2.7 m | 2.0 m | −0.7 |
| 28 Aug 2026, 18:30 | Del Rosario | 4.0 m | 4.7 m | +0.7 |
| | Sta. Rita | 4.0 m | 3.9 m | −0.1 |
| | Kalaklan | 3.3 m | 3.6 m | +0.3 |

The model has the right order of events and is close when the rivers spill. It runs low at Sta. Rita and Kalaklan while they are still rising.

### Which barangays flood

- **Santa Rita has by far the most buildings in water in every storm**, in line with the reports. In the larger storms 57 to 65 % of its mapped buildings stand in at least 30 cm of water.
- **September 2013.** Reports say 16 of 17 barangays flooded, all except New Cabalan. The model floods 14 and leaves New Cabalan dry apart from 4 buildings. It misses Asinan and Pag-asa.
- **Typhoon Pedring, September 2011.** This storm was not used to choose any setting. The city plan names seven flooded barangays: Banicain, East Bajac-bajac, New Kalalake, Kalaklan, Mabayuan, New Ilalim and Santa Rita. The model reaches five of them clearly, with only 36 buildings in water in Kalaklan and 3 in Banicain. It also floods places the plan does not name, above all West Bajac-bajac, Old Cabalan and East Tapinac.

### How deep it gets

Depths are at mapped buildings that stand in at least 30 cm of water, at their deepest moment.

| Storm | Place | Reported | Model |
|---|---|---|---|
| September 2013 | Santa Rita | More than 10 feet (3 m) in places | Half above 1.1 m, deepest 4.5 m |
| September 2013 | Public market, East Bajac-bajac | More than 5 feet (1.5 m) | Deepest 1.2 m in the barangay |
| 28 August 2026 | Santa Rita | Waist-deep, and neck-deep in one home | Half above 0.7 m, deepest 4.0 m |

## Known gaps

- **Asinan and Pag-asa stay dry in the model.** Both are reported to flood, Pag-asa also at high tide. The land heights come from satellites that partly see rooftops, so low streets between buildings may be recorded too high. Blocked drains are not modelled either.
- **The timing inside each storm is an estimate.** Only totals were recorded. The 23 July 2024 evening flood in the Carina run comes from that estimated pattern, and no report we found confirms it.
- **17 August 2026 has no recorded total.** It uses weather model rain, scaled by how much that data missed in the other August 2026 storms.
- **September 2013 has one extra assumption.** Most of the first day's rain is placed after midnight, because witnesses saw the water rise at about 02:00.
- **The same rain falls everywhere.** Real cloudbursts are patchy.
- **River widths and depths are estimates**, and flood walls, pumping stations and culverts are not included.
- **Old Cabalan includes the Freeport.** The official boundary data puts the Subic Bay Freeport in Old Cabalan, so most of its buildings in water are Freeport warehouses.
- "Buildings in water" counts mapped buildings whose 30 m square has at least 30 cm of water. It is not a count of damaged homes.

## The older stage calculation

`src/hydrology/replay.ts` still holds the first, simpler method: one water level for each river, spread over the land by height above the nearest drainage (HAND), with `h_eff = h_b + w·max(0, η − 0.6)` for the tide. The tests use it, and the planned main app may. The 3D demo does not.

Two faults in it are fixed. Every river used to have the same 2 m³/s dry-weather flow, which kept two small rivers near Monitor level without rain. The outlets of those rivers were also placed too far upstream, which made the Matain basin 3 km² instead of 31 km². Its rating curves are scaled so that the July 2024 storm peaks at 3.8 m on the largest river and 3.0 m on the others. Those two targets are placeholders, not measurements.

## Running it again

```sh
uv run --project pipeline python -m floodtrace_pipeline storms   # rebuild the storm files from storms.toml
bun run simulate                                                 # all storms, one to two minutes each
bun run simulate monsoon-2013                                    # one storm
```

Results go to `public/data/flood`: `cells.bin` lists the 30 m squares, and each storm has a `.json` with its rain, levels and counts and a `.bin` with the water depth every half hour.
