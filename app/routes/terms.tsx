/** Short terms for early access and the founding-member year. The wording is Zach's to change (legal); keep it plain and short. */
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
        <p className="text-muted-foreground">The short version. Last changed December 23, 2026.</p>
      </header>
      <ol className="flex list-decimal flex-col gap-3 pl-5">
        <li>
          <strong className="font-semibold">Who runs it.</strong> {site.name} is made by Autoshed, run by one developer
          in Ohio, for organizing businesses in the United States.
        </li>
        <li>
          <strong className="font-semibold">Early access is free until {site.name} becomes a paid app.</strong>{" "}
          We&apos;ll email you at least 30 days before that day. There&apos;s nothing to pay to use it until then, and
          no card is asked for. Nothing is ever charged unless you choose to pay.
        </li>
        <li>
          <strong className="font-semibold">The founding-member year.</strong> If we offer it to you, you can pay $99,
          once, plus any sales tax, for 12 months of {site.name}. The 12 months start on the day it becomes a paid app,
          not the day you pay. If it hasn&apos;t started by December 31, 2027, you can have your money back. It
          doesn&apos;t renew by itself and no card is kept for later. A month before it ends, we email you the price to
          renew; founding members keep the $99 price for as long as they renew each year.
        </li>
        <li>
          <strong className="font-semibold">Paying.</strong> Payment is taken on Stripe&apos;s checkout page. Sold
          through Link, a Stripe company, is the merchant of record: it charges your card, works out and collects any
          sales tax, and emails your receipt, under its own customer terms shown at checkout. Your card statement shows
          LINK.COM* AUTOSHED BOWERKEEP. We never see your card number.
        </li>
        <li>
          <strong className="font-semibold">Refunds.</strong> Changed your mind? Email the help address within 30 days
          of paying and we refund the full amount, no questions asked.{" "}
          <a
            className="font-medium text-primary underline underline-offset-4"
            href="https://support.link.com/questions/sold-through-link-refunds"
          >
            Link&apos;s own refund policy
          </a>{" "}
          also applies, and Link may refund some requests by itself, up to 60 days after you pay.
        </li>
        <li>
          <strong className="font-semibold">It&apos;s new and may break.</strong> {site.name} is a first version, run by
          one developer. It comes as it is, without a promise that it is always up or free of mistakes. Keep your own
          receipts, and check totals before you bill a client.
        </li>
        <li>
          <strong className="font-semibold">If we stop.</strong> If we stop running {site.name}, we email you at least
          30 days before, and you can download your data until then. If you paid for a year that we cut short, we refund
          the months you didn&apos;t get. We may close an account that is used to harm the service or other people.
        </li>
        <li>
          <strong className="font-semibold">Your data is yours.</strong> You can download it or delete your account at
          any time from your <TextLink to="/account">account page</TextLink>. The{" "}
          <TextLink to="/privacy">privacy page</TextLink> says what we store. Deleting your account doesn&apos;t refund
          a payment by itself: ask us within the 30 days.
        </li>
        <li>
          <strong className="font-semibold">Enter only what you need.</strong> Nicknames for clients, names for cards,
          never card numbers, passwords or clients&apos; home addresses. One account is for one organizing business.
          Questions go to the help address at the bottom of every page.
        </li>
      </ol>
    </article>
  );
}
