import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Lock, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../contexts/useAuth';
import {
  fetchLoanMessages,
  isLoanChatUnlocked,
  isLoanChatWritable,
  sendLoanMessage,
  subscribeToLoanMessages,
} from '../lib/chat';
import { fetchMyLoans } from '../lib/loans';
import { detectPaymentPattern } from '../lib/safety';
import type { LoanMessage, LoanWithParties } from '../types/database';

export function ChatPage() {
  const { loanId } = useParams<{ loanId?: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loans, setLoans] = useState<LoanWithParties[]>([]);
  const [messages, setMessages] = useState<LoanMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loadingLoans, setLoadingLoans] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!user) {
      setLoadingLoans(false);
      return;
    }
    let active = true;
    fetchMyLoans(user.id)
      .then((rows) => {
        if (!active) return;
        const unlocked = rows.filter((l) => isLoanChatUnlocked(l.status));
        setLoans(unlocked);
        if (!loanId && unlocked[0]) {
          navigate(`/chat/${unlocked[0].id}`, { replace: true });
        }
        setLoadingLoans(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load chats.');
        setLoadingLoans(false);
      });
    return () => {
      active = false;
    };
  }, [loanId, navigate, user]);

  const activeLoan = useMemo(
    () => loans.find((l) => l.id === loanId) ?? null,
    [loanId, loans],
  );
  const activeLoanId = activeLoan?.id ?? null;

  const loadMessages = useCallback(async () => {
    if (!activeLoanId) {
      setMessages([]);
      return;
    }
    try {
      const rows = await fetchLoanMessages(activeLoanId);
      setMessages(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load messages.');
    }
  }, [activeLoanId]);

  useEffect(() => {
    void loadMessages();
    if (!activeLoanId) return;
    const unsub = subscribeToLoanMessages(activeLoanId, (incoming) => {
      setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
    });
    return unsub;
  }, [activeLoanId, loadMessages]);

  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  const writable = activeLoan ? isLoanChatWritable(activeLoan.status) : false;

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user || !activeLoan || !writable || sending || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      const sent = await sendLoanMessage(activeLoan.id, user.id, draft);
      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <AppShell title="Loan Chat">
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Thread List */}
        <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card lg:col-span-4">
          <h1 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <MessageSquare className="h-4 w-4 text-pu-navy" />
            Loan Chats ({loans.length})
          </h1>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Unlocked only after loan acceptance; read-only once returned.
          </p>

          {loadingLoans ? (
            <div className="mt-3 h-24 animate-pulse rounded-xl bg-slate-100" />
          ) : loans.length === 0 ? (
            <div className="mt-4 rounded-xl bg-pu-surface p-4 text-xs text-slate-600">
              No active loan chats yet. Once a borrow request or offer is accepted, you can
              coordinate pickup here.
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {loans.map((l) => {
                const peer = user?.id === l.lender_id ? l.borrower : l.lender;
                const selected = l.id === activeLoan?.id;
                return (
                  <Link
                    key={l.id}
                    to={`/chat/${l.id}`}
                    className={`block rounded-xl border p-3 text-xs transition ${
                      selected
                        ? 'border-pu-navy bg-pu-navy-soft'
                        : 'border-slate-200 bg-white hover:bg-pu-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold text-slate-900">{l.item_title}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold capitalize text-pu-navy">
                        {l.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      With {peer?.display_name ?? 'Campus Padosi'}
                    </p>
                  </Link>
                );
              })}
            </div>
          )}
        </aside>

        {/* Active Conversation */}
        <section className="flex min-h-[420px] flex-col rounded-2xl border border-slate-200 bg-white shadow-card lg:col-span-8">
          {!activeLoan ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-slate-500">
              <MessageSquare className="h-8 w-8 text-slate-300" />
              <p className="mt-2 font-semibold text-slate-700">Select a loan chat to begin</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">{activeLoan.item_title}</h2>
                  <p className="text-[11px] text-slate-500">
                    Chatting with{' '}
                    <strong>
                      {(user?.id === activeLoan.lender_id
                        ? activeLoan.borrower?.display_name
                        : activeLoan.lender?.display_name) ?? 'Campus Padosi'}
                    </strong>
                  </p>
                </div>
                <Link
                  to={`/loans/${activeLoan.id}`}
                  className="rounded-xl bg-pu-navy-soft px-3 py-1.5 text-xs font-bold text-pu-navy"
                >
                  Open Loan &amp; QR
                </Link>
              </div>

              <div className="flex items-center gap-2 border-b border-slate-100 bg-pu-surface px-5 py-2 text-[11px] text-slate-600">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-pu-navy" />
                <span>
                  Privacy guard active: phone numbers and email addresses typed here are
                  automatically masked. Meet at public campus spots. For free/Ask-First loans:
                  Padosi is free. Never pay anyone. Report if asked.
                </span>
              </div>

              {detectPaymentPattern(draft) && (
                <div
                  role="status"
                  className="mx-5 mt-3 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950"
                >
                  Reminder: On free loans and Ask-First requests, never ask for or send money
                  (₹/UPI/GPay/Paytm). Report any payment request via the loan&apos;s Report button.
                </div>
              )}

              {error && (
                <div role="alert" className="mx-5 mt-3 rounded-xl bg-red-50 p-2.5 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
                {messages.length === 0 ? (
                  <p className="text-center text-xs text-slate-400">
                    No messages yet. Coordinate your campus meetup point and time!
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.sender_id === user?.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs ${
                            isMine
                              ? 'bg-pu-navy text-white'
                              : 'bg-slate-100 text-slate-900'
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{msg.body_masked}</p>
                          <p
                            className={`mt-1 text-[10px] ${
                              isMine ? 'text-white/70' : 'text-slate-400'
                            }`}
                          >
                            {new Date(msg.created_at).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {writable ? (
                <form
                  onSubmit={handleSend}
                  className="flex items-center gap-2 border-t border-slate-200 p-3.5"
                >
                  <input
                    type="text"
                    maxLength={800}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Coordinate meetup time & spot (no phone/email needed)..."
                    className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-xs focus:border-pu-navy focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    aria-label="Send message"
                    className="inline-flex items-center gap-1 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white hover:bg-pu-navy-light disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </button>
                </form>
              ) : (
                <div className="flex items-center justify-center gap-1.5 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-500">
                  <Lock className="h-3.5 w-3.5" />
                  This loan is closed ({activeLoan.status}). Chat is now read-only.
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}
