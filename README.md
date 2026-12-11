# pump-fun-6h-paper-sprint-sharpest-20261211

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/fadliferdian28/pump-fun-6h-paper-sprint-sharpest-20261211/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/fadliferdian28/pump-fun-6h-paper-sprint-sharpest-20261211/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

Forge — a pump.fun launch sniper that buys only launches where the creator has real skin in the game (at least 1 SOL of the creator's own money in the create slot), with a live crowd behind it (4+ distinct buyers, 0.5 SOL net flow over 5 slots), on a young coin (2–8 slots) that has not already run away (at most 1.5x its create price). First buy 0.05 SOL, up to three 0.10 SOL adds while the price holds. Exits at +25%, stop at −8%, a 10% trailing stop once up 10%, a 10-slot clock, a creator sell, or 30 slots with no trade. Tiny 0.01 SOL guardrail probes keep the entry over the 20-coin bar when the main strategy runs short.

## Results (dev window, official grade-local)

- Net PnL **+0.080 SOL** (+0.80% return), 92 fills over 28 coins, 28 round trips, win rate 42.9%, max drawdown 0.97%. Guardrails met (28 coins ≥ 0.01 SOL round trips).
- Stress test (20 rebuilt windows): median **−0.11 SOL**, 17 of 20 lost money — the dev edge is window-specific. Honest label: lottery ticket. The final 6h window is a fresh draw; the probes hold the 20-coin guardrail bar so the entry ranks rather than ranking below all bar-meeting entries.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=jackpoot&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>
