import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '../contexts/useAuth';
import { theme } from '../styles/theme';

export function SplashPage() {
  const { session, profile, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    const timer = window.setTimeout(() => {
      if (session && profile) {
        navigate(profile.onboarding_completed ? '/home' : '/onboarding', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [loading, navigate, profile, session]);

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-between overflow-hidden bg-pu-navy-dark text-white">
      <img
        src="/assets/pu-campus.jpg"
        alt="Poornima University Campus"
        className="absolute inset-0 h-full w-full object-cover opacity-30"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-pu-navy-dark/85 via-pu-navy/80 to-pu-navy-dark/95" />

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="rounded-2xl bg-white p-3 shadow-xl">
          <img
            src="/assets/pu-logo.jpg"
            alt="Poornima University Logo"
            className="h-14 w-auto object-contain sm:h-16"
          />
        </div>
        <h1 className="mt-6 text-3xl font-extrabold tracking-tight sm:text-4xl">
          {theme.brand.name}
        </h1>
        <p className="mt-2 text-sm font-medium text-pu-gold-bright sm:text-base">
          {theme.brand.tagline}
        </p>
        <p className="mt-1 max-w-sm text-xs text-slate-200">
          Free peer-to-peer lend &amp; borrow community exclusively for @poornima.edu.in students.
        </p>

        <button
          type="button"
          onClick={() => navigate('/login', { replace: true })}
          className="mt-8 inline-flex items-center gap-2 rounded-full bg-pu-gold px-6 py-2.5 text-sm font-bold text-pu-navy-dark shadow-lg transition hover:bg-pu-gold-bright"
        >
          Enter Campus Hub
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <footer className="relative z-10 w-full border-t border-white/10 px-4 py-3 text-center text-[11px] text-slate-300">
        {theme.brand.footerLine}
      </footer>
    </div>
  );
}
