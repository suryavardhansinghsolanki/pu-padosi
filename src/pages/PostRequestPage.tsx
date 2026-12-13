import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertOctagon, CalendarClock, CheckCircle2, ShieldAlert } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import { fetchMyBorrowEligibility } from '../lib/accountability';
import { fetchCampusConfig } from '../lib/campusConfig';
import { findProhibitedItemMatch, PROHIBITED_ITEM_RULES } from '../lib/prohibitedItems';
import {
  buildPresetWindow,
  createBorrowRequest,
  createRequestSchema,
} from '../lib/requests';
import {
  LISTING_CATEGORIES,
  type BorrowEligibility,
  type ListingCategory,
  type MeetupPoint,
  type Zone,
} from '../types/database';

export function PostRequestPage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();

  const defaultWindow = useMemo(() => buildPresetWindow('tomorrow_morning'), []);

  const [zones, setZones] = useState<Zone[]>([]);
  const [meetupPoints, setMeetupPoints] = useState<MeetupPoint[]>([]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ListingCategory>('Electronics');
  const [neededFrom, setNeededFrom] = useState(defaultWindow.from);
  const [neededUntil, setNeededUntil] = useState(defaultWindow.until);
  const [zoneId, setZoneId] = useState(profile?.zone_id ?? '');
  const [meetupPointId, setMeetupPointId] = useState('');
  const [notes, setNotes] = useState('');
  const [eligibility, setEligibility] = useState<BorrowEligibility | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCampusConfig()
      .then((cfg) => {
        setZones(cfg.zones);
        setMeetupPoints(cfg.meetupPoints);
        if (!zoneId && profile?.zone_id) setZoneId(profile.zone_id);
        else if (!zoneId && cfg.zones[0]) setZoneId(cfg.zones[0].id);
      })
      .catch(() => {
        // ignore non-fatal load issue; submit will validate
      });
  }, [profile?.zone_id, zoneId]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    fetchMyBorrowEligibility()
      .then((status) => {
        if (active) setEligibility(status);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const prohibitedMatch = useMemo(
    () => findProhibitedItemMatch(title, notes),
    [title, notes],
  );

  function applyPreset(preset: 'next_4h' | 'tomorrow_morning' | 'next_3_days') {
    const win = buildPresetWindow(preset);
    setNeededFrom(win.from);
    setNeededUntil(win.until);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!user) return;

    const parsed = createRequestSchema.safeParse({
      title,
      category,
      notes,
      neededFrom,
      neededUntil,
      zoneId,
      meetupPointId,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the request details.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createBorrowRequest(user.id, parsed.data);
      navigate(`/requests/${created.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post request.');
      setSubmitting(false);
    }
  }

  return (
    <AppShell title="Post Request">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        {/* Mode Switcher matching + bottom nav entry */}
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 text-xs font-bold shadow-card">
          <Link
            to="/add"
            className="rounded-xl py-2 text-center text-slate-600 transition hover:bg-slate-100 hover:text-pu-navy"
          >
            Lend an Item
          </Link>
          <span className="rounded-xl bg-pu-navy py-2 text-center text-white shadow-sm">
            Post Borrow Request
          </span>
        </div>

        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">Ask-First Community Rule</p>
              <p className="mt-0.5 text-amber-900">
                Free borrowing only. Never request{' '}
                {PROHIBITED_ITEM_RULES.map((r) => r.category).join(', ')}.
              </p>
            </div>
          </div>
        </section>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:p-6"
          noValidate
        >
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">Ask Your Padosis</h1>
            <p className="text-xs text-slate-500">
              Your request appears live for verified Poornima students so owners can offer help.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {error}
            </div>
          )}

          {eligibility && !eligibility.allowed && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900"
            >
              <p className="flex items-center gap-1.5 font-extrabold">
                <ShieldAlert className="h-4 w-4 shrink-0 text-red-700" />
                Borrowing Currently Paused
              </p>
              <p className="mt-1">
                {eligibility.reasons[0] ??
                  `Active borrow limit reached (${eligibility.active_borrows}/${eligibility.max_active_borrows}).`}
              </p>
              {eligibility.overdue_count > 0 && (
                <Link to="/loans" className="mt-1.5 inline-block font-bold text-red-800 underline">
                  Go to My Requests &amp; Loans to return your overdue item →
                </Link>
              )}
            </div>
          )}

          {prohibitedMatch.matched && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
            >
              Blocked keyword detected (&ldquo;{prohibitedMatch.keyword}&rdquo; —{' '}
              {prohibitedMatch.category}).
            </div>
          )}

          <div>
            <label htmlFor="req-title" className="block text-xs font-semibold text-slate-700">
              What do you need? *
            </label>
            <input
              id="req-title"
              type="text"
              maxLength={100}
              placeholder="e.g., Need a scientific calculator for tomorrow's exam"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="req-category" className="block text-xs font-semibold text-slate-700">
                Category *
              </label>
              <select
                id="req-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ListingCategory)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              >
                {LISTING_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="req-zone" className="block text-xs font-semibold text-slate-700">
                Your Zone *
              </label>
              <select
                id="req-zone"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
                required
              >
                <option value="">Select zone</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Time Window Presets + Custom Pickers */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                <CalendarClock className="h-3.5 w-3.5 text-pu-navy" />
                Time Window Needed *
              </span>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => applyPreset('next_4h')}
                  className="rounded-full bg-pu-navy-soft px-2.5 py-1 font-semibold text-pu-navy hover:bg-pu-navy hover:text-white"
                >
                  Next 4 hrs
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('tomorrow_morning')}
                  className="rounded-full bg-pu-navy-soft px-2.5 py-1 font-semibold text-pu-navy hover:bg-pu-navy hover:text-white"
                >
                  Tomorrow 10am–2pm
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('next_3_days')}
                  className="rounded-full bg-pu-navy-soft px-2.5 py-1 font-semibold text-pu-navy hover:bg-pu-navy hover:text-white"
                >
                  3 Days
                </button>
              </div>
            </div>

            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="req-from" className="block text-[11px] font-medium text-slate-500">
                  Needed From
                </label>
                <input
                  id="req-from"
                  type="datetime-local"
                  value={neededFrom}
                  onChange={(e) => setNeededFrom(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                  required
                />
              </div>
              <div>
                <label htmlFor="req-until" className="block text-[11px] font-medium text-slate-500">
                  Return By
                </label>
                <input
                  id="req-until"
                  type="datetime-local"
                  value={neededUntil}
                  onChange={(e) => setNeededUntil(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
                  required
                />
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="req-meetup" className="block text-xs font-semibold text-slate-700">
              Preferred Public Meetup Point (Optional)
            </label>
            <select
              id="req-meetup"
              value={meetupPointId}
              onChange={(e) => setMeetupPointId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
            >
              <option value="">Any campus meetup spot</option>
              {meetupPoints.map((mp) => (
                <option key={mp.id} value={mp.id}>
                  {mp.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="req-notes" className="block text-xs font-semibold text-slate-700">
              Notes (Optional)
            </label>
            <textarea
              id="req-notes"
              rows={3}
              maxLength={500}
              placeholder="Any specific model, edition, or timing note..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || prohibitedMatch.matched || Boolean(eligibility && !eligibility.allowed)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-pu-navy py-3 text-sm font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4 text-pu-gold-bright" />
            {submitting ? 'Posting Live Request...' : 'Post Live Request'}
          </button>
        </form>
      </div>
    </AppShell>
  );
}
