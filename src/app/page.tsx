'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { VersionedTransaction } from '@solana/web3.js';
import type { SpreadRow } from '@/lib/coingecko';

interface CandlePoint {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

interface JupiterQuote {
  outAmount: string;
  priceImpactPct?: string;
  routePlan?: Array<{ swapInfo?: { label?: string } }>;
}

interface SolanaProvider {
  publicKey?: { toString(): string };
  connect: () => Promise<{ publicKey?: { toString(): string } } | boolean | void>;
  disconnect?: () => Promise<void>;
  signAndSendTransaction: (
    tx: VersionedTransaction,
  ) => Promise<{ signature: string }>;
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const JUP_HOSTS = ['https://api.jup.ag/swap/v1', 'https://lite-api.jup.ag/swap/v1'];

function fmtPrice(n: number | null): string {
  if (n === null || !n || Number.isNaN(n)) return '—';
  if (n >= 1) return `$${n.toFixed(4)}`;
  if (n >= 0.001) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(7)}`;
}

function fmtCompact(n: number): string {
  if (!n || Number.isNaN(n)) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export default function TradingTerminal() {
  const [rows, setRows] = useState<SpreadRow[]>([]);
  const [selectedMint, setSelectedMint] = useState<string>('');
  const [solPrice, setSolPrice] = useState<number>(60);
  const [solChange, setSolChange] = useState<number>(0);
  const [loadingMatrix, setLoadingMatrix] = useState(true);
  const [searchQ, setSearchQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [tf, setTf] = useState<'15M' | '1H' | '4H'>('1H');
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [signal, setSignal] = useState<string>('MEAN REVERSION');
  const [volatilityPct, setVolatilityPct] = useState<number>(0);

  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [tokenBalance, setTokenBalance] = useState<number | null>(null);
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [sizeSol, setSizeSol] = useState<number>(0.1);
  const [sellTokenAmt, setSellTokenAmt] = useState<string>('100');
  const [slippageBps, setSlippageBps] = useState<number>(50);
  const [quote, setQuote] = useState<JupiterQuote | null>(null);
  const [quoteHost, setQuoteHost] = useState<string>(JUP_HOSTS[0]);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [execLoading, setExecLoading] = useState(false);
  const [execMsg, setExecMsg] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);

  const selectedRow = useMemo(
    () => rows.find((r) => r.mint === selectedMint) || rows[0] || null,
    [rows, selectedMint],
  );

  const loadMatrix = useCallback(async () => {
    setLoadingMatrix(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/arb/matrix');
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'Failed to load spread matrix');
      const incoming: SpreadRow[] = json.rows || [];
      setRows((prev) => {
        const defaultMints = new Set(incoming.map((r) => r.mint));
        const customRows = prev.filter((r) => !defaultMints.has(r.mint));
        return [...customRows, ...incoming];
      });
      setSolPrice(json.solPrice || 60);
      setSolChange(json.solChange24h || 0);
      if (incoming.length) {
        setSelectedMint((prev) => prev || incoming[0].mint);
      }
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setLoadingMatrix(false);
    }
  }, []);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  useEffect(() => {
    if (!selectedRow?.topPoolAddress) return;
    fetch(
      `/api/arb/ohlcv?pool=${encodeURIComponent(selectedRow.topPoolAddress)}&tf=${tf}`,
    )
      .then((r) => r.json())
      .then((j) => {
        if (j.ok) {
          setCandles(Array.isArray(j.candles) ? j.candles : []);
          setSignal(j.signal || 'MEAN REVERSION');
          setVolatilityPct(j.volatilityPct || 0);
        }
      })
      .catch(() => {});
  }, [selectedRow?.topPoolAddress, tf]);

  const fetchLiveQuote = useCallback(async () => {
    if (!selectedRow) return;
    setQuoteLoading(true);
    const inputMint = side === 'BUY' ? SOL_MINT : selectedRow.mint;
    const outputMint = side === 'BUY' ? selectedRow.mint : SOL_MINT;
    const parsedSell = Math.max(0, Number(sellTokenAmt) || 0);
    const amount =
      side === 'BUY'
        ? Math.round(sizeSol * 1e9)
        : Math.max(
            1,
            Math.round(parsedSell * Math.pow(10, selectedRow.decimals)),
          );
    const params = `inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}`;
    for (const host of JUP_HOSTS) {
      try {
        const r = await fetch(`${host}/quote?${params}`);
        if (!r.ok) continue;
        const data = (await r.json()) as JupiterQuote & { error?: string };
        if (data?.outAmount && !data.error) {
          setQuote(data);
          setQuoteHost(host);
          setQuoteLoading(false);
          return;
        }
      } catch {}
    }
    setQuote(null);
    setQuoteLoading(false);
  }, [selectedRow, side, sizeSol, sellTokenAmt, slippageBps]);

  useEffect(() => {
    fetchLiveQuote();
  }, [fetchLiveQuote]);

  const getProvider = (): SolanaProvider | null => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      solana?: SolanaProvider;
      solflare?: SolanaProvider;
      phantom?: { solana?: SolanaProvider };
    };
    return w.phantom?.solana || w.solflare || w.solana || null;
  };

  const loadBalance = useCallback(async (addr: string, mint?: string) => {
    try {
      const q = mint
        ? `/api/rpc/balance?address=${encodeURIComponent(addr)}&mint=${encodeURIComponent(mint)}`
        : `/api/rpc/balance?address=${encodeURIComponent(addr)}`;
      const res = await fetch(q);
      const json = await res.json();
      if (json.ok && typeof json.sol === 'number') {
        setSolBalance(json.sol);
        if (typeof json.tokenBalance === 'number') {
          setTokenBalance(json.tokenBalance);
          if (json.tokenBalance > 0) {
            setSellTokenAmt(
              json.tokenBalance >= 100
                ? json.tokenBalance.toFixed(2)
                : json.tokenBalance.toFixed(4),
            );
          }
        } else if (mint) {
          setTokenBalance(0);
        }
      } else {
        setSolBalance(null);
      }
    } catch {
      setSolBalance(null);
    }
  }, []);

  useEffect(() => {
    if (walletAddr && selectedRow?.mint) {
      loadBalance(walletAddr, selectedRow.mint);
    }
  }, [walletAddr, selectedRow?.mint, loadBalance]);

  const handleWallet = async () => {
    const provider = getProvider();
    if (!provider) {
      setErrorMsg('Install Solflare or Phantom browser extension to execute swaps.');
      return;
    }
    if (walletAddr) {
      await provider.disconnect?.().catch(() => {});
      setWalletAddr(null);
      setSolBalance(null);
      setTokenBalance(null);
      return;
    }
    try {
      const res = await provider.connect();
      const pk =
        typeof res === 'object' && res !== null && res.publicKey
          ? res.publicKey
          : provider.publicKey;
      if (!pk) throw new Error('Wallet public key missing');
      const addr = pk.toString();
      setWalletAddr(addr);
      loadBalance(addr, selectedRow?.mint);
      setErrorMsg(null);
    } catch (e) {
      setErrorMsg((e as Error).message);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQ.trim();
    if (!q) return;
    setSearching(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/arb/matrix?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!json.ok || !json.customRow) throw new Error(json.error || 'Token not found');
      const custom: SpreadRow = json.customRow;
      setRows((prev) => {
        const exists = prev.some((x) => x.mint === custom.mint);
        return exists ? prev.map((x) => (x.mint === custom.mint ? custom : x)) : [custom, ...prev];
      });
      setSelectedMint(custom.mint);
      setSearchQ('');
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const handleExecuteSwap = async () => {
    if (!selectedRow) return;
    if (!walletAddr) {
      await handleWallet();
      return;
    }
    const provider = getProvider();
    if (!provider) return;
    setExecLoading(true);
    setExecMsg(null);
    setTxSig(null);
    try {
      const inputMint = side === 'BUY' ? SOL_MINT : selectedRow.mint;
      const outputMint = side === 'BUY' ? selectedRow.mint : SOL_MINT;
      const parsedSell = Math.max(0, Number(sellTokenAmt) || 0);
      const amount =
        side === 'BUY'
          ? Math.round(sizeSol * 1e9)
          : Math.max(
              1,
              Math.round(parsedSell * Math.pow(10, selectedRow.decimals)),
            );
      const qRes = await fetch(
        `${quoteHost}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}`,
      );
      const liveQuote = await qRes.json();
      if (!liveQuote?.outAmount) throw new Error('No Jupiter route available');

      const sRes = await fetch(`${quoteHost}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteResponse: liveQuote,
          userPublicKey: walletAddr,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: 'auto',
        }),
      });
      const sJson = await sRes.json();
      if (!sRes.ok || !sJson.swapTransaction) {
        throw new Error(sJson.error || 'Swap build failed');
      }

      const tx = VersionedTransaction.deserialize(base64ToUint8Array(sJson.swapTransaction));
      const { signature } = await provider.signAndSendTransaction(tx);
      setTxSig(signature);
      setExecMsg('Trade executed on Solana Mainnet!');
      loadBalance(walletAddr, selectedRow.mint);
    } catch (e) {
      setExecMsg(`Cancelled / Error: ${(e as Error).message}`);
    } finally {
      setExecLoading(false);
    }
  };

  const totalDexVol = useMemo(
    () => rows.reduce((s, r) => s + r.volume24hUsd, 0),
    [rows],
  );
  const avgSpreadBps = useMemo(() => {
    if (rows.length === 0) return 0;
    return Math.round(rows.reduce((s, r) => s + r.spreadBps, 0) / rows.length);
  }, [rows]);

  const candleLayout = useMemo(() => {
    if (candles.length === 0) return { items: [], minPrice: 0, maxPrice: 0 };
    const lows = candles.map((c) => c.l);
    const highs = candles.map((c) => c.h);
    const minPrice = Math.min(...lows);
    const maxPrice = Math.max(...highs);
    const span = maxPrice - minPrice || minPrice * 0.01 || 1;
    const w = 600;
    const h = 150;
    const padY = 12;
    const plotH = h - padY * 2;
    const step = w / candles.length;
    const bodyW = Math.max(6, Math.min(20, step * 0.58));

    const toY = (price: number) => padY + ((maxPrice - price) / span) * plotH;

    const items = candles.map((c, idx) => {
      const cx = idx * step + step / 2;
      const yHigh = toY(c.h);
      const yLow = toY(c.l);
      const yOpen = toY(c.o);
      const yClose = toY(c.c);
      const yTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(3, Math.abs(yClose - yOpen));
      const up = c.c >= c.o;
      return {
        key: `${c.t}-${idx}`,
        cx,
        yHigh,
        yLow,
        yTop,
        bodyW,
        bodyH,
        color: up ? '#10b981' : '#f43f5e',
      };
    });

    return { items, minPrice, maxPrice };
  }, [candles]);

  const estimatedOut = useMemo(() => {
    if (!selectedRow || !quote?.outAmount) return '—';
    const dec = side === 'BUY' ? selectedRow.decimals : 9;
    const val = Number(quote.outAmount) / Math.pow(10, dec);
    return val >= 100 ? val.toFixed(2) : val >= 1 ? val.toFixed(3) : val.toFixed(5);
  }, [quote, selectedRow, side]);

  const arbStats = useMemo(() => {
    if (!selectedRow) return { savingsPct: '0.00%', netBps: 0, netUsd: '0.00' };
    const savingsPct = `${(selectedRow.spreadBps / 100).toFixed(2)}%`;
    const netBps = Math.max(0, selectedRow.spreadBps - 10);
    const netUsd = (sizeSol * solPrice * (netBps / 10_000)).toFixed(2);
    return { savingsPct, netBps, netUsd };
  }, [selectedRow, sizeSol, solPrice]);

  const topOpportunities = useMemo(
    () => rows.slice().sort((a, b) => b.spreadBps - a.spreadBps).slice(0, 3),
    [rows],
  );

  return (
    <div className="min-h-screen term-bg px-4 sm:px-6 py-4">
      <div className="max-w-7xl mx-auto space-y-4">
        {/* Top Terminal Bar */}
        <header className="term-panel rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-emerald-400 flex items-center justify-center font-black text-slate-950 text-xl shadow-lg shadow-blue-500/20">
              Δ
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight text-white">
                  Solana Spread &amp; Momentum Terminal
                </h1>
                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30">
                  Trading &amp; Markets
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Cross-DEX Arbitrage Spreads, Candlesticks &amp; Smart Jupiter Execution • Powered by CoinGecko
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden md:flex items-center gap-4 text-xs font-mono text-slate-300 bg-slate-950/85 border border-slate-800 px-3.5 py-2 rounded-xl">
              <span>
                SOL: <strong className="text-emerald-400">${solPrice.toFixed(2)}</strong>{' '}
                <span className={solChange >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  ({solChange >= 0 ? '+' : ''}{solChange.toFixed(1)}%)
                </span>
              </span>
              <span>Tracked Vol: <strong className="text-blue-300">{fmtCompact(totalDexVol)}</strong></span>
              <span>Avg Spread: <strong className="text-emerald-300">{avgSpreadBps} bps</strong></span>
            </div>

            <button
              type="button"
              onClick={handleWallet}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition ${
                walletAddr
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-blue-500 hover:bg-blue-400 text-white border-blue-400'
              }`}
            >
              {walletAddr
                ? `${walletAddr.slice(0, 4)}...${walletAddr.slice(-4)}${
                    solBalance !== null ? ` • ${solBalance.toFixed(3)} SOL` : ''
                  }`
                : 'Connect Wallet'}
            </button>
          </div>
        </header>

        {/* Search + Top Spread Alerts */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleSearch} className="lg:col-span-5 term-panel rounded-2xl p-3.5 flex gap-2">
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Add any Solana CA or ticker to spread scanner..."
              className="flex-1 bg-slate-950/90 border border-slate-800 focus:border-blue-400 rounded-xl px-3.5 py-2 text-xs text-white font-mono outline-none"
            />
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2 rounded-xl bg-blue-500 hover:bg-blue-400 text-white text-xs font-extrabold shrink-0"
            >
              {searching ? '...' : 'Add Pair'}
            </button>
          </form>

          <div className="lg:col-span-7 term-panel rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
              Top Live Spreads:
            </span>
            <div className="flex flex-wrap gap-2">
              {topOpportunities.map((op) => (
                <button
                  key={op.mint}
                  type="button"
                  onClick={() => setSelectedMint(op.mint)}
                  className="px-3 py-1.5 rounded-lg bg-slate-950/90 hover:bg-blue-500/20 border border-slate-800 text-xs font-mono text-slate-200 transition"
                >
                  <strong className="text-white">{op.symbol}</strong>{' '}
                  <span className="text-emerald-400 font-bold">{op.spreadBps} bps</span>{' '}
                  <span className="text-blue-300">({op.bestVenue})</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {errorMsg ? (
          <div className="rounded-xl p-3 bg-rose-500/15 border border-rose-500/40 text-xs font-semibold text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {/* Main 12-Col Terminal */}
        <main className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 8 Cols: Spread Matrix + Candlestick Momentum Chart */}
          <section className="lg:col-span-8 space-y-4">
            <div className="term-panel rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-blue-300">
                    Cross-DEX Liquidity &amp; Spread Matrix
                  </h2>
                  <p className="text-xs text-slate-400">
                    Live pool prices aggregated from CoinGecko Onchain API — click a row to trade
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadMatrix}
                  disabled={loadingMatrix}
                  className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200"
                >
                  {loadingMatrix ? 'Syncing...' : 'Refresh Pools ↻'}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-400 border-b border-slate-800 uppercase text-[11px]">
                    <tr>
                      <th className="py-2 pr-3">Pair</th>
                      <th className="py-2 pr-3">Raydium</th>
                      <th className="py-2 pr-3">Orca</th>
                      <th className="py-2 pr-3">Meteora</th>
                      <th className="py-2 pr-3">Spread</th>
                      <th className="py-2 pr-3">Best Venue</th>
                      <th className="py-2">24H Vol</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {rows.map((r) => {
                      const active = selectedRow?.mint === r.mint;
                      return (
                        <tr
                          key={r.mint}
                          onClick={() => setSelectedMint(r.mint)}
                          className={`cursor-pointer transition ${
                            active ? 'bg-blue-500/15' : 'hover:bg-slate-900/60'
                          }`}
                        >
                          <td className="py-2.5 pr-3 font-extrabold text-white">
                            {r.symbol}/USD{' '}
                            <span className={r.change24hPct >= 0 ? 'text-emerald-400 text-[10px]' : 'text-rose-400 text-[10px]'}>
                              {r.change24hPct >= 0 ? '+' : ''}{r.change24hPct.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">{fmtPrice(r.raydiumPrice)}</td>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">{fmtPrice(r.orcaPrice)}</td>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">{fmtPrice(r.meteoraPrice)}</td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-emerald-400">{r.spreadBps} bps</td>
                          <td className="py-2.5 pr-3 font-bold text-blue-300">{r.bestVenue}</td>
                          <td className="py-2.5 font-mono text-slate-400">{fmtCompact(r.volume24hUsd)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* OHLCV Candlestick Momentum Chart */}
            {selectedRow ? (
              <div className="term-panel rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-lg font-black text-white">{selectedRow.symbol} / USD</span>
                      <span className="text-sm font-mono font-bold text-emerald-400">
                        {fmtPrice(selectedRow.priceUsd)}
                      </span>
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded border ${
                          signal.includes('BULLISH')
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                            : signal.includes('BEARISH')
                              ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                              : 'bg-blue-500/15 text-blue-300 border-blue-400/30'
                        }`}
                      >
                        {signal}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 font-mono mt-0.5">
                      Best Venue: {selectedRow.bestVenue} ({fmtPrice(selectedRow.bestPriceUsd)}) • Spread: {selectedRow.spreadBps} bps • Range Vol: {volatilityPct}%
                    </p>
                  </div>

                  <div className="flex gap-1.5 text-xs font-bold">
                    {(['15M', '1H', '4H'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTf(t)}
                        className={`px-2.5 py-1 rounded-lg border transition ${
                          tf === t
                            ? 'bg-blue-500 text-white border-blue-400'
                            : 'bg-slate-900 text-slate-400 border-slate-800'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-950/85 border border-slate-800/90 p-3 relative">
                  <div className="flex justify-between text-[10px] font-mono text-slate-500 mb-1">
                    <span>High: {fmtPrice(candleLayout.maxPrice || selectedRow.priceUsd)}</span>
                    <span>Low: {fmtPrice(candleLayout.minPrice || selectedRow.priceUsd)}</span>
                  </div>
                  <svg className="w-full h-44" viewBox="0 0 600 150" preserveAspectRatio="none">
                    <line x1="0" y1="37" x2="600" y2="37" stroke="rgba(148,163,184,0.12)" strokeDasharray="4 4" />
                    <line x1="0" y1="75" x2="600" y2="75" stroke="rgba(148,163,184,0.12)" strokeDasharray="4 4" />
                    <line x1="0" y1="113" x2="600" y2="113" stroke="rgba(148,163,184,0.12)" strokeDasharray="4 4" />
                    {candleLayout.items.map((c) => (
                      <g key={c.key}>
                        <line
                          x1={c.cx}
                          x2={c.cx}
                          y1={c.yHigh}
                          y2={c.yLow}
                          stroke={c.color}
                          strokeWidth="2"
                        />
                        <rect
                          x={c.cx - c.bodyW / 2}
                          y={c.yTop}
                          width={c.bodyW}
                          height={c.bodyH}
                          rx="2"
                          fill={c.color}
                        />
                      </g>
                    ))}
                  </svg>
                </div>
              </div>
            ) : null}
          </section>

          {/* Right 4 Cols: Execution Ticket + Arb Profit Edge */}
          <aside className="lg:col-span-4 term-panel rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-emerald-300">
                  Smart Execution Ticket
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                  JUPITER V1
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setSide('BUY')}
                  className={`py-2 rounded-lg text-xs font-extrabold transition ${
                    side === 'BUY' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  BUY {selectedRow?.symbol || 'TOKEN'}
                </button>
                <button
                  type="button"
                  onClick={() => setSide('SELL')}
                  className={`py-2 rounded-lg text-xs font-extrabold transition ${
                    side === 'SELL' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  SELL {selectedRow?.symbol || 'TOKEN'}
                </button>
              </div>

              <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-2.5">
                <div className="flex justify-between text-xs text-slate-400 font-bold">
                  <span>{side === 'BUY' ? 'SIZE (SOL)' : `SELL AMOUNT (${selectedRow?.symbol || 'TOKEN'})`}</span>
                  <span>
                    {side === 'BUY'
                      ? solBalance !== null
                        ? `Bal: ${solBalance.toFixed(4)} SOL`
                        : ''
                      : tokenBalance !== null
                        ? `Bal: ${tokenBalance >= 100 ? tokenBalance.toFixed(2) : tokenBalance.toFixed(4)} ${selectedRow?.symbol || ''}`
                        : ''}
                  </span>
                </div>
                {side === 'BUY' ? (
                  <>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0.001"
                        value={sizeSol}
                        onChange={(e) => setSizeSol(Math.max(0.001, Number(e.target.value) || 0))}
                        className="w-full bg-transparent text-2xl font-black font-mono text-white outline-none"
                      />
                      <span className="text-sm font-bold text-slate-400">SOL</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[0.05, 0.1, 0.25, 0.5].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setSizeSol(amt)}
                          className={`py-1.5 rounded-lg text-xs font-bold border ${
                            sizeSol === amt
                              ? 'bg-blue-500 border-blue-400 text-white'
                              : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          {amt}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={sellTokenAmt}
                        onChange={(e) => setSellTokenAmt(e.target.value)}
                        className="w-full bg-transparent text-2xl font-black font-mono text-white outline-none"
                      />
                      <span className="text-sm font-bold text-slate-400">{selectedRow?.symbol || ''}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[25, 50, 75, 100].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            const bal = tokenBalance || 0;
                            const val = (bal * pct) / 100;
                            setSellTokenAmt(val >= 100 ? val.toFixed(2) : val.toFixed(4));
                          }}
                          className="py-1.5 rounded-lg text-xs font-bold border bg-slate-900 hover:bg-rose-500/20 border-slate-700 text-slate-200"
                        >
                          {pct === 100 ? 'MAX' : `${pct}%`}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-bold">Max Slippage</span>
                <div className="flex gap-1.5">
                  {[
                    { label: '0.3%', bps: 30 },
                    { label: '0.5%', bps: 50 },
                    { label: '1.0%', bps: 100 },
                  ].map((s) => (
                    <button
                      key={s.bps}
                      type="button"
                      onClick={() => setSlippageBps(s.bps)}
                      className={`px-2.5 py-1 rounded-lg border font-bold ${
                        slippageBps === s.bps
                          ? 'bg-blue-500 border-blue-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              {selectedRow ? (
                <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Estimated Output</span>
                    <span className="font-mono font-extrabold text-emerald-400">
                      {quoteLoading
                        ? 'Quoting...'
                        : `≈ ${estimatedOut} ${side === 'BUY' ? selectedRow.symbol : 'SOL'}`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Best DEX Savings</span>
                    <span className="font-mono font-bold text-blue-300">
                      +{arbStats.savingsPct} on {selectedRow.bestVenue}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Est. Net Arb Edge (after fees)</span>
                    <span className="font-mono font-bold text-emerald-300">
                      +${arbStats.netUsd} ({arbStats.netBps} bps)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Router / Impact</span>
                    <span className="text-slate-300 font-mono">
                      {quote?.routePlan?.[0]?.swapInfo?.label || 'Jupiter'} •{' '}
                      {quote?.priceImpactPct
                        ? `${(Number(quote.priceImpactPct) * 100).toFixed(2)}%`
                        : '0.00%'}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={execLoading || !selectedRow}
                onClick={handleExecuteSwap}
                className={`w-full py-3.5 rounded-xl font-extrabold text-sm transition ${
                  side === 'BUY'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
                }`}
              >
                {execLoading
                  ? 'Waiting for Wallet...'
                  : walletAddr
                    ? side === 'BUY'
                      ? `Buy ${selectedRow?.symbol || ''} (${sizeSol} SOL) →`
                      : `Sell ${sellTokenAmt || '0'} ${selectedRow?.symbol || ''} → SOL →`
                    : 'Connect Wallet to Trade'}
              </button>

              {execMsg ? (
                <div className="rounded-xl p-3 text-xs font-bold text-center bg-blue-500/15 border border-blue-400/40 text-blue-200">
                  {execMsg}
                </div>
              ) : null}

              {txSig ? (
                <a
                  href={`https://solscan.io/tx/${txSig}`}
                  target="_blank"
                  rel="noreferrer"
                  className="block w-full text-center py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-xs font-extrabold text-emerald-300"
                >
                  View on Solscan ({txSig.slice(0, 8)}...) →
                </a>
              ) : null}
            </div>
          </aside>
        </main>

        <footer className="text-center text-xs text-slate-500 pt-2">
          Solana Spread &amp; Momentum Terminal • Cross-DEX Pool &amp; OHLCV Data Powered by CoinGecko
        </footer>
      </div>
    </div>
  );
}
