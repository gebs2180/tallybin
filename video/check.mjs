/**
 * Checks the rendered video: length, size and codecs, a full decode, blank or frozen pictures, loudness, and what a
 * speech-to-text model hears against the script. Saves stills to out/stills/ to look at.
 *
 *   npm --prefix video run check
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { env, pipeline } from "@huggingface/transformers";
import ffmpeg from "ffmpeg-static";

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const scenes = JSON.parse(readFileSync(path("out/timeline.json"), "utf8"));
const video = path("out/bowerkeep.mp4");
const problems = [];

/** Runs ffmpeg and returns [what it printed, its standard output]. */
function run(...args) {
  const result = spawnSync(ffmpeg, ["-hide_banner", "-nostats", ...args], { maxBuffer: 2 ** 28 });
  const text = result.stderr.toString();
  if (result.status !== 0) throw new Error(text);
  return [text, result.stdout];
}

for (const file of [video, path("out/bowerkeep-silent.mp4")]) {
  const [text] = run("-i", file, "-vf", "blackdetect=d=0.2,freezedetect=n=0.0003:d=4", "-f", "null", "-");
  console.info(
    text.match(/^.*(Duration|Stream #0:\d.*(Video|Audio): (h264|aac)|blackdetect|freeze_|frame=).*$/gm).join("\n"),
  );
  const [, hours, minutes, seconds] = text.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const length = hours * 3600 + minutes * 60 + Number(seconds);
  if (length < 60 || length > 90) problems.push(`${file} is ${length} seconds long`);
  if (!/Video: h264.* 1920x1080/.test(text)) problems.push(`${file} is not H.264 at 1920x1080`);
  if (/black_start/.test(text)) problems.push(`${file} has black frames`);
}

const [loudness] = run("-i", video, "-af", "ebur128=peak=true", "-vn", "-f", "null", "-");
console.info(loudness.slice(loudness.lastIndexOf("Summary:")));

rmSync(path("out/stills"), { recursive: true, force: true });
mkdirSync(path("out/stills"), { recursive: true });
run("-i", video, "-vf", "fps=1", "-q:v", "2", `${path("out/stills/")}%02d.jpg`);

env.cacheDir = path(".cache");
const [, pcm] = run("-i", video, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-");
const samples = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
const hear = await pipeline("automatic-speech-recognition", "onnx-community/whisper-base.en_timestamped", {
  dtype: "fp32",
});
const words = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
for (const line of scenes.flatMap((scene) => scene.lines)) {
  const from = Math.max(0, line.start - 0.15);
  const heard = await hear(samples.slice(from * 16000, (line.end + 0.25) * 16000));
  const same = words(heard.text) === words(line.say) || words(heard.text) === words(line.caption);
  console.info(`${same ? "same" : "DIFF"} ${line.start.toFixed(1)}-${line.end.toFixed(1)} ${line.say}`);
  if (!same) console.info(`     heard: ${heard.text.trim()}`);
}
console.info(
  problems.length ? `Problems:\n${problems.join("\n")}` : "No problems with length, size, codec or black frames.",
);
if (problems.length) process.exitCode = 1;
