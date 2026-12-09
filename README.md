# Solana Spread & Momentum Terminal

**Institutional cross-DEX spread scanner (Raydium vs Orca vs Meteora), multi-timeframe OHLCV momentum signals, and slippage-protected Jupiter V1 execution on Solana.**

Built for the **Long Tail Hackathon: Trading & Financial Markets with CoinGecko Data**.

---

## Key Features
- **Cross-DEX Spread Matrix:** Compares live pool pricing across Raydium, Orca, and Meteora via CoinGecko Onchain API, computing real-time spread in basis points (`bps`) and surfacing the best execution venue.
- **Multi-Timeframe OHLCV & Momentum Signals:** Fetches `15M`, `1H`, and `4H` OHLCV data from CoinGecko to compute range volatility and `BULLISH MOMENTUM / MEAN REVERSION / BEARISH PRESSURE` signals.
- **Smart Execution Ticket (Buy & Sell):** Connects to Solflare/Phantom, configures custom slippage (`0.3%`, `0.5%`, `1.0%`), fetches live Jupiter V1 routes, and executes real Mainnet swaps with Solscan verification.
- **Custom CA Scanner:** Paste any Solana token mint address or ticker to immediately add it to the spread matrix.

---

## CoinGecko API Integration
All CoinGecko requests execute server-side in `/api/arb/matrix` and `/api/arb/ohlcv` with `20s–30s` caching—zero API keys are exposed client-side.

## Setup & Deploy

```bash
npm install
cp .env.example .env.local
# Add COINGECKO_API_KEY and COINGECKO_TIER=pro
npm run dev
```
