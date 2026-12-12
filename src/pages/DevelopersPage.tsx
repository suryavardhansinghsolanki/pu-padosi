import { Link } from 'react-router-dom';
import { ArrowLeft, Code2, ExternalLink, Users } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import { TEAM_NEXORA, theme } from '../styles/theme';

export function DevelopersPage() {
  const { session, profile } = useAuth();
  const isVerified = Boolean(session && profile?.onboarding_completed);

  const content = (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      {!isVerified && (
        <div>
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-pu-navy hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Login
          </Link>
        </div>
      )}

      <section className="rounded-2xl bg-gradient-to-r from-pu-navy via-[#133682] to-pu-navy-dark p-6 text-white shadow-card">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 text-pu-gold-bright">
            <Code2 className="h-6 w-6" />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-pu-gold-bright">
              Built with pride for Poornima University
            </p>
            <h1 className="text-2xl font-extrabold">Team {TEAM_NEXORA.teamName}</h1>
          </div>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-200">
          PU Padosi is designed and engineered by Team {TEAM_NEXORA.teamName} to make campus
          resource sharing free, trusted, and privacy-first for Poornima University students.
        </p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:p-6">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Users className="h-4 w-4 text-pu-navy" />
          Developers ({TEAM_NEXORA.members.length})
        </h2>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {TEAM_NEXORA.members.map((member) => (
            <div
              key={member.linkedinUrl}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-pu-surface p-4"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-pu-navy text-sm font-extrabold text-pu-gold-bright">
                  {member.name.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-900">{member.name}</p>
                  <p className="text-[11px] font-medium text-slate-500">
                    Team {TEAM_NEXORA.teamName} • PU Padosi
                  </p>
                </div>
              </div>

              <a
                href={member.linkedinUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-pu-navy px-3.5 py-2 text-xs font-bold text-white transition hover:bg-pu-navy-light"
              >
                LinkedIn Profile
                <ExternalLink className="h-3.5 w-3.5 text-pu-gold-bright" />
              </a>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  if (isVerified) {
    return <AppShell title="Developers">{content}</AppShell>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-pu-surface">
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6">{content}</main>
      <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500">
        {theme.brand.footerLine}
      </footer>
    </div>
  );
}
