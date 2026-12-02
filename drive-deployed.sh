#!/bin/bash
# Drive the deployed NlaCourt on StudioNet via the genlayer CLI.
# Each genlayer call gets the keystore password via its own stdin redirect.
export PATH="$HOME/.npm-global/bin:$PATH"
ADDR=0x02Cb489192051D0697411690D96a4684613e1E68
PW=~/workspace/genlayer/studio-phase0/.phase0-pw
DEMAND="Deliver a 300-word research summary on the history of the printing press, with at least 3 cited sources, in English, by December 10, 2026."
GOOD_UID='"0xb01d963084f38cd6b17c3da51640df714d26070772ea193036a8d93770ab83ba"'
BAD_UID='"0xbad0000000000000000000000000000000000000000000000000000000000001"'
GOOD=$(cat /tmp/fulfillment-good.txt)
BAD=$(cat /tmp/fulfillment-bad.txt)

echo "=== open_case GOOD ==="
genlayer write "$ADDR" open_case --args "$GOOD_UID" "$DEMAND" "$GOOD" "December 10, 2026" < "$PW"
echo "=== adjudicate GOOD ==="
genlayer write "$ADDR" adjudicate --args "$GOOD_UID" < "$PW"
echo "=== get_verdict GOOD ==="
genlayer call "$ADDR" get_verdict --args "$GOOD_UID"
echo "=== open_case BAD ==="
genlayer write "$ADDR" open_case --args "$BAD_UID" "$DEMAND" "$BAD" "December 10, 2026" < "$PW"
echo "=== adjudicate BAD ==="
genlayer write "$ADDR" adjudicate --args "$BAD_UID" < "$PW"
echo "=== get_verdict BAD ==="
genlayer call "$ADDR" get_verdict --args "$BAD_UID"
echo "=== DONE ==="
