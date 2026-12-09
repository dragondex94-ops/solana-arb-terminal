export interface DexQuote {
  dexName: string;
  poolAddress: string;
  priceUsd: number;
  liquidityUsd: number;
  volume24hUsd: number;
}

export interface SpreadRow {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  priceUsd: number;
  change24hPct: number;
  volume24hUsd: number;
  liquidityUsd: number;
  buys1h: number;
  sells1h: number;
  topPoolAddress: string;
  raydiumPrice: number | null;
  orcaPrice: number | null;
  meteoraPrice: number | null;
  spreadBps: number;
  bestVenue: string;
  bestPriceUsd: number;
  dexQuotes: DexQuote[];
}

export const TRACKED_TOKENS: Array<{ symbol: string; name: string; mint: string; decimals: number }> = [
  { symbol: 'JUP', name: 'Jupiter', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6 },
  { symbol: 'RAY', name: 'Raydium', mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', decimals: 6 },
  { symbol: 'WIF', name: 'dogwifhat', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', decimals: 6 },
  { symbol: 'BONK', name: 'Bonk', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5 },
  { symbol: 'PYTH', name: 'Pyth Network', mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', decimals: 6 },
  { symbol: 'JTO', name: 'Jito', mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', decimals: 9 },
  { symbol: 'RENDER', name: 'Render', mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', decimals: 8 },
];

export function isSolanaAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

function getBaseConfig() {
  const apiKey = process.env.COINGECKO_API_KEY || '';
  const tier = (process.env.COINGECKO_TIER || 'pro').toLowerCase();
  const isPro = tier === 'pro' || tier === 'analyst';
  const baseUrl = isPro
    ? 'https://pro-api.coingecko.com/api/v3'
    : 'https://api.coingecko.com/api/v3';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) {
    headers[isPro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = apiKey;
  }
  return { baseUrl, headers };
}

export async function cgFetch(path: string, revalidate = 25) {
  const { baseUrl, headers } = getBaseConfig();
  const res = await fetch(`${baseUrl}${path}`, {
    headers,
    next: { revalidate },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`CoinGecko API ${res.status}: ${text.slice(0, 140)}`);
  }
  return res.json();
}

export async function fetchTokenSpreadRow(token: {
  symbol: string;
  name: string;
  mint: string;
  decimals?: number;
}): Promise<SpreadRow | null> {
  try {
    const json = await cgFetch(
      `/onchain/networks/solana/tokens/${token.mint}/pools?include=dex,base_token&page=1`,
      25,
    );
    const pools = Array.isArray(json?.data) ? json.data : [];
    const included: Array<{ id: string; attributes?: { name?: string; symbol?: string; decimals?: number } }> =
      Array.isArray(json?.included) ? json.included : [];

    if (pools.length === 0) return null;

    const dexQuotes: DexQuote[] = [];
    for (const p of pools.slice(0, 10)) {
      const a = p.attributes || {};
      const liq = Number(a.reserve_in_usd || 0);
      const price = Number(a.token_price_usd || a.base_token_price_usd || 0);
      const vol = Number(a.volume_usd?.h24 || 0);
      if (liq < 5_000 || price <= 0) continue;
      const dexId = p.relationships?.dex?.data?.id || '';
      const dexObj = included.find((inc) => inc.id === dexId)?.attributes;
      const dexName = String(dexObj?.name || dexId || 'Solana DEX');
      dexQuotes.push({
        dexName,
        poolAddress: String(a.address || ''),
        priceUsd: price,
        liquidityUsd: liq,
        volume24hUsd: vol,
      });
    }

    const topA = pools[0]?.attributes || {};
    const baseId = pools[0]?.relationships?.base_token?.data?.id || '';
    const baseObj = included.find((inc) => inc.id === baseId)?.attributes;

    const findVenuePrice = (keyword: string) => {
      const match = dexQuotes.find((q) => q.dexName.toLowerCase().includes(keyword));
      return match ? match.priceUsd : null;
    };

    const raydiumPrice = findVenuePrice('raydium');
    const orcaPrice = findVenuePrice('orca');
    const meteoraPrice = findVenuePrice('meteora');

    const venuePrices = dexQuotes.slice(0, 5).map((q) => q.priceUsd);
    let spreadBps = 0;
    let bestVenue = dexQuotes[0]?.dexName || 'Solana DEX';
    let bestPriceUsd = Number(topA.token_price_usd || topA.base_token_price_usd || 0);

    if (venuePrices.length >= 2) {
      const minP = Math.min(...venuePrices);
      const maxP = Math.max(...venuePrices);
      if (minP > 0) {
        spreadBps = Math.round(((maxP - minP) / minP) * 10_000);
      }
      const cheapest = dexQuotes.slice(0, 5).reduce((a, b) => (b.priceUsd < a.priceUsd ? b : a));
      bestVenue = cheapest.dexName;
      bestPriceUsd = cheapest.priceUsd;
    }

    return {
      symbol: String(baseObj?.symbol || token.symbol).toUpperCase(),
      name: String(baseObj?.name || token.name),
      mint: token.mint,
      decimals: Number(baseObj?.decimals ?? token.decimals ?? 6),
      priceUsd: Number(topA.token_price_usd || topA.base_token_price_usd || bestPriceUsd),
      change24hPct: Number(topA.price_change_percentage?.h24 || 0),
      volume24hUsd: dexQuotes.reduce((s, q) => s + q.volume24hUsd, 0),
      liquidityUsd: dexQuotes.reduce((s, q) => s + q.liquidityUsd, 0),
      buys1h: Number(topA.transactions?.h1?.buys || 0),
      sells1h: Number(topA.transactions?.h1?.sells || 0),
      topPoolAddress: String(topA.address || dexQuotes[0]?.poolAddress || ''),
      raydiumPrice,
      orcaPrice,
      meteoraPrice,
      spreadBps,
      bestVenue,
      bestPriceUsd,
      dexQuotes: dexQuotes.slice(0, 5),
    };
  } catch {
    return null;
  }
}
