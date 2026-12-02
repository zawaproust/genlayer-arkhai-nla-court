# NLA Court — Phase 2 dry runs

**Work dir:** `~/workspace/genlayer/nla-court/` · **Date:** 2026-12-02 (WIB)
**Contract:** NlaCourt `0x02Cb489192051D0697411690D96a4684613e1E68` (StudioNet 61999, gasless)
**Token:** MockTGEN v2 `0x7e3bAFfb3c4a072ad793Ebd34e41F715AfC117f7` (Base Sepolia)
**Demand (all runs):** "Deliver a 300-word research summary on the history of the printing press, with at least 3 cited sources, in English, by December 10, 2026." — 100 tGEN per escrow.
**Wallets:** buyer `0xF08F…17ad` · relayer/oracle `0xd1a6…68bC` · seller `0xA330…fD3D`
**UI:** `node server.mjs` → http://127.0.0.1:3101 (4 step buttons + Run full demo)

## Key finding — the refund path is NOT collectEscrow (proven on-chain)

`collectEscrow` can only **release**. `BaseEscrowObligation.collectEscrowRaw`
requires `IArbiter(arbiter).checkObligation(...) == true`, then pays the
**fulfillment recipient** (seller). A `false` arbitration makes the check
return false → `InvalidFulfillment` revert, for either caller (buyer and
seller both tried in the aborted attempt below).

The protocol-native refund is **`reclaimExpired()`**: after the escrow
attestation's `expirationTime`, the buyer reclaims and `_returnEscrow` pays
the escrow recipient (= buyer). That requires a **non-zero expiration** on
the escrow — `reclaimExpired` reverts `UnauthorizedCall` when
`expirationTime == 0` (the `nla` CLI's `0n` default).

**Relay rule (implemented in `relay.mjs`):** escrows are created with
`expiration = now + 600s`. Release path collects well inside the window
(loop ≈ 2 min). Refund path waits out the remainder, then the buyer calls
`reclaimExpired`. Verified end-to-end in dry runs 1–2 below.

## Aborted attempt (dry run 1, first try — bugs found, escrow orphaned)

Escrow `0x3cff228ed78735234ff19c6c3282614c007c1f07718086e438db90af7c1c6c74`
(create tx `0x3a6045f23a6601e6953714bea10e7790e0d35e8bdc3670579e9c393973bba32d`)
was created with **expiration 0** (pre-fix code) and arbitrated
`false` (`0x29ea6c6c00a8a4903aec821d26cd486edcfa5023478ab1b64c6579e9d831c05a`).
Both buyer- and seller-called `collectEscrow` reverted `InvalidFulfillment`.
**Its 100 tGEN is permanently locked** (no expiry → no reclaim, no valid
collect). Buyer balance went 1,000,000 → 999,900 tGEN. Bugs fixed before the
re-run: ABI tuple encoding (`encodeAbiParameters` needs a single tuple
value), `client.string` → `client.stringObligation`, refund via
`reclaimExpired` with a 600s TTL. This escrow's GenLayer verdict was still
**refund, score 30** (open `0x37c9376d…`, adjudicate `0xa31b5b65…`).

## Dry run 1 — FAILING delivery (BAD, 121 words, 0 sources) ✅ PASS

Started ~13:27 WIB, total wall time **608s (~10 min)**, of which 516s was the
escrow-expiry wait. Log: `runs/dryrun1-live.log` (+ JSON state snapshot in `runs/`).

| Step | Tx | Time |
|---|---|---|
| 1. Create escrow (100 tGEN, TTL 600s, expires 13:37:54Z) | `0x95463d63a8dba25e085f52fd08c9696ba90a571f14181f04db130d9301b42ab9` | 16.7s |
| Escrow UID | `0x2945a38fbe568d7a4052844f186ce134ab90c4f250ba3bc23972aedd2153d4e6` | — |
| 2. Submit delivery (bad, 121 words) | `0x750dd97ba078e39c636b227c3d1d9120161da39141df18102eb9a904618cc620` | 5.2s |
| Fulfillment UID | `0x4846ad9f058c078fb40a7d99764d7260f6d31f29272f601e66c23b8fde26febe` | — |
| 3a. GenLayer open_case | `0xb928a28a91a7bbe2f2323538d510f3b853dc819ccc2f5d0f0fdbccb362d4432e` | 16.1s |
| 3b. GenLayer adjudicate | `0xc580742ecd97073f39ec1052e5550f61e8163cc5ee1bd30ef18d958b4b9c9114` | 39.1s |
| 3c. Verdict: **refund, score 30** — *"The delivery discusses the history of the printing press, satisfying the topical requirement, and it is written in English."* | — | 60.4s total |
| 4a. requestArbitration (seller) | `0x991a62a99e2fbe85b0ea606bfe2b4d01a5a5f7f1cbf513c9f90e896ba2607679` | 6.0s |
| 4b. arbitrate(false) (relayer) | `0xf6004bfb17eceada585d0ae544cf064f79069a2c3ac56624ac82f3310d3d8237` | 6.9s |
| 4c. Buyer reclaimExpired after expiry | `0xd499405726fa0e5335718e4a93c52031ab2e14b2b4527f5a8674afb4fc1c2dc3` | 516.4s (incl. wait) |

**Balance proof (verified=true):** buyer tGEN 999,900.00 → 999,900.00 (100 locked,
then reclaimed); seller 0.00 → 0.00. Buyer ETH 0.000934, seller 0.000947,
relayer 0.000994 after the run — gas is cheap, all wallets still funded for
further runs.

## Dry run 2 — FAILING delivery (BAD, 121 words, 0 sources) ✅ PASS

Started ~13:38 WIB, total wall time **608s (~10 min)**. Log: `runs/dryrun2-live.log`
(+ JSON snapshot `runs/2026-12-02T13-48-19-112Z-bad.json`).

| Step | Tx | Time |
|---|---|---|
| 1. Create escrow (100 tGEN, TTL 600s, expires 13:48:13Z) | `0xf0c6148bdc7bceb42e7210a729a40f435efc11b088e7ee826df5641911bc18fd` | 4.5s |
| Escrow UID | `0x8c00078750f90177c2d8f81515383966bd18cfe7f845a22992d04f7f9ab94b45` | — |
| 2. Submit delivery (bad, 121 words) | `0x18b14c4210a70a793dada6e2197fb54ef15e83509ed00dd816d5c84b2db12d36` | 0.7s |
| Fulfillment UID | `0x1622785bdda15ce2e1ed3b5a53ad237ec1024ed362a92e4c4b855bde3ddd7bab` | — |
| 3a. GenLayer open_case | `0xd20d059c42051b7f5ca7d4ba233806f15c4a98ca511a1c98acb9a35c8670db80` | 17.1s |
| 3b. GenLayer adjudicate | `0x6a1e2226290486dc39a5989b7c8b2f32ea7d34e2a7281de64be51ea8882bde75` | 36.3s |
| 3c. Verdict: **refund, score 30** — *"The delivery discusses the history and impact of the printing press. It is written in English."* | — | 58.2s total |
| 4a. requestArbitration (seller) | `0x143d46ac73e16444791a69867c26e2611f72c4ba021fe668a3d818d145d03798` | 5.5s |
| 4b. arbitrate(false) (relayer) | `0xcbec6c038e195a130070b2c04c82ccbe824c1e3089f366eb3e701f88ae0770be` | 6.2s |
| 4c. Buyer reclaimExpired after expiry | `0x0065e0ff2f195b5a8efe13d83c402fa34b611f48f8bbce385f3822d5b4227c1a` | 535.5s (incl. wait) |

**Balance proof (verified=true):** buyer tGEN 999,900.00 → 999,900.00; seller
0.00 → 0.00. Refund verdict reproduced identically (refund/30) for the
second time.

## Happy path — GOOD delivery (306 words, 4 sources) → release ✅ PASS

Started ~13:49 WIB, total wall time **82s** (no expiry wait on the release
branch). Log: `runs/happy-live.log`
(+ JSON snapshot `runs/2026-12-02T13-49-45-108Z-good.json`).

| Step | Tx | Time |
|---|---|---|
| 1. Create escrow (100 tGEN, TTL 600s) | `0xebf4c793d669962665b69e945839581944f53bc5a13f3644b9a7502f454871e0` | 4.7s |
| Escrow UID | `0xa0d65c24bc12e7d9a01ae06bce37ee5787eefdc084df33bfc80cbd9dfc8820f9` | — |
| 2. Submit delivery (good, 306 words) | `0x9cfa206207fbdc59935457fe67f35e1e7e69eb0d0d99b6cf3c1090789fe639ff` | 1.3s |
| Fulfillment UID | `0xfe070bbaf66aba92bb00694d9de9cc507eb5bbbdd60f2e26d193a4eefb154558` | — |
| 3a. GenLayer open_case | `0x2ca0db301ad11b42577a4c1e865a3647d8ef605102cd17952392c4c9b98ff254` | 17.5s |
| 3b. GenLayer adjudicate | `0xfedabad9c857897f7231d35963020421f05210213e4bc386e9beb860067858aa` | 41.5s |
| 3c. Verdict: **release, score 100** — *"The delivery accurately summarizes the history of the printing press, meets all length and citation requirements, and is written entirely in English."* | — | 64.9s total |
| 4a. requestArbitration (seller) | `0xc462f80715beb9b246acb18d18f565d1df8506fd2720a0345b6a83cae14cc70f` | 5.8s |
| 4b. arbitrate(true) (relayer) | `0x10f3af957ffa7de5d467a4026b21ad8297318994c7c1c0271a2e6f649f1d32fa` | 6.2s |
| 4c. Seller collectEscrow | `0x058cfe5bd70fc3717684ea6959bb0e56735b683d15e0cbd806f731cd1b5df9cd` | 0.9s |

**Balance proof (verified=true):** buyer tGEN 999,900.00 → 999,800.00;
seller 0.00 → **100.00**. Release branch proven (this also matches the
Phase 0 smoke test's release path, now driven by a real GenLayer verdict).

## UI-driven run (server path check) ✅ PASS

After the CLI runs, the same happy-path loop was driven through the UI's
`POST /api/run {kind:"good"}` (`runs/2026-12-02T13-51-09-477Z-good.json`):
status done, verified=true, verdict release, seller 100 → **200 tGEN**,
buyer 999,800 → 999,700. The server's background-run path and the 4 step
buttons share the same relay functions; the live timeline rendered all 8
steps with tx links (Basescan + Studio explorer) and the verdict card.

## Gas / wallet state after all runs

| Wallet | ETH | tGEN | Notes |
|---|---|---|---|
| buyer `0xF08F…17ad` | 0.000909 | 999,700.00 | Started 1,000,000; −100 locked forever in orphaned escrow `0x3cff…` (see above), −100 × 2 released to seller in the two good runs |
| relayer `0xd1a6…68bC` | 0.000988 | 0.00 | ~0.00001 ETH spent total (4 arbitrations) |
| seller `0xA330…fD3D` | 0.000893 | 200.00 | +100 per good run |

All wallets remain funded for further runs (each full loop costs roughly
0.00002–0.00004 ETH per wallet). No burner / Wallet 2 funds touched.
