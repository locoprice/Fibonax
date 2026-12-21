import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, Link, useSearchParams } from 'react-router-dom';
import { Gift, MailCheck } from 'lucide-react';
import { supabase, setRememberMe } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { analytics } from '@/lib/analytics';
import { safeNextPath, withNext } from '@/lib/authNext';
import { checkRateLimit } from '@/lib/rateLimiter';
import { securityApi } from '@/lib/api/securityApi';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { AuthBrandPanel } from '@/components/auth/AuthBrandPanel';
import { BrandWordmark } from '@/components/layout/BrandWordmark';
import { ErrorBanner } from '@/components/auth/ErrorBanner';
import { OtpInput, OTP_LENGTH } from '@/components/auth/OtpInput';
import { RecentSignups } from '@/components/auth/RecentSignups';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { AuthMethodTabs, type AuthMethod } from '@/components/auth/AuthMethodTabs';
import { PasswordInput } from '@/components/auth/PasswordInput';
import {
  isExistingAccountSignup,
  isNewPasswordLongEnough,
  passwordErrorMessage,
  PASSWORD_MIN_LENGTH,
} from '@/lib/passwordAuth';
import { humanCheckMessage, humanToken } from '@/lib/humanCheck';
import { HumanCheckSlot, useHumanCheck } from '@/components/auth/HumanCheckSlot';
import { REFERRAL_TEXT, pendingReferralCode } from '@/lib/referral';

// ─── Page ─────────────────────────────────────────────────────────────────────

// 'sent' waits for the email code; 'confirm' waits for the password sign-up's
// confirmation link.
type SignupView = AuthMethod | 'sent' | 'confirm';

export function SignupPage() {
  const status = useAuthStore((s) => s.status);
  const init = useAuthStore((s) => s.init);

  const [view, setView] = useState<SignupView>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const humanCheck = useHumanCheck();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  // Arrived through a friend's invite link (lib/referral.ts).
  const [invited] = useState(() => pendingReferralCode() !== null);

  useEffect(() => {
    void init();
  }, [init]);

  // Already-authed users skip the page entirely
  if (status === 'authed') {
    return <Navigate to={next} replace />;
  }

  // Show a neutral spinner while the session check is in flight
  if (status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg-alt">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  async function handleSubmitEmail(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();

    const { allowed } = checkRateLimit(`magic:${trimmed}`);
    if (!allowed) {
      setError('Too many requests — please wait a few minutes and try again.');
      return;
    }

    analytics.track('auth_method_selected', { method: 'magic_link', source: 'signup_page' });
    analytics.track('signup_started', { method: 'magic_link' });
    setLoading(true);
    setError(null);

    // Signup has no remember-me checkbox — always persistent.
    setRememberMe(true);

    const captchaToken = await humanToken(humanCheck, setError);
    if (!captchaToken) {
      setLoading(false);
      return;
    }

    const { error: err } = await supabase.auth.signInWithOtp({
      email: trimmed,
      options: { emailRedirectTo: `${window.location.origin}${withNext('/auth/callback', next)}`, captchaToken },
    });

    if (err) {
      analytics.track('auth_failed', { method: 'magic_link', error: err.message });
      setError(humanCheckMessage(err.message));
    } else {
      analytics.track('magic_link_sent', { email: trimmed });
      setView('sent');
    }
    setLoading(false);
  }

  async function handleVerifyOtp(e: FormEvent) {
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
        err.message.toLowerCase().includes('expired') || err.message.toLowerCase().includes('invalid')
          ? 'That code is incorrect or has expired. Request a new one.'
          : err.message,
      );
      setLoading(false);
    } else {
      void securityApi.logLoginEvent('email_otp');
    }
    // On success: onAuthStateChange fires → status becomes 'authed' → Navigate fires above.
  }

  async function handleSubmitPassword(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!isNewPasswordLongEnough(password)) return;

    const { allowed } = checkRateLimit(`signup:${trimmed}`);
    if (!allowed) {
      setError('Too many requests. Wait a few minutes and try again.');
      return;
    }

    analytics.track('auth_method_selected', { method: 'password', source: 'signup_page' });
    analytics.track('signup_started', { method: 'password' });
    setLoading(true);
    setError(null);

    // Signup has no remember-me checkbox, always persistent.
    setRememberMe(true);

    const captchaToken = await humanToken(humanCheck, setError);
    if (!captchaToken) {
      setLoading(false);
      return;
    }

    const { data, error: err } = await supabase.auth.signUp({
      email: trimmed,
      password,
      options: { emailRedirectTo: `${window.location.origin}${withNext('/auth/callback', next)}`, captchaToken },
    });

    if (err) {
      analytics.track('auth_failed', { method: 'password', error: err.message });
      setError(humanCheckMessage(passwordErrorMessage(err)));
    } else if (isExistingAccountSignup(data.user)) {
      setError(
        'This email already has an account. Sign in, then set a password in Settings → Security.',
      );
    } else if (data.session) {
      // Only when email confirmation is off: onAuthStateChange redirects above.
      void securityApi.logLoginEvent('password');
    } else {
      setView('confirm');
    }
    setLoading(false);
  }

  function goTo(next: SignupView) {
    setView(next);
    setOtpCode('');
    setError(null);
  }

  return (
    <div className="flex min-h-dvh">
      <AuthBrandPanel />

      {/* ── Form panel ──────────────────────────────────────────────────── */}
      <main className="flex flex-1 flex-col items-center justify-center bg-card px-6 py-12">

        {/* Mobile logo — hidden when the brand panel is visible */}
        <div className="mb-8 flex items-center lg:hidden">
          <BrandWordmark className="h-7" />
        </div>

        {/* The two sign-up tabs share one key, so switching tabs does not replay the fade-in. */}
        <div
          key={view === 'password' ? 'email' : view}
          className="w-full max-w-[400px] animate-fade-in"
        >

          {/* ── Step 1: choose a method, email link or password ────────── */}
          {(view === 'email' || view === 'password') && (
            <div className="space-y-5">
              <h1 className="text-[26px] font-bold tracking-tight text-ink">
                Create your account
              </h1>

              {invited && (
                <p className="flex items-start gap-2.5 rounded-[12px] bg-primary-light px-3.5 py-3 text-sm text-ink">
                  <Gift className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  {REFERRAL_TEXT.signupBanner}
                </p>
              )}

              <AuthMethodTabs value={view} onChange={goTo} disabled={loading} />

              {view === 'email' ? (
                <form onSubmit={handleSubmitEmail} noValidate className="space-y-3">
                  <p className="text-sm text-ink-muted">
                    Enter your work email. We'll send a sign-in link and a one-time code.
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
                <form onSubmit={handleSubmitPassword} noValidate className="space-y-3">
                  <p className="text-sm text-ink-muted">
                    Choose a password. We'll email you a link to confirm your address.
                  </p>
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
                    autoComplete="new-password"
                    autoFocus={!!email}
                    required
                    placeholder={`Password, at least ${PASSWORD_MIN_LENGTH} characters`}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                    className="min-h-[46px]"
                  />
                  {error && <ErrorBanner message={error} />}
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={loading || !email.trim() || !isNewPasswordLongEnough(password)}
                  >
                    {loading ? 'Creating…' : 'Create account →'}
                  </Button>
                  <HumanCheckSlot check={humanCheck} />
                </form>
              )}

              {/* Signup has no remember-me checkbox, so Google is always persistent too. */}
              <GoogleSignIn next={next} remember disabled={loading} onError={setError} />

              <RecentSignups />

              <p className="text-center text-[11px] text-ink-subtle">
                By continuing you agree to our{' '}
                <a
                  href="https://fibonax.com/legal/terms-and-conditions.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-2 hover:underline"
                >
                  Terms of Service
                </a>{' '}
                and{' '}
                <a
                  href="https://fibonax.com/legal/privacy-policy.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-2 hover:underline"
                >
                  Privacy Policy
                </a>
                .
              </p>

              <p className="text-center text-sm text-ink-muted">
                Already have an account?{' '}
                <Link
                  to={withNext('/login', next)}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                >
                  Sign in
                </Link>
              </p>
            </div>
          )}

          {/* ── Step 2: OTP verification ───────────────────────────────── */}
          {view === 'sent' && (
            <form onSubmit={handleVerifyOtp} noValidate className="space-y-6">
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
                  <span className="font-medium text-ink">
                    click the link in the email
                  </span>{' '}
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

          {/* ── Step 2 (password): confirm the address ─────────────────── */}
          {view === 'confirm' && (
            <div className="space-y-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-light text-primary">
                <MailCheck className="h-6 w-6" aria-hidden="true" />
              </div>

              <div className="space-y-1.5">
                <h1 className="text-[26px] font-bold tracking-tight text-ink">
                  Confirm your email
                </h1>
                <p className="text-sm text-ink-muted">
                  We sent a confirmation link to{' '}
                  <span className="font-medium text-ink">{email}</span>. Open it to finish
                  creating your account.
                </p>
              </div>

              <p className="text-center text-xs text-ink-subtle">
                Wrong email?{' '}
                <button
                  type="button"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                  onClick={() => goTo('password')}
                >
                  Try a different address
                </button>
                {' · '}
                Check your spam folder.
              </p>
            </div>
          )}

        </div>
      </main>
    </div>
  );
}
