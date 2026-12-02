# NLA Court — agent skill

Run the full Arkhai NLA + GenLayer jury loop end to end. Testnet only, free only.

## Goal

Prove a GenLayer AI jury can judge an Arkhai/Alkahest Natural Language Agreement:
escrow → delivery → verdict (`release` / `refund` / `partial`) → on-chain settlement.

## Prerequisites

- Node 20+, Python 3.12+, Foundry (`cast`, `forge`), `genlayer` CLI 0.40.3.
- Python venv with `genlayer-py==0.19.2` and `genlayer-test==0.30.2`.
- Base Sepolia ETH (public faucet) for three throwaway wallets.

## Setup

1. `npm install`
2. `python3 -m venv .venv && .venv/bin/pip install genlayer-py==0.19.2 genlayer-test==0.30.2`
3. `npm run gen-keys` — writes `keys/{buyer,relayer,seller}.key` (0600). **Never commit `keys/`.**
4. Fund all three wallets from the Base Sepolia faucet.
5. Deploy the mock token (constructor mints 1,000,000 tGEN to the deployer):
   `forge create --rpc-url https://sepolia.base.org --private-key $(cat keys/buyer.key) base-sepolia/src/MockTGEN.sol:MockTGEN`
6. Export `TGEN_TOKEN=<deployed address>` and `GENLAYER_PY=.venv/bin/python`.
7. GenLayer: create a Studio account with the `genlayer` CLI, deploy once
   (`genlayer deploy --contract contracts/NlaCourt.py`), and export
   `GENLAYER_KEYSTORE` / `GENLAYER_PW_FILE`. Or reuse the deployed contract
   `0x02Cb489192051D0697411690D96a4684613e1E68` on StudioNet (chain 61999) —
   `adjudicate` and `get_verdict` are open; only `open_case` needs the relayer.

## Run the loop

- Failing-delivery case (121 words, 0 sources → expect `refund`, score ~30):
  `npm run demo:bad` — takes ~10 min, mostly the 600 s escrow-expiry wait before the buyer reclaims.
- Good-delivery case (306 words, 4 sources → expect `release`, score ~100):
  `npm run demo:good` — ~90 s.
- Step by step: `node relay.mjs step <create|deliver|judge|enforce|settle>`
- Balances: `node relay.mjs balances`
- UI: `npm start` → http://127.0.0.1:3101 (4 buttons + Run full demo, live timeline).

## Verify success

- Each run writes a JSON snapshot to `runs/` with `verified: true` and the
  balance proof (buyer refunded to pre-escrow tGEN on `refund`; seller +100
  tGEN on `release`). Check the tx hashes on
  https://sepolia.basescan.org and https://explorer-studio.genlayer.com.

## Contract tests

`gltest tests/integration/ -v -s --network studionet` — 5 tests, full consensus
(happy path release, fail path refund ×3 for stability, missing-case error).

## Hard rules

- **Testnet only. Never use real funds, never touch a user's main wallet.**
- **Never use `nla escrow:fulfill`** — commit-reveal needs a 0.005 ETH bond;
  the relay uses the direct string-obligation path.
- Escrows MUST be created with a non-zero expiration (600 s): the only
  protocol-native refund is `reclaimExpired()`, which reverts on
  `expirationTime == 0`. `collectEscrow` is release-only.
- Pass escrow UIDs as real strings (genlayer-py via `gl.py`) — the genlayer
  CLI `--args` parses `0x…` as hex integers and `open_case` fails.
- Estimate StudioNet fees per session (`estimate_transaction_fees()`) — gltest
  sends zero fees by default and deploys revert `FeesDistributionMissing`.
- Record verdicts at ACCEPTED + a confirming `get_verdict` read; FINALIZED
  takes ~30 min and is not needed for the demo.
