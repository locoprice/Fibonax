import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { ChristmasCountdown } from '@/components/layout/ChristmasCountdown';
import { SaintOfDay } from '@/components/layout/SaintOfDay';
import { Sidebar } from '@/components/layout/Sidebar';
import { Topbar } from '@/components/layout/Topbar';
import { ChangelogModal } from '@/components/layout/ChangelogModal';
import { JotFormModal } from '@/components/layout/JotFormModal';
import { OnboardingModal } from '@/features/onboarding/OnboardingModal';
import { CommandPalette } from '@/features/search/CommandPalette';
import { PendingInviteBanner } from '@/features/org/PendingInviteBanner';
import { ReviewPromptBanner } from '@/features/reviewPrompt/ReviewPromptBanner';
import { Toast } from '@/components/ui/Toast';
import { useOrgStore } from '@/stores/orgStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';
import { useCompanyFavicon } from '@/lib/useCompanyFavicon';
import { arrivalToast } from '@/lib/referral';
import { placePendingReferral } from '@/lib/api/referralApi';
import { APP_VERSION, RELEASE_DATE } from '@/lib/appInfo';
import { SUPPORT_FORM_URL } from '@/lib/links';

const ONBOARDING_SEEN_KEY = 'sb_onboarding_seen';

/**
 * Dashboard shell — design system v1.1.
 * Topbar spans the full width above both the sidebar and the main canvas
 * (mirrors the mockup's grid `[topbar / sidebar | main]`). The sidebar
 * starts directly under the topbar; main owns the scroll.
 */
export function DashboardLayout() {
  const loadSettings = useSettingsStore((s) => s.load);
  const profile = useSettingsStore((s) => s.profile);
  const onboardingOpen = useUiStore((s) => s.onboardingOpen);
  const openOnboarding = useUiStore((s) => s.openOnboarding);
  const closeOnboarding = useUiStore((s) => s.closeOnboarding);
  const showToast = useUiStore((s) => s.showToast);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);

  // The browser-tab favicon matches the square beside the team name: the
  // active team's icon, else the company logo (Settings → Branding), else the
  // brand mark. The team list is loaded here so the tab is right on any page.
  const teamIcon = useOrgStore((s) => s.activeOrg?.icon ?? null);
  const loadOrg = useOrgStore((s) => s.load);
  useEffect(() => {
    void loadOrg();
  }, [loadOrg]);
  useCompanyFavicon(profile?.company_logo_url ?? null, teamIcon);

  // Settings drives the user block in the sidebar and the sync pill in the
  // topbar. Loaded once at mount; per-page stores hydrate themselves.
  useEffect(() => {
    if (!profile) {
      void loadSettings();
    }
  }, [loadSettings, profile]);

  // Auto-show the onboarding once per browser. The sidebar's "Getting Started"
  // button replays it for the first few visits (lib/gettingStarted.ts).
  useEffect(() => {
    let seen = false;
    try {
      seen = localStorage.getItem(ONBOARDING_SEEN_KEY) === '1';
    } catch {
      seen = true; // storage blocked — don't nag on every load
    }
    if (!seen) {
      openOnboarding();
      try {
        localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
      } catch {
        // ignore — best-effort persistence
      }
    }
  }, [openOnboarding]);

  // A new account that arrived through a friend's invite link is placed under
  // it here. Nothing is waiting for anyone else, and no call leaves.
  useEffect(() => {
    void placePendingReferral().then((status) => {
      const toast = arrivalToast(status);
      if (toast) showToast(toast.message, toast.type);
    });
  }, [showToast]);

  return (
    <div className="flex h-screen min-w-[1024px] flex-col bg-bg text-ink">
      <Topbar />
      <PendingInviteBanner />
      <ReviewPromptBanner />
      <div className="flex min-h-0 min-w-0 flex-1">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          {/* relative: absolutely placed children (sr-only labels) scroll and
              clip inside main instead of stretching the page into a second
              scrollbar. */}
          <main className="relative flex-1 overflow-y-auto [scrollbar-gutter:stable]">
            <div className="mx-auto w-full max-w-content px-8 py-8">
              <Outlet />
            </div>
          </main>
          <footer className="flex items-center gap-4 border-t border-line bg-bg-alt px-4 py-1">
            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setChangelogOpen(true)}
                className="text-[10px] text-ink-subtle transition-colors hover:text-primary"
              >
                {APP_VERSION}
              </button>
              {/* Netlify deploy status — live badge served by Netlify. */}
              <a
                href="https://app.netlify.com/projects/fibonaxai/deploys"
                target="_blank"
                rel="noopener noreferrer"
                title="Netlify deploy status"
                className="inline-flex items-center"
              >
                <img
                  src="https://api.netlify.com/api/v1/badges/ec845afc-6f50-49de-bbb2-7b6ca1ba2db2/deploy-status"
                  alt="Netlify Status"
                  className="h-4 w-auto"
                />
              </a>
            </div>
            {/* Between the version and the links: the saint gives way first on a
                tight footer, the Christmas countdown never does. */}
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <SaintOfDay />
              <ChristmasCountdown />
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setContactOpen(true)}
                className="text-[10px] text-ink-subtle transition-colors hover:text-primary"
              >
                Support
              </button>
              <a
                href="https://fibonax.com/legal/privacy-policy.html"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-ink-subtle transition-colors hover:text-primary"
              >
                Privacy
              </a>
              <a
                href="https://fibonax.com/legal/terms-and-conditions.html"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-ink-subtle transition-colors hover:text-primary"
              >
                Terms
              </a>
              <a
                href="https://fibonax.com/legal/cookie-policy.html"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-ink-subtle transition-colors hover:text-primary"
              >
                Cookies
              </a>
            </div>
            <span className="shrink-0 text-[10px] text-ink-subtle">{RELEASE_DATE}</span>
          </footer>
        </div>
      </div>
      <ChangelogModal open={changelogOpen} onClose={() => setChangelogOpen(false)} />
      <JotFormModal
        open={contactOpen}
        onClose={() => setContactOpen(false)}
        src={SUPPORT_FORM_URL}
        title="Support"
      />
      <OnboardingModal open={onboardingOpen} onClose={closeOnboarding} />
      <CommandPalette />
      <Toast />
    </div>
  );
}
