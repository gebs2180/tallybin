/** Captures the app's real screens: the end-to-end run's own local servers and fakes, with capture.spec.mjs. */
import { fileURLToPath } from "node:url";

import e2e from "../playwright.config.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const { baseURL } = e2e.projects[0].use;

export default {
  ...e2e,
  testDir: ".",
  testMatch: "capture.spec.mjs",
  outputDir: "out/capture",
  reporter: "list",
  timeout: 120_000,
  // Three pixels for each of the page's, so a zoomed-in screen stays sharp in the video.
  use: { ...e2e.use, baseURL, trace: "off", deviceScaleFactor: 3, colorScheme: "light" },
  projects: [{ name: "capture" }],
  webServer: e2e.webServer.map((server) => ({ ...server, cwd: root })),
};
