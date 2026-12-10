import { describe, expect, it } from 'vitest';
import { BRAND_FAVICON, resolveFaviconHref } from '@/lib/useCompanyFavicon';

// The dashboard tab favicon (v2.119.0) mirrors the extension toolbar: a valid
// company logo (https) wins, everything else falls back to the brand mark.
describe('resolveFaviconHref', () => {
  it('uses the company logo when it is an https URL', () => {
    const url = 'https://x.supabase.co/storage/v1/object/public/company-logos/u/logo-1.png';
    expect(resolveFaviconHref(url)).toBe(url);
  });

  it('shows the team icon first, ready-made or uploaded', () => {
    const logo = 'https://x.supabase.co/storage/v1/object/public/company-logos/u/logo-1.png';
    const upload = 'https://x.supabase.co/storage/v1/object/public/team-covers/o/icon-1.png';
    expect(resolveFaviconHref(logo, 'legal')).toBe('/team-icons/legal.webp');
    expect(resolveFaviconHref(null, 'legal')).toBe('/team-icons/legal.webp');
    expect(resolveFaviconHref(logo, upload)).toBe(upload);
  });

  it('keeps the logo, then the brand mark, when the team has no usable icon', () => {
    const logo = 'https://x.supabase.co/storage/v1/object/public/company-logos/u/logo-1.png';
    for (const v of [null, '', 'unknown', 'http://insecure.example/i.png']) {
      expect(resolveFaviconHref(logo, v)).toBe(logo);
      expect(resolveFaviconHref(null, v)).toBe(BRAND_FAVICON);
    }
  });

  it('falls back to the brand mark for null, empty, or non-https values', () => {
    for (const v of [null, '', 'http://insecure.example/logo.png', 'ftp://x/y.png', 'logo.png']) {
      expect(resolveFaviconHref(v as string | null)).toBe(BRAND_FAVICON);
    }
  });
});
