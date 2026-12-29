import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, Link, useSearchParams } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { supabase, setRememberMe } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { analytics } from '@/lib/analytics';
import { safeNextPath, withNext } from '@/lib/authNext';
import { checkRateLimit } from '@/lib/rateLimiter';
import { securityApi } from '@/lib/api/securityApi';
import { leaveForMobile } from '@/lib/api/referralApi';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { AuthBrandPanel } from '@/components/auth/AuthBrandPanel';
import { BrandWordmark } from '@/components/layout/BrandWordmark';
import { ErrorBanner } from '@/components/auth/ErrorBanner';
import { OtpInput, OTP_LENGTH } from '@/components/auth/OtpInput';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { AuthMethodTabs } from '@/components/auth/AuthMethodTabs';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { authErrorMessage } from '@/lib/authCallback';
import { humanCheckMessage, humanToken } from '@/lib/humanCheck';
import { HumanCheckSlot, useHumanCheck } from '@/components/auth/HumanCheckSlot';

type LoginView = 'email' | 'sent' | 'password' | 'recovery' | 'recovery_sent';

const TERMS_URL = 'https://fibonax.com/legal/terms-and-conditions.html';
const PRIVACY_URL = 'https://fibonax.com/legal/privacy-policy.html';
/** Where a password reset link lands: the Password card in Settings. */
const PASSWORD_SETTINGS_PATH = '/settings?tab=security';

export function LoginPage() {
  const status = useAuthStore((s) => s.status);
  const init = useAuthStore((s) => s.init);
  const [params] = useSearchParams();

  const [view, setView] = useState<LoginView>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  // A failed Google or email-link return lands here with ?error=<code>.
  const [error, setError] = useState<string | null>(() =>
    authErrorMessage(params.get('error')),
  );
  const humanCheck = useHumanCheck();

  useEffect(() => {
    void init();
  }, [init]);

  const next = params.get('next') || '/';

  if (status === 'authed') {
    // Phones land here from a magic link — hand them to the mobile companion,
    // unless they were on their way to answer a team invitation or to connect
    // an AI app, which render at any width.
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(max-width: 1023px)').matches &&
      !next.startsWith('/invite') &&
      !next.startsWith('/connect')
    ) {
      void leaveForMobile();
      return null;
    }
    return <Navigate to={next} replace />;
  }

  // Neutral spinner while the session check is in flight, so already-authed
  // users never flash the form before redirect.
  if (status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg-alt">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  function goTo(nextView: LoginView) {
    setError(null);
    setView(nextView);
  }

  async function onMagicLink(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();

    const { allowed } = checkRateLimit(`magic:${trimmed}`);
    if (!allowed) {
      setError('Too many requests — please wait a few minutes and try again.');
      return;
    }

    analytics.track('auth_method_selected', { method: 'magic_link' });
    setLoading(true);
    setError(null);

    // Honor the remember-me choice. The flag is read by the storage adapter
    // when the session lands — via the OTP code (same tab) or the magic link
    // opened in this same browser.
    setRememberMe(remember);

    const captchaToken = await humanToken(humanCheck, setError);
    if (!captchaToken) {
      setLoading(false);
      return;
    }

    const { error: err } = await supabase.auth.signInWithOtp({
      email: trimmed,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback`, captchaToken },
    });

    if (err) {
      analytics.track('auth_failed', { method: 'magic_link', error: err.message });
      setError(humanCheckMessage(err.message));
    } else {
      analytics.track('magic_link_sent', { email: trimmed });
      goTo('sent');
    }
    setLoading(false);
  }

  async function onVerifyOtp(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();
    const token = otpCode.replace(/\s/g, '');

    setLoading(true);
    setError(null);

    const { error: err } = await supabase.auth.verifyOtp({
      email: trimmed,
      token,
      type: 'email',
    });

    if (err) {
      analytics.track('auth_failed', { method: 'otp_code', error: err.message });
      setError(
        err.message.toLowerCase().includes('expired') ||
          err.message.toLowerCase().includes('invalid')
          ? 'That code is incorrect or has expired. Request a new one.'
          : err.message,
      );
      setLoading(false);
    } else {
      analytics.track('login_completed');
      void securityApi.logLoginEvent('email_otp');
    }
    // On success onAuthStateChange flips status → 'authed' → redirect above.
  }

  async function onPassword(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();

    const { allowed } = checkRateLimit(`password:${trimmed}`);
    if (!allowed) {
      setError('Too many requests — please wait a few minutes and try again.');
      return;
    }

    analytics.track('auth_method_selected', { method: 'password' });
    setLoading(true);
    setError(null);

    setRememberMe(remember);

    const captchaToken = await humanToken(humanCheck, setError);
    if (!captchaToken) {
      setLoading(false);
      return;
    }

    const { error: err } = await supabase.auth.signInWithPassword({
      email: trimmed,
      password,
      options: { captchaToken },
    });

    if (err) {
      analytics.track('auth_failed', { method: 'password', error: err.message });
      setError(
        err.message === 'Invalid login credentials'
          ? 'Incorrect email or password. Try an email magic link instead.'
          : humanCheckMessage(err.message),
      );
      setLoading(false);
    } else {
      analytics.track('login_completed');
      void securityApi.logLoginEvent('password');
    }
    // On success onAuthStateChange flips status → 'authed' → redirect above.
  }

  async function onRecovery(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();

    const { allowed } = checkRateLimit(`recovery:${trimmed}`);
    if (!allowed) {
      setError('Too many requests — please wait a few minutes and try again.');
      return;
    }

    // Recover with a sign-in link that lands on Settings > Security, where the
    // Password card sets the new one.
    analytics.track('password_recovery_started', { email: trimmed });
    setLoading(true);
    setError(null);

    setRememberMe(true);

    const captchaToken = await humanToken(humanCheck, setError);
    if (!captchaToken) {
      setLoading(false);
      return;
    }

    const { error: err } = await supabase.auth.signInWithOtp({
      email: trimmed,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(PASSWORD_SETTINGS_PATH)}`,
        captchaToken,
      },
    });

    if (err) {
      setError(humanCheckMessage(err.message));
    } else {
      goTo('recovery_sent');
    }
    setLoading(false);
  }

  return (
    <div className="flex min-h-dvh">
      <AuthBrandPanel />

      <main className="flex flex-1 flex-col items-center justify-center bg-card px-6 py-12">
        {/* Mobile logo — shown only when the brand panel is hidden */}
        <div className="mb-8 flex items-center lg:hidden">
          <BrandWordmark className="h-7" />
        </div>

        {/* The two sign-in tabs share one key, so switching tabs does not replay the fade-in. */}
        <div
          key={view === 'password' ? 'email' : view}
          className="w-full max-w-[400px] animate-fade-in"
        >
          {/* ── Choose a method: email link or password ────────────────── */}
          {(view === 'email' || view === 'password') && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <h1 className="text-[26px] font-bold tracking-tight text-ink">
                  Welcome back
                </h1>
                {/* The phone page sends signed-out visitors here with ?next=/mobile/:
                    say where they are going, so the sign-in does not feel like a wall. */}
                {safeNextPath(next).startsWith('/mobile') && (
                  <p className="text-sm text-ink-muted">
                    Sign in to use Fibonax on your phone. There is no app to download.
                  </p>
                )}
              </div>

              <AuthMethodTabs value={view} onChange={goTo} disabled={loading} />

              {view === 'email' ? (
                <form onSubmit={onMagicLink} noValidate className="space-y-3">
                  <p className="text-sm text-ink-muted">
                    Enter your email. We'll send a sign-in link and a one-time code.
                  </p>
                  <Input
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoFocus
                    required
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px]"
                  />
                  <RememberMeField
                    checked={remember}
                    onChange={setRemember}
                    disabled={loading}
                  />
                  {error && <ErrorBanner message={error} />}
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={loading || !email.trim()}
                  >
                    {loading ? 'Sending…' : 'Continue →'}
                  </Button>
                  <HumanCheckSlot check={humanCheck} />
                </form>
              ) : (
                <form onSubmit={onPassword} noValidate className="space-y-3">
                  <Input
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoFocus={!email}
                    required
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px]"
                  />
                  <PasswordInput
                    autoComplete="current-password"
                    autoFocus={!!email}
                    required
                    placeholder="Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px]"
                  />
                  <RememberMeField
                    checked={remember}
                    onChange={setRemember}
                    disabled={loading}
                  />
                  {error && <ErrorBanner message={error} />}
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={loading || !email.trim() || !password}
                  >
                    {loading ? 'Signing in…' : 'Sign in →'}
                  </Button>
                  <HumanCheckSlot check={humanCheck} />
                  <button
                    type="button"
                    className="text-xs text-ink-muted underline-offset-2 hover:underline"
                    onClick={() => goTo('recovery')}
                  >
                    Forgot password?
                  </button>
                </form>
              )}

              <GoogleSignIn
                next={next}
                remember={remember}
                disabled={loading}
                onError={setError}
              />

              <p className="text-center text-[11px] text-ink-subtle">
                By continuing you agree to our{' '}
                <a
                  href={TERMS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-2 hover:underline"
                >
                  Terms of Service
                </a>{' '}
                and{' '}
                <a
                  href={PRIVACY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-2 hover:underline"
                >
                  Privacy Policy
                </a>
                .
              </p>

              <p className="text-center text-sm text-ink-muted">
                New to Fibonax?{' '}
                <Link
                  to={withNext('/signup', safeNextPath(next))}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                >
                  Create an account
                </Link>
              </p>
            </div>
          )}

          {/* ── OTP verification ───────────────────────────────────────── */}
          {view === 'sent' && (
            <form onSubmit={onVerifyOtp} noValidate className="space-y-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-light text-primary">
                <MailCheck className="h-6 w-6" aria-hidden="true" />
              </div>

              <div className="space-y-1.5">
                <h1 className="text-[26px] font-bold tracking-tight text-ink">
                  Check your email
                </h1>
                <p className="text-sm text-ink-muted">
                  Enter the 8-digit code we sent to{' '}
                  <span className="font-medium text-ink">{email}</span>.
                </p>
              </div>

              <div className="space-y-4">
                <OtpInput value={otpCode} onChange={setOtpCode} disabled={loading} />
                {error && <ErrorBanner message={error} />}
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={loading || otpCode.replace(/\s/g, '').length < OTP_LENGTH}
                >
                  {loading ? 'Verifying…' : 'Continue →'}
                </Button>
              </div>

              <div className="space-y-1.5 text-center text-xs text-ink-subtle">
                <p>
                  Or{' '}
                  <span className="font-medium text-ink">click the link in the email</span>{' '}
                  to sign in instantly.
                </p>
                <p>
                  Wrong email?{' '}
                  <button
                    type="button"
                    className="font-medium text-primary underline-offset-2 hover:underline"
                    onClick={() => goTo('email')}
                  >
                    Try a different address
                  </button>
                  {' · '}
                  Check your spam folder.
                </p>
              </div>
            </form>
          )}

          {/* ── Recovery: a sign-in link that opens Settings > Security ──── */}
          {view === 'recovery' && (
            <form onSubmit={onRecovery} noValidate className="space-y-5">
              <div className="space-y-1.5">
                <h1 className="text-[26px] font-bold tracking-tight text-ink">
                  Reset your password
                </h1>
                <p className="text-sm text-ink-muted">
                  We'll email you a sign-in link. It opens Settings, where you choose a
                  new password.
                </p>
              </div>

              <div className="space-y-3">
                <Input
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoFocus
                  required
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                  className="min-h-[46px]"
                />
                {error && <ErrorBanner message={error} />}
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={loading || !email.trim()}
                >
                  {loading ? 'Sending…' : 'Send link →'}
                </Button>
                <HumanCheckSlot check={humanCheck} />
              </div>

              <button
                type="button"
                className="block w-full text-center text-sm text-ink-muted underline-offset-2 hover:underline"
                onClick={() => goTo('password')}
              >
                Back to sign in
              </button>
            </form>
          )}

          {/* ── Recovery sent ──────────────────────────────────────────── */}
          {view === 'recovery_sent' && (
            <div className="space-y-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-light text-primary">
                <MailCheck className="h-6 w-6" aria-hidden="true" />
              </div>

              <div className="space-y-1.5">
                <h1 className="text-[26px] font-bold tracking-tight text-ink">
                  Check your email
                </h1>
                <p className="text-sm text-ink-muted">
                  We sent a sign-in link to{' '}
                  <span className="font-medium text-ink">{email}</span>. Open it to choose
                  a new password.
                </p>
              </div>

              <button
                type="button"
                className="block w-full text-center text-sm font-medium text-primary underline-offset-2 hover:underline"
                onClick={() => goTo('email')}
              >
                Back to sign in
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

/**
 * Remember-me toggle — shared by the magic-link and password views so the
 * control stays identical across both. Bound to the same `remember` state,
 * which the storage adapter reads to route the session (localStorage vs
 * sessionStorage) when it lands.
 */
function RememberMeField({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex min-h-11 w-fit cursor-pointer select-none items-center gap-2 text-sm text-ink-muted">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        className="h-4 w-4 cursor-pointer rounded accent-primary"
      />
      Remember me on this secure device
    </label>
  );
}
