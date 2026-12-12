import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Bell,
  ClipboardList,
  Compass,
  HandHelping,
  Home,
  LogOut,
  MessageSquare,
  Plus,
  Shield,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/useAuth';
import {
  fetchMyNotifications,
  subscribeToNotificationsRealtime,
  syncLoanReminders,
} from '../lib/notifications';
import { theme } from '../styles/theme';
import { PwaStatusBar } from './PwaStatusBar';

interface AppShellProps {
  children: ReactNode;
  title?: string;
}

export function AppShell({ children, title }: AppShellProps) {
  const { user, profile, karmaBalance, signOut } = useAuth();
  const location = useLocation();
  const isAdmin = profile?.role === 'admin';
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (title) {
      document.title = `${title} — ${theme.brand.name}`;
    } else {
      document.title = `${theme.brand.name} — ${theme.brand.university}`;
    }
  }, [title]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const refreshUnread = () => {
      void syncLoanReminders().then(() =>
        fetchMyNotifications()
          .then((list) => {
            if (active) setUnreadCount(list.filter((n) => !n.read_at).length);
          })
          .catch(() => {}),
      );
    };
    refreshUnread();
    const unsub = subscribeToNotificationsRealtime(user.id, refreshUnread);
    return () => {
      active = false;
      unsub();
    };
  }, [user]);

  const navItems = [
    { to: '/home', label: 'Home', icon: Home },
    { to: '/explore', label: 'Explore', icon: Compass },
    { to: '/requests', label: 'Requests', icon: HandHelping },
    { to: '/add', label: 'Add', icon: Plus, primary: true },
    { to: '/loans', label: 'Loans', icon: ClipboardList },
    { to: '/chat', label: 'Chat', icon: MessageSquare },
    { to: '/profile', label: 'Profile', icon: User },
  ];

  const mobileNavItems = navItems.filter((i) => i.to !== '/requests' && i.to !== '/loans');

  return (
    <div className="flex min-h-screen flex-col bg-pu-surface pb-20 text-slate-900 lg:pb-0">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-pu-gold focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-pu-navy-dark"
      >
        Skip to main content
      </a>

      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-gradient-to-r from-pu-navy via-[#133682] to-pu-navy-dark text-white shadow-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand (always single-line, never overlaps nav) */}
          <Link to="/home" className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
            <img
              src="/pu-padosi-crest.svg"
              alt="PU Padosi Crest"
              className="h-9 w-9 shrink-0 rounded-xl border border-pu-gold/50 bg-pu-navy-dark p-0.5 sm:h-10 sm:w-10"
            />
            <div className="leading-tight">
              <span className="block text-base font-extrabold tracking-tight text-white">
                {theme.brand.name}
              </span>
              <span className="block text-[11px] font-medium text-pu-gold-bright">
                {theme.brand.university}
              </span>
            </div>
          </Link>

          {/* Desktop Navigation (shown at lg >= 1024px so items never squeeze/wrap) */}
          <nav
            className="hidden items-center gap-1 lg:flex"
            aria-label="Primary navigation"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                location.pathname === item.to ||
                (item.to !== '/home' && location.pathname.startsWith(`${item.to}/`));
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition xl:px-3 ${
                    active
                      ? 'bg-pu-gold text-pu-navy-dark shadow-sm'
                      : 'text-white/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Actions: Karma + Notifications + Admin + Logout */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Link
              to="/leaderboard"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-pu-gold/20 px-2.5 py-1 text-xs font-bold text-pu-gold-bright ring-1 ring-pu-gold/40 transition hover:bg-pu-gold/30"
              title="Campus Karma Leaderboard"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>{karmaBalance} Karma</span>
            </Link>

            <Link
              to="/notifications"
              aria-label="Notifications"
              className="relative inline-flex shrink-0 items-center justify-center rounded-lg bg-white/10 p-2 text-white/90 transition hover:bg-white/20"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-pu-gold px-1 text-[10px] font-extrabold text-pu-navy-dark">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Link>

            {isAdmin && (
              <Link
                to="/admin"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/25"
              >
                <Shield className="h-3.5 w-3.5 shrink-0 text-pu-gold-bright" />
                <span className="hidden sm:inline">Admin</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white/90 transition hover:bg-white/20"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-5 focus:outline-none sm:px-6"
      >
        <PwaStatusBar />
        {children}
      </main>

      {/* Footer Line (Rule 7) + Privacy/Terms Links */}
      <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500">
        <p>{theme.brand.footerLine}</p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-4 text-[11px]">
          <Link to="/privacy" className="font-semibold text-pu-navy hover:underline">
            Privacy Policy
          </Link>
          <Link to="/terms" className="font-semibold text-pu-navy hover:underline">
            Community Terms
          </Link>
          <Link to="/developers" className="font-semibold text-pu-navy hover:underline">
            Built by Team Nexora
          </Link>
        </div>
      </footer>

      {/* Mobile & Tablet Bottom Navigation (5 centered grid slots) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 items-center border-t border-slate-200 bg-white px-2 py-1.5 shadow-nav lg:hidden"
      >
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const active =
            location.pathname === item.to ||
            (item.to !== '/home' && location.pathname.startsWith(`${item.to}/`));
          if (item.primary) {
            return (
              <div key={item.to} className="flex justify-center">
                <Link
                  to={item.to}
                  aria-label="Add item"
                  className="-mt-5 flex h-12 w-12 items-center justify-center rounded-full bg-pu-navy text-white shadow-lg ring-4 ring-white transition hover:bg-pu-navy-light"
                >
                  <Icon className="h-5 w-5" />
                </Link>
              </div>
            );
          }
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[11px] font-medium ${
                active ? 'font-bold text-pu-navy' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
