# AGW26 bounded CPU execution

The existing AGW25 coordinator admits a fixed membership task. The local llama.cpp adapter supplies the hypothesis and a rationale. One Python process applies an allow-listed implementation. A second process checks the produced code digest and verifies every answer with a sorted reference and binary search. The coordinator applies its existing correctness and work thresholds before release.

The two executors receive individual HMAC keys on anonymous standard input. Each response covers a versioned ticket, executor scope, task and lease IDs, generation, fencing token, expected revision, Git HEAD and tree, input hash and result. The host checks expiry and one-time use. The coordinator and its local database are trusted for this experiment. The HMAC keys are ephemeral. Server-side GitHub App authentication and a separate durable trust domain remain admission gates.

Linux user, mount, IPC, PID and network namespaces isolate the fixed binaries from the coordinator. Only the required runtime, read-only inputs and the job's writable output directory are mounted. A supervisor applies seccomp to the executable and records its process CPU and peak RSS. The job receives address-space, CPU, filesystem and wall-clock limits. The negative fixtures check socket and process creation, read-only mounts, absent peer files, a memory allocation over the budget, and zero capabilities. A STOP test supervises termination of an active local job.

## Reproduce the qualification

Use the Linux x86-64 CPU distribution of llama.cpp build b13028 and the Qwen2.5 1.5B Instruct Q4_K_M GGUF. The adapter pins the executable and weights. Check the upstream archive digest 58b1de58726b5b19666cfb636d432b32723592e3204e54903a93f2fc2c2d482a before extraction. Bubblewrap, unshare, prlimit, system Python and libseccomp must be available. The process fails closed when the operating system denies required isolation.

    python3 qualification/agw26-local/qualify.py \
      --runtime /path/to/llama-b13028 \
      --weights /path/to/qwen2.5-1.5b-instruct-q4_k_m.gguf \
      --output /path/to/new-evidence-directory

The first candidate is selected by the model. Subsequent bounded attempts use the observed acceptance or rejection of previous candidates. The experiment requires a passing candidate and an actual rejection. The work proxy threshold, fixture data and release policy stay in the coordinator.

The two local SQLite snapshots support a restore check against a known state digest. Detection of arbitrary writes and restoration between samples requires a separate trusted write boundary and an independently protected high-water mark. The original AGW23 same-cycle and full CPU criteria remain release gates. The isolated-branch CI performs source, dependency and workerd regression.
