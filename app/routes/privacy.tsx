/**
 * What Bowerkeep stores and why. Promises the code keeps: change this page with the schema (app/db/schema.ts, the
 * auth tables, USER_OWNED_TABLES) and the home page's privacy note.
 */
import { Link } from "react-router";

import { TextLink } from "~/components/text-link";
import { site } from "~/lib/site";
import { PRIVACY_EMAIL } from "~/lib/waitlist";

import type { Route } from "./+types/privacy";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Privacy · ${site.name}` }];
}

export default function Privacy() {
  const mail = (
    <a className="font-medium text-primary underline underline-offset-4" href={`mailto:${PRIVACY_EMAIL}`}>
      {PRIVACY_EMAIL}
    </a>
  );
  return (
    <article className="flex max-w-2xl flex-col gap-6 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Privacy</h1>
        <p className="text-muted-foreground">
          What {site.name} stores, why, and how to get it back or have it deleted. Last changed January 2, 2027.
        </p>
      </header>

      <Section title="If you have an account">
        <p>We store:</p>
        <ul className="list-disc pl-5">
          <li>Your name, email address and a scrambled form (hash) of your password, never the password itself.</li>
          <li>
            Your signed-in sessions: when each started and ends, the network address and browser it came from, and a
            token that keeps you signed in. Sign-in attempts are counted by network address for a few minutes, to slow
            down password guessing.
          </li>
          <li>
            What you enter in the ledger: clients&apos; nicknames and project lines, the names you give your cards
            (never card numbers: the card field refuses more than four digits in a row), and each purchase&apos;s item,
            store, cost, card, dates and status.
          </li>
          <li>The sample client and purchases we add when you first sign in, until you clear them.</li>
          <li>Messages you send through the feedback box.</li>
          <li>How many days you have used {site.name} and the last one, not what you did on them.</li>
          <li>
            If we offer you the founding-member year: the date the offer first appeared to you, so your 14 days to
            decide don&apos;t change.
          </li>
        </ul>
        <p>
          Please don&apos;t enter clients&apos; full names, home addresses or anything else about them that you
          don&apos;t need. A nickname is enough.
        </p>
      </Section>

      <Section title="Why">
        <p>
          To run the ledger for you, to keep your account secure, and to find out whether organizers use it. We look at
          counts across all accounts (how many accounts, how many days they were used, how many clients and purchases
          exist), never at what you entered. We read your rows only if you ask us to help with a problem in them.
        </p>
        <p>We don&apos;t sell or share your data, show ads, or use it for anything else.</p>
      </Section>

      <Section title="Who else handles it">
        <p>
          Cloudflare hosts {site.name} and its database and runs the spam check on the early-access form. Resend sends
          our email (address confirmation, password resets, and your feedback messages to us). When something breaks,
          Sentry may receive the error&apos;s technical details, with addresses, names and what you entered removed.
          Nobody else, apart from Stripe if you pay.
        </p>
        <p>
          If you buy a founding-member year, you pay on Stripe&apos;s checkout page. Sold through Link, a Stripe
          company, is the merchant of record and handles your card and billing details under its own privacy terms; we
          never see your card number. Stripe tells us what we need to match your payment to your account: your name,
          email address, the amount and the date.
        </p>
      </Section>

      <Section title="Getting it back, and deleting it">
        <p>
          Your <TextLink to="/account">account page</TextLink> downloads everything stored about your account as one
          file, and deletes the account. Deleting it removes your clients, cards, purchases, feedback and sessions at
          once, and your early-access list entry with the same address. Anything else: email {mail}.
        </p>
        <p>
          If we stop running {site.name}, we email every account at least 30 days before, and the download keeps working
          until then. Then we delete everything.
        </p>
      </Section>

      <Section title="If you joined the early-access list">
        <p>
          We store your business email, your business name, city and answer if you added them, the date, and whether you
          came from a note from us. We use it to email you about early access, and delete it if you ask or if we stop.
          The{" "}
          <Link to="/#privacy" className="font-medium text-primary underline underline-offset-4">
            home page&apos;s privacy note
          </Link>{" "}
          has the details of the form, including its spam check.
        </p>
      </Section>

      <Section title="If you pay">
        <p>
          We keep a short record of each founding member, outside {site.name}: your email address, the date you paid,
          Stripe&apos;s reference for the payment, and when your year ends. We use it to honor your year and your price,
          and to answer questions about your payment. We keep it while your year runs and afterwards for as long as tax
          rules require records of sales.
        </p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}
