"""Bounded, in-memory synthetic sessions. Never load a production principal or write business facts."""
import asyncio
import json
import time
from dataclasses import dataclass, field
from uuid import uuid4

from fastapi import HTTPException

from .contract import CourseRef, PROMPTS, QWEN, Turn, blocked, check_result
from .courses import CourseGateway, UnavailableCourse
from .knowledge import retrieve
from .memory import MysqlMemory, StorageError
from .provider import Generation, Provider, Unavailable
from .qwen import QwenProvider, UnsafeOutput


@dataclass
class Record:
    task: str
    context: tuple
    number: int
    local_model: bool = False
    conversation: tuple[tuple[str, str], ...] = field(default=(), repr=False)
    fragments: int = 0
    source_ids: list[str] = field(default_factory=list)
    validation_failures: list[str] = field(default_factory=list)
    review_evidence: dict | None = None
    benchmark_digest: str | None = None
    request_id: str = field(default_factory=lambda: str(uuid4()))
    root: str = ""
    course: CourseRef | None = None
    saved_prompt: str | None = None
    history: list[str] = field(default_factory=lambda: ["CREATED"])
    attempts: int = 0
    units: int = 0
    result: dict | None = None
    reason: str | None = None
    started: float = field(default_factory=time.monotonic)
    latency_ms: int = 0
    worker: asyncio.Task | None = None
    ready: asyncio.Event = field(default_factory=asyncio.Event)

    @property
    def state(self):
        return self.history[-1]

    @property
    def prompts(self):
        return QWEN if self.local_model else PROMPTS

    def progress(self):
        self.fragments += 1

    def finish(self, state: str, reason: str | None = None, result: dict | None = None):
        self.reason = reason
        self.result = result
        self.history.append(state)
        self.latency_ms = round((time.monotonic() - self.started) * 1000)
        self.ready.set()

    def cancel(self):
        if not self.ready.is_set():
            self.finish("CANCELLED", "cancelled")
            if self.worker:
                self.worker.cancel()

    def receipt(self):
        return dict(request_id=self.request_id, state=self.state, synthetic=True)

    def describe(self):
        return dict(request_id=self.request_id, provider=self.prompts["model"],
                    prompt_version=self.saved_prompt or self.prompts["prompt_version"],
                    **({"validation_failures": list(self.validation_failures)} if self.validation_failures else {}),
                    **({"review_evidence": self.review_evidence} if self.review_evidence else {}),
                    task=self.task)

    def response(self, source=None):
        if self.state == "DELIVERED" and self.course and not source:
            raise HTTPException(403, "course_unavailable")
        return {**self.describe(), **self.receipt(), "result": self.result, "reason": self.reason,
                **({"benchmark_input_digest": self.benchmark_digest} if self.benchmark_digest else {}),
                **(source or {}),
                "source_ids": self.source_ids if self.state == "DELIVERED" else [],
                "fallback": "rule-practice" if self.state == "DEGRADED" else None}

    def audit(self):
        return dict(**self.describe(), history=self.history, attempts=self.attempts, units=self.units,
                    latency_ms=self.latency_ms)


@dataclass
class Session:
    editor: bool = False
    consent: bool = True
    budget: int = 10_000
    records: dict[str, Record] = field(default_factory=dict)
    keys: dict[str, tuple[str, str]] = field(default_factory=dict)
    memory: MysqlMemory | None = None
    courses: CourseGateway | None = None

    def get(self, request_id: str) -> Record:
        if request_id not in self.records:
            raise HTTPException(404, "unknown_turn")
        return self.records[request_id]

    def replay(self, key: str, fingerprint: str) -> str | None:
        if self.memory and (self.memory.cleared(key) or self.memory.deleted(key)):
            raise HTTPException(409, "key_reused")
        if key in self.keys:
            expected, target = self.keys[key]
            if fingerprint != expected:
                raise HTTPException(409, "key_reused")
            return target
        if len(self.keys) >= 1000:
            raise HTTPException(429, "session_full")
        return None

    def revoke(self, key: str):
        # Revocation must remain possible even after the ordinary request quota is exhausted.
        if key in self.keys and self.keys[key][0] != "revoke":
            raise HTTPException(409, "key_reused")
        if self.memory and self.consent:
            if self.memory.cleared(key) or self.memory.deleted(key):
                raise HTTPException(409, "key_reused")
            self.memory.erase(key, revoke=True)
        self.consent = False
        self._erase()
        self.keys = {key: ("revoke", "")}

    def _erase(self):
        for record in self.records.values():
            record.cancel()
            record.result = None
            record.conversation = ()
            record.source_ids = []
            record.review_evidence = None
        self.records.clear()

    def clear(self, key: str):
        if key in self.keys:
            if self.keys[key] != ("clear", ""):
                raise HTTPException(409, "key_reused")
            return
        if self.memory:
            if self.memory.cleared(key):
                return
            if self.memory.deleted(key):
                raise HTTPException(409, "key_reused")
            self.memory.erase(key, revoke=False, keys=self.keys)
        self._erase()
        # Keep idempotency tombstones so retries cannot resurrect erased turns.
        if len(self.keys) < 1000:
            self.keys[key] = ("clear", "")

    def remove_conversation(self, key: str, root: str):
        operation = "remove:" + root
        if self.memory and self.memory.removed(key, root):
            return
        if key in self.keys:
            if self.keys[key] == (operation, ""):
                return
            raise HTTPException(409, "key_reused")
        if self.memory and (self.memory.cleared(key) or self.memory.deleted(key)):
            raise HTTPException(409, "key_reused")
        first = self.get(root)
        if first.root != root or not first.conversation or first.state != "DELIVERED":
            raise HTTPException(404, "unknown_conversation")
        ids = {r.request_id for r in self.records.values() if r.root == root}
        keys = [k for k, (_, target) in self.keys.items() if target in ids]
        if self.memory:
            self.memory.remove(key, root, ids, keys)
        for request_id in ids:
            record = self.records.pop(request_id)
            record.cancel()
            record.result = None
            record.conversation = ()
            record.source_ids = []
        self.keys[key] = (operation, "")

    async def course_source(self, record):
        if not record.course or not self.courses:
            raise UnavailableCourse
        ids, source = await self.courses.authorized(record.course, record.context[2], record.source_ids)
        if not self.consent or record.request_id not in self.records:
            raise UnavailableCourse
        record.source_ids = ids
        return source

    async def history(self):
        checks = {(r.course, r.context[2]) for r in self.records.values() if r.course and r.state == "DELIVERED"}
        allowed = await self.courses.approvals(checks) if self.courses else {}
        if not self.consent:
            raise HTTPException(403, "consent_revoked")
        return self.conversation_history(allowed)

    def conversation_history(self, allowed=None):
        rows = []
        for r in self.records.values():
            if not r.conversation or r.state != "DELIVERED":
                continue
            current = (allowed or {}).get((r.course, r.context[2]), [])
            available = not r.course or (bool(r.source_ids) and r.source_ids == current[:len(r.source_ids)])
            text, reply = r.conversation[-1] if available else ("", "")
            row = dict(request_id=r.request_id, conversation_id=r.root, task=r.task, text=text, reply=reply,
                       available=available, goal=r.context[1], level=r.context[2], scene=r.context[3], turn=r.number,
                       source_ids=r.source_ids if available else [])
            if r.course and available:
                row["course"] = r.course.model_dump()
            rows.append(row)
        return rows

    def mutate(self, action: str, key: str, request_id: str) -> Record:
        record = self.get(request_id)
        fingerprint = action + ":" + request_id
        if self.replay(key, fingerprint):
            return record
        if action == "withdraw":
            if record.task != "review" or record.state not in ("DELIVERED", "WITHDRAWN"):
                raise HTTPException(409, "not_a_suggestion")
            if record.state == "DELIVERED":
                record.review_evidence = None
                record.finish("WITHDRAWN", "withdrawn")
        elif record.ready.is_set() and record.state != "CANCELLED":
            raise HTTPException(409, "already_finished")
        else:
            record.cancel()
        self.keys[key] = (fingerprint, request_id)
        return record

    def submit(self, turn: Turn, key: str, provider: Provider, timeout: float) -> Record:
        if turn.task == "content" and not self.editor:
            raise HTTPException(403, "editor_required")
        if self.editor and turn.task != "content":
            raise HTTPException(403, "learner_required")
        if turn.confirmation and (not isinstance(provider, QwenProvider) or not turn.valid_context()
                                  or not QWEN.get("account_review")):
            raise HTTPException(403, "account_review_unavailable")
        if turn.course and (self.editor or not self.courses or not isinstance(provider, QwenProvider)):
            raise HTTPException(403, "course_unavailable")
        fingerprint = turn.fingerprint()
        previous = self.replay(key, fingerprint)
        if previous:
            return self.get(previous)
        if sum(not r.ready.is_set() for r in self.records.values()) >= 4:
            raise HTTPException(429, "too_many_active_turns")
        context = (turn.task, turn.goal, turn.level, turn.scene)
        number = 1
        if turn.previous_id:
            parent = self.get(turn.previous_id)
            if (parent.state != "DELIVERED" or parent.context != context or parent.number >= 8 or
                    parent.course != turn.course):
                raise HTTPException(409, "invalid_context")
            number = parent.number + 1
        record = Record(turn.task, context, number, local_model=isinstance(provider, QwenProvider))
        if turn.confirmation:
            record.review_evidence = dict(source=turn.confirmation.source, confirmed=True, minutes=turn.minutes,
                                          snapshot=[row.model_dump() for row in turn.snapshot])
        record.root = parent.root if turn.previous_id else record.request_id
        record.course = turn.course
        if turn.course and turn.previous_id:
            record.source_ids = list(parent.source_ids)
        if turn.previous_id and record.local_model:
            record.conversation = parent.conversation
        self.records[record.request_id] = record
        self.keys[key] = (fingerprint, record.request_id)
        if blocked(turn.text):
            record.finish("DEGRADED", "input_blocked")
        else:
            record.history.append("PRECHECKED")
            record.worker = asyncio.create_task(self.run(record, turn, provider, timeout, key, fingerprint))
        return record

    async def run(self, record: Record, turn: Turn, provider: Provider, timeout: float, key: str, fingerprint: str):
        # Synthetic units per attempt, never provider prices or actual token counts.
        units = 20 + len(turn.text)
        record.history.append("RUNNING")
        try:
            notes = retrieve(turn) if record.local_model and not turn.course else ()
            for attempt in range(2):
                if self.budget < units:
                    return record.finish("DEGRADED", "budget")
                self.budget -= units
                record.units += units
                record.attempts += 1
                errors_before = len(record.validation_failures)
                try:
                    async with asyncio.timeout(timeout):
                        instruction = (record.prompts["account_review"] if turn.confirmation
                                       else record.prompts["tasks"][turn.task])
                        generation = Generation(instruction, record.conversation,
                                                record.progress, attempt, notes,
                                                (lambda: self.course_source(record)) if turn.course else None,
                                                record.validation_failures.append if record.local_model else None,
                                                record.validation_failures[-1] if record.validation_failures else None)
                        candidate = await provider.respond(turn, record.number, generation)
                except (TimeoutError, ConnectionError) as exc:
                    if attempt:
                        reason = "timeout" if isinstance(exc, TimeoutError) else "provider_error"
                        return record.finish("DEGRADED", reason)
                    continue
                if not self.consent or record.ready.is_set():
                    return
                record.history.append("POSTCHECK")
                # Never retry unsafe content. Malformed output gets one bounded retry.
                try:
                    data = json.loads(json.dumps(candidate, allow_nan=False))
                    issue = check_result(turn, data, record.number, local_model=record.local_model)
                except (ValueError, TypeError, RecursionError):
                    issue = "invalid_output"
                if issue == "invalid_output" and record.local_model and errors_before == len(record.validation_failures):
                    record.validation_failures.append("task_constraints")
                if issue == "invalid_output" and not attempt:
                    record.history.append("RUNNING")
                    continue
                if issue:
                    return record.finish("DEGRADED", issue)
                if record.local_model and turn.task in ("tutor", "roleplay"):
                    reply = data["message"] if turn.task == "tutor" else data["reply"]
                    if turn.course:
                        await self.course_source(record)
                    else:
                        record.source_ids = [note["id"] for note in notes]
                    if self.memory:
                        self.memory.save(turn, record, data, key, fingerprint)
                    record.conversation = (*record.conversation[-1:], (turn.text, reply))
                record.history.append("PERSISTED")
                return record.finish("DELIVERED", result=data)
        except UnavailableCourse:
            record.finish("DEGRADED", "course_unavailable")
        except StorageError:
            record.finish("DEGRADED", "storage_error")
        except UnsafeOutput:
            record.finish("DEGRADED", "output_blocked")
        except Unavailable as exc:
            reason = "voice_unavailable" if str(exc) == "voice_unavailable" else "not_in_fixture"
            record.finish("DEGRADED", reason)
        except asyncio.CancelledError:
            if not record.ready.is_set():
                record.finish("CANCELLED", "cancelled")
        except Exception:
            # Provider exceptions may contain raw input. Never log or forward them.
            record.finish("DEGRADED", "provider_error")
        finally:
            record.worker = None
