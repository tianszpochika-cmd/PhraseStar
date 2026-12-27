"""ADR-0036. One local owner per synthetic session, no user-supplied keys or connection details."""
import hashlib
import json
import re
from contextlib import contextmanager
from uuid import UUID

from .contract import HOST, QWEN, REGISTRY, ROOT, SCHEMAS, Turn, blocked, check_result

DIRECTORY = ROOT / ".runtime/phase2-ui"


class StorageError(Exception):
    pass


def private(name):
    path = DIRECTORY / name
    if (path.resolve() != path.absolute() or not path.is_file() or path.stat().st_nlink != 1 or
            path.stat().st_size > 1024):
        raise StorageError
    return json.loads(path.read_text("utf-8"))


def connections():
    subjects = private("subjects.json")
    if set(subjects) != {"alpha", "beta", "editor"} or len(set(subjects.values())) != 3:
        raise StorageError
    return {slot: MysqlMemory(subject) for slot, subject in subjects.items()}


class MysqlMemory:
    def __init__(self, subject: str):
        if not re.fullmatch("[a-f0-9]{64}", subject):
            raise StorageError
        self.subject = subject
        self.revision = 0
        self.erased = set()

    @contextmanager
    def transaction(self, *, mutate=False):
        import mysql.connector
        try:
            config = private("database.json")
            if (config["schema"] != "phrasestar_phase2_lab" or config["user"] != "phrasestar_lab_turns" or
                    not re.fullmatch("[a-f0-9]{64}", config["password"])):
                raise StorageError
            with mysql.connector.connect(host=HOST, port=REGISTRY["services"]["mysql"]["port"],
                                         user=config["user"], password=config["password"], database=config["schema"],
                                         connection_timeout=3, read_timeout=3, write_timeout=3, charset="utf8mb4",
                                         autocommit=False, allow_local_infile=False) as connection:
                with connection.cursor() as cursor:
                    if mutate:
                        cursor.execute("UPDATE lab_owner SET revision=revision+1 WHERE subject=%s AND revision=%s "
                                       "AND consent=1", (self.subject, self.revision))
                        if cursor.rowcount != 1:
                            raise StorageError
                    yield cursor
                    connection.commit()
                    if mutate:
                        self.revision += 1
        except Exception:
            # Never expose connection details, owner identifiers, model text or SQL errors.
            raise StorageError from None

    def restore(self, session):
        from .session import Record
        with self.transaction() as cursor:
            cursor.execute("SELECT revision,consent,erased_keys FROM lab_owner WHERE subject=%s", (self.subject,))
            owner = cursor.fetchone()
            if not owner:
                cursor.execute("INSERT INTO lab_owner(subject,revision,consent,erased_keys) VALUES(%s,0,1,'[]')",
                               (self.subject,))
                return
            self.revision, consent, erased = owner
            session.consent = consent == 1
            self.erased = set(json.loads(erased))
            if not all(re.fullmatch("(?:(?:turn|remove):)?[a-f0-9]{64}", key) for key in self.erased):
                raise StorageError
            if not session.consent:
                return
            cursor.execute("SELECT request_id,request_key,fingerprint,payload FROM lab_turn WHERE subject=%s "
                           "ORDER BY seq LIMIT 1001", (self.subject,))
            rows = cursor.fetchall()
            if len(rows) > 1000:
                raise StorageError
            for request_id, key, fingerprint, payload in rows:
                item = json.loads(payload)
                SCHEMAS["StoredConversation"].validate(item)
                turn = Turn.model_validate(item["request"])
                data, number = item["answer"], item["number"]
                if (str(UUID(request_id)) != request_id or str(UUID(key)) != key or not turn.valid_context()
                        or turn.task not in ("tutor", "roleplay") or blocked(turn.text)
                        or turn.fingerprint() != fingerprint
                        or check_result(turn, data, number, local_model=True)):
                    raise StorageError
                context = (turn.task, turn.goal, turn.level, turn.scene)
                record = Record(turn.task, context, number, local_model=True, request_id=request_id)
                record.root = request_id
                record.course = turn.course
                record.saved_prompt = item["prompt_version"]
                sources = item["sources"]
                if turn.course:
                    if (not sources or not sources[0].startswith("course-")
                            or len(sources) == 2 and not sources[1].startswith("grammar-")):
                        raise StorageError
                elif any(not source.startswith("synthetic-") for source in sources):
                    raise StorageError
                if turn.previous_id:
                    parent = session.records[turn.previous_id]
                    if (parent.context != context or parent.number + 1 != number or parent.course != turn.course or
                            (turn.course and parent.source_ids != sources)):
                        raise StorageError
                    record.root = parent.root
                    record.conversation = parent.conversation[-1:]
                elif number != 1:
                    raise StorageError
                record.conversation += ((turn.text, data.get("message") or data["reply"]),)
                record.source_ids = item["sources"]
                record.history.append("PERSISTED")
                record.finish("DELIVERED", result=data)
                session.records[request_id] = record
                session.keys[key] = (fingerprint, request_id)

    def save(self, turn, record, data, key, fingerprint):
        payload = dict(version=1, model=QWEN["model"], prompt_version=QWEN["prompt_version"],
                       request=turn.model_dump(exclude_none=True), answer=data,
                       sources=record.source_ids, number=record.number)
        if not SCHEMAS["StoredConversation"].is_valid(payload):
            raise StorageError
        with self.transaction(mutate=True) as cursor:
            cursor.execute("INSERT INTO lab_turn(subject,request_id,request_key,fingerprint,payload) "
                           "VALUES(%s,%s,%s,%s,%s)", (self.subject, record.request_id, key, fingerprint,
                                                     json.dumps(payload, ensure_ascii=False)))

    def erase(self, key, *, revoke, keys=()):
        if self.cleared(key):
            return
        erased = set() if revoke else self.erased | {hashlib.sha256(key.encode()).hexdigest()}
        if not revoke:
            erased.update("turn:" + hashlib.sha256(old.encode()).hexdigest() for old in keys if not self.cleared(old))
        with self.transaction(mutate=True) as cursor:
            cursor.execute("DELETE FROM lab_turn WHERE subject=%s", (self.subject,))
            cursor.execute("UPDATE lab_owner SET consent=%s, erased_keys=%s WHERE subject=%s",
                           (not revoke, json.dumps(sorted(erased)), self.subject))
        self.erased = erased

    def remove(self, key, root, ids, keys):
        erased = self.erased | {"remove:" + hashlib.sha256((key + ":" + root).encode()).hexdigest()}
        erased.update("turn:" + hashlib.sha256(k.encode()).hexdigest() for k in [key, *keys])
        with self.transaction(mutate=True) as cursor:
            cursor.executemany("DELETE FROM lab_turn WHERE subject=%s AND request_id=%s",
                               [(self.subject, req) for req in ids])
            cursor.execute("UPDATE lab_owner SET erased_keys=%s WHERE subject=%s",
                           (json.dumps(sorted(erased)), self.subject))
        self.erased = erased

    def removed(self, key, root):
        return "remove:" + hashlib.sha256((key + ":" + root).encode()).hexdigest() in self.erased

    def cleared(self, key):
        return hashlib.sha256(key.encode()).hexdigest() in self.erased

    def deleted(self, key):
        return "turn:" + hashlib.sha256(key.encode()).hexdigest() in self.erased
