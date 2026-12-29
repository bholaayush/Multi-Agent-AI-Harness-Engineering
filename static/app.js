"use strict";

const $ = (id) => document.getElementById(id);
const form = $("ask"), box = $("question"), send = $("send"), stop = $("stop");
const map = $("map"), caption = $("map-caption");

const NAMES = { technical: "Technical", billing: "Billing", general: "General", blocked: "Stopped" };
const WORKING = {
  guardrail: "Checking the request is safe",
  router: "Choosing an agent",
  technical_agent: "Technical agent is writing a draft",
  billing_agent: "Billing agent is writing a draft",
  general_agent: "General agent is writing a draft",
  reviewer: "Reviewer is checking the draft",
};

let selected = null; // the run shown on the map
let active = null;   // the run in progress, if any

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const time = (s) => (s < 0.1 ? "under 0.1 s" : `${s.toFixed(1)} s`);

/* ---------- one run = one question and everything that happened to it ---------- */

function newRun(question) {
  const run = { question, visited: [], running: null, steps: [], status: "Starting", state: "running" };

  run.item = el("li", "run");
  const head = el("button", "run-head");
  head.type = "button";
  run.tag = el("span", "tag", "Routing");
  head.append(el("span", "run-question", question), run.tag);
  head.addEventListener("click", () => select(run));
  run.head = head;

  run.body = el("div", "run-body");
  run.body.append(el("p", "working", run.status));
  run.item.append(head, run.body);
  $("runs").prepend(run.item);
  return run;
}

function handle(run, event) {
  if (event.type === "start") {
    run.running = event.node;
    run.status = WORKING[event.node] || event.node;
    run.body.firstChild.textContent = run.status;
  } else if (event.type === "finish") {
    run.visited.push(event.node);
    run.running = null;
    run.steps.push({ note: event.note, seconds: event.seconds });
    if (event.blocked) setRoute(run, "blocked");
    else if (event.route) setRoute(run, event.route);
  } else if (event.type === "done") {
    finish(run, event);
  } else if (event.type === "error") {
    fail(run, event.message);
  }
  if (run === selected) draw();
}

function setRoute(run, route) {
  run.route = route;
  run.item.dataset.route = route;
  run.tag.textContent = NAMES[route] || route;
}

function finish(run, event) {
  run.state = "done";
  run.draftHtml = event.draft_html;
  run.visited.push(event.route === "blocked" ? "stopped" : "answer");
  run.status = event.route === "blocked"
    ? "Stopped by the guardrail. No agent was called."
    : `${NAMES[event.route]} agent, then reviewer. ${time(event.seconds)} in total.`;

  const answer = el("div", "prose");
  answer.innerHTML = event.answer_html; // rendered on the server with raw HTML escaped
  for (const table of answer.querySelectorAll("table")) {
    const scroller = el("div", "scroll");
    table.replaceWith(scroller);
    scroller.append(table);
  }
  for (const link of answer.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }

  const foot = el("div", "run-foot");
  const copy = el("button", "quiet", "Copy answer");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(event.answer);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Couldn't copy";
    }
    setTimeout(() => (copy.textContent = "Copy answer"), 1600);
  });
  foot.append(copy, el("span", "", time(event.seconds)));
  run.body.replaceChildren(answer, foot);
}

function fail(run, message, stopped = false) {
  run.state = "failed";
  run.failedAt = stopped ? null : run.running;
  run.running = null;
  run.status = message;
  if (!run.route) run.tag.textContent = stopped ? "Cancelled" : "Failed";

  const again = el("button", "quiet", "Ask again");
  again.type = "button";
  again.addEventListener("click", () => ask(run.question));
  const foot = el("div", "run-foot");
  foot.append(again);
  run.body.replaceChildren(el("p", stopped ? "" : "problem", message), foot);
}

/* ---------- the map ---------- */

function select(run) {
  selected?.head.removeAttribute("aria-current");
  selected = run;
  run.head.setAttribute("aria-current", "true");
  draw();
}

function draw() {
  const run = selected;
  const path = run.running ? [...run.visited, run.running] : run.visited;

  for (const station of map.querySelectorAll("[data-node]")) {
    const node = station.dataset.node;
    station.classList.toggle("on", run.visited.includes(node));
    station.classList.toggle("now", run.running === node);
    station.classList.toggle("failed", run.failedAt === node);
  }
  for (const track of map.querySelectorAll("[data-track]")) {
    const [from, to] = track.dataset.track.split(">");
    const on = path.includes(from) && path.includes(to);
    track.classList.toggle("on", on);
    if (on) track.parentNode.append(track); // draw used lines on top of unused ones
  }
  map.dataset.route = run.route || "";
  if (caption.textContent !== run.status) caption.textContent = run.status;

  $("detail").hidden = run.steps.length === 0;
  $("steps").replaceChildren(...run.steps.map((step) => {
    const row = el("li");
    row.append(el("span", "", step.note), el("span", "secs", time(step.seconds)));
    return row;
  }));
  $("draft-box").hidden = !run.draftHtml;
  $("draft").innerHTML = run.draftHtml || "";
}

/* ---------- asking ---------- */

async function ask(question) {
  question = question.trim();
  if (!question || active) return;

  const run = newRun(question);
  const control = new AbortController();
  active = control;
  $("examples").hidden = true;
  send.disabled = true;
  stop.hidden = false;
  select(run);

  try {
    const response = await fetch("/api/ask/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
      signal: control.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) if (line) handle(run, JSON.parse(line));
    }
    if (run.state === "running") throw new Error("The stream ended early");
  } catch (error) {
    if (control.signal.aborted) fail(run, "You stopped this one before it finished.", true);
    else {
      console.error(error);
      fail(run, "Lost the connection to the app. Check that its server window is still open, then ask again.");
    }
    if (run === selected) draw();
  } finally {
    active = null;
    send.disabled = false;
    stop.hidden = true;
  }
}

function submit() {
  if (active || !box.value.trim()) return box.focus();
  const question = box.value;
  box.value = "";
  ask(question);
}

form.addEventListener("submit", (event) => { event.preventDefault(); submit(); });
box.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    submit();
  }
});
stop.addEventListener("click", () => active?.abort());
$("examples").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) ask(button.textContent);
});
