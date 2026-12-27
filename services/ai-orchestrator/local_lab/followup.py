"""Detect a narrow class of missing subjects in English practice questions."""
import re
import unicodedata

# Do not analyze who/what/which/whose. Their noun phrase can itself be the subject.
# Skip forms of be as well: an -ing clause or an adjective can have multiple analyses.
_INVERTED = re.compile(
    r"^(?:(?:why|where|when|how(?: (?:often|soon|long|quickly|far|early|late))?)\s+)?"
    r"(?:can|cannot|could|should|must|may|might|shall|will|would|do|does|did|"
    r"can't|couldn't|shouldn't|mustn't|wouldn't|won't|don't|doesn't|didn't)\s+"
    r"(?:(?:not|never|ever|usually|always|really|still|already|sometimes|also|often)\s+)*",
    re.IGNORECASE,
)

# The first token after inversion and any negation must introduce a subject. Only
# flag a known bare predicate followed by its object, infinitive or another clear
# complement. Unknown words and ambiguous noun phrases pass through for review.
_PREDICATES = frozenset("""
    accept add agree allow answer arrive ask attend avoid be become begin book bring buy call carry
    change check choose come complete continue cook correct cross describe discuss do drink drive
    eat end enter explain express feel fill find finish fix follow forget get give go have hear
    help hold include keep know learn leave let like listen look make mean meet need open order
    pay pick place plan practice prepare put read receive remember repeat reply require return
    resume run say see send share show sign speak start stay stop study take talk teach tell think
    translate travel try understand use visit wait walk want wash watch wear work write
""".split())
_OBJECT = frozenset("""
    a an the this that these those my our your his her their its me him them us something
    anything everything nothing whether why how when where which what who whose
""".split())
_COMPLEMENT = frozenset("""
    to from into on at in with for about by before after until without here there outside inside
    early late now today tomorrow again first next immediately carefully slowly together
""".split())
_NOMINAL = frozenset("""
    answer book call change drink end help leave pay play practice plan return run show start
    stay stop study talk travel wait walk work
""".split())


def missing_subject(question: str) -> bool:
    text = unicodedata.normalize("NFKC", question).strip().replace("’", "'")
    head = _INVERTED.match(text)
    if not head or not text.endswith("?"):
        return False
    tail = text[head.end():-1].strip()
    # Names, quoted words as terms, gerunds and explicit pronouns are never
    # classified solely because they resemble a common verb.
    if not tail or not tail[0].islower():
        return False
    words = tail.split()
    if words[0] not in _PREDICATES:
        return False
    if len(words) == 1:
        return True
    second = words[1].lower()
    if second == "to" and len(words) == 3 and words[2].lower() in _PREDICATES:
        return True
    if (words[0] in _NOMINAL and len(words) > 2
            and (second in _COMPLEMENT or second in {"that", "who", "whose", "which"})):
        return False
    if second in _OBJECT:
        return True
    if second not in _COMPLEMENT:
        return False
    # Preserve subjects such as "work at night" followed by their own verb.
    return not any(token.lower() in _PREDICATES for token in words[2:])
