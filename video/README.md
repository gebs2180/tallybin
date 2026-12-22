# Bowerkeep's demo video

A 76-second narrated video that shows a professional organizer what Bowerkeep does. Everything is made on this computer:
nothing is uploaded, and no account or paid service is used.

## Render it

Once per clone, from the repository root, after the app's own `npm install` and `npx playwright install chromium`:
`npm --prefix video ci`. Then the one command:

```
npm --prefix video run render
```

On Windows use `npm.cmd`. It builds the app, captures its screens from a local run with invented data, makes the
narration, draws every frame and encodes. The first run downloads the voice model (326 MB) from Hugging Face into
`.cache/`. Everything rendered goes to `out/`, which git ignores:

| File                          | What it is                             |
| ----------------------------- | -------------------------------------- |
| `out/bowerkeep.mp4`           | The video, 1920x1080 H.264, with voice |
| `out/bowerkeep-silent.mp4`    | The same picture without sound         |
| `out/bowerkeep-thumbnail.png` | The thumbnail                          |
| `script.md`, `bowerkeep.vtt`  | The script and captions (committed)    |

`npm --prefix video run check` then measures the length, codecs and loudness, compares what a speech-to-text model
hears with the script, and saves a still for every second to `out/stills/`. Add `-- --reuse` to the render command to
keep the last captured screens.

Dates in the picture follow the day of the render.

## Change it

- `script.mjs`: the words. The voice's length sets the length of each scene.
- `capture.spec.mjs`: the walk through the app that takes the screenshots, and the invented data.
- `stage/`: the animation, drawn from the time alone.
- `voice.mjs`: the voice. `render.mjs` puts it together.
- `youtube.md`: title options and the description.

A window in the video is always a screenshot of the app. The receipts, the notes and the invoice are drawn.

## What it is made with

| Part                       | Used for           | License                                                                                    |
| -------------------------- | ------------------ | ------------------------------------------------------------------------------------------ |
| Kokoro-82M                 | The voice          | Apache-2.0 (model); its voice files ship in the same repository and state no other license |
| kokoro-js                  | Runs the voice     | Apache-2.0                                                                                 |
| phonemizer.js              | Pronunciation      | Apache-2.0; contains eSpeak NG, which is GPL-3.0                                           |
| Transformers.js            | Speech-to-text     | Apache-2.0                                                                                 |
| Whisper base.en            | Speech-to-text     | Apache-2.0                                                                                 |
| FFmpeg                     | Encoding           | GPL-3.0, the build that the `ffmpeg-static` package downloads                              |
| Playwright                 | Screens and frames | Apache-2.0                                                                                 |
| Atkinson Hyperlegible Next | The font           | SIL Open Font License 1.1                                                                  |

The GPL covers the programs, not the video they make; none of them is shipped with the app. The voice is a blend of
two of Kokoro's stock voices, not a copy of a person we chose. The render has no music, and no picture or
icon from anywhere else.
