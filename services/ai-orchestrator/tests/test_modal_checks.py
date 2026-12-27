"""Minimal pairs for explanatory assertions. No model output is used as a reference answer."""
import pytest

from local_lab.modal_checks import modal_issue


@pytest.mark.parametrize("line", [
    "must 表示必须做某事，语气比 have to 更强，常用来表达规则或义务。在 A2 水平，must 后面直接加动词原形，否定形式 must not 表示禁止或不必。本课用 must 和 must not 来描述公共空间的规则，比如教室或工作室里的规定。",
    "Must not 的意思是可以提前退场。",
    "mustn't = 不必。",
    "Must not 不是禁止，而是允许。",
    "You must not do this means it's optional.",
    "May 意为不允许。",
    "Need not 是禁止的意思。",
    "You mustn’t enter means you are allowed to enter.",
    "Visitors must not cross the line means they do not have to cross it.",
    "Must not leave the hall means permission to leave.",
    "Needn't 表示禁止。",
    "You do not need to sign means you are required to sign.",
    "don't have to 等于不准。",
    "May 表示不得。",
    "Being allowed to 指的是禁止。",
    "Must 表示不需要。",
    "You must wear a helmet means it is optional.",
    "You mustn't park here 表示你可以在此停车。",
    "It's false that the color is blue. Must not means optional.",
    "Not permitted to means optional.",
    "You must not leave 表示不许离开或者无需离开。",
])
def test_conflicting_direct_gloss(line):
    assert modal_issue(line) == "modal_contradiction"


@pytest.mark.parametrize("line", [
    "这里 must not 表示禁止，而不是不必。",
    "must not 并不表示你可以离开。",
    "must not 不是不必，而是表示禁止。",
    "You mustn't leave means you are not allowed to leave, not that you don't have to leave.",
    "Need not does not mean forbidden, but rather unnecessary.",
    "不是每种语言都有情态动词。Must not 表示禁止。",
    "must not 不能理解为可以离开。",
    "不要把 must not 理解为无需。",
    "把 must not 理解为不必是错误的。",
    "Mustn't does not mean optional.",
    "Must not means forbidden, not unnecessary.",
    "Must not leave means you must stay.",
    "“Must not leave”表示禁止离开，不是允许离开。",
    "must not 表示必须留下。",
    "You don't have to stay means you may leave.",
    "need not 不表示不准，而是说无须做。",
    "Must I leave now? — No, you don't have to.",
    "Does must not mean that leaving is optional?",
    "It is wrong to say that must is stronger than have to in every sentence.",
    "在这个语境中，must 比 have to 语气更强。",
    "Must 在一些情况下比 have to 更重。",
    "Must need not be stronger than have to.",
    "The poster says visitors must wait outside.",
    "The rules say you must not eat or drink here.",
    "It is not true that must not means optional.",
    "The expression does not mean you are forbidden to help.",
])
def test_corrections_and_context_do_not_inherit_negated_target(line):
    assert modal_issue(line) is None


@pytest.mark.parametrize("line", [
    "must 表示必要，语气比 have to 更强。",
    "Must is always stronger than have to.",
    "Have to is weaker than must.",
])
def test_unsupported_blanket_comparisons(line):
    assert modal_issue(line) == "modal_comparison"
