import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

import { site } from "../../app/lib/site.ts";
import { NEW_ORIGIN, OLD_HOST } from "../../workers/old-host.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const preview = unstable_readConfig({ config: join(repoRoot, "wrangler.jsonc"), env: "preview" });

/** Every line in a folder that has the app's old name, as "path: line". */
function linesWithOldName(folder: string): string[] {
  return readdirSync(join(repoRoot, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .flatMap((entry) => {
      const path = join(entry.parentPath, entry.name);
      const name = relative(repoRoot, path).replaceAll("\\", "/");
      return [name, ...readFileSync(path, "utf8").split("\n")]
        .filter((line) => /tallybin/i.test(line))
        .map((line) => `${name}: ${line.trim()}`);
    });
}

describe("the app's name (renamed from Tallybin, 2026-12-21)", () => {
  it("is Bowerkeep", () => {
    expect(site.name).toBe("Bowerkeep");
  });

  it("leaves the old name in app/ and workers/ only where the old host is redirected", () => {
    expect([...linesWithOldName("app"), ...linesWithOldName("workers")]).toEqual([
      'workers/old-host.ts: export const OLD_HOST = "tallybin.autoshed.app";',
    ]);
  });

  it("is the sender's name in every environment", () => {
    for (const env of [undefined, "preview", "production"]) {
      const config = unstable_readConfig({ config: join(repoRoot, "wrangler.jsonc"), env });
      expect(config.vars.EMAIL_FROM, env ?? "local").toMatch(/^Bowerkeep </);
    }
  });
});

describe("the preview's hosts", () => {
  it("serves the app's address and the old one as custom domains", () => {
    expect(preview.vars.APP_URL).toBe("https://bowerkeep.autoshed.app");
    expect(preview.routes).toEqual([
      { pattern: "bowerkeep.autoshed.app", custom_domain: true },
      { pattern: "tallybin.autoshed.app", custom_domain: true },
    ]);
  });

  it("redirects the old host to APP_URL", () => {
    expect(NEW_ORIGIN).toBe(preview.vars.APP_URL);
    expect(OLD_HOST).toBe("tallybin.autoshed.app");
  });

  it("keeps the Worker and database names, which hold the data and secrets", () => {
    expect(preview.name).toBe("tallybin-preview");
    expect(preview.d1_databases[0]?.database_name).toBe("tallybin-preview");
  });
});
