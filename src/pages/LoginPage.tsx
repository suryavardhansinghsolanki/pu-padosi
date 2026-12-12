import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, KeyRound, Lock, Mail, Shield, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/useAuth';
import { getClientEnv } from '../lib/env';
import { checkOtpRateLimit } from '../lib/otpRateLimit';
import {
  campusEmailSchema,
  normalizeCampusEmail,
  otpCodeSchema,
  passwordLoginSchema,
} from '../lib/validation';
import { theme } from '../styles/theme';

type AuthMode = 'otp' | 'admin_password';

export function LoginPage() {
  const { isConfigured, authError, clearAuthError, sendEmailOtp, verifyEmailOtp, signInWithPassword } =
    useAuth();
  const env = getClientEnv();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('otp');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const displayedError = localError ?? authError;

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError();

    const parsed = campusEmailSchema.safeParse(email);
    if (!parsed.success) {
      setLocalError(parsed.error.issues[0]?.message ?? 'Invalid campus email.');
      return;
    }

    const rate = checkOtpRateLimit(parsed.data);
    if (!rate.allowed) {
      setCooldownSeconds(rate.waitSeconds);
      setLocalError(`Please wait ${rate.waitSeconds}s before requesting another OTP.`);
      return;
    }

    setSubmitting(true);
    const result = await sendEmailOtp(parsed.data);
    setSubmitting(false);

    if (result.ok) {
      setEmail(parsed.data);
      setOtpSent(true);
      setCooldownSeconds(60);
      setStatusMessage(`6-digit OTP sent to ${parsed.data}. Check your Poornima inbox.`);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const emailParsed = campusEmailSchema.safeParse(email);
    if (!emailParsed.success) {
      setLocalError(emailParsed.error.issues[0]?.message ?? 'Invalid campus email.');
      return;
    }
    const otpParsed = otpCodeSchema.safeParse(otp);
    if (!otpParsed.success) {
      setLocalError(otpParsed.error.issues[0]?.message ?? 'Enter a valid 6-digit OTP.');
      return;
    }

    setSubmitting(true);
    const result = await verifyEmailOtp(emailParsed.data, otpParsed.data);
    setSubmitting(false);

    if (result.ok) {
      navigate('/home', { replace: true });
    }
  }

  async function handleAdminPasswordLogin(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    setStatusMessage(null);
    clearAuthError();

    const parsed = passwordLoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setLocalError(parsed.error.issues[0]?.message ?? 'Check your email and password.');
      return;
    }

    setSubmitting(true);
    const result = await signInWithPassword(parsed.data.email, parsed.data.password);
    setSubmitting(false);

    if (result.ok) {
      navigate('/home', { replace: true });
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-pu-surface">
      {/* Top Hero Banner with Official Poornima Campus Photo (matches reference mockup) */}
      <div className="relative h-48 w-full overflow-hidden bg-pu-navy sm:h-56">
        <img
          src="/assets/pu-campus.jpg"
          alt="Poornima University Campus"
          className="h-full w-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-pu-navy-dark/55 via-pu-navy/35 to-pu-navy-dark/75" />
      </div>

      {/* Main Auth Card */}
      <main className="relative z-10 mx-auto -mt-12 flex w-full max-w-md flex-1 flex-col px-4 pb-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-7">
          {/* Official Poornima University Logo + PU Padosi Branding */}
          <div className="flex flex-col items-center text-center">
            <img
              src="/assets/pu-logo.jpg"
              alt="Poornima University Official Logo"
              className="h-14 w-auto object-contain"
            />
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-pu-navy-soft px-3 py-1 text-xs font-bold text-pu-navy">
              <Sparkles className="h-3.5 w-3.5 text-pu-gold" />
              {theme.brand.name} • Campus Share
            </div>
            <h1 className="mt-3 text-2xl font-extrabold text-slate-900">Welcome Back!</h1>
            <p className="mt-1 text-xs text-slate-500">
              Sign up or sign in exclusively with your{' '}
              <span className="font-semibold text-pu-navy">@{env.allowedEmailDomain}</span> ID
            </p>
          </div>

          {!isConfigured && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <p className="font-semibold">Supabase Keys Needed</p>
                  <p className="mt-0.5">
                    Copy <code>.env.example</code> to <code>.env.local</code> and add your Supabase
                    URL &amp; Anon Key to test live OTP login.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Mode Toggle: Student Email OTP (default) vs Admin Sign In */}
          <div
            className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold"
            role="tablist"
            aria-label="Sign-in method"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'otp'}
              onClick={() => {
                setMode('otp');
                setLocalError(null);
                clearAuthError();
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                mode === 'otp'
                  ? 'bg-pu-navy text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              Student OTP
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'admin_password'}
              onClick={() => {
                setMode('admin_password');
                setLocalError(null);
                clearAuthError();
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                mode === 'admin_password'
                  ? 'bg-pu-navy text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              Admin Login
            </button>
          </div>

          {displayedError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {displayedError}
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="mt-4 rounded-xl border border-green-200 bg-green-50 px-3.5 py-2.5 text-xs font-medium text-green-800"
            >
              {statusMessage}
            </div>
          )}

          {mode === 'otp' ? (
            !otpSent ? (
              <form onSubmit={handleSendOtp} className="mt-5 space-y-4" noValidate>
                <div>
                  <label htmlFor="otp-email" className="block text-xs font-semibold text-slate-700">
                    Poornima University Email ID
                  </label>
                  <div className="relative mt-1.5">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="otp-email"
                      type="email"
                      autoComplete="email"
                      placeholder={`@${env.allowedEmailDomain}`}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      onBlur={() => setEmail((prev) => normalizeCampusEmail(prev))}
                      className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
                      required
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isConfigured}
                  className="w-full rounded-xl bg-pu-navy py-3 text-sm font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? 'Sending OTP...' : 'Send 6-Digit Email OTP'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="mt-5 space-y-4" noValidate>
                <div className="rounded-xl bg-pu-navy-soft px-3 py-2 text-xs text-pu-navy">
                  Code sent to <strong className="break-all">{email}</strong>
                </div>

                <div>
                  <label htmlFor="otp-code" className="block text-xs font-semibold text-slate-700">
                    6-Digit Verification Code
                  </label>
                  <div className="relative mt-1.5">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      autoComplete="one-time-code"
                      placeholder="123456"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-center text-base font-bold tracking-[0.35em] text-slate-900 placeholder:tracking-normal placeholder:font-normal placeholder:text-slate-400 focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
                      required
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-pu-navy py-3 text-sm font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? 'Verifying...' : 'Verify & Continue'}
                </button>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setOtpSent(false);
                      setOtp('');
                      setLocalError(null);
                      setStatusMessage(null);
                    }}
                    className="font-medium text-slate-500 hover:text-pu-navy"
                  >
                    Change email
                  </button>
                  <button
                    type="button"
                    disabled={cooldownSeconds > 0 || submitting}
                    onClick={(e) => void handleSendOtp(e as unknown as FormEvent)}
                    className="font-semibold text-pu-navy disabled:text-slate-400"
                  >
                    {cooldownSeconds > 0 ? `Resend in ${cooldownSeconds}s` : 'Resend OTP'}
                  </button>
                </div>
              </form>
            )
          ) : (
            <form onSubmit={handleAdminPasswordLogin} className="mt-5 space-y-4" noValidate>
              <div>
                <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-700">
                  Admin Email (@poornima.edu.in)
                </label>
                <div className="relative mt-1.5">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="email"
                    placeholder={`@${env.allowedEmailDomain}`}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => setEmail((prev) => normalizeCampusEmail(prev))}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700">
                  Password
                </label>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="admin-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter admin password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || !isConfigured}
                className="w-full rounded-xl bg-pu-navy py-3 text-sm font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Signing in...' : 'Admin Sign In'}
              </button>
            </form>
          )}

          <p className="mt-5 text-center text-[11px] leading-relaxed text-slate-500">
            No passwords to forget for students — just a 6-digit OTP to your{' '}
            <code>@poornima.edu.in</code> inbox.
          </p>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500">
        <p>{theme.brand.footerLine}</p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-4 text-[11px]">
          <Link to="/privacy" className="font-semibold text-pu-navy hover:underline">
            Privacy Policy
          </Link>
          <Link to="/terms" className="font-semibold text-pu-navy hover:underline">
            Community Terms
          </Link>
          <Link to="/developers" className="font-semibold text-pu-navy hover:underline">
            Built by Team Nexora
          </Link>
        </div>
      </footer>
    </div>
  );
}
