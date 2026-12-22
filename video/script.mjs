/**
 * The words of the video: what the voice says (`say`), what the captions show when that differs (`caption`), and the
 * short text burned into the picture (`screen`). The scenes' pictures are in stage/stage.js, timed from these lines.
 */

/** Read from wrangler.jsonc's preview APP_URL by render.mjs, which refuses to render if the two differ. */
export const ADDRESS = "bowerkeep.autoshed.app";

export const SCENES = [
  {
    id: "problem",
    show: "Drawn receipts drop into a pile beside a notes app full of half-finished lines; the open questions light up.",
    screen: ["Receipts in a pile. Returns in your notes app.", "Which card was it? What still goes back?"],
    lines: [
      { say: "You buy the bins and baskets on your own card, then bill your client for what they keep." },
      { say: "The receipts end up in a pile, and the returns end up in your notes app." },
      { say: "Which card was it? And what still has to go back?" },
    ],
  },
  {
    id: "ledger",
    show: "The receipts fly out of the pile into two clients on the app's real client list. One receipt is left over.",
    screen: ["Bowerkeep: one product ledger for organizers"],
    lines: [{ say: "Bowerkeep keeps it all in one ledger, client by client." }],
  },
  {
    id: "log",
    show: "The leftover receipt sits beside the real purchase form while its item, cost, store and card are typed in, then a return-by day. Saved, it is at the top of the client's list.",
    screen: ["1 Log it at the store"],
    lines: [
      { say: "Step one: log it at the store." },
      { say: "Type in the item, the cost, the store, and the card you used." },
      { say: "If it might go back, add the day to return it by." },
      { say: "Save it, and it's on that client's list." },
    ],
  },
  {
    id: "mark",
    show: "The real client page: each item's status is changed from Undecided to Kept or To return.",
    screen: ["2 Mark what stays and what goes back"],
    lines: [
      { say: "Step two: mark what stays, and what goes back." },
      { say: "After the session, mark each item as kept, or to return." },
    ],
  },
  {
    id: "returns",
    show: "The real To return page, with the clients, the store, the card and the return-by day highlighted in turn.",
    screen: ["Every return on one list"],
    lines: [
      { say: "Everything going back is on one list, for all your clients." },
      { say: "You see the store, the card, and the day to return it by." },
    ],
  },
  {
    id: "bill",
    show: "The kept items fly into the real “Client owes you for product” card and its total goes up. Copy for invoice is pressed and the copied text lands in a drawn invoice.",
    screen: ["3 See what the Parkers owe", "Copy the list into your own invoice"],
    lines: [
      { say: "Step three: see what the client owes you." },
      { say: "Bowerkeep adds up the items they kept." },
      { say: "Copy the list, and paste it into your invoice." },
    ],
  },
  {
    id: "end",
    show: "The name, what it is and the address of the early-access list.",
    screen: [
      "Bowerkeep",
      "A product ledger for professional organizers",
      "Join the early-access list",
      "Early access is free, by invitation",
      ADDRESS,
    ],
    lines: [
      { say: "Bowerkeep: a product ledger for professional organizers." },
      { say: "Early access is free, and by invitation." },
      {
        say: "Join the list at bowerkeep dot auto shed dot app.",
        caption: `Join the list at ${ADDRESS}.`,
      },
    ],
  },
];

/** Seconds of quiet: before a scene's first line, between lines, and after its last line (long enough to read). */
export const PAUSE = {
  before: 0.6,
  between: 0.35,
  after: { problem: 1.0, ledger: 1.6, log: 1.6, mark: 2.0, returns: 1.8, bill: 2.6, end: 3.5 },
};

/** Every scene with its start, end and lines' times, from the length of each spoken line (seconds). */
export function timeline(lengths) {
  let at = 0;
  return SCENES.map((scene, s) => {
    const start = at;
    at += PAUSE.before;
    const lines = scene.lines.map((line, i) => {
      if (i > 0) at += PAUSE.between;
      const from = at;
      at += lengths[s][i];
      return { say: line.say, caption: line.caption ?? line.say, start: from, end: at };
    });
    at += PAUSE.after[scene.id];
    return { id: scene.id, show: scene.show, screen: scene.screen, start, end: at, lines };
  });
}
