import { useEffect } from 'react';
import { teamIconSrc } from '@/lib/teamIcons';

// The dashboard's browser-tab favicon follows the square beside the team name:
// the active team's icon (TEAM-ICON-001) first, then the company logo
// (Settings → Branding, which the extension toolbar also shows), then the
// Fibonax brand mark shipped as the static favicon. The mark is also restored
// when the dashboard unmounts (sign-out).

/** The Fibonax brand mark shipped as the dashboard's static favicon (app/public/icon128.png). */
export const BRAND_FAVICON = '/icon128.png';
const MANAGED_ID = 'sb-dynamic-favicon';

/**
 * Which favicon the tab should show: the team icon when the active team has
 * one, else the company logo when it's a valid https URL, else the brand mark.
 * Pure so it's unit-testable — the DOM swap below runs only in the browser
 * (the test environment is node).
 */
export function resolveFaviconHref(
  companyLogoUrl: string | null,
  teamIcon: string | null = null,
): string {
  const team = teamIconSrc(teamIcon);
  if (team) return team;
  return companyLogoUrl && companyLogoUrl.startsWith('https://') ? companyLogoUrl : BRAND_FAVICON;
}

/** Reliable runtime swap: drop any existing icon links and install one we own. */
function applyFavicon(href: string): void {
  const existing = document.getElementById(MANAGED_ID);
  if (existing instanceof HTMLLinkElement && existing.getAttribute('href') === href) return;
  document.querySelectorAll("link[rel~='icon']").forEach((el) => {
    el.parentNode?.removeChild(el);
  });
  const link = document.createElement('link');
  link.id = MANAGED_ID;
  link.setAttribute('rel', 'icon');
  link.setAttribute('href', href);
  document.head.appendChild(link);
}

/**
 * Apply the favicon while mounted, reacting to team icon and logo changes, and
 * restore the brand mark on unmount. Mount once high in the authed tree.
 */
export function useCompanyFavicon(companyLogoUrl: string | null, teamIcon: string | null): void {
  useEffect(() => {
    applyFavicon(resolveFaviconHref(companyLogoUrl, teamIcon));
  }, [companyLogoUrl, teamIcon]);

  useEffect(() => {
    return () => applyFavicon(BRAND_FAVICON);
  }, []);
}
