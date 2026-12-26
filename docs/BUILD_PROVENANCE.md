# Lemon Mandi — Build Provenance

**Authoritative release branch:** `main`  
**Single source of truth for previews, Android builds, iOS builds, backend deploy, and Lemon Admin Panel:** `main`  
**Feature inventory revision:** see `docs/FEATURE_INVENTORY.md` (commit that last updated it)  
**Release gate (mandatory before every preview/build/deploy):** `cd frontend && npm run verify:release`

A successful EAS build does **not** prove features work.  
A clean Git tree does **not** prove features are present.  
Record the **exact SHA** used for every preview and store build.

## How to record a build

Before starting preview or EAS:

```bash
git branch --show-current
git rev-parse HEAD
git status --porcelain
cd frontend && npm run verify:release
```

Stop if the gate fails. Physical printer items remain `PHYSICAL TEST REQUIRED`.

After EAS finishes, copy fields from the EAS JSON/`build:view` output into the tables below.

## Known historical builds (evidence)

| Build | Platform | Profile | EAS ID | Status | gitCommitHash (as reported) | Notes |
|---|---|---|---|---|---|---|
| Preview APK (pako fix upload) | Android | preview | `e2fe065d-5219-42f5-a20a-f9bd6597de09` | FINISHED | `50e5fe9390b1f04fc7d79dd48d8d6def6ca0d3c2` | Working tree also included undeclared→declared pako; branch tip later `6333ed4`. **Missing** individual-driver `requireBluetooth` fix (`7e4347d`). |
| Prior failed APKs | Android | preview | `d7a3562b…`, `141f2214…`, `11a799b5…` | ERRORED | `50e5fe9` | Metro: unable to resolve `pako` |
| Final iOS production attempt | iOS | production | N/A (never queued) | FAILED credentials | Attempted at `50e5fe9` | No Apple team linked to Expo account |
| Current recovery tip | — | — | not built yet | — | `7e4347d6a4efac8008348d8163bdaaf175bcb65a` | Includes individual driver Bluetooth fix + gate/CI |
| OCR exact-match + staff/QR tip APK | Android | preview | `ec743a5d-70c3-4aa1-8f5d-b960c72bcead` | FINISHED | `8f5a085238c5d0040e715db3a4de33bd632ed80f` | OCR exact-only (33 PASS), staff driver print, vendor QR/bags/cut, Cash Book live API code |
| Login OCR isolation APK | Android | preview | `cbd082ec-c3ea-4b67-bce0-57bdaef57475` | FINISHED | `1b9aea214bd776b2242f2d3ddabaa5b97bc0e73b` | Login no longer shows OCR timeout; authErrorMessage + 120s AUTH timeout |
| iOS TestFlight 1.0.1 (1) | iOS | ios-production | `02ceb283-f6b8-421f-ba23-d1e4bdfdd45c` | FINISHED | `d30df033b0b669c38732780722a92319bc6ad1e7` | Installed via TestFlight. Login initially showed Cloudflare HTML. Later physical iPhone test reported login working. Client HTML-safe error handling is a later commit and is **not** in this IPA. |
| Brand icon + circular loader APK | Android | preview | `5f161778-d17f-45ee-8ad8-566f3e27e94b` | FINISHED | `002ac5045bbf9900250539634d5c03b3724dd5d7` | Official logo + BrandLogo zoom; circular ActivityIndicator |
| Restore stable APK (versionCode 5) | Android | preview | `ecf09880-bf7c-4a1c-b04d-b285e516934e` | FINISHED | `66bc6acb381a532367c6c40e83555d2e8040e0d3` | Restored from `002ac504` / prior APK `5f161778`; excludes defective Extra/Bag APK `806fbc19` |
| Fresh restore APK (versionCode 6) | Android | preview | `88982620-4fa3-447e-91fd-59bd06d4e417` | FINISHED | `38faef3a2217faa8e85974dac1ae5aa56f229966` | Fresh rebuild from restoration branch; install-over versionCode 5 |

## Preview provenance (fill per run)

| Field | Value |
|---|---|
| Branch | `main` |
| Full commit SHA | `8576ea7c36f4d5e98f409bdf21e704e5401c7140` |
| Started at (UTC) | 2026-12-26 |
| Preview URL | https://sorted-areas-corner-core.trycloudflare.com |
| Inventory revision SHA | `8576ea7` |
| `npm run verify:release` | 20 PASS / 0 FAIL / 2 PHYSICAL |
| Notes | Merged PR #72. Backend `https://lemon-ratebolo.onrender.com`. Future previews/builds must use verified `main`. |

## Android APK provenance (fill per build)

| Field | Value |
|---|---|
| Branch | `cursor/restore-stable-apk-5f161778-80c6` |
| Restored from commit | `002ac5045bbf9900250539634d5c03b3724dd5d7` |
| Prior stable EAS ID | `5f161778-d17f-45ee-8ad8-566f3e27e94b` |
| Full commit SHA | `38faef3a2217faa8e85974dac1ae5aa56f229966` |
| App version | 1.0.1 |
| versionCode | 6 |
| EAS build ID | `88982620-4fa3-447e-91fd-59bd06d4e417` |
| EAS URL | https://expo.dev/accounts/rabanibagawan/projects/lemon-ratebolo/builds/88982620-4fa3-447e-91fd-59bd06d4e417 |
| APK URL | https://expo.dev/artifacts/eas/EKmZ-8t3p8evYZIhIk9bxa9WuWsTbSQeTCbJ40x6V6E.apk |
| Inventory revision SHA | `38faef3` |
| Release gate | 18 PASS / 0 FAIL / 2 PHYSICAL |
| Physical printer | PHYSICAL TEST REQUIRED |
| Notes | Fresh rebuild from restoration tip; install-over versionCode 5; baseline `002ac504`; no production DB/backend rollback |

## iOS IPA provenance (fill per build)

| Field | Value |
|---|---|
| Branch | |
| Full commit SHA | |
| App version | 1.0.1 |
| ios.buildNumber | undefined in app.json (set before store) |
| Bundle ID | `com.emergent.lemonauctionhub.n49a6j` |
| EAS build ID | |
| EAS URL | |
| IPA URL | |
| Apple team linked | YES/NO |
| Release gate | |
| Physical printer | PHYSICAL TEST REQUIRED / PASS |

## Why older previews/APKs looked “missing features”

1. **Wrong source SHA:** builds from `main` or partial feature branches omit Cash Book / Chart / UPI / OCR exact / report list thermal.  
2. **Integrate SHA without driver fix:** `50e5fe9` / `6333ed4` still used `preferHtml` for **individual** Driver PRINT → Android system dialog.  
3. **EAS gitCommitHash** records the last commit; uncommitted dependency fixes may still be in the upload tarball — always prefer building from a **committed** tip after the release gate.  
