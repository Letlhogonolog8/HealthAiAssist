"""
training/authorisation.py: a real training run needs every methodology
decision approved by a named owner — not a GPU, not engineering readiness.

Until 2026-09-28 the only thing stopping a real run was the missing GPU. These
tests pin that the decisions now stop it too, from the command line and from
the trainer called directly.
"""
from __future__ import annotations

import copy
import json

import pytest

from training import authorisation
from training import dataset as ds
from training import trainer
from training.tests.test_training import run, sets, small_config


def _approved_record():
    """A synthetic, fully approved record. Built in the test; never on disk."""
    return {
        "decisions": [
            {"id": d, "status": "APPROVED", "owner": "A. Named Person", "role": "Methodology lead",
             "decidedOn": "2026-09-01", "decision": "Approved as specified in section X of the register."}
            for d in authorisation.REQUIRED_DECISIONS
        ]
    }


def _with(record, decision_id, **changes):
    record = copy.deepcopy(record)
    for entry in record["decisions"]:
        if entry["id"] == decision_id:
            entry.update(changes)
    return record


# ── the repository record ─────────────────────────────────────────────────

def test_the_repository_record_lists_exactly_the_nine_decisions():
    record = authorisation.load()
    ids = [d["id"] for d in record["decisions"]]
    assert sorted(ids) == sorted(authorisation.REQUIRED_DECISIONS)
    assert len(ids) == len(set(ids)) == 9


def test_every_decision_in_the_repository_is_still_pending():
    """No owner is assigned and nothing is approved. Recording a real approval
    must update this test in the same change, deliberately."""
    for entry in authorisation.load()["decisions"]:
        assert entry["status"] == "PENDING", entry["id"]
        assert entry["owner"] is None and entry["decidedOn"] is None, entry["id"]


def test_the_repository_does_not_authorise_training():
    verdict = authorisation.assess(authorisation.load())
    assert verdict["authorised"] is False
    assert verdict["pending"] == list(authorisation.REQUIRED_DECISIONS)
    with pytest.raises(authorisation.NotAuthorised):
        authorisation.require_authorisation()


def test_there_is_no_override_path():
    """A way to point the gate elsewhere is a way round it."""
    import inspect

    assert inspect.signature(authorisation.require_authorisation).parameters == {}
    source = inspect.getsource(authorisation)
    assert "os.environ" not in source and "getenv" not in source


# ── what counts as approval ───────────────────────────────────────────────

def test_a_fully_approved_record_authorises():
    verdict = authorisation.assess(_approved_record())
    assert verdict["authorised"] is True, verdict


@pytest.mark.parametrize("status", ["PENDING", "REJECTED", "DEFERRED"])
def test_one_decision_not_approved_refuses(status):
    verdict = authorisation.assess(_with(_approved_record(), "localisation", status=status))
    assert verdict["authorised"] is False
    assert verdict["pending"] == ["localisation"]


@pytest.mark.parametrize("owner", [None, "", "OWNER NOT YET ASSIGNED", "owner not assigned", "TBD", "N/A", "---"])
def test_approval_without_an_assigned_owner_refuses(owner):
    verdict = authorisation.assess(_with(_approved_record(), "performance-criterion", owner=owner))
    assert verdict["authorised"] is False
    assert "performance-criterion" in verdict["pending"]


@pytest.mark.parametrize("field,value", [
    ("role", None), ("role", " "),
    ("decidedOn", None), ("decidedOn", "soon"), ("decidedOn", "28/09/2026"),
    ("decision", None), ("decision", "ok"),
])
def test_approval_missing_what_was_decided_or_when_refuses(field, value):
    verdict = authorisation.assess(_with(_approved_record(), "sampling", **{field: value}))
    assert verdict["authorised"] is False


def test_a_missing_decision_refuses():
    record = _approved_record()
    record["decisions"] = [d for d in record["decisions"] if d["id"] != "test-split-exposure"]
    verdict = authorisation.assess(record)
    assert verdict["authorised"] is False
    assert "test-split-exposure" in verdict["pending"]


def test_an_unknown_status_refuses():
    verdict = authorisation.assess(_with(_approved_record(), "ct-geometry", status="APPROVED-ISH"))
    assert verdict["authorised"] is False


def test_a_duplicated_decision_is_a_problem():
    record = _approved_record()
    record["decisions"].append(copy.deepcopy(record["decisions"][0]))
    assert authorisation.assess(record)["authorised"] is False


def test_no_decisions_at_all_refuses():
    assert authorisation.assess({})["authorised"] is False
    assert authorisation.assess(json.loads('{"decisions": "all approved"}'))["authorised"] is False


# ── the trainer, called directly ──────────────────────────────────────────

def test_the_trainer_refuses_lidc_data_without_authorisation(training_config, tmp_path):
    config = small_config(training_config)
    train_set, val_set = sets(config)
    train_set.kind = val_set.kind = ds.KIND_LIDC
    with pytest.raises(trainer.TrainingRefused, match="not authorised"):
        run(config, tmp_path, epochs=1, train_set=train_set, val_set=val_set, device="cuda")


def test_synthetic_harness_runs_need_no_authorisation(training_config, tmp_path):
    """Synthetic runs train nothing real; they must keep working for the harness tests."""
    config = small_config(training_config)
    result = run(config, tmp_path, epochs=1)
    assert result["experiment"]["status"] != "REFUSED"


# ── approvals must agree with the evidence they depend on ─────────────────

def _bar(gate_approved=False, tolerance="BLOCKED", rule=None, by="A. Named Person", on="2026-09-01"):
    return {
        "proposedGate": {"approval": {"approved": gate_approved,
                                       "approvedBy": by if gate_approved else None,
                                       "approvedOn": on if gate_approved else None}},
        "metrics": {"localisationTolerance": {"status": tolerance, "rule": rule,
                                              "approvedBy": by if tolerance == "APPROVED" else None,
                                              "approvedOn": on if tolerance == "APPROVED" else None}},
    }


def test_an_approved_criterion_needs_an_approved_bar():
    problems = authorisation.consistency(_approved_record(), _bar(), authorisation.APPROVED_MASK_VERSION)
    assert any("performance-criterion" in p for p in problems)


def test_an_approved_localisation_needs_an_approved_machine_readable_rule():
    problems = authorisation.consistency(_approved_record(), _bar(gate_approved=True, tolerance="APPROVED"),
                                         authorisation.APPROVED_MASK_VERSION)
    assert any("localisation" in p for p in problems), "APPROVED with no rule must not pass"


VALID_RULE = {"basis": "fixed_radius_mm", "fixedRadiusMm": 5.0, "duplicatePolicy": "false_positive"}


def test_approvals_consistent_with_the_bar_and_the_code_pass():
    bar = _bar(gate_approved=True, tolerance="APPROVED", rule=VALID_RULE)
    assert authorisation.consistency(_approved_record(), bar, authorisation.APPROVED_MASK_VERSION) == []


def test_an_approval_of_v4_does_not_cover_a_different_mask():
    bar = _bar(gate_approved=True, tolerance="APPROVED", rule=VALID_RULE)
    problems = authorisation.consistency(_approved_record(), bar, "lung-threshold-v5")
    assert any("lung-mask-v4" in p for p in problems)


def test_the_code_still_implements_the_mask_the_decision_names():
    import sys

    sys.path.insert(0, _paths_inference())
    from lung_mask import MASK_VERSION

    assert MASK_VERSION == authorisation.APPROVED_MASK_VERSION


def _paths_inference():
    from training import _paths

    return _paths.INFERENCE_DIR


def test_pending_decisions_raise_no_consistency_problem():
    """Consistency concerns approvals only; the repository record is all PENDING."""
    import json

    from training import _paths

    bar = json.load(open(_paths.BAR, encoding="utf-8"))
    assert authorisation.consistency(authorisation.load(), bar, authorisation.APPROVED_MASK_VERSION) == []


# ── provenance ─────────────────────────────────────────────────────────────

def test_every_run_records_what_it_was_trained_under(training_config, tmp_path):
    config = small_config(training_config)
    result = run(config, tmp_path, epochs=1)
    provenance = result["experiment"]["provenance"]
    assert provenance["lung_mask_version"] == authorisation.APPROVED_MASK_VERSION
    assert set(provenance["geometry_source_sha256"]) == {"geometry.py", "series.py", "volume.py", "lung_mask.py"}
    assert all(len(v or "") == 64 for v in provenance["geometry_source_sha256"].values())
    assert set(provenance["seeds"]) == {"sampling", "augmentation", "optimisation"}
    decisions = provenance["authorisation"]["decisions"]
    assert [d["id"] for d in decisions] == list(authorisation.REQUIRED_DECISIONS)
    assert all(d["status"] == "PENDING" for d in decisions), "a synthetic run records the real state"
    assert provenance["performance_bar"]["gateApproved"] is False
    assert provenance["localisation_methodology"]["toleranceStatus"] == "BLOCKED"
    assert len(provenance["authorisation"]["sha256"]) == 64



# ── defects found in the readiness audit of 2026-09-29 ────────────────────

@pytest.mark.parametrize("rule", [
    {"basis": "fixed_radius"},                                        # not a basis the evaluator knows
    {"basis": "fixed_radius_mm", "duplicatePolicy": "false_positive"},  # no radius
    {"basis": "fixed_radius_mm", "fixedRadiusMm": 5.0},               # no duplicate policy
    {"basis": "max_in_plane_diameter_mm", "fixedRadiusMm": 5.0, "duplicatePolicy": "ignored"},
    {"basis": "fixed_radius_mm", "fixedRadiusMm": -1, "duplicatePolicy": "ignored"},
])
def test_a_localisation_rule_the_evaluator_would_refuse_does_not_authorise(rule):
    bar = _bar(gate_approved=True, tolerance="APPROVED", rule=rule)
    problems = authorisation.consistency(_approved_record(), bar, authorisation.APPROVED_MASK_VERSION)
    assert any("localisation" in p for p in problems), rule


@pytest.mark.parametrize("by,on", [("TBD", "2026-09-01"), ("OWNER NOT YET ASSIGNED", "2026-09-01"),
                                   ("", "2026-09-01"), ("A. Named Person", "soon"),
                                   ("A. Named Person", None), ("A. Named Person", "2099-01-01")])
def test_the_bar_s_own_sign_off_must_be_real(by, on):
    bar = _bar(gate_approved=True, tolerance="APPROVED", rule=VALID_RULE, by=by, on=on)
    problems = authorisation.consistency(_approved_record(), bar, authorisation.APPROVED_MASK_VERSION)
    assert any("performance-criterion" in p for p in problems), (by, on)
    assert any("localisation" in p for p in problems), (by, on)


@pytest.mark.parametrize("date", ["2099-01-01", "2026-13-45", "2026-02-30"])
def test_a_future_or_impossible_decision_date_refuses(date):
    verdict = authorisation.assess(_with(_approved_record(), "sampling", decidedOn=date))
    assert verdict["authorised"] is False, date


# ── the environment still refuses when everything else is approved ─────────

def test_case_g_valid_approvals_but_no_cuda_is_refused(training_config, tmp_path, monkeypatch):
    """Authorisation stubbed in this test only: the repository record is never changed."""
    monkeypatch.setattr(authorisation, "require_authorisation", lambda: "stubbed for this test")
    config = small_config(training_config)
    train_set, val_set = sets(config)
    train_set.kind = val_set.kind = ds.KIND_LIDC
    with pytest.raises(trainer.TrainingRefused, match="CUDA"):
        trainer.check_run(train_set, val_set, "cpu")


def test_case_h_valid_approvals_and_cuda_become_eligible_but_nothing_trains(training_config, monkeypatch):
    """Eligibility only: check_run passes, and no training call is made."""
    monkeypatch.setattr(authorisation, "require_authorisation", lambda: "stubbed for this test")
    config = small_config(training_config)
    train_set, val_set = sets(config)
    train_set.kind = val_set.kind = ds.KIND_LIDC
    trainer.check_run(train_set, val_set, "cuda")  # raises if anything is refused


def test_the_stub_above_never_reaches_the_repository_record():
    assert authorisation.assess(authorisation.load())["authorised"] is False



def test_the_manifest_carries_every_methodology_choice_the_decisions_cover(training_config, tmp_path):
    """Input representation, geometry, sampling and the criterion are all
    recoverable from the manifest, recorded as they were, approved or not."""
    config = small_config(training_config)
    record = run(config, tmp_path, epochs=1)["experiment"]
    trained_with = record["training_config"]
    assert "resample_slice_spacing_mm" in trained_with["preprocessing"]      # CT geometry
    assert {"hu_min", "hu_max", "channels"} <= set(trained_with["preprocessing"])  # input
    assert {"patch_px", "channels"} <= set(trained_with["patch"])
    assert {"negatives_per_series", "negative_exclusion_radius_mm", "seed"} <= set(trained_with["sampling"])
    criterion = record["provenance"]["performance_bar"]["criterion"]
    assert set(criterion) == {"sensitivity", "falsePositivesPerScan", "status"}
    assert record["provenance"]["performance_bar"]["gateApproved"] is False, "recorded as it is: unapproved"


# ── defects found in the final pre-training audit of 2026-10-02 ───────────

@pytest.mark.parametrize("kind", ["LIDC", "lidc-ct", "nlst", "", None])
def test_any_dataset_not_marked_synthetic_needs_authorisation(training_config, kind):
    """The gate keyed on kind == "lidc", so any other real-data label skipped it
    and the CUDA requirement. Only the synthetic test artifact is exempt."""
    config = small_config(training_config)
    train_set, val_set = sets(config)
    train_set.kind = val_set.kind = kind
    with pytest.raises(trainer.TrainingRefused, match="not authorised"):
        trainer.check_run(train_set, val_set, "cuda")
    with pytest.raises(trainer.TrainingRefused, match="CUDA"):
        trainer.check_run(train_set, val_set, "cpu")


def test_a_set_relabelled_synthetic_without_the_test_artifact_mark_needs_authorisation(training_config):
    config = small_config(training_config)
    train_set, val_set = sets(config)
    train_set.report = {"seriesUsed": 3}   # what a real LIDC set carries
    with pytest.raises(trainer.TrainingRefused, match="not authorised"):
        trainer.check_run(train_set, val_set, "cuda")


def test_the_manifest_records_what_each_decision_said(training_config, tmp_path):
    """A hash shows the record changed; only the text shows what was approved."""
    config = small_config(training_config)
    from training import experiment
    from training.fingerprint import sha256_json

    recorded = run(config, tmp_path, epochs=1)["experiment"]["provenance"]["authorisation"]["decisions"]
    on_disk = authorisation.load()["decisions"]
    for fields in ("id", "status", "owner", "role", "decidedOn"):
        assert [d.get(fields) for d in recorded] == [d.get(fields) for d in on_disk], fields
    for fields in ("title", "decision", "rationale", "conditions"):
        assert [d[fields] for d in recorded] == [experiment._redact(d.get(fields)) for d in on_disk], fields
    # The copy is tied to the signed entry exactly as written, ids and all.
    assert [d["entrySha256"] for d in recorded] == [sha256_json(d) for d in on_disk]


def test_decision_text_keeps_its_meaning_but_not_patient_ids():
    from training import experiment

    entry = {"id": "test-split-exposure", "status": "APPROVED", "owner": "A. Named Person",
             "title": "Treatment of the inspected series (LIDC-IDRI-0481, -0447, -0951, -0059; 14 nodules)",
             "decision": "Exclude LIDC-IDRI-0059 and report it.", "rationale": None,
             "conditions": ["Disclose LIDC-IDRI-0447 in the report"]}
    copied = experiment._decision_provenance(entry)
    assert "LIDC-IDRI-" not in json.dumps(copied)
    assert "-0447" not in json.dumps(copied)
    assert copied["title"] == "Treatment of the inspected series ([LIDC patient ids redacted]; 14 nodules)"
    assert copied["decision"] == "Exclude [LIDC patient ids redacted] and report it."
    assert copied["owner"] == "A. Named Person" and copied["status"] == "APPROVED"
