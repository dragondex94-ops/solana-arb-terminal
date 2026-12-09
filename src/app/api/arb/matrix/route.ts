import { NextRequest, NextResponse } from 'next/server';
import {
  cgFetch,
  fetchTokenSpreadRow,
  isSolanaAddress,
  TRACKED_TOKENS,
} from '@/lib/coingecko';

export async function GET(req: NextRequest) {
  try {
    const customQ = (req.nextUrl.searchParams.get('q') || '').trim();
    if (customQ) {
      let mint = customQ;
      if (!isSolanaAddress(customQ)) {
        const searchJson = await cgFetch(
          `/onchain/search/pools?query=${encodeURIComponent(customQ)}&network=solana&include=base_token`,
          60,
        );
        const baseId: string | undefined =
          searchJson?.data?.[0]?.relationships?.base_token?.data?.id;
        if (!baseId) {
          return NextResponse.json(
            { ok: false, error: `Token "${customQ}" not found on Solana` },
            { status: 404 },
          );
        }
        mint = baseId.replace('solana_', '');
      }
      const customRow = await fetchTokenSpreadRow({
        symbol: customQ.slice(0, 6).toUpperCase(),
        name: 'Custom Token',
        mint,
      });
      if (!customRow) {
        return NextResponse.json(
          { ok: false, error: 'No liquid DEX pools found for this token' },
          { status: 404 },
        );
      }
      return NextResponse.json({ ok: true, customRow, attribution: 'Powered by CoinGecko' });
    }

    const [solSimple, ...rows] = await Promise.all([
      cgFetch('/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true', 20).catch(() => null),
      ...TRACKED_TOKENS.map((t) => fetchTokenSpreadRow(t)),
    ]);

    const validRows = rows.filter((r): r is NonNullable<typeof r> => r !== null);
    const solPrice = Number(solSimple?.solana?.usd || 60);
    const solChange24h = Number(solSimple?.solana?.usd_24h_change || 0);

    return NextResponse.json({
      ok: true,
      solPrice,
      solChange24h,
      rows: validRows,
      attribution: 'Powered by CoinGecko',
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: (error as Error).message || 'Failed to load spread matrix' },
      { status: 500 },
    );
  }
}
