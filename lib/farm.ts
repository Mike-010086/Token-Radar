// Farm plans: one concrete plan per protocol, derived from the protocol's own record.
//
// A plan is six steps. What changes from protocol to protocol is the work itself: the opening
// position and the second action follow the protocol's category (supply to a lending market,
// seed a DEX pool, post margin on a perps venue, subscribe to an RWA issue, and so on), the
// chain decides what gas costs, the TVL decides how much capital a sensible test position
// needs, and the protocol's age decides how long the position should be held to count. The
// wording varies by a hash of the slug, so two protocols in the same category on the same
// chain do not read as one stamp pressed twice. Nothing here reads a protocol's name to
// decide anything but where to print it.

import type { Protocol } from './model.ts';

/** A small deterministic hash of a slug: the only source of variety, and it never changes. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Pick one of `options` by the slug's hash, salted so neighbouring steps vary independently. */
function pick<T>(slug: string, salt: number, options: readonly T[]): T {
  return options[(slugHash(slug) + salt * 97) % options.length]!;
}

/** What one transaction costs on a chain, in words and as a weekly budget. */
interface GasProfile {
  perTx: string;
  weekly: string;
  asset: string;
}

const L2_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Blast', 'Mode',
  'Taiko', 'Ink', 'Unichain', 'Sonic', 'Berachain', 'Abstract', 'Corn', 'Fuel Ignition', 'Hemi',
  'Hyperliquid L1', 'Monad', 'Plasma', 'Soneium', 'World Chain', 'Zora', 'Boba', 'Metis', 'Fraxtal',
]);

function gasFor(chain: string): GasProfile {
  if (chain === 'Ethereum') return { perTx: '$4-$10 of ETH in gas at a quiet hour', weekly: 'about $6 of ETH a week', asset: 'ETH' };
  if (chain === 'Solana') return { perTx: 'well under $0.05 of SOL in fees', weekly: 'a few cents of SOL a week', asset: 'SOL' };
  if (chain === 'Binance' || chain === 'BNB Chain' || chain === 'opBNB') return { perTx: 'about $0.10-$0.30 of BNB in gas', weekly: 'about $1 of BNB a week', asset: 'BNB' };
  if (chain === 'Bitcoin') return { perTx: 'about $1-$3 of BTC in network fees', weekly: 'about $2 of BTC a week', asset: 'BTC' };
  if (L2_CHAINS.has(chain)) return { perTx: 'a few cents of gas on the rollup', weekly: 'under $1 of gas a week', asset: 'ETH' };
  return { perTx: 'usually under $1 of gas per transaction', weekly: 'about $1 of gas a week', asset: 'the chain gas token' };
}

/** The chain the plan works on first: the protocol's first listed chain, or a neutral phrase. */
function mainChain(p: Protocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'the chain the protocol runs on';
}

/** A second chain to spread activity over, when the protocol runs on more than one. */
function secondChain(p: Protocol): string | null {
  return p.chains.length > 1 ? p.chains[1]! : null;
}

/** How much capital a sensible test position needs, scaled to the protocol's own size. */
function capitalFor(p: Protocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 500;
  if (p.tvl_usd >= 250_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 150;
  if (p.tvl_usd >= 10_000_000) return 75;
  return 40;
}

/** How long to hold: younger protocols are given a longer qualifying window than old ones. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The work itself, by line of business: an opening position, a second action, a weekly habit. */
interface Profile {
  open: (p: Protocol, chain: string, capital: number) => string;
  deepen: (p: Protocol, chain: string, capital: number) => string;
  weekly: (p: Protocol, chain: string) => string;
}

const PROFILES: Record<string, Profile> = {
  lending: {
    open: (p, chain, c) => `Supply $${c} of USDC to ${p.name}'s main lending market on ${chain} and leave the deposit earning; pick the market with the deepest liquidity, not the highest teaser rate`,
    deepen: (p, chain, c) => `Borrow about $${Math.round(c / 3)} of a stablecoin against that deposit and re-supply it once, so the wallet shows both sides of the market without leverage worth worrying about`,
    weekly: (p) => `Repay a slice of the borrow and draw it again, or top the supply up by a few dollars, so the position is touched every week`,
  },
  dex: {
    open: (p, chain, c) => `Add $${c} of liquidity to ${p.name}'s busiest stablecoin or ETH pool on ${chain}, split evenly across both sides of the pair`,
    deepen: (p) => `Stake the LP position in ${p.name}'s own gauge or farm contract if it offers one, and make two small swaps through the same pool`,
    weekly: (p) => `Make one small swap through ${p.name} each week and re-check that the LP range or pool share has not drifted`,
  },
  perps: {
    open: (p, chain, c) => `Deposit $${c} of USDC as margin on ${p.name} and open one small position hedged against a spot holding elsewhere, sized so liquidation is not a real possibility`,
    deepen: (p) => `Place and cancel a few limit orders around the mid price on ${p.name} and close and reopen the hedge once, so the account shows order-book activity, not only market orders`,
    weekly: (p) => `Trade a few dollars of volume on ${p.name} each week and roll the hedge rather than letting it expire untouched`,
  },
  yield: {
    open: (p, chain, c) => `Deposit $${c} of USDC into ${p.name}'s flagship vault or pool on ${chain} and keep the receipt shares in the same wallet`,
    deepen: (p, chain, c) => `Add a second, smaller deposit of about $${Math.round(c / 2)} into a different ${p.name} vault or strategy, so the wallet is not riding on one pool`,
    weekly: (p) => `Claim any accrued rewards on ${p.name} each week and compound them back into the position instead of selling`,
  },
  curator: {
    open: (p, chain, c) => `Deposit $${c} of USDC into one of ${p.name}'s curated vaults on ${chain}; choose the vault whose curator publishes its strategy and risk limits`,
    deepen: (p, chain, c) => `Split a further $${Math.round(c / 2)} across a second curator's vault on ${p.name}, so the wallet holds two curators' shares`,
    weekly: (p) => `Review the vault allocations ${p.name} publishes each week and move the position if a vault's strategy changes`,
  },
  stable: {
    open: (p, chain, c) => `Mint about $${c} of ${p.name}'s stable asset against ETH or a liquid staking token as collateral on ${chain}, keeping the collateral ratio comfortably above the minimum`,
    deepen: (p, chain, c) => `Put half the minted stablecoin to work in ${p.name}'s own savings or stability module if it runs one, and keep the rest liquid`,
    weekly: (p) => `Check the collateral ratio on ${p.name} each week and top the collateral up after any sharp market move`,
  },
  rwa: {
    open: (p, chain, c) => `Complete ${p.name}'s onboarding on ${chain} if it asks for it, then subscribe $${c} to its shortest-duration tokenised asset or treasury product`,
    deepen: (p, chain, c) => `Hold the issued asset to its first yield distribution, then roll about $${Math.round(c / 2)} into a second maturity or product on ${p.name}`,
    weekly: (p) => `Read ${p.name}'s weekly attestation or NAV update and keep the subscription confirmations with your farm log`,
  },
  bridge: {
    open: (p, chain, c) => `Bridge $${c} of USDC from Ethereum to ${chain} through ${p.name}, then put the bridged funds into a lending market or DEX on the far side the same day`,
    deepen: (p, chain, c) => `Bridge a smaller amount, about $${Math.round(c / 3)}, back the other way a week later, so the wallet shows two-way traffic rather than a single hop`,
    weekly: (p) => `Move a few dollars across ${p.name} each week and vary the destination chain when the protocol serves more than one`,
  },
  staking: {
    open: (p, chain, c) => `Stake $${c} of the base asset through ${p.name} on ${chain} and keep the staking or restaking receipt token in the farming wallet`,
    deepen: (p, chain, c) => `Commit the receipt token to one of ${p.name}'s supported vaults or restaking strategies for a further $${Math.round(c / 2)} of exposure`,
    weekly: (p) => `Claim staking rewards on ${p.name} each week and restake them rather than letting them sit idle`,
  },
  chain: {
    open: (p, chain, c) => `Bridge $${c} of USDC onto ${p.name}'s chain and make it your active wallet there: a swap, a lend and a stake in the chain's own first-party apps`,
    deepen: (p) => `Interact with one contract on ${p.name} beyond the core apps — a simple token transfer to a second wallet of yours counts — so the address is a user, not a passer-by`,
    weekly: (p) => `Transact on ${p.name} two or three times a week in small amounts, spread across different apps on the chain`,
  },
  launchpad: {
    open: (p, chain, c) => `Register on ${p.name} and stake or commit $${c} toward its next sale on ${chain}, at the smallest tier that records participation`,
    deepen: (p) => `Take part in one full launch cycle on ${p.name}: commit, claim the allocation, and hold at least half of it for a month`,
    weekly: (p) => `Check ${p.name}'s upcoming sales each week and keep the commitment topped up so the tier never lapses`,
  },
  prediction: {
    open: (p, chain, c) => `Fund $${c} on ${p.name} and take small positions in five different markets, favouring ones that settle within the month`,
    deepen: (p) => `Provide liquidity or take the other side of one liquid market on ${p.name}, so the account shows making as well as taking`,
    weekly: (p) => `Place two or three small positions on ${p.name} each week and settle or roll the ones that expire`,
  },
  privacy: {
    open: (p, chain, c) => `Deposit $${c} into ${p.name}'s shielded pool on ${chain} from the farming wallet and note the deposit commitment privately`,
    deepen: (p) => `Make one shielded transfer to a second wallet you control and one withdrawal back through ${p.name}, so the account shows real use of the privacy set`,
    weekly: (p) => `Add a small shielded deposit on ${p.name} each week rather than one large one, which grows the anonymity set you belong to`,
  },
  insurance: {
    open: (p, chain, c) => `Buy $${c} of cover on ${p.name} against a protocol you actually use, for the longest term it offers at that size`,
    deepen: (p, chain, c) => `Stake about $${Math.round(c / 2)} into ${p.name}'s underwriting pool if it opens one, and keep the cover and the stake in the same wallet`,
    weekly: (p) => `Review the cover on ${p.name} each week and renew or extend it before it lapses`,
  },
  generic: {
    open: (p, chain, c) => `Deposit $${c} of USDC into ${p.name} on ${chain} through its main app and keep the position open; use the product a new user would find first, not an obscure corner`,
    deepen: (p, chain, c) => `Use a second feature of ${p.name} with about $${Math.round(c / 2)} — a different pool, market or vault — so the wallet shows breadth, not one click`,
    weekly: (p) => `Make one genuine transaction in ${p.name} each week: a deposit, a claim, a vote or a small trade`,
  },
};

/** Which profile a category follows; unlisted categories fall to the closest line of business. */
function profileFor(category: string | null): Profile {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('collateral')) return PROFILES.lending!;
  if (c.includes('dex')) return PROFILES.dex!;
  if (c.includes('derivative') || c.includes('option') || c.includes('perpetual')) return PROFILES.perps!;
  if (c.includes('curator') || c.includes('allocator')) return PROFILES.curator!;
  if (c.includes('cdp') || c.includes('stable') || c.includes('algo')) return PROFILES.stable!;
  if (c.includes('rwa')) return PROFILES.rwa!;
  if (c.includes('bridge')) return PROFILES.bridge!;
  if (c.includes('staking') || c.includes('restak')) return PROFILES.staking!;
  if (c === 'chain') return PROFILES.chain!;
  if (c.includes('launchpad')) return PROFILES.launchpad!;
  if (c.includes('prediction')) return PROFILES.prediction!;
  if (c.includes('privacy')) return PROFILES.privacy!;
  if (c.includes('insurance')) return PROFILES.insurance!;
  if (c.includes('yield') || c.includes('farm') || c.includes('liquidity')) return PROFILES.yield!;
  return PROFILES.generic!;
}

const SETUP_VARIANTS = [
  (chain: string, gas: GasProfile) => `Set up one fresh wallet for this farm alone, fund it with the position money plus ${gas.asset} for gas on ${chain}, and keep its seed phrase offline and never reused elsewhere`,
  (chain: string, gas: GasProfile) => `Create a dedicated wallet for ${chain} farming, move in only what this plan needs plus a gas buffer of ${gas.asset}, and label the address in your farm log before you spend anything`,
  (chain: string, gas: GasProfile) => `Start from a clean wallet with no history, bridge or transfer the farming funds onto ${chain}, and confirm the balance and a test transaction of a dollar or two landed`,
] as const;

const GOVERNANCE_VARIANTS = [
  (p: Protocol) => `Follow ${p.name}'s governance forum and official announcements, and vote or delegate in any community poll that opens while you hold the position`,
  (p: Protocol) => `Check ${p.name}'s points or rewards page weekly; if it runs a points programme, keep the qualifying balance above its stated minimum for the whole season`,
  (p: Protocol) => `Join ${p.name}'s community channels and complete any public testnet, quest or feedback task it posts — early-user records are often kept separately from balances`,
] as const;

const EXIT_VARIANTS = [
  (p: Protocol) => `From week six, watch ${p.name}'s official channels for a token or points-conversion announcement; claim only through links the protocol itself publishes, and never pay a third party to claim for you`,
  (p: Protocol) => `Review the farm monthly: if ${p.name} announces a snapshot or a token, be holding on that date; if nothing has moved in a quarter, unwind half and redeploy the capital to a higher-ranked row`,
] as const;

/** One protocol's farm plan: six steps, each an action with its cost and its time. */
export function farmSteps(p: Protocol, age: number | null): string[] {
  const chain = mainChain(p);
  const gas = gasFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const profile = profileFor(p.category);
  const alt = secondChain(p);
  const spread = alt !== null ? ` Repeat the same opening position at half size on ${alt}, where ${p.name} also runs, once the first position is a week old.` : '';
  const steps = [
    `${pick(p.slug, 1, SETUP_VARIANTS)(chain, gas)}. Cost: no fee beyond the first transfer, ${gas.perTx}. Time: about 10 minutes.`,
    `${profile.open(p, chain, capital)}.${spread} Cost: $${capital} of capital${alt !== null ? ` plus $${Math.round(capital / 2)} on ${alt}` : ''}, and ${gas.perTx} per transaction. Time: about 20 minutes to set up.`,
    `${profile.deepen(p, chain, capital)}. Cost: the extra capital named in the step, plus ${gas.perTx}. Time: about 15 minutes.`,
    `${profile.weekly(p, chain)}. Cost: ${gas.weekly}. Time: about 10 minutes a week.`,
    `Hold the full position for at least ${hold} days so the activity spans more than one weekly snapshot of the protocol. ${pick(p.slug, 5, GOVERNANCE_VARIANTS)(p)}. Cost: the capital stays committed; no extra spend. Time: ${hold} days, checked weekly.`,
    `${pick(p.slug, 6, EXIT_VARIANTS)(p)}. Cost: nothing to monitor; unwinding costs ${gas.perTx} per transaction. Time: 5 minutes a week to check.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}
