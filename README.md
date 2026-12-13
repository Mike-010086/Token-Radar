# Launch Radar

A token launch radar for make.fun's `token-radar-01` bounty. It reads the sealed DefiLlama
snapshot of every protocol at or above $5M TVL and ranks the protocols that record no token yet
by an implied launch value, each with a concrete plan for farming it.

## The model

The snapshot prices the protocols whose token already trades: each carries a market cap and a
TVL. Grouped by category, their median market-cap/TVL ratio is the market's own answer to what
a dollar of TVL is worth as a token in that line of work. Launch Radar reads that multiple from
the listed peers — shrunk toward the global median when a category has few peers, and kept
inside 0.02x–2.00x — and applies it to the TVL of the same category's pre-token protocols:

```
implied value = TVL x category peer multiple x momentum x maturity x breadth
```

Momentum follows the seven-day TVL change, maturity rises across the first four years a
protocol has run with no token, and breadth adds 2% per extra chain up to five. Set aside and
never ranked: protocols whose token already trades, exchanges, superseded versions, and wrapped,
staked or bridged products of a traded token. No protocol's name is read by the model; every row's
detail view on the dashboard shows its own four factors and the peers behind its multiple.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output
directory. Node 22, standard library only, no network, deterministic: two runs over the same
snapshot write the same bytes.

## Layout

- `main.ts` — the entrypoint: read, score, write, copy, dossier.
- `lib/model.ts` — the snapshot reader, the peer-multiple pricing, the board.
- `lib/farm.ts` — the per-protocol farm plans, from category, chains, TVL and age.
- `dashboard/` — the static page (board, filters, detail view, the model, the comparables).
- `screenshots/` — the board, a detail view and a filtered view, rendered from this dashboard.
- `vendor/makefun-board.ts` — make.fun's dossier library, as the kit ships it.
