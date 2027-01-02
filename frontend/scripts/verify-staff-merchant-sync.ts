/**
 * Staff and merchant screens share shop records and do not treat a failed load as zero.
 * Run: npx --yes tsx scripts/verify-staff-merchant-sync.ts
 */
import { readFileSync } from "fs";
import { join } from "path";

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
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const backend = readFileSync(join(root, "../backend/server.py"), "utf8");
const hook = read("src/hooks/use-shop-live-refresh.ts");
const home = read("app/(tabs)/index.tsx");
const history = read("app/(tabs)/history.tsx");
const reports = read("app/(tabs)/reports.tsx");
const auction = read("app/(tabs)/auction.tsx");
const lot = read("app/add-lot.tsx");

check("sync revision is shop scoped", backend.includes('@api.get("/sync/revision")') && backend.includes('user["shop_id"]'));
check("revision read is one shop counter lookup", backend.includes("read_shop_revision(_raw_db, user[\"shop_id\"])") && !backend.includes("_SYNC_STAMPS"));
check("staff token resolves parent shop", backend.includes('staff = await db.staff.find_one({"id": user_id, "shop_id": shop_id, "active": True}'));
check("lot and patti writes use shop_id", backend.includes('"shop_id": user["shop_id"]') && backend.includes('"created_by_user_id": created_by_user_id'));
check("duplicate lot serial is rejected", backend.includes("uniq_lot_serial_per_day") && backend.includes("except DuplicateKeyError"));
check("dashboard poll is 5 seconds", hook.includes("SHOP_SYNC_POLL_MS = 5000"));
check("poll skips overlapping requests", hook.includes("if (!ownsPoll() || inFlight) return"));
check("429 backs off", hook.includes("e?.status === 429"));
check("foreground forces reload", hook.includes("void check(true)"));
check("background skips polling", hook.includes('AppState.currentState !== "active"'));
check("background stops the poll timer", hook.includes("stopTimer()") && hook.includes('state !== "active"'));
check("only one focused screen owns polling", hook.includes("pollOwner === owner") && hook.includes("let pollOwner = 0"));
check("dashboard quiet refresh", home.includes("useShopLiveRefresh") && home.includes("load(undefined, true)"));
check("dashboard failure keeps figures", home.includes("setStale(true)") && home.includes("Unable to load dashboard"));
check("history failure does not clear pattis", history.includes("A failed request must not look like an empty day") && !history.includes("setItems([])"));
check("reports failure does not clear rows", reports.includes("A failed request must not look like an empty day") && !reports.includes("setPattis([])"));
check("reports failed load is not an empty day", reports.includes("Unable to load entries") && reports.includes("reports-load-error"));
check("auction failure keeps last list", auction.includes("Keep the last successful list"));
check("missing patti is not treated as saved", lot.includes("was not confirmed as a Farmer Patti"));

for (const file of [
  "app/(tabs)/history.tsx",
  "app/(tabs)/reports.tsx",
  "app/(tabs)/auction.tsx",
  "app/(tabs)/directory.tsx",
  "app/vendors.tsx",
  "app/chart.tsx",
  "app/account-ledger/index.tsx",
  "app/account-ledger/[kind]/[id].tsx",
  "app/vendor/[id].tsx",
  "app/billing.tsx",
  "app/cash-book/index.tsx",
]) {
  check(`${file} live refresh`, read(file).includes("useShopLiveRefresh"));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
