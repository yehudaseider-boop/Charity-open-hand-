import sys, subprocess, numpy as np, re
def load(f):
    raw=subprocess.run(['ffmpeg','-v','error','-i',f,'-ac','1','-ar','16000','-f','s16le','-'],capture_output=True).stdout
    return np.frombuffer(raw,np.int16).astype(np.float32)/32768
def phrases(f):
    out=subprocess.run(['ffmpeg','-i',f,'-af','silencedetect=noise=-35dB:d=0.25','-f','null','-'],capture_output=True,text=True).stderr
    s=[float(x) for x in re.findall(r'silence_start: ([\d.]+)',out)]; e=[float(x) for x in re.findall(r'silence_end: ([\d.]+)',out)]
    starts=[0.0]+e; ends=s+[1e9]
    return [(a,b) for a,b in zip(starts,ends) if b-a>0.3]
def f0(x,sr=16000):
    fr=int(.04*sr); hop=int(.01*sr); vals=[]; cents=[]
    for i in range(0,len(x)-fr,hop):
        w=x[i:i+fr]*np.hanning(fr)
        if np.sqrt(np.mean(w**2))<0.02: continue
        ac=np.correlate(w,w,'full')[fr-1:]; lo,hi=int(sr/400),int(sr/90)
        k=lo+np.argmax(ac[lo:hi])
        if ac[k]/ac[0]>0.45: vals.append(sr/k)
        sp=np.abs(np.fft.rfft(w)); fq=np.fft.rfftfreq(fr,1/sr); cents.append((sp*fq).sum()/sp.sum())
    return (np.median(vals) if vals else 0, np.median(cents) if cents else 0)
for f in sys.argv[1:]:
    x=load(f); res=[]
    for a,b in phrases(f):
        seg=x[int(a*16000):int(min(b,len(x)/16000)*16000)]
        p,c=f0(seg); res.append((round(a,2),round(p),round(c)))
    ps=np.array([r[1] for r in res if r[1]>0]); cs=np.array([r[2] for r in res])
    print(f, 'phrases',len(res),'F0 med %.0f spread(max-min) %.0f sd %.1f | centroid sd %.0f'%(np.median(ps),ps.max()-ps.min(),ps.std(),cs.std()))
    print('   ',res)
