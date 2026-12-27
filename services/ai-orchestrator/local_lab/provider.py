"""Hand-written synthetic reference cases. No arbitrary user text is reflected by the provider."""
import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Protocol

from .contract import PROMPTS, Turn


class Unavailable(Exception):
    """A deliberately unsupported case, never an invitation to free-form completion."""


@dataclass(frozen=True)
class Generation:
    instruction: str
    history: tuple[tuple[str, str], ...]
    progress: Callable[[], None]
    attempt: int
    notes: tuple[dict, ...] = ()
    load_course: Callable[[], Awaitable[dict]] | None = None
    reject: Callable[[str], None] | None = None
    previous_failure: str | None = None


class Provider(Protocol):
    async def respond(self, turn: Turn, number: int, request: Generation) -> dict: ...


def grammar(text: str) -> dict:
    past = ("go", "went", "past-simple", "yesterday 表示过去，go 的过去式为 went。")
    agreement = ("eat", "eats", "subject-agreement", "一般现在时的主语是 she，谓语用 eats。")
    article = ("a", "an", "article", "apple 以元音音素开头，用 an。")
    cases = {
        "He go to school yesterday.": [past],
        "He went to school yesterday.": [],
        "She eat a apple every day.": [agreement, article],
    }
    if text not in cases:
        raise Unavailable
    issues = []
    corrected = text
    end = 0
    for quote, replacement, point, reason in cases[text]:
        start = text.index(quote, end)
        end = start + len(quote)
        issues.append(dict(start=start, end=end, quote=quote, replacement=replacement, point=point, reason=reason))
    for item in reversed(issues):
        corrected = corrected[:item["start"]] + item["replacement"] + corrected[item["end"]:]
    return dict(issues=issues, corrected=corrected,
                retry="Try: They ___ to the park yesterday." if issues and issues[0]["point"] == "past-simple"
                else "Try: He ___ an orange every day.")


def essay(text: str) -> dict:
    if text == "A trip.":
        return dict(needs_review=True, evidence=[], scores=None, rewrite="A trip to the lake",
                    next_step="只有标题，补充经历后再练。")
    if text == "Yesterday I walk to the lake. I watched ducks on the water.":
        return dict(needs_review=False, scores=dict(structure=80, language=70), evidence=["Yesterday I walk", "I watched"],
                    rewrite="Yesterday I walked to the lake and watched ducks on the water.",
                    next_step="把 walk 改为 walked，使两句的时态一致。")
    raise Unavailable


def sentence(text: str) -> dict:
    if text == "When the lights went out, we waited because the stairs were dark.":
        return dict(parts=[
            dict(quote="When the lights went out,", role="time", parent=1),
            dict(quote="we waited", role="main", parent=None),
            dict(quote="because the stairs were dark.", role="reason", parent=1),
        ], translation="灯灭时，我们等了一会儿，因为楼梯间很暗。", ambiguous=False)
    if text == "I saw the man with a telescope.":
        return dict(parts=[dict(quote="I saw the man", role="main", parent=None),
                           dict(quote="with a telescope.", role="modifier", parent=0)],
                    translation="可能是我用望远镜观察，也可能是那人拿着望远镜。", ambiguous=True)
    raise Unavailable


def review(turn: Turn) -> dict:
    if turn.text != "Review my practice.":
        raise Unavailable
    ranked = sorted(turn.snapshot, key=lambda row: (not row.due, -row.misses, row.point))
    remaining = turn.minutes
    candidates = []
    for row in ranked:
        minutes = min(5, remaining)
        candidates.append(dict(point=row.point, minutes=minutes, reason=(
            "这项复习已到期。" if row.due else f"近期错过 {row.misses} 次，建议再做一道题。")))
        remaining -= minutes
        if not remaining:
            break
    return dict(candidates=candidates, can_withdraw=True)


def tutor(turn: Turn, number: int) -> dict:
    if turn.text not in ("Start.", "I go to the park yesterday.", "I went to the park yesterday.", "Try again."):
        raise Unavailable
    if number == 1 or turn.text == "Try again.":
        message = "先说说昨天做了什么，想想应该用什么时态。" if turn.goal == "past-events" else "用一句英语介绍你今天的安排。"
    elif turn.text == "I went to the park yesterday.":
        message = "用 went 描述过去的经历很准确。再补一句你在公园做了什么。"
    else:
        message = "注意 yesterday。回想一下 go 的过去式，再试一遍。"
    return dict(course="daily-english", goal=turn.goal, turn=number, message=message, retry="What happened next?")


def roleplay(turn: Turn, number: int) -> dict:
    if turn.text == "[audio unavailable]":
        raise Unavailable("voice_unavailable")
    if turn.text not in ("Hello.", "Could you tell me more?", "Let's continue."):
        raise Unavailable
    role, opening, follow_up = {
        "shopping": ("clerk", "What size would you like?", "Would you like to try the blue one?"),
        "travel": ("guide", "Where would you like to go?", "The river walk takes an hour. Shall we go?"),
        "interview": ("interviewer", "Tell me about a project.", "What was your part in the project?"),
        "business": ("colleague", "Can we review our timeline?", "Could we move the meeting to Friday?"),
    }[turn.scene]
    return dict(scene=turn.scene, role=role, turn=number, reply=opening if number == 1 else follow_up,
                challenge="Ask a question." if number == 1 else "Reply in a complete sentence.")


def content(turn: Turn) -> dict:
    if turn.text != "A day at the station":
        raise Unavailable
    word, gloss, phrase, cn, detail, tail, question, choices, clue = {
        "A1": ("train", "火车", "The train is red.", "火车是红色的。", "It stops here.", "它在这里停靠。",
               "What color is the train?", ["Red", "White", "Green"], "第一段用 red 描述火车。"),
        "A2": ("platform", "站台", "We waited on platform two.", "我们在二号站台等候。", "The train arrived at noon.",
               "列车在中午抵达。", "Which platform did we wait on?", ["Two", "Four", "Six"], "第一段写明 platform two。"),
        "B1": ("delay", "延误", "Heavy rain caused a delay.", "大雨造成延误。", "We called ahead to rearrange our visit.",
               "我们提前打电话调整了拜访安排。", "What caused the delay?", ["Heavy rain", "A power cut", "A broken signal"],
               "第一段说明延误的原因是大雨。"),
    }[turn.level]
    return dict(source="MOCK", model=PROMPTS["model"], prompt_version=PROMPTS["prompt_version"],
                status="draft", level=turn.level,
                words=[dict(headword=word, meaningCn=gloss, example=dict(en=phrase, cn=cn))],
                reading=dict(title=turn.text, blocks=[dict(text=phrase, translation=cn), dict(text=detail, translation=tail)]),
                questions=[dict(stem=question, options=choices, answerIndex=0, explanation=clue, evidenceBlockId="block-1")])


class FixtureProvider:
    async def respond(self, turn: Turn, number: int, request: Generation) -> dict:
        if not request:
            raise Unavailable
        await asyncio.sleep(0.03)
        return {
            "tutor": lambda: tutor(turn, number),
            "grammar": lambda: grammar(turn.text),
            "essay": lambda: essay(turn.text),
            "sentence": lambda: sentence(turn.text),
            "review": lambda: review(turn),
            "roleplay": lambda: roleplay(turn, number),
            "content": lambda: content(turn),
        }[turn.task]()
