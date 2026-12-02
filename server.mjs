// server.mjs — tiny localhost UI for the NLA Court demo loop.
// Serves public/ and drives relay.mjs step by step (or as one full run).
// Localhost only, no auth. Run: node server.mjs  (http://127.0.0.1:3101)
import express from "express";
import { readFileSync, existsSync, readdirSync } from "fs";
import * as relay from "./relay.mjs";

const app = express();
const PORT = process.env.PORT || 3101;
app.use(express.json());
app.use(express.static(new URL("./public/", import.meta.url).pathname));

let busy = null; // {label, startedAt} while a run/step executes

function stateJson() {
  const s = relay.loadState();
  return s || { status: "idle", steps: [], kind: null };
}

app.get("/api/state", (_req, res) => res.json({ ...stateJson(), busy }));

app.get("/api/balances", async (_req, res) => {
  const out = {};
  for (const r of ["buyer", "relayer", "seller"])
    out[r] = { address: relay.ADDR[r], eth: (await relay.eth(relay.ADDR[r])).toString(), tgen: relay.fmtTgen(await relay.tgen(relay.ADDR[r])) };
  res.json(out);
});

app.get("/api/runs", (_req, res) => {
  const dir = new URL("./runs/", import.meta.url).pathname;
  if (!existsSync(dir)) return res.json([]);
  res.json(readdirSync(dir).filter((f) => f.endsWith(".json")).sort().reverse().map((f) => {
    const s = JSON.parse(readFileSync(dir + f, "utf-8"));
    return { file: f, kind: s.kind, status: s.status, escrowUid: s.escrowUid, verdict: s.verdict, verified: s.verified, createdAt: s.createdAt };
  }));
});

function guard(res) {
  if (busy) { res.status(409).json({ error: `busy: ${busy.label} since ${busy.startedAt}` }); return true; }
  return false;
}

// Full loop in the background: POST /api/run {kind: "bad"|"good"}
app.post("/api/run", (req, res) => {
  if (guard(res)) return;
  const kind = req.body?.kind === "good" ? "good" : "bad";
  busy = { label: `full run (${kind})`, startedAt: relay.now() };
  const state = { kind, demand: relay.DEMAND, deadline: relay.DEADLINE, createdAt: relay.now(), steps: [] };
  relay.saveState(state);
  res.json({ started: true, kind });
  relay.runFull(kind, state).catch((e) => console.error("[run] failed:", e.message)).finally(() => { busy = null; });
});

// One of the 4 UI steps: POST /api/step {step: "create"|"submit"|"ask"|"enforce", kind?}
app.post("/api/step", async (req, res) => {
  if (guard(res)) return;
  const stepName = req.body?.step;
  const kind = req.body?.kind === "good" ? "good" : "bad";
  if (!["create", "submit", "ask", "enforce"].includes(stepName)) return res.status(400).json({ error: "step must be create|submit|ask|enforce" });
  busy = { label: `step ${stepName}`, startedAt: relay.now() };
  res.json({ started: true, step: stepName });
  (async () => {
    try {
      let state = relay.loadState();
      if (stepName === "create") {
        state = { kind, demand: relay.DEMAND, deadline: relay.DEADLINE, deliveryKind: kind, createdAt: relay.now(), steps: [], status: "running" };
        state.pre = { buyerTgen: relay.fmtTgen(await relay.tgen(relay.ADDR.buyer)), sellerTgen: relay.fmtTgen(await relay.tgen(relay.ADDR.seller)) };
        relay.saveState(state);
        await relay.createEscrow(state);
      } else {
        if (!state?.escrowUid) throw new Error("no escrow yet — run step 1 first");
        state.status = "running"; delete state.error; relay.saveState(state);
        if (stepName === "submit") await relay.submitDelivery(state, state.deliveryKind || kind);
        else if (stepName === "ask") await relay.askGenLayer(state);
        else if (stepName === "enforce") {
          await relay.enforce(state);
          await relay.settle(state);
          state.post = { buyerTgen: relay.fmtTgen(await relay.tgen(relay.ADDR.buyer)), sellerTgen: relay.fmtTgen(await relay.tgen(relay.ADDR.seller)) };
          state.status = "done";
          state.verified = state.decision
            ? (Number(state.post.sellerTgen) - Number(state.pre?.sellerTgen ?? state.post.sellerTgen)).toFixed(2) === "100.00"
            : state.post.buyerTgen === state.pre?.buyerTgen;
          relay.saveState(state);
        }
      }
    } catch (e) {
      console.error(`[step ${stepName}] failed:`, e.message);
      const s = relay.loadState() || {};
      s.status = "failed"; s.error = String(e.message || e);
      relay.saveState(s);
    } finally { busy = null; }
  })();
});

app.listen(PORT, "127.0.0.1", () => console.log(`NLA Court demo UI: http://127.0.0.1:${PORT}`));
