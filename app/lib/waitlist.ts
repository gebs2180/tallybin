/** Waitlist facts the page and the server share. */

/** Where deletion requests go. The address must receive mail before the page is launched. */
export const PRIVACY_EMAIL = "privacy@autoshed.app";

export const WAITLIST_LIMITS = { email: 254, businessName: 120, city: 80, trackingAnswer: 1000 } as const;

/** The page's one question, in the same words as the outreach note. */
export const TRACKING_QUESTION =
  "When you buy product for a client, how do you keep track of what was bought, what was returned, and to which card?";

/** Hidden field that people never see. A value in it means a script filled in the form. */
export const HONEYPOT_FIELD = "hp_check";

/** The field Cloudflare's Turnstile widget adds to the form. */
export const TURNSTILE_FIELD = "cf-turnstile-response";
