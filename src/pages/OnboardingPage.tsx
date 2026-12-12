import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Lock, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/useAuth';
import { fetchCampusConfig, groupDepartmentsByFaculty } from '../lib/campusConfig';
import { onboardingSchema, suggestAdmissionFromEmail } from '../lib/validation';
import { theme } from '../styles/theme';
import { YEAR_LABELS, type Department, type YearLabel, type Zone } from '../types/database';

export function OnboardingPage() {
  const { user, completeOnboarding, signOut } = useAuth();
  const navigate = useNavigate();

  const suggestion = useMemo(
    () => suggestAdmissionFromEmail(user?.email ?? ''),
    [user?.email],
  );

  const [zones, setZones] = useState<Zone[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [yearLabel, setYearLabel] = useState<YearLabel>(
    suggestion.suggestedYearLabel ?? '1st Year',
  );
  const [admissionYear, setAdmissionYear] = useState<string>(
    suggestion.admissionYear ? String(suggestion.admissionYear) : '',
  );
  const [zoneId, setZoneId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [isAdultConfirmed, setIsAdultConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    fetchCampusConfig()
      .then((data) => {
        if (!active) return;
        setZones(data.zones);
        setDepartments(data.departments);
        setConfigLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setConfigError(err instanceof Error ? err.message : 'Failed to load campus options.');
        setConfigLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const groupedDepartments = useMemo(
    () => groupDepartmentsByFaculty(departments),
    [departments],
  );

  const selectedZone = useMemo(
    () => zones.find((z) => z.id === zoneId) ?? null,
    [zoneId, zones],
  );

  const isDayScholar = Boolean(
    selectedZone &&
      (selectedZone.slug === 'day-scholar' ||
        selectedZone.name.toLowerCase().includes('day scholar')),
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedYear =
      admissionYear.trim().length > 0 ? Number.parseInt(admissionYear.trim(), 10) : null;

    const result = onboardingSchema.safeParse({
      displayName,
      yearLabel,
      admissionYear: Number.isNaN(parsedYear) ? null : parsedYear,
      zoneId,
      departmentId,
      roomNumber: isDayScholar ? '' : roomNumber,
      isAdultConfirmed,
      termsAccepted,
    });

    if (!result.success) {
      setError(result.error.issues[0]?.message ?? 'Please fill all required fields.');
      return;
    }

    setSubmitting(true);
    const saveRes = await completeOnboarding(result.data);
    setSubmitting(false);

    if (!saveRes.ok) {
      setError(saveRes.error ?? 'Could not save campus verification.');
      return;
    }

    navigate('/home', { replace: true });
  }

  return (
    <div className="flex min-h-screen flex-col bg-pu-surface">
      <header className="bg-pu-navy px-4 py-4 text-white shadow-sm">
        <div className="mx-auto flex max-w-xl items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/pu-padosi-crest.svg"
              alt="PU Padosi Crest"
              className="h-9 w-9 rounded-lg border border-pu-gold/50 bg-pu-navy-dark p-0.5"
            />
            <div>
              <h1 className="text-base font-bold">Campus Verification</h1>
              <p className="text-[11px] text-pu-gold-bright">{user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="text-xs font-medium text-white/80 hover:text-white"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-6">
        {/* Starter Karma Banner */}
        <div className="rounded-2xl border border-pu-gold/50 bg-gradient-to-r from-pu-navy to-[#133682] p-4 text-white shadow-card">
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-pu-gold-bright" />
            <p className="text-sm font-medium">
              <strong>Welcome!</strong> You start with{' '}
              <span className="font-bold text-pu-gold-bright">50 Karma Credits</span>. List 1 item
              to earn <strong>+25</strong>.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:p-6"
          noValidate
        >
          {(error || configError) && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {error ?? configError}
            </div>
          )}

          {/* Display Name */}
          <div>
            <label htmlFor="display-name" className="block text-xs font-semibold text-slate-700">
              Display Name *
            </label>
            <input
              id="display-name"
              type="text"
              placeholder="e.g., Student Name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              required
            />
          </div>

          {/* Year Pills + Admission Year Suggestion */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Current Year *</span>
              {suggestion.admissionYear && (
                <span className="text-[11px] font-medium text-pu-navy">
                  Detected {suggestion.admissionYear} batch from your ID
                </span>
              )}
            </div>

            <div className="mt-2 flex flex-wrap gap-2">
              {YEAR_LABELS.map((pill) => (
                <button
                  key={pill}
                  type="button"
                  onClick={() => setYearLabel(pill)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    yearLabel === pill
                      ? 'bg-pu-navy text-white shadow-sm'
                      : 'border border-slate-300 bg-white text-slate-700 hover:border-pu-navy'
                  }`}
                >
                  {pill}
                </button>
              ))}
            </div>

            <div className="mt-3">
              <label
                htmlFor="admission-year"
                className="block text-[11px] font-medium text-slate-600"
              >
                Confirm Admission Year (optional)
              </label>
              <input
                id="admission-year"
                type="number"
                min={2015}
                max={2035}
                placeholder="e.g., 2024"
                value={admissionYear}
                onChange={(e) => setAdmissionYear(e.target.value)}
                className="mt-1 w-36 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-pu-navy focus:outline-none"
              />
            </div>
          </div>

          {/* Living Zone Dropdown (DB-driven) */}
          <div>
            <label htmlFor="zone-select" className="block text-xs font-semibold text-slate-700">
              Living Zone *
            </label>
            <select
              id="zone-select"
              value={zoneId}
              onChange={(e) => {
                const nextId = e.target.value;
                setZoneId(nextId);
                const nextZone = zones.find((z) => z.id === nextId);
                if (
                  nextZone &&
                  (nextZone.slug === 'day-scholar' ||
                    nextZone.name.toLowerCase().includes('day scholar'))
                ) {
                  setRoomNumber('');
                }
              }}
              disabled={configLoading}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              required
            >
              <option value="">
                {configLoading ? 'Loading campus zones...' : 'Select hostel or Day Scholar'}
              </option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>

          {/* Department / Program Dropdown (DB-driven, grouped by Faculty) */}
          <div>
            <label htmlFor="dept-select" className="block text-xs font-semibold text-slate-700">
              Faculty &amp; Program *
            </label>
            <select
              id="dept-select"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              disabled={configLoading}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              required
            >
              <option value="">
                {configLoading ? 'Loading Poornima departments...' : 'Select faculty & program'}
              </option>
              {groupedDepartments.map((group) => (
                <optgroup key={group.faculty} label={group.faculty}>
                  {group.items.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.program} ({group.faculty})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          {/* Optional Private Room Number (hidden dynamically for Day Scholars) */}
          {!isDayScholar && (
            <div>
              <label htmlFor="room-number" className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Lock className="h-3.5 w-3.5 text-pu-navy" />
                Room Number (Optional &amp; Private)
              </label>
              <input
                id="room-number"
                type="text"
                maxLength={20}
                placeholder="e.g., B-204 (never shown to other students)"
                value={roomNumber}
                onChange={(e) => setRoomNumber(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-pu-navy focus:outline-none focus:ring-2 focus:ring-pu-navy/20"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Stored privately on your account only. Handovers always happen at public campus meetup
                points.
              </p>
            </div>
          )}

          {/* 18+ and Terms/Privacy Confirmations */}
          <div className="space-y-2.5 rounded-xl bg-pu-surface p-3.5 text-xs text-slate-700">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={isAdultConfirmed}
                onChange={(e) => setIsAdultConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-pu-navy focus:ring-pu-navy"
              />
              <span>I confirm that I am 18 years of age or older.</span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-pu-navy focus:ring-pu-navy"
              />
              <span>
                I accept PU Padosi&apos;s{' '}
                <Link to="/terms" target="_blank" className="font-bold text-pu-navy underline">
                  Community Terms
                </Link>{' '}
                and{' '}
                <Link to="/privacy" target="_blank" className="font-bold text-pu-navy underline">
                  Privacy Policy
                </Link>{' '}
                (email &amp; room number stay private).
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting || configLoading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-pu-navy py-3 text-sm font-bold text-white shadow-sm transition hover:bg-pu-navy-light disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4 text-pu-gold-bright" />
            {submitting ? 'Completing Verification...' : 'Complete Verification & Claim +50 Karma'}
          </button>
        </form>
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500">
        {theme.brand.footerLine}
      </footer>
    </div>
  );
}
