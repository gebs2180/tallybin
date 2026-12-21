/**
 * The narration, made on this computer with Kokoro-82M. The voice is a custom blend of two of the model's own
 * voices: it is nobody's recording and imitates nobody. Returns the samples of every line, scene by scene.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { env, Tensor } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";

import { SCENES } from "./script.mjs";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const BLEND = { af_heart: 0.65, af_bella: 0.35 };
const SPEED = 0.96;
export const RATE = 24000;

const voices = join(dirname(fileURLToPath(import.meta.resolve("kokoro-js"))), "..", "voices");

function blendedVoice() {
  const parts = Object.entries(BLEND).map(([name, share]) => {
    const bytes = readFileSync(join(voices, `${name}.bin`));
    return { share, values: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4) };
  });
  return parts[0].values.map((_, i) => parts.reduce((sum, part) => sum + part.share * part.values[i], 0));
}

/** The samples without the silence the model adds at both ends, so a line's time is when the words are heard. */
function trim(samples) {
  const loud = (value) => Math.abs(value) > 0.01;
  const pad = Math.round(RATE * 0.04);
  const from = Math.max(0, samples.findIndex(loud) - pad);
  return samples.slice(from, Math.min(samples.length, samples.findLastIndex(loud) + pad));
}

export async function makeVoice(cacheDir) {
  env.cacheDir = cacheDir;
  const tts = await KokoroTTS.from_pretrained(MODEL, { dtype: "fp32", device: "cpu" });
  const voice = blendedVoice();
  // kokoro-js only takes a voice by name. Its generate() ends here, so this is where the blend goes in: the model
  // reads one 256-number row of the voice, picked by the length of the text.
  tts.generate_from_ids = async (input_ids) => {
    const row = 256 * Math.min(Math.max(input_ids.dims.at(-1) - 2, 0), 509);
    const { waveform } = await tts.model({
      input_ids,
      style: new Tensor("float32", voice.slice(row, row + 256), [1, 256]),
      speed: new Tensor("float32", [SPEED], [1]),
    });
    return waveform.data;
  };
  const lines = [];
  for (const scene of SCENES) {
    const spoken = [];
    for (const line of scene.lines) {
      // Written as one word, the name comes out close to "Taliban".
      const text = line.say.replace(/tallybin/gi, "tally bin");
      spoken.push(trim(await tts.generate(text, { voice: "af_heart" })));
    }
    lines.push(spoken);
  }
  return lines;
}
