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
4:dict(vo='z4',c=dict(every=0,writing=2.4,givezy=5.59,words=6.47,personal=9.41,sorted=11.43,reply=12.49,end=14.84),
   ev=lambda V:[('stamp',1.6,.8),('stamp',V['writing']+.5,.45),('stamp',V['writing']+1.6,.7),('whoosh',V['givezy']-.05,.7),('stamp',V['personal'],.45),('ding',V['personal']+1,.35)]),
5:dict(vo='z5',c=dict(big=0.12,who=1.74,notus=3.03,givezy=4.16,never=7.8,sorted=9.67,reply=10.66,end=12.75),
   ev=lambda V:[('stamp',V['who']+.7,.8),('stamp',V['notus']+.05,.8),('whoosh',V['givezy']-.05,.7),('ding',V['givezy']+1.9,.3),('stamp',V['never']+.05,.6)]),
6:dict(vo='z6',c=dict(event=0,asks=1.07,read=2.97,slowly=5.23,twice=6.34,givezy=7.47,page=8.3,link=9.65,qr=10.3,scan=12.09,sorted=14.67,reply=15.61,end=17.79),
   ev=lambda V:[('stamp',V['asks']+.6,.8),('stamp',V['slowly']+.05,.5),('stamp',V['twice']+.05,.7),('whoosh',V['givezy']-.05,.7),('ding',V['scan']+1.1,.4)]),
7:dict(vo='z7',c=dict(month=0,who=2.57,didnt=3.36,givezy=4.59,see=5.42,gives=8.12,totals=9.5,drip=11.43,drop=12.62,sorted=14.14,reply=15.13,end=17.48),
   ev=lambda V:[('stamp',1.6,.8),('stamp',V['who']+.05,.45),('stamp',V['didnt']+.05,.6),('whoosh',V['givezy']-.05,.7),('stamp',V['totals']+.1,.5),('ding',V['drip'],.4)]),
8:dict(vo='z8',c=dict(live=0,big=2.21,tabs=3.51,bring=5.74,imports=7.07,sorted=11.27,reply=12.26,end=14.68),
   ev=lambda V:[('stamp',1.8,.8),('stamp',V['tabs']+.05,.7),('whoosh',V['bring']-.05,.7),('ding',V['imports']+.9,.3),('ding',V['imports']+1.35,.3),('ding',V['imports']+1.8,.3)]),
9:dict(vo='z9',c=dict(login=0.12,note=2.3,givezy=4.53,own=5.49,finance=8.64,fund=10.34,nobody=12.22,sorted=14.29,reply=15.3,end=17.4),
   ev=lambda V:[('stamp',1.6,.8),('stamp',V['note']+.4,.45),('stamp',V['note']+1.2,.7),('whoosh',V['givezy']-.05,.7),('stamp',V['nobody'],.5)]),
10:dict(vo='z10',c=dict(ten=0,all=1.29,feb=2.53,first=4.38,life=7.91,pct=8.9,reply=10.57,setup=11.4,end=13.01),pad=2.6,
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
