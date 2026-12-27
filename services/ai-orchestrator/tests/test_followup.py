"""High-confidence missing-subject checks, including nominal and quoted exceptions."""
import pytest

from local_lab.followup import missing_subject


@pytest.mark.parametrize("question", [
    "Why must not mean the opposite of must?",
    "Why should not bring the bag?",
    "Where can get a ticket?",
    "How does explain the delay?",
    "When must leave?",
    "How often should wash your hands?",
    "Why can’t tell me the time?",
    "Where did put my glasses?",
    "Should always wear a helmet?",
    "Does need to leave?",
    "Could take this home?",
    "How soon will arrive here?",
])
def test_inverted_question_requires_a_subject(question):
    assert missing_subject(question)


@pytest.mark.parametrize("question", [
    "Who must not enter the room?",
    "What must not happen next?",
    "Which students must arrive early?",
    "Whose ticket will work here?",
    "How many students may leave early?",
    "Why must we not touch the artwork?",
    "Why must not every child be given a prize?",
    "Would not an extra seat help?",
    "Why does ‘must not’ express a restriction?",
    'When does "work" mean a piece of art?',
    "How should «need not» be translated?",
    "Why must May arrive before noon?",
    "When does Will take the bus?",
    "Why can Reading be confusing on this map?",
    "Why must not wearing a helmet be reported?",
    "How does writing help with revision?",
    "Where can someone buy a ticket?",
    "Why does it mean something different here?",
    "How does work affect sleep?",
    "Why does work at night pay more?",
    "How could work that matters continue?",
    "When can travel to Paris resume?",
    "How did work on the canal progress?",
    "Why should practice start early?",
    "When can play begin?",
    "Why is speaking optional?",
    "What must every student bring to the art class?",
    "If you are late, what should you do?",
    "How should the sign be read?",
    "Can a student borrow this?",
    "Must all visitors bring tickets?",
])
def test_valid_subjects_and_ambiguous_uses_are_retained(question):
    assert not missing_subject(question)
