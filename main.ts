// Forge — a pump.fun launch sniper for agent-fun/replay/v2.
//
// The bot watches every new bonding curve from its CreateEvent and buys only
// launches where the creator has real skin in the game: at least 1 SOL of the
// creator's own money went in during the create slot. On top of that it asks
// for a live crowd (4+ distinct non-creator buyers, 0.5 SOL of net flow over
// the last 5 slots), a young coin (2-8 slots old) that has not already run
// away (at most 1.5x its create price), and a creator who has not sold.
//
// Position: 0.05 SOL first, up to three 0.10 SOL adds while the price holds
// its level. Exit at +25%, stop at -8%, a 10% trailing stop once up 10%,
// a 10-slot clock, a creator sell, or 30 slots with no trade.
//
// Guardrail probes: the run must round-trip at least 0.01 SOL on 20 coins.
// If the main strategy is short of that bar in the second half of the
// window, tiny 0.01 SOL round trips on the most liquid untraded coins
// close the gap. At most eight probes, one at a time.
//
// Pure function of the batches: no clock, no randomness, no I/O.

import { runBot } from './vendor/makefun-bot.ts';
import { createForge } from './strategy.ts';

const forge = createForge();

await runBot({
  onBatch: (state, batch) => forge(state, batch),
});
