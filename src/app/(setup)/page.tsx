// @:user-owned - the InternAI home page, served at /.

import type { Metadata } from 'next';
import { preload } from 'react-dom';
import { InternAICTA } from '@/app/(custom)/internai-cta';
import { InternAIFAQ } from '@/app/(custom)/internai-faq';
import { InternAIFeatures } from '@/app/(custom)/internai-features';
import { InternAIHero } from '@/app/(custom)/internai-hero';
import { InternAIHowItWorks } from '@/app/(custom)/internai-how-it-works';
import { InternAIThemeAtmosphere } from '@/components/custom/internai-theme-atmosphere';
import { siteDescription, siteName } from '@/lib/site';

// Keep this a Server Component so it can export metadata.
export const metadata: Metadata = {
  title: { absolute: siteName },
  description: siteDescription,
  alternates: { canonical: '/' },
  openGraph: {
    title: siteName,
    description: siteDescription,
    url: '/',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'InternAI opportunity radar' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: siteName,
    description: siteDescription,
    images: ['/og.png'],
  },
};

const FONTS = [
  '/fonts/space-grotesk-latin.woff2',
  '/fonts/cormorant-garamond-latin.woff2',
  '/fonts/cormorant-garamond-italic-latin.woff2',
];

export default function HomePage() {
  // Without this the fonts are only requested after the stylesheet has loaded, and the
  // large headline moves when its font arrives.
  for (const font of FONTS) {
    preload(font, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  }

  return (
    <main className="editorial-home">
      <InternAIThemeAtmosphere />
      <InternAIHero />
      <InternAIFeatures />
      <InternAIHowItWorks />
      <InternAIFAQ />
      <InternAICTA />
    </main>
  );
}
