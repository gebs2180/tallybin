import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";

/** The founding-year offer. The payment happens on Stripe, so the link carries nothing about the account. */
export function FoundingOffer({ url, endsAt }: { url: string; endsAt: string }) {
  return (
    <section aria-labelledby="founding-heading">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 id="founding-heading" className="text-xl font-semibold">
              Founding year: $99, once
            </h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-6 text-sm lg:grid-cols-[2fr_1fr] lg:gap-12">
          <div className="flex max-w-prose flex-col gap-2">
            <p>You&apos;ve logged a real purchase, so this is open to you until {endsAt}.</p>
            <p>
              $99, plus any sales tax, pays for 12 months of Bowerkeep. The 12 months start the day it becomes a paid
              app; it&apos;s free until then.
            </p>
            <p>
              It doesn&apos;t renew by itself, and you can have your money back within 30 days. After that date a year
              is $120.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <Button asChild>
                <a href={url}>Pay $99 on Stripe</a>
              </Button>
              <TextLink to="/terms">Read the terms</TextLink>
            </div>
            <p className="text-muted-foreground">
              Pay with the email you use for Bowerkeep, so we can match your payment.
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
