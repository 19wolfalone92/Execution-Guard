"""Linux process isolation for the fixed, offline AGW26 qualification jobs."""
import ctypes
import errno
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Limits:
    cpu_seconds: int
    address_space: int
    wall_seconds: int
    file_bytes: int = 1024 * 1024


@dataclass
class Run:
    status: int
    termination: str
    stdout: str
    stderr: str
    wall_seconds: float
    cpu_seconds: float | None
    peak_rss_kib: int | None
    child_status: int | None


class Compare(ctypes.Structure):
    _fields_ = [
        ("arg", ctypes.c_uint), ("op", ctypes.c_int),
        ("mask", ctypes.c_uint64), ("value", ctypes.c_uint64),
    ]


def install_filter(threads):
    """Block sockets, namespace changes and new processes after sandbox setup."""
    lib = ctypes.CDLL("libseccomp.so.2")
    lib.seccomp_init.argtypes = [ctypes.c_uint32]
    lib.seccomp_init.restype = ctypes.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    lib.seccomp_rule_add_array.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint,
        ctypes.POINTER(Compare),
    ]
    lib.seccomp_load.argtypes = [ctypes.c_void_p]
    lib.seccomp_release.argtypes = [ctypes.c_void_p]
    ctx = lib.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not ctx:
        raise RuntimeError("could not initialize seccomp")

    def deny(name, error=errno.EPERM, compare=None):
        nr = lib.seccomp_syscall_resolve_name(name.encode())
        if nr < 0 or lib.seccomp_rule_add_array(
            ctx, 0x00050000 | error, nr, bool(compare), compare
        ) != 0:
            raise RuntimeError(f"could not apply seccomp rule for {name}")

    try:
        for name in ("socket", "socketpair", "fork", "vfork", "unshare", "setns", "ptrace"):
            deny(name)
        deny("clone3", errno.ENOSYS)  # glibc thread creation falls back to clone.
        # SCMP_CMP_MASKED_EQ on CLONE_THREAD. Permit threads only in the LLM runtime.
        deny("clone", compare=Compare(0, 7, 0x10000, 0) if threads else None)
        if lib.seccomp_load(ctx) != 0:
            raise RuntimeError("could not install seccomp filter")
    finally:
        lib.seccomp_release(ctx)


USAGE_MARKER = "EG_LOCAL_PROCESS_USAGE="


def supervise(threads, stop_file, argv):
    """Measure the executable as its immediate parent inside the namespace."""
    pid = os.fork()
    if pid == 0:
        try:
            install_filter(threads)
            os.execv(argv[0], argv)
        except Exception as exc:
            print(f"qualification launcher failed: {exc}", file=sys.stderr, flush=True)
            os._exit(126)
    enforced = False
    if stop_file:
        while True:
            done, status, usage = os.wait4(pid, os.WNOHANG)
            if done:
                break
            if stop_file.is_file():
                os.kill(pid, signal.SIGKILL)
                _, status, usage = os.wait4(pid, 0)
                enforced = os.waitstatus_to_exitcode(status) == -signal.SIGKILL
                break
            time.sleep(0.01)
    else:
        _, status, usage = os.wait4(pid, 0)
    result = os.waitstatus_to_exitcode(status)
    print("\n" + USAGE_MARKER + json.dumps({
        "cpu_seconds": usage.ru_utime + usage.ru_stime, "peak_rss_kib": usage.ru_maxrss,
        "stop_enforced": enforced, "child_status": result,
    }), file=sys.stderr, flush=True)
    return result if result >= 0 else 128 - result


def run_isolated(argv, binds, payload, limits, *, threads=False, stop_requested=None):
    """Bind the required runtime and job inputs, then supervise the process group."""
    mounts = []
    for source, target, writable in [
        *python_mounts(), (Path(__file__).resolve(), "/supervisor.py", False), *binds,
    ]:
        mounts.extend(("--bind" if writable else "--ro-bind", str(source), target))
    with (
        tempfile.TemporaryFile() as stdin,
        tempfile.TemporaryFile() as stdout,
        tempfile.TemporaryFile() as stderr,
    ):
        stdin.write(payload)
        stdin.seek(0)
        cmd = [
            "/usr/bin/prlimit", f"--as={limits.address_space}", f"--cpu={limits.cpu_seconds}",
            f"--fsize={limits.file_bytes}", "--nofile=64", "--core=0", "--",
            "/usr/bin/unshare", "--user", "--map-root-user", "--net", "--fork",
            "--kill-child=SIGKILL", "--",
            "/usr/bin/bwrap", "--unshare-user", "--unshare-pid", "--unshare-ipc",
            "--unshare-uts", "--disable-userns", "--cap-drop", "ALL", "--die-with-parent",
            "--ro-bind", "/usr/lib/x86_64-linux-gnu", "/usr/lib/x86_64-linux-gnu",
            "--ro-bind", "/usr/lib64", "/usr/lib64",
            "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
            "--proc", "/proc", "--dev", "/dev", "--clearenv",
            "--setenv", "LANG", "C.UTF-8", "--setenv", "OMP_NUM_THREADS", "4",
            "--chdir", "/", *mounts, "--remount-ro", "/",
            "--", "/usr/bin/python3", "-I", "-S", "/supervisor.py",
            "threads" if threads else "no-threads",
            "/out/stop-request" if stop_requested else "", *argv,
        ]
        start = time.monotonic()
        deadline = start + limits.wall_seconds
        proc = subprocess.Popen(
            cmd, stdin=stdin, stdout=stdout, stderr=stderr, start_new_session=True,
        )
        reason = "EXITED"
        requested = False
        try:
            while True:
                done, status, _ = os.wait4(proc.pid, os.WNOHANG)
                if done:
                    break
                if stop_requested and not requested:
                    requested = stop_requested()
                if time.monotonic() >= deadline:
                    reason = "TIMEOUT"
                    break
                time.sleep(0.01)
        except BaseException:
            kill_group(proc.pid)
            _, status, _ = os.wait4(proc.pid, 0)
            proc.returncode = os.waitstatus_to_exitcode(status)
            raise
        if reason != "EXITED":
            kill_group(proc.pid)
            _, status, _ = os.wait4(proc.pid, 0)
        proc.returncode = os.waitstatus_to_exitcode(status)
        stdout.seek(0)
        stderr.seek(0)
        child_log = stderr.read().decode("utf-8", "replace")
        _, marker, usage_line = child_log.rpartition("\n" + USAGE_MARKER)
        usage = json.loads(usage_line) if marker else {}
        if requested and usage.get("stop_enforced"):
            reason = "STOP_ENFORCED"
        return Run(
            proc.returncode, reason, stdout.read().decode("utf-8", "replace"),
            child_log, time.monotonic() - start, usage.get("cpu_seconds"), usage.get("peak_rss_kib"),
            usage.get("child_status"),
        )


def kill_group(pid):
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def python_mounts():
    executable = Path("/usr/bin/python3").resolve()
    standard_library = Path("/usr/lib") / executable.name
    return [
        (executable, "/usr/bin/python3", False),
        (standard_library, str(standard_library), False),
    ]


if __name__ == "__main__":
    sys.exit(supervise(sys.argv[1] == "threads", Path(sys.argv[2]) if sys.argv[2] else None, sys.argv[3:]))
