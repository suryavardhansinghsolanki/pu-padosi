import { Link } from 'react-router-dom';
import { HeartHandshake, Plus } from 'lucide-react';
import { shouldShowBalanceNudge } from '../lib/karma';

interface BalanceNudgeBannerProps {
  loansTaken: number;
  activeListingsCount: number;
}

export function BalanceNudgeBanner({
  loansTaken,
  activeListingsCount,
}: BalanceNudgeBannerProps) {
  if (!shouldShowBalanceNudge(loansTaken, activeListingsCount)) {
    return null;
  }

  return (
    <section
      role="status"
      className="flex flex-col justify-between gap-3 rounded-2xl border border-pu-gold/60 bg-pu-gold-soft/70 p-4 text-xs text-amber-950 shadow-card sm:flex-row sm:items-center"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-pu-gold text-pu-navy-dark">
          <HeartHandshake className="h-5 w-5" />
        </span>
        <div>
          <p className="font-extrabold text-pu-navy-dark">
            You&apos;ve borrowed {loansTaken} times — list 1–2 items to help your Padosis!
          </p>
          <p className="mt-0.5 text-amber-900">
            Borrowing is always free, and sharing even 1 textbook or calculator keeps our campus
            community thriving (+25 Karma for your first 2 listings).
          </p>
        </div>
      </div>

      <Link
        to="/add"
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-pu-navy px-3.5 py-2 font-bold text-white shadow-sm hover:bg-pu-navy-light"
      >
        <Plus className="h-3.5 w-3.5" />
        List an Item
      </Link>
    </section>
  );
}
