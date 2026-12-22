/* global document, window */
/**
 * The video as a function of time: seek(t) puts every part of the picture where it is at t seconds, so any frame can
 * be drawn on its own. render.mjs calls start() with the captured screens and the timeline, then seek() per frame.
 * Everything inside a .window is a screenshot of the app; the receipts, notes and invoice around it are drawn.
 */
const clamp = (value) => Math.min(1, Math.max(0, value));
const mix = (a, b, p) => a + (b - a) * p;
/** 0 before `from`, 1 after `from + length`, eased in between. */
function ease(t, from, length) {
  const p = clamp((t - from) / length);
  return p * p * (3 - 2 * p);
}
/** Fades in at `from` and out at `to`. */
const shown = (t, from, to, fade = 0.35) => ease(t, from, fade) * (1 - ease(t, to - fade, fade));

const stage = document.getElementById("stage");

function add(className, html = "") {
  const element = document.createElement("div");
  element.className = className;
  element.innerHTML = html;
  stage.append(element);
  return element;
}

function place(element, { x = 0, y = 0, scale = 1, turn = 0, alpha = 1, w, h }) {
  element.style.opacity = alpha;
  element.style.visibility = alpha > 0 ? "visible" : "hidden";
  element.style.transform = `translate(${x}px, ${y}px) rotate(${turn}deg) scale(${scale})`;
  if (w !== undefined) element.style.width = `${w}px`;
  if (h !== undefined) element.style.height = `${h}px`;
}

/** A view of the app: `x, y, w, h` on the video, `left, top` on the page, `zoom` from page to video pixels. */
const mixView = (a, b, p) => Object.fromEntries(Object.keys(a).map((key) => [key, mix(a[key], b[key], p)]));
const viewOf = ({ x, y, zoom, left, top, width, height }) => ({
  ...{ x, y, zoom, left, top },
  ...{ w: width * zoom, h: height * zoom },
});
/** A page box in video pixels, seen through a view. */
const onVideo = (view, box) => ({
  x: view.x + (box.x - view.left) * view.zoom,
  y: view.y + (box.y - view.top) * view.zoom,
  w: box.w * view.zoom,
  h: box.h * view.zoom,
});

const RECEIPTS = [
  {
    id: "tape",
    store: "Online order",
    item: "Label tape, 2 rolls",
    cost: "$18.99",
    pile: [60, 260, -11],
    to: "parkers",
  },
  { id: "racks", store: "Furniture store", item: "3 shoe racks", cost: "$44.97", pile: [440, 250, 9], to: "lakeview" },
  {
    id: "baskets",
    store: "Discount home store",
    item: "4 wire baskets",
    cost: "$55.96",
    pile: [70, 610, 7],
    to: "parkers",
  },
  {
    id: "hangers",
    store: "Big-box store",
    item: "12 slim hangers",
    cost: "$14.50",
    pile: [450, 640, -8],
    to: "lakeview",
  },
  {
    id: "turntables",
    store: "Big-box store",
    item: "2 turntables, 11 in",
    cost: "$31.98",
    pile: [260, 330, -4],
    to: "parkers",
  },
  { id: "bins", store: "Home goods store", item: "6 clear pantry bins", cost: "$89.94", pile: [250, 540, 5], to: null },
];
const FLY_ORDER = ["racks", "hangers", "turntables", "baskets", "tape"];
const KEPT = ["bins", "turntables", "tape"];
const NOTES = [
  "Return wire baskets, Parkers",
  "Label tape 18.99, billed?",
  "Pantry bins: which card?",
  "Shoe racks: back by when?",
];

window.start = async ({ scenes, screens, address, thumbnail }) => {
  const { shots, typed, logged, invoice } = screens;
  const at = Object.fromEntries(scenes.map((scene) => [scene.id, scene]));
  const updates = [];
  const images = [];

  /** An app window: `state(t)` names the screenshot, `view(t)` where it is, `alpha(t)` how visible. */
  function appWindow({ names, state, view, alpha, before }) {
    const frame = add("window");
    const pictures = Object.fromEntries(
      names.map((name) => {
        const image = document.createElement("img");
        image.decoding = "sync";
        image.src = `../out/screens/${name}.png`;
        image.style.width = `${shots[name].w}px`;
        images.push(image);
        frame.append(image);
        return [name, image];
      }),
    );
    updates.push((t) => {
      const a = alpha(t);
      const v = view(t);
      place(frame, { x: v.x - 2, y: v.y - 2, w: v.w + 4, h: v.h + 4, alpha: a });
      const now = state(t);
      const last = before?.(t);
      for (const [name, image] of Object.entries(pictures)) {
        const visible = name === now || name === last?.name;
        image.style.display = visible ? "block" : "none";
        if (!visible) continue;
        image.style.zIndex = name === now ? 1 : 0;
        image.style.opacity = name === now && last ? last.p : 1;
        image.style.transform = `translate(${-v.left * v.zoom}px, ${-v.top * v.zoom}px) scale(${v.zoom})`;
      }
    });
  }
  /** Colors a page box like a marker pen while alpha(t) is above zero. */
  function marker(view, box, alpha) {
    const element = add("marker");
    updates.push((t) => {
      const b = onVideo(view, box);
      place(element, { x: b.x - 6, y: b.y - 3, w: b.w + 12, h: b.h + 6, alpha: alpha(t) });
    });
  }
  /** Rings a page box while alpha(t) is above zero. */
  function ring(view, box, alpha, pad = 8) {
    const element = add("ring");
    updates.push((t) => {
      const b = onVideo(view(t), box);
      const a = alpha(t);
      const grow = pad + (1 - a) * 14;
      place(element, { x: b.x - grow, y: b.y - grow, w: b.w + 2 * grow, h: b.h + 2 * grow, alpha: a });
    });
  }
  /** A finger tap on a page box at time `when`, near its right end so the label stays readable. */
  function tap(view, box, when) {
    const element = add("dot");
    updates.push((t) => {
      const b = onVideo(view(t), box);
      const down = ease(t, when - 0.15, 0.15) * (1 - ease(t, when, 0.2));
      place(element, {
        x: b.x + b.w * 0.86,
        y: b.y + b.h / 2 + (1 - ease(t, when - 0.55, 0.4)) * 90,
        scale: 1 - 0.3 * down,
        alpha: 0.85 * shown(t, when - 0.55, when + 0.5, 0.25),
      });
    });
  }
  function title(text, from, to, number) {
    const element = add("title", number ? `<b>${number}</b><span>${text}</span>` : `<span>${text}</span>`);
    updates.push((t) => place(element, { y: 20 + (1 - ease(t, from, 0.4)) * 24, alpha: shown(t, from, to, 0.3) }));
  }
  const receipt = (data, paid = "Paid by card") =>
    add(
      "receipt",
      `<div><p class="store">${data.store}</p><p class="item">${data.item}</p><p class="cost">${data.cost}</p><p class="paid">${paid}</p></div>`,
    );

  const { problem, ledger, log, mark, returns, bill, end } = at;

  // --- Titles -------------------------------------------------------------------------------------------------------
  const question = problem.lines[2].start;
  title(problem.screen[0], 0.2, question);
  title(problem.screen[1], question, problem.end);
  title(ledger.screen[0], ledger.start, ledger.end);
  title(log.screen[0].slice(2), log.start, log.end, "1");
  title(mark.screen[0].slice(2), mark.start, mark.end, "2");
  title(returns.screen[0], returns.start, returns.end);
  const copyAt = bill.lines[2].start + 0.5;
  title(bill.screen[0].slice(2), bill.start, copyAt - 0.4, "3");
  title(bill.screen[1], copyAt - 0.4, bill.end, "3");

  // --- The notes app ------------------------------------------------------------------------------------------------
  const notes = add("notes", `<h2>Notes</h2>${NOTES.map((line) => `<p>${line}</p>`).join("")}`);
  updates.push((t) => {
    const said = problem.lines[1];
    const enter = ease(t, said.start - 0.4, 0.5);
    place(notes, {
      x: 930 + (1 - enter) * 60,
      y: 220,
      alpha: enter * (1 - ease(t, problem.end - 0.35, 0.35)),
    });
    [...notes.querySelectorAll("p")].forEach((line, i) => {
      const from = said.start + 0.3 + (i * (said.end - said.start - 0.9)) / 3;
      line.style.opacity = ease(t, from, 0.3);
      const asked = question + (i === 3 ? 1.5 : 0.2);
      line.className = i >= 2 && t >= asked ? "on" : "";
    });
  });

  // --- The client list ----------------------------------------------------------------------------------------------
  const flights = Object.fromEntries(
    FLY_ORDER.map((id, i) => [id, ledger.start + 0.7 + i * 0.42 + (i > 1 ? 0.35 : 0)]),
  );
  const LAND = 0.75;
  const clientsView = (t) => {
    const name = clientsState(t);
    const { boxes } = shots[name];
    const top = Math.min(boxes.parkers.y, boxes.lakeview.y) - 14;
    return viewOf({ x: 800, y: 270, zoom: 2.4, left: 12, top, width: 436, height: 252 });
  };
  function clientsState(t) {
    if (t < flights.hangers + LAND) return "clients-0";
    return t < flights.tape + LAND ? "clients-1" : "clients-2";
  }
  const clientsAlpha = (t) => shown(t, ledger.start, ledger.end + 0.1);
  appWindow({
    names: ["clients-0", "clients-1", "clients-2"],
    state: clientsState,
    view: clientsView,
    alpha: clientsAlpha,
  });
  // The app lists the client changed last first, so a row's place depends on the picture shown.
  for (const [client, last, name] of [
    ["lakeview", "hangers", "clients-1"],
    ["parkers", "tape", "clients-2"],
  ]) {
    const from = flights[last] + LAND;
    // The window cuts the row's empty right side, so the ring stops before it.
    const row = { ...shots[name].boxes[client], w: 412 };
    ring(clientsView, row, (t) => shown(t, from - 0.1, Math.min(from + 1.1, ledger.end)), 0);
  }

  // --- The form -----------------------------------------------------------------------------------------------------
  const FORM = { x: 860, zoom: 2, left: 4, width: 472 };
  const saveAt = log.lines[3].start + 0.35;
  const datedAt = log.lines[2].start + 1.5;
  const formBoxes = shots["form-0"].boxes;
  const formTop = viewOf({ ...FORM, y: 205, top: formBoxes.heading.y - 14, height: 411 });
  const saveTop = formBoxes.save.y - 262;
  const formEnd = viewOf({ ...FORM, y: 205, top: saveTop, height: 318 });
  const turnAt = log.lines[2].start - 0.2;
  const typeFrom = log.lines[1].start;
  const typeFor = turnAt - 0.35 - typeFrom;
  const fields = ["item", "cost", "store", "card"];
  const typedAt = typed.map((field, i) => {
    const first = typed.indexOf(field);
    const count = typed.filter((other) => other === field).length;
    return typeFrom + (typeFor / 4) * (fields.indexOf(field) + 0.1 + (0.6 * (i - first)) / count);
  });
  const formState = (t) => `form-${typedAt.filter((time) => time <= t).length}`;
  const last = `form-${typed.length}`;
  const formAlpha = (t) => shown(t, log.start, saveAt + 0.55);
  // Two windows, not one scrolled: the hint between them names a card brand.
  appWindow({
    names: Array.from({ length: typed.length + 1 }, (_, i) => `form-${i}`),
    state: formState,
    view: () => formTop,
    alpha: (t) => (t < turnAt + 0.15 ? shown(t, log.start, turnAt + 0.15, 0.3) : 0),
  });
  appWindow({
    names: [last, "form-dated"],
    state: (t) => (t < datedAt ? last : "form-dated"),
    view: () => formEnd,
    alpha: (t) => (t < turnAt ? 0 : ease(t, turnAt, 0.3) * formAlpha(t)),
  });
  const { day } = shots["form-dated"].boxes;
  ring(
    () => formEnd,
    day,
    (t) => shown(t, turnAt + 0.4, saveAt - 0.6),
    2,
  );
  tap(() => formEnd, formBoxes.save, saveAt);

  // --- The client's page: saved, then each status changed -----------------------------------------------------------
  const page = shots["client-0"].boxes;
  const wide = viewOf({ x: 800, y: 205, zoom: 1.7, left: 12, top: page.heading.y - 16, width: 616, height: 484 });
  const close = viewOf({ x: 210, y: 215, zoom: 2.45, left: 14, top: page.row0.y - 38, width: 612, height: 332 });
  const clientView = (t) => mixView(wide, close, ease(t, saveAt + 1.7, 1));
  const steps = [0, 1, 2, 3].map((i) => {
    const line = mark.lines[1];
    return line.start + 0.5 + (i * (line.end + 0.9 - line.start - 0.5)) / 3;
  });
  appWindow({
    names: [0, 1, 2, 3, 4].map((i) => `client-${i}`),
    state: (t) => `client-${steps.filter((time) => time <= t).length}`,
    view: clientView,
    alpha: (t) => shown(t, saveAt + 0.3, mark.end + 0.1),
  });
  ring(clientView, page.row0, (t) => shown(t, saveAt + 0.9, mark.start), 0);
  steps.forEach((when, i) => {
    ring(clientView, page[`status${i}`], (t) => shown(t, when, when + 1.1, 0.2), 4);
    tap(clientView, page[`status${i}`], when);
  });

  // --- Every return on one list -------------------------------------------------------------------------------------
  const back = shots.returns.boxes;
  const returnsView = viewOf({
    x: 134,
    y: 215,
    zoom: 2.7,
    left: 14,
    top: back.heading.y - 14,
    width: 612,
    height: 300,
  });
  const returnsAlpha = (t) => shown(t, returns.start, returns.end + 0.1);
  appWindow({ names: ["returns"], state: () => "returns", view: () => returnsView, alpha: returnsAlpha });
  ["client", "store", "card", "day"].forEach((part, i) => {
    const said = returns.lines[i ? 1 : 0];
    const from = mix(said.start, said.end, [0.55, 0.12, 0.34, 0.6][i]);
    for (const row of [0, 1]) {
      marker(returnsView, back[`${part}${row}`], (t) => shown(t, from, returns.end));
    }
  });

  // --- What the client owes -----------------------------------------------------------------------------------------
  const keptAt = KEPT.map((_, i) => bill.lines[1].start + 0.1 + i * 0.75);
  const owesNames = ["owes-0", "owes-1", "owes-2", "owes-4", "owes-copied"];
  const changes = [...keptAt.map((time) => time + LAND), copyAt];
  const owesIndex = (t) => changes.filter((time) => time <= t).length;
  const owesOf = (i) => {
    const { card } = shots[owesNames[i]].boxes;
    return viewOf({
      x: 96,
      y: 260,
      zoom: 2.2,
      left: card.x - 4,
      top: card.y - 4,
      width: card.w + 8,
      height: card.h + 8,
    });
  };
  const owesView = (t) => {
    const i = owesIndex(t);
    const view = owesOf(i);
    if (i > 0) view.h = mix(owesOf(i - 1).h, view.h, ease(t, changes[i - 1], 0.3));
    return view;
  };
  const owesAlpha = (t) => shown(t, bill.start, bill.end + 0.1);
  appWindow({ names: owesNames, state: (t) => owesNames[owesIndex(t)], view: owesView, alpha: owesAlpha });
  const copyShot = shots["owes-4"].boxes;
  const total = { x: copyShot.card.x + 18, y: copyShot.card.y + 98, w: 136, h: 44 };
  // The total sits at the same place in the card in every state, so one box serves them all.
  const owesFixed = owesOf(3);
  ring(
    () => owesFixed,
    total,
    (t) => shown(t, changes[2], copyAt - 0.5),
    2,
  );
  tap(() => owesFixed, copyShot.copy, copyAt);

  const paste = invoice.split(/\r?\n/);
  const paper = add("invoice", `<h2>Your invoice</h2>${paste.map(() => "<p></p>").join("")}`);
  [...paper.querySelectorAll("p")].forEach((line, i) => (line.textContent = paste[i]));
  updates.push((t) => {
    const enter = ease(t, changes[2] + 0.35, 0.4);
    place(paper, { x: 980 + (1 - enter) * 50, y: 260, alpha: enter * (1 - ease(t, bill.end - 0.25, 0.35)) });
    [...paper.querySelectorAll("p")].forEach((line, i) => {
      const p = ease(t, copyAt + 0.7 + i * 0.14, 0.45);
      line.style.opacity = p;
      line.style.transform = `translateX(${(1 - p) * -260}px)`;
    });
  });

  // --- Receipts: into the pile, into the ledger, and the kept ones into the total -----------------------------------
  const highlight = { item: ".item", cost: ".cost", store: ".store", card: ".paid" };
  RECEIPTS.forEach((data, i) => {
    const element = receipt(data);
    const [px, py, turn] = data.pile;
    const drop = i * 0.5 - 0.2;
    updates.push((t) => {
      const fall = ease(t, drop, 0.55);
      const pos = { x: mix(-460, px, fall), y: py, turn: turn * fall, scale: 1, alpha: fall > 0 ? 1 : 0 };
      if (data.to) {
        const p = ease(t, flights[data.id], LAND);
        const target = onVideo(clientsView(t), shots[clientsState(t)].boxes[data.to]);
        pos.x = mix(pos.x, target.x + target.w * 0.45, p);
        pos.y = mix(pos.y, target.y + target.h * 0.3, p) - Math.sin(p * Math.PI) * 60;
        pos.turn *= 1 - p;
        pos.scale = mix(1, 0.2, p);
        pos.alpha *= 1 - ease(t, flights[data.id] + LAND * 0.8, 0.2);
      } else {
        const beside = ease(t, log.start - 0.2, 0.7);
        pos.x = mix(pos.x, 190, beside);
        pos.y = mix(pos.y, 330, beside);
        pos.turn *= 1 - beside;
        pos.scale = mix(1, 1.6, beside);
        const saved = ease(t, saveAt + 0.35, LAND);
        const row = onVideo(wide, page.row0);
        pos.x = mix(pos.x, row.x + 40, saved);
        pos.y = mix(pos.y, row.y + 20, saved);
        pos.scale = mix(pos.scale, 0.25, saved);
        pos.alpha *= 1 - ease(t, saveAt + 0.35 + LAND * 0.75, 0.25);
        const typing = t >= typeFrom && t < turnAt ? typed[typedAt.filter((time) => time <= t).length - 1] : null;
        for (const [field, selector] of Object.entries(highlight)) {
          element.querySelector(selector).classList.toggle("on", field === typing);
        }
      }
      place(element, pos);
    });
  });
  KEPT.forEach((id, i) => {
    const element = receipt(
      RECEIPTS.find((data) => data.id === id),
      "Kept",
    );
    const from = [
      [1010, 260],
      [1450, 260],
      [1230, 640],
    ][i];
    updates.push((t) => {
      const enter = ease(t, bill.start + 0.15 + i * 0.12, 0.4);
      const p = ease(t, keptAt[i], LAND);
      const target = onVideo(owesFixed, total);
      place(element, {
        x: mix(from[0], target.x + 40, p),
        y: mix(from[1] + (1 - enter) * 40, target.y, p) - Math.sin(p * Math.PI) * 60,
        scale: mix(1.1, 0.25, p),
        alpha: enter * (1 - ease(t, keptAt[i] + LAND * 0.8, 0.2)),
      });
    });
  });

  // --- The end ------------------------------------------------------------------------------------------------------
  const last4 = add(
    "end",
    `<p class="name">Bowerkeep</p><p class="what">${end.screen[1]}</p>
     <p class="join">${end.screen[2]}</p><p class="address">${address}</p><p class="free">${end.screen[3]}</p>`,
  );
  const cues = [0, 0.4, 1.2, 1.5, 1.8].map((wait) => end.start + wait);
  updates.push((t) => {
    place(last4, { alpha: ease(t, end.start, 0.35) });
    [...last4.children].forEach((line, i) => {
      const p = ease(t, cues[i], 0.5);
      line.style.opacity = p;
      line.style.transform = `translateY(${(1 - p) * 24}px)`;
    });
  });

  if (thumbnail) {
    updates.length = 0;
    stage.replaceChildren();
    add("thumb", `<p>${problem.screen[1].replace("? ", "?<br />")}</p><p>Bowerkeep</p>`);
    const { row0, row1 } = back;
    const view = viewOf({
      x: 96,
      y: 375,
      zoom: 2.6,
      left: 14,
      top: row0.y - 8,
      width: 612,
      height: row1.y + row1.h - row0.y + 16,
    });
    images.length = 0;
    appWindow({ names: ["returns"], state: () => "returns", view: () => view, alpha: () => 1 });
  }

  if (logged.item !== RECEIPTS.at(-1).item) throw new Error("The receipt and the captured form differ.");
  window.seek = (t) => updates.forEach((update) => update(t));
  await Promise.all([
    document.fonts.load("600 72px 'Atkinson Hyperlegible Next Variable'"),
    ...images.map((image) => image.decode()),
  ]);
  await document.fonts.ready;
};
