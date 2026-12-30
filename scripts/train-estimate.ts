/**
 * Trains the quick flood estimate on the storms of scripts/practice.ts and saves it for the app.
 *
 *   bun scripts/train-estimate.ts <practice file>...
 *
 * One storm in four is held back first, to report how far off the estimate is on storms it has not seen.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { featuresOf, floodedFrom, likeness, type EstimateModel, type StormDemand } from '../src/hydrology/estimate';
import type { FloodRun } from '../src/hydrology/floodRun';

interface Practice { seed: number; demand: StormDemand; bridges: number[]; barangays: number[]; all: number }

const files = process.argv.slice(2);
if (files.length === 0) throw new Error('Usage: bun scripts/train-estimate.ts <practice file>...');
const rows = (await Promise.all(files.map((file) => readFile(file, 'utf8')))).flatMap((text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Practice)).sort((a, b) => a.seed - b.seed);
const example = JSON.parse(await readFile('public/data/flood/heavy-monsoon.json', 'utf8')) as FloodRun;
const targetsOf = ({ bridges, barangays, all }: Practice) => [...bridges, ...barangays.map(Math.sqrt), Math.sqrt(all)];

/** Inverse of a positive definite matrix, by Gauss-Jordan. */
function inverse(matrix: number[][]): number[][] {
  const size = matrix.length;
  const work = matrix.map((row, index) => Float64Array.from([...row, ...row.map((_, column) => (column === index ? 1 : 0))]));
  for (let pivot = 0; pivot < size; pivot += 1) {
    const scale = work[pivot][pivot];
    if (!(scale > 0)) throw new Error('the practice storms are too much alike');
    for (let column = 0; column < 2 * size; column += 1) work[pivot][column] /= scale;
    for (let row = 0; row < size; row += 1) {
      const factor = work[row][pivot];
      if (row === pivot || factor === 0) continue;
      for (let column = pivot; column < 2 * size; column += 1) work[row][column] -= factor * work[pivot][column];
    }
  }
  return work.map((row) => Array.from(row.slice(size)));
}

interface Shape { reach: number[]; ridge: number }

/** Fit every target, and predict each storm from all the others along the way. */
function fit(practice: Practice[], { reach, ridge }: Shape) {
  const raw = practice.map(({ demand }) => featuresOf(demand));
  const centre = reach.map((_, feature) => raw.reduce((sum, row) => sum + row[feature], 0) / raw.length);
  const storms = raw.map((row) => row.map((value, feature) => (value - centre[feature]) / reach[feature]));
  const targets = practice.map(targetsOf);
  const offsets = targets[0].map((_, target) => targets.reduce((sum, row) => sum + row[target], 0) / targets.length);
  const inverted = inverse(storms.map((a, row) => storms.map((b, column) => likeness(a, b) + (row === column ? ridge : 0))));
  const weights = inverted.map((row) => offsets.map((offset, target) => row.reduce((sum, value, index) => sum + value * (targets[index][target] - offset), 0)));
  // Leaving one storm out at a time has a closed form.
  const missed = weights.map((row, index) => row.map((weight) => weight / inverted[index][index]));
  const errors = offsets.map((_, target) => Math.sqrt(missed.reduce((sum, row) => sum + row[target] ** 2, 0) / missed.length));
  return { centre, storms, offsets, weights, errors };
}

const spread = (practice: Practice[]) => {
  const raw = practice.map(({ demand }) => featuresOf(demand));
  return raw[0].map((_, feature) => {
    const mean = raw.reduce((sum, row) => sum + row[feature], 0) / raw.length;
    return Math.sqrt(raw.reduce((sum, row) => sum + (row[feature] - mean) ** 2, 0) / raw.length) || 1;
  });
};

/** Try wider and narrower reaches, one feature at a time, and keep what predicts left-out storms better. */
function tune(practice: Practice[]): Shape {
  const typical = targetsOf(practice[0]).map((_, target) => {
    const values = practice.map((row) => targetsOf(row)[target]);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length) || 1;
  });
  const score = (shape: Shape) => {
    try { return fit(practice, shape).errors.reduce((sum, error, target) => sum + error / typical[target], 0); } catch { return Infinity; }
  };
  let best: Shape = { reach: spread(practice).map((value) => value * 3), ridge: 0.01 };
  let lowest = score(best);
  for (let round = 0; round < 6; round += 1) {
    const before = lowest;
    const tries: Shape[] = [];
    for (const factor of [0.3, 3]) tries.push({ ...best, ridge: best.ridge * factor });
    for (const next of tries) { const now = score(next); if (now < lowest) { lowest = now; best = next; } }
    best.reach.forEach((_, feature) => {
      for (const factor of [0.6, 1.6]) {
        const next = { ...best, reach: best.reach.map((value, index) => (index === feature ? value * factor : value)) };
        const now = score(next);
        if (now < lowest) { lowest = now; best = next; }
      }
    });
    if (before - lowest < 0.005 * before) break;
  }
  return best;
}

const barangays = example.barangays.map(({ name, buildings }) => ({ name, buildings }));
const learn = rows.filter((_, index) => index % 4 !== 3);
const unseen = rows.filter((_, index) => index % 4 === 3);
const shape = tune(learn);
const trial = fit(learn, shape);
const guessed = unseen.map(({ demand }) => {
  const at = featuresOf(demand).map((value, feature) => (value - trial.centre[feature]) / shape.reach[feature]);
  return trial.offsets.map((offset, target) => trial.storms.reduce((sum, storm, row) => sum + likeness(at, storm) * trial.weights[row][target], offset));
});
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
console.log(`Learned from ${learn.length} storms, checked on ${unseen.length} others. Reach ${shape.reach.map((value) => value.toFixed(2)).join(' ')}, ridge ${shape.ridge}`);
example.gauges.forEach(({ name }, bridge) => {
  const off = guessed.map((guess, row) => guess[bridge] - unseen[row].bridges[bridge]);
  console.log(`${name}: ${mean(off.map(Math.abs)).toFixed(2)} m off on average, ${Math.max(...off.map(Math.abs)).toFixed(2)} m at worst`);
  console.log(`  spilling or not: right for ${unseen.filter((row, index) => (guessed[index][bridge] >= 4) === (row.bridges[bridge] >= 4)).length} of ${unseen.length}`);
});
const last = trial.offsets.length - 1;
const totals = guessed.map((guess) => Math.max(0, guess[last]) ** 2);
console.log(`All buildings: ${mean(totals.map((value, row) => Math.abs(value - unseen[row].all))).toFixed(0)} off on average, where the average flood has ${mean(unseen.map(({ all }) => all)).toFixed(0)}`);
const calls = unseen.flatMap((row, index) => row.barangays.map((count, barangay) => (Math.max(0, guessed[index][3 + barangay]) ** 2 >= floodedFrom(barangays[barangay].buildings)) === (count >= floodedFrom(barangays[barangay].buildings))));
console.log(`Barangay flooded or not: right in ${(100 * calls.filter(Boolean).length / calls.length).toFixed(1)} % of ${calls.length}`);

const { centre, storms, offsets, weights, errors } = fit(rows, shape);
const short = (value: number) => Number(value.toPrecision(5));
const model: EstimateModel = {
  centre: centre.map(short), reach: shape.reach.map(short), storms: storms.map((row) => row.map(short)), weights: weights.map((row) => row.map((value) => Number(value.toFixed(4)))),
  offsets: offsets.map(short), errors: errors.map(short), bridges: example.gauges.map(({ name }) => name), barangays,
};
await writeFile('public/data/flood/estimate.json', `${JSON.stringify(model)}\n`);
