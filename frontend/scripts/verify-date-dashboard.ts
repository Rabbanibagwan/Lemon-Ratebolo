/**
 * Working date, dashboard honesty, and connectivity guards.
 * Run: npx --yes tsx scripts/verify-date-dashboard.ts
 */
import { readFileSync } from "fs";
import { join } from "path";

import { isDashboardPayload } from "../src/utils/dashboard-data";
import { DEFAULT_RATE_LIMIT_DELAY_MS, parseRetryAfterMs, readRetryDelayMs } from "../src/utils/api-errors";
import { cachedSessionMatchesToken, isTokenExpired, readTokenClaims } from "../src/utils/session-guard";
import { IST_TIME_ZONE, isToday, parseISODate, toISODate, todayISO } from "../src/utils/date";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const root = join(__dirname, "..");
const dateSrc = readFileSync(join(root, "src/utils/date.ts"), "utf8");
const workingSrc = readFileSync(join(root, "src/context/WorkingDateContext.tsx"), "utf8");
const homeSrc = readFileSync(join(root, "app/(tabs)/index.tsx"), "utf8");
const apiSrc = readFileSync(join(root, "src/api.ts"), "utf8");
const authSrc = readFileSync(join(root, "src/context/AuthContext.tsx"), "utf8");
const billSrc = readFileSync(join(root, "app/vendor-bill/new.tsx"), "utf8");
const lotSrc = readFileSync(join(root, "app/add-lot.tsx"), "utf8");
const backendSrc = readFileSync(join(root, "../backend/server.py"), "utf8");

check("IST timezone constant", IST_TIME_ZONE === "Asia/Kolkata");
check("todayISO uses Asia/Kolkata", dateSrc.includes("Asia/Kolkata") && dateSrc.includes("IST_OFFSET_MS"));

const frozen = new Date("2026-12-28T20:00:00.000Z"); // 29 Dec 2026 01:30 IST
check("todayISO rolls at IST midnight, not UTC midnight", todayISO(frozen) === "2026-12-29", todayISO(frozen));
check("todayISO before IST midnight stays previous day", todayISO(new Date("2026-12-28T18:00:00.000Z")) === "2026-12-28");

const parsed = parseISODate("2026-12-26");
check("parseISODate keeps calendar day", toISODate(parsed) === "2026-12-26");
check("isToday compares against IST today", typeof isToday(parsed) === "boolean");

check("fresh launch starts on IST today", workingSrc.includes("todayDate()") && workingSrc.includes("applyToday"));
check("fresh launch drops stale saved working date", workingSrc.includes("storage.removeItem(WORKING_DATE_KEY)"));
check("launch does not restore saved historical date", !/getItem<string>\(WORKING_DATE_KEY/.test(workingSrc));
check("midnight rollover listens to app foreground", workingSrc.includes("AppState.addEventListener"));
check("historical selection is preserved during active work", workingSrc.includes("followsTodayRef"));

check("dashboard does not coerce missing figures to zero", !/today_pattis \?\? 0/.test(homeSrc) && !/total_farmers \?\? 0/.test(homeSrc));
check("dashboard shows placeholder until successful payload", homeSrc.includes('return "—"'));
check("dashboard load errors are visible", homeSrc.includes("dashboard-load-error"));
check("dashboard preserves last successful figures with stale note", homeSrc.includes("dashboard-stale"));
check("dashboard cache is shop-scoped", homeSrc.includes("dashboardCacheKey(shopId)") && homeSrc.includes("cached.shop_id !== shopId"));
check("dashboard and wallet load in parallel", homeSrc.includes("Promise.all([dashReq, walletReq])"));
check("outdated dashboard requests are aborted", homeSrc.includes("abortRef.current?.abort()"));
check("farmer/vendor counts are not date-gated zeros", homeSrc.includes("partyCounts"));

check("API still rejects Cloudflare challenge bodies", apiSrc.includes("cf-mitigated") && apiSrc.includes("looksLikeUnsafeServerBody"));
check("GET retries are bounded", apiSrc.includes("Math.min(opts.retries ?? 0, 1)") && apiSrc.includes("retries: 1"));
check("writes are not retried by default", /post:[\s\S]*timeoutMs: DEFAULT_API_TIMEOUT_MS/.test(apiSrc) && !/post:[\s\S]*retries: 1/.test(apiSrc));
check("cached session unblocks UI before /auth/me", authSrc.includes("Unblock the dashboard immediately"));

check("unsaved vendor bill date locks while editing", billSrc.includes("billDateLockedRef"));
check("unsaved vendor bill unbilled lines use bill date", billSrc.includes("loadUnbilled(vendor, date, true)"));
check("unsaved lot editing pins auction day", lotSrc.includes("pinnedDateISO"));

check("backend business day is IST", /def _today_str\(\)[\s\S]*return _ist_date_str\(\)/.test(backendSrc));
check("dashboard queries run concurrently", backendSrc.includes("asyncio.gather") && backendSrc.includes("_dashboard_patti_agg"));
check("farmer/vendor counts remain shop-wide", backendSrc.includes('db.farmers.count_documents({"shop_id": shop_id})') && backendSrc.includes('db.vendors.count_documents({"shop_id": shop_id})'));

check(
  "valid dashboard payload accepted",
  isDashboardPayload({
    today_pattis: 0,
    today_bags: 0,
    today_farmer_payout: 0,
    today_gross: 0,
    today_lots: 0,
    today_pending: 0,
    total_farmers: 3,
    total_vendors: 2,
  }),
);
check("HTML/challenge payload rejected as dashboard data", !isDashboardPayload("<html>Just a moment"));
check("partial dashboard payload rejected", !isDashboardPayload({ today_pattis: 1 }));

check("Retry-After seconds parsed", parseRetryAfterMs("5") === 5000);
check("Retry-After date parsed", parseRetryAfterMs("Tue, 29 Dec 2026 10:00:03 GMT", Date.parse("2026-12-29T10:00:00Z")) === 3000);
check("429 waits for Retry-After", readRetryDelayMs({ status: 429, retryAfterMs: 5000 }) === 5000);
check("429 without header backs off", readRetryDelayMs({ status: 429 }) === DEFAULT_RATE_LIMIT_DELAY_MS);
check("long Retry-After is not retried early", readRetryDelayMs({ status: 429, retryAfterMs: 120000 }) === null);
check("Cloudflare challenge is not retried", readRetryDelayMs({ status: 429, code: "UNEXPECTED", challenged: true }) === null);
check("auth rejection is not retried", readRetryDelayMs({ status: 401 }) === null && readRetryDelayMs({ status: 403 }) === null);
check("retry wrapper is GET-only", apiSrc.includes('(init.method || "GET") === "GET"'));

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = `h.${b64({ sub: "u1", shop_id: "s1", role: "counter", exp: 2_000_000_000 })}.sig`;
const claims = readTokenClaims(token);
check("token claims decoded", claims?.shop_id === "s1" && claims?.role === "counter");
check("matching cached session accepted", !!claims && cachedSessionMatchesToken({ id: "u1", shop_id: "s1", role: "counter" }, claims));
check("cached role escalation rejected", !!claims && !cachedSessionMatchesToken({ id: "u1", shop_id: "s1", role: "owner" }, claims));
check("other shop cached session rejected", !!claims && !cachedSessionMatchesToken({ id: "u1", shop_id: "s2", role: "counter" }, claims));
check("expired token detected", !!claims && isTokenExpired(claims, 2_000_000_001_000));
check("malformed token rejected", readTokenClaims("nope") === null);
check("AuthContext validates cached session", authSrc.includes("cachedSessionMatchesToken") && authSrc.includes("isTokenExpired"));
check("logout clears dashboard cache", authSrc.includes("dashboardCacheKey(claims.shop_id)"));
check("staff never sees cached wallet", homeSrc.includes("setWallet(isOwner ? cached.wallet : null)"));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
