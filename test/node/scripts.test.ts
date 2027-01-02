import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

import { PASSWORD_LENGTH, wranglerTarget } from "../../scripts/create-admin.ts";
import { grantOptions, recordPurchase, type RunWrangler } from "../../scripts/grant-purchase.ts";
import { buildAdminSql } from "../../scripts/lib/admin-sql.ts";
import { nextSteps, renameApp, resetDeployTargets, TEMPLATE_SLUG, validateOptions } from "../../scripts/new-app.ts";
import { buildSeedSql, DEMO_EMAIL, generateDemoPassword } from "../../scripts/seed.ts";
import { createDevVars } from "../../scripts/setup-local.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const RENAMED_FILES = [
  "package.json",
  "package-lock.json",
  "wrangler.jsonc",
  "app/lib/site.ts",
  "DESIGN.md",
  "README.md",
  "AGENTS.md",
  "docs/deploy.md",
  "docs/ops/runbook.md",
];

/** Renaming can only be tested on the template itself: an app made from it has nothing left to rename. */
const inTemplate =
  (JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { name: string }).name === TEMPLATE_SLUG;

let workDir: string | undefined;

/** A scratch copy of the files new-app edits. */
function copyTemplate(): string {
  workDir = mkdtempSync(join(tmpdir(), "new-app-"));
  for (const file of RENAMED_FILES) {
    mkdirSync(dirname(join(workDir, file)), { recursive: true });
    cpSync(join(repoRoot, file), join(workDir, file));
  }
  return workDir;
}

afterEach(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
  workDir = undefined;
});

describe("new-app", () => {
  const options = { slug: "card-ledger", name: "Card Ledger", description: "Keep track of a card collection." };

  it.runIf(inTemplate)("renames the app everywhere it is named", () => {
    const root = copyTemplate();
    const changed = renameApp(root, options);
    expect(changed.sort()).toEqual([...RENAMED_FILES].sort());

    const read = (file: string) => readFileSync(join(root, file), "utf8");
    expect(JSON.parse(read("package.json"))).toMatchObject({ name: "card-ledger" });
    const lock = JSON.parse(read("package-lock.json")) as { name: string; packages: Record<string, { name?: string }> };
    expect(lock.name).toBe("card-ledger");
    expect(lock.packages[""]?.name).toBe("card-ledger");

    const wrangler = read("wrangler.jsonc");
    expect(wrangler).not.toContain("app-template");
    expect(wrangler).not.toContain("App Template");
    expect(wrangler).toContain('"name": "card-ledger"');
    expect(wrangler).toContain('"database_name": "card-ledger-preview"');
    expect(wrangler).toContain('"database_name": "card-ledger-production"');
    expect(wrangler).toContain("Card Ledger <");
    // A new app never deploys onto the template's preview host or database.
    expect(wrangler).not.toContain("template.autoshed.app");
    expect(wrangler).toContain('"pattern": "card-ledger.autoshed.app"');
    expect(wrangler).toContain('"APP_URL": "https://card-ledger.autoshed.app"');
    expect(wrangler).toContain('"database_id": "REPLACE_WITH_PREVIEW_DATABASE_ID"');
    expect(wrangler).toContain('"database_id": "REPLACE_WITH_PRODUCTION_DATABASE_ID"');

    // Its email goes out under its own name, through the same mail Worker.
    for (const env of ["preview", "production"]) {
      const { services, vars } = unstable_readConfig({ config: join(root, "wrangler.jsonc"), env });
      expect(services).toEqual([
        { binding: "MAIL", service: "autoshed-mail", entrypoint: "MailSender", props: { app: "card-ledger" } },
      ]);
      expect(vars.EMAIL_FROM).toBe("Card Ledger <noreply@autoshed.app>");
    }

    const site = read("app/lib/site.ts");
    expect(site).toContain('name: "Card Ledger",');
    expect(site).toContain('description: "Keep track of a card collection.",');
    expect(read("DESIGN.md")).not.toContain("App Template");

    const runbook = read("docs/deploy.md");
    expect(runbook).not.toMatch(/app-template|App Template|template\.autoshed\.app/);
    expect(runbook).toContain("https://card-ledger.autoshed.app/api/stripe/webhook");
    expect(runbook).toContain("wrangler d1 delete card-ledger-preview");

    const opsRunbook = read("docs/ops/runbook.md");
    expect(opsRunbook).not.toMatch(/app-template|App Template|template\.autoshed\.app/);
    expect(opsRunbook).toContain("wrangler tail card-ledger-preview");
    expect(opsRunbook).toContain("npm.cmd run smoke -- https://card-ledger.autoshed.app");

    const readme = read("README.md");
    expect(readme).toContain("# Card Ledger\n\nKeep track of a card collection.\n\nBuilt from");
    expect(readme).toContain("https://card-ledger.autoshed.app");
    expect(readme).not.toContain("The golden template every");
    expect(readme).toContain("https://github.com/gebs2180/app-template");

    const agents = read("AGENTS.md");
    expect(agents).toContain("This app is **Card Ledger** (`card-ledger`). Keep track of a card collection.");
    expect(agents).toContain("It started as a copy of `gebs2180/app-template`.");
    expect(agents).not.toContain("template.autoshed.app");
  });

  it.runIf(inTemplate)("doesn't rename a new value that contains a template one", () => {
    const root = copyTemplate();
    renameApp(root, { slug: "my-app-template", name: "My App Template $& Co" });
    const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");
    expect(wrangler).toContain('"pattern": "my-app-template.autoshed.app"');
    expect(wrangler).toContain('"database_name": "my-app-template-preview"');
    expect(wrangler).toContain("My App Template $& Co <");
    expect(readFileSync(join(root, "app/lib/site.ts"), "utf8")).toContain('name: "My App Template $& Co",');
  });

  it("resets the preview and production database ids, and keeps the local one", () => {
    const wrangler = [
      '"database_name": "app-template-local",',
      '"database_id": "00000000-0000-4000-8000-000000000000",',
      '"database_name": "app-template-preview",',
      "// From `npx wrangler d1 create app-template-preview`.",
      '"database_id": "11111111-2222-4333-8444-555555555555",',
      '"database_name": "app-template-production",',
      '"database_id": "66666666-7777-4888-9999-000000000000",',
    ].join("\n");
    expect(resetDeployTargets(wrangler).split("\n")).toEqual([
      '"database_name": "app-template-local",',
      '"database_id": "00000000-0000-4000-8000-000000000000",',
      '"database_name": "app-template-preview",',
      "// From `npx wrangler d1 create app-template-preview`.",
      '"database_id": "REPLACE_WITH_PREVIEW_DATABASE_ID",',
      '"database_name": "app-template-production",',
      '"database_id": "REPLACE_WITH_PRODUCTION_DATABASE_ID",',
    ]);
  });

  it.runIf(inTemplate)("refuses to run twice unless forced", () => {
    const root = copyTemplate();
    renameApp(root, options);
    expect(() => renameApp(root, { ...options, slug: "other-name" })).toThrow(/already named "card-ledger"/);
    expect(renameApp(root, { ...options, slug: "other-name" }, { force: true })).toContain("package.json");
  });

  it.each([
    ["Card-Ledger", "uppercase"],
    ["1cards", "leading digit"],
    ["cards-", "trailing dash"],
    ["card--ledger", "double dash"],
    ["app-template", "template slug"],
    ["template", "the template's preview host"],
    ["a".repeat(41), "too long"],
  ])("rejects the slug %s (%s)", (slug) => {
    expect(validateOptions({ slug, name: "Fine" })).not.toEqual([]);
  });

  it("rejects names that would break HTML or the email From header", () => {
    expect(validateOptions({ slug: "fine", name: 'Evil" <x@y>' })).not.toEqual([]);
    expect(validateOptions({ slug: "fine", name: "" })).not.toEqual([]);
    expect(validateOptions({ slug: "fine", name: "Fine", description: "x".repeat(101) })).not.toEqual([]);
  });

  it.each(["Pets, Inc", "Pets; Co", "Pets: Go", "Pets @ Home"])(
    "rejects the name %s: the mail Worker refuses it as a sender",
    (name) => {
      expect(validateOptions({ slug: "fine", name })).toEqual([expect.stringContaining(", ; : @")]);
    },
  );

  it("lists the databases to create", () => {
    expect(nextSteps(options)).toContain("npx wrangler d1 create card-ledger-preview");
  });
});

describe("setup-local", () => {
  it("fills in BETTER_AUTH_SECRET and leaves the other lines alone", () => {
    const example = "# comment\nBETTER_AUTH_SECRET=\nSTRIPE_SECRET_KEY=\n";
    expect(createDevVars(example, "generated$&secret")).toBe(
      "# comment\nBETTER_AUTH_SECRET=generated$&secret\nSTRIPE_SECRET_KEY=\n",
    );
  });

  it("works on the committed .dev.vars.example", () => {
    const example = readFileSync(join(repoRoot, ".dev.vars.example"), "utf8");
    expect(createDevVars(example, "s3cret")).toMatch(/^BETTER_AUTH_SECRET=s3cret$/m);
  });
});

describe("seed", () => {
  it("replaces the demo user and quotes every value", () => {
    const sql = buildSeedSql({ userId: "user-1", passwordHash: "salt:hash'quote", now: 1_700_000_000_000 });
    expect(sql).toContain(`DELETE FROM user WHERE email = '${DEMO_EMAIL}';`);
    expect(sql).toContain("'salt:hash''quote'");
    expect(sql.indexOf("DELETE FROM note")).toBeLessThan(sql.indexOf("DELETE FROM user"));
    expect(sql.match(/INSERT INTO note/g)).toHaveLength(2);
  });

  it("makes a demo password the app accepts", () => {
    // auth-config.server.ts imports app code that Node can't load directly, so read the constant from its source.
    const source = readFileSync(join(repoRoot, "app/lib/auth-config.server.ts"), "utf8");
    const min = Number(/export const MIN_PASSWORD_LENGTH = (\d+);/.exec(source)?.[1]);
    const max = Number(/export const MAX_PASSWORD_LENGTH = (\d+);/.exec(source)?.[1]);
    expect(min).toBe(15);
    const password = generateDemoPassword();
    expect(password.length).toBeGreaterThanOrEqual(min);
    expect(password.length).toBeLessThanOrEqual(max);
  });
});

describe("create-admin", () => {
  it("uses the app's password limits", () => {
    const source = readFileSync("app/lib/auth-config.server.ts", "utf8");
    expect(source).toContain(`MIN_PASSWORD_LENGTH = ${PASSWORD_LENGTH.min};`);
    expect(source).toContain(`MAX_PASSWORD_LENGTH = ${PASSWORD_LENGTH.max};`);
  });

  it("only targets a named environment or the local database", () => {
    expect(wranglerTarget(["--local"])).toEqual(["--local"]);
    expect(wranglerTarget(["--env", "preview"])).toEqual(["--remote", "--env", "preview"]);
    expect(wranglerTarget([])).toBeNull();
    expect(wranglerTarget(["--env", "staging"])).toBeNull();
  });

  it("quotes the address", () => {
    expect(buildAdminSql({ email: "o'neil@example.test", passwordHash: "h", now: 1 })).toContain(
      "'o''neil@example.test'",
    );
  });
});

describe("purchase:grant", () => {
  const email = "member@example.test";
  const paymentId = "pi_testOnly0000";
  const readBack = (status: string) =>
    JSON.stringify([
      {
        results: [
          { kind: "purchase", id: paymentId, payment: paymentId, product: "founding-year-2027", status, email },
        ],
      },
    ]);

  /** Stands in for Wrangler: keeps the arguments, and what the SQL file held while it ran. */
  function fakeWrangler(output: string, status = 0) {
    const calls: { args: readonly string[]; sql: string | null; file: string | null }[] = [];
    const run: RunWrangler = (args) => {
      const file = args.includes("--file") ? (args[args.indexOf("--file") + 1] ?? "") : null;
      calls.push({ args, file, sql: file === null ? null : readFileSync(file, "utf8") });
      return { status, stdout: file === null ? output : "" };
    };
    return { calls, run };
  }

  it("only targets a named environment or the local database, with --revoke in either place", () => {
    expect(grantOptions(["--env", "preview"])).toEqual({ target: ["--remote", "--env", "preview"], revoke: false });
    expect(grantOptions(["--revoke", "--local"])).toEqual({ target: ["--local"], revoke: true });
    expect(grantOptions(["--env", "production", "--revoke"])).toEqual({
      target: ["--remote", "--env", "production"],
      revoke: true,
    });
    for (const args of [
      [],
      ["--revoke"],
      ["--env", "staging"],
      ["--local", email],
      ["--revoke", "--revoke", "--local"],
    ])
      expect(grantOptions(args)).toBeNull();
  });

  it("takes --move, but not with --revoke", () => {
    expect(grantOptions(["--env", "preview", "--move"])).toEqual({
      target: ["--remote", "--env", "preview"],
      revoke: false,
      move: true,
    });
    for (const args of [["--move"], ["--move", "--move", "--local"], ["--move", "--revoke", "--local"]])
      expect(grantOptions(args)).toBeNull();
  });

  it("moves with both addresses in the temporary file only", () => {
    const { calls, run } = fakeWrangler(readBack("paid"));
    const from = "wrong-account@example.test";
    const outcome = recordPurchase({ target: ["--local"], revoke: false, move: true, from, to: email, paymentId, run });
    // The canned answer doesn't carry this run's time, so it reads as a payment that was already there.
    expect(outcome).toMatchObject({ ok: false, result: "already-there" });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.sql).toContain(from);
    expect(calls[0]?.sql).toContain(email);
    expect(existsSync(calls[0]?.file ?? "")).toBe(false);
    for (const call of calls)
      for (const typed of [from, email, paymentId]) expect(call.args.join(" ")).not.toContain(typed);
  });

  it("puts what was typed in a temporary file only, and removes it", () => {
    const { calls, run } = fakeWrangler(readBack("paid"));
    const outcome = recordPurchase({ target: ["--local"], revoke: false, email, paymentId, run });
    expect(outcome).toMatchObject({ ok: true, result: "recorded" });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.sql).toContain(paymentId);
    expect(existsSync(calls[0]?.file ?? "")).toBe(false);
    for (const call of calls) {
      expect(call.args.join(" ")).not.toContain(email);
      expect(call.args.join(" ")).not.toContain(paymentId);
    }
  });

  it("removes the file when Wrangler fails, and doesn't repeat the typed values", () => {
    const { calls, run } = fakeWrangler("", 1);
    let message = "";
    try {
      recordPurchase({ target: ["--local"], revoke: true, paymentId, run });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/wrangler/i);
    expect(message).not.toContain(paymentId);
    expect(calls).toHaveLength(1);
    expect(existsSync(calls[0]?.file ?? "")).toBe(false);
  });

  it("refuses anything but a pi_ payment id before running Wrangler", () => {
    const { calls, run } = fakeWrangler("");
    expect(() => recordPurchase({ target: ["--local"], revoke: false, email, paymentId: "cs_test_0000", run })).toThrow(
      /pi_/,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("FOUNDING_OFFER_URL in wrangler.jsonc", () => {
  it("is set in all three environments, to nothing or a Stripe payment link", () => {
    const values = [...readFileSync("wrangler.jsonc", "utf8").matchAll(/^\s*"FOUNDING_OFFER_URL": "(.*)"/gm)];
    expect(values).toHaveLength(3);
    for (const [, value] of values) expect(value).toMatch(/^(https:\/\/buy\.stripe\.com\/\S+)?$/);
  });
});
