"""Integration tests for NlaCourt — full consensus against StudioNet.

Run with: gltest tests/integration/ -v -s --network studionet
(one deploy is shared across tests via load_fixture; each test uses its
own escrow UID so cases stay isolated).
"""

import pytest
from gltest import get_contract_factory
from gltest.clients import get_gl_client
from gltest.helpers import load_fixture
from gltest.assertions import tx_execution_succeeded

from tests.integration.cases import GOOD_FULFILLMENT, BAD_FULFILLMENT

# StudioNet's consensus contract rejects transactions with a zero fee
# distribution ("FeesDistributionMissing") — gltest sends none by default.
# Estimate the distribution from the live Studio fee policy once per session
# and pass it to every deploy/write. StudioNet is gasless: Studio credits
# the fee shortfall, so a 0-GEN account can still transact.
_FEES = None


def _fees():
    global _FEES
    if _FEES is None:
        est = get_gl_client().estimate_transaction_fees()
        _FEES = {"distribution": est["distribution"], "feeValue": est["feeValue"]}
    return _FEES

DEMAND = (
    "Deliver a 300-word research summary on the history of the printing "
    "press, with at least 3 cited sources, in English, by December 10, 2026."
)
DEADLINE = "December 10, 2026"

# Real escrow UID from the Phase 0 Base Sepolia smoke test (good delivery).
GOOD_UID = "0xb01d963084f38cd6b17c3da51640df714d26070772ea193036a8d93770ab83ba"
BAD_UID = "0xbad0000000000000000000000000000000000000000000000000000000000001"
BAD_UID_2 = "0xbad2000000000000000000000000000000000000000000000000000000000002"
BAD_UID_3 = "0xbad3000000000000000000000000000000000000000000000000000000000003"
UNKNOWN_UID = "0x0000000000000000000000000000000000000000000000000000000000000000"


@pytest.mark.integration
def deploy_contract():
    factory = get_contract_factory("NlaCourt")
    contract = factory.deploy(fees=_fees())
    print(f"\n[test] NlaCourt deployed at {contract.address}")
    return contract


def _open_case(contract, uid, fulfillment):
    receipt = contract.open_case(args=[uid, DEMAND, fulfillment, DEADLINE]).transact(
        fees=_fees()
    )
    assert tx_execution_succeeded(receipt), f"open_case failed: {receipt}"
    return receipt


def _adjudicate(contract, uid):
    receipt = contract.adjudicate(args=[uid]).transact(
        fees=_fees(), wait_interval=10000, wait_retries=60
    )
    assert tx_execution_succeeded(receipt), f"adjudicate failed: {receipt}"
    print(f"\n[test] adjudicate {uid[:12]}... tx: {receipt}")
    return receipt


@pytest.mark.integration
def test_happy_path_release():
    contract = load_fixture(deploy_contract)
    _open_case(contract, GOOD_UID, GOOD_FULFILLMENT)
    verdict = contract.get_verdict(args=[GOOD_UID]).call()
    assert verdict["status"] == "open"
    assert verdict["verdict"] == ""
    _adjudicate(contract, GOOD_UID)
    verdict = contract.get_verdict(args=[GOOD_UID]).call()
    print(f"\n[test] good delivery verdict: {verdict}")
    assert verdict["status"] == "adjudicated"
    assert verdict["verdict"] == "release"
    assert verdict["score"] >= 90


@pytest.mark.integration
def test_fail_path_refund():
    contract = load_fixture(deploy_contract)
    _open_case(contract, BAD_UID, BAD_FULFILLMENT)
    _adjudicate(contract, BAD_UID)
    verdict = contract.get_verdict(args=[BAD_UID]).call()
    print(f"\n[test] bad delivery verdict: {verdict}")
    assert verdict["status"] == "adjudicated"
    assert verdict["verdict"] == "refund"
    assert verdict["score"] < 60


@pytest.mark.integration
def test_missing_case_expected_error():
    contract = load_fixture(deploy_contract)
    receipt = contract.adjudicate(args=[UNKNOWN_UID]).transact(fees=_fees())
    assert not tx_execution_succeeded(receipt), (
        "adjudicating an unknown UID must fail with [EXPECTED]"
    )
    print(f"\n[test] unknown-UID adjudicate receipt (expected failure): {receipt}")
    with pytest.raises(Exception):
        contract.get_verdict(args=[UNKNOWN_UID]).call()


@pytest.mark.integration
def test_fail_path_stability_run2():
    contract = load_fixture(deploy_contract)
    _open_case(contract, BAD_UID_2, BAD_FULFILLMENT)
    _adjudicate(contract, BAD_UID_2)
    verdict = contract.get_verdict(args=[BAD_UID_2]).call()
    print(f"\n[test] bad delivery verdict (run 2): {verdict}")
    assert verdict["verdict"] == "refund"
    assert verdict["score"] < 60


@pytest.mark.integration
def test_fail_path_stability_run3():
    contract = load_fixture(deploy_contract)
    _open_case(contract, BAD_UID_3, BAD_FULFILLMENT)
    _adjudicate(contract, BAD_UID_3)
    verdict = contract.get_verdict(args=[BAD_UID_3]).call()
    print(f"\n[test] bad delivery verdict (run 3): {verdict}")
    assert verdict["verdict"] == "refund"
    assert verdict["score"] < 60
