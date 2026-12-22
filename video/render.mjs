/* global window */
/**
 * Renders the video: captures the app's screens, makes the narration, draws every frame and encodes. Also rewrites
 * script.md and bowerkeep.vtt, whose times come from the narration.
 *
 *   npm --prefix video run render              everything
 *   npm --prefix video run render -- --reuse   keep the last captured screens
 */
import { spawn } from "node:child_process";
import { cpus } from "node:os";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import ffmpeg from "ffmpeg-static";

import { ADDRESS, SCENES, timeline } from "./script.mjs";
import { makeVoice, RATE } from "./voice.mjs";

const FPS = 30;
/** Loudness of the narration, near what video sites play at. */
const LOUDNESS = "I=-16:TP=-1.5:LRA=11";

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const root = path("..");
const out = path("out/");
const fromRoot = createRequire(new URL("../package.json", import.meta.url));
const { chromium } = fromRoot("@playwright/test");
const prettier = fromRoot("prettier");

function run(command, args, { cwd = root, quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", quiet ? "ignore" : "inherit", "pipe"] });
    let errors = "";
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(errors) : reject(new Error(`${command} failed:\n${errors}`))));
  });
}

async function capture() {
  await run(process.execPath, ["node_modules/@react-router/dev/bin.cjs", "build", "--config", "vite.e2e.config.ts"], {
    quiet: true,
  });
  await run(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", "video/playwright.config.mjs"]);
}

/** One mono 16-bit WAV with every line at its time. */
function wav(samples) {
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => bytes.writeInt16LE(Math.round(Math.min(1, Math.max(-1, value)) * 32767), 44 + i * 2));
  return bytes;
}

function mixVoice(voice, scenes, length) {
  const all = new Float32Array(Math.ceil(length * RATE));
  scenes.forEach((scene, s) => scene.lines.forEach((line, i) => all.set(voice[s][i], Math.round(line.start * RATE))));
  return wav(all);
}

async function drawFrames(scenes, frameCount) {
  const screens = JSON.parse(readFileSync(path("out/screens/screens.json"), "utf8"));
  rmSync(path("out/frames"), { recursive: true, force: true });
  mkdirSync(path("out/frames"), { recursive: true });
  const browser = await chromium.launch();
  const open = async (thumbnail) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on("pageerror", (error) => console.error(error));
    await page.goto(pathToFileURL(path("stage/index.html")).href);
    await page.evaluate((data) => window.start(data), { scenes, screens, address: ADDRESS, thumbnail });
    return page;
  };
  const poster = await open(true);
  await poster.evaluate(() => window.seek(0));
  await poster.screenshot({ path: path("out/bowerkeep-thumbnail.png") });
  await poster.close();
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(8, Math.ceil(cpus().length / 2)) }, async () => {
      const page = await open(false);
      while (next < frameCount) {
        const frame = next++;
        await page.evaluate((t) => window.seek(t), frame / FPS);
        const name = `out/frames/${String(frame).padStart(5, "0")}.jpg`;
        await page.screenshot({ path: path(name), type: "jpeg", quality: 97 });
        if (frame % 300 === 0) console.info(`frame ${frame} of ${frameCount}`);
      }
    }),
  );
  await browser.close();
}

async function encode() {
  const silent = `${out}bowerkeep-silent.mp4`;
  await run(ffmpeg, [
    ...["-y", "-v", "error", "-framerate", `${FPS}`, "-i", `${out}frames/%05d.jpg`],
    ...["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"],
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"],
    ...["-c:v", "libx264", "-preset", "slow", "-crf", "16", "-movflags", "+faststart", silent],
  ]);
  // Measured first, then raised by one fixed amount, so the voice isn't pumped up and down.
  const measured = await run(ffmpeg, [
    ...["-hide_banner", "-i", `${out}narration.wav`],
    ...["-af", `loudnorm=${LOUDNESS}:print_format=json`, "-f", "null", "-"],
  ]);
  const m = JSON.parse(measured.slice(measured.lastIndexOf("{"), measured.lastIndexOf("}") + 1));
  const second =
    `loudnorm=${LOUDNESS}:linear=true:measured_I=${m.input_i}:measured_TP=${m.input_tp}` +
    `:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`;
  await run(ffmpeg, [
    ...["-y", "-v", "error", "-i", silent, "-i", `${out}narration.wav`, "-map", "0:v", "-map", "1:a", "-af", second],
    ...["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart"],
    `${out}bowerkeep.mp4`,
  ]);
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
const vttClock = (seconds) => `00:0${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;

async function writeScript(scenes) {
  const sections = scenes.map(
    (scene, i) =>
      `## ${i + 1}. ${clock(scene.start)} to ${clock(scene.end)}\n\n${scene.show}\n\n` +
      `On screen: ${scene.screen.map((text) => `“${text}”`).join(", ")}\n\n| Time | Voice |\n| --- | --- |\n` +
      scene.lines.map((line) => `| ${clock(line.start)} | ${line.say} |`).join("\n"),
  );
  const text =
    `# Storyboard and voiceover\n\nWritten by \`render.mjs\` from [script.mjs](script.mjs): edit that file, not this ` +
    `one. Times are minutes and seconds.\n\n${sections.join("\n\n")}\n`;
  const options = await prettier.resolveConfig(path("script.md"));
  writeFileSync(path("script.md"), await prettier.format(text, { ...options, parser: "markdown" }));
  const cues = scenes.flatMap((scene) => scene.lines);
  writeFileSync(
    path("bowerkeep.vtt"),
    `WEBVTT\n\n${cues.map((cue) => `${vttClock(cue.start)} --> ${vttClock(cue.end)}\n${cue.caption}\n`).join("\n")}`,
  );
}

const wrangler = readFileSync(path("../wrangler.jsonc"), "utf8");
if (!wrangler.includes(`"https://${ADDRESS}"`)) throw new Error(`${ADDRESS} is not in wrangler.jsonc.`);
mkdirSync(out, { recursive: true });
if (!process.argv.includes("--reuse") || !existsSync(path("out/screens/screens.json"))) await capture();
const voice = await makeVoice(path(".cache"));
const scenes = timeline(voice.map((lines) => lines.map((samples) => samples.length / RATE)));
const length = scenes.at(-1).end;
console.info(`${SCENES.length} scenes, ${length.toFixed(1)} seconds`);
writeFileSync(path("out/narration.wav"), mixVoice(voice, scenes, length));
writeFileSync(path("out/timeline.json"), JSON.stringify(scenes, null, 2));
await writeScript(scenes);
await drawFrames(scenes, Math.ceil(length * FPS));
await encode();
console.info(`Done: ${out}bowerkeep.mp4, bowerkeep-silent.mp4 and bowerkeep-thumbnail.png`);
