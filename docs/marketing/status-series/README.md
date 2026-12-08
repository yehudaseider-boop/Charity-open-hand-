# Givezy WhatsApp Status series (charities)

Short vertical videos for Yehuda's WhatsApp Status, for charities that have saved his number. The orange petal hosts
every episode ("Givezy · Ep N"). Planned: 10 episodes, 2 a week from launch. Made 08/12/2026 (pilot, Ep 1 and 2).
Nothing posted yet. Log line in the Givezy team file, 08/12/2026.

## What is here

| Path | What |
| --- | --- |
| `out/givezy-ep1.mp4`, `out/givezy-ep2.mp4` | Finished 1080x1920 videos with sound |
| `out/*-whatsapp.mp4` | 720 wide copies under 1 MB, for Status |
| `series.html` | The source: `?ep=1` or `?ep=2`. Everything is drawn from time `t` (CMO motion method) |
| `clips/host-wave.mp4`, `clips/host-shrug.mp4` | The host petal clips (Higgsfield, Seedance 2.0 Mini, 9:16 720p). Reusable in every episode |
| `audio/` | Voiceover (Ainsley, a stand-in), music beds, final mixes, and the four voice tests |
| `img/`, `fonts/` | Real app screens (sample charity), dashboard rows (demo dashboard, made-up donors), logo, fonts |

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

- **Voice.** The stock voices are not reliably South African. Plan: clone a South African woman's voice (with her
  permission) for every episode, and optionally Yehuda's voice for founder moments. Re-voicing an episode costs under
  1 credit; scene timings follow the new read.
- **Ep 3 to 10.** About 150 to 200 Higgsfield credits.
- **Launch month.** The team file says January 2027, Yehuda said February. No episode names a month.
- The plush heart clip (gift with a red ribbon) was not used: red is not a Givezy colour. Remake without it.

## Rebuild or change an episode

The render tools are in the givezy-ultimate-cmo skill (`scripts/render.py`, `mix_audio.py`, `contact_sheet.py`).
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
