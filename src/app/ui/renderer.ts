import type { ChannelRole, DepoApi, Line, LiveLine, Problem, SessionState } from "../protocol.js";

/** The transcript screen. Everything it shows arrives through `window.depo`. */

const depo = (window as unknown as { depo: DepoApi }).depo;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const toggle = $<HTMLButtonElement>("toggle");
const status = $("status");
const clock = $("clock");
const alerts = $("alerts");
const scroller = $("scroll");
const transcript = $("transcript");
const latest = $("latest");
const pickers: Record<ChannelRole, HTMLSelectElement> = { mic: $("mic"), remote: $("remote") };
const vocab = $<HTMLInputElement>("vocab");

const NAMES: Record<ChannelRole, string> = { mic: "Your mic", remote: "Deposition app" };

const STATUS: Record<SessionState, string> = {
  idle: "Ready",
  starting: "Connecting…",
  listening: "Listening",
  stopping: "Getting the last words…",
};

let state: SessionState = "idle";
let startedAt = 0;
let blocker: string | undefined;
let error: { message: string; micSettings?: boolean } | undefined;
let problems: Problem[] = [];
let section: HTMLElement | undefined;
const live: Partial<Record<ChannelRole, HTMLElement>> = {};

// ---- Transcript ----

function hms(seconds: number): string {
  return new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 19);
}

function fill(el: HTMLElement, line: LiveLine): void {
  el.dataset.role = line.role;
  el.dataset.start = String(line.start);
  el.dataset.who = `${line.role}:${line.voice ?? ""}`;
  const [at, who, said] = el.children as unknown as [HTMLElement, HTMLElement, HTMLElement];
  at.textContent = hms(line.start);
  who.textContent = line.voice === undefined ? NAMES[line.role] : `${NAMES[line.role]}, voice ${line.voice}`;
  said.textContent = line.text;
}

function newTurn(): HTMLElement {
  const el = document.createElement("div");
  el.className = "turn";
  const who = document.createElement("div");
  who.className = "who";
  const at = document.createElement("div");
  at.className = "at";
  const said = document.createElement("p");
  said.className = "said";
  el.append(at, who, said);
  return el;
}

/** Puts a turn where it belongs in time: the two sides finish their lines independently. */
function place(el: HTMLElement): void {
  if (!section) return;
  const start = Number(el.dataset.start);
  let after = section.lastElementChild;
  while (after && (after === el || Number((after as HTMLElement).dataset.start ?? -1) > start)) {
    after = after.previousElementSibling;
  }
  if (after ? after.nextElementSibling !== el : section.firstElementChild !== el) {
    if (after) after.after(el);
    else section.prepend(el);
  }
}

/** Name the speaker only when it changes. */
function relabel(): void {
  let prev: string | undefined;
  // Only recent turns can move, so there is no need to walk a six-hour transcript.
  const recent = [...(section?.children ?? [])].slice(-12) as HTMLElement[];
  recent.forEach((el, i) => {
    if (i > 0 || recent.length < 12) el.classList.toggle("same", el.dataset.who !== undefined && el.dataset.who === prev);
    prev = el.dataset.who;
  });
}

const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60;

function changeTranscript(change: () => void): void {
  const follow = atBottom();
  change();
  relabel();
  if (follow) scroller.scrollTop = scroller.scrollHeight;
  latest.hidden = follow;
}

function addLine(line: Line): void {
  changeTranscript(() => {
    const el = newTurn();
    fill(el, line);
    place(el);
  });
}

function showLive(line: LiveLine): void {
  changeTranscript(() => {
    const el = live[line.role];
    if (!line.text) {
      el?.remove();
      delete live[line.role];
      return;
    }
    const turn = el ?? newTurn();
    turn.classList.add("live");
    fill(turn, line);
    live[line.role] = turn;
    place(turn);
  });
}

function newSection(): void {
  $("empty").hidden = true;
  section = document.createElement("section");
  section.className = "session";
  const h = document.createElement("h2");
  h.textContent = `Started ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  section.append(h);
  transcript.append(section);
}

scroller.addEventListener("scroll", () => {
  if (atBottom()) latest.hidden = true;
});
latest.addEventListener("click", () => {
  scroller.scrollTop = scroller.scrollHeight;
});

// ---- Warnings ----

function describe(p: Problem): string {
  if (p.kind === "no-audio") {
    return "No audio is reaching the app. Check that your mic and headphones are still connected, then stop and start again.";
  }
  if (p.kind === "went-silent") {
    const minutes = Math.floor(p.seconds / 60);
    const ago = minutes < 1 ? `${p.seconds} seconds` : minutes === 1 ? "1 minute" : `${minutes} minutes`;
    return p.role === "mic"
      ? `Your mic has been completely silent for ${ago}. Check that it isn't muted or unplugged.`
      : `The deposition app has been completely silent for ${ago}. Fine during a break. Otherwise, check that its speaker is still set to Depo Output.`;
  }
  return p.role === "mic"
    ? "No sound from your mic yet. Check that the right mic is chosen and isn't muted."
    : "No sound from the deposition app yet. If someone is talking, set that app's speaker to Depo Output and check that BlackHole is ticked in Audio MIDI Setup.";
}

let shown = "";
function renderAlerts(): void {
  const items: { text: string; error?: boolean; micSettings?: boolean }[] = [];
  if (blocker) items.push({ text: blocker, error: true });
  if (error) items.push({ text: error.message, error: true, micSettings: error.micSettings });
  for (const p of problems) items.push({ text: describe(p) });
  // Levels arrive ten times a second; only touch the page when the words change.
  const key = JSON.stringify(items);
  if (key === shown) return;
  shown = key;
  alerts.replaceChildren(
    ...items.map((i) => {
      const p = document.createElement("p");
      p.textContent = i.text;
      if (i.error) p.className = "error";
      if (i.micSettings) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "Open Microphone settings";
        b.addEventListener("click", () => void depo.openMicSettings());
        p.append(b);
      }
      return p;
    }),
  );
}

function setLevel(role: ChannelRole, level: number): void {
  document.querySelector<HTMLElement>(`.side[data-role="${role}"] .meter i`)!.style.transform = `scaleX(${level})`;
}

// ---- Setup and Start/Stop ----

function setState(next: SessionState): void {
  const follow = atBottom();
  state = next;
  // The setup fields come and go here, which resizes the transcript.
  document.body.dataset.state = next;
  if (follow) scroller.scrollTop = scroller.scrollHeight;
  status.textContent = STATUS[next];
  const canStop = next === "listening" || next === "stopping";
  toggle.textContent = canStop ? "Stop" : "Start listening";
  toggle.disabled = next === "starting" || next === "stopping" || (next === "idle" && blocker !== undefined);
  if (next === "listening") {
    startedAt = Date.now();
    clock.textContent = hms(0);
    clock.hidden = false;
    newSection();
  }
  if (next !== "listening") {
    problems = [];
    setLevel("mic", 0);
    setLevel("remote", 0);
  }
  renderAlerts();
}

setInterval(() => {
  if (state === "listening") clock.textContent = hms((Date.now() - startedAt) / 1000);
}, 250);

async function loadSetup(): Promise<void> {
  const s = await depo.setup();
  blocker = s.blocker;
  for (const role of ["mic", "remote"] as const) {
    const el = pickers[role];
    el.replaceChildren(new Option("None", ""), ...s.devices.map((d) => new Option(d, d)));
    el.value = s[role] ?? "";
  }
  setState(state);
}

toggle.addEventListener("click", async () => {
  if (state === "listening") return depo.stop();
  if (state !== "idle") return;
  error = undefined;
  toggle.disabled = true;
  renderAlerts();
  try {
    await depo.start({
      mic: pickers.mic.value || undefined,
      remote: pickers.remote.value || undefined,
      vocabulary: vocab.value.split(",").map((s) => s.trim()).filter(Boolean),
    });
  } finally {
    if (state === "idle") setState("idle");
  }
});

depo.onEvent((e) => {
  switch (e.type) {
    case "state":
      return setState(e.state);
    case "line":
      return addLine(e.line);
    case "live":
      return showLive(e.line);
    case "status":
      if (state !== "listening") return;
      for (const role of ["mic", "remote"] as const) setLevel(role, e.levels[role] ?? 0);
      problems = e.problems;
      return renderAlerts();
    case "error":
      error = { message: e.message, micSettings: e.micSettings };
      return renderAlerts();
  }
});

void loadSetup();
