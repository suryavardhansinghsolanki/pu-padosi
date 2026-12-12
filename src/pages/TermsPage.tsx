import { Link } from 'react-router-dom';
import { ArrowLeft, FileText } from 'lucide-react';
import { PROHIBITED_ITEM_RULES } from '../lib/prohibitedItems';
import { theme } from '../styles/theme';

export function TermsPage() {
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
          <span className="text-xs font-bold">Community Terms</span>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
          <div className="flex items-center gap-2.5">
            <FileText className="h-6 w-6 text-pu-navy" />
            <div>
              <h1 className="text-xl font-extrabold text-slate-900">
                PU Padosi Campus Community Terms
              </h1>
              <p className="text-xs text-slate-500">
                Rules for safe, free, zero-deposit sharing at Poornima University
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4 text-xs leading-relaxed text-slate-700">
            <div>
              <h2 className="text-sm font-bold text-pu-navy">1. Eligibility</h2>
              <p className="mt-1">
                PU Padosi is restricted to adults (18+) with a valid, active{' '}
                <code>@poornima.edu.in</code> email ID.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-bold text-pu-navy">2. Free Non-Monetary Sharing</h2>
              <p className="mt-1">
                All loans on PU Padosi are 100% free. Charging rent, deposits, or late fees is
                prohibited. Karma Credits are non-monetary community trust points only.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-bold text-pu-navy">3. Prohibited Items</h2>
              <p className="mt-1">
                You may never list or request:{' '}
                <strong>{PROHIBITED_ITEM_RULES.map((r) => r.category).join(', ')}</strong>.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-bold text-pu-navy">
                4. Public Meetups, QR Handover &amp; Disputes
              </h2>
              <p className="mt-1">
                Always exchange items at public campus meetup points (Main Gate Hub, Central
                Library, Academic Block Reception, Hostel Reception, Food Court/Canteen). Both
                parties must complete the 2-minute QR scan and condition photos at pickup and
                return. Campus admins review safety reports and disputes and may deduct Karma
                (-15) or suspend accounts for violations.
              </p>
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-4 text-xs">
            <Link to="/privacy" className="font-bold text-pu-navy hover:underline">
              Read Privacy Notice →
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
