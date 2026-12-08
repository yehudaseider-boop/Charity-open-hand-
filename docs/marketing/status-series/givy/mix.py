# Mix one episode: Zoe's take at O=0.35, the series music bed under it, and sound effects on the cue times.
import sys, subprocess
O=.35
EP={
1:dict(vo="t3",c=dict(feb=0,donor=1.26,most=4.63,shoebox=6.05,sheet=6.95,weekend=7.65,givezy=9.7,approve=12.0,gets=12.75,sars=14.66,sorted=16.22,reply=17.14,end=19.15),
   ev=lambda V:[('paper',2.0,1),('paper',2.3,.5),('stamp',3.4,.8),('rustle',V['most'],.6),('stamp',V['shoebox'],.45),('stamp',V['sheet'],.45),('stamp',V['weekend']+.1,.7),('whoosh',V['givezy']+.15,.7),('ding',V['approve']+.15,.35),('ding',V['approve']+.43,.35),('ding',V['approve']+.71,.35),('stamp',V['sars']+.05,.55)]),
2:dict(vo='v21',c=dict(says=0,smith=1.72,which=3.37,four=4.24,givezy=5.71,how=8.72,when=9.78,sorted=10.71,reply=11.67,end=13.71),
   ev=lambda V:[('stamp',V['smith'],.6),('stamp',V['which']+.6,.8),('stamp',V['four']+.1,.7),('whoosh',V['givezy']-.05,.7),('ding',V['how'],.3),('ding',V['when'],.3)]),
3:dict(vo='v32',c=dict(remember=0,june=2.55,nobody=3.92,givezy=5.32,last=7.46,since=8.79,monthly=9.9,sorted=11.91,reply=12.87,end=15.07),
   ev=lambda V:[('stamp',V['june']+.5,.8),('stamp',V['nobody']+.05,.7),('whoosh',V['givezy']-.05,.7),('stamp',V['monthly']+.9,.5)]),
4:dict(vo='v41',c=dict(every=0,writing=2.36,givezy=5.39,words=6.21,personal=8.85,sorted=10.95,reply=11.86,end=13.79),
   ev=lambda V:[('stamp',1.6,.8),('stamp',V['writing']+.5,.45),('stamp',V['writing']+1.6,.7),('whoosh',V['givezy']-.05,.7),('stamp',V['personal'],.45),('ding',V['personal']+1,.35)]),
5:dict(vo='v50',c=dict(big=0,who=1.64,notus=2.84,givezy=3.95,never=7.31,sorted=9.11,reply=10.05,end=11.89),
   ev=lambda V:[('stamp',V['who']+.7,.8),('stamp',V['notus']+.05,.8),('whoosh',V['givezy']-.05,.7),('ding',V['givezy']+1.9,.3),('stamp',V['never']+.05,.6)]),
6:dict(vo='v62',c=dict(event=0,asks=1.14,read=3.18,slowly=5.51,twice=6.58,givezy=7.68,page=8.48,link=9.74,qr=10.32,scan=12.02,sorted=14.69,reply=15.72,end=17.87),
   ev=lambda V:[('stamp',V['asks']+.6,.8),('stamp',V['slowly']+.05,.5),('stamp',V['twice']+.05,.7),('whoosh',V['givezy']-.05,.7),('ding',V['scan']+1.1,.4)]),
7:dict(vo='v70',c=dict(month=0,who=2.52,didnt=3.31,givezy=4.62,see=5.44,gives=7.94,totals=9.2,drip=10.96,drop=11.98,sorted=13.51,reply=14.4,end=16.43),
   ev=lambda V:[('stamp',1.6,.8),('stamp',V['who']+.05,.45),('stamp',V['didnt']+.05,.6),('whoosh',V['givezy']-.05,.7),('stamp',V['totals']+.1,.5),('ding',V['drip'],.4)]),
8:dict(vo='v81',c=dict(live=0,big=2.19,tabs=3.43,bring=5.62,imports=6.97,sorted=10.72,reply=11.66,end=13.71),
   ev=lambda V:[('stamp',1.8,.8),('stamp',V['tabs']+.05,.7),('whoosh',V['bring']-.05,.7),('ding',V['imports']+.9,.3),('ding',V['imports']+1.35,.3),('ding',V['imports']+1.8,.3)]),
9:dict(vo='v92',c=dict(login=0,note=2.22,givezy=4.42,own=5.26,finance=8.27,fund=9.82,nobody=11.63,sorted=13.57,reply=14.56,end=16.43),
   ev=lambda V:[('stamp',1.6,.8),('stamp',V['note']+.4,.45),('stamp',V['note']+1.2,.7),('whoosh',V['givezy']-.05,.7),('stamp',V['nobody'],.5)]),
10:dict(vo='v101',c=dict(ten=0,all=1.2,feb=2.32,first=4.16,life=7.44,pct=8.31,reply=9.9,setup=10.7,end=12.12),pad=2.6,
   ev=lambda V:[('stamp',V['all']+.5,.8),('whoosh',V['feb']-.05,.7),('ding',V['life'],.35),('ding',V['pct'],.35)]),
}
EP[1]['c']=dict(feb=0,donor=1.26,most=4.63,shoebox=6.05,sheet=6.95,weekend=7.65,givezy=9.7,approve=12.0,gets=12.75,sars=14.66,sorted=16.22,reply=17.14,end=19.15)
n=int(sys.argv[1]);e=EP[n];V={k:v+O for k,v in e['c'].items()}
dur=V['end']+e.get('pad',2.4)
ev=e['ev'](V)
if 'sorted' in V: ev.append(('stamp',V['sorted']+.02,1.0))
ev+= [('whoosh',V['reply']-.1,.6),('ding',V['reply']+2.4,.3)]
S='/root/.claude/skills/synced/f8fe0a30-8194-43da-b169-8d5913361edd_b1906dc2-6d12-4c74-bd46-628d549e8d5b/givezy-ultimate-cmo/scripts'
subprocess.run(['python3',f'{S}/mix_audio.py','--music','audio/bed.mp3','--vo',f"audio/{e['vo']}.mp3@{O}",'--duration',f'{dur:.2f}','--music-db','-20','--out',f'audio/base{n}.m4a'],check=True,capture_output=True)
cmd=['ffmpeg','-v','error','-y','-i',f'audio/base{n}.m4a']
for s,_,_ in ev: cmd+=['-i',f'sfx/{s}.wav']
fl=[f'[{i}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume={v*.55},adelay={int(t*1000)}|{int(t*1000)}[s{i}]' for i,(s,t,v) in enumerate(ev,1)]
fl.append('[0:a]aformat=sample_rates=48000:channel_layouts=stereo[b]')
fl.append('[b]'+''.join(f'[s{i}]' for i in range(1,len(ev)+1))+f'amix=inputs={len(ev)+1}:normalize=0:duration=first,alimiter=limit=0.95[o]')
cmd+=['-filter_complex',';'.join(fl),'-map','[o]','-c:a','aac','-b:a','192k',f'audio/mix-ep{n}.m4a']
subprocess.run(cmd,check=True);print('mixed',n,round(dur,2))
