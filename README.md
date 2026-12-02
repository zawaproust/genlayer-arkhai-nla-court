# NLA Court — a GenLayer jury for Arkhai Natural Language Agreements

**Two agents make a deal. Who decides if the work was actually done?**

NLA Court wires [Arkhai/Alkahest](https://www.arkhai.io/docs/alkahest) **Natural Language Agreements** (NLA) to a [GenLayer](https://genlayer.com) **AI jury**. A buyer locks payment in an NLA escrow with a plain-language demand; a seller delivers; GenLayer's decentralized jury reads the demand and the delivery and rules **release / refund / partial** — and the verdict executes on-chain. No single AI oracle, no human judge.

Built for the **GenLayer Internet Court Partner Demo Lab** (mission 101): pick an Internet Court partner, build a small working integration where GenLayer is used *meaningfully*, ship a ≤45s demo video and a public repo. Arkhai was the unused partner: Kleros, x402 and LI.FI already had accepted entries; no one had done NLA.

## The demo case

> **Demand:** "Deliver a 300-word research summary on the history of the printing press, with at least 3 cited sources, in English, by December 10, 2026." — 100 tGEN locked in escrow.
>
> **Delivery:** 121 words, **no sources**. The GenLayer jury rules **refund, score 30/100** — and the buyer is refunded on Base Sepolia. A failing case proves the court actually judges; a happy path alone proves nothing.

The good delivery (306 words, 4 sources) rules **release, score 100/100**, and the seller collects.

## Architecture

```
Base Sepolia (chain 84532, free testnet ETH)
├── Mock ERC20 "tGEN" (base-sepolia/src/MockTGEN.sol, EIP-2612 permit)
├── NLA escrow (Alkahest): demand + 100 tGEN + oracle = relayer EOA
├── String obligation (Alkahest): seller's delivery text
└── TrustedOracleArbiter.arbitrate(decision)  ← relay submits GenLayer verdict

GenLayer StudioNet (chain 61999, gasless)
└── NlaCourt.py (intelligent contract, pinned runner)
    ├── open_case(escrow_uid, demand, fulfillment, deadline)
    ├── adjudicate() — prompt_comparative, tight rubric, {verdict, score, reasoning}
    └── get_verdict(escrow_uid) — view

Off-chain (Node.js)
├── relay.mjs — escrow → delivery → GenLayer verdict → arbitrate → settle
└── server.mjs + public/ — 4-button demo UI (localhost:3101) with live timeline
```

**Why the money stays honest:** escrowed value is testnet-only (mock ERC20, no value). GenLayer holds no funds — Alkahest already does; GenLayer's job is purely the verdict, the exact boundary the GenLayer skill prescribes.

**Trust assumption, stated plainly:** this demo uses a **Manual Demo Relay** — a trusted relayer carries the GenLayer verdict to Base Sepolia (the connector skill's blessed demo mode: *"Use the simplest mode that honestly matches the demo."*). It is **not** trustless end-to-end. The production path is the GenLayer Studio Bridge Boilerplate (LayerZero); owner emergency reclaim + escrow expiry are the fail-safes. The relay, the verdict, and every transaction are public and verifiable — the trust is in the relay step only, and it is disclosed here, in the video, and in the submission.

## Proven on-chain (Dec 2, 2026)

| Run | Verdict | Settle | Proof |
|---|---|---|---|
| Failing delivery #1 (121 words, 0 sources) | **refund, 30** | buyer `reclaimExpired` | buyer 999,900 → 999,900 tGEN ✓ |
| Failing delivery #2 (same) | **refund, 30** | buyer `reclaimExpired` | buyer 999,900 → 999,900 tGEN ✓ |
| Good delivery (306 words, 4 sources) | **release, 100** | seller `collectEscrow` | seller 0 → 100 tGEN ✓ |
| Good delivery, UI-driven | **release, 100** | seller collects | seller 100 → 200 tGEN ✓ |

Deployed addresses: NlaCourt `0x02Cb489192051D0697411690D96a4684613e1E68` ([deploy tx](https://explorer-studio.genlayer.com/tx/0xa8a3e768048ebaf68a5077f39b0e1f64c128d0e3816eff6aab64217c0241882b)) · MockTGEN v2 `0x7e3bAFfb3c4a072ad793Ebd34e41F715AfC117f7`. Full tx hashes + timings: [`docs/DRYRUN.md`](docs/DRYRUN.md). Contract tests (5 passed, full consensus): [`docs/PHASE1-REPORT.md`](docs/PHASE1-REPORT.md).

Key finding, proven on-chain: **`collectEscrow` is release-only** — it reverts `InvalidFulfillment` on a `false` arbitration. The protocol-native refund is **`reclaimExpired()`**, which requires a **non-zero escrow expiration** (the `nla` CLI's `0n` default locks refunded funds forever — we lost 100 tGEN learning that). The relay creates escrows with a 600 s TTL; the refund branch waits out the remainder, then the buyer reclaims.

## Reproduce it (5 commands)

Prerequisites: Node 20+, Python 3.12+, Foundry (`cast`/`forge`), `genlayer` CLI 0.40.3 (`npm install -g genlayer`), a Python venv with `genlayer-py==0.19.2` + `genlayer-test==0.30.2`. Everything is free/testnet; no mainnet funds anywhere.

```bash
git clone https://github.com/zawaproust/genlayer-arkhai-nla-court.git && cd genlayer-arkhai-nla-court
npm install
python3 -m venv .venv && .venv/bin/pip install genlayer-py==0.19.2 genlayer-test==0.30.2
npm run gen-keys            # 3 throwaway wallets -> ./keys/*.key (0600, gitignored)
# Fund all three from the Base Sepolia faucet, then deploy the token + mint:
forge create --rpc-url https://sepolia.base.org --private-key $(cat keys/buyer.key) \
  base-sepolia/src/MockTGEN.sol:MockTGEN
# ^ constructor mints 1,000,000 tGEN to the deployer (buyer). Set TGEN_TOKEN to the new address.
TGEN_TOKEN=0x... GENLAYER_PY=.venv/bin/python npm run demo:bad    # ~10 min (escrow-expiry wait)
TGEN_TOKEN=0x... GENLAYER_PY=.venv/bin/python npm run demo:good   # ~90 s
```

Or drive it from the UI: `GENLAYER_PY=.venv/bin/python npm start` → http://127.0.0.1:3101 — 4 step buttons (Create escrow → Submit delivery → Ask GenLayer → Release/Refund) + Run full demo, live timeline with Basescan + Studio explorer links.

GenLayer side: create a Studio account with the `genlayer` CLI (it stores a keystore; StudioNet is gasless), deploy once with `genlayer deploy --contract contracts/NlaCourt.py`, then point `GENLAYER_KEYSTORE` / `GENLAYER_PW_FILE` at it — or reuse the deployed contract above (its relayer is the deployer's account; `adjudicate` and `get_verdict` are open to anyone). See [`SKILL.md`](SKILL.md) for the agent-runnable version of this loop.

## Gotchas (learned the hard way)

1. **CLI `--args` parses `0x…` as hex integers, not strings.** `genlayer write … open_case --args 0xb01d…` delivers the UID as an int → GenVM `AttributeError`. The relay uses genlayer-py (`gl.py`) so UIDs stay real strings.
2. **gltest sends zero fees by default → `FeesDistributionMissing` on StudioNet.** Estimate once per session via `estimate_transaction_fees()` and pass fees to every deploy/transact (see `tests/integration/test_nla_court.py`).
3. **FINALIZED is slow (~30 min); ACCEPTED + a confirming `get_verdict` read is sufficient proof.**
4. **Never use `nla escrow:fulfill`.** Its commit-reveal path needs a 0.005 ETH bond; the relay uses the direct string-obligation path.
5. **`arbitrate()` takes the INNER demand data**, not the full demand bytes — decode with `decodeAbiParameters`.

## Demo video

📹 *45-second demo video — link added after the final cut* (narration + storyboard in the repo's docs; the video shows the live UI loop, the Studio verdict card, and the Basescan refund tx).

## License

MIT — see [LICENSE](LICENSE).
