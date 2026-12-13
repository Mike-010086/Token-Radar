// Launch Radar model: one sealed snapshot in, one ranked board of pre-token protocols out.
//
// The idea, in one paragraph. The snapshot already prices the protocols whose token trades: for
// each of them it carries both a market cap and a TVL, so their ratio is the market's own answer
// to "what is a dollar of TVL in this line of work worth as a token?". Launch Radar groups those
// listed protocols by category, takes each category's median market-cap/TVL ratio (shrunk toward
// the global median when a category has few listed peers, so one outlier cannot set a price), and
// applies that multiple to the TVL of the protocols in the same category that record no token yet.
// Three tilts, all from the protocol's own record, finish the figure: a momentum tilt from its
// seven-day TVL change, a maturity tilt from how long it has run with no token, and a small
// breadth tilt for running on several chains. No protocol name is read anywhere in this file: the
// same arithmetic scores every row, and the dashboard restates it next to every number it shows.

/** One protocol of the sealed snapshot: exactly the ten fields the input carries. */
export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

/** The model's stated constants. The dashboard prints them; nothing else hides in the code. */
export const MODEL = {
  version: 'peer-multiple-1',
  /** A category's own median counts for this many phantom peers at the global median. */
  shrink_peers: 8,
  /** Category multiples are kept inside this band, so a thin category cannot price the absurd. */
  multiple_floor: 0.02,
  multiple_cap: 2.0,
  /**
   * A listed peer's own ratio is read capped at this. Past it, a market cap is paying for
   * something TVL does not measure (a user base, a brand), and that part cannot transfer to
   * a pre-token protocol through a TVL model, so it is not let into the medians.
   */
  peer_ratio_cap: 3,
  /** The seven-day change is read inside this band, in per cent. */
  growth_floor: -50,
  growth_cap: 100,
  /** Each point of seven-day growth moves the value by this much of itself. */
  momentum_weight: 0.35,
  /** Maturity runs from this base to base + range across `maturity_days`. */
  maturity_base: 0.85,
  maturity_range: 0.3,
  maturity_days: 1460,
  /** Each extra chain past the first adds this, up to `breadth_max_steps` chains. */
  breadth_step: 0.02,
  breadth_max_steps: 5,
};

const DAY_MS = 86_400_000;

/** Whole days from `listedAt` to `asOf`; null when either date is missing or unreadable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
export function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A protocol records no token when all three token fields of its record are empty. */
export function recordsNoToken(p: Protocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version marker: a name ending in a release is one version of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word that marks a wrapped or staked product of a token that already trades. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/** Names that open with an exchange's name are that exchange's own product, not a launch to come. */
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini', 'Crypto.com'];

/**
 * Categories whose entries are products of a token that already trades: a staking receipt, a
 * restaked BTC wrapper, and the bridge rows of this index, which are moved assets and bridge
 * contracts of assets that trade elsewhere (WBTC is Bitcoin on Ethereum, Binance Bitcoin is
 * Bitcoin on BNB Chain). The underlying trades, so there is no separate launch to rank.
 * Exchanges (CEX) are businesses with their own listings record and are likewise set aside.
 * Everything else that records no token is a row of the board. This is the same line the
 * snapshot's own watchlist draws; the board simply holds it at every size, not only at the floor.
 */
const PRODUCT_CATEGORIES = new Set(['CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Canonical Bridge', 'Bridge', 'Cross Chain Bridge']);

/** Whether the board may rank this protocol: it records no token and is not a product of one. */
export function isRankable(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (PRODUCT_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** One category's pricing evidence: the listed peers the multiple was read from. */
export interface CategoryPricing {
  category: string;
  /** The multiple applied to this category's pre-token rows, after shrinkage and the band. */
  multiple: number;
  /** The category's own median market-cap/TVL, before shrinkage; null when it has no listed peer. */
  raw_median: number | null;
  /** How many listed protocols priced this category. */
  peers: number;
  /** The three largest listed peers, for the dashboard's detail view. */
  top_peers: { name: string; mcap_usd: number; tvl_usd: number; ratio: number }[];
}

/** The pricing table for the whole snapshot: one entry per category, plus the global fallback. */
export interface Pricing {
  global_median: number;
  global_peers: number;
  by_category: Map<string, CategoryPricing>;
}

/** Read the market's own multiples out of the snapshot's listed protocols. */
export function buildPricing(snapshot: Snapshot): Pricing {
  const listed = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ratioOf = (p: Protocol): number => Math.min(p.mcap_usd! / p.tvl_usd, MODEL.peer_ratio_cap);
  const allRatios = listed.map(ratioOf);
  const globalMedian = allRatios.length > 0 ? median(allRatios) : 0.15;
  const groups = new Map<string, Protocol[]>();
  for (const p of listed) {
    const key = p.category ?? '';
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [p]);
    else list.push(p);
  }
  const byCategory = new Map<string, CategoryPricing>();
  for (const [category, peers] of groups) {
    const ratios = peers.map(ratioOf);
    const raw = median(ratios);
    const shrunk = (ratios.length * raw + MODEL.shrink_peers * globalMedian) / (ratios.length + MODEL.shrink_peers);
    const top = [...peers]
      .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
      .slice(0, 3)
      .map((p) => ({ name: p.name, mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd, ratio: round4(p.mcap_usd! / p.tvl_usd) }));
    byCategory.set(category, {
      category,
      multiple: clamp(shrunk, MODEL.multiple_floor, MODEL.multiple_cap),
      raw_median: raw,
      peers: ratios.length,
      top_peers: top,
    });
  }
  return { global_median: globalMedian, global_peers: listed.length, by_category: byCategory };
}

/** The multiple one protocol is priced with: its category's, or the global median when unpriced. */
export function pricingFor(pricing: Pricing, category: string | null): CategoryPricing {
  const found = pricing.by_category.get(category ?? '');
  if (found !== undefined) return found;
  return { category: category ?? '', multiple: clamp(pricing.global_median, MODEL.multiple_floor, MODEL.multiple_cap), raw_median: null, peers: 0, top_peers: [] };
}

/** The four factors of one row's implied value, each printed on the dashboard's detail view. */
export interface Score {
  implied_value_usd: number;
  category_multiple: number;
  momentum_factor: number;
  maturity_factor: number;
  breadth_factor: number;
  age_days: number | null;
}

/** Score one protocol. `fallbackAge` prices a protocol whose listing date the snapshot omits. */
export function score(p: Protocol, asOf: string, pricing: Pricing, fallbackAge: number): Score {
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? fallbackAge;
  const multiple = pricingFor(pricing, p.category).multiple;
  const growth = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
  const momentum = 1 + (growth / 100) * MODEL.momentum_weight;
  const maturity = MODEL.maturity_base + (clamp(ageForModel, 0, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  const breadth = 1 + MODEL.breadth_step * Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_steps);
  const implied = Math.round(clamp(p.tvl_usd * multiple * momentum * maturity * breadth, 1, 1e14));
  return {
    implied_value_usd: implied,
    category_multiple: round4(multiple),
    momentum_factor: round4(momentum),
    maturity_factor: round4(maturity),
    breadth_factor: round4(breadth),
    age_days: age,
  };
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    category_peers: number;
    momentum_factor: number;
    maturity_factor: number;
    breadth_factor: number;
  };
  farm_steps: string[];
}

/** The age a protocol with no recorded listing date is priced at: the board's own median age. */
export function fallbackAgeDays(snapshot: Snapshot, candidates: Protocol[]): number {
  const ages: number[] = [];
  for (const p of candidates) {
    const a = ageDays(snapshot.as_of, p.listed_at);
    if (a !== null) ages.push(a);
  }
  return ages.length > 0 ? Math.round(median(ages)) : 365;
}

/**
 * The board itself: every rankable protocol, watchlist first-class, sorted by implied value with
 * ranks 1..N. `stepsFor` is injected so this file stays the model and lib/farm.ts stays the plans.
 */
export function buildBoard(snapshot: Snapshot, stepsFor: (p: Protocol, age: number | null) => string[]): { rows: BoardRow[]; pricing: Pricing } {
  const pricing = buildPricing(snapshot);
  const candidates = snapshot.protocols.filter(isRankable);
  const fallbackAge = fallbackAgeDays(snapshot, candidates);
  const watch = new Set(snapshot.watchlist);
  const scored = candidates.map((p) => ({ p, s: score(p, snapshot.as_of, pricing, fallbackAge) }));
  scored.sort((a, b) => b.s.implied_value_usd - a.s.implied_value_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const rows = scored.map(({ p, s }, i) => {
    const pricingRow = pricingFor(pricing, p.category);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: s.age_days,
      watchlist: watch.has(p.slug),
      implied_value_usd: s.implied_value_usd,
      model: {
        category_multiple: s.category_multiple,
        category_peers: pricingRow.peers,
        momentum_factor: s.momentum_factor,
        maturity_factor: s.maturity_factor,
        breadth_factor: s.breadth_factor,
      },
      farm_steps: stepsFor(p, s.age_days),
    };
  });
  return { rows, pricing };
}

/** A listed protocol, shown by the dashboard as the market's fact beside the model's claims. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

/** The largest listed protocols by market cap: the comparables the multiples were read from. */
export function liveRows(snapshot: Snapshot, cap: number): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, cap)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, ratio: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : 0 }));
}

/** Why a snapshot is not one this model can read, or null when it is. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it carries the shape the model reads. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, values, farm steps. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(rows.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (rows.length < 100 || rows.length > 4000) return `the board holds ${rows.length} rows, outside 100..4000`;
  const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${byRank[i]!.rank} outvalues rank ${byRank[i - 1]!.rank}`;
  if (rows.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of rows) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}
