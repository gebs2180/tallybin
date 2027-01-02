/** From the invite note to the first purchase: what the pages and emails on that path tell a newcomer. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { WHO_RUNS_THIS_URL } from "~/components/who-runs-this";
import { verificationEmail, welcomeEmail } from "~/lib/emails";
import Home from "~/routes/home";
import SignUp from "~/routes/sign-up";

const CODE = "abcdefghjkmnpqrstuvwxyz234";

function render(path: string, Component: unknown, loaderData: Record<string, unknown>) {
  const Stub = createRoutesStub([
    { id: "page", path, Component: Component as never, HydrateFallback: () => null, loader: () => loaderData },
  ]);
  return renderToString(<Stub initialEntries={[path]} hydrationData={{ loaderData: { page: loaderData } }} />);
}

const signUpPage = (invite: string | null) =>
  render("/sign-up", SignUp, { redirectTo: "/dashboard", invite, minPasswordLength: 15, maxPasswordLength: 128 });

describe("the sign-up page", () => {
  it("tells someone with an invite what the app is, what they'll find in it and who runs it", () => {
    const html = signUpPage(CODE);
    expect(html).toContain("is open by invite.");
    expect(html).toContain("what you buy for each client and what still has to go back");
    expect(html).toContain("sample data");
    expect(html).toContain(`href="${WHO_RUNS_THIS_URL}"`);
  });

  it("says a code from the link can be left alone, and where to find a missing one", () => {
    expect(signUpPage(CODE)).toContain("Filled in from your link");
    const empty = signUpPage("");
    expect(empty).not.toContain("Filled in from your link");
    expect(empty).toContain("in the link you were sent");
  });

  it("says nothing of invites while anyone may sign up", () => {
    expect(signUpPage(null)).not.toMatch(/invite/i);
  });
});

describe("the home page", () => {
  it("has a way back in for people with an account, above the early-access form", () => {
    const html = render("/", Home, { source: "none", turnstileSiteKey: null, indexable: false });
    const link = html.search(/<a [^>]*href="\/sign-in"[^>]*>Sign in<\/a>/);
    expect(link).toBeGreaterThan(-1);
    expect(link).toBeLessThan(html.indexOf('id="waitlist"'));
  });
});

describe("the emails", () => {
  const url = "https://app.example.test/x";

  it("confirmation: says which browser to use before the link, in both versions", () => {
    const email = verificationEmail({ appName: "App", url });
    for (const body of [email.text, email.html]) {
      const advice = body.indexOf("the browser where you signed up");
      expect(advice).toBeGreaterThan(-1);
      expect(advice).toBeLessThan(body.indexOf(url));
    }
  });

  it("welcome: names the first thing to do before the link, in both versions", () => {
    const email = welcomeEmail({ appName: "App", url, canReply: true });
    for (const body of [email.text, email.html]) {
      const step = body.indexOf("add a client");
      expect(step).toBeGreaterThan(-1);
      expect(step).toBeLessThan(body.indexOf(url));
    }
  });
});
