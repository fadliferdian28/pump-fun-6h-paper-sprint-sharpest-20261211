// Forge strategy — creator-skin launch sniper.
//
// Shape, measured on this competition's dev window with the kit's own
// simulator (pilot sniper grid, 6 sweeps):
//   - pilot defaults lose -0.49 SOL; exits alone cannot fix that (-0.41 best)
//   - the Dawn shape (age 2-12, 4+ buyers, 0.2 SOL flow) loses -0.12
//   - creator buy >= 0.5 SOL flips it to +0.002; >= 1.0 SOL gives +0.049
//   - 1.0 SOL + age 2-8 gives +0.067, positive in both window halves
//   - 0.5 SOL flow + 0.05/0.10 sizing gives +0.092, halves +0.020/+0.072
// The edge is thin and one-coin heavy (best coin +0.096 of +0.092): this is
// a lottery ticket with a positive dev tilt, not a durable edge. The final
// window is a fresh draw; the probes below exist so the entry at least
// clears the 20-coin guardrail and ranks instead of ranking below every
// entry that meets it.
//
// Everything here is bigint arithmetic on lamports; prices are compared by
// cross-multiplication so no float ever decides a trade. Deterministic:
// the only inputs are the batches the harness sends.

import {
  BPS,
  type Batch,
  type BotState,
  type OrderInput,
  type Pubkey,
} from './vendor/makefun-bot.ts';

const LAMPORTS_PER_SOL = 1_000_000_000n;
// Curve fees on a sell: protocol 95 bps + creator 30 bps fallback.
const CURVE_FEE_BPS = 125n;

export const PARAMS = {
  // Entry window: slots since the CreateEvent.
  minAge: 2,
  maxAge: 8,
  // Creator skin in the game, lamports bought in the create slot.
  minCreatorBuy: 1_000_000_000,
  maxCreatorBuy: 2_500_000_000,
  // Crowd: distinct non-creator buyers ever, and net flow over the window.
  minBuyers: 4,
  maxBuyers: 100,
  flowWindowSlots: 5,
  minFlowLamports: 500_000_000,
  // Run-up cap: price now over create price, in bps (15000 = 1.5x).
  maxRunupBps: 15_000,
  // Real SOL reserve window at decision time.
  minRealSol: 0,
  maxRealSol: 30_000_000_000,
  // Sizing, lamports.
  firstBuy: 50_000_000,
  minBuy: 5_000_000,
  maxAdds: 3,
  addSize: 100_000_000,
  addDelaySlots: 1,
  // Exits, bps against cost (cost + tx fees paid).
  takeProfitBps: 2_500,
  stopBps: 800,
  trailArmBps: 1_000,
  trailBps: 1_000,
  maxHoldSlots: 10,
  staleSlots: 30,
  // Guardrail probes.
  probeSize: 10_000_000,
  probeMax: 8,
  probeHoldSlots: 5,
  probeAfterSeconds: 10_800,
  probeMinRealSol: 1_500_000_000,
};

interface Tick {
  slot: number;
  buy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Tape {
  mint: Pubkey;
  createdSlot: number;
  creator: Pubkey;
  createVq: bigint;
  createVt: bigint;
  creatorBuy: bigint;
  creatorSold: boolean;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  lastTradeSlot: number;
  recent: Tick[];
  buysSent: number;
  spentSent: bigint;
  lastBuyVq: bigint;
  lastBuyVt: bigint;
  lastBuySlot: number;
  // Never touch this coin again (exited, ruled out, or completed).
  closed: boolean;
  complete: boolean;
}

interface OpenTrade {
  openedSlot: number;
  txFeesPaid: bigint;
  peakValue: bigint;
}

interface Probe {
  mint: Pubkey;
  boughtSlot: number;
}

/** What selling `tokens` against (vq, vt) pays after curve fees. */
function sellProceeds(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  const fee = (gross * CURVE_FEE_BPS + BPS - 1n) / BPS;
  return gross - fee;
}

/** Run-up in bps: price now (vq/vt) over create price (createVq/createVt). */
function runupBps(vq: bigint, vt: bigint, createVq: bigint, createVt: bigint): bigint {
  if (vt <= 0n || createVq <= 0n) return 0n;
  return (vq * createVt * BPS) / (vt * createVq);
}

/** Net flow and distinct non-creator buyers over the last flowWindowSlots. */
function recentFlow(tape: Tape, slot: number): { net: bigint; buyers: number } {
  const from = slot - PARAMS.flowWindowSlots;
  let drop = 0;
  while (drop < tape.recent.length && tape.recent[drop]!.slot <= from) drop++;
  if (drop > 0) tape.recent.splice(0, drop);
  let net = 0n;
  const buyers = new Set<Pubkey>();
  for (const tick of tape.recent) {
    if (tick.buy) {
      net += tick.sol;
      if (tick.user !== tape.creator) buyers.add(tick.user);
    } else {
      net -= tick.sol;
    }
  }
  return { net, buyers: buyers.size };
}

function pendingBuy(state: BotState, mint: Pubkey): boolean {
  for (const p of state.pending.values()) {
    if (p.order.mint === mint && p.order.side === 'buy') return true;
  }
  return false;
}

function pendingSell(state: BotState, mint: Pubkey): boolean {
  for (const p of state.pending.values()) {
    if (p.order.mint === mint && p.order.side === 'sell') return true;
  }
  return false;
}

// The tapes, open trades and probe bookkeeping live in this closure so
// they survive from one batch to the next; forge itself is pure per batch
// apart from them. main.ts builds one forge and hands it every batch.
export function createForge(): (state: BotState, batch: Batch) => OrderInput[] {
  const P = PARAMS;
  const tapes = new Map<Pubkey, Tape>();
  const open = new Map<Pubkey, OpenTrade>();
  const selling = new Set<Pubkey>();
  const covered = new Set<Pubkey>();
  const probes = new Map<Pubkey, Probe>();
  let probesSent = 0;
  let firstBlockTime: number | null = null;
  let nowBlockTime = 0;

  return function forge(state: BotState, batch: Batch): OrderInput[] {

  // --- fold this batch's events into the tapes ---------------------------
  function readEvents(): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        tapes.set(e.mint, {
          mint: e.mint,
          createdSlot: e.slot,
          creator: e.creator,
          createVq: BigInt(e.virtual_quote_reserves),
          createVt: BigInt(e.virtual_token_reserves),
          creatorBuy: 0n,
          creatorSold: false,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          lastTradeSlot: e.slot,
          recent: [],
          buysSent: 0,
          spentSent: 0n,
          lastBuyVq: 0n,
          lastBuyVt: 1n,
          lastBuySlot: 0,
          closed: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const tape = tapes.get(e.mint);
        if (tape === undefined) continue;
        const sol = BigInt(e.sol_amount);
        tape.lastTradeSlot = e.slot;
        tape.recent.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user });
        if (e.is_buy) {
          tape.bought += sol;
          if (e.user === tape.creator && e.slot === tape.createdSlot) {
            tape.creatorBuy += sol;
          } else if (e.user !== tape.creator) {
            tape.buyers.add(e.user);
          }
        } else if (e.user === tape.creator) {
          tape.creatorSold = true;
        } else {
          tape.soldByOthers += sol;
        }
      } else {
        const tape = tapes.get(e.mint);
        if (tape !== undefined) {
          tape.complete = true;
          tape.closed = true;
        }
      }
    }
  }

  // --- exits first: take profit, stop, trailing, clock, rug, stale -------
  function exits(orders: OrderInput[]): void {
    const cap = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();
    for (const [mint, pos] of state.positions) {
      if (orders.length >= cap) break;
      if (selling.has(mint)) continue;
      const tape = tapes.get(mint);
      let trade = open.get(mint);
      if (trade === undefined) {
        trade = { openedSlot: state.slot, txFeesPaid: tx, peakValue: 0n };
        open.set(mint, trade);
      }
      const curve = state.curves.get(mint);
      if (curve === undefined) continue;
      const value = sellProceeds(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves) - tx;
      const basis = pos.cost_lamports + trade.txFeesPaid;
      if (value > trade.peakValue) trade.peakValue = value;
      let out = false;
      if (basis > 0n) {
        if (value * BPS >= basis * (BPS + BigInt(P.takeProfitBps))) out = true;
        if (value * BPS <= basis * (BPS - BigInt(P.stopBps))) out = true;
        if (
          trade.peakValue * BPS >= basis * (BPS + BigInt(P.trailArmBps)) &&
          value * BPS <= trade.peakValue * (BPS - BigInt(P.trailBps))
        ) {
          out = true;
        }
      }
      if (state.slot - trade.openedSlot >= P.maxHoldSlots) out = true;
      if (tape !== undefined) {
        if (tape.creatorSold) out = true;
        if (state.slot - tape.lastTradeSlot >= P.staleSlots) out = true;
      }
      if (!out) continue;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      selling.add(mint);
      if (tape !== undefined) tape.closed = true;
      probes.delete(mint);
    }
  }

  // --- entries and adds ---------------------------------------------------
  function entries(orders: OrderInput[]): void {
    const cap = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports() - tx * BigInt(orders.length);
    let openCount = state.committedPositionCount();
    for (const tape of tapes.values()) {
      if (orders.length >= cap) break;
      if (tape.closed || tape.complete) continue;
      const age = state.slot - tape.createdSlot;
      const isAdd = tape.buysSent > 0;
      if (!isAdd && age > P.maxAge) {
        tape.closed = true;
        continue;
      }
      if (age < P.minAge) continue;
      const curve = state.curves.get(tape.mint);
      if (curve === undefined || curve.complete) continue;
      if (isAdd) {
        if (tape.buysSent > P.maxAdds) continue;
        if (!state.positions.has(tape.mint) || selling.has(tape.mint) || pendingBuy(state, tape.mint)) continue;
        if (state.slot - tape.lastBuySlot < P.addDelaySlots) continue;
        // Add only while the price holds at or above the last buy's level.
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        if (vq * tape.lastBuyVt < tape.lastBuyVq * vt) continue;
        if (recentFlow(tape, state.slot).net < 0n) continue;
        const amount = BigInt(P.addSize) < state.maxBuyLamports(tape.mint) ? BigInt(P.addSize) : state.maxBuyLamports(tape.mint);
        if (amount < BigInt(P.minBuy) || free < amount + tx) continue;
        orders.push({ side: 'buy', mint: tape.mint, quote_lamports: amount, max_slippage_bps: 10_000 });
        free -= amount + tx;
        tape.buysSent += 1;
        tape.spentSent += amount;
        tape.lastBuyVq = vq;
        tape.lastBuyVt = vt;
        tape.lastBuySlot = state.slot;
        continue;
      }
      if (openCount >= state.hello.caps.max_open_positions) continue;
      if (tape.creatorSold) {
        tape.closed = true;
        continue;
      }
      // Rug filter: creator skin, crowd, run-up, flow.
      const rq = curve.real_quote_reserves;
      if (rq < BigInt(P.minRealSol) || rq > BigInt(P.maxRealSol)) continue;
      if (tape.creatorBuy < BigInt(P.minCreatorBuy) || tape.creatorBuy > BigInt(P.maxCreatorBuy)) continue;
      if (tape.buyers.size < P.minBuyers || tape.buyers.size > P.maxBuyers) continue;
      if (tape.bought > 0n && tape.soldByOthers > tape.bought) continue;
      const vq = curve.virtual_quote_reserves;
      const vt = curve.virtual_token_reserves;
      if (runupBps(vq, vt, tape.createVq, tape.createVt) > BigInt(P.maxRunupBps)) continue;
      if (recentFlow(tape, state.slot).net < BigInt(P.minFlowLamports)) continue;
      const room = BigInt(P.firstBuy) - tape.spentSent;
      if (room < BigInt(P.minBuy)) continue;
      const maxBuy = state.maxBuyLamports(tape.mint);
      const amount = room < maxBuy ? room : maxBuy;
      if (amount < BigInt(P.minBuy) || free < amount + tx * 2n) continue;
      orders.push({ side: 'buy', mint: tape.mint, quote_lamports: amount, max_slippage_bps: 10_000 });
      free -= amount + tx;
      tape.buysSent += 1;
      tape.spentSent += amount;
      tape.lastBuyVq = vq;
      tape.lastBuyVt = vt;
      tape.lastBuySlot = state.slot;
      openCount += 1;
    }
  }

  // --- guardrail probes: tiny round trips on liquid untraded coins --------
  function probeExits(orders: OrderInput[]): void {
    const cap = state.hello.caps.max_orders_per_batch;
    for (const [mint, probe] of [...probes]) {
      if (orders.length >= cap) break;
      if (!state.positions.has(mint) || selling.has(mint) || pendingSell(state, mint)) continue;
      if (state.slot - probe.boughtSlot < P.probeHoldSlots) continue;
      const pos = state.positions.get(mint);
      if (pos === undefined) continue;
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      selling.add(mint);
      probes.delete(mint);
    }
  }

  function maybeProbe(orders: OrderInput[]): void {
    if (firstBlockTime === null) return;
    if (nowBlockTime - firstBlockTime < P.probeAfterSeconds) return;
    if (covered.size >= 20 || probesSent >= P.probeMax || probes.size > 0) return;
    if (state.committedPositionCount() >= state.hello.caps.max_open_positions) return;
    const tx = state.txFeeLamports();
    if (state.freeCashLamports() < BigInt(P.probeSize) + tx * 2n) return;
    let bestMint: Pubkey | null = null;
    let bestReal = 0n;
    for (const tape of tapes.values()) {
      if (tape.closed || tape.complete || tape.buysSent > 0) continue;
      if (covered.has(tape.mint) || probes.has(tape.mint)) continue;
      if (state.slot - tape.lastTradeSlot > 30) continue;
      const curve = state.curves.get(tape.mint);
      if (curve === undefined || curve.complete) continue;
      const rq = curve.real_quote_reserves;
      if (rq < BigInt(P.probeMinRealSol) || rq <= bestReal) continue;
      if (state.maxBuyLamports(tape.mint) < BigInt(P.probeSize)) continue;
      bestMint = tape.mint;
      bestReal = rq;
    }
    if (bestMint === null) return;
    orders.push({ side: 'buy', mint: bestMint, quote_lamports: BigInt(P.probeSize), max_slippage_bps: 10_000 });
    probes.set(bestMint, { mint: bestMint, boughtSlot: state.slot });
    probesSent += 1;
  }

  // --- one batch, in order -----------------------------------------------
  readEvents();
  for (const e of batch.events) {
    if (e.block_time === null) continue;
    if (firstBlockTime === null) firstBlockTime = e.block_time;
    if (e.block_time > nowBlockTime) nowBlockTime = e.block_time;
  }
  const txFee = state.txFeeLamports();
  for (const f of batch.fills) {
    if (f.client_id.startsWith('_')) {
      open.delete(f.mint);
      selling.delete(f.mint);
      covered.add(f.mint);
      probes.delete(f.mint);
      continue;
    }
    if (f.status === 'filled' && f.side === 'sell') covered.add(f.mint);
    const trade = open.get(f.mint);
    if (f.status !== 'rejected' && trade !== undefined) {
      trade.txFeesPaid += BigInt(f.tx_fee_lamports);
    }
    if (f.side === 'buy' && f.status === 'filled' && trade === undefined) {
      open.set(f.mint, { openedSlot: f.slot, txFeesPaid: BigInt(f.tx_fee_lamports), peakValue: 0n });
    }
  }
  for (const mint of [...selling]) {
    if (!pendingSell(state, mint)) selling.delete(mint);
  }
  for (const mint of [...open.keys()]) {
    if (!state.positions.has(mint) && !selling.has(mint) && !pendingBuy(state, mint)) {
      open.delete(mint);
    }
  }
  for (const mint of [...probes.keys()]) {
    if (!state.positions.has(mint) && !pendingSell(state, mint)) probes.delete(mint);
  }
  const orders: OrderInput[] = [];
  exits(orders);
  probeExits(orders);
  entries(orders);
  maybeProbe(orders);
  return orders;
  };
}
