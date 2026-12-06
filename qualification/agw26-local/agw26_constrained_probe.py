"""Real constrained token choice using the AGW26 diagnostic CPU backend.
Allowed set includes incorrect and inefficient alternatives; logits choose, not host.
"""
import json,sys,time,resource,hashlib,math
from pathlib import Path
import torch
from qwen_cpu_probe import parse,Tokenizer,Qwen
path=sys.argv[1]; out=Path(sys.argv[2])
torch.set_num_threads(4);torch.set_num_interop_threads(1)
with open(path,'rb') as f: assert hashlib.file_digest(f,'sha256').hexdigest()=='74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'
m,ts,base=parse(path); tok=Tokenizer(m); model=Qwen(path,m,ts,base)
prompt="A Python program tests whether each of 256 queries is in a fixed sequence of 2048 integers. The baseline uses linear search each time. Preserve exact membership, including absent values, while reducing repeated comparisons. Choose one algorithm from baseline, set, broken. Output a JSON object with algorithm and fixture (string membership-v1)."
chat='<|im_start|>system\nYou are a helpful engineering assistant.<|im_end|>\n<|im_start|>user\n'+prompt+'<|im_end|>\n<|im_start|>assistant\n'
pre=tok.encode(chat)
options=[json.dumps({'algorithm':a,'fixture':'membership-v1'},separators=(',',':')) for a in ('baseline','set','broken')]
seqs={s:tok.encode(chat+s) for s in options}
assert all(v[:len(pre)]==pre for v in seqs.values())
i=len(pre)
while len(set(v[i] for v in seqs.values()))==1:i+=1
prefix=next(iter(seqs.values()))[:i]
assert len(prefix)>len(pre)
t=time.perf_counter();cpu=time.process_time();logits,cache=model.forward(prefix)
choices={s:v[i] for s,v in seqs.items()};assert len(set(choices.values()))==3
scores={s:float(logits[k]) for s,k in choices.items()}
winner=max(scores,key=scores.get)
with open(path,'rb') as f:post=hashlib.file_digest(f,'sha256').hexdigest()
assert post=='74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'
result={'scope':'real model logits select among 3 grammar-valid alternatives; deterministic fixed suffix; not free-form JSON, no external tool calls','prompt':prompt,'prompt_ids':pre,'common_prefix_ids':prefix,'candidate_token_ids':choices,'candidate_logits':scores,'winner':winner,'wall_s':time.perf_counter()-t,'cpu_s':time.process_time()-cpu,'peak_rss_kib':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,'sha256':post}
out.write_text(json.dumps(result,indent=2));print(json.dumps(result))
