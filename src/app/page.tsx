'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Connection, VersionedTransaction } from '@solana/web3.js';
import type { SpreadRow } from '@/lib/coingecko';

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
  const [closes, setCloses] = useState<number[]>([]);
  const [signal, setSignal] = useState<string>('MEAN REVERSION');
  const [volatilityPct, setVolatilityPct] = useState<number>(0);

  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [sizeSol, setSizeSol] = useState<number>(0.1);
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
      setRows(json.rows || []);
      setSolPrice(json.solPrice || 60);
      setSolChange(json.solChange24h || 0);
      if (json.rows?.length && !selectedMint) {
        setSelectedMint(json.rows[0].mint);
      }
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setLoadingMatrix(false);
    }
  }, [selectedMint]);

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
          setCloses(j.closes || []);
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
    const amount =
      side === 'BUY'
        ? Math.round(sizeSol * 1e9)
        : Math.max(
            1,
            Math.round(
              ((sizeSol * solPrice) / Math.max(0.0000001, selectedRow.priceUsd)) *
                Math.pow(10, selectedRow.decimals),
            ),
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
  }, [selectedRow, side, sizeSol, solPrice, slippageBps]);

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

  const loadBalance = useCallback(async (addr: string) => {
    try {
      const conn = new Connection('https://api.mainnet-beta.solana.com', 'confirmed');
      const { PublicKey } = await import('@solana/web3.js');
      const lamports = await conn.getBalance(new PublicKey(addr));
      setSolBalance(lamports / 1e9);
    } catch {
      setSolBalance(null);
    }
  }, []);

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
      loadBalance(addr);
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
      const amount =
        side === 'BUY'
          ? Math.round(sizeSol * 1e9)
          : Math.max(
              1,
              Math.round(
                ((sizeSol * solPrice) / Math.max(0.0000001, selectedRow.priceUsd)) *
                  Math.pow(10, selectedRow.decimals),
              ),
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
      loadBalance(walletAddr);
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

  const chartSvg = useMemo(() => {
    const pts = closes.length >= 2 ? closes : [1, 1];
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const coords = pts.map((v, i) => {
      const x = (i / Math.max(1, pts.length - 1)) * 600;
      const y = 128 - ((v - min) / span) * 108;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const line = coords.join(' ');
    const area = `0,140 ${line} 600,140`;
    return { line, area };
  }, [closes]);

  const estimatedOut = useMemo(() => {
    if (!selectedRow || !quote?.outAmount) return '—';
    const dec = side === 'BUY' ? selectedRow.decimals : 9;
    const val = Number(quote.outAmount) / Math.pow(10, dec);
    return val >= 100 ? val.toFixed(2) : val >= 1 ? val.toFixed(3) : val.toFixed(5);
  }, [quote, selectedRow, side]);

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
                Cross-DEX Arbitrage Spreads (Raydium vs Orca vs Meteora) • Powered by CoinGecko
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
          {/* Left 8 Cols: Spread Matrix + Momentum Chart */}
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

            {/* OHLCV Momentum Chart */}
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

                <div className="rounded-xl bg-slate-950/85 border border-slate-800/90 p-3">
                  <svg className="w-full h-40" viewBox="0 0 600 140" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id="arbGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={selectedRow.change24hPct >= 0 ? '#10b981' : '#f43f5e'} stopOpacity="0.35" />
                        <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <polygon fill="url(#arbGrad)" points={chartSvg.area} />
                    <polyline
                      fill="none"
                      stroke={selectedRow.change24hPct >= 0 ? '#10b981' : '#f43f5e'}
                      strokeWidth="3"
                      points={chartSvg.line}
                    />
                  </svg>
                </div>
              </div>
            ) : null}
          </section>

          {/* Right 4 Cols: Execution Ticket */}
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
                  <span>{side === 'BUY' ? 'SIZE (SOL)' : 'EQUIVALENT SIZE (SOL)'}</span>
                  <span>{solBalance !== null ? `Bal: ${solBalance.toFixed(4)} SOL` : ''}</span>
                </div>
                <div className="text-2xl font-black font-mono text-white">{sizeSol} SOL</div>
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
                    <span className="text-slate-400">Best DEX Venue</span>
                    <span className="font-mono font-bold text-blue-300">
                      {selectedRow.bestVenue} ({selectedRow.spreadBps} bps spread)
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
                      : `Sell ${selectedRow?.symbol || ''} → SOL →`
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
