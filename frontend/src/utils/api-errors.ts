/**
 * Transport / auth / OCR user-facing error helpers (no React Native imports).
 * Safe for Node verify scripts.
 */

export type ApiErrorLike = {
  status?: number;
  detail?: string | Record<string, any>;
  code?: "NETWORK" | "TIMEOUT" | "ABORTED" | "UNEXPECTED";
};

export const USER_CONNECT_ERROR =
  "Unable to connect to server. Please check your internet connection or try again.";

/** Unexpected HTML / challenge / non-JSON server body — never show raw response text. */
export const USER_UNEXPECTED_RESPONSE =
  "Unable to connect to the server. Please try again shortly.";

/** Generic transport timeout — never OCR-specific (login must not show OCR copy). */
export const GENERIC_TIMEOUT_USER_MESSAGE =
  "The server is taking too long to respond. Please try again.";

/** OCR-only timeout copy — used solely by Action Diary OCR requests. */
export const OCR_TIMEOUT_USER_MESSAGE =
  "OCR is still running longer than expected. Please try again with a clearer crop, or wait and retry.";

function detailText(err: ApiErrorLike | undefined): string {
  const d = err?.detail;
  if (typeof d === "string") return d;
  if (d && typeof d === "object" && "message" in d) return String((d as { message: unknown }).message);
  return "";
}

/** True when a body is HTML, JavaScript, or a Cloudflare browser challenge page. */
export function looksLikeUnsafeServerBody(text: string): boolean {
  const t = (text || "").trim();
  if (!t) return false;
  if (/<!doctype\s+html/i.test(t) || /<html[\s>]/i.test(t)) return true;
  if (/challenges\.cloudflare\.com/i.test(t)) return true;
  if (/enable javascript and cookies to continue/i.test(t)) return true;
  if (/just a moment/i.test(t) && /cloudflare|challenge|cdn-cgi/i.test(t)) return true;
  if (/<script[\s>]/i.test(t) && /<\/script>/i.test(t)) return true;
  return false;
}

export function isJsonContentType(contentType: string | null | undefined): boolean {
  const ct = (contentType || "").toLowerCase();
  return ct.includes("application/json") || ct.includes("+json");
}

function safeUserText(text: string): string {
  if (!text) return "";
  if (looksLikeUnsafeServerBody(text)) return USER_UNEXPECTED_RESPONSE;
  return text;
}

export function apiErrorMessage(e: unknown, fallback = "Request failed"): string {
  const err = e as ApiErrorLike | undefined;
  const status = typeof err?.status === "number" ? err.status : undefined;
  const text = safeUserText(detailText(err));

  if (err?.code === "UNEXPECTED") {
    return USER_UNEXPECTED_RESPONSE;
  }

  if (status === 0) {
    if (err?.code === "TIMEOUT") {
      return text || GENERIC_TIMEOUT_USER_MESSAGE;
    }
    if (err?.code === "ABORTED") {
      return text || "Request cancelled.";
    }
    return USER_CONNECT_ERROR;
  }

  if (text) {
    if (text === USER_UNEXPECTED_RESPONSE) return USER_UNEXPECTED_RESPONSE;
    if (typeof __DEV__ !== "undefined" && __DEV__ && status && status >= 400) {
      return `${fallback}: ${text} (${status})`;
    }
    return text;
  }
  if (status && status >= 400) {
    return typeof __DEV__ !== "undefined" && __DEV__ ? `${fallback} (${status})` : fallback;
  }
  return fallback;
}

/**
 * Login/signup error mapping — never surfaces OCR/extraction copy on auth screens.
 */
export function authErrorMessage(e: unknown, fallback = "Login failed"): string {
  const err = e as ApiErrorLike | undefined;
  const status = typeof err?.status === "number" ? err.status : undefined;
  const text = safeUserText(detailText(err));

  if (err?.code === "UNEXPECTED" || text === USER_UNEXPECTED_RESPONSE) {
    return USER_UNEXPECTED_RESPONSE;
  }

  if (status === 0) {
    if (err?.code === "TIMEOUT") {
      return "Sign-in is taking longer than expected. The server may be waking up — please try again.";
    }
    if (err?.code === "ABORTED") {
      return "Sign-in was cancelled. Please try again.";
    }
    return USER_CONNECT_ERROR;
  }

  if (text && /OCR|extraction|clearer crop/i.test(text)) {
    return fallback;
  }

  if (status === 401 || status === 403) {
    return text || "Incorrect username or password";
  }
  if (text) {
    if (typeof __DEV__ !== "undefined" && __DEV__ && status && status >= 400) {
      return `${fallback}: ${text} (${status})`;
    }
    return text;
  }
  if (status && status >= 400) {
    return typeof __DEV__ !== "undefined" && __DEV__ ? `${fallback} (${status})` : fallback;
  }
  return fallback;
}

/** Parse an HTTP Retry-After header (delta seconds or HTTP date) into milliseconds. */
export function parseRetryAfterMs(value: string | null | undefined, nowMs: number = Date.now()): number | null {
  const raw = (value || "").trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.round(Number(raw) * 1000);
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - nowMs);
}

export const MAX_RETRY_AFTER_MS = 10_000;
export const DEFAULT_RATE_LIMIT_DELAY_MS = 2_000;
export const DEFAULT_READ_RETRY_DELAY_MS = 400;

/**
 * Delay before the single safe-read retry, or null when the read must not be retried.
 * 429 honors Retry-After; a wait longer than MAX_RETRY_AFTER_MS is surfaced instead of retried early.
 */
export function readRetryDelayMs(
  err: ApiErrorLike & { retryAfterMs?: number | null; challenged?: boolean },
): number | null {
  if (err.code === "ABORTED" || err.code === "TIMEOUT" || err.challenged) return null;
  if (err.status === 429) {
    const wait = err.retryAfterMs ?? DEFAULT_RATE_LIMIT_DELAY_MS;
    return wait > MAX_RETRY_AFTER_MS ? null : Math.max(wait, DEFAULT_READ_RETRY_DELAY_MS);
  }
  if (err.status === 502 || err.status === 503 || err.status === 504) {
    const wait = err.retryAfterMs ?? DEFAULT_READ_RETRY_DELAY_MS;
    return wait > MAX_RETRY_AFTER_MS ? null : Math.max(wait, DEFAULT_READ_RETRY_DELAY_MS);
  }
  if (err.code === "NETWORK") return DEFAULT_READ_RETRY_DELAY_MS;
  if (err.code === "UNEXPECTED" && (err.status ?? 0) >= 500) return DEFAULT_READ_RETRY_DELAY_MS;
  return null;
}
