"""Loopback-only synthetic lab. Explicit local capabilities, never a substitute for IAM."""
import asyncio
import json
import os
import re
from contextlib import asynccontextmanager
from secrets import compare_digest
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError

from .contract import BASE, CONTRACT, HOST, PORT, SCHEMAS, Turn
from .courses import CourseGateway, UnavailableCourse
from .knowledge import NOTES
from .memory import MysqlMemory, StorageError
from .provider import FixtureProvider, Provider
from .review_benchmark import approved_reviews, input_digest
from .session import Record, Session


def sse(event: str, data: dict) -> str:
    return "event: " + event + "\ndata: " + json.dumps(data, ensure_ascii=False) + "\n\n"


async def chunks(session: Session, record: Record):
    # Do not expose provider fragments before the whole candidate passes post-checks.
    try:
        yield sse("state", record.receipt())
        seen = 0
        while not record.ready.is_set():
            try:
                await asyncio.wait_for(record.ready.wait(), timeout=0.25)
            except TimeoutError:
                if record.fragments > seen and session.consent and not record.ready.is_set():
                    seen = record.fragments
                    yield sse("progress", {"fragments": seen})
        source = None
        if record.state == "DELIVERED" and record.request_id in session.records:
            if record.course:
                try:
                    source = await session.course_source(record)
                except UnavailableCourse:
                    if session.consent and record.request_id in session.records:
                        yield sse("final", {**record.describe(), **record.receipt(), "state": "DEGRADED",
                                            "reason": "course_unavailable", "result": None,
                                            "source_ids": [], "fallback": "rule-practice"})
                    return
            text = json.dumps(record.result, ensure_ascii=False)
            for index in range(0, len(text), 24):
                if not session.consent or record.request_id not in session.records or record.state != "DELIVERED":
                    break
                yield sse("delta", {"chunk": text[index:index + 24]})
                await asyncio.sleep(0.01)
        if session.consent and record.request_id in session.records:
            yield sse("final", record.response(source))
    finally:
        if not record.ready.is_set():
            record.cancel()


def create_app(*, enabled: bool = False, access: dict[str, str] | None = None, memories: dict[str, MysqlMemory] | None = None,
               provider: Provider | None = None, timeout: float = 0.5, budget: int = 10_000,
               courses: CourseGateway | None = None, managed_ui: bool = False):
    """Slots and credentials are injected by the local test runner, never by the HTTP client."""
    access = access or {}
    if enabled and (not access or set(access) - {"alpha", "beta", "editor"}
                    or len(set(access.values())) != len(access)
                    or not all(re.fullmatch(r"[A-Za-z0-9_-]{32,96}", key) for key in access.values())):
        raise ValueError("Distinct fixture credentials required")
    sessions = []
    tests = (approved_reviews() if managed_ui and enabled and os.environ.get("PHRASESTAR_LOCAL_AI_BENCHMARK") == "1"
             else {})
    benchmark_owner = None
    for name, secret in access.items():
        session = Session(editor=name == "editor", budget=budget, courses=courses if name != "editor" else None)
        if tests and name == "beta":
            benchmark_owner = session
        if memories and enabled:
            session.memory = memories[name]
            session.memory.restore(session)
        sessions.append((secret, session))
    model = provider or FixtureProvider()

    @asynccontextmanager
    async def lifespan(app):
        yield
        for _, session in sessions:
            for record in session.records.values():
                record.cancel()
        sessions.clear()

    api = FastAPI(openapi_url=None, docs_url=None, redoc_url=None, lifespan=lifespan)
    api.openapi = lambda: CONTRACT

    @api.exception_handler(RequestValidationError)
    async def bad_input(request, error):
        return JSONResponse({"detail": "invalid_request"}, status_code=422)

    @api.exception_handler(StorageError)
    async def storage_failure(request, error):
        return JSONResponse({"detail": "storage_unavailable"}, status_code=503)

    @api.middleware("http")
    async def gate(request: Request, call_next):
        def reject(status: int, code: str):
            return JSONResponse({"detail": code}, status_code=status, headers={"Cache-Control": "no-store"})

        if not enabled:
            return reject(404, "disabled")
        if (not request.client or request.client.host != HOST or request.headers.get("host") != f"{HOST}:{PORT}"
                or "origin" in request.headers or request.url.query):
            return reject(403, "local_only")
        credentials = request.headers.getlist("X-Local-Session")
        if len(credentials) != 1 or not credentials[0].isascii():
            return reject(401, "session_required")
        session = next((s for secret, s in sessions if compare_digest(credentials[0], secret)), None)
        if session is None:
            return reject(401, "session_required")
        if not session.consent and not (request.url.path == BASE + "/consent" and request.method == "DELETE"):
            return reject(403, "consent_revoked")
        if request.method in ("POST", "DELETE"):
            keys = request.headers.getlist("Idempotency-Key")
            try:
                if len(keys) != 1 or str(UUID(keys[0])) != keys[0]:
                    raise ValueError
            except ValueError:
                return reject(422, "idempotency_key_required")
            request.state.key = keys[0]
        if request.method == "POST":
            size = request.headers.get("content-length", "")
            if not size.isascii() or not size.isdigit() or len(size) > 4 or not 0 < int(size) <= 4096 or "transfer-encoding" in request.headers:
                return reject(413, "invalid_size")
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                return reject(415, "json_required")
        request.state.session = session
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @api.post(BASE + "/turns", status_code=202)
    async def submit(request: Request):
        digest = None
        try:
            body = await request.json()
            if SCHEMAS["BenchmarkReview"].is_valid(body):
                if request.state.session is not benchmark_owner:
                    raise HTTPException(403, "benchmark_disabled")
                body = tests[body["benchmark"]]
                digest = input_digest(body)
            elif SCHEMAS["AccountReview"].is_valid(body):
                if not managed_ui or tests:
                    raise HTTPException(403, "account_review_disabled")
            elif not SCHEMAS["Turn"].is_valid(body):
                raise ValueError
            elif body.get("task") == "review" and managed_ui:
                raise HTTPException(403, "unverified_review")
            turn = Turn.model_validate(body)
            turn.text.encode("utf-8")
            if not turn.valid_context():
                raise ValueError
        except (ValueError, ValidationError, RecursionError, TypeError):
            raise HTTPException(422, "invalid_turn") from None
        # A body read can yield control to a concurrent revocation.
        if not request.state.session.consent:
            raise HTTPException(403, "consent_revoked")
        record = request.state.session.submit(turn, request.state.key, model, timeout)
        record.benchmark_digest = digest
        return record.receipt()

    @api.get(BASE + "/turns/{request_id}")
    async def inspect_turn(request_id: UUID, request: Request):
        session = request.state.session
        record = session.get(str(request_id))
        if record.course and record.state == "DELIVERED":
            try:
                return record.response(await session.course_source(record))
            except UnavailableCourse:
                raise HTTPException(403, "course_unavailable") from None
        return record.response()

    @api.delete(BASE + "/turns/{request_id}")
    async def cancel_turn(request_id: UUID, request: Request):
        return request.state.session.mutate("cancel", request.state.key, str(request_id)).response()

    @api.delete(BASE + "/turns/{request_id}/suggestion")
    async def withdraw(request_id: UUID, request: Request):
        return request.state.session.mutate("withdraw", request.state.key, str(request_id)).response()

    @api.get(BASE + "/turns/{request_id}/events")
    async def stream(request_id: UUID, request: Request):
        session = request.state.session
        return StreamingResponse(chunks(session, session.get(str(request_id))), media_type="text/event-stream")

    @api.delete(BASE + "/consent", status_code=204)
    async def revoke(request: Request):
        request.state.session.revoke(request.state.key)
        return Response(status_code=204)

    @api.get(BASE + "/audit")
    async def audit(request: Request):
        return [r.audit() for r in request.state.session.records.values()]

    @api.get(BASE + "/history")
    async def history(request: Request):
        return await request.state.session.history()

    @api.delete(BASE + "/history/{conversation_id}", status_code=204)
    async def remove_conversation(conversation_id: UUID, request: Request):
        request.state.session.remove_conversation(request.state.key, str(conversation_id))
        return Response(status_code=204)

    @api.get(BASE + "/courses")
    async def courses_available(request: Request):
        session = request.state.session
        if not session.courses:
            return []
        try:
            catalog = await session.courses.catalog()
        except UnavailableCourse:
            raise HTTPException(503, "course_unavailable") from None
        if not session.consent:
            raise HTTPException(403, "consent_revoked")
        return list(catalog.values())

    @api.delete(BASE + "/history", status_code=204)
    async def clear_history(request: Request):
        request.state.session.clear(request.state.key)
        return Response(status_code=204)

    @api.get(BASE + "/knowledge")
    async def knowledge():
        return NOTES

    return api
