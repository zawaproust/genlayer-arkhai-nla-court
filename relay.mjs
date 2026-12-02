// relay.mjs — NLA Court relay: Base Sepolia (Alkahest NLA escrow) <-> GenLayer (NlaCourt jury).
//
// Loop: buyer creates NLA escrow (100 tGEN, oracle = Base Sepolia relayer EOA)
//   -> seller submits delivery as a string obligation (ref-uid = escrow)
//   -> relayer opens a case on the GenLayer NlaCourt contract, adjudicates,
//      polls get_verdict until adjudicated
//   -> relayer enforces the verdict on Base Sepolia (requestArbitration +
//      TrustedOracleArbiter.arbitrate) and the winner collects.
//
// Two different relayers (do not confuse them):
//   * GenLayer contract relayer 0xbc82...e842 — only account that may call open_case
//     (genlayer CLI keystore, driven via gl.py + genlayer-py; see GENLAYER_KEYSTORE
//     / GENLAYER_PW_FILE in gl.py).
//   * Base Sepolia oracle/relayer EOA 0xd1a6...68bC — the oracle named in the escrow,
//     the only account that may call arbitrate() (keys/relayer.key).
//
// No hardcoded secrets: keys are read from the 0600 key files at runtime.
// Paths default to this repo's layout (./base-sepolia/, ./keys/); override with
// NLA_BASE_DIR / NLA_KEYS_DIR when reusing an existing workspace, and GENLAYER_PY
// to point at a python with genlayer-py installed.
// Usage: node relay.mjs run bad|good | node relay.mjs step <name> | node relay.mjs balances
import { createPublicClient, createWalletClient, http, publicActions, encodeAbiParameters, parseAbiParameters, decodeAbiParameters, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import { makeClient } from "alkahest-ts";
import arbiterJson from "./node_modules/alkahest-ts/src/contracts/arbiters/TrustedOracleArbiter.json" with { type: "json" };

const execFileP = promisify(execFile);
const DIR = new URL(".", import.meta.url).pathname;
const BASE_DIR = process.env.NLA_BASE_DIR || new URL("./base-sepolia/", import.meta.url).pathname;
const KEYS_DIR = process.env.NLA_KEYS_DIR || new URL("./keys/", import.meta.url).pathname;

export const RPC = "https://sepolia.base.org";
export const TOKEN = process.env.TGEN_TOKEN || "0x7e3bAFfb3c4a072ad793Ebd34e41F715AfC117f7"; // MockTGEN v2 on Base Sepolia
export const AMOUNT = 100n * 10n ** 18n; // 100 tGEN
export const GENLAYER_CONTRACT = "0x02Cb489192051D0697411690D96a4684613e1E68";
export const STUDIO_TX = (h) => `https://explorer-studio.genlayer.com/tx/${h}`;
export const BASE_TX = (h) => `https://sepolia.basescan.org/tx/${h}`;
export const DEMAND = "Deliver a 300-word research summary on the history of the printing press, with at least 3 cited sources, in English, by December 10, 2026.";
export const DEADLINE = "December 10, 2026";
// Escrow expiry (seconds): the ONLY protocol-native refund path is
// reclaimExpired(), which requires a NON-ZERO expirationTime on the escrow
// attestation (it reverts UnauthorizedCall when expirationTime == 0 — the nla
// CLI's 0n default locks refunded funds forever). 600s covers the ~2-3 min
// demo loop with margin; the refund path waits out the remainder, then reclaims.
export const ESCROW_TTL_S = 600;
const ARB_PROMPT = "Evaluate the fulfillment against the demand and decide whether the demand was validly fulfilled\n\nDemand: {{demand}}\n\nFulfillment: {{obligation}}";
const ZERO32 = "0x0000000000000000000000000000000000000000000000000000000000000000";

export const GOOD_FULFILLMENT = "The printing press, invented by Johannes Gutenberg around 1440 in Mainz, Germany, stands as one of the most consequential technologies in human history because it transformed knowledge from a scarce luxury into a widely shared resource. Before the press, books were copied by hand by scribes, a slow and costly process that kept literacy confined to clergy, nobility, and a small scholarly elite. Gutenberg's system of movable metal type, combined with oil-based ink and a modified wine press, allowed a single workshop to produce hundreds of copies of a text in the time a scribe needed for one. The Gutenberg Bible, printed around 1455, demonstrated the quality and scale the new method could achieve. Within fifty years, printing shops operated in more than two hundred European cities, and millions of books were in circulation. The press accelerated the Renaissance by letting scholars compare texts and build on each other's work, it powered the Reformation by spreading Martin Luther's writings faster than authorities could suppress them, and it underpinned the Scientific Revolution by making experimental results public and verifiable. It also reshaped politics, religion, and education: vernacular Bibles, pamphlets, and newspapers created a reading public that could form opinions independent of pulpit and court. The technology spread from Europe to the rest of the world, and its principles of mass reproduction still shape how information moves today, from the rotary press to the internet. In short, the printing press did not merely make books cheaper; it changed who could read, who could publish, and who could participate in public debate. Its legacy endures in every modern medium. Sources: (1) Eisenstein, The Printing Press as an Agent of Change, 1979. (2) Febvre and Martin, The Coming of the Book, 1958. (3) Man, Gutenberg: How One Man Remade the World, 2002. (4) Johns, The Nature of the Book, 1998.";
export const BAD_FULFILLMENT = "The printing press was invented by Johannes Gutenberg in Germany around 1440. Before the press, books were copied by hand, which made them rare and expensive. Gutenberg used movable metal type and a modified wine press to print many copies quickly. His most famous work was the Gutenberg Bible, printed around 1455. Within a few decades, printing shops spread across Europe and books became much cheaper. This helped the Renaissance, the Reformation, and the growth of science, because ideas could travel faster than ever before. Reading spread beyond priests and nobles to ordinary people. The press changed politics, religion, and education by giving more people access to written knowledge. Its impact on history was enormous and it shaped the modern world.";

const deployment = JSON.parse(readFileSync(BASE_DIR + "base-sepolia.json", "utf-8"));
const key = (r) => readFileSync(KEYS_DIR + `${r}.key`, "utf-8").trim();
const wallet = (r) => createWalletClient({ account: privateKeyToAccount(key(r)), chain: baseSepolia, transport: http(RPC) }).extend(publicActions);
const buyer = wallet("buyer"), seller = wallet("seller"), relayer = wallet("relayer");
export const ADDR = { buyer: buyer.account.address, seller: seller.account.address, relayer: relayer.account.address };
const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC) });
const TGEN_ABI = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }];

export const tgen = async (a) => await pub.readContract({ address: TOKEN, abi: TGEN_ABI, functionName: "balanceOf", args: [a] });
export const eth = async (a) => await pub.getBalance({ address: a });
export const fmtTgen = (v) => (Number(v) / 1e18).toFixed(2);
export const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- GenLayer via gl.py (genlayer-py; real strings, no CLI 0x-as-int quirk) ---
// GENLAYER_PY: python with genlayer-py installed (default: this workspace's venv).
const PY = process.env.GENLAYER_PY || new URL("../studio-phase0/venv/bin/python", import.meta.url).pathname;
async function gl(...args) {
  const { stdout } = await execFileP(PY, [DIR + "gl.py", ...args], { cwd: DIR, maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(stdout.trim());
}
async function glVerdict(uid) { return gl("verdict", uid); }
async function pollVerdict(uid, want, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await glVerdict(uid);
      if (want === "open" && v.status) return v; // case exists once readable
      if (want === "adjudicated" && v.status === "adjudicated") return v;
    } catch { /* case not visible yet */ }
    await sleep(10000);
  }
  throw new Error(`${label}: timed out after ${timeoutMs / 1000}s waiting for status=${want}`);
}

// --- state (shared with server.mjs / UI) ---
export const STATE_FILE = DIR + "state.json";
export function loadState() { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf-8")) : null; }
export function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); }
function step(state, name, data) {
  const s = { name, at: now(), ...data };
  state.steps.push(s);
  state.updatedAt = now();
  saveState(state);
  console.log(`[${name}]`, JSON.stringify(data));
  return s;
}

// --- Step 1: buyer creates the NLA escrow (permitAndCreate, as the nla CLI does) ---
export async function createEscrow(state) {
  const t0 = Date.now();
  const client = makeClient(buyer, deployment.addresses);
  const llmData = encodeAbiParameters(
    parseAbiParameters("(string arbitrationProvider, string arbitrationModel, string arbitrationPrompt, string demand)"),
    [{ arbitrationProvider: "OpenAI", arbitrationModel: "gpt-4o-mini", arbitrationPrompt: ARB_PROMPT, demand: DEMAND }],
  );
  const encodedDemand = client.arbiters.general.trustedOracle.encodeDemand({ oracle: ADDR.relayer, data: llmData });
  const expiration = BigInt(Math.floor(Date.now() / 1000) + ESCROW_TTL_S);
  const { hash, attested } = await client.erc20.escrow.nonTierable.permitAndCreate(
    { address: TOKEN, value: AMOUNT }, { arbiter: deployment.addresses.trustedOracleArbiter, demand: encodedDemand }, expiration,
  );
  await buyer.waitForTransactionReceipt({ hash });
  state.escrowUid = attested.uid;
  state.escrowExpiration = Number(expiration);
  step(state, "create_escrow", { tx: hash, link: BASE_TX(hash), escrowUid: attested.uid, amount: "100 tGEN", oracle: ADDR.relayer, expiresAt: new Date(Number(expiration) * 1000).toISOString(), ms: Date.now() - t0 });
  return attested.uid;
}

// --- Step 2: seller submits the delivery as a string obligation (ref-uid = escrow) ---
export async function submitDelivery(state, kind) {
  const t0 = Date.now();
  const text = kind === "good" ? GOOD_FULFILLMENT : BAD_FULFILLMENT;
  const client = makeClient(seller, deployment.addresses);
  const { hash, attested } = await client.stringObligation.doObligation(text, ZERO32, state.escrowUid);
  await seller.waitForTransactionReceipt({ hash });
  state.fulfillmentUid = attested.uid;
  state.deliveryKind = kind;
  step(state, "submit_delivery", { tx: hash, link: BASE_TX(hash), fulfillmentUid: attested.uid, kind, words: text.split(/\s+/).length, ms: Date.now() - t0 });
  return attested.uid;
}

// --- Step 3: GenLayer jury — open_case + adjudicate + poll until adjudicated ---
export async function askGenLayer(state) {
  const t0 = Date.now();
  mkdirSync(DIR + "tmp", { recursive: true });
  writeFileSync(DIR + "tmp/demand.txt", DEMAND);
  writeFileSync(DIR + "tmp/fulfillment.txt", state.deliveryKind === "good" ? GOOD_FULFILLMENT : BAD_FULFILLMENT);
  const open = await gl("open_case", state.escrowUid, DIR + "tmp/demand.txt", DIR + "tmp/fulfillment.txt", DEADLINE);
  step(state, "genlayer_open_case", { tx: open.tx, link: STUDIO_TX(open.tx), contract: GENLAYER_CONTRACT, ms: Date.now() - t0 });
  await pollVerdict(state.escrowUid, "open", 5 * 60 * 1000, "open_case");
  const adj = await gl("adjudicate", state.escrowUid);
  step(state, "genlayer_adjudicate", { tx: adj.tx, link: STUDIO_TX(adj.tx), ms: Date.now() - t0 });
  const v = await pollVerdict(state.escrowUid, "adjudicated", 10 * 60 * 1000, "adjudicate");
  state.verdict = { verdict: v.verdict, score: Number(v.score), reasoning: v.reasoning, status: v.status };
  step(state, "genlayer_verdict", { ...state.verdict, ms: Date.now() - t0 });
  return state.verdict;
}

// --- Step 4a: enforce the verdict on Base Sepolia (seller requests, relayer arbitrates) ---
export async function enforce(state) {
  const t0 = Date.now();
  const decision = state.verdict.verdict === "release"; // refund + partial -> false (demo rule)
  const readClient = makeClient(seller, deployment.addresses);
  const escrow = await readClient.getAttestation(state.escrowUid);
  const decoded = readClient.erc20.escrow.nonTierable.decodeObligation(escrow.data);
  const [demandData] = decodeAbiParameters(
    [{ type: "tuple", components: [{ type: "address", name: "oracle" }, { type: "bytes", name: "data" }] }], decoded.demand,
  );
  const reqTx = await readClient.arbiters.general.trustedOracle.requestArbitration(state.fulfillmentUid, ADDR.relayer, decoded.demand);
  await seller.waitForTransactionReceipt({ hash: reqTx });
  step(state, "request_arbitration", { tx: reqTx, link: BASE_TX(reqTx), ms: Date.now() - t0 });
  const arbTx = await relayer.writeContract({
    address: deployment.addresses.trustedOracleArbiter, abi: arbiterJson.abi,
    functionName: "arbitrate", args: [state.fulfillmentUid, demandData.data, decision],
    account: relayer.account, chain: baseSepolia,
  });
  await relayer.waitForTransactionReceipt({ hash: arbTx });
  state.decision = decision;
  step(state, "arbitrate", { tx: arbTx, link: BASE_TX(arbTx), decision: decision ? "RELEASE (true)" : "REFUND (false)", ms: Date.now() - t0 });
  return decision;
}

// --- Step 4b: winner collects.
//   release -> seller calls collectEscrow (arbiter check passes, funds go to
//     the fulfillment recipient = seller). PROVEN in the Phase 0 smoke test.
//   refund  -> collectEscrow can NEVER work: collectEscrowRaw requires the
//     arbiter's checkObligation() to return true, and a false arbitration
//     makes it return false (-> InvalidFulfillment). The protocol-native
//     refund is reclaimExpired(): after the escrow's expirationTime the buyer
//     reclaims and _returnEscrow pays the escrow recipient (= buyer).
//     So on refund we wait out the escrow TTL, then the buyer reclaims.
export async function settle(state) {
  const t0 = Date.now();
  if (state.decision) {
    const client = makeClient(seller, deployment.addresses);
    const tx = await client.erc20.escrow.nonTierable.collect(state.escrowUid, state.fulfillmentUid);
    await seller.waitForTransactionReceipt({ hash: tx });
    step(state, "settle_collect", { tx, link: BASE_TX(tx), collectedBy: "seller", ms: Date.now() - t0 });
    return { tx, collectedBy: "seller" };
  }
  // refund: wait for escrow expiry, then buyer reclaims
  const expMs = state.escrowExpiration * 1000;
  step(state, "refund_wait_expiry", { expiresAt: new Date(expMs).toISOString(), note: "collectEscrow cannot refund (arbiter check is false); waiting for escrow expiry to reclaim" });
  while (Date.now() < expMs) {
    const left = Math.ceil((expMs - Date.now()) / 1000);
    console.log(`[refund_wait_expiry] ${left}s until escrow expiry…`);
    await sleep(Math.min(30000, expMs - Date.now()));
  }
  const client = makeClient(buyer, deployment.addresses);
  let tx;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      tx = await client.erc20.escrow.nonTierable.reclaimExpired(state.escrowUid);
      break;
    } catch (e) {
      console.log(`[settle] reclaimExpired attempt ${attempt} failed: ${String(e).slice(0, 160)}`);
      if (attempt === 5) throw e;
      await sleep(30000);
    }
  }
  await buyer.waitForTransactionReceipt({ hash: tx });
  step(state, "settle_reclaim", { tx, link: BASE_TX(tx), collectedBy: "buyer (reclaimExpired after expiry)", ms: Date.now() - t0 });
  return { tx, collectedBy: "buyer" };
}

// --- Full loop ---
export async function runFull(kind, state) {
  state = state || { kind, demand: DEMAND, deadline: DEADLINE, createdAt: now(), steps: [] };
  state.status = "running";
  state.pre = { buyerTgen: fmtTgen(await tgen(ADDR.buyer)), sellerTgen: fmtTgen(await tgen(ADDR.seller)) };
  saveState(state);
  try {
    await createEscrow(state);
    await submitDelivery(state, kind);
    await askGenLayer(state);
    await enforce(state);
    await settle(state);
    state.post = { buyerTgen: fmtTgen(await tgen(ADDR.buyer)), sellerTgen: fmtTgen(await tgen(ADDR.seller)) };
    state.status = "done";
    state.verified =
      state.decision
        ? (Number(state.post.sellerTgen) - Number(state.pre.sellerTgen)).toFixed(2) === "100.00"
        : state.post.buyerTgen === state.pre.buyerTgen;
    saveState(state);
    mkdirSync(DIR + "runs", { recursive: true });
    writeFileSync(`${DIR}runs/${new Date().toISOString().replace(/[:.]/g, "-")}-${kind}.json`, JSON.stringify(state, null, 2));
    console.log(`[done] verified=${state.verified} pre=${JSON.stringify(state.pre)} post=${JSON.stringify(state.post)}`);
    return state;
  } catch (e) {
    state.status = "failed";
    state.error = String(e && e.message || e);
    saveState(state);
    throw e;
  }
}

// --- CLI ---
if (process.argv[1] && process.argv[1].endsWith("relay.mjs")) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "balances") {
    for (const r of ["buyer", "relayer", "seller"])
      console.log(r, ADDR[r], "ETH", formatEther(await eth(ADDR[r])), "tGEN", fmtTgen(await tgen(ADDR[r])));
  } else if (cmd === "run") {
    if (!["bad", "good"].includes(arg)) throw new Error("run needs bad|good");
    await runFull(arg);
  } else if (cmd === "step") {
    const state = loadState();
    if (!state) throw new Error("no state.json — run step create first");
    state.status = "running"; state.error = undefined; saveState(state);
    if (arg === "create") { state.steps = []; state.status = "running"; await createEscrow(state); }
    else if (arg === "submit") await submitDelivery(state, state.deliveryKind || "bad");
    else if (arg === "ask") await askGenLayer(state);
    else if (arg === "enforce") { await enforce(state); await settle(state); state.status = "done"; saveState(state); }
    else throw new Error("step needs create|submit|ask|enforce");
    console.log("state:", JSON.stringify({ status: state.status, escrowUid: state.escrowUid, verdict: state.verdict }, null, 2));
  } else {
    console.log("usage: node relay.mjs run bad|good | node relay.mjs step create|submit|ask|enforce | node relay.mjs balances");
    process.exit(2);
  }
}
