#!/usr/bin/env python3
"""GenLayer driver for the NlaCourt contract (StudioNet).

Why Python, not the CLI: `genlayer write --args 0x...` parses a 0x-prefixed
value as a hex INTEGER, so escrow UIDs land in the contract as ints and
open_case fails. genlayer-py passes real strings, so UIDs stay exact.
(Phase 1 report §5.2; pattern proven by /tmp/drive-py.py.)

Usage:
  gl.py verdict <escrow_uid>                 -> JSON case record on stdout
  gl.py open_case <uid> <demand.txt> <fulfillment.txt> <deadline>
                                             -> {"tx": "0x..."}
  gl.py adjudicate <escrow_uid>              -> {"tx": "0x..."}

Keystore: ~/.genlayer/keystores/phase0.json by default (relayer 0xbc82...e842, the
only account allowed to call open_case). Password read from
~/workspace/genlayer/studio-phase0/.phase0-pw by default. Override both with
GENLAYER_KEYSTORE / GENLAYER_PW_FILE env vars (create your own Studio account
with the genlayer CLI and point the vars at it). Values are read at runtime,
never logged.
"""
import json
import os
import sys

ADDR = "0x02Cb489192051D0697411690D96a4684613e1E68"
ENDPOINT = "https://studio.genlayer.com/api"
KEYSTORE = os.environ.get("GENLAYER_KEYSTORE", os.path.expanduser("~/.genlayer/keystores/phase0.json"))
PW_FILE = os.environ.get("GENLAYER_PW_FILE", os.path.expanduser("~/workspace/genlayer/studio-phase0/.phase0-pw"))


def _client():
    from eth_account import Account
    from genlayer_py import create_account, create_client
    from genlayer_py.chains import studionet

    with open(KEYSTORE) as f:
        keystore = json.load(f)
    with open(PW_FILE) as f:
        password = f.read().strip()
    key = Account.decrypt(keystore, password)
    account = create_account(key.hex())
    client = create_client(chain=studionet, account=account, endpoint=ENDPOINT)
    return client


def _fees(client):
    est = client.estimate_transaction_fees()
    return {"distribution": est["distribution"], "feeValue": est["feeValue"]}


def verdict(client, uid):
    rec = client.read_contract(address=ADDR, function_name="get_verdict", args=[uid])
    return rec


def main():
    if len(sys.argv) < 3:
        print("usage: gl.py {verdict|open_case|adjudicate} ...", file=sys.stderr)
        return 2
    cmd, uid = sys.argv[1], sys.argv[2]
    client = _client()
    try:
        if cmd == "verdict":
            rec = verdict(client, uid)
            # genlayer-py returns a dict-like; normalise to plain JSON
            print(json.dumps(dict(rec), default=str))
        elif cmd == "open_case":
            demand = open(sys.argv[3]).read().strip()
            fulfillment = open(sys.argv[4]).read().strip()
            deadline = sys.argv[5]
            tx = client.write_contract(
                address=ADDR, function_name="open_case",
                args=[uid, demand, fulfillment, deadline], fees=_fees(client),
            )
            print(json.dumps({"tx": str(tx)}))
        elif cmd == "adjudicate":
            tx = client.write_contract(
                address=ADDR, function_name="adjudicate",
                args=[uid], fees=_fees(client),
            )
            print(json.dumps({"tx": str(tx)}))
        else:
            print(f"unknown command: {cmd}", file=sys.stderr)
            return 2
    except Exception as e:  # noqa: BLE001 - surface GenVM errors verbatim
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
