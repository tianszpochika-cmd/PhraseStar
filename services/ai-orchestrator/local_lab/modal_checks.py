"""Conservative checks of explicit English modal glosses, not a general semantic grader."""
import re
import unicodedata

_SOURCE = re.compile(
    r"(?<![a-z])(?:"
    r"(?P<optional>(?:do|does|did) not (?:have|need) to|need not|not required to|not obliged to)|"
    r"(?P<ban>must not|not allowed to|not permitted to|forbidden to)|"
    r"(?P<duty>must|have to|has to|be required to)|"
    r"(?P<permit>allowed to|permitted to|have permission to|may|can))(?![a-z])")
_LINK = re.compile(
    r"(?:的意思是|意味着|表示|意为|意思是|含义是|含义为|翻译为|译成|译作|理解为|指的是|等于|表达的是|代表|就是|是|即|=|"
    r"(?<![a-z])(?:means?|expresses?|is equivalent to|translates to|can be translated as)(?![a-z]))")
_CORRECTION = re.compile(
    r"(?:不要把|不要将|不可把|别把|不能把|误以为|有人误解|常见错误|是误解|是错的|是错误的|是错误理解|"
    r"(?:not true|false|incorrect|a mistake) (?:to say )?that|误把|切勿把|误译|"
    r"do not (?:assume|think|mistake|translate)|wrong to (?:say|think)|incorrect to (?:say|think)|"
    r"(?:is|would be) (?:wrong|incorrect|a mistake))")
_DENIED = re.compile(
    r"(?:并非|而非|未必|不是|从不|并不|不等于|不能|不应|不可以|并未|不|并非要|"
    r"\b(?:not|never|does not|do not|cannot|rather than|instead of))\s*$")
_QUALIFIED = re.compile(
    r"(?:有时|在.{0,14}(?:语境|场景|条件下|情况下|句中|句话中)|这里|可能|不一定|不总是|未必|并非|不是|"
    r"视情况|通常|一般来说|常常|may|might|can|sometimes|often|in this|in some|not always|need not)")
_RANK = re.compile(
    r"(?<![a-z])(?:must|have to|has to)(?![a-z]).{0,32}?(?:"
    r"比\s*(?:must|have to|has to)(?:的)?(?:语气|语义)?\s*(?:更|要|还|有|强得|弱得)*(?:强|弱|重|轻)|"
    r"(?:stronger|weaker|more forceful|less forceful)\s+than\s+(?:must|have to|has to)(?![a-z]))")
_GLOSSES = {
    "ban": re.compile(r"(?:禁止|不允许|不准|不许|不可(?:以)?|不得|不能|严禁|不被允许|"
                      r"(?:are |is |am )?(?:forbidden|prohibited|not allowed|not permitted)\b|"
                      r"must not\b|cannot\b|a prohibition\b)"),
    "optional": re.compile(r"(?:不(?:需要|用|必|强制)|无(?:须|需)|没(?:有)?(?:必要|义务)|可以不|"
                           r"(?:do |does |is |are )?not (?:required|necessary|obliged|have to|need to)\b|"
                           r"(?:is )?(?:optional|unnecessary)\b|(?:there is )?no (?:need|obligation)\b|need not\b)"),
    "permit": re.compile(r"(?:准许|被?允许|可以|获准|许可|有权|"
                         r"(?:are |is |am )?(?:allowed|permitted)\b|(?:have )?permission\b|can\b|may\b)"),
    "duty": re.compile(r"(?:必须|有义务|一定要|强制要求|(?:are |is )?required to\b|must\b|have to\b)"),
}
_CONFLICTS = {
    # An obligation to do the opposite can express a prohibition. Do not reject
    # paraphrases involving antonyms merely because they contain 必须.
    "ban": {"optional", "permit"},
    "optional": {"ban", "duty"},
    "permit": {"ban"},
    "duty": {"optional"},
}


def _normalize(text: str) -> str:
    value = unicodedata.normalize("NFKC", text).lower().replace("’", "'")
    for contraction, expanded in (("it's", "it is"), ("mustn't", "must not"), ("needn't", "need not"), ("don't", "do not"),
                                  ("doesn't", "does not"), ("didn't", "did not"), ("can't", "cannot")):
        value = value.replace(contraction, expanded)
    return re.sub(r"[^\S\n]+", " ", re.sub(r"""[*'"“”‘’«»「」]""", "", value)).strip()


def _definitions(clause: str):
    for source in _SOURCE.finditer(clause):
        tail = clause[source.end():]
        link = _LINK.search(tail)
        if not link or link.start() > 48:
            continue
        between = tail[:link.start()]
        if _SOURCE.search(between) or "," in between:
            continue
        asserted = tail[link.end():].strip(" :")
        if _DENIED.search(between):
            clarification = re.split(r"而是(?:表示|说)?|\bbut (?:rather|means)\b", asserted, maxsplit=1)
            if len(clarification) != 2:
                continue
            asserted = clarification[1].strip()
        # Only direct definitions and enumerated alternatives share this source.
        # A contrast, a correction, or a new clause must not inherit its polarity.
        asserted = re.split(r",|而不是|并非|而非|而是|不是|不等于|\brather than\b|\binstead of\b|\bbut\b",
                            asserted, maxsplit=1)[0]
        for item in re.split(r"或(?:者)?|以及|、|/|(?:也|还)(?:表示|意为)|\b(?:or|and)\b", asserted):
            phrase = re.sub(r"^(?:that )?(?:(?:the action|you|we|they|it|he|she|i) )?(?:你们|他们|我们|你|他|她|我)?", "",
                            item.strip())
            value = next((name for name, rule in _GLOSSES.items() if rule.match(phrase)), None)
            if value:
                yield source.lastgroup, value


def modal_issue(text: str) -> str | None:
    """Return a fixed category only. Never modify the response or score a user."""
    unsupported_rank = False
    for sentence in re.findall(r"[^。.!?;\n]+[。.!?;]?", _normalize(text)):
        if sentence.endswith("?") or _CORRECTION.search(sentence):
            continue
        if any(value in _CONFLICTS[modal] for modal, value in _definitions(sentence)):
            return "modal_contradiction"
        if _RANK.search(sentence) and not _QUALIFIED.search(sentence):
            unsupported_rank = True
    return "modal_comparison" if unsupported_rank else None
