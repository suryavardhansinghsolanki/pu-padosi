import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { theme } from '../styles/theme';

export function PrivacyPage() {
  return (
    <div className="flex min-h-screen flex-col bg-pu-surface text-slate-900">
      <header className="bg-pu-navy px-4 py-4 text-white shadow-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <Link
            to="/home"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-pu-gold-bright hover:underline"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to PU Padosi
          </Link>
          <span className="text-xs font-bold">Privacy Policy (DPDP-Aware)</span>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-pu-navy" />
            <div>
              <h1 className="text-xl font-extrabold text-slate-900">
                PU Padosi Privacy Notice (Plain Language)
              </h1>
              <p className="text-xs text-slate-500">
                Designed with India&apos;s Digital Personal Data Protection (DPDP) principles
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4 text-sm leading-relaxed text-slate-700">
            <div>
              <h2 className="text-sm font-bold text-pu-navy">1. Purpose of Data Collection</h2>
              <p className="mt-1 text-xs">
                We collect only the minimum data needed to run a verified, free peer-to-peer lend
                and borrow community exclusively for adult (18+) Poornima University students (
                <code>@poornima.edu.in</code>). We never sell your data, run ads, or process
                payments.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-bold text-pu-navy">
                2. What We Collect &amp; Who Can See It
              </h2>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                <li>
                  <strong>Shown to verified campus peers:</strong> Display Name, Academic Year,
                  Faculty/Program, Living Zone, Karma Credits, and Trust Badges.
                </li>
                <li>
                  <strong>Strictly private (never shown to other students):</strong> Your{' '}
                  <code>@poornima.edu.in</code> email address and optional Hostel Room Number.
                </li>
                <li>
                  <strong>Loan handover &amp; dispute evidence:</strong> Condition photos and dispute
                  evidence are stored in private buckets accessible <em>only</em> to the two loan
                  participants and campus admins. Heavy dispute photos and chat transcripts are
                  automatically purged after the configured retention period (default 30 days after
                  closure). Admin chat access is allowed only on disputed loans and is audit-logged.
                </li>
                <li>
                  <strong>Public reliability record:</strong> Other students see only aggregate
                  counts (On-Time %, Completed Loans, Streak, and Trust Tier) — never your dispute
                  history or active sanctions.
                </li>
                <li>
                  <strong>Chat protection:</strong> Phone numbers and email addresses typed into
                  loan chat are automatically masked before saving.
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-sm font-bold text-pu-navy">3. Retention &amp; Account Deletion</h2>
              <p className="mt-1 text-xs">
                You may delete your account anytime from <strong>Profile → Delete Account</strong>{' '}
                once you have no active unreturned loans. Deletion immediately removes your email,
                display name, room number, living zone, department, wishlist, and active sessions,
                while retaining anonymised loan and resolved dispute outcomes (shown as{' '}
                <em>&ldquo;Deleted User&rdquo;</em>) strictly for campus lending integrity.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-bold text-pu-navy">4. Your Rights &amp; Moderation</h2>
              <p className="mt-1 text-xs">
                You can block any user, report policy violations, or request moderator assistance
                inside the app. Verified campus administrators review safety reports and disputes
                solely to keep Poornima students safe.
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-3 border-t border-slate-100 pt-4 text-xs">
            <Link to="/terms" className="font-bold text-pu-navy hover:underline">
              Read Community Terms →
            </Link>
            <Link to="/profile" className="font-semibold text-slate-600 hover:underline">
              Manage My Profile &amp; Deletion →
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500">
        {theme.brand.footerLine}
      </footer>
    </div>
  );
}
