import { useState, type FormEvent } from 'react';
import { Ban, CheckCircle2, Flag, X } from 'lucide-react';
import { useAuth } from '../contexts/useAuth';
import { blockCampusUser, REPORT_REASONS, submitReport } from '../lib/safety';
import type { ReportTargetType } from '../types/database';

interface ReportBlockModalProps {
  open: boolean;
  onClose: () => void;
  targetType: ReportTargetType;
  targetId: string;
  targetLabel: string;
  targetUserId?: string | null;
  targetUserName?: string | null;
  onBlocked?: () => void;
}

export function ReportBlockModal({
  open,
  onClose,
  targetType,
  targetId,
  targetLabel,
  targetUserId,
  targetUserName,
  onBlocked,
}: ReportBlockModalProps) {
  const { user } = useAuth();
  const [reason, setReason] = useState<string>(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!open || !user) return null;

  async function handleSubmitReport(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      await submitReport(user.id, targetType, targetId, reason, details);
      setSuccessMsg('Report submitted to campus moderators.');
      setDetails('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit report.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBlockUser() {
    if (!user || !targetUserId || targetUserId === user.id) return;
    setBusy(true);
    setError(null);
    try {
      await blockCampusUser(user.id, targetUserId);
      setSuccessMsg(`${targetUserName ?? 'User'} has been blocked. They can no longer interact with you.`);
      onBlocked?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not block user.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Report or block"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Flag className="h-4 w-4 text-red-600" />
            Report / Safety Action
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1 text-xs text-slate-500">
          Target: <strong>{targetLabel}</strong>
        </p>

        {error && (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-700">
            {error}
          </div>
        )}

        {successMsg ? (
          <div className="mt-4 space-y-3 rounded-xl border border-green-200 bg-green-50 p-4 text-xs text-green-900">
            <p className="flex items-center gap-1.5 font-bold">
              <CheckCircle2 className="h-4 w-4 text-green-700" />
              {successMsg}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-pu-navy px-4 py-2 font-bold text-white"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmitReport} className="mt-4 space-y-3 text-xs">
            <div>
              <label htmlFor="report-reason" className="block font-semibold text-slate-700">
                Reason
              </label>
              <select
                id="report-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
              >
                {REPORT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="report-details" className="block font-semibold text-slate-700">
                Details (Optional)
              </label>
              <textarea
                id="report-details"
                rows={3}
                maxLength={600}
                placeholder="Share helpful context for campus moderators..."
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-pu-navy focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busy ? 'Submitting...' : 'Submit Report'}
              </button>

              {targetUserId && targetUserId !== user.id && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBlockUser()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-2.5 font-bold text-slate-800 hover:bg-slate-200 disabled:opacity-50"
                >
                  <Ban className="h-3.5 w-3.5 text-red-600" />
                  Block User
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
