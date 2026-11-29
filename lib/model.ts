// Launch Radar model: one sealed DefiLlama snapshot in, one ranked board out.
//
// The idea, in one paragraph. A protocol that records no token has no market price, so this model
// borrows one from its peers: inside the same snapshot, protocols whose token already trades carry a
// market cap and a TVL, and the ratio of the two says what the market pays for a dollar of TVL in
// that line of business. A pre-token protocol's implied value is its own TVL times the median ratio
// of its tokenised peers, nudged by its seven-day TVL momentum and by how long it has operated
// without a token. Every input is a snapshot field; no name is special-cased anywhere below.
//
// Peer choice, in order: the protocol's own category when at least MIN_PEERS tokenised protocols
// share it; else its category family (lending-like, exchange-like, yield-like and so on); else the
// whole tokenised universe. The median ratio is clamped to [RATIO_MIN, RATIO_MAX] because a handful
// of tiny categories print absurd medians (a prediction market at 400x) that no launch would match.
//
//   implied = round( tvl x clamp(median peer mcap/TVL) x growthMult x maturityMult )
//   growthMult   = 1 + 0.35 x clamp(change_7d, -50, 100) / 100      (unreported change: 1.0)
//   maturityMult = 0.75 + 0.35 x min(age_days, 1460) / 1460         (unknown listing day: 365)
//
// The board is the snapshot's watchlist (every slug, always) plus the pre-token protocols below the
// watchlist floor that pass the same derivative screen the watchlist rule states: not a bridge,
// staking or restaking wrapper category, no version marker at the end of the name, no whole word
// wrapped/staked/staking, and no exchange brand at the front of the name. Protocols whose token
// already trades are never ranked; the dashboard shows a few of them apart, at the market's values.

/** One protocol record: exactly the ten fields the sealed snapshot carries. */
export interface ProtocolRecord {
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

/** The snapshot document as the house sealed it. */
export interface SnapshotDoc {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** The peer pool a row's ratio came from, and the numbers behind it. */
export interface PeerStats {
  level: 'category' | 'family' | 'global';
  label: string;
  peers: number;
  median_ratio: number;
  ratio_used: number;
}

/** One ranked row of board.json, with the model's working shown. */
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
  implied_per_tvl: number;
  model: {
    peer_level: string;
    peer_label: string;
    peer_count: number;
    peer_median_ratio: number;
    ratio_used: number;
    base_usd: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
  };
  farm_steps: string[];
}

/** A protocol whose token already trades: shown apart, at market values, never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_per_tvl: number | null;
  change_7d: number | null;
}

/** Everything data.js hands the dashboard. */
export interface RadarPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  universe_size: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  board_tvl_usd: number;
  global_peers: { peers: number; median_ratio: number };
  categories: { name: string; peers: number; median_ratio: number }[];
  rows: BoardRow[];
  live: LiveRow[];
}

export const MODEL_VERSION = 'peer-ratio-1';

const MIN_PEERS = 3;
const RATIO_MIN = 0.02;
const RATIO_MAX = 2.5;
const GROWTH_WEIGHT = 0.35;
const GROWTH_FLOOR = -50;
const GROWTH_CAP = 100;
const MATURITY_BASE = 0.75;
const MATURITY_SPAN = 0.35;
const MATURITY_DAYS = 1460;
const UNKNOWN_AGE_DAYS = 365;
const LIVE_ROWS = 18;
const DAY_MS = 86_400_000;

/** Category families: the fallback peer pool when a category has too few tokenised peers. */
const FAMILY_OF: Record<string, string> = {
  'Lending': 'Credit', 'CDP': 'Credit', 'CDP Manager': 'Credit',
  'Uncollateralized Lending': 'Credit', 'Collateral Markets': 'Credit', 'Collateral Management': 'Credit',
  'Dexs': 'Exchange', 'Liquidity Manager': 'Exchange',
  'Yield': 'Yield', 'Yield Aggregator': 'Yield', 'Farm': 'Yield', 'Leveraged Farming': 'Yield',
  'Risk Curators': 'Yield', 'Onchain Capital Allocator': 'Yield', 'Basis Trading': 'Yield',
  'Derivatives': 'Derivatives', 'Options': 'Derivatives', 'Options Vault': 'Derivatives',
  'Interest Rate Derivatives': 'Derivatives', 'Synthetics': 'Derivatives',
  'Liquid Staking': 'Staking', 'Liquid Restaking': 'Staking', 'Restaking': 'Staking',
  'Staking Pool': 'Staking', 'Restaked BTC': 'Staking',
  'Bridge': 'Bridge', 'Canonical Bridge': 'Bridge', 'Cross Chain Bridge': 'Bridge',
  'RWA': 'Real-world assets', 'Chain': 'Chains',
  'Algo-Stables': 'Stablecoins', 'Dual-Token Stablecoin': 'Stablecoins',
  'Stablecoin Issuer': 'Stablecoins', 'Stablecoin Wrapper': 'Stablecoins',
};

/** Records no token: no market cap, no CoinGecko id, no symbol in its snapshot record. */
export function recordsNoToken(p: ProtocolRecord): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * The watchlist rule's derivative screen, restated over the snapshot's own fields: a protocol that
 * is a wrapped, staked or bridged product of one whose token trades never joins the board.
 */
export function passesDerivativeScreen(p: ProtocolRecord): boolean {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (WRAPPER_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((brand) => p.name.startsWith(brand))) return false;
  return true;
}

/** Whole days from the day DefiLlama began tracking a protocol to the snapshot's day. */
export function ageInDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

const medianOf = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Tokenised protocols with both figures present: the only honest peer pool there is. */
function peerRatios(protocols: ProtocolRecord[], keep: (p: ProtocolRecord) => boolean): number[] {
  const ratios: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && keep(p)) ratios.push(p.mcap_usd / p.tvl_usd);
  }
  return ratios;
}

/** The peer pool for one protocol: its category, else its family, else the whole tokenised universe. */
export function peerStatsFor(protocols: ProtocolRecord[], p: ProtocolRecord): PeerStats {
  const category = p.category ?? '(uncategorised)';
  const own = peerRatios(protocols, (q) => (q.category ?? '(uncategorised)') === category);
  if (own.length >= MIN_PEERS) {
    const med = medianOf(own);
    return { level: 'category', label: category, peers: own.length, median_ratio: med, ratio_used: clamp(med, RATIO_MIN, RATIO_MAX) };
  }
  const family = p.category !== null ? FAMILY_OF[p.category] : undefined;
  if (family !== undefined) {
    const kin = peerRatios(protocols, (q) => q.category !== null && FAMILY_OF[q.category] === family);
    if (kin.length >= MIN_PEERS) {
      const med = medianOf(kin);
      return { level: 'family', label: `${family} family`, peers: kin.length, median_ratio: med, ratio_used: clamp(med, RATIO_MIN, RATIO_MAX) };
    }
  }
  const all = peerRatios(protocols, () => true);
  const med = medianOf(all);
  return { level: 'global', label: 'all tokenised protocols', peers: all.length, median_ratio: med, ratio_used: clamp(med, RATIO_MIN, RATIO_MAX) };
}

/** One protocol's implied value and the working behind it. */
export function impliedValue(protocols: ProtocolRecord[], asOf: string, p: ProtocolRecord) {
  const peers = peerStatsFor(protocols, p);
  const age = ageInDays(asOf, p.listed_at);
  const growthPct = clamp(p.change_7d ?? 0, GROWTH_FLOOR, GROWTH_CAP);
  const growthMult = 1 + (growthPct / 100) * GROWTH_WEIGHT;
  const maturityMult = MATURITY_BASE + (Math.min(age ?? UNKNOWN_AGE_DAYS, MATURITY_DAYS) / MATURITY_DAYS) * MATURITY_SPAN;
  const base = p.tvl_usd * peers.ratio_used;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { peers, age, growthPct, growthMult, maturityMult, base, implied };
}

// ---------------------------------------------------------------- farm plans
//
// A plan is assembled from the protocol's own record: its category picks the core action, its first
// chain picks where the money moves and what the gas costs, its TVL picks a sensible position size,
// and its age picks how long the position should be held. Two phrasings rotate by a hash of the slug
// so neighbouring rows do not read like copies of one another.

/** A small stable hash of a slug, for choosing between phrasings. */
function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h;
}

/** A position size a small farmer can actually run, scaled to the protocol's size. */
function positionUsd(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 250;
  if (tvl >= 50_000_000) return 150;
  if (tvl >= 15_000_000) return 100;
  return 50;
}

/** What moving money on a chain costs, in plain words. */
function gasNote(chain: string): string {
  if (chain === 'Ethereum') return 'Ethereum mainnet gas, roughly $10-$30 across the setup transactions';
  if (chain === 'Bitcoin') return 'Bitcoin network fees, usually under $3 a transaction';
  if (chain === 'Solana') return 'Solana fees, well under $1 in total';
  return `gas on ${chain}, about $1-$3 across the setup transactions`;
}

/** How long a position should run, from how long the protocol has been tracked. */
function holdDays(age: number | null): number {
  if (age === null) return 35;
  if (age < 180) return 45;
  if (age < 540) return 35;
  return 28;
}

interface CategoryPlay {
  open: (name: string, chain: string, usd: number) => string;
  second: (name: string, chain: string, usd: number) => string;
  weekly: (name: string) => string;
}

const genericPlay: CategoryPlay = {
  open: (name, chain, usd) => `Deposit $${usd} of USDC into ${name}'s main product on ${chain} from the wallet you set up, and keep the position open.`,
  second: (name, chain, usd) => `Add a second, smaller position of about $${Math.round(usd / 2)} in a different ${name} market or vault on ${chain}, so your activity is not a single deposit.`,
  weekly: (name) => `Repeat one small qualifying action on ${name} each week: a deposit, a withdrawal of a small slice, or a claim of accrued rewards.`,
};

const PLAYS: [RegExp, CategoryPlay][] = [
  [/uncollateralized|collateral markets|^lending$/i, {
    open: (name, chain, usd) => `Supply $${usd} of USDC to a ${name} lending market on ${chain} and leave the supply position open.`,
    second: (name, chain, usd) => `Borrow about $${Math.round(usd / 4)} of a stablecoin against the supply, hold it for a week, then repay in full so both sides of the market record your wallet.`,
    weekly: (name) => `Top the supply up or pull a small slice back once a week on ${name}, keeping the balance meaningful so the position never lapses.`,
  }],
  [/^cdp/i, {
    open: (name, chain, usd) => `Deposit about $${usd} of ETH or a liquid staking token as collateral in ${name} on ${chain} and mint a modest amount of its stablecoin against it.`,
    second: (name) => `Repay part of the minted debt after a week and mint again, keeping the collateral ratio comfortably above the liquidation line.`,
    weekly: (name) => `Check the vault's collateral ratio on ${name} once a week and adjust it before any large market move.`,
  }],
  [/^dexs$/i, {
    open: (name, chain, usd) => `Provide $${usd} of liquidity to ${name}'s busiest stable or ETH pair on ${chain} and keep the LP position open.`,
    second: (name) => `Stake the LP receipt in ${name}'s farm or gauge if one is offered, so the position earns and is counted in two places.`,
    weekly: (name) => `Route one swap a week through ${name} and claim any accrued fees, so the wallet shows trading as well as liquidity activity.`,
  }],
  [/liquidity manager/i, {
    open: (name, chain, usd) => `Deposit $${usd} into a ${name} managed liquidity vault on ${chain} and hold the vault shares.`,
    second: (name, chain) => `Move about a third of the position into a second ${name} vault or range on ${chain}, so you hold two managed positions.`,
    weekly: (name) => `Review the vault's rebalance notes on ${name} once a week and make one small swap through its interface.`,
  }],
  [/risk curators|capital allocator/i, {
    open: (name, chain, usd) => `Allocate $${usd} of USDC to a ${name} curated vault on ${chain}, choosing the vault with the deepest current deposits.`,
    second: (name, chain, usd) => `Split a further $${Math.round(usd / 2)} into a second curator's vault on ${name}, so your activity spans more than one strategy.`,
    weekly: (name) => `Read the curator's weekly allocation update for ${name} and rebalance a small slice if a vault is wound down.`,
  }],
  [/basis trading/i, {
    open: (name, chain, usd) => `Deposit $${usd} of USDC into ${name}'s basis-trade vault on ${chain} and hold the shares while the funding spread is positive.`,
    second: (name) => `Check ${name}'s published funding rates and add a small top-up in a week when the spread widens.`,
    weekly: (name) => `Review the vault's net exposure on ${name} once a week; never add in a week when the funding spread prints negative.`,
  }],
  [/derivatives|interest rate|options|synthetics/i, {
    open: (name, chain, usd) => `Deposit $${usd} of USDC as margin on ${name} (${chain}) and open one small position hedged against a spot holding, so the trade is a hedge, not a bet.`,
    second: (name) => `Open and close a second small position in a different ${name} market the following week, keeping each trade small and fully collateralised.`,
    weekly: (name) => `Place one small trade a week on ${name}; steady, modest volume over many weeks is the pattern that points systems reward.`,
  }],
  [/^rwa$/i, {
    open: (name, chain, usd) => `Subscribe $${usd} to ${name}'s tokenised yield asset on ${chain}, completing any eligibility check its own page requires first.`,
    second: (name) => `Hold the asset through at least one full distribution cycle on ${name} before moving any of it.`,
    weekly: (name) => `Check ${name}'s distribution and redemption page once a week and log every payout in your farm record.`,
  }],
  [/staking pool|restaking/i, {
    open: (name, chain, usd) => `Stake about $${usd} of the chain's native staking asset through ${name} on ${chain} and keep the staking receipt in the wallet.`,
    second: (name) => `Delegate or restake a smaller slice with a second operator or vault on ${name}, so the wallet is not tied to one operator.`,
    weekly: (name) => `Claim or compound staking rewards on ${name} once a week where the interface offers it.`,
  }],
  [/^yield$|yield aggregator|^farm$|leveraged farming/i, {
    open: (name, chain, usd) => `Deposit $${usd} of USDC into ${name}'s largest vault on ${chain} and hold the vault shares.`,
    second: (name) => `Stake the vault shares in ${name}'s rewards contract if one is offered, or open a second smaller vault position.`,
    weekly: (name) => `Harvest and re-deposit the rewards on ${name} once a week, so the wallet shows a compounding history.`,
  }],
  [/^chain$/i, {
    open: (name, chain, usd) => `Bridge about $${usd} to ${chain} and make ${name}'s own app your first stop: one deposit or swap so the wallet is a real user of the chain.`,
    second: (name, chain) => `Pay gas in ${chain}'s native token for several ordinary transactions across two different apps on the chain.`,
    weekly: (name) => `Transact on ${name} at least once a week: small, ordinary activity spread over weeks counts for more than one large day.`,
  }],
  [/launchpad/i, {
    open: (name, chain, usd) => `Register the farming wallet on ${name} (${chain}) and complete its participation steps, staking the $${usd} minimum only if a live sale actually requires it.`,
    second: (name) => `Join one public sale or waitlist on ${name} with a small ticket, and keep the confirmation in your farm log.`,
    weekly: (name) => `Check ${name}'s sale calendar once a week; most weeks the right action is simply to stay registered and active.`,
  }],
  [/payments|card issuer/i, {
    open: (name, chain, usd) => `Open a ${name} account with the farming wallet, top up $${usd}, and make one genuine payment through it on ${chain}.`,
    second: (name) => `Use ${name} for a second, different kind of transaction: a transfer, a card payment or a top-up from another chain.`,
    weekly: (name) => `Make one small real payment a week through ${name}; regular use, not balance size, is what such products record.`,
  }],
  [/insurance/i, {
    open: (name, chain, usd) => `Buy about $${usd} of cover from ${name} on ${chain} for a position you actually hold, and keep the policy for its full term.`,
    second: (name) => `Supply a smaller amount to a ${name} cover pool if it accepts outside capital, so you appear on both sides of the book.`,
    weekly: (name) => `Check the policy and the pool's capacity on ${name} once a week, and renew cover before it lapses.`,
  }],
  [/prediction/i, {
    open: (name, chain, usd) => `Fund ${name} with $${usd} on ${chain} and take one small position in its most liquid market, on the side you genuinely expect.`,
    second: (name) => `Trade a second, unrelated market on ${name} the next week, keeping each position small enough to hold to settlement.`,
    weekly: (name) => `Make one trade a week on ${name} and let positions settle rather than churning them.`,
  }],
  [/indexes/i, {
    open: (name, chain, usd) => `Mint about $${usd} of a ${name} index position on ${chain} and hold it rather than trading in and out.`,
    second: (name) => `Add a smaller amount to the same index after two weeks, so the wallet shows accumulation, not a single touch.`,
    weekly: (name) => `Check the index composition on ${name} once a week and log any rebalance that touches your position.`,
  }],
  [/stablecoin|algo-stables/i, {
    open: (name, chain, usd) => `Mint or deposit $${usd} into ${name}'s stablecoin system on ${chain} and hold the stable asset it issues.`,
    second: (name, chain) => `Provide a smaller amount of liquidity for the stable asset's main pair on ${chain}, so the wallet both mints and supports the peg.`,
    weekly: (name) => `Run one small mint-or-redeem cycle on ${name} each week and watch the peg price it reports.`,
  }],
  [/anchor btc|decentralized btc/i, {
    open: (name, chain, usd) => `Deposit BTC (or the chain's BTC representation) worth about $${usd} into ${name} on ${chain} and keep the position open.`,
    second: (name) => `Use the issued BTC-backed asset in one ${name} partner market, so the position is active rather than parked.`,
    weekly: (name) => `Check the backing and redemption figures ${name} publishes once a week before adding anything further.`,
  }],
  [/cedefi/i, {
    open: (name, chain, usd) => `Deposit $${usd} of USDC into a ${name} earn product on ${chain} with a fixed term you can actually leave running.`,
    second: (name) => `Open a second, shorter product on ${name} once the first is running, so two maturities overlap.`,
    weekly: (name) => `Review the product rates on ${name} once a week and roll the shorter position when it matures.`,
  }],
  [/governance incentives/i, {
    open: (name, chain, usd) => `Deposit $${usd} into a ${name} incentivised pool on ${chain} and register the wallet for its rewards programme.`,
    second: (name) => `Vote in one ${name} governance poll if the wallet qualifies; a recorded vote is activity a snapshot can see.`,
    weekly: (name) => `Claim accrued incentives on ${name} once a week and keep the claim receipts in your log.`,
  }],
  [/privacy/i, {
    open: (name, chain, usd) => `Make a shielded deposit of about $${usd} into ${name}'s privacy pool on ${chain}, exactly as its own interface guides, and keep the deposit note safe.`,
    second: (name) => `After a week, make one ordinary private transfer inside ${name} to a second wallet you control.`,
    weekly: (name) => `Use ${name} once a week for a small transfer; follow its published guidance and your local rules at every step.`,
  }],
];

function playFor(category: string | null): CategoryPlay {
  if (category === null) return genericPlay;
  for (const [pattern, play] of PLAYS) if (pattern.test(category)) return play;
  return genericPlay;
}

/** One protocol's farm plan: six concrete steps, each with its cost and its time. */
export function farmPlan(p: ProtocolRecord, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const usd = positionUsd(p.tvl_usd);
  const days = holdDays(age);
  const play = playFor(p.category);
  const alt = slugHash(p.slug) % 2 === 0;
  const steps = [
    alt
      ? `Set up a fresh wallet for ${p.name} alone and fund it on ${chain} before you touch the protocol. Cost: ${gasNote(chain)}. Time: 10 minutes, once.`
      : `Create a dedicated wallet for this farm, back up its seed phrase offline, and fund it on ${chain}. Cost: ${gasNote(chain)}. Time: 10 minutes, once.`,
    `${play.open(p.name, chain, usd)} Cost: the $${usd} position plus setup gas. Time: 15 minutes.`,
    `${play.second(p.name, chain, usd)} Cost: included in the position above, plus a few dollars of gas. Time: 10 minutes.`,
    `${play.weekly(p.name)} Cost: about $2 of gas a week. Time: 10 minutes a week, for at least ${Math.ceil(days / 7)} weeks.`,
    p.chains.length > 1
      ? `Hold every position for at least ${days} days, and repeat the core action once on ${p.chains[1]} so the wallet also counts as a cross-chain user of ${p.name}. Cost: the position stays in place. Time: ${days} days in total.`
      : `Hold the position for at least ${days} days so the activity spans several weekly snapshots, checking ${p.name}'s own points or rewards page every week. Cost: the position stays in place. Time: ${days} days in total.`,
    alt
      ? `Keep a farm log (wallet, dates, transaction hashes) and claim any reward only through links on ${p.name}'s own site; never pay a fee to claim. Cost: nothing. Time: 5 minutes a week.`
      : `Write down the wallet, the dates and every transaction in a farm log, and unwind only after the hold period; claim rewards only from ${p.name}'s official page. Cost: nothing to log, gas to exit. Time: 5 minutes a week.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ---------------------------------------------------------------- the board

/** The board: every watchlist slug, plus the strongest screened pre-token protocols below the floor. */
export function buildBoard(snapshot: SnapshotDoc): BoardRow[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, ProtocolRecord>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && recordsNoToken(p) && passesDerivativeScreen(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  for (const p of early) chosen.set(p.slug, p);

  const watchlist = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(snapshot.protocols, snapshot.as_of, p) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.v.age,
    watchlist: watchlist.has(s.p.slug),
    implied_value_usd: s.v.implied,
    implied_per_tvl: round4(s.v.implied / s.p.tvl_usd),
    model: {
      peer_level: s.v.peers.level,
      peer_label: s.v.peers.label,
      peer_count: s.v.peers.peers,
      peer_median_ratio: round4(s.v.peers.median_ratio),
      ratio_used: round4(s.v.peers.ratio_used),
      base_usd: Math.round(s.v.base),
      growth_pct: round4(s.v.growthPct),
      growth_multiplier: round4(s.v.growthMult),
      maturity_multiplier: round4(s.v.maturityMult),
    },
    farm_steps: farmPlan(s.p, s.v.age),
  }));
}

/** The tokenised comparison set the dashboard shows apart: the largest by market cap. */
export function liveRows(snapshot: SnapshotDoc): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_per_tvl: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : null,
      change_7d: p.change_7d,
    }));
}

/** Per-category peer table for the methodology view: peers counted, median ratio, clamped or not. */
export function categoryPeerTable(snapshot: SnapshotDoc): { name: string; peers: number; median_ratio: number }[] {
  const categories = new Set<string>();
  for (const p of snapshot.protocols) categories.add(p.category ?? '(uncategorised)');
  const table: { name: string; peers: number; median_ratio: number }[] = [];
  for (const name of categories) {
    const ratios = peerRatios(snapshot.protocols, (q) => (q.category ?? '(uncategorised)') === name);
    if (ratios.length > 0) table.push({ name, peers: ratios.length, median_ratio: round4(medianOf(ratios)) });
  }
  return table.sort((a, b) => b.peers - a.peers || (a.name < b.name ? -1 : 1));
}

/** The whole payload: board, live set, peer table and the snapshot's own facts. */
export function buildRadar(snapshot: SnapshotDoc): { board: BoardRow[]; payload: RadarPayload } {
  const board = buildBoard(snapshot);
  const payload: RadarPayload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    universe_size: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    board_tvl_usd: board.reduce((sum, r) => sum + r.tvl_usd, 0),
    global_peers: (() => {
      const ratios = peerRatios(snapshot.protocols, () => true);
      return { peers: ratios.length, median_ratio: round4(medianOf(ratios)) };
    })(),
    categories: categoryPeerTable(snapshot),
    rows: board,
    live: liveRows(snapshot),
  };
  return { board, payload };
}

/** The snapshot parsed out of a file's text, refused when it is not the shape the model scores. */
export function parseSnapshot(text: string): SnapshotDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new Error('snapshot.json carries no as_of date');
  if (typeof o.source !== 'string') throw new Error('snapshot.json carries no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new Error('snapshot.json carries no floor_usd');
  if (!Array.isArray(o.protocols)) throw new Error('snapshot.json carries no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new Error('snapshot.json carries no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`snapshot protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new Error(`snapshot protocol ${i} lacks a slug, a name or a TVL`);
    }
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board fails the gate, or null: coverage, ranks, value order, and every farm step in range. */
export function boardIssue(board: BoardRow[], snapshot: SnapshotDoc): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `${r.slug} carries rank ${r.rank} at position ${i + 1}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `${r.slug} outranks the row above it`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  return null;
}

/** data.js: the dashboard's dataset as one script assignment, no fetch, no network. */
export function dataScript(payload: RadarPayload): string {
  return `window.RADAR=${JSON.stringify(payload)};\n`;
}
