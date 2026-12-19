/** Short terms for early access. The wording is Zach's to change (legal); keep it plain and short. */
import { TextLink } from "~/components/text-link";
import { site } from "~/lib/site";

import type { Route } from "./+types/terms";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Terms · ${site.name}` }];
}

export default function Terms() {
  return (
    <article className="flex max-w-2xl flex-col gap-6 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Terms</h1>
        <p className="text-muted-foreground">The short version, for early access. Last changed December 19, 2026.</p>
      </header>
      <ol className="flex list-decimal flex-col gap-3 pl-5">
        <li>
          <strong className="font-semibold">Early access is free.</strong> There is nothing to pay, and no card is asked
          for. If {site.name} ever costs money, we tell you first, and nothing is charged unless you choose to pay.
        </li>
        <li>
          <strong className="font-semibold">It&apos;s new and may break.</strong> {site.name} is a first version, run by
          one developer. It comes as it is, without a promise that it is always up or free of mistakes. Keep your own
          receipts, and check totals before you bill a client.
        </li>
        <li>
          <strong className="font-semibold">Your data is yours.</strong> You can download it or delete your account at
          any time from your <TextLink to="/account">account page</TextLink>. The{" "}
          <TextLink to="/privacy">privacy page</TextLink> says what we store.
        </li>
        <li>
          <strong className="font-semibold">Enter only what you need.</strong> Nicknames for clients, names for cards,
          never card numbers, passwords or clients&apos; home addresses. One account is for one organizing business.
        </li>
        <li>
          <strong className="font-semibold">We may end early access.</strong> If we stop running {site.name}, we email
          you at least 30 days before, and you can download your data until then. We may close an account that is used
          to harm the service or other people.
        </li>
        <li>
          <strong className="font-semibold">Questions</strong> go to the help address at the bottom of every page.
        </li>
      </ol>
    </article>
  );
}
