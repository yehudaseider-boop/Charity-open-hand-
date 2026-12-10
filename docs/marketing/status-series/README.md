# Givezy WhatsApp Status series (charities)

Short vertical videos for Yehuda's WhatsApp Status, for charities that have saved his number. The orange petal hosts
every episode ("Givezy · Ep N"). Planned: 10 episodes, 2 a week from launch. Made 08/12/2026 (pilot, Ep 1 and 2).
Nothing posted yet. Log line in the Givezy team file, 08/12/2026.

## Where the files are

Yehuda downloaded the finished videos (08/12/2026). The media and source files were taken out of the repository the
same day to keep it light; they are still in this folder's git history (commit 41e4599) if they're ever needed:
`out/` (finished MP4s and WhatsApp copies), `series.html` (the source, `?ep=1` / `?ep=2`), `clips/` (host petal clips:
Higgsfield Seedance 2.0 Mini, 9:16 720p, reusable in every episode), `audio/` (stand-in voice Ainsley, music beds,
mixes, four voice tests), `img/` and `fonts/`. Restore with `git checkout 41e4599 -- docs/marketing/status-series`.

## Episodes

1. **"From today, your donors can give in a few taps."** Host waves, then Find. Pick. Done. on real app screens,
   gifts landing in the dashboard, "Your page is ready", Reply to this status. Amapiano bed.
2. **"DONATION SMITH. Which Smith?"** Bank statement of Smiths, host shrugs, "Your bank statement won't tell you.
   Givezy will.", real dashboard rows under "Who gave. How. When.", Reply "Smith". Marimba bed.

Planned 3 to 10: February is s18A receipts month · Monthly donors you can see · We never touch your money ·
Saying thank you shouldn't take your whole Saturday · Founding spots (real number only) · "[Charity] asked for
this. It's built." (with their okay) · Month one (real numbers only). "Send me your logo" works as a founder
episode in Yehuda's own voice.

## Open decisions (Yehuda)

- **Voice: decided (Yehuda, 08/12/2026): Zoe.** A female preset voice on ElevenLabs v4 via Higgsfield, voice ID
  `d0374db1-44b9-4f05-939e-0a9ae9dbbe6a`, with direction tags at the start of every line, such as
  `[South African accent][excited]` (she is not South African without them). Use the same voice and tags in every
  episode. Ep 1 and 2 were re-voiced in Zoe on 08/12/2026 (about 1.4 credits for both) and sent to Yehuda
  (`givezy-ep1-zoe.mp4`, `givezy-ep2-zoe.mp4` and WhatsApp copies). Those files and Zoe's voice tracks were not
  added to the repository; the history copy (41e4599) still has the Ainsley versions. Zoe's timings, if they're ever
  rebuilt: Ep 1 voice placed at 0.6s, `V={hook:0,find:3.17,pick:4.17,done:5.09,lands:5.81,ready:8.28,reply:9.56,end:12.2}`,
  `DUR=15.4`, and the four Ep 1 scene cuts at `V.find`, `V.lands`, `V.ready` instead of fixed seconds; Ep 2 voice at
  0.35s, `?ep=2&dur=16.8&v={"donation":0,"smith":1.29,"which":2.21,"bank":3.28,"will":5.2,"gifts":6.36,"guess":9.83,"reply":11.12,"end":14.37}`.
  Zoe's lines are the same words as before, with `[South African accent][excited]` (Ep 2 opens `[puzzled, playful]`).
- **Ep 3 to 10.** About 150 to 200 Higgsfield credits.
- **Launch month: decided, February 2027** (Yehuda, 08/12/2026; no day set yet). No episode names a date until the day is set.
- The plush heart clip (gift with a red ribbon) was not used: red is not a Givezy colour. Remake without it.

## Rebuild or change an episode

Restore the files first (above). The render tools are in the givezy-ultimate-cmo skill (`scripts/render.py`, `mix_audio.py`, `contact_sheet.py`).
The clip frames are not stored; make them from the clips first:

```bash
mkdir -p frames/wave frames/shrug
ffmpeg -i clips/host-wave.mp4  -vf scale=540:-1 -q:v 3 frames/wave/%03d.jpg
ffmpeg -i clips/host-shrug.mp4 -vf scale=540:-1 -q:v 3 frames/shrug/%03d.jpg
python3 mix_audio.py --music audio/bed-amapiano.mp3 --vo audio/vo-ainsley.mp3@0.4 --duration 15.8 --out audio/mix-ep1.m4a
python3 render.py series.html --query "ep=1" --out out/givezy-ep1.mp4 --audio audio/mix-ep1.m4a
```

With a new voice: find its pauses (`ffmpeg -i vo.mp3 -af silencedetect=noise=-35dB:d=0.16 -f null -`) and set the
phrase start times in `series.html` (Ep 1: `V` in the Ep 1 block; Ep 2: `?v=` JSON or the default in the file).
