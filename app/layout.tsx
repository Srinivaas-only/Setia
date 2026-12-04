import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Setia — Anda urus show, Setia urus kertas',
  description:
    'Forward a client\'s voice note; get back a priced, itemised quote in under a minute, priced by your own rules, and approved by you.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ms">
      <body className="min-h-screen bg-background font-sans antialiased">{children}</body>
    </html>
  );
}
