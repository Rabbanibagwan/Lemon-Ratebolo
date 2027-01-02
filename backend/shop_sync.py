"""Shop-scoped revision counter for merchant and staff screen refresh.

Existing shops have no counter until the first tracked write. Reads treat a
missing counter as revision 0, so historical records stay compatible and no
destructive migration is required.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Iterable, Optional

from pymongo.errors import BulkWriteError, DuplicateKeyError

logger = logging.getLogger("lemon.shop_sync")

# Collections whose successful writes should make other shop devices refresh.
TRACKED_COLLECTIONS = frozenset({
    "lots",
    "pattis",
    "vendor_bills",
    "vendor_payments",
    "account_ledger",
    "farmers",
    "vendors",
    "auction_days",
    "bag_usage",
    "cash_book_entries",
    "merchant_bag_wallets",
    "bag_purchases",
    "bag_free_allocations",
    "settings",
    "shops",
    "patti_audit_log",
})


async def read_shop_revision(raw_db, shop_id: str) -> str:
    doc = await raw_db.shop_revisions.find_one({"shop_id": shop_id}, {"_id": 0, "revision": 1})
    if not doc:
        return "0"
    return str(int(doc.get("revision") or 0))


async def bump_shop_revision(raw_db, shop_id: Optional[str]) -> None:
    if not shop_id:
        return
    last_error: Optional[Exception] = None
    for attempt in range(3):
        try:
            await raw_db.shop_revisions.update_one(
                {"shop_id": shop_id},
                {"$inc": {"revision": 1}, "$setOnInsert": {"shop_id": shop_id}},
                upsert=True,
            )
            return
        except DuplicateKeyError as exc:
            last_error = exc
        except Exception as exc:  # noqa: BLE001
            last_error = exc
        await asyncio.sleep(0.05 * (attempt + 1))
    logger.error("Shop revision bump failed shop_id=%s err=%s", shop_id, last_error)


async def bump_shop_revisions(raw_db, shop_ids: Iterable[str]) -> None:
    for shop_id in sorted({sid for sid in shop_ids if sid}):
        await bump_shop_revision(raw_db, shop_id)


def _filter_shop_id(filt: Any) -> Optional[str]:
    if isinstance(filt, dict) and isinstance(filt.get("shop_id"), str) and filt["shop_id"]:
        return filt["shop_id"]
    return None


async def _shop_ids_matching(coll, filt: Any, name: str) -> set[str]:
    if name == "shops" and isinstance(filt, dict) and isinstance(filt.get("id"), str) and filt["id"]:
        return {filt["id"]}
    direct = _filter_shop_id(filt)
    if direct:
        return {direct}
    found: set[str] = set()
    projection = {"_id": 0, "id": 1} if name == "shops" else {"_id": 0, "shop_id": 1}
    async for row in coll.find(filt or {}, projection):
        sid = row.get("id") if name == "shops" else row.get("shop_id")
        if isinstance(sid, str) and sid:
            found.add(sid)
    return found


class ShopSyncCollection:
    def __init__(self, raw_db, coll, name: str):
        self._raw_db = raw_db
        self._coll = coll
        self._name = name

    def _id_from_doc(self, doc: Any) -> Optional[str]:
        if not isinstance(doc, dict):
            return None
        if self._name == "shops":
            sid = doc.get("id")
        else:
            sid = doc.get("shop_id")
        return sid if isinstance(sid, str) and sid else None

    def __getattr__(self, name: str):
        return getattr(self._coll, name)

    async def insert_one(self, document, *args, **kwargs):
        result = await self._coll.insert_one(document, *args, **kwargs)
        if getattr(result, "acknowledged", True):
            sid = self._id_from_doc(document)
            await bump_shop_revision(self._raw_db, sid)
        return result

    async def insert_many(self, documents, *args, **kwargs):
        docs = list(documents)
        try:
            result = await self._coll.insert_many(docs, *args, **kwargs)
        except BulkWriteError:
            # A partial insert still changes shop data, so other devices must refresh.
            await bump_shop_revisions(self._raw_db, [self._id_from_doc(doc) or "" for doc in docs])
            raise
        if getattr(result, "acknowledged", True):
            await bump_shop_revisions(self._raw_db, [self._id_from_doc(doc) or "" for doc in docs])
        return result

    async def update_one(self, filt, update, *args, **kwargs):
        shop_ids = await _shop_ids_matching(self._coll, filt, self._name)
        result = await self._coll.update_one(filt, update, *args, **kwargs)
        if result.modified_count or result.upserted_id is not None:
            if not shop_ids and isinstance(update, dict):
                shop_ids = {sid for sid in (
                    self._id_from_doc(update.get("$set")),
                    self._id_from_doc(update.get("$setOnInsert")),
                    self._id_from_doc(filt),
                ) if sid}
            await bump_shop_revisions(self._raw_db, shop_ids)
        return result

    async def update_many(self, filt, update, *args, **kwargs):
        shop_ids = await _shop_ids_matching(self._coll, filt, self._name)
        result = await self._coll.update_many(filt, update, *args, **kwargs)
        if result.modified_count or result.upserted_id is not None:
            await bump_shop_revisions(self._raw_db, shop_ids)
        return result

    async def replace_one(self, filt, replacement, *args, **kwargs):
        shop_ids = await _shop_ids_matching(self._coll, filt, self._name)
        result = await self._coll.replace_one(filt, replacement, *args, **kwargs)
        if result.modified_count or result.upserted_id is not None:
            if not shop_ids:
                sid = self._id_from_doc(replacement)
                shop_ids = {sid} if sid else set()
            await bump_shop_revisions(self._raw_db, shop_ids)
        return result

    async def delete_one(self, filt, *args, **kwargs):
        shop_ids = await _shop_ids_matching(self._coll, filt, self._name)
        result = await self._coll.delete_one(filt, *args, **kwargs)
        if result.deleted_count:
            await bump_shop_revisions(self._raw_db, shop_ids)
        return result

    async def delete_many(self, filt, *args, **kwargs):
        shop_ids = await _shop_ids_matching(self._coll, filt, self._name)
        result = await self._coll.delete_many(filt, *args, **kwargs)
        if result.deleted_count:
            await bump_shop_revisions(self._raw_db, shop_ids)
        return result

    async def find_one_and_update(self, filt, update, *args, **kwargs):
        result = await self._coll.find_one_and_update(filt, update, *args, **kwargs)
        if result is not None:
            shop_id = self._id_from_doc(result) or _filter_shop_id(filt)
            if not shop_id and isinstance(update, dict):
                shop_id = self._id_from_doc(update.get("$set")) or self._id_from_doc(update.get("$setOnInsert"))
            if not shop_id and self._name == "shops" and isinstance(filt, dict):
                shop_id = filt.get("id") if isinstance(filt.get("id"), str) else None
            await bump_shop_revision(self._raw_db, shop_id)
        return result

    async def find_one_and_delete(self, filt, *args, **kwargs):
        shop_ids = await _shop_ids_matching(self._coll, filt, self._name)
        result = await self._coll.find_one_and_delete(filt, *args, **kwargs)
        if result is not None:
            shop_id = self._id_from_doc(result)
            await bump_shop_revisions(self._raw_db, shop_ids or ({shop_id} if shop_id else set()))
        return result

    async def find_one_and_replace(self, filt, replacement, *args, **kwargs):
        result = await self._coll.find_one_and_replace(filt, replacement, *args, **kwargs)
        if result is not None:
            shop_id = self._id_from_doc(result) or self._id_from_doc(replacement)
            await bump_shop_revision(self._raw_db, shop_id)
        return result


class ShopSyncDB:
    def __init__(self, raw_db):
        self._raw_db = raw_db

    def __getattr__(self, name: str):
        target = getattr(self._raw_db, name)
        if name in TRACKED_COLLECTIONS:
            return ShopSyncCollection(self._raw_db, target, name)
        return target

    def __getitem__(self, name: str):
        target = self._raw_db[name]
        if name in TRACKED_COLLECTIONS:
            return ShopSyncCollection(self._raw_db, target, name)
        return target


def wrap_shop_db(raw_db) -> ShopSyncDB:
    return ShopSyncDB(raw_db)
