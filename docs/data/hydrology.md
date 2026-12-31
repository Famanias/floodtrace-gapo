# How the flood simulation works

The 3D demo plays floods that were calculated ahead of time by `bun run simulate`. No flood is placed by hand. Rain falls on the measured shape of the land, and the water goes where the calculation takes it.

> This is a prototype for learning. It is not a warning tool, and its settings have not been checked by a hydrologist.

## From rain to street water

1. **Rain.** `pipeline/storms.toml` lists six storms and two rain presets with their recorded rain totals. ERA5 weather model data gives the hour-by-hour pattern, which the pipeline scales so that each recorded period adds up to its total. `era5_late_hours` moves that pattern earlier where the bridges show that the rain came sooner.
2. **Hills.** Rain on the hills becomes runoff with the SCS curve-number method, `R = (P − Ia)² / (P − Ia + S)` with `S = 25400 / CN − 254`. Just under half of it passes two storage tanks in a row and reaches the rivers within hours, sooner in small rivers than in large ones. The rest seeps out of a third, much larger tank over days. Storms in the monsoon start on wet ground, and most runs begin with a day or more of earlier rain that is not shown.
3. **City.** Below 25 m, water moves between 30 m squares every few seconds. The method is the local inertial form of the shallow water equations (Bates and others, 2010), with rivers narrower than a square handled as channels inside it (Neal and others, 2012). The code is in `src/hydrology/overland.ts` and `src/hydrology/cityFlood.ts`.
4. **Drains and sea.** Street drains remove up to 15 mm an hour. The canal between the city and the Freeport is open to the bay. The tide, calculated from its known cycles, sets the water level at the coast and holds the rivers back when it is high.

Satellite heights leave closed pits on the hillsides that would hold ponds which do not exist. Pits with a rim above 6 m and no built-up land in them are filled to that rim before a run. Every low cell has a path to a river or the sea through the sides of its cells, and ground that drains off the edge of the map is left out. A run stops with an error if it holds more than 15 m of water on land.

Each run checks that no water is created or lost. The river part of the calculation is tested against Manning's formula for steady flow, and halving the time step left the September 2013 peak unchanged.

| Setting | Value | Where it comes from |
|---|---:|---|
| Dry-weather flow | 0.022 m³/s per km² | Assumed: 2 m³/s for the whole Kalaklan basin |
| Wet-season flow between rains | 0.3 m³/s per km² | Fitted to August 2026 |
| Response time of the Kalaklan basin | 2 h, less for smaller rivers | Fitted to August 2026 |
| Runoff that seeps out slowly | 55 %, over about 48 h | Fitted to August 2026 |
| River depth at the city | 3 m | DPWH dredged the Kalaklan to about this depth |
| River width | 36 × (basin area in km² ÷ 70)^0.6 m, wider where land cover shows open water | The mapped Santa Rita is 36 m wide (middle value), and the city's desilting plan implies 14 m for the Mabayuan |
| River slope | Averaged over about 1 km on rivers that drain 40 km² or more, and less on small streams, which also stay at most 0.5 m above the slope of the ground beside them | Shorter averages follow rooftops in the satellite heights |
| Roughness | 0.07 on land, 0.03 in rivers | Usual textbook values, the river one for dug and partly walled channels |
| Street drains | 15 mm an hour | Assumed |

The fitted settings were chosen with the readings of 28 and 29 August 2026. The rain of 17 August is an estimate that also suits that day's readings, so neither storm is an independent test. The model still has to prove itself on the next flood with recorded rain.

All storms run through the rivers as they are now. The Kalaklan was dredged in 2021 and walls were added from 2022 to 2025, so the floods of 2011 and 2013 come out smaller here than they were.

## Comparison with what was reported

### Bridge levels

The city reads its rivers on a scale where 4.0 m means the river is spilling. The readings come from the Olongapo disaster office (DRRMO), directly or through news reports.

| Time | Bridge | Reported | Model | Difference |
|---|---|---:|---:|---:|
| 17 Aug 2026, 05:30 | Del Rosario | 1.8 m | 2.2 m | +0.4 |
|  | Sta. Rita | 1.7 m | 1.9 m | +0.2 |
|  | Kalaklan | 2.3 m | 1.8 m | −0.5 |
| 17 Aug 2026, 13:00 | Del Rosario | 3.2 m | 2.9 m | −0.3 |
|  | Sta. Rita | 3.0 m | 2.6 m | −0.4 |
|  | Kalaklan | 3.1 m | 2.5 m | −0.6 |
| 17 Aug 2026, 16:45 | Del Rosario | 4.0 m | 4.2 m | +0.2 |
|  | Sta. Rita | 4.0 m | 3.8 m | −0.2 |
|  | Kalaklan | 4.0 m | 3.5 m | −0.5 |
| 28 Aug 2026, 09:40 | Del Rosario | 2.9 m | 2.7 m | −0.2 |
|  | Sta. Rita | 3.2 m | 2.3 m | −0.9 |
|  | Kalaklan | 2.7 m | 2.2 m | −0.5 |
| 28 Aug 2026, 13:20 | Del Rosario | 3.2 m | 3.7 m | +0.5 |
|  | Sta. Rita | 3.5 m | 3.3 m | −0.2 |
|  | Kalaklan | 2.7 m | 3.0 m | +0.3 |
| 28 Aug 2026, 16:35 | Del Rosario | 3.1 m | 3.7 m | +0.6 |
|  | Sta. Rita | 3.3 m | 3.3 m | 0.0 |
|  | Kalaklan | 2.9 m | 3.1 m | +0.2 |
| 28 Aug 2026, 18:30 | Del Rosario | 4.0 m | 4.3 m | +0.3 |
|  | Sta. Rita | 4.0 m | 3.8 m | −0.2 |
|  | Kalaklan | 3.3 m | 3.5 m | +0.2 |
| 29 Aug 2026, 01:00 | Del Rosario | 3.0 m | 4.2 m | +1.2 |
|  | Sta. Rita | 3.2 m | 3.7 m | +0.5 |
|  | Kalaklan | 2.8 m | 3.5 m | +0.7 |
| 29 Aug 2026, 06:00 | Del Rosario | 3.2 m | 3.5 m | +0.3 |
|  | Sta. Rita | 3.5 m | 3.2 m | −0.3 |
|  | Kalaklan | 2.9 m | 3.0 m | +0.1 |

On 28 and 29 August the model is 0.40 m off on average, and 13 of 18 readings are within 0.5 m. Before the rivers were corrected it was 1.04 m off, with 5 of 18 within 0.5 m, and it kept all three rivers above spilling level through the night. On 17 August it is 0.38 m off on average.

The largest error left is at 01:00 on 29 August, when the model is 0.5 to 1.2 m too high. The rivers had already fallen, but the estimated hourly rain has not eased yet. Hourly rain from the city's Kalaklan station would show whether the rain or the rivers are at fault. `src/hydrology/august2026.integration.test.ts` fails if a change makes these comparisons worse.

### Quick presets

A preset uses rain that was measured in the city, without the date or history of one storm. The app counts its days instead of naming a date.

| Preset | Rain | Highest at the bridges | Most buildings in water |
|---|---|---|---:|
| Light rain | 47 mm in a day, measured on 26 August 2026. The spread over the day is assumed, at most 4.5 mm an hour | 2.2 m at Del Rosario, so no river spills | 20 |
| Heavy monsoon rain | 311.5 and 258 mm, measured on 28 and 29 August 2026 | 4.8, 4.4 and 4.2 m, so all three spill | 1,614 |

The heavy preset floods less than the 28 August run because it leaves out the 118 mm that fell the day before. Its wind and tide are those of 28 and 29 August. Light rain uses those of 30 August.

### Moving typhoons

`src/hydrology/typhoon.ts` works out the weather that a passing typhoon brings to the city, and `typhoonStorm.ts` turns a track and a few settings into the hourly rain and sea level that the flood model reads. The app uses it for three presets and for typhoons that people set themselves.

| Part | How it is worked out |
|---|---|
| Wind | Holland's wind shape (2008, 2010) around the centre, stronger on the right of the track, and turned towards the centre by 20° over the sea and 40° over land |
| Wind in the city | Wind that comes over the hills is cut to 70 %. The published value is 80 %. The lower one fits Rosing and Glenda better |
| Gusts | 1.38 times the average for sea wind and 1.52 for land wind (WMO, 2010) |
| Pressure at the centre | Read from the wind speed, as in the Japan Meteorological Agency's best tracks |
| Rain of the storm | R-CLIPER (Tuleya and others, 2007), more where wind climbs the hills and less where it comes down (Lonfat and others, 2007) |
| Rain of the monsoon | Grows with the wind from the sea, up to 30 km/h. "Strong" is fitted to August 2026, Carina and Pedring |
| The eye | Inside about two thirds of the distance to the strongest wind, a storm near typhoon strength has no rain and an open sky. Weaker storms have no clear eye |
| Over Luzon | The wind near the centre falls by 2.7 % an hour towards 43 km/h, fitted to the four storms below |
| Sea level | The tide, 1 cm for each hPa of low pressure, and the wind pushing water into the bay. Waves are left out |

Four storms with a known track were compared with [PAGASA's records for Cubi Point](https://pubfiles.pagasa.dost.gov.ph/pagasaweb/files/cad/CLIMATOLOGICAL%20EXTREMES%20(as%20of%202024)/Cubi%20Pt.pdf). The records don't give the size of a storm, so all four use 35 km from the centre to the strongest wind.

| Storm | Strongest gust, measured | Model | Lowest pressure, measured | Model | Rain in a day, measured | Model |
|---|---|---|---|---|---|---|
| Rosing, November 1995 | 144 km/h, east-northeast | 142 km/h, east-northeast | 983 hPa | 984 hPa | at most 121 mm | 73 mm |
| Glenda, July 2014 | 104 km/h, east-northeast | 118 km/h, east | 987 hPa | 988 hPa | 90 mm | 136 mm |
| Santi, October 2013 | at most 108 km/h | 106 km/h | 992 hPa | 997 hPa | at most 176 mm | 167 mm |
| Pedring, September 2011 | 122 km/h, west-southwest | 100 km/h, west-southwest | not a record | 1005 hPa | 401 mm | 462 mm |

"At most" means that another storm holds the record for that month. The two fitted values, the wind over land and the monsoon rain, come from some of these same storms, so this is not a fully independent test.

| Preset | Track and strength | Wettest day | Strongest gust | Most buildings in water |
|---|---|---|---|---:|
| Tropical storm | 80 km/h, passing 187 km to the north | 140 mm | 64 km/h | 219 |
| Typhoon | 155 km/h, passing 44 km to the south | 79 mm | 121 km/h | 99 |
| Super typhoon | 215 km/h at sea and 143 km/h when it reaches the city | 258 mm | 194 km/h | 1,444 |

The typhoon floods less than two days of heavy monsoon rain, because its wind comes over the hills from the land. That fits Glenda. The super typhoon has no counterpart in the city's records. Rain comes in made-up bands every six hours. Storm surge is a rough estimate, since no measured surge was found for the city, and the depth of the sea off the bay is a guess. The track starts at the edge of the Philippine area, but the flood is only calculated from 36 hours before the closest moment to 24 hours after it.

### Rain set by hand

"Set your own rain" runs the same model as the saved storms, inside the browser (`src/hydrology/customStorm.ts`). Nothing is uploaded or saved, and the result is gone when the page closes.

| Setting | Range | What it does |
|---|---|---|
| Rain in total | 10 to 800 mm, with no hour above 150 mm | Heaviest in the middle of the chosen hours, and the same everywhere in the city |
| Falls over | 1 to 48 hours | Another 12 dry hours follow, so that the rivers can be seen falling |
| Ground before the rain | Dry, wet or soaked | Soaked means that 100 mm fell over the day before |
| Sea level | Normal, 0.5 m or 2.5 m higher | Added to the tide of 28 August 2026 for the whole storm |

The same 300 mm in 24 hours gives:

| Ground and sea | Highest at Del Rosario, Sta. Rita and Kalaklan | Most buildings in water |
|---|---|---:|
| Dry ground | 3.6, 3.3 and 3.1 m | 455 |
| Wet ground | 4.0, 3.6 and 3.4 m | 536 |
| Soaked ground | 4.2, 3.7 and 3.5 m | 622 |
| Wet ground, sea 0.5 m higher | 4.0, 3.6 and 3.4 m | 536 |
| Wet ground, sea 2.5 m higher | 4.0, 3.6 and 3.8 m | 844 |

Short, violent rain is the least certain part. 100 mm in 3 hours raises the rivers as high as 300 mm in a day, and no bridge reading from such a burst was found to check that against. In the severe surge the sea stands high from the first hour to the last, while a real surge lasts a few hours.

### Quick estimate and chances

The full calculation takes a minute or more. While people set up a storm, the app shows an estimate from a small model (`src/hydrology/estimate.ts`) that learned from the full calculation, so it also copies its mistakes.

1. `scripts/practice.ts` makes up storms like those in the app's forms and calculates the worst hours of each. A storm takes about half a minute.
2. Each storm is described by nine numbers, such as the highest river flow, the wettest hour, the water that the street drains leave behind, and the sea level when the rivers peak.
3. `scripts/train-estimate.ts` fits a kernel ridge regression and saves it as `public/data/flood/estimate.json`. It holds back one storm in four to check the result.

The model learned from 120 storms, kept in `pipeline/data/practice-storms.jsonl`. Trained on 90 of them and asked about the other 30:

| Question | Answer against the full calculation |
|---|---|
| Highest level at Del Rosario, Sta. Rita and Kalaklan | 0.04, 0.03 and 0.10 m off on average, and at most 0.42, 0.26 and 0.66 m |
| Does a bridge spill? | Right in 89 of 90 cases |
| Does a barangay flood? | Right in 98 % of 510 cases |
| Buildings in water, whole city | 126 off on average, where the average flood has 2,144 |

This shows how well it copies the full calculation, not how well either matches a real flood.

The chances come from 60 slightly different versions of the storm. A typical version has 15 % more or less rain for rain set by hand. For a typhoon it is 35 %, with a track 40 km off, both north or south and east or west. The model's own typical error is added too. These spreads are assumptions. "3 in 10" means that the barangay floods in 3 of 10 versions **in this simulation**, not that it has that chance in reality. A barangay counts as flooded when at least 2 % of its buildings, and at least 15, stand in 30 cm of water.

### The next days

"Next days" in the app reads the ECMWF ensemble forecast (`ecmwf_ifs025_ensemble`, 51 runs) from [Open-Meteo.com](https://open-meteo.com/en/docs/ensemble-api) when someone opens it. Nothing is stored or sent apart from the coordinates of the river basin. The code is in `src/hydrology/forecast.ts`.

- **One line for each day.** Every run goes through the quick estimate for each of the next five days, together with the rain that came before that day. A chance is the share of the runs that flood. The ranges leave out the lowest and highest tenth.
- **The ground** counts as wet when more than 53 mm fell in the five days before, the usual limit for soaked ground in the curve number method.
- **The 3D flood** is the full calculation of one run: the middle one, or one that 1 in 10 runs goes over. It covers the two days around that run's highest river.
- **The sea** follows the normal tide, without storm surge.

**The rain is raised 2.4 times**, unless someone picks "As forecast". The forecast sees the area in squares of about 25 km, and in both recent floods with daily totals it had less than half of the measured rain. These are ECMWF forecasts for the day itself, from Open-Meteo's archive:

| Flood | Forecast | Measured | Measured ÷ forecast |
|---|---|---|---|
| 19 to 24 July 2024 (Carina) | 279 mm | 593 mm | 2.1 |
| 24 to 29 August 2026 | 359 mm | 927 mm | 2.6 |

Put through the quick estimate, the raw forecast for 28 August 2026 gives 3.7 m at Del Rosario and no spill. Raised, it gives 5.2 m and a spill at all three bridges. The disaster office reported 4.0 m and a spill at two of them that evening, so the raised rain catches this flood but overdoes it.

Two floods are few, and the factor was set on them, so this is not an independent test. Both were picked because they were severe, which makes the factor too high for an ordinary rainy day. The live view uses the ensemble and looks further ahead than this comparison, so its misses can be different.

### Fallen trees, blackouts and landslides

`src/hydrology/damage.ts` estimates what a storm breaks besides the flood. Every curve comes from published tables, not from records of Olongapo, because we found none that count fallen trees or homes without power here.

- **Trees.** The share that falls depends on the strongest gust. The curve follows the 20, 50 and 80 % steps of [Canada's Enhanced Fujita table for trees](https://www.canada.ca/en/environment-climate-change/services/seasonal-weather-hazards/publications/enhanced-fujita-scale-damage-indicators/chapter-27.html): 150, 190 and 235 km/h. That table asks for lower winds on soaked ground, so 12 % less wind is enough after 100 mm of rain in a day. Bananas fall much sooner, as in [PAGASA's description of its wind signals](https://bagong.pagasa.dost.gov.ph/learning-tools/tropical-cyclone-wind-signal), and [palms hold on longer](https://edis.ifas.ufl.edu/publication/FR173). How much sooner and longer is our guess. The trees left standing turn browner, and so do the forests on the hills, whose single trees are too many to lay down. That colour only illustrates the share.
- **Power.** PAGASA expects some broken lines at signal 2, blackouts in many areas at signal 3 and nearly everywhere at signal 4. The curve puts 5 % of the city in the dark at gusts of 87 km/h, 44 % at 125 and 83 % at 165. A 240 m block also goes dark while a quarter of its buildings stand in at least 30 cm of water, because [power companies switch off flooded areas](https://alpha.pna.gov.ph/articles/1229696). It gets its power back when the water falls. In the September 2013 run the flood alone darkens 17 % of the city for a while.
- **Landslides.** They become possible when the rain of the last 1 to 11 days passes the line found for [Baguio](https://ideas.repec.org/a/spr/nathaz/v90y2018i2d10.1007_s11069-017-3081-2.html): an average of 6.46 × hours<sup>-0.28</sup> mm an hour. That is 64 mm in one day or 140 mm in three. The city then shows orange stripes on slopes of 25° or more with a building beside them. About 2,900 of the city's 34,600 mapped buildings stand on or beside such slopes.

| Storm | Strongest gust | Trees down | Power lost to the wind | Landslides |
|---|---|---|---|---|
| Light rain | 35 km/h | none | none | not possible |
| Tropical storm preset | 64 km/h | none | 0 % | possible from hour 27 |
| Typhoon preset | 121 km/h | 5 % | 39 % | possible from hour 39 |
| Super typhoon preset | 192 km/h | 52 % | 94 % | possible from hour 38 |
| Typhoon Pedring, September 2011 | 122 km/h, measured | 12 % | 40 % | possible from hour 10 |
| 17 and 28 August 2026 | 32 to 34 km/h | none | none | possible from the start |

What real storms say about it:

- **Landslides.** A [retaining wall fell](https://www.gmanetwork.com/news/topstories/regions/998873/retaining-wall-falls-in-olongapo-city-amid-habagat-rains/story/) at the edge of Old and New Cabalan around 11:00 on 17 August 2026. By then the rain stood at 2.0 times the line. [Soil came down](https://newsinfo.inquirer.net/2294637/olongapo-continues-to-battle-flooding-erosion-amid-heavy-rains) in Kalaklan around 13:30 on 28 August, at 2.4 times the line, and on Napalan Street in Mabayuan that same day. Marked slopes come within 15 m of Napalan Street, and within 30 m of a third of the highway in Kalaklan. The reports do not give the exact spots, so this cannot be checked more closely. The model said "possible" from the evening before in both storms, so it tells risky days from safe ones, not the hour.
- **Trees and power.** In Typhoon Glenda, in July 2014, [16 people in the city were hurt](https://www.gmanetwork.com/news/topstories/regions/370580/typhoon-glenda-kills-1-injures-7-in-zambales/story/), mostly by falling trees, and the city's [main power line failed](https://www.philstar.com/headlines/2014/07/17/1347269/look-projected-power-situation-areas-hit-glenda). Neither report gives a share to check against, so these two curves are untested here.

Limits:

- Which tree or block goes first is made up. Only the share comes from the curves.
- Storms replayed from weather model data have winds that are too weak. Only Pedring has a measured gust, 122 km/h at Cubi Point, and its other hours are scaled to it. For the rest a gust counts as 1.5 times the hourly average.
- Nothing is repaired during a storm, and one failed main line could darken the whole city at far less wind.
- A striped slope is a place to be careful, not a prediction. Slopes are measured over 60 m, so a short steep cut or a single wall does not show, and other slopes can slide too.

### With no rain

A run without rain in the wet season is part of the tests. The Mabayuan then runs 0.3 m deep in a bed of 1.9 m, and 3 buildings stand in at least 30 cm of water. Between rains, water from the hillsides goes straight into the streams. Poured onto the 30 m ground, it used to pond around 112 buildings.

### Which barangays flood

- **Santa Rita has by far the most buildings in water in every storm**, in line with the reports. In September 2013 39 % of its mapped buildings stand in at least 30 cm of water. On 28 August 2026 it is 19 %, and 38 % stand in at least 10 cm. People there describe most of the barangay as flooded, so the model may now be too dry in its streets even though the river levels fit.
- **September 2013.** Reports say 16 of 17 barangays flooded, all except New Cabalan. The model floods 13 of them clearly and leaves New Cabalan dry apart from 2 buildings. It misses Asinan and Pag-asa, and has only 3 buildings in water in Banicain.
- **Typhoon Pedring, September 2011.** This storm was not used to choose any setting. The city plan names seven flooded barangays: Banicain, East Bajac-bajac, New Kalalake, Kalaklan, Mabayuan, New Ilalim and Santa Rita. The model reaches three of them clearly. It has only 22 buildings in water in Kalaklan, 17 in Mabayuan, 5 in New Ilalim and 3 in Banicain, partly because it runs the storm through today's deeper rivers. It also floods places the plan does not name, above all East Tapinac and Old Cabalan.

### How deep it gets

Depths are at mapped buildings that stand in at least 30 cm of water, at their deepest moment.

| Storm | Place | Reported | Model |
|---|---|---|---|
| September 2013 | Santa Rita | More than 10 feet (3 m) in places | Half above 0.6 m, deepest 3.6 m |
| September 2013 | Public market, East Bajac-bajac | More than 5 feet (1.5 m) | Deepest 1.1 m in the barangay |
| 28 August 2026 | Santa Rita | Waist-deep, and neck-deep in one home | Half above 0.5 m, deepest 3.1 m |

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
