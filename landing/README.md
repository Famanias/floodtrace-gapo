# The landing page

`public/index.html` is one file that explains FloodTrace Gapo: drag a typhoon over a 3D block of Olongapo, then scroll
through the flood of 28 August 2026, six real storms, the eye, the landmarks and the city at night. It is the
site's main address, `/`, and its buttons lead to the full 3D city at `/explore`. Everything in 3D is drawn by code with Three.js. The file holds its own script, data, font and pictures.

    bun run landing                  # writes public/index.html from this folder and public/data
    bun landing/build.ts --keep      # the same, with the city data of the last build
    bun landing/pictures.ts          # new pictures for browsers without scripts or WebGL; build again afterwards

| Part | Where |
| --- | --- |
| Words and layout | `page.html`, `page.css` |
| City data, packed from `public/data` | `prep.ts`, `src/pack.ts` |
| Camera, light and weather for each scroll position | `src/story.ts` |
| Controls, labels and quality steps | `src/main.ts` |
| Picture on the screen, and its quality levels | `src/engine.ts` |
| Storm and rain | `src/storm.ts` |
| Water: a live shallow water calculation, or the app's saved floods | `src/water.ts` |
| Ground, houses, trees, bridges, traffic, close-ups | `src/land.ts`, `houses.ts`, `trees.ts`, `life.ts`, `near.ts`, `marks.ts` |

Houses, plants, vehicles and landmarks near the camera come from the app's own code in `src/city`, so a change there can
change this page. Build it again after such a change, or after new flood runs.

The storm on the first screen is a toy with far more rain than a real one. Every other figure comes from the app's saved
runs. `?tier=0` to `?tier=4` holds one quality level, from best to least, for testing.

The font is Anybody, under the SIL Open Font License (`anybody-LICENSE.txt`), cut down to the characters that the page uses.
