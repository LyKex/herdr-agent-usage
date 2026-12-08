// Exercise the actual view's async polling with Herdr calls stubbed. No logins,
// remote connections, native UI, or Codex subprocesses are used by these tests.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../mods/usage-status/main.js", import.meta.url), "utf8");
const helper = await readFile(new URL("../mods/usage-status/codex-limits.py", import.meta.url), "utf8");
const dataURL = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const stubs = dataURL(`
  const runtime = () => globalThis.usageTestRuntime;
  export class View {}
  export const div = () => {}, svg = div, image = div, h_flex = div;
  export const spaces = () => [], agents = spaces, keys = spaces;
  export const theme = () => ({}), window = theme, run = () => {};
  export const home = () => "/test-home", appHome = () => "/test-app";
  export const shared = () => null, setShared = () => {};
  export const checking = () => true;
  export const machines = () => runtime().machines;
  export const readTextFile = async () => runtime().script;
  export const watchFolder = () => { throw new Error("watcher started during check"); };
  export const exec = (...args) => {
    runtime().calls.push(args);
    return runtime().exec(...args);
  };
`);
const rewritten = source.replace(/from "(?:gpui-kit|gpui-base|herdr)"/g, `from "${stubs}"`);
const { default: UsageStatus } = await import(dataURL(rewritten));

const ready = (name) => ({ name, layout: "ready" });
const report = (used, plan = "pro") => ({
  plan, limits: [{ used, window: 300, resets_at: 4102444800 }],
});
const reply = (data) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const tick = () => new Promise((resolve) => setImmediate(resolve));

function harness(machines, exec) {
  const runtime = { machines, exec, script: helper, calls: [] };
  globalThis.usageTestRuntime = runtime;
  const tasks = [];
  const cx = {
    spawn: (fn) => { tasks.push(fn(cx)); },
    notify: () => {},
    timer: { every: () => { throw new Error("timer started during check"); } },
  };
  const view = new UsageStatus();
  view.init({}, cx);
  view.mine = { claude: null, api: null, plan: null, account: null, agy: null };
  return {
    runtime, view, tasks,
    poll: () => view.loadCodex(cx),
    drain: () => Promise.all(tasks),
    displayed: () => view.services.find((s) => s.key === "codex"),
  };
}

test("local and ready remote logins are queried; newest received report replaces the whole row", async () => {
  const local = deferred(), remote = deferred();
  const h = harness([ready(null), ready("server"), ready("server"), { name: "offline", layout: "unavailable" }],
    (_command, _args, options) => options.on ? remote.promise : local.promise);
  assert.equal(h.tasks.length, 0, "checking mode starts no background work");
  h.poll();
  await tick();
  assert.equal(h.runtime.calls.length, 2);
  assert.deepEqual(h.runtime.calls.map(([, , options]) => options.on), [null, "server"]);
  for (const [command, args, options] of h.runtime.calls) {
    assert.equal(command, "python3");
    assert.deepEqual(args, ["-c", helper], "remote needs only bundled source, not a local filesystem path");
    assert.equal(options.timeout, 20000);
  }
  local.resolve(reply({ ...report(80), at: 9999999999 }));
  await tick();
  assert.equal(h.displayed().limits[0].used, 80);
  remote.resolve(reply({ ...report(12), at: 1 }));
  await h.drain();
  assert.equal(h.displayed().limits[0].used, 12, "lower/newer usage replaces rather than sums or takes max");
  assert.equal(h.view.services.filter((s) => s.key === "codex").length, 1);

  h.runtime.exec = async (_command, _args, options) => options.on ? { code: 0, stdout: "" } : reply(report(22));
  h.poll();
  await h.drain();
  assert.equal(h.displayed().limits[0].used, 22, "a later local success can replace the remote report");
});

test("a remote login supplies usage even when local Codex is unavailable", async () => {
  const h = harness([ready("server")], async (_command, _args, options) => {
    if (!options.on) throw new Error("Codex is not installed locally");
    return reply(report(43));
  });
  h.poll();
  await h.drain();
  assert.equal(h.displayed().limits[0].used, 43);
});

test("failed, empty and malformed replies preserve the last successful report", async () => {
  const badReplies = [
    { code: 1, stdout: JSON.stringify(report(90)) },
    { code: 0, stdout: "" }, { code: 0, stdout: "not JSON" },
    reply(null), reply({}), reply({ plan: {}, limits: report(10).limits }),
    reply({ limits: [] }), reply({ limits: [null] }),
    reply({ limits: [{ used: "80", window: 300 }] }),
    reply({ limits: [{ used: 80, window: -1 }] }),
    reply({ limits: [{ used: 80, resets_at: "tomorrow" }] }),
  ];
  const h = harness([ready("server")], async () => reply(report(24)));
  h.poll();
  await h.drain();
  for (const bad of badReplies) {
    h.runtime.exec = async () => bad;
    h.poll();
    await h.drain();
    assert.equal(h.displayed().limits[0].used, 24);
  }
  h.runtime.exec = async () => { throw new Error("timeout or connection failure"); };
  h.poll();
  await h.drain();
  assert.equal(h.displayed().limits[0].used, 24);
  assert.equal(h.view.codexFetching.size, 0);
});

test("a result from a disconnected machine is ignored; a newly ready machine joins the next poll", async () => {
  const remote = deferred();
  const h = harness([ready("old")], async (_command, _args, options) => options.on ? remote.promise : reply(report(7)));
  h.poll();
  await tick();
  h.runtime.machines = [{ name: "old", layout: "unavailable" }];
  remote.resolve(reply(report(99)));
  await h.drain();
  assert.equal(h.displayed().limits[0].used, 7);
  h.runtime.machines = [ready("new")];
  h.runtime.exec = async (_command, _args, options) => options.on === "new" ? reply(report(13)) : { code: 0, stdout: "" };
  h.poll();
  await h.drain();
  assert.equal(h.displayed().limits[0].used, 13);
});

test("overlapping polls do not start a second query for an in-flight machine and can retry after failure", async () => {
  const local = deferred(), remote = deferred();
  const h = harness([ready("server")], (_command, _args, options) => options.on ? remote.promise : local.promise);
  h.poll();
  h.poll();
  await tick();
  assert.equal(h.runtime.calls.length, 2);
  local.reject(new Error("missing Python"));
  remote.reject(new Error("timeout"));
  await h.drain();
  assert.equal(h.view.codexFetching.size, 0);
  h.runtime.exec = async () => reply(report(9));
  h.poll();
  await h.drain();
  assert.equal(h.runtime.calls.length, 4);
  assert.equal(h.displayed().limits[0].used, 9);
});

test("missing bundled helper starts no local or remote subprocesses", async () => {
  const h = harness([ready("server")], async () => { throw new Error("must not execute"); });
  h.runtime.script = null;
  h.poll();
  await h.drain();
  assert.equal(h.runtime.calls.length, 0);
});
