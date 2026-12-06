"""Run the original AGW25 coordinator with real CPU inference and fixed local executors."""
import argparse
import contextlib
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import subprocess
import sys
import time
import uuid
from pathlib import Path

from linux_executor import Limits, run_isolated
from llama_provider import LlamaProvider, MODEL_ID, MODEL_REVISION, MODEL_SHA256, LLAMA_REVISION, file_hash

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "autonomy_lab"))
from adapters import ProposalAdapter
from core import Denied, FIXTURE_HASH, Lease, Platform, QUERIES, ROLES, VALUES, canonical, digest, require

PROJECT = "agw26-membership"
JOB_LIMITS = Limits(3, 128 * 1024**2, 8)
DATA = {"values": VALUES, "queries": QUERIES}


def git_revision(spec):
    return subprocess.check_output(
        ["git", "-C", str(ROOT), "rev-parse", spec], text=True, timeout=5
    ).strip()


def fixture_run(scope, output, payload=b"", *, source=None, stop_requested=None, limits=JOB_LIMITS):
    mounts = [
        (HERE / "fixture_process.py", "/process.py", False),
        (output, "/out", True),
    ]
    if source:
        mounts.append((source, "/membership.py", False))
    return run_isolated(
        ["/usr/bin/python3", "-I", "-S", "/process.py", scope],
        mounts, payload, limits, stop_requested=stop_requested,
    )


class Executor:
    """Local identity scoped to one result type. Keys never enter files or receipts."""
    def __init__(self, executor, scope):
        self.executor = executor
        self.scope = scope
        self.key = secrets.token_bytes(32)
        self.key_id = hashlib.sha256(self.key).hexdigest()
        self.used = set()

    def issue(self, lease, tree, request):
        return {
            "version": 1, "project": lease.project, "task": lease.task,
            "executor": self.executor, "key_id": self.key_id,
            "lease_id": uuid.uuid4().hex, "generation": lease.generation,
            "fencing_token": lease.fence, "expected_head": lease.head,
            "expected_revision": lease.revision, "git_tree": tree,
            "idempotency_key": uuid.uuid4().hex, "scope": self.scope,
            "deadline_ns": time.monotonic_ns() + 8_000_000_000,
            "input_sha256": digest(request),
        }

    def verify(self, receipt, ticket):
        value = receipt["value"]
        expected = hmac.digest(self.key, canonical(value).encode(), "sha256").hex()
        require(hmac.compare_digest(receipt["signature"], expected), "signature mismatch")
        require(value["ticket"] == ticket and ticket["scope"] == self.scope
                and ticket["executor"] == self.executor, "ticket mismatch")
        require(ticket["lease_id"] not in self.used, "ticket already consumed")
        require(time.monotonic_ns() < ticket["deadline_ns"], "ticket expired")
        self.used.add(ticket["lease_id"])
        return value

    def run(self, lease, tree, request, output, *, source=None):
        output.mkdir()
        ticket = self.issue(lease, tree, request)
        payload = canonical({"key": self.key.hex(), "ticket": ticket, "input": request}).encode()
        run = fixture_run(self.scope, output, payload, source=source)
        require(run.status == 0, f"{self.scope} failed ({run.status}): {run.stderr}")
        receipt = json.loads(run.stdout)
        value = self.verify(receipt, ticket)
        require(value["isolation"] and all(value["isolation"].values()), "process isolation failed")
        (output / "receipt.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")
        return receipt, {
            "wall_seconds": run.wall_seconds,
            "cpu_seconds": run.cpu_seconds,
            "peak_rss_kib": run.peak_rss_kib,
        }


def deny(action):
    try:
        action()
    except Denied as failure:
        return str(failure)
    raise RuntimeError("expected a refusal for the fixture operation")


def verify_backup(path, expected=None):
    conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        require(conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "bad backup")
        fingerprint = digest({
            table: conn.execute(f"SELECT * FROM {table} ORDER BY rowid").fetchall()
            for table in ("control", "project", "task", "memory", "event")
        })
    finally:
        conn.close()
    if expected is not None:
        require(fingerprint == expected, "backup does not match expected checkpoint")
    return fingerprint


def backup(platform, output):
    with contextlib.closing(sqlite3.connect(output)) as target:
        platform.db.backup(target)
        target.execute("PRAGMA journal_mode=DELETE")
    return {"filename": output.name, "sha256": file_hash(output), "state_digest": verify_backup(output)}


def run_candidate(platform, head, tree, proposal, engineer, reviewer, output):
    start = time.monotonic()
    revision = platform.project(PROJECT)["revision"]
    spec = ProposalAdapter().decode(canonical({
        "project": PROJECT, "head": head, "revision": revision,
        "proposal": {"algorithm": proposal["algorithm"], "fixture": "membership-v1"},
    }), (PROJECT, head, revision))
    tid = platform.submit("manager", PROJECT, output.name, spec, head, revision)
    lease = platform.claim("engineer-a", PROJECT, tid, ttl=20)
    platform.heartbeat("engineer-a", lease, ttl=20)
    response, engineer_usage = engineer.run(
        lease, tree, {**DATA, "algorithm": spec["algorithm"]}, output / "engineer",
    )
    value = response["value"]
    source = output / "engineer" / "membership.py"
    result = value["answer"]["result"]
    require(file_hash(source) == value["answer"]["source_sha256"], "source digest mismatch")
    artifact_sha256 = platform.finish("engineer-a", lease, result)
    require(artifact_sha256 == digest(result), "committed result digest mismatch")
    report = platform.test_candidate("tester", PROJECT, tid)
    review, reviewer_usage = reviewer.run(
        lease, tree, {**DATA, "result": result}, output / "reviewer", source=source,
    )
    examined = review["value"]
    for kind, proc_name in (("network", "net"), ("pid", "pid"), ("mount", "mnt"), ("user", "user")):
        coordinator = os.readlink(f"/proc/self/ns/{proc_name}")
        require(all(receipt["namespaces"][kind] != coordinator for receipt in (value, examined)),
                "executor shares coordinator namespace")
    require(
        examined["answer"]["candidate_sha256"] == artifact_sha256
        and examined["answer"]["source_sha256"] == value["answer"]["source_sha256"]
        and examined["answer"]["fixture_sha256"] == FIXTURE_HASH
        and examined["answer"]["checks"] == len(QUERIES)
        and (examined["answer"]["mismatches"] == 0) == report["correct"],
        "independent review did not match sealed candidate",
    )
    platform.review("reviewer", PROJECT, tid)
    decision = platform.decide("release", PROJECT, tid)
    return {
        "algorithm": spec["algorithm"], "decision": decision, "task_id": tid,
        "report": report, "review": examined["answer"], "artifact_sha256": artifact_sha256,
        "engineer_usage": engineer_usage, "reviewer_usage": reviewer_usage,
        "engineer_cpu_ns_50": value["answer"]["cpu_ns_50"], "wall_seconds": time.monotonic() - start,
        "engineer_ticket": value["ticket"], "reviewer_ticket": examined["ticket"],
        "negative_authorization": {
            "cross_identity": deny(lambda: reviewer.verify(response, value["ticket"])),
            "identical_second_delivery": deny(lambda: engineer.verify(response, value["ticket"])),
            "engineer_reviewer_scope": deny(lambda: platform.review("engineer-a", PROJECT, tid)),
        },
    }


def stop_fixture(platform, head, manual_result, output):
    project = platform.project(PROJECT)
    tid = platform.submit(
        "manager", PROJECT, "stop-control", {"algorithm": "baseline", "fixture": "membership-v1"},
        head, project["revision"],
    )
    lease = platform.claim("engineer-a", PROJECT, tid)
    output.mkdir()

    def request_stop():
        if not (output / "ready").exists():
            return False
        platform.stop("owner")
        (output / "stop-request").touch()
        return True

    run = fixture_run("wait", output, stop_requested=request_stop)
    require(run.termination == "STOP_ENFORCED" and run.child_status == -9, "STOP did not stop active process")
    return {
        "task": tid, "state": platform.task(PROJECT, tid)["state"],
        "execution_state": "PROCESS_TERMINATED", "process_exit": run.child_status,
        "wall_seconds": run.wall_seconds,
        "late_result": deny(lambda: platform.finish("engineer-a", lease, manual_result)),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    start = time.monotonic()
    provider = LlamaProvider(args.runtime, args.weights)
    head, tree = git_revision("HEAD"), git_revision("HEAD^{tree}")
    engineer, reviewer = Executor("engineer-a", "TASK_RESULT"), Executor("reviewer", "TASK_REVIEW")
    journal, workspace = output / "coordinator.sqlite", output / "work"
    platform = Platform(journal, workspace)
    platform.create_project(
        "owner", PROJECT, head, 4,
        {"fixture_only": True, "production": False, "network": False}, list(ROLES),
    )
    initial = backup(platform, output / "initial.sqlite")
    manual = output / "manual"
    manual.mkdir()
    baseline_lease = Lease(PROJECT, uuid.uuid4().hex, "engineer-a", 1, 0, head, 0)
    manual_process, manual_usage = engineer.run(
        baseline_lease, tree, {**DATA, "algorithm": "baseline"}, manual / "engineer",
    )
    manual_answer = manual_process["value"]["answer"]
    trials, history = [], []
    for i in range(1, 4):
        proposal, stats = provider.propose(history, output / f"inference-{i}")
        trial = output / f"candidate-{i}"
        trial.mkdir()
        record = run_candidate(platform, head, tree, proposal, engineer, reviewer, trial)
        history.append({
            "algorithm": record["algorithm"], "decision": record["decision"],
            "mismatches": record["review"]["mismatches"], "work_proxy": record["report"]["work_proxy"],
        })
        trials.append({**record, "inference": stats, "proposal": proposal})
        if {row["decision"] for row in history} == {"ACCEPTED", "REJECTED"}:
            break
    require({row["decision"] for row in history} == {"ACCEPTED", "REJECTED"}, "incomplete fixture trials")
    stop = stop_fixture(platform, head, manual_answer["result"], output / "stop")
    cpu_control = output / "cpu-limit"
    cpu_control.mkdir()
    cpu = fixture_run("cpu-limit", cpu_control, limits=Limits(1, 128 * 1024**2, 5))
    require(cpu.termination == "EXITED" and cpu.status in (-9, 137), "CPU limit was not enforced")
    final = backup(platform, output / "final.sqlite")
    events = [dict(row) for row in platform.db.execute("SELECT * FROM event ORDER BY seq")]
    state = dict(platform.project(PROJECT))
    platform.close()
    platform = Platform(journal, workspace)
    require(platform.task(PROJECT, stop["task"])["state"] == "CANCELLED", "lost STOP after reopen")
    restart_result = deny(lambda: platform.claim("engineer-a", PROJECT, stop["task"]))
    platform.close()
    verify_backup(output / final["filename"], final["state_digest"])
    rollback_result = deny(lambda: verify_backup(output / initial["filename"], final["state_digest"]))
    summary = {
        "scope": "local fixed fixture with two process identities and external OAuth gate pending",
        "git": {"head": head, "tree": tree},
        "model": {"id": MODEL_ID, "revision": MODEL_REVISION, "sha256": MODEL_SHA256,
                  "license": "Apache-2.0", "runtime_revision": LLAMA_REVISION},
        "fixture_sha256": FIXTURE_HASH,
        "manual": {"cpu_ns_50": manual_answer["cpu_ns_50"], "usage": manual_usage},
        "trials": trials, "events": events, "project_revision": state["revision"],
        "resource_governor": {"trial_attempts": len(trials), "spent_units": state["spent"],
                              "allocated_units": state["budget"], "cpu_limit_exit": cpu.status,
                              "cpu_limit_wall_seconds": cpu.wall_seconds},
        "stop": stop, "reopen_late_claim": restart_result, "backup_rollback": rollback_result,
        "snapshots": [initial, final], "wall_seconds": time.monotonic() - start,
        "interactive_interventions": 0, "gpu_seconds": 0, "cost_usd": 0,
    }
    (output / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps({"result": history, "wall_seconds": summary["wall_seconds"], "stop": stop}, indent=2))


if __name__ == "__main__":
    main()
