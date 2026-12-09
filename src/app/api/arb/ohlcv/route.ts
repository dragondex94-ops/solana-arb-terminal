import { NextRequest, NextResponse } from 'next/server';
import { cgFetch } from '@/lib/coingecko';

export async function GET(req: NextRequest) {
  try {
    const pool = req.nextUrl.searchParams.get('pool') || '';
    const tf = req.nextUrl.searchParams.get('tf') || '1H';
    if (!pool) {
      return NextResponse.json({ ok: true, closes: [], signal: 'NEUTRAL', volatilityPct: 0 });
    }

    const endpoint =
      tf === '15M'
        ? `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/minute?aggregate=15&limit=28`
        : tf === '4H'
          ? `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/hour?aggregate=4&limit=28`
          : `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/hour?aggregate=1&limit=28`;

    const json = await cgFetch(endpoint, 30);
    const list: number[][] = json?.data?.attributes?.ohlcv_list || [];
    const closes = list
      .slice()
      .reverse()
      .map((row) => Number(row[4]))
      .filter((n) => !Number.isNaN(n) && n > 0);

    let signal: 'BULLISH MOMENTUM' | 'BEARISH PRESSURE' | 'MEAN REVERSION' = 'MEAN REVERSION';
    let volatilityPct = 0;

    if (closes.length >= 6) {
      const min = Math.min(...closes);
      const max = Math.max(...closes);
      volatilityPct = min > 0 ? Number((((max - min) / min) * 100).toFixed(2)) : 0;
      const recentAvg = closes.slice(-4).reduce((a, b) => a + b, 0) / 4;
      const prevAvg = closes.slice(-10, -4).reduce((a, b) => a + b, 0) / Math.max(1, closes.slice(-10, -4).length);
      if (recentAvg > prevAvg * 1.008) signal = 'BULLISH MOMENTUM';
      else if (recentAvg < prevAvg * 0.992) signal = 'BEARISH PRESSURE';
    }

    return NextResponse.json({
      ok: true,
      closes,
      signal,
      volatilityPct,
      attribution: 'Powered by CoinGecko',
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, closes: [], signal: 'NEUTRAL', volatilityPct: 0, error: (error as Error).message },
      { status: 500 },
    );
  }
}
