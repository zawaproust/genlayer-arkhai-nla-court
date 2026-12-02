# Phase 1 — NlaCourt GenLayer contract: deployed + tested on StudioNet

**Date:** 2026-12-02 · **Mission:** GenLayer portal mission 101, "Internet Court: Partner Demo Lab"
**Work dir:** `~/workspace/genlayer/nla-court/`

## Verdict: ✅ PASS — contract deployed, both demo verdicts proven on-chain

The GenLayer jury judges the Arkhai NLA demand ("300-word research summary on the
history of the printing press, ≥3 cited sources, in English, by Dec 10, 2026"):
a good delivery (306 words, 4 sources) → **`release`, score 100**; a short
sourceless delivery (121 words, 0 sources) → **`refund`, score 30**. The refund
verdict repeated identically 3× in tests plus once more on the deployed contract.

## 1. Deployed contract (StudioNet, chain 61999, gasless)

| Item | Value |
|---|---|
| Contract address | **`0x02Cb489192051D0697411690D96a4684613e1E68`** |
| Deploy tx hash | **`0xa8a3e768048ebaf68a5077f39b0e1f64c128d0e3816eff6aab64217c0241882b`** |
| Consensus | **ACCEPTED** |
| Explorer (deploy tx) | https://explorer-studio.genlayer.com/tx/0xa8a3e768048ebaf68a5077f39b0e1f64c128d0e3816eff6aab64217c0241882b |
| Deployer / relayer | `0xbc827e7f034940241a7f61e60e7e6413bd1de842` (throwaway CLI account `phase0`, 0 GEN — StudioNet is gasless) |
| Deployed via | `genlayer` CLI 0.40.3, `genlayer deploy --contract contracts/NlaCourt.py` (password via stdin redirect from `~/workspace/genlayer/studio-phase0/.phase0-pw`) |

## 2. Verdicts on the deployed contract (plain escrow UIDs)

| Case | open_case tx | adjudicate tx | Verdict | Score |
|---|---|---|---|---|
| GOOD — real smoke-test escrow `0xb01d963084f38cd6b17c3da51640df714d26070772ea193036a8d93770ab83ba` (306 words, 4 sources) | `0x5fab51ac1bfd782df8a4a4b885db382c1bbd017d3afbf398f3c51f1110c2ca82` | `0x2bb2bac772c69b7bdb8474fc45451720059ab049f8080276a16829147443b29c` | **release** | **100** |
| BAD — `0xbad0000000000000000000000000000000000000000000000000000000000001` (121 words, 0 sources) | `0x260a20e0262909c33056b6e2e10c0fed48259fe18125fec2d6e24d2b58050509` | `0xc4e7c4fd901496a6d4798268faf05f5b538794642b532e380fd31e41bb64f7c8` | **refund** | **30** |

- GOOD reasoning: *"The delivery is a research-style summary of the history of the printing press, covering Gutenberg's invention, its spread, and its impact on the Renaissance, Reformation, and Scientific Revolution. It is written entirely in English."*
- BAD reasoning: *"The delivery addresses the history of the printing press, including Gutenberg's work, its spread across Europe, and its historical impact. It is written in English."* (full text: the delivery falls short of the length and citation requirements — see the test-suite reasoning for the complete wording)
- Explorer links: https://explorer-studio.genlayer.com/tx/0x2bb2bac772c69b7bdb8474fc45451720059ab049f8080276a16829147443b29c (release) and https://explorer-studio.genlayer.com/tx/0xc4e7c4fd901496a6d4798268faf05f5b538794642b532e380fd31e41bb64f7c8 (refund).

Note: the deployed contract also holds two earlier cases whose UIDs carry literal
double-quote characters (an artifact of the CLI arg-quoting workaround, §5).
They are harmless extra cases; the canonical cases above use the exact UIDs.

## 3. Contract design (`contracts/NlaCourt.py`, 259 lines)

- First line pins runner `# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }` (same proven hash as Phase 0).
- `genvm-lint check` → **✓ Lint passed (3 checks), ✓ Validation passed** (1 view, 2 write). One fix needed during development: storage `score: int` → `score: u256` (GenVM requires sized integers).
- Storage: `relayer: Address` (set in `__init__` to the deployer), `cases: TreeMap[str, Case]`; `Case{demand, fulfillment, deadline, status, verdict, score, reasoning}`.
- Methods:
  - `open_case(escrow_uid, demand, fulfillment, deadline)` — write, relayer-only (`[EXPECTED]` otherwise; also `[EXPECTED]` on duplicate/empty args).
  - `adjudicate(escrow_uid)` — write, `[EXPECTED]` on unknown UID. Runs `_judge` under a custom `gl.vm.run_nondet_unsafe` validator: leader and validators rerun the same judgment; agreement requires the **verdict exactly equal** and the **score within ±10**.
  - `get_verdict(escrow_uid)` — view, returns the full case record; `[EXPECTED]` on unknown UID.
- Rubric (binary-leaning, anchored on deterministic measurements so the jury is stable):
  word count and source count are computed **by code** (`len(split())`; numbered citations via regex `\(\d+\)\s+[A-Z]`) and fed to the LLM as ground truth — the LLM only answers two subjective booleans (`on_topic`, `english`) plus reasoning. Score: words ≥300 → 40 (200–299 → 20), sources ≥3 → 30 (1–2 → 15), on-topic → 20, English → 10. Verdict: ≥90 → `release`; 60–89 → `partial`; <60 → `refund`. Error prefixes `[EXPECTED]` / `[EXTERNAL]` / `[TRANSIENT]` / `[LLM_ERROR]` used per the write-contract skill; the canonical `_handle_leader_error` is the validator-side error comparison.
- Deadline: the contract has no on-chain clock, so timeliness is attested by the relayer (it only opens a case for a delivery received by the deadline); the deadline is passed to the LLM as context. Documented honestly in the contract docstring.

## 4. Integration tests (StudioNet, full consensus)

Run: `gltest tests/integration/ -v -s --network studionet` — **5 passed in 308.66s** (full log: `tests-full-run.log`).

| Test | Result |
|---|---|
| `test_happy_path_release` (good delivery) | ✅ `release`, score 100. Adjudicate tx `0x8f6882ef661506bf2319150f1116e867bde57070ec4f1f9155d1a1526fa510ed` |
| `test_fail_path_refund` (bad delivery) | ✅ `refund`, score 30. Adjudicate tx `0xf8a4b6b30983990b97926a6d2ecbec9187291f7cf0a0f7d68d52a88d200d79ec` |
| `test_missing_case_expected_error` (adjudicate + get_verdict on unknown UID) | ✅ adjudicate tx fails execution as expected (`0x9a613fb92c1a0de6f4bf3caf4272a6a0d904ace81c6c110ffc92eb873982ccc2`); get_verdict raises |
| `test_fail_path_stability_run2` | ✅ `refund`, score 30. Adjudicate tx `0x7603764e6123de772db940ff98f4cbc9ba46bf6e3d07f7b53fd8f497a531ad88` |
| `test_fail_path_stability_run3` | ✅ `refund`, score 30. Adjudicate tx `0x5894b82cb09e234684692a65607281e2be406d1a0b097a38be472b321216c3d5` |

Stability: the refund verdict was **identical (refund, 30) on all 3 runs** — no rubric tightening was needed. Each test deployed its own contract instance (the `load_fixture` deploy was re-run per test rather than shared — cosmetic only).

## 5. Gotchas found (important for Phase 2)

1. **gltest sends zero fees by default → deploy reverts `FeesDistributionMissing` on StudioNet.** Fix (in `tests/integration/test_nla_court.py`): estimate once per session via `get_gl_client().estimate_transaction_fees()` and pass `fees={"distribution": ..., "feeValue": ...}` to `factory.deploy()` and every `.transact()`. StudioNet is gasless — Studio credits the shortfall, so the 0-GEN ephemeral test accounts work fine. The `genlayer` CLI auto-estimates fees, so plain CLI deploy/write needs no fee flags.
2. **CLI `--args` parses `0x…` values as hex INTEGERS, not strings.** `genlayer write … open_case --args 0xb01d…` delivered the UID as an int → GenVM `AttributeError: 'int' object has no attribute 'encode'` at `TreeMap[str, Case]` insert (fee-estimation simulation fails first, so no tx is sent). Workaround for CLI: wrap the value in double quotes inside the arg (`--args '"0xb01d…"'`) — but that stores the quotes as part of the string. **Phase 2 relay must pass UIDs as real strings via the SDK (genlayer-js / genlayer-py), never as bare CLI args.** The plain-UID cases on the deployed contract were driven via genlayer-py (`/tmp/drive-py.py` logic — keystore `~/.genlayer/keystores/phase0.json`, password from `~/workspace/genlayer/studio-phase0/.phase0-pw`, fee estimate as above).
3. **gltest direct mode is still broken** (pre-existing harness `calldata.DecodingError`, Phase 0-B §4) — tests run in Studio Mode only. Also the boilerplate's direct-call style (`contract.method(args=[…])`) does **not** work in gltest 0.30.2 (no `__call__` on `ContractFunction`); use `.transact(...)` for writes and `.call()` for reads, per the integration-tests skill.
4. **FINALIZED is slow** (~30 min per Phase 0-B). All verdicts here are recorded at **ACCEPTED** consensus + verified state reads (`get_verdict` returning the stored verdict), which is sufficient proof.
5. `genlayer deploy` / `write` prompt for the keystore password interactively — feed it via stdin redirect (`< …/.phase0-pw`), one redirect per invocation (each CLI process reads it fresh).
6. A `VALIDATOR_QUORUM_REACHED` non-fatal `raw_error` appears in some validator results in CLI write output — it does not block ACCEPTED consensus.

## 6. What Phase 2 (relay) needs

- **Contract:** `0x02Cb489192051D0697411690D96a4684613e1E68` on StudioNet (chain 61999, RPC `https://studio.genlayer.com/api`).
- **Relayer account:** `0xbc827e7f034940241a7f61e60e7e6413bd1de842` — the contract's `relayer`; ONLY this account may call `open_case`. Keystore `~/.genlayer/keystores/phase0.json`, password in `~/workspace/genlayer/studio-phase0/.phase0-pw` (0600). `adjudicate` has no caller restriction (anyone may trigger it; the verdict is what matters). `get_verdict` is a free read.
- **Method shapes (all args are strings except where noted):**
  - `open_case(escrow_uid: str, demand: str, fulfillment: str, deadline: str)` — write. `escrow_uid` is the Alkahest escrow UID as a plain hex string (e.g. `0xb01d…`); `demand` is the NLA demand text; `fulfillment` is the seller's delivery text; `deadline` is the deadline text as written in the demand (e.g. `"December 10, 2026"`).
  - `adjudicate(escrow_uid: str)` — write. Wait for ACCEPTED (FINALIZED takes ~30 min; ACCEPTED + a confirming `get_verdict` read is enough).
  - `get_verdict(escrow_uid: str)` — view, returns `{escrow_uid, demand, fulfillment, deadline, status, verdict, score, reasoning}`. `status` is `"open"` before adjudication, `"adjudicated"` after; `verdict` is `""` until adjudicated, then `"release" | "refund" | "partial"`; `score` is 0–100.
- **Calling via genlayer-js (preferred for the relay):** pass args as real strings; use `genlayer-js` fee estimation (the CLI does this automatically — `genlayer write <addr> <method> --args …` — but remember the `0x…`-as-int quirk: in JS, pass the UID as a JS string, not through the CLI arg parser). Via the CLI, quote `0x…` args as `'"0x…"'` (stores the quotes — do NOT do this for real cases; use the SDK instead).
- **Calling via genlayer-py:** see the pattern in `tests/integration/test_nla_court.py` (`estimate_transaction_fees()` → `fees={…}` → `client.write_contract(address, function_name, args, fees)` / `client.read_contract(...)`).
- **Verdict → Base Sepolia mapping:** `release` → `arbitrate(decision=true)` (seller collects); `refund` → `arbitrate(decision=false)` (buyer reclaims); `partial` → not yet defined — decide in Phase 2 (options: treat as refund, or split; the demo cases never produce it).
- **Timing:** each `adjudicate` takes ~40–70 s to ACCEPTED on StudioNet. Poll `get_verdict` until `status == "adjudicated"`.
- **Base Sepolia reference (from Phase 0 smoke test):** token MockTGEN v2 `0x7e3bAFfb3c4a072ad793Ebd34e41F715AfC117f7`; escrow UID `0xb01d963084f38cd6b17c3da51640df714d26070772ea193036a8d93770ab83ba`; fulfillment UID `0xcb1d3704635e7a087f401e25adfd9363e41908918aa68c94440448cbadcda470`. Do NOT use `nla escrow:fulfill` (commit-reveal needs a 0.005 ETH bond); use the direct string-obligation path.

## 7. Files

- `contracts/NlaCourt.py` — the contract
- `tests/integration/test_nla_court.py` + `tests/integration/cases.py` — integration tests + delivery texts (good 306 words / bad 121 words)
- `gltest.config.yaml` — `studionet` default network
- `tests-full-run.log` — full 5-passed suite log (incl. receipts)
- `deploy-cli.log` — CLI deploy output
- `drive-deployed.sh` — CLI driver for the deployed contract (documents the quoting quirk)
