// Launch Radar: a token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot (--input <snapshot.json|directory>, default /input/snapshot.json),
// prices every pre-token protocol with the peer-multiple model in lib/model.ts, gives each one
// the farm plan from lib/farm.ts, and writes the hand-in to the output directory
// (MAKEFUN_OUTPUT_DIR, or /output in the grader's container):
//
//   board.json    the ranked board the gate reads
//   data.js       the dashboard's whole dataset, written beside dashboard/
//   dashboard/    this repository's static page, copied
//   screenshots/  this repository's three screenshots, copied
//   dossier.json  buildDossier's summary of the two directories above, written last
//
// The program is deterministic: it reads no clock, no environment beyond the output path, and
// no randomness, so two runs over the same snapshot write the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, liveRows, parseSnapshot, pricingFor } from './lib/model.ts';
import type { BoardRow, Pricing, Snapshot } from './lib/model.ts';
import { farmSteps } from './lib/farm.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The dossier's text cap and the screenshot caps the scorer rebuilds the dossier under. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** `--name value` or `--name=value` out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`launch radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, pricing } = buildBoard(snapshot, (p, age) => farmSteps(p, age));
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`launch radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

/** The dashboard's dataset: the board, the pricing table, and the live comparables. */
function dataScript(snap: Snapshot, board: BoardRow[], prices: Pricing): string {
  const categories = [...prices.by_category.values()]
    .map((c) => ({
      category: c.category === '' ? null : c.category,
      multiple: Math.round(c.multiple * 1e4) / 1e4,
      raw_median: c.raw_median === null ? null : Math.round(c.raw_median * 1e4) / 1e4,
      peers: c.peers,
      top_peers: c.top_peers,
    }))
    .sort((a, b) => (a.category ?? '') < (b.category ?? '') ? -1 : 1);
  const data = {
    as_of: snap.as_of,
    source: snap.source,
    floor_usd: snap.floor_usd,
    model_version: 'peer-multiple-1',
    watchlist_size: snap.watchlist.length,
    board_size: board.length,
    global_median: Math.round(prices.global_median * 1e4) / 1e4,
    global_peers: prices.global_peers,
    categories,
    rows: board,
    live: liveRows(snap, 18),
  };
  return `window.RADAR=${JSON.stringify(data)};\n`;
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(snapshot, rows, pricing));

/** Copy a directory's regular files into `to`, skipping dot-names; returns what was copied. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
if (!dashFiles.includes('index.html')) {
  process.stderr.write('launch radar: dashboard/ holds no index.html\n');
  process.exit(1);
}
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`launch radar: screenshots/ holds ${shots.length} images: hand in 3 or 4\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`launch radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// Written last: the scorer rebuilds the dossier from this output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }));

const watch = rows.filter((r) => r.watchlist).length;
process.stdout.write(
  `launch radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${rows.length} rows ranked (${watch} watchlist, ${rows.length - watch} early)\n` +
    `launch radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shots.length} images) and dossier.json to ${out}\n`,
);
