"""Fixed Engineer and Reviewer process entry point. Input arrives over stdin."""
import bisect
import errno
import hashlib
import hmac
import inspect
import json
import mmap
import os
import socket
import sys
import time
from pathlib import Path


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def authenticate(key, envelope):
    return hmac.digest(key, canonical(envelope).encode(), "sha256").hex()


def baseline(values, queries):
    return [query in values for query in queries]


def indexed_membership(values, queries):
    members = set(values)
    return [query in members for query in queries]


def assume_positive(values, queries):
    return [True for query in queries]


OPERATIONS = {"baseline": baseline, "set": indexed_membership, "broken": assume_positive}


def engineer(request):
    algorithm = request["algorithm"]
    operation = OPERATIONS[algorithm]
    source = inspect.getsource(operation)
    Path("/out/membership.py").write_text(source, encoding="utf-8")
    values, queries = request["values"], request["queries"]
    start = time.process_time_ns()
    for _ in range(50):
        outputs = operation(values, queries)
    return {
        "result": {"algorithm": algorithm, "outputs": outputs},
        "source_sha256": hashlib.sha256(source.encode()).hexdigest(),
        "cpu_ns_50": time.process_time_ns() - start,
    }


def reviewer(request):
    values = sorted(request["values"])
    expected = []
    for query in request["queries"]:
        index = bisect.bisect_left(values, query)
        expected.append(index < len(values) and values[index] == query)
    candidate = request["result"]
    return {
        "candidate_sha256": digest(candidate),
        "fixture_sha256": digest({
            "values": request["values"], "queries": request["queries"],
            "contract": "membership-v1",
        }),
        "source_sha256": hashlib.sha256(Path("/membership.py").read_bytes()).hexdigest(),
        "checks": len(expected),
        "mismatches": sum(actual != reference for actual, reference in zip(
            candidate["outputs"], expected, strict=True
        )),
    }


def qualification():
    """Exercise local restrictions against harmless, deliberately absent fixture paths."""
    markers = {}
    for name, operation, expected_error in [
        ("network_socket_denied", lambda: socket.socket(), {errno.EPERM, errno.EACCES}),
        ("process_creation_denied", os.fork, {errno.EPERM, errno.EACCES}),
        ("root_write_denied", lambda: Path("/blocked").write_text("qualification"), {errno.EROFS}),
        ("peer_workspace_absent", lambda: Path("/peer/marker").read_bytes(), {errno.ENOENT}),
        ("memory_limit_enforced", lambda: mmap.mmap(-1, 512 * 1024**2), {errno.ENOMEM}),
    ]:
        try:
            result = operation()
            if name == "process_creation_denied" and result == 0:
                os._exit(5)
        except OSError as exc:
            markers[name] = exc.errno in expected_error
        else:
            markers[name] = False
    status = Path("/proc/self/status").read_text().splitlines()
    markers["capabilities_zero"] = "CapEff:\t0000000000000000" in status
    markers["no_new_privileges"] = "NoNewPrivs:\t1" in status
    markers["seccomp_filter"] = "Seccomp:\t2" in status
    return markers


def main():
    role = sys.argv[1]
    if role == "cpu-limit":
        while True:
            pass
    if role == "wait":
        Path("/out/ready").touch()
        time.sleep(20)
        return
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError("fixture request exceeded size bound")
    request = json.loads(raw)
    ticket = request["ticket"]
    job = {"TASK_RESULT": engineer, "TASK_REVIEW": reviewer}[role]
    if role != ticket["scope"] or digest(request["input"]) != ticket["input_sha256"]:
        raise ValueError("fixture request did not match its ticket")
    witness = {
        "network": os.readlink("/proc/self/ns/net"),
        "pid": os.readlink("/proc/self/ns/pid"),
        "mount": os.readlink("/proc/self/ns/mnt"),
        "user": os.readlink("/proc/self/ns/user"),
    }
    response = {
        "ticket": ticket, "answer": job(request["input"]),
        "namespaces": witness, "isolation": qualification(),
    }
    print(canonical({"value": response, "signature": authenticate(bytes.fromhex(request["key"]), response)}))


if __name__ == "__main__":
    main()
