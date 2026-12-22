import { Form, useNavigation } from "react-router";

import { Button } from "~/components/ui/button";
import { site } from "~/lib/site";

/** Shown while any sample data is left. "Clear sample data" posts to the dashboard's action and lands there. */
export function SampleNotice() {
  const navigation = useNavigation();
  const clearing = navigation.state !== "idle" && navigation.formData?.get("intent") === "clear-sample";
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-accent p-4 text-accent-foreground sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm">
        <strong className="font-semibold">Sample data.</strong> The Parkers are made up, to show how {site.name} works.
        Try anything on them, then clear them when you add your own clients. Clearing removes the sample purchases, even
        ones you edited. Purchases you added yourself or moved to your own clients stay.
      </p>
      <Form method="post" action="/dashboard">
        <input type="hidden" name="intent" value="clear-sample" />
        <Button type="submit" variant="outline" size="sm" disabled={clearing}>
          {clearing ? "Clearing…" : "Clear sample data"}
        </Button>
      </Form>
    </div>
  );
}
