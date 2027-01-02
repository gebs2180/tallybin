/**
 * Days and years on the Eastern clock (America/New_York), which is how the app's dates about paying are promised.
 * Clock changes are why this isn't arithmetic on milliseconds: midnight Eastern is 05:00 or 04:00 UTC.
 */
const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});
const dayWords = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "long" });
const timeWords = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeStyle: "short" });

/** What an Eastern clock shows at `at`, as if it were UTC. */
function easternClock(at: number): number {
  const shown = Object.fromEntries(parts.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  const { year = 0, month = 1, day, hour, minute, second } = shown;
  return Date.UTC(year, month - 1, day, hour, minute, second) + (((at % 1000) + 1000) % 1000);
}

/**
 * The moment an Eastern clock shows `clock`. Twice, because the first guess can sit across a clock change. A time the
 * clocks skip in spring counts as an hour later, which the guess is.
 */
function fromEasternClock(clock: number): Date {
  const guess = clock - (easternClock(clock) - clock);
  const moment = clock - (easternClock(guess) - guess);
  return new Date(easternClock(moment) === clock ? moment : guess);
}

/** Midnight Eastern at the start of a "YYYY-MM-DD" day, or undefined when that isn't a real day. */
export function parseEasternDay(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const clock = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(clock).toISOString().slice(0, 10) === value ? fromEasternClock(clock) : undefined;
}

/**
 * The same time of day on the Eastern clock 12 calendar months later. A year from February 29 ends on March 1, not
 * February 28: nobody gets less than 12 months.
 */
export function twelveMonthsAfter(start: Date): Date {
  const clock = new Date(easternClock(start.getTime()));
  clock.setUTCFullYear(clock.getUTCFullYear() + 1);
  return fromEasternClock(clock.getTime());
}

/** "March 15, 2027", with the time when it isn't midnight: "April 4, 2027, 4:00 AM Eastern". */
export function easternWords(at: Date): string {
  const day = dayWords.format(at);
  return easternClock(at.getTime()) % 86_400_000 === 0 ? day : `${day}, ${timeWords.format(at)} Eastern`;
}
