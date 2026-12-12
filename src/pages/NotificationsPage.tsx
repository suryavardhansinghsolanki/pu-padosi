import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import {
  fetchMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeToNotificationsRealtime,
  syncLoanReminders,
} from '../lib/notifications';
import type { AppNotification } from '../types/database';

export function NotificationsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    try {
      await syncLoanReminders();
      const rows = await fetchMyNotifications();
      setItems(rows);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void loadNotifications();
    const unsub = subscribeToNotificationsRealtime(user.id, () => {
      void loadNotifications();
    });
    return unsub;
  }, [loadNotifications, user]);

  async function handleMarkAllRead() {
    if (!user) return;
    try {
      await markAllNotificationsRead(user.id);
      await loadNotifications();
    } catch {
      // Non-fatal notification update failure
    }
  }

  async function handleMarkOne(id: string) {
    try {
      await markNotificationRead(id);
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)),
      );
    } catch {
      // Non-fatal notification update failure
    }
  }

  const unreadCount = items.filter((n) => !n.read_at).length;

  return (
    <AppShell title="Notifications">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-pu-navy" />
          <h1 className="text-xl font-extrabold text-slate-900">
            Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
          </h1>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            className="inline-flex items-center gap-1 rounded-xl bg-pu-navy-soft px-3 py-1.5 text-xs font-bold text-pu-navy"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Mark all read
          </button>
        )}
      </div>

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 animate-pulse rounded-2xl bg-white" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card">
          <p className="text-sm font-bold text-slate-900">No notifications yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Return reminders (24h before due, at due time, overdue) and loan updates appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <div
              key={n.id}
              onClick={() => {
                if (!n.read_at) void handleMarkOne(n.id);
              }}
              className={`rounded-2xl border p-4 shadow-card transition ${
                n.read_at
                  ? 'border-slate-200 bg-white'
                  : 'border-pu-navy/30 bg-pu-navy-soft/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">{n.title}</h2>
                <span className="text-[11px] text-slate-400">
                  {new Date(n.created_at).toLocaleString('en-IN', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-700">{n.body}</p>
              {n.ref_type === 'loan' && n.ref_id && (
                <Link
                  to={`/loans/${n.ref_id}`}
                  className="mt-2 inline-block text-xs font-bold text-pu-navy hover:underline"
                >
                  Open Loan →
                </Link>
              )}
            </div>
          ))}
        </div>
      )}
    </AppShell>
  );
}
