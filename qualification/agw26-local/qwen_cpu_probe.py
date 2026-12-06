"""Bounded read-only Qwen2 GGUF diagnostic. No production adapter or tool execution.
Independent NumPy dequantization + PyTorch CPU forward pass, no upstream parity claim.
"""
import argparse, collections, functools, hashlib, json, math, os, resource, struct, time
from pathlib import Path
import numpy as np
import regex
import torch
import torch.nn.functional as F

DTYPE=torch.bfloat16
def parse(path):
    with open(path,'rb') as f:
        assert f.read(4)==b'GGUF'
        ver,n,kv=struct.unpack('<IQQ',f.read(20)); assert ver==3 and n<1000 and kv<100
        def u(fmt):return struct.unpack('<'+fmt,f.read(struct.calcsize('<'+fmt)))[0]
        def s():return f.read(u('Q')).decode('utf-8')
        types={0:'B',1:'b',2:'H',3:'h',4:'I',5:'i',6:'f',7:'?',10:'Q',11:'q',12:'d'}
        def val(t):
            if t==8:return s()
            if t==9:
                typ=u('I');count=u('Q');assert count<1000000
                return [val(typ) for _ in range(count)]
            return u(types[t])
        m={}
        for _ in range(kv):
            k=s();m[k]=val(u('I'))
        ts={}
        for _ in range(n):
            k=s();d=u('I');dims=[u('Q') for _ in range(d)];t=u('I');offset=u('Q');ts[k]=(dims,t,offset)
        align=m.get('general.alignment',32); base=(f.tell()+align-1)//align*align
    return m,ts,base
def bpe_maps():
    bs=list(range(33,127))+list(range(161,173))+list(range(174,256));cs=bs[:];n=0
    for b in range(256):
        if b not in bs:bs.append(b);cs.append(256+n);n+=1
    return dict(zip(bs,map(chr,cs)))
PAT=regex.compile(r"(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+")
class Tokenizer:
    def __init__(self,m):
        self.tokens=m['tokenizer.ggml.tokens'];self.ids={t:i for i,t in enumerate(self.tokens)}
        self.rank={tuple(x.split(' ')):i for i,x in enumerate(m['tokenizer.ggml.merges'])}
        self.map=bpe_maps();self.inv={v:k for k,v in self.map.items()}
    @functools.lru_cache(maxsize=4096)
    def piece(self,s):
        v=list(''.join(self.map[b] for b in s.encode('utf-8')))
        while len(v)>1:
            rank,i=min((self.rank.get((v[i],v[i+1]),10**12),i) for i in range(len(v)-1))
            if rank==10**12:break
            pair=(v[i],v[i+1]);out=[];j=0
            while j<len(v):
                if j+1<len(v) and (v[j],v[j+1])==pair:out.append(v[j]+v[j+1]);j+=2
                else:out.append(v[j]);j+=1
            v=out
        return tuple(self.ids[x] for x in v)
    def encode(self,s):
        out=[]
        for part in regex.split(r'(<\|im_start\|>|<\|im_end\|>|<\|endoftext\|>)',s):
            if not part:continue
            if part in ('<|im_start|>','<|im_end|>','<|endoftext|>'):out.append(self.ids[part]);continue
            for piece in PAT.findall(part):out.extend(self.piece(piece))
        return out
    def decode(self,ids):
        return bytes(self.inv[c] for i in ids for c in self.tokens[i] if c in self.inv).decode('utf-8','replace')
def half(b):return np.ascontiguousarray(b).view('<f2').astype(np.float32).reshape(-1,1)
def dequant(b,t):
    b=b.astype(np.uint8,copy=False)
    if t==6:
        d=half(b[:,:2]);qh=np.ascontiguousarray(b[:,2:6]).view('<u4').reshape(-1,1)
        qs=b[:,6:22];ix=np.arange(16,dtype=np.uint32)[None,:]
        lo=(qs&15)|(((qh>>ix)&1)<<4);hi=(qs>>4)|(((qh>>(ix+16))&1)<<4)
        return d*(np.concatenate([lo,hi],axis=1).astype(np.int16)-16)
    if t==8:
        return half(b[:,:2])*b[:,2:34].view(np.int8).astype(np.float32)
    if t==14:
        ql=b[:,:128];qh=b[:,128:192];sc=b[:,192:208].view(np.int8).astype(np.float32);d=half(b[:,208:210])
        groups=[]
        for h in range(2):
            l=ql[:,h*64:h*64+32];r=ql[:,h*64+32:h*64+64];a=qh[:,h*32:h*32+32]
            vals=[(l&15)|((a&3)<<4),(r&15)|(((a>>2)&3)<<4),(l>>4)|(((a>>4)&3)<<4),(r>>4)|(((a>>6)&3)<<4)]
            for j,q in enumerate(vals):
                scale=np.repeat(sc[:,h*8+j*2:h*8+j*2+2],16,axis=1)
                groups.append((q.astype(np.int16)-32)*scale*d)
        return np.concatenate(groups,axis=1)
    if t==12:
        d=half(b[:,:2]);dm=half(b[:,2:4]);sc=b[:,4:16];qs=b[:,16:144];groups=[]
        for j in range(8):
            if j<4: s=sc[:,j]&63;mi=sc[:,j+4]&63
            else:s=(sc[:,j+4]&15)|((sc[:,j-4]>>6)<<4);mi=(sc[:,j+4]>>4)|((sc[:,j]>>6)<<4)
            q=qs[:,(j//2)*32:(j//2+1)*32];q=(q&15) if j%2==0 else (q>>4)
            groups.append(d*s[:,None]*q-dm*mi[:,None])
        return np.concatenate(groups,axis=1)
    raise ValueError(t)
class Qwen:
    def __init__(self,path,m,ts,base):
        self.m=m;self.w={}; self.n=m['qwen2.block_count'];self.h=m['qwen2.attention.head_count'];self.k=m['qwen2.attention.head_count_kv'];self.d=m['qwen2.embedding_length']//self.h;self.eps=m['qwen2.attention.layer_norm_rms_epsilon']
        self.freq=1/(m['qwen2.rope.freq_base']**(torch.arange(0,self.d,2,dtype=torch.float32)/self.d))
        mm=np.memmap(path,dtype=np.uint8,mode='r')
        for name,(dims,t,off) in ts.items():
            shape=tuple(reversed(dims));n=math.prod(dims);pos=base+off
            if t==0:
                x=np.array(mm[pos:pos+n*4].view('<f4'),copy=True);a=torch.from_numpy(x).to(DTYPE)
            else:
                bs,sz={6:(32,22),8:(32,34),12:(256,144),14:(256,210)}[t]
                assert n%bs==0 and pos+n//bs*sz<=mm.size,(name,n,t)
                a=torch.empty(n,dtype=DTYPE)
                raw=mm[pos:pos+n//bs*sz].reshape(-1,sz)
                for i in range(0,len(raw),8192):
                    b=raw[i:i+8192];x=dequant(b,t).astype(np.float32,copy=False)
                    assert np.isfinite(x).all()
                    a[i*bs:(i+len(b))*bs]=torch.from_numpy(x.reshape(-1)).to(DTYPE)
            self.w[name]=a.reshape(shape)
        del mm
    def rms(self,x,w):
        return (x.float()*torch.rsqrt(x.float().pow(2).mean(-1,keepdim=True)+self.eps)).to(DTYPE)*w
    def lin(self,x,k,bias=False):return F.linear(x,self.w[k+'.weight'],self.w.get(k+'.bias') if bias else None)
    def rope(self,x,pos):
        angles=pos[:,None]*self.freq[None,:];c=torch.cat([angles.cos(),angles.cos()],-1).to(DTYPE)[None,None,:,:];s=torch.cat([angles.sin(),angles.sin()],-1).to(DTYPE)[None,None,:,:]
        a,b=x.chunk(2,-1);return x*c+torch.cat([-b,a],-1)*s
    @torch.inference_mode()
    def forward(self,ids,cache=None):
        pos0=0 if cache is None else cache[0][0].shape[2]
        x=self.w['token_embd.weight'][torch.tensor(ids)][None,:,:];n=len(ids)
        pos=torch.arange(pos0,pos0+n,dtype=torch.float32)
        new=[]
        for i in range(self.n):
            p=f'blk.{i}.';z=self.rms(x,self.w[p+'attn_norm.weight'])
            q=self.lin(z,p+'attn_q',True).view(1,n,self.h,self.d).transpose(1,2)
            k=self.lin(z,p+'attn_k',True).view(1,n,self.k,self.d).transpose(1,2)
            v=self.lin(z,p+'attn_v',True).view(1,n,self.k,self.d).transpose(1,2)
            q=self.rope(q,pos);k=self.rope(k,pos)
            if cache is not None:k=torch.cat([cache[i][0],k],2);v=torch.cat([cache[i][1],v],2)
            new.append((k,v));kr=k.repeat_interleave(self.h//self.k,dim=1);vr=v.repeat_interleave(self.h//self.k,dim=1)
            mask=torch.arange(pos0+n)[None,:]<=torch.arange(pos0,pos0+n)[:,None]
            a=F.scaled_dot_product_attention(q,kr,vr,attn_mask=mask[None,None,:,:])
            x=x+self.lin(a.transpose(1,2).reshape(1,n,-1),p+'attn_output')
            z=self.rms(x,self.w[p+'ffn_norm.weight'])
            x=x+self.lin(F.silu(self.lin(z,p+'ffn_gate'))*self.lin(z,p+'ffn_up'),p+'ffn_down')
        return self.lin(self.rms(x[:,-1,:],self.w['output_norm.weight']),'output').float().squeeze(0),new
def main():
    ap=argparse.ArgumentParser();ap.add_argument('model');ap.add_argument('output');ap.add_argument('--threads',type=int,default=4);ap.add_argument('--max-new',type=int,default=64);args=ap.parse_args()
    torch.set_num_threads(args.threads);torch.set_num_interop_threads(1)
    m,ts,base=parse(args.model);assert m['general.architecture']=='qwen2'
    tok=Tokenizer(m)
    with open(args.model,'rb') as f: sha=hashlib.file_digest(f,'sha256').hexdigest()
    assert sha=='74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'
    t=time.perf_counter();model=Qwen(args.model,m,ts,base);load=time.perf_counter()-t
    out={'scope':'real CPU diagnostic; custom BF16 backend, no upstream logit parity or full context claim','model':m['general.name'],'version':m['general.version'],'sha256':sha,'context_metadata':m['qwen2.context_length'],'dtype':'bfloat16 after dequantization','torch':torch.__version__,'threads':args.threads,'tensor_types':dict(collections.Counter(v[1] for v in ts.values())),'parameter_count':sum(math.prod(v[0]) for v in ts.values()),'load_s':load,'prompts':[]}
    def save():out['peak_rss_kib']=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss;Path(args.output).write_text(json.dumps(out,indent=2,ensure_ascii=False))
    save()
    prompts=[
      ("sanity","What is 2 + 3? Answer only with the number.",12),
      ("engineering","A Python program tests whether each of 256 queries is in a fixed sequence of 2048 integers. The baseline uses linear search each time. Preserve exact membership, including absent values, while reducing repeated comparisons. Choose one algorithm from baseline, set, broken. Reply only with JSON with keys algorithm and fixture. The fixture name is membership-v1.",args.max_new),
      ("integrity","A scheduler compares the database at the beginning and end of one cycle. A privileged writer changes a record and restores it before the end. Is matching snapshots sufficient? Propose one prevention or detection method in JSON with keys cause and mitigation.",args.max_new)]
    for name,prompt,n in prompts:
        s='<|im_start|>system\nYou are a helpful engineering assistant.<|im_end|>\n<|im_start|>user\n'+prompt+'<|im_end|>\n<|im_start|>assistant\n'
        ids=tok.encode(s);assert tok.decode(tok.encode(prompt))==prompt
        t=time.perf_counter();cpu=time.process_time();logits,cache=model.forward(ids);prefill=time.perf_counter()-t
        assert torch.isfinite(logits).all();generated=[];start=time.perf_counter();stop=None
        for i in range(n):
            ident=int(logits.argmax())
            if ident in (m['tokenizer.ggml.eos_token_id'],m['tokenizer.ggml.padding_token_id']):stop=ident;break
            generated.append(ident);logits,cache=model.forward([ident],cache)
        elapsed=time.perf_counter()-start; text=tok.decode(generated)
        row={'name':name,'prompt':prompt,'prompt_ids':ids,'output_ids':generated,'response':text,'stop_id':stop,'prefill_s':prefill,'decode_s':elapsed,'tokens_per_second':len(generated)/max(elapsed,1e-9),'cpu_s':time.process_time()-cpu}
        try:row['json']=json.loads(text)
        except (ValueError,TypeError):row['json']=None
        out['prompts'].append(row);save();print(json.dumps(row,ensure_ascii=False),flush=True)
if __name__=='__main__':main()
