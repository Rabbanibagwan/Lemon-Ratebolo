/**
 * Guard: OCR client retries stay bounded and do not multiply provider load.
 * Also confirms the documented Gemini fallback chain defaults stay referenced
 * in backend ocr_service.py (no live Gemini calls).
 */
import { readFileSync } from "fs";
import { join } from "path";

const root = join(__dirname, "..");
const capture = readFileSync(join(root, "app/ocr/capture.tsx"), "utf8");
const backendOcr = readFileSync(join(root, "../backend/ocr_service.py"), "utf8");

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exit(1);
  }
  console.log("PASS:", msg);
}

assert(/maxClientRetries\s*=\s*1/.test(capture), "client maxClientRetries is 1");
assert(capture.includes("serverAlreadyRetried"), "skips retry when server returned attempts");
assert(capture.includes("transportOnly"), "only transport failures may client-retry");
assert(capture.includes('code !== "TIMEOUT"') || capture.includes("!== \"TIMEOUT\""), "TIMEOUT is not auto-retried");
assert(capture.includes("inFlightRef"), "in-flight guard prevents duplicate OCR submits");
assert(capture.includes("failOcr"), "OCR failures go through failOcr (no silent dismiss)");
assert(capture.includes("Extraction was cancelled"), "ABORTED path surfaces a user-visible error");
assert(capture.includes("ocr-error-footer"), "footer shows extraction error above Extract button");
assert(!/if \(\(e as ApiError\)\?\.code === "ABORTED".*\) return;/.test(capture), "ABORTED must not silent-return");

assert(backendOcr.includes('DEFAULT_PRIMARY_MODEL = "gemini-3.5-flash-lite"'), "primary model is 3.5-flash-lite");
assert(backendOcr.includes('DEFAULT_FALLBACK_MODEL = "gemini-2.5-flash-lite"'), "fallback 1 intact");
assert(backendOcr.includes('DEFAULT_FALLBACK_MODEL_2 = "gemini-3.5-flash"'), "fallback 2 is 3.5-flash");
assert(backendOcr.includes("DEPRECATED_GEMINI_OCR_ALIASES"), "deprecated 2.5-flash aliases rewritten");
assert(backendOcr.includes("_canonicalize_ocr_model"), "OCR model canonicalizer present");
assert(!/"temperature"\s*:\s*0\.0/.test(backendOcr), "temperature removed from Gemini OCR payload");
assert(backendOcr.includes('"thinkingLevel": "minimal"'), "3.x uses thinkingLevel minimal");
assert(backendOcr.includes("class _ProviderSlot"), "provider slot helper present");
assert(backendOcr.includes("OCR_QUEUE_WAIT_TIMEOUT_SEC"), "queue wait timeout configured");
assert(backendOcr.includes("concurrency_scope"), "metrics declare process scope");
assert(backendOcr.includes("queue_wait_ms"), "queue wait observability present");

console.log("\nAll OCR client/retry/chain guards passed.");
