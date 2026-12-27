"""Read the current public B9 projection through the gateway. No credentials or stale cache."""
import asyncio
import hashlib
import json
import re

import httpx

from .contract import CourseRef, HOST, QWEN, REGISTRY, SCHEMAS, blocked
from .teaching_index import TeachingIndex, reference_id

PUBLIC = f"http://{HOST}:{REGISTRY['services']['api-gateway']['port']}/api/v1/public/content/"
PREFIX = "【本地合成试学】"


class UnavailableCourse(Exception):
    pass


def require(ok):
    if not ok:
        raise UnavailableCourse


def public_card(row):
    require(isinstance(row, dict) and row.get("contentType") == "COURSE_UNIT" and
            row.get("availability") == "PUBLISHED" and row.get("contentLocale") == "en-US" and
            row.get("projectionStatus", "CURRENT") == "CURRENT" and
            isinstance(row.get("title"), str) and row["title"].startswith(PREFIX) and
            not blocked(row["title"]))
    card = dict(code=row.get("contentCode"), version=row.get("contentVersionId"),
                level=row.get("targetLevel"), title=row["title"][len(PREFIX):])
    require(type(card["version"]) is int and SCHEMAS["Courses"].is_valid([card]))
    return card


class CourseGateway:
    def __init__(self, transport=None, *, teaching=None):
        self.transport = transport
        self.slots = asyncio.Semaphore(4)
        self.teaching = teaching or TeachingIndex(QWEN.get("teaching_index_sha256", ""))

    async def _read(self, path, params=None):
        try:
            async with self.slots, asyncio.timeout(4), httpx.AsyncClient(
                base_url=PUBLIC, trust_env=False, follow_redirects=False, timeout=3, transport=self.transport,
            ) as client:
                async with client.stream("GET", path, params=params, headers={"Cache-Control": "no-cache"}) as response:
                    require(response.status_code == 200 and
                            response.headers.get("content-type", "").split(";")[0] == "application/json")
                    data = bytearray()
                    async for chunk in response.aiter_bytes():
                        require(len(data) + len(chunk) <= 512 * 1024)
                        data.extend(chunk)
            body = json.loads(data)
            require(isinstance(body, dict) and isinstance(body.get("meta"), dict))
            payload, meta = body.get("data"), body["meta"]
            if path == "catalog" and isinstance(payload, list):
                require(meta.get("apiVersion") == "v1" and meta.get("source", "CONTENT_SERVICE") == "CONTENT_SERVICE"
                        and meta.get("stale", False) is False
                        and all(isinstance(meta.get(k), str) and meta[k]
                                for k in ("requestId", "traceId", "schemaVersion", "serverTime")))
            else:
                require(isinstance(payload, dict) and meta.get("source") == "CONTENT_SERVICE"
                        and meta.get("stale") is False)
            return payload, meta
        except (httpx.HTTPError, TimeoutError, RecursionError, ValueError):
            raise UnavailableCourse from None

    async def catalog(self):
        try:
            async with asyncio.timeout(6):
                return await self._catalog_pages()
        except TimeoutError:
            raise UnavailableCourse from None

    async def _catalog_pages(self):
        catalog, seen_codes, cursors = {}, set(), set()
        params = {"pageSize": 100}
        for _ in range(10):
            data, meta = await self._read("catalog", params)
            if isinstance(data, list):
                # B9 cursor metadata belongs to the envelope. Never invent a watermark.
                rows, token = data, meta.get("nextCursor")
                size = meta.get("pageSize")
                require(type(size) is int and 1 <= size <= 100 and len(rows) <= size
                        and meta.get("hasMore") is (token is not None))
            else:
                # Pre-pagination Windows stack. Only accept one complete legacy snapshot.
                rows, token = data.get("items"), None
                require(not cursors and isinstance(rows, list) and len(rows) <= 1000 and
                        all(type(data.get(k)) is int and data[k] > 0 for k in ("contentEpoch", "projectionVersion"))
                        and not any(k in data or k in meta for k in ("nextCursor", "hasMore", "pageSize")))
            for row in rows:
                require(isinstance(row, dict) and isinstance(row.get("contentCode"), str)
                        and row["contentCode"] not in seen_codes)
                seen_codes.add(row["contentCode"])
                try:
                    card = public_card(row)
                except UnavailableCourse:
                    continue
                catalog[card["code"]] = card
            if token is None:
                require(SCHEMAS["Courses"].is_valid(list(catalog.values())))
                return catalog
            require(rows and isinstance(token, str) and token not in cursors
                    and re.fullmatch("[A-Za-z0-9._:-]{8,512}", token))
            cursors.add(token)
            params["cursor"] = token
        raise UnavailableCourse

    async def source(self, ref: CourseRef, level: str):
        ids, material = await self.authorized(ref, level)
        return ids[0], material["course"]

    async def authorized(self, ref: CourseRef, level: str, pinned=(), *, history_only=False):
        # B9 readByCodeResult with no versionPin resolves currentPublishedVersion and applies
        # the same PUBLIC rights policy as the catalog. Never authorize from an old list.
        row, _ = await self._read(ref.code)
        card = public_card(row)
        require(card["code"] == ref.code and card["version"] == ref.version and card["level"] == level
                and row.get("projectionKey") == f"{ref.code}:v{ref.version}"
                and all(type(row.get(k)) is int and row[k] > 0
                        for k in ("contentEpoch", "projectionVersion", "versionNumber"))
                and isinstance(row.get("cacheTag"), str) and re.fullmatch("[a-f0-9]{64}", row["cacheTag"]))
        summary = row.get("summary")
        items = row.get("items")
        require(isinstance(summary, str) and summary.strip() and isinstance(items, list) and 1 <= len(items) <= 12)
        words, grammar = [], []
        for position, item in enumerate(items, 1):
            require(isinstance(item, dict) and item.get("itemCode") == f"{ref.code}.skill.{position}"
                    and item.get("displayOrder") == position and item.get("stimulusRef") == "text:" + ref.code)
            kind = item.get("itemType")
            if kind == "QUESTION":
                continue
            label = item.get("displayText")
            require(kind in ("VOCABULARY", "GRAMMAR") and isinstance(label, str) and label.strip())
            labels = words if kind == "VOCABULARY" else grammar
            if label not in labels:
                labels.append(label)
        require(grammar and (words or ref.code.startswith("lab.practice.workbook.")))
        vocabulary = "本课词汇有 " + "、".join(words) + "。" if words else ""
        note = summary + vocabulary + "语法练习聚焦 " + "、".join(grammar) + "。"
        source = {**card, "note": note}
        require(SCHEMAS["CourseSource"].is_valid(source) and not blocked(note))
        # Bind public material, not localized labels or the active teaching prompt.
        canonical = {**source, "note": " ".join([summary, *words, *grammar])}
        digest = hashlib.sha256(json.dumps([row["cacheTag"], canonical], sort_keys=True).encode()).hexdigest()
        ids, material = ["course-" + digest], {"course": source}
        require(not pinned or pinned[0] == ids[0])
        # Existing conversations are immutable. Do not add a new reference retroactively.
        if not pinned or len(pinned) > 1:
            try:
                reference = self.teaching.match(level, grammar)
            except (ValueError, OSError, TypeError, RecursionError):
                if history_only:
                    # An independently approved course can still validate a legacy turn that
                    # never used this index. Two-part references can no longer match.
                    return ids, material
                raise UnavailableCourse from None
            if reference:
                ids.append(reference_id(reference))
                material["teaching_reference"] = reference
        require(not pinned or list(pinned) == ids)
        return ids, material

    async def approvals(self, requests):
        """Bound history checks and redact a restricted row without hiding unrelated rows."""
        allowed = {}
        if not requests:
            return allowed
        try:
            async with asyncio.timeout(8):
                async def approve(ref, level):
                    try:
                        ids, _ = await self.authorized(ref, level, history_only=True)
                        allowed[ref, level] = ids
                    except UnavailableCourse:
                        pass

                await asyncio.gather(*(approve(*pair) for pair in requests))
        except (UnavailableCourse, TimeoutError):
            return {}
        return allowed
