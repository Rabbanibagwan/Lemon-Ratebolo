"""Local staff/merchant shop sync. Uses the local API only."""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
import uuid

import jwt
import pymongo

BASE = "http://127.0.0.1:8001/api"
DAY = "2026-12-30"
OTHER_DAY = "2026-12-29"


def req(method: str, path: str, token: str | None = None, body: dict | None = None, timeout: float = 30):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as res:
            raw = res.read().decode()
            return res.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as err:
        raw = err.read().decode()
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return err.code, parsed


def signup(prefix: str):
    username = f"{prefix}_{uuid.uuid4().hex[:8]}"
    status, body = req("POST", "/auth/signup", body={
        "shop_name": f"TEST sync {prefix}",
        "username": username,
        "password": "secret12",
    })
    assert status == 201, body
    return username, body


def main() -> None:
    owner_name, owner = signup("own")
    other_name, other = signup("oth")
    owner_token = owner["access_token"]
    shop_id = owner["shop_id"]

    staff_users = []
    for label in ("a", "b"):
        username = f"st{label}_{uuid.uuid4().hex[:8]}"
        status, created = req("POST", "/staff", owner_token, {
            "name": f"Staff {label.upper()}",
            "username": username,
            "password": "secret12",
        })
        assert status == 201, created
        status, login = req("POST", "/auth/login", body={"username": username, "password": "secret12"})
        assert status == 200, login
        staff_users.append((username, login, created["id"]))

    staff_a = staff_users[0][1]
    staff_b = staff_users[1][1]
    claims_a = jwt.decode(staff_a["access_token"], options={"verify_signature": False})
    assert claims_a["sub"] == staff_users[0][2]
    assert claims_a["shop_id"] == shop_id
    assert claims_a["role"] == "counter"
    assert staff_a["id"] != shop_id
    assert staff_a["shop_id"] == shop_id

    status, farmer = req("POST", "/farmers", staff_a["access_token"], {"name": "Farmer Sync", "village": "Yard"})
    assert status == 201, farmer
    status, vendor = req("POST", "/vendors", staff_a["access_token"], {"name": "Vendor Sync", "details": "Buyer"})
    assert status == 201, vendor

    status, day = req("GET", f"/auction-days/today?date={DAY}", staff_a["access_token"])
    assert status == 200, day
    status, other_day = req("GET", f"/auction-days/today?date={OTHER_DAY}", staff_a["access_token"])
    assert status == 200, other_day

    def lot_body(day_id: str, serial: int, bags: int = 5):
        return {
            "auction_day_id": day_id,
            "lot_serial_no": serial,
            "total_bags": bags,
            "farmer_id": farmer["id"],
            "sales": [{"vendor_id": vendor["id"], "bags": bags, "rate_per_bag": 100}],
        }

    status, rev_before = req("GET", "/sync/revision", owner_token)
    assert status == 200, rev_before
    assert rev_before["shop_id"] == shop_id

    t0 = time.time()
    status, lot = req("POST", "/lots", staff_a["access_token"], lot_body(day["id"], 1))
    assert status == 201, lot
    assert lot.get("patti_id"), lot
    saved_at = time.time()

    status, owner_pattis = req("GET", f"/pattis?date={DAY}&limit=10000", owner_token)
    assert status == 200 and len(owner_pattis) == 1, owner_pattis
    assert owner_pattis[0]["created_by_user_id"] == staff_users[0][2]
    assert owner_pattis[0]["created_by_role"] == "counter"
    status, dash = req("GET", f"/dashboard?date={DAY}", owner_token)
    assert status == 200, dash
    assert dash["today_pattis"] == 1 and dash["today_lots"] == 1 and dash["today_bags"] == 5, dash
    visible_s = time.time() - saved_at

    status, rev_after = req("GET", "/sync/revision", owner_token)
    assert rev_after["revision"] != rev_before["revision"]
    status, staff_b_pattis = req("GET", f"/pattis?date={DAY}&limit=10000", staff_b["access_token"])
    assert status == 200 and staff_b_pattis[0]["id"] == owner_pattis[0]["id"]

    status, owner_lot = req("POST", "/lots", owner_token, lot_body(day["id"], 2, 4))
    assert status == 201 and owner_lot.get("patti_id"), owner_lot
    status, staff_a_pattis = req("GET", f"/pattis?date={DAY}&limit=10000", staff_a["access_token"])
    status, staff_b_pattis = req("GET", f"/pattis?date={DAY}&limit=10000", staff_b["access_token"])
    assert len(staff_a_pattis) == 2 and len(staff_b_pattis) == 2

    status, hist = req("POST", "/lots", staff_b["access_token"], lot_body(other_day["id"], 1, 3))
    assert status == 201, hist
    status, dash_hist = req("GET", f"/dashboard?date={OTHER_DAY}", owner_token)
    status, dash_day = req("GET", f"/dashboard?date={DAY}", owner_token)
    assert dash_hist["today_pattis"] == 1 and dash_day["today_pattis"] == 2, (dash_hist, dash_day)

    results = []

    def save(token: str, serial: int):
        results.append(req("POST", "/lots", token, lot_body(day["id"], serial, 2)))

    threads = [
        threading.Thread(target=save, args=(staff_a["access_token"], 3)),
        threading.Thread(target=save, args=(staff_b["access_token"], 4)),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(code for code, _ in results) == [201, 201], results

    race = []

    def race_save(token: str):
        race.append(req("POST", "/lots", token, lot_body(day["id"], 9, 2)))

    racers = [
        threading.Thread(target=race_save, args=(staff_a["access_token"],)),
        threading.Thread(target=race_save, args=(staff_b["access_token"],)),
    ]
    for thread in racers:
        thread.start()
    for thread in racers:
        thread.join()
    codes = sorted(code for code, _ in race)
    assert codes == [201, 409], race

    status, dup = req("POST", "/lots", staff_a["access_token"], lot_body(day["id"], 1))
    assert status == 409, dup

    status, dash = req("GET", f"/dashboard?date={DAY}", owner_token)
    status, pattis = req("GET", f"/pattis?date={DAY}&limit=10000", owner_token)
    assert dash["today_pattis"] == len(pattis) == 5, (dash, len(pattis))
    assert dash["today_bags"] == sum(p["total_bags"] for p in pattis)
    assert dash["today_farmer_payout"] == round(sum(p["net_payable"] for p in pattis), 2)
    assert dash["today_gross"] == round(sum(p["gross_total"] for p in pattis), 2)

    status, isolated = req("GET", f"/pattis?date={DAY}&limit=10000", other["access_token"])
    assert status == 200 and isolated == [], isolated
    status, other_dash = req("GET", f"/dashboard?date={DAY}", other["access_token"])
    assert other_dash["today_pattis"] == 0 and other_dash["today_lots"] == 0
    status, stolen = req("GET", f"/pattis/{pattis[0]['id']}", other["access_token"])
    assert status in (403, 404), stolen
    status, staff_list = req("GET", "/staff", staff_a["access_token"])
    assert status == 403, staff_list

    status, denied = req("GET", f"/dashboard?date={DAY}", "bad-token")
    assert status == 401

    status, staff_ledger = req("POST", "/account-ledger", staff_a["access_token"], {
        "account_type": "FARMER",
        "farmer_id": farmer["id"],
        "date": DAY,
        "transaction_type": "DEBIT",
        "amount": 50,
        "description": "Staff ledger sync",
    })
    assert status == 403, staff_ledger
    status, ledger = req("POST", "/account-ledger", owner_token, {
        "account_type": "FARMER",
        "farmer_id": farmer["id"],
        "date": DAY,
        "transaction_type": "DEBIT",
        "amount": 50,
        "description": "Staff ledger sync",
    })
    assert status == 201, ledger
    status, owner_ledger = req(
        "GET",
        f"/account-ledger/detail?account_type=FARMER&party_id={farmer['id']}&date={DAY}",
        owner_token,
    )
    assert status == 200, owner_ledger
    status, pay = req("POST", "/vendor-payments", staff_b["access_token"], {
        "vendor_id": vendor["id"],
        "date": DAY,
        "amount": 25,
        "mode": "cash",
    })
    assert status == 201, pay
    status, vendor_dash = req("GET", f"/vendors/{vendor['id']}/dashboard", owner_token)
    assert status == 200, vendor_dash
    status, staff_vendor = req("GET", f"/vendors/{vendor['id']}/dashboard", staff_a["access_token"])
    assert status == 200, staff_vendor
    status, wallet_after = req("GET", "/billing/wallet", owner_token)
    assert status == 200, wallet_after
    status, staff_wallet = req("GET", "/billing/wallet", staff_a["access_token"])
    assert status == 403, staff_wallet

    db = pymongo.MongoClient("mongodb://127.0.0.1:27017").lemon_local
    lots = list(db.lots.find({"shop_id": shop_id, "date": DAY}))
    assert all(row["shop_id"] == shop_id for row in lots)
    assert not any(row["shop_id"] == staff_users[0][2] for row in lots)
    serials = [row["lot_serial_no"] for row in lots]
    assert len(serials) == len(set(serials)), serials
    patti_docs = list(db.pattis.find({"shop_id": shop_id, "date": DAY, "deleted": {"$ne": True}}))
    assert len(patti_docs) == 5
    ledger_rows = list(db.account_ledger.find({"shop_id": shop_id, "description": "Staff ledger sync"}))
    assert len(ledger_rows) == 1, ledger_rows
    payments = list(db.vendor_payments.find({"shop_id": shop_id, "amount": 25}))
    assert len(payments) == 1, payments
    pay_ledger = list(db.account_ledger.find({"shop_id": shop_id, "source_id": payments[0]["id"]}))
    assert len(pay_ledger) == 1, pay_ledger
    usage = list(db.bag_usage.find({"shop_id": shop_id, "status": "ACTIVE"}))
    by_patti = {}
    for row in usage:
        by_patti.setdefault(row["patti_id"], 0)
        by_patti[row["patti_id"]] += 1
    assert all(count == 1 for count in by_patti.values()), by_patti
    assert len(by_patti) == 6, by_patti  # 5 on DAY + 1 historical

    # Simulated slow/failed read: a rejected request must not change stored totals.
    status, _ = req("GET", f"/dashboard?date={DAY}", None)
    assert status == 401
    status, dash_again = req("GET", f"/dashboard?date={DAY}", owner_token)
    assert dash_again["today_pattis"] == 5

    print(json.dumps({
        "owner": owner_name,
        "other": other_name,
        "shop_id": shop_id,
        "staff_ids": [row[2] for row in staff_users],
        "owner_saw_staff_patti_s": round(visible_s, 3),
        "elapsed_s": round(time.time() - t0, 3),
        "day_pattis": dash_again["today_pattis"],
        "day_bags": dash_again["today_bags"],
        "day_payout": dash_again["today_farmer_payout"],
        "historical_pattis": dash_hist["today_pattis"],
        "race_codes": codes,
        "wallet": wallet_after,
        "vendor_dashboard": vendor_dash,
    }, indent=2))
    print("STAFF MERCHANT SYNC PASS")


if __name__ == "__main__":
    main()
