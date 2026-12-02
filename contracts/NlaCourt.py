# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

"""NlaCourt — GenLayer AI jury for Arkhai Natural Language Agreements.

A buyer locks funds in an Alkahest NLA escrow on Base Sepolia with a
natural-language demand; a seller submits a text fulfillment. The relayer
(a trusted Manual Demo Relay account) opens a case here with the demand and
the fulfillment, and this contract's validators judge the delivery against a
tight rubric and store a verdict: release | refund | partial, plus a
0-100 score and reasoning.

Rubric (binary-leaning, anchored on deterministic measurements so the jury
is stable across runs):
  - >= 300 words in the delivery            -> 40 pts (200-299 -> 20, else 0)
  - >= 3 cited sources (numbered citations) -> 30 pts (1-2 -> 15, else 0)
  - on-topic vs the demand (LLM judgment)   -> 20 pts
  - written in English (LLM judgment)       -> 10 pts
Verdict: score >= 90 -> release; 60-89 -> partial; < 60 -> refund.

Word and source counts are measured by code, never by the LLM, and fed to
the LLM as ground truth. The LLM only answers the two subjective questions
(on-topic, English). Validators rerun the same judgment and must agree on
the verdict exactly and on the score within +/-10.

Deadline: the contract has no on-chain clock, so timeliness is attested by
the relayer — it only opens a case for a delivery received by the deadline
stated in the demand. The deadline is passed to the LLM as context.
"""

import re
from dataclasses import dataclass

from genlayer import *

ERROR_EXPECTED = "[EXPECTED]"
ERROR_EXTERNAL = "[EXTERNAL]"
ERROR_TRANSIENT = "[TRANSIENT]"
ERROR_LLM = "[LLM_ERROR]"

MIN_WORDS = 300
PARTIAL_WORDS = 200
MIN_SOURCES = 3
RELEASE_SCORE = 90
PARTIAL_SCORE = 60
SCORE_TOLERANCE = 10


def _handle_leader_error(leaders_res, leader_fn) -> bool:
    """Canonical validator-side error comparison (GenLayer write-contract skill)."""
    leader_msg = leaders_res.message if hasattr(leaders_res, "message") else ""
    try:
        leader_fn()
        return False  # Leader errored, validator succeeded — disagree
    except gl.vm.UserError as e:
        validator_msg = e.message if hasattr(e, "message") else str(e)
        # Deterministic errors: must match exactly
        if validator_msg.startswith(ERROR_EXPECTED) or validator_msg.startswith(
            ERROR_EXTERNAL
        ):
            return validator_msg == leader_msg
        # Transient: agree if both hit transient failure
        if validator_msg.startswith(ERROR_TRANSIENT) and leader_msg.startswith(
            ERROR_TRANSIENT
        ):
            return True
        # LLM or unknown: disagree — forces consensus retry
        return False
    except Exception:
        return False


def _as_bool(value) -> bool:
    """Coerce an LLM boolean (True/False, "true"/"false", 1/0) or fail loudly."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in ("true", "yes", "1"):
            return True
        if lowered in ("false", "no", "0"):
            return False
    raise gl.vm.UserError(f"{ERROR_LLM} Non-boolean LLM value: {value!r}")


@allow_storage
@dataclass
class Case:
    demand: str
    fulfillment: str
    deadline: str
    status: str  # "open" | "adjudicated"
    verdict: str  # "" until adjudicated, then "release" | "refund" | "partial"
    score: u256  # 0-100, 0 until adjudicated
    reasoning: str


class NlaCourt(gl.Contract):
    relayer: Address
    cases: TreeMap[str, Case]

    def __init__(self):
        # The deployer is the relayer (Manual Demo Relay). Only this account
        # may open cases; anyone may read verdicts.
        self.relayer = gl.message.sender_address

    @gl.public.write
    def open_case(
        self, escrow_uid: str, demand: str, fulfillment: str, deadline: str
    ) -> None:
        if gl.message.sender_address != self.relayer:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Only the relayer may open cases"
            )
        if not escrow_uid or not demand or not fulfillment:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} escrow_uid, demand and fulfillment must be non-empty"
            )
        if escrow_uid in self.cases:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Case already exists for escrow UID {escrow_uid}"
            )
        self.cases[escrow_uid] = Case(
            demand=demand,
            fulfillment=fulfillment,
            deadline=deadline,
            status="open",
            verdict="",
            score=0,
            reasoning="",
        )

    def _judge(self, demand: str, fulfillment: str, deadline: str) -> dict:
        """Run the rubric judgment under the equivalence principle.

        Deterministic measurements (word count, source count) are computed
        by code; the LLM answers only the two subjective questions.
        Validators rerun the same function and must agree on the verdict
        exactly and on the score within +/-10.
        """

        def leader_fn():
            word_count = len(fulfillment.split())
            # Numbered citations like "(1) Eisenstein, ..." — a bare year
            # such as "(1440)" is not followed by a capitalised author name.
            source_count = len(re.findall(r"\(\d+\)\s+[A-Z]", fulfillment))

            task = f"""You are a judge in an escrow dispute. A buyer demanded a delivery; a seller delivered text. Decide whether the delivery satisfies the demand.

DEMAND:
{demand}

DELIVERY:
{fulfillment}

DEADLINE STATED IN THE DEMAND: {deadline}
(The relayer only opens a case for a delivery received by the deadline, so treat the deadline as met.)

GROUND TRUTH — measured by code, do NOT re-count or override:
- Word count of the delivery: {word_count} (demand requires at least 300 words)
- Cited sources found in the delivery: {source_count} (demand requires at least 3, counted as numbered citations like "(1) Author, Title, Year")

YOUR JUDGMENT — answer ONLY these two questions:
- on_topic: does the delivery address the topic in the demand? true or false.
- english: is the delivery written in English? true or false.

Respond in JSON only: {{"on_topic": true/false, "english": true/false, "reasoning": "<one or two sentences explaining the judgment>"}}"""

            try:
                analysis = gl.nondet.exec_prompt(task, response_format="json")
            except Exception as e:
                raise gl.vm.UserError(f"{ERROR_LLM} LLM call failed: {e}")

            if not isinstance(analysis, dict):
                raise gl.vm.UserError(
                    f"{ERROR_LLM} LLM returned non-dict: {type(analysis)}"
                )
            if "on_topic" not in analysis or "english" not in analysis:
                raise gl.vm.UserError(
                    f"{ERROR_LLM} LLM response missing on_topic/english. Keys: {list(analysis.keys())}"
                )

            on_topic = _as_bool(analysis.get("on_topic"))
            english = _as_bool(analysis.get("english"))
            reasoning = str(analysis.get("reasoning", "") or "")

            score = 0
            if word_count >= MIN_WORDS:
                score += 40
            elif word_count >= PARTIAL_WORDS:
                score += 20
            if source_count >= MIN_SOURCES:
                score += 30
            elif source_count >= 1:
                score += 15
            if on_topic:
                score += 20
            if english:
                score += 10

            if score >= RELEASE_SCORE:
                verdict = "release"
            elif score >= PARTIAL_SCORE:
                verdict = "partial"
            else:
                verdict = "refund"

            return {
                "verdict": verdict,
                "score": score,
                "reasoning": reasoning,
                "word_count": word_count,
                "source_count": source_count,
            }

        def validator_fn(leaders_res: gl.vm.Result) -> bool:
            if not isinstance(leaders_res, gl.vm.Return):
                return _handle_leader_error(leaders_res, leader_fn)
            validator_result = leader_fn()
            leader = leaders_res.calldata
            if leader["verdict"] != validator_result["verdict"]:
                return False
            if abs(int(leader["score"]) - int(validator_result["score"])) > SCORE_TOLERANCE:
                return False
            return True

        return gl.vm.run_nondet_unsafe(leader_fn, validator_fn)

    @gl.public.write
    def adjudicate(self, escrow_uid: str) -> None:
        if escrow_uid not in self.cases:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Unknown escrow UID: {escrow_uid}"
            )
        case = self.cases[escrow_uid]
        result = self._judge(case.demand, case.fulfillment, case.deadline)
        case.status = "adjudicated"
        case.verdict = result["verdict"]
        case.score = result["score"]
        case.reasoning = result["reasoning"]

    @gl.public.view
    def get_verdict(self, escrow_uid: str) -> dict:
        if escrow_uid not in self.cases:
            raise gl.vm.UserError(
                f"{ERROR_EXPECTED} Unknown escrow UID: {escrow_uid}"
            )
        case = self.cases[escrow_uid]
        return {
            "escrow_uid": escrow_uid,
            "demand": case.demand,
            "fulfillment": case.fulfillment,
            "deadline": case.deadline,
            "status": case.status,
            "verdict": case.verdict,
            "score": case.score,
            "reasoning": case.reasoning,
        }
