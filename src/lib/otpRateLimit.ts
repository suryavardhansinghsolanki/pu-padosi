const STORAGE_KEY = 'pu_padosi_otp_rate_limit_v1';
const COOLDOWN_MS = 60_000; // 60 seconds between OTP requests
const WINDOW_MS = 15 * 60_000; // 15-minute sliding window
const MAX_REQUESTS_IN_WINDOW = 5;

interface RateLimitState {
  timestampsByEmail: Record<string, number[]>;
}

function readState(): RateLimitState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { timestampsByEmail: {} };
    const parsed = JSON.parse(raw) as RateLimitState;
    return parsed && typeof parsed.timestampsByEmail === 'object'
      ? parsed
      : { timestampsByEmail: {} };
  } catch {
    return { timestampsByEmail: {} };
  }
}

function writeState(state: RateLimitState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

export interface OtpRateLimitStatus {
  allowed: boolean;
  waitSeconds: number;
  reason: 'ok' | 'cooldown' | 'window_cap';
  remainingInWindow: number;
}

export function checkOtpRateLimit(
  email: string,
  nowMs: number = Date.now(),
): OtpRateLimitStatus {
  const key = email.trim().toLowerCase();
  const state = readState();
  const recent = (state.timestampsByEmail[key] ?? []).filter((ts) => nowMs - ts < WINDOW_MS);

  const last = recent[recent.length - 1];
  if (last !== undefined && nowMs - last < COOLDOWN_MS) {
    return {
      allowed: false,
      waitSeconds: Math.ceil((COOLDOWN_MS - (nowMs - last)) / 1000),
      reason: 'cooldown',
      remainingInWindow: Math.max(0, MAX_REQUESTS_IN_WINDOW - recent.length),
    };
  }

  if (recent.length >= MAX_REQUESTS_IN_WINDOW) {
    const oldest = recent[0] ?? nowMs;
    return {
      allowed: false,
      waitSeconds: Math.ceil((WINDOW_MS - (nowMs - oldest)) / 1000),
      reason: 'window_cap',
      remainingInWindow: 0,
    };
  }

  return {
    allowed: true,
    waitSeconds: 0,
    reason: 'ok',
    remainingInWindow: MAX_REQUESTS_IN_WINDOW - recent.length,
  };
}

export function recordOtpRequest(email: string, nowMs: number = Date.now()): void {
  const key = email.trim().toLowerCase();
  const state = readState();
  const recent = (state.timestampsByEmail[key] ?? []).filter((ts) => nowMs - ts < WINDOW_MS);
  recent.push(nowMs);
  state.timestampsByEmail[key] = recent;
  writeState(state);
}

export function clearOtpRateLimitForTest(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
