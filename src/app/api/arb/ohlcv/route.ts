import { NextRequest, NextResponse } from 'next/server';
import { cgFetch } from '@/lib/coingecko';

export interface CandlePoint {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export async function GET(req: NextRequest) {
  try {
    const pool = req.nextUrl.searchParams.get('pool') || '';
    const tf = req.nextUrl.searchParams.get('tf') || '1H';
    if (!pool) {
      return NextResponse.json({
        ok: true,
        candles: [],
        closes: [],
        signal: 'NEUTRAL',
        volatilityPct: 0,
      });
    }

    const endpoint =
      tf === '15M'
        ? `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/minute?aggregate=15&limit=24`
        : tf === '4H'
          ? `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/hour?aggregate=4&limit=24`
          : `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/hour?aggregate=1&limit=24`;

    const json = await cgFetch(endpoint, 30);
    const list: number[][] = json?.data?.attributes?.ohlcv_list || [];
    const candles: CandlePoint[] = list
      .slice()
      .reverse()
      .map((row) => ({
        t: Number(row[0] || 0),
        o: Number(row[1] || 0),
        h: Number(row[2] || 0),
        l: Number(row[3] || 0),
        c: Number(row[4] || 0),
        v: Number(row[5] || 0),
      }))
      .filter((pt) => pt.o > 0 && pt.h > 0 && pt.l > 0 && pt.c > 0);

    const closes = candles.map((pt) => pt.c);

    let signal: 'BULLISH MOMENTUM' | 'BEARISH PRESSURE' | 'MEAN REVERSION' = 'MEAN REVERSION';
    let volatilityPct = 0;

    if (candles.length >= 6) {
      const min = Math.min(...candles.map((pt) => pt.l));
      const max = Math.max(...candles.map((pt) => pt.h));
      volatilityPct = min > 0 ? Number((((max - min) / min) * 100).toFixed(2)) : 0;
      const recentAvg = closes.slice(-4).reduce((a, b) => a + b, 0) / 4;
      const prevSlice = closes.slice(-10, -4);
      const prevAvg =
        prevSlice.reduce((a, b) => a + b, 0) / Math.max(1, prevSlice.length);
      if (recentAvg > prevAvg * 1.008) signal = 'BULLISH MOMENTUM';
      else if (recentAvg < prevAvg * 0.992) signal = 'BEARISH PRESSURE';
    }

    return NextResponse.json({
      ok: true,
      candles,
      closes,
      signal,
      volatilityPct,
      attribution: 'Powered by CoinGecko',
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        candles: [],
        closes: [],
        signal: 'NEUTRAL',
        volatilityPct: 0,
        error: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
