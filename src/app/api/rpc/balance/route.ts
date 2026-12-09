import { NextRequest, NextResponse } from 'next/server';

const RPC_ENDPOINTS = [
  process.env.SOLANA_RPC_URL,
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
].filter(Boolean) as string[];

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get('address')?.trim() || '';
  const mint = req.nextUrl.searchParams.get('mint')?.trim() || '';

  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    return NextResponse.json({ ok: false, error: 'Invalid Solana address' }, { status: 400 });
  }
  if (mint && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    return NextResponse.json({ ok: false, error: 'Invalid mint address' }, { status: 400 });
  }

  for (const rpc of RPC_ENDPOINTS) {
    try {
      const balRes = await fetch(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getBalance',
          params: [address, { commitment: 'confirmed' }],
        }),
        cache: 'no-store',
      });
      if (!balRes.ok) continue;
      const balJson = await balRes.json();
      const lamports = balJson?.result?.value;
      if (typeof lamports !== 'number') continue;

      let tokenBalance: number | null = null;
      if (mint) {
        try {
          const tokRes = await fetch(rpc, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              method: 'getTokenAccountsByOwner',
              params: [
                address,
                { mint },
                { encoding: 'jsonParsed', commitment: 'confirmed' },
              ],
            }),
            cache: 'no-store',
          });
          if (tokRes.ok) {
            const tokJson = await tokRes.json();
            const accounts = Array.isArray(tokJson?.result?.value) ? tokJson.result.value : [];
            tokenBalance = accounts.reduce((sum: number, acc: { account?: { data?: { parsed?: { info?: { tokenAmount?: { uiAmount?: number } } } } } }) => {
              const uiAmt = Number(acc?.account?.data?.parsed?.info?.tokenAmount?.uiAmount || 0);
              return sum + (Number.isNaN(uiAmt) ? 0 : uiAmt);
            }, 0);
          }
        } catch {
          tokenBalance = null;
        }
      }

      return NextResponse.json({
        ok: true,
        lamports,
        sol: lamports / 1e9,
        tokenBalance,
      });
    } catch {
      // try next RPC
    }
  }

  return NextResponse.json({ ok: false, error: 'RPC balance lookup failed' }, { status: 502 });
}
