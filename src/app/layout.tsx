import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const metadata: Metadata = {
  title: 'Solana Spread & Momentum Terminal — Cross-DEX Trading powered by CoinGecko',
  description:
    'Institutional cross-DEX spread scanner (Raydium vs Orca vs Meteora), multi-timeframe OHLCV momentum signals, and smart Jupiter V1 execution on Solana.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body className="min-h-screen antialiased font-sans selection:bg-emerald-400 selection:text-slate-950">
        {children}
      </body>
    </html>
  );
}
