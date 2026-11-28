import type { MetadataRoute } from 'next';

// Private recipe app: ask crawlers to stay out so they don't wake the
// scale-to-zero Cloud Run instance. Malicious bots ignore this.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
