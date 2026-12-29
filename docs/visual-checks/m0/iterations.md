# M0 visual tuning iterations

Each round was captured with `npm.cmd run visual:capture -- --page spike --out docs/visual-checks/m0` and compared with `npm.cmd run visual:compare -- --out docs/visual-checks/m0`. FPS values are the 1560×800 capture metrics for the active round; the final budget check is recorded in the ADR from the 1920×1080 metrics-only capture.

| round | change | overview fps | close fps | what improved / what still differs |
|---:|---|---:|---:|---|
| 0 | Added the EffectComposer/N8AO/AGX/SMAA stack and moved terrain colours onto the reference palette. | 168.4 | 180.0 | Contact shading and close-view separation improved; the overview remained pale because of distance fog. |
| 1 | Reduced exponential fog density to `4e-5` and sun intensity to `1.6`. | 166.0 | 180.0 | Mountain and coastline relief became readable in overview; the source reference is warmer and more saturated. |
| 2 | Reduced terrain height-fog falloff from `0.0015` to `0.0004`. | 169.2 | 180.0 | Distant terrain retained more shape with only a subtle change; road/building geometry still differs from the reference footage. |
| 3 | Lowered hemisphere fill to `0.6` and capped visible vegetation at 150,000 instances. | 163.8 | 180.0 | Contrast and dark canopy improved, and the vegetation budget now passes; building draw calls remain high. |
| 4 | Rotated the sun and hillshade direction from 250° to 230°. | 165.0 | 180.0 | Directional slope modeling is a little clearer; the overall scene still cannot reproduce the reference's thermal-purple oblique grade. |
| 5 | Tested close hero bearing 35° (then reverted to 30°). | 164.6 | 180.0 | No visible improvement in close framing; the original 30° view is retained. |
| 6 | Tested terrain height-fog falloff `0.0005` (then reverted to `0.0004`). | 153.1 | 180.0 | No visible improvement and overview FPS varied down; the `0.0004` value is retained. Two consecutive no-improvement rounds ended the search. |

The final captured frames are `overview.png`, `oblique.png` and `close.png` in this directory. The side-by-side comparisons are not included in this repository because they show third-party video.