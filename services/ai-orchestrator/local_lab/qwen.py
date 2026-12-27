"""One bounded, loopback-only inference slot for synthetic language exercises."""
import asyncio
import json
import re
import unicodedata
from collections.abc import Awaitable, Callable
from copy import deepcopy

import httpx
from jsonschema import Draft202012Validator

from .contract import CONTRACT, HOST, QWEN, REGISTRY, ROLES, Turn, blocked
from .modal_checks import modal_issue
from .followup import missing_subject
from .provider import Generation, Unavailable

WORKER_PORT = REGISTRY["services"]["qwen-local"]["port"]
WORKER = f"http://{HOST}:{WORKER_PORT}"
MAX_BYTES = 512 * 1024


def output_shape(turn: Turn, number: int) -> tuple[dict, dict]:
    """Keep marks of provenance, course identity, roles and offsets server controlled."""
    schema = deepcopy(CONTRACT["components"]["schemas"][turn.task.capitalize()])
    fixed = {}
    if turn.task == "tutor":
        fixed = dict(course="daily-english", goal=turn.goal, turn=number)
        return deepcopy(CONTRACT["components"]["schemas"]["TutorParts"]), fixed
    elif turn.task == "roleplay":
        fixed = dict(scene=turn.scene, role=ROLES[turn.scene], turn=number)
    elif turn.task == "review":
        fixed = dict(can_withdraw=True)
        if turn.confirmation:
            schema["properties"]["candidates"]["items"]["properties"]["point"]["enum"] = [
                row.point for row in turn.snapshot]
        else:
            schema["properties"]["candidates"]["items"]["properties"]["point"]["enum"] = [
                "past-simple", "subject-agreement", "article"]
    elif turn.task == "essay":
        # Constrain quotations to the actual submission. Never synthesize supporting evidence
        # from the improved rewrite or ask for a score on an isolated short fragment.
        spans = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", turn.text) if s.strip()]
        if spans:
            evidence = schema["properties"]["evidence"]
            evidence["items"]["enum"] = list(dict.fromkeys(spans))
            evidence["maxItems"] = min(evidence["maxItems"], len(evidence["items"]["enum"]))
        if len(re.findall(r"[A-Za-z]+(?:['-][A-Za-z]+)*", turn.text)) < 4:
            schema["properties"]["scores"] = {"type": "null"}
            schema["properties"]["needs_review"] = {"const": True}
    elif turn.task == "grammar":
        issue = schema["properties"]["issues"]["items"]
        for field in ("start", "end"):
            issue["required"].remove(field)
            del issue["properties"][field]
    elif turn.task == "content":
        fixed = dict(source="LOCAL_QWEN", model=QWEN["model"], prompt_version=QWEN["prompt_version"],
                     status="draft", level=turn.level)
        schema["properties"]["reading"]["properties"]["blocks"].update(minItems=2, maxItems=2)
        for field in ("questions", "words"):
            schema["properties"][field]["maxItems"] = 1
    for field in fixed:
        schema["required"].remove(field)
        del schema["properties"][field]
    return schema, fixed


def complete_sentence(text: str) -> bool:
    """Catch incomplete prose even when the worker successfully closes the JSON object."""
    text = text.strip()
    if text.count("**") % 2:
        return False
    text = text.replace("**", "").rstrip("”’\"')）】」』").rstrip()
    if not text.endswith((".", "?", "!", "。", "？", "！")) or text.endswith(("..", "……。")):
        return False
    tail = text.rstrip(".!?。？！").strip()
    return bool(tail and not re.search(
        r"(?:[：:,，…]|意思是|含义是|解释为|翻译为|可以说|比如|例如|包括|分别是|也就是说|"
        r"\b(?:for example|such as|means|translates to|refers to|is used to|you can say))$",
        tail, re.IGNORECASE))


def explanatory(content: str, question: str) -> bool:
    """A verdict, task restatement or example label alone cannot explain an English point."""
    compact = lambda text: re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", text).casefold())
    prompt = compact(question)
    for clause in re.split(r"[。!?！？,，;；\n]+", content):
        plain = compact(clause)
        zh = "".join(re.findall("[一-鿿]", plain))
        if len(zh) < 2 or plain in prompt:
            continue
        if re.fullmatch(
            r"(?:是的|不是的?|当然|确实|嗯|没错|很好|完全正确|"
            r"(?:这|那|该|你|您|这个|你的|您的|你的这个|这种|上述|以上)?"
            r"(?:说法|理解|回答|表述|观点|看法|表达|判断|解释|说得|说的|句子|答案|写法|用法)?"
            r"(?:并非|并不|不太|有点|完全|是|是完全|很)?(?:不正确|不对|正确|不准确|错误|错|准确|对|有误|有问题)(?:的|了)?)",
            zh,
        ):
            continue
        if re.match(r"^(?:你想知道|你希望|你的问题是|你问的是|你要求|请用|请你|题目要求|本题要求|任务是|"
                    r"按要求|下面举例|下面是|原问题|以下是|你需要用|用.*(?:写|造).*(?:例句|句子))", zh):
            continue
        if zh in {"例如", "例句", "示例", "解释", "规则", "请看例句", "参考例句", "如下"}:
            continue
        return True
    return False


def chinese_reason(text: str) -> bool:
    """Require a Chinese explanation. Quoted short English examples may support it."""
    normalized = unicodedata.normalize("NFKC", text)
    explanation = re.sub(r"""["“「‘][A-Za-z][A-Za-z0-9',?! .-]{0,150}["”」’]""", " ", normalized)
    chinese = re.findall("[一-鿿]", explanation)
    words = re.findall(r"[a-zA-Z]+(?:'[a-zA-Z]+)?", explanation)
    return bool(len(chinese) >= 6 and re.search("[一-鿿]{3,}", explanation) and len(words) <= len(chinese))


def complete(turn: Turn, candidate: dict, schema: dict, fixed: dict,
             reject: Callable[[str], None] | None = None) -> dict:
    def invalid(category):
        if reject:
            reject(category)
        return {}

    if blocked(json.dumps(candidate, ensure_ascii=False)):
        raise UnsafeOutput
    if turn.task == "tutor" and isinstance(candidate, dict) and isinstance(candidate.get("retry"), str):
        question = candidate["retry"]
        if not complete_sentence(question):
            return invalid("retry_boundary")
        if not question.endswith("?"):
            return invalid("question_mark")
        if not re.fullmatch(schema["properties"]["retry"]["pattern"], question):
            return invalid("question_form")
        if missing_subject(question):
            return invalid("question_subject")
    if not Draft202012Validator(schema).is_valid(candidate):
        return invalid("schema" if candidate else "model_payload")
    if turn.confirmation and any(not chinese_reason(row["reason"]) for row in candidate["candidates"]):
        return invalid("advice_language")
    if turn.task == "tutor":
        explanation, example, retry = (candidate[k].strip() for k in ("explanation", "example", "retry"))
        for field, part in (("explanation", explanation), ("example", example), ("retry", retry)):
            if not complete_sentence(part):
                return invalid(field + "_boundary")
            pattern = "[一-鿿]" if field == "explanation" else r"\b[a-zA-Z]+\b"
            if not re.search(pattern, part):
                return invalid(field + "_language")
        if not explanatory(explanation, turn.text):
            return invalid("missing_explanation")
        for part in (explanation, example):
            issue = modal_issue(part)
            if issue:
                return invalid(issue)
        return dict(**fixed, message=explanation + "\n" + example, retry=retry)
    if turn.task == "grammar":
        offset = 0
        for item in candidate["issues"]:
            start = turn.text.find(item["quote"], offset)
            if start == -1 or item["quote"] == item["replacement"]:
                return invalid("quote_mismatch")
            offset = start + len(item["quote"])
            item.update(start=start, end=offset)
    return {**candidate, **fixed}


class UnsafeOutput(Exception):
    """Do not retry blocked model output or include it in errors."""


class QwenProvider:
    def __init__(self, secret: str, *, transport: httpx.AsyncBaseTransport | None = None,
                 health: Callable[[], Awaitable[None]] | None = None):
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,96}", secret):
            raise ValueError("Local worker secret required")
        self._headers = {"Authorization": "Bearer " + secret}
        self._slot = asyncio.Semaphore(1)
        self._transport = transport
        self.health = health

    async def respond(self, turn: Turn, number: int, request: Generation) -> dict:
        if turn.text == "[audio unavailable]":
            raise Unavailable("voice_unavailable")
        schema, fixed = output_shape(turn, number)
        if turn.confirmation:
            # Build a new allowlisted payload. Only numbers, fixed skill codes and due flags
            # enter the model. The confirmation record and local revision stay in the service.
            material = dict(minutes=turn.minutes, snapshot=[row.model_dump() for row in turn.snapshot])
        else:
            material = turn.model_dump(exclude={"previous_id", "course"}, exclude_none=True)
            material["history"] = [{"learner": q, "coach": a} for q, a in request.history]
        if request.notes:
            material["course_notes"] = list(request.notes)
        if turn.scene:
            material["role"] = ROLES[turn.scene]
        instructions = [QWEN["system"], request.instruction]
        if request.attempt:
            if turn.confirmation and request.previous_failure == "advice_language":
                instructions.append(QWEN["account_review_retry"])
            elif turn.task == "tutor" and request.previous_failure == "question_subject":
                instructions.append(QWEN.get("subject_retry", QWEN["tutor_retry"]))
            elif turn.task == "tutor" and request.previous_failure in ("question_form", "question_mark", "retry_boundary"):
                instructions.append(QWEN.get("question_retry", QWEN["tutor_retry"]))
            elif turn.task == "tutor" and request.previous_failure == "missing_explanation":
                instructions.append(QWEN.get("explanation_retry", QWEN["tutor_retry"]))
            elif turn.task == "tutor" and request.previous_failure in ("modal_contradiction", "modal_comparison"):
                instructions.append(QWEN.get("modal_retry", QWEN["tutor_retry"]))
            else:
                instructions.append(QWEN["tutor_retry" if turn.task == "tutor" else "retry"])
        candidate = await self.generate(turn.task, schema, material, instructions, request)
        return complete(turn, candidate, schema, fixed, request.reject)

    async def blind_review(self, draft: dict) -> dict:
        item = draft["questions"][0]
        material = {"passage": draft["reading"]["blocks"], "question": item["stem"],
                    "options": item["options"][1:] + item["options"][:1]}
        schema = CONTRACT["components"]["schemas"]["BlindAnswer"]
        request = Generation(QWEN["blind_review"], (), lambda: None, 0)
        return await self.generate("blind_review", schema, material, [request.instruction], request)

    async def generate(self, name: str, schema: dict, material: dict, instructions: list[str],
                       request: Generation) -> dict:
        payload = {
            "model": QWEN["model"], "stream": True, "temperature": 0, "max_tokens": 768,
            "messages": [{"role": "system", "content": "\n".join(instructions)},
                         {"role": "user", "content": json.dumps(material, ensure_ascii=False)}],
            "response_format": {"type": "json_schema",
                                "json_schema": {"name": name, "strict": True, "schema": schema}},
        }
        async with self._slot:
            # Authorization can expire while a request waits behind another model call.
            if request.load_course:
                source = await request.load_course()
                material["course_notes"] = [{k: source["course"][k] for k in ("level", "title", "note")}]
                if reference := source.get("teaching_reference"):
                    material["teaching_reference"] = {k: reference[k] for k in ("title", "note")}
                payload["messages"][1]["content"] = json.dumps(material, ensure_ascii=False)
            try:
                # Never follow redirects, use OS proxy settings, or accept a caller-supplied endpoint.
                async with httpx.AsyncClient(base_url=WORKER, trust_env=False, follow_redirects=False,
                                             headers=self._headers, timeout=60, transport=self._transport) as client:
                    async with client.stream("POST", "/v1/chat/completions", json=payload) as response:
                        if response.status_code != 200:
                            raise ConnectionError
                        raw = await read_fragments(response, request)
                return json.loads(raw)
            except httpx.TimeoutException:
                raise TimeoutError from None
            except httpx.HTTPError:
                raise ConnectionError from None
            except (ValueError, TypeError, KeyError, IndexError, RecursionError):
                return {}


async def read_fragments(response: httpx.Response, request: Generation) -> str:
    """Consume real server SSE. Drop reasoning and expose only progress before validation."""
    if response.headers.get("content-type", "").split(";")[0] != "text/event-stream":
        raise ValueError
    output = []
    buffer = b""
    size = 0
    stopped = False
    async for chunk in response.aiter_bytes():
        size += len(chunk)
        if size > MAX_BYTES:
            raise ValueError
        buffer += chunk
        while b"\n" in buffer:
            line, buffer = buffer.split(b"\n", 1)
            if not line.startswith(b"data:"):
                continue
            data = line[5:].strip()
            if data == b"[DONE]":
                if not stopped:
                    raise ValueError
                return "".join(output)
            choice = json.loads(data)["choices"][0]
            delta = choice["delta"]
            if stopped or not isinstance(delta, dict) or "tool_calls" in delta:
                raise ValueError
            text = delta.get("content")
            if text:
                if not isinstance(text, str) or len(output) >= 2048:
                    raise ValueError
                output.append(text)
                request.progress()
            if choice.get("finish_reason") is not None:
                if choice["finish_reason"] != "stop":
                    raise ValueError
                stopped = True
    raise ConnectionError
