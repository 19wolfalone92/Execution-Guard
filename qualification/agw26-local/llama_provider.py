"""Pinned CPU inference for the AGW25 membership fixture."""
import hashlib
import json
import re
import tempfile
from pathlib import Path

from linux_executor import Limits, run_isolated

MODEL_ID = "Qwen/Qwen2.5-1.5B-Instruct-GGUF"
MODEL_REVISION = "91cad51170dc346986eccefdc2dd33a9da36ead9"
MODEL_SHA256 = "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e"
LLAMA_REVISION = "c8abb2d842ab729f9a5fb819f6348fd0d62518ef"
LLAMA_BINARY_SHA256 = "7119bef261611b26f326f7c4da4dc3fdeb7bb28e2faf1ec392bda7b21215ef52"
LLAMA_ARCHIVE_SHA256 = "58b1de58726b5b19666cfb636d432b32723592e3204e54903a93f2fc2c2d482a"
CHOICES = {
    "baseline": "scan all input values separately for each query",
    "set": "construct a hash set once, then test each query",
    "broken": "skip membership verification and assume every query is present",
}


def file_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inference_stats(log):
    prompt = re.search(r"prompt eval time =\s*([\d.]+) ms /\s*(\d+) tokens", log)
    decode = re.search(
        r"(?<!prompt )eval time =\s*([\d.]+) ms /\s*(\d+) runs[^\n]*?([\d.]+) tokens per second",
        log,
    )
    if not prompt or not decode:
        raise RuntimeError("no llama.cpp performance receipt")
    return {
        "prompt_tokens": int(prompt[2]),
        "prompt_ms": float(prompt[1]),
        "decode_runs": int(decode[2]),
        "decode_ms": float(decode[1]),
        "decode_tokens_per_second": float(decode[3]),
    }


class LlamaProvider:
    def __init__(self, runtime, weights):
        self.runtime, self.weights = runtime.resolve(), weights.resolve()
        if file_hash(self.weights) != MODEL_SHA256:
            raise ValueError("unexpected GGUF digest")
        if file_hash(self.runtime / "llama-completion") != LLAMA_BINARY_SHA256:
            raise ValueError("unexpected llama-completion digest")

    def propose(self, history, output):
        tried = {trial["algorithm"] for trial in history}
        choices = {name: description for name, description in CHOICES.items() if name not in tried}
        if not choices:
            raise ValueError("all fixture strategies exhausted")
        options = "\n".join(f"{name}: {description}" for name, description in choices.items())
        prompt = (
            "<|im_start|>system\n"
            "You are a software performance engineer. Propose a single testable change using the "
            "available strategies. Return JSON with algorithm and reason keys.<|im_end|>\n"
            "<|im_start|>user\n"
            "Fixture: 2048 integers, 256 exact membership queries. A correct candidate must "
            "handle both present and absent values and reduce work against the existing linear scan. "
            "The review is independent. Choose the most useful untested hypothesis and explain "
            f"its tradeoff in at most twelve words.\nPrevious results: {json.dumps(history)}\n"
            f"Available choices:\n{options}\n<|im_end|>\n<|im_start|>assistant\n"
        )
        choice_rule = " | ".join(json.dumps(json.dumps(name)) for name in choices)
        grammar = (
            r'root ::= "{" ws "\"algorithm\"" ws ":" ws (' + choice_rule
            + r''') ws "," ws "\"reason\"" ws ":" ws "\"" [a-zA-Z0-9 ,.'()/-]+ "\"" ws "}" ws'''
            + '\n' + r'ws ::= [ \n\t]{0,4}' + '\n'
        )
        output.mkdir(parents=True, exist_ok=False)
        (output / "prompt.txt").write_text(prompt, encoding="utf-8")
        (output / "schema.gbnf").write_text(grammar, encoding="utf-8")
        run = run_isolated(
            [
                "/runtime/llama-completion", "--model", "/model.gguf", "--file", "/prompt",
                "--grammar-file", "/schema", "--no-display-prompt", "--no-conversation",
                "--no-warmup", "--ctx-size", "1024", "--threads", "4", "--n-predict", "96",
                "--temp", "0", "--gpu-layers", "0", "--perf",
            ],
            [
                (self.runtime, "/runtime", False), (self.weights, "/model.gguf", False),
                (output / "prompt.txt", "/prompt", False), (output / "schema.gbnf", "/schema", False),
            ],
            b"",
            Limits(60, 4 * 1024**3, 55),
            threads=True,
        )
        (output / "stdout.txt").write_text(run.stdout, encoding="utf-8")
        (output / "stderr.txt").write_text(run.stderr, encoding="utf-8")
        runtime_usage = {
            "exit_status": run.status, "termination": run.termination,
            "wall_seconds": run.wall_seconds,
            "cpu_seconds": run.cpu_seconds,
            "peak_rss_kib": run.peak_rss_kib,
            "context_tokens": 1024, "generation_token_cap": 96,
        }
        (output / "usage.json").write_text(json.dumps(runtime_usage, indent=2), encoding="utf-8")
        if run.status != 0:
            raise RuntimeError(f"llama.cpp exited with {run.status}, {run.termination}")
        if run.cpu_seconds is None or run.peak_rss_kib is None:
            raise RuntimeError("no per-process resource receipt")
        generation = run.stdout.strip().removesuffix(" [end of text]").strip()
        value = json.loads(generation)
        if (set(value) != {"algorithm", "reason"} or value["algorithm"] not in choices
                or not isinstance(value["reason"], str) or not 8 <= len(value["reason"]) <= 256):
            raise ValueError("model did not produce an admissible proposal")
        return value, {**runtime_usage, **inference_stats(run.stderr)}
