import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Award,
  Bell,
  Camera,
  ChevronRight,
  ClipboardList,
  Code2,
  FileText,
  Flame,
  History,
  Lock,
  LogOut,
  Package,
  Plus,
  Scale,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { BalanceNudgeBanner } from '../components/BalanceNudgeBanner';
import { PublicReliabilityCard } from '../components/PublicReliabilityCard';
import { useAuth } from '../contexts/useAuth';
import { deleteMyAccount } from '../lib/account';
import { fetchMyActiveSanctions, fetchPublicTrustStats } from '../lib/accountability';
import { removeMyAvatar, resolveAvatarUrl, uploadMyAvatar } from '../lib/avatars';
import { fetchCampusConfig } from '../lib/campusConfig';
import {
  BADGE_META,
  fetchMyKarmaLedger,
  fetchMyTrustSummary,
  formatKarmaEntryMeta,
  formatLendBorrowBalance,
  resolveKarmaBreakdown,
} from '../lib/karma';
import { fetchMyListings } from '../lib/listings';
import type {
  BadgeCode,
  Department,
  KarmaLedgerEntry,
  ListingWithOwner,
  PublicTrustStats,
  SanctionRecord,
  TrustSummary,
  Zone,
} from '../types/database';

const ALL_MILESTONE_BADGES: BadgeCode[] = ['first_lend', 'trusted_lender', 'top_contributor'];

export function ProfilePage() {
  const { user, profile, karmaBalance, signOut, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<TrustSummary | null>(null);
  const [trustStats, setTrustStats] = useState<PublicTrustStats | null>(null);
  const [activeSanctions, setActiveSanctions] = useState<SanctionRecord[]>([]);
  const [ledger, setLedger] = useState<KarmaLedgerEntry[]>([]);
  const [myListings, setMyListings] = useState<ListingWithOwner[]>([]);
  const [zoneName, setZoneName] = useState<string>('');
  const [deptLabel, setDeptLabel] = useState<string>('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void refreshProfile();
    Promise.all([
      fetchMyTrustSummary().catch(() => null),
      fetchMyKarmaLedger().catch(() => []),
      fetchMyListings(user.id).catch(() => []),
      fetchCampusConfig().catch(() => ({ zones: [], departments: [], meetupPoints: [] })),
      fetchPublicTrustStats([user.id]).catch(() => ({} as Record<string, PublicTrustStats>)),
      fetchMyActiveSanctions().catch(() => []),
    ]).then(([trust, entries, items, cfg, statsMap, sanctionsList]) => {
      if (!active) return;
      setSummary(trust);
      setLedger(entries);
      setMyListings(items);
      setTrustStats(statsMap[user.id] ?? null);
      setActiveSanctions(sanctionsList);
      const z = cfg.zones.find((item: Zone) => item.id === profile?.zone_id);
      const d = cfg.departments.find((item: Department) => item.id === profile?.department_id);
      if (z) setZoneName(z.name);
      if (d) setDeptLabel(`${d.program} • ${d.faculty}`);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [profile?.department_id, profile?.zone_id, refreshProfile, user]);

  useEffect(() => {
    let active = true;
    resolveAvatarUrl(profile?.avatar_path)
      .then((url) => {
        if (active) setAvatarUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [profile?.avatar_path]);

  async function handleAvatarSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      const res = await uploadMyAvatar(user.id, file, profile?.avatar_path);
      setAvatarUrl(res.signedUrl);
      await refreshProfile();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Could not upload profile photo.');
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleRemoveAvatar() {
    if (!profile?.avatar_path) return;
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      await removeMyAvatar(profile.avatar_path);
      setAvatarUrl(null);
      await refreshProfile();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Could not remove profile photo.');
    } finally {
      setAvatarBusy(false);
    }
  }

  const { availableKarma, heldKarma } = resolveKarmaBreakdown(summary, karmaBalance);
  const streak = summary?.on_time_streak ?? 0;
  const balance = summary?.lend_borrow_balance ?? 0;
  const earnedBadges = new Set<BadgeCode>(summary?.badges ?? []);

  async function handleDeleteAccount() {
    if (deleteTyped.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteMyAccount();
      await signOut();
      navigate('/login', { replace: true });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete account.');
      setDeleting(false);
    }
  }

  return (
    <AppShell title="Profile">
      {/* Top Profile Identity Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-card">
        <div className="mx-auto flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border-2 border-pu-gold bg-pu-navy text-2xl font-extrabold text-pu-gold-bright shadow">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={profile?.display_name ?? 'Profile avatar'}
              className="h-full w-full object-cover"
            />
          ) : (
            (profile?.display_name ?? 'P').slice(0, 1).toUpperCase()
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-pu-navy/30 bg-pu-navy-soft px-3 py-1 font-semibold text-pu-navy hover:bg-pu-navy hover:text-white">
            <Camera className="h-3.5 w-3.5" />
            {avatarBusy ? 'Uploading...' : avatarUrl ? 'Change Photo (JPG/PNG)' : 'Upload Photo (JPG/PNG)'}
            <input
              type="file"
              accept=".jpg,.jpeg,.png,image/jpeg,image/png"
              disabled={avatarBusy}
              onChange={(e) => void handleAvatarSelect(e)}
              className="hidden"
            />
          </label>
          {avatarUrl && (
            <button
              type="button"
              disabled={avatarBusy}
              onClick={() => void handleRemoveAvatar()}
              className="rounded-full border border-red-200 bg-red-50 px-3 py-1 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
            >
              Remove
            </button>
          )}
        </div>

        {avatarError && (
          <p role="alert" className="mt-2 text-xs font-medium text-red-600">
            {avatarError}
          </p>
        )}

        <h1 className="mt-3 text-xl font-extrabold text-slate-900">
          {profile?.display_name ?? 'Campus Member'}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          {deptLabel || 'Poornima University'}
          {profile?.year_label ? ` • ${profile.year_label}` : ''}
          {zoneName ? ` • ${zoneName}` : ''}
        </p>

        {/* 2 Primary Highlights matching mockup: Karma & Top Contributor / Streak */}
        <div className="mt-5 grid grid-cols-1 gap-3 text-left sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-pu-surface p-3.5">
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-5 w-5 shrink-0 text-pu-gold" />
              <div className="min-w-0">
                <p className="text-lg font-extrabold text-slate-900">{availableKarma}</p>
                <p className="text-[11px] font-medium text-slate-500">
                  Available Karma{heldKarma > 0 ? ` • ${heldKarma} Held` : ''}
                </p>
                <p className="mt-0.5 text-[10px] text-slate-400">
                  Available: {availableKarma} • Held Stake: {heldKarma}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-pu-surface p-3.5">
            <div className="flex items-center gap-2.5">
              <Flame className="h-5 w-5 shrink-0 text-orange-500" />
              <div className="min-w-0">
                <p className="text-lg font-extrabold text-slate-900">
                  On-Time Streak: {streak}
                </p>
                <p className="text-[11px] font-medium text-slate-500">
                  {earnedBadges.has('top_contributor')
                    ? 'Top Contributor (Top 10%)'
                    : 'Consecutive on-time returns'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Lend-Borrow Balance Strip */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-pu-navy-soft px-4 py-2.5 text-xs text-pu-navy">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <Scale className="h-4 w-4" />
            Lend-Borrow Balance: {formatLendBorrowBalance(balance)}
          </span>
          <span className="font-medium">
            {summary?.loans_given ?? 0} lent • {summary?.loans_taken ?? 0} borrowed
          </span>
        </div>

        <div className="mt-3 text-left">
          <PublicReliabilityCard stats={trustStats} title="My Public Reliability Card" />
        </div>
      </section>

      {activeSanctions.length > 0 && (
        <section
          role="alert"
          className="space-y-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-950 shadow-card"
        >
          <p className="font-extrabold">Active Account Sanctions ({activeSanctions.length})</p>
          {activeSanctions.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-white p-3"
            >
              <div>
                <p className="font-bold uppercase tracking-wide text-red-800">
                  {s.sanction_type.replace('_', ' ')}
                </p>
                <p className="mt-0.5 text-slate-700">{s.reason}</p>
                {s.ends_at && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Ends:{' '}
                    {new Date(s.ends_at).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </p>
                )}
              </div>
              {s.is_appealable && s.loan_id && (
                <Link
                  to={`/loans/${s.loan_id}`}
                  className="rounded-lg bg-pu-navy px-3 py-1.5 text-[11px] font-bold text-white hover:bg-pu-navy-light"
                >
                  Request Appeal →
                </Link>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Friendly Borrow-Heavy Nudge */}
      <BalanceNudgeBanner
        loansTaken={summary?.loans_taken ?? 0}
        activeListingsCount={summary?.active_listings_count ?? myListings.length}
      />

      {/* Badges Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Award className="h-4 w-4 text-pu-gold" />
            Campus Trust Badges
          </h2>
          <Link to="/leaderboard" className="text-xs font-semibold text-pu-navy hover:underline">
            Leaderboard →
          </Link>
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {ALL_MILESTONE_BADGES.map((code) => {
            const meta = BADGE_META[code];
            const unlocked = earnedBadges.has(code);
            return (
              <div
                key={code}
                className={`rounded-xl border p-3 text-xs ${
                  unlocked
                    ? 'border-pu-gold/50 bg-pu-surface'
                    : 'border-slate-200 bg-slate-50 opacity-60'
                }`}
              >
                <span
                  className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    unlocked ? meta.tone : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {unlocked ? 'Earned' : 'Locked'}
                </span>
                <p className="mt-1.5 font-bold text-slate-900">{meta.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{meta.subtitle}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Navigation Menu matching mockup */}
      <section className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-card">
        <Link
          to="/loans"
          className="flex items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-800 hover:bg-pu-surface"
        >
          <span className="flex items-center gap-2.5">
            <ClipboardList className="h-4 w-4 text-pu-navy" />
            My Requests &amp; Loans
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </Link>
        <Link
          to="/leaderboard"
          className="flex items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-800 hover:bg-pu-surface"
        >
          <span className="flex items-center gap-2.5">
            <Trophy className="h-4 w-4 text-pu-gold" />
            Campus Karma Leaderboard
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </Link>
        <Link
          to="/notifications"
          className="flex items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-800 hover:bg-pu-surface"
        >
          <span className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-pu-navy" />
            Notifications &amp; Return Reminders
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </Link>
        <Link
          to="/privacy"
          className="flex items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-800 hover:bg-pu-surface"
        >
          <span className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 text-pu-navy" />
            Privacy Notice (DPDP)
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </Link>
        <Link
          to="/terms"
          className="flex items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-800 hover:bg-pu-surface"
        >
          <span className="flex items-center gap-2.5">
            <FileText className="h-4 w-4 text-pu-navy" />
            Community Terms
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </Link>
        <Link
          to="/developers"
          className="flex items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-800 hover:bg-pu-surface"
        >
          <span className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-pu-navy" />
            Developers — Team Nexora
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </Link>
        <button
          type="button"
          onClick={() => void signOut()}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs font-semibold text-red-700 hover:bg-red-50"
        >
          <span className="flex items-center gap-2.5">
            <LogOut className="h-4 w-4" />
            Log Out
          </span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </section>

      {/* My Listings */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">My Listings ({myListings.length})</h2>
          <Link
            to="/add"
            className="inline-flex items-center gap-1 rounded-xl bg-pu-navy px-3 py-1.5 text-xs font-bold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Item
          </Link>
        </div>
        {myListings.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            List your first item to earn +25 Karma! (Up to 2 listing bonuses lifetime.)
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-xs">
            {myListings.map((item) => (
              <li key={item.id} className="flex items-center justify-between py-2.5">
                <Link
                  to={`/item/${item.id}`}
                  className="flex items-center gap-2 font-semibold text-slate-900 hover:text-pu-navy"
                >
                  <Package className="h-4 w-4 text-pu-navy" />
                  {item.title}
                </Link>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-semibold ${
                    item.is_available
                      ? 'bg-green-100 text-green-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {item.is_available ? 'Available' : 'Unavailable'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Append-Only Karma Ledger History */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <History className="h-4 w-4 text-pu-navy" />
            Karma Ledger — Why Did My Karma Change?
          </h2>
          <span className="text-[11px] font-medium text-slate-500">
            {availableKarma} available • {heldKarma} held
          </span>
        </div>
        {loading ? (
          <div className="mt-3 h-20 animate-pulse rounded-xl bg-slate-100" />
        ) : ledger.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No Karma entries yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-xs">
            {ledger.map((entry) => {
              const meta = formatKarmaEntryMeta(entry);
              return (
                <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-pu-surface px-1.5 py-0.5 text-[10px] font-bold text-pu-navy">
                        {meta.typeLabel}
                      </span>
                      <span className="text-[11px] font-bold text-slate-700">
                        {meta.reasonLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 font-medium text-slate-800">{entry.description}</p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(entry.created_at).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 font-extrabold ${meta.typeTone}`}
                  >
                    {meta.deltaLabel}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Private Account Info */}
      {profile && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-card">
          <p className="flex items-center gap-1.5 font-bold text-slate-900">
            <Lock className="h-3.5 w-3.5 text-pu-navy" />
            Private Account Info (Never Shown to Peers)
          </p>
          <div className="mt-2 space-y-1 text-slate-600">
            <p>
              <strong>Email:</strong> {profile.email}
            </p>
            <p>
              <strong>Room Number:</strong> {profile.room_number ?? 'Not provided'}
            </p>
          </div>
        </section>
      )}

      {/* Self-Service Account Deletion (DPDP Right to Erasure) */}
      <section className="rounded-2xl border border-red-200 bg-white p-5 text-xs shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 font-bold text-red-700">
              <Trash2 className="h-4 w-4" />
              Delete Account &amp; Personal Data
            </h2>
            <p className="mt-0.5 text-slate-600">
              Removes your email, display name, room number, and active sessions. Anonymised
              historical loan records are preserved for campus integrity.
            </p>
          </div>
          {!showDeleteConfirm && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 font-bold text-red-700 hover:bg-red-100"
            >
              Delete Account
            </button>
          )}
        </div>

        {showDeleteConfirm && (
          <div className="mt-4 space-y-3 rounded-xl bg-red-50 p-4">
            {deleteError && (
              <p role="alert" className="font-semibold text-red-700">
                {deleteError}
              </p>
            )}
            <label htmlFor="confirm-delete-input" className="block font-semibold text-red-900">
              Type <code>DELETE</code> to permanently erase your personal account data:
            </label>
            <input
              id="confirm-delete-input"
              type="text"
              value={deleteTyped}
              onChange={(e) => setDeleteTyped(e.target.value)}
              placeholder="DELETE"
              className="w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-xs"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={deleting || deleteTyped.trim().toUpperCase() !== 'DELETE'}
                onClick={() => void handleDeleteAccount()}
                className="rounded-xl bg-red-700 px-4 py-2 font-bold text-white disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Confirm Permanent Deletion'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setDeleteTyped('');
                  setDeleteError(null);
                }}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </AppShell>
  );
}
