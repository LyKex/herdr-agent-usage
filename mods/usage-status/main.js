// Workspace status bar with compact usage limits for Claude, Codex and
// Antigravity (agy).
// - Codex: asked live here and on ready Herdr machines; latest successful reply wins.
//   Assumes the same account everywhere (codex-limits.py -> `codex app-server`).
// - Claude, Antigravity: they hand plan limits only to their status line, so
//   statusline/*.sh (installed by setup.sh) record them in ~/.cache/usage-status/,
//   read here and on connected machines.
// - Claude billed by use: cost row disabled (api-cost.py unused).

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  spaces, agents, theme, run, window, keys,
  exec, home, appHome, shared, setShared,
  readTextFile, machines, checking, watchFolder,
} from "herdr";

const CACHE = () => `${home()}/.cache/usage-status`;
const MOD = () => `${appHome().replace(/\\/g, "/")}/mods/usage-status`;
const HEADLINE_KEY = "usage-status.headline";
const CODEX_EVERY = 120000; // Codex limits are a network call: ask every 2 minutes.

const REMOTE = `u="$HOME/.cache/usage-status"; tr -d '\\n' 2>/dev/null < "$u/claude.json"; echo; tr -d '\\n' 2>/dev/null < "$u/antigravity.json"; echo; grep -o '"accountUuid": *"[^"]*"' "$HOME/.claude.json" 2>/dev/null | head -n 1 | sed 's/.*"\\([^"]*\\)"$/\\1/'`;

const ICONS = {
  claude: "icons/claude.svg",
  codex: "icons/codex.svg",
  antigravity: "icons/antigravity.svg",
};

const AGY_BUCKETS = [
  ["gemini-5h", "Gemini 5h"],
  ["gemini-weekly", "Gemini 7d"],
  ["3p-5h", "Claude/GPT 5h"],
  ["3p-weekly", "Claude/GPT 7d"],
];

const PERIODS = [
  { label: "1 day", days: 1, tab: "1d" },
  { label: "1 week", days: 7, tab: "1w" },
  { label: "2 weeks", days: 14, tab: "2w" },
  { label: "30 days", days: 30, tab: "30d" },
];

const SPEND_TIP = "Estimated from tokens at list prices, not your bill";
const money = (n) => `$${(n ?? 0).toFixed(2)}`;
const planName = (p) => (p ?? "").replace(/^(google ai|claude|chatgpt)\s+/i, "").replace(/^\w/, (c) => c.toUpperCase()) || null;

function longLeft(s) {
  s = Math.max(0, Math.round(s));
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

function shortLeft(s) {
  s = Math.max(0, Math.round(s));
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return m > 0 ? `${h}h${m}m` : `${h}h`;
  }
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  return h > 0 ? `${d}d${h}h` : `${d}d`;
}

function windowName(min) {
  if (!min) return "Limit";
  return min % 1440 === 0 ? `${min / 1440}d` : min % 60 === 0 ? `${min / 60}h` : `${min}m`;
}

function spendIn(days, n) {
  const by = {};
  for (const d of days.slice(-n)) {
    for (const [name, cost] of Object.entries(d.models)) by[name] = (by[name] ?? 0) + cost;
  }
  const models = Object.entries(by).map(([name, cost]) => ({ name, cost })).sort((a, b) => b.cost - a.cost);
  return { total: models.reduce((a, x) => a + x.cost, 0), models };
}

async function readJson(path) {
  const text = await readTextFile(path).catch(() => null);
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

async function apiRow(m) {
  const script = await readTextFile(`${MOD()}/api-cost.py`).catch(() => null);
  if (!script) return null;
  const options = m ? { on: m } : {};
  const r = await exec("python3", ["-c", script], options).catch(() => null)
    ?? await exec("python", ["-c", script], options).catch(() => null);
  try {
    const { plan, days } = JSON.parse(r.stdout);
    return { key: m ? `claude:${m}` : "claude", service: "claude", name: "Claude", icon: ICONS.claude, plan, where: m, days };
  } catch { return null; }
}

export default class UsageStatus extends View {
  init(_props, cx) {
    this.services = [];
    this.local = [];
    this.machineRows = {};
    this.remote = {};
    this.fetching = new Set();
    this.codexFetching = new Set();
    this.codex = null;
    this.picked = { ...(shared(HEADLINE_KEY) ?? {}) };
    if (checking()) return;

    const dir = CACHE();
    this.refresh(cx);
    cx.timer.every(30000, (cx) => this.refresh(cx));
    this.loadCodex(cx);
    cx.timer.every(CODEX_EVERY, (cx) => this.loadCodex(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        try {
          await watchFolder(dir);
          await this.loadLocal(cx);
          cx.notify();
        } catch {
          await cx.sleep(10000);
        }
      }
    });
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      await this.loadLocal(cx);
      this.loadMachines(cx);
      cx.notify();
    });
  }

  // Query each machine's own Codex login. Completion order determines freshness,
  // without relying on synchronized machine clocks or adding account usage totals.
  loadCodex(cx) {
    cx.spawn(async (cx) => {
      const script = await readTextFile(`${MOD()}/codex-limits.py`).catch(() => null);
      if (!script) return;
      const ready = () => (machines() ?? []).filter((m) => m.name && m.layout === "ready").map((m) => m.name);
      const targets = [null, ...new Set(ready())];
      await Promise.all(targets.map(async (on) => {
        if (this.codexFetching.has(on)) return;
        this.codexFetching.add(on);
        try {
          // Send only the helper's source, so remotes need no mod installation.
          const r = await exec("python3", ["-c", script], { on, timeout: 20000 });
          if (r.code !== 0 || (on && !ready().includes(on))) return;
          const codex = JSON.parse(r.stdout);
          if (!codex || (codex.plan != null && typeof codex.plan !== "string")
              || !Array.isArray(codex.limits) || !codex.limits.length
              || !codex.limits.every((w) => w && Number.isFinite(w.used)
                && (w.window == null || (Number.isFinite(w.window) && w.window > 0))
                && (w.resets_at == null || Number.isFinite(w.resets_at)))) return;
          this.codex = codex;
          this.build();
          cx.notify();
        } catch {
          // Missing CLI/login, offline machines and bad output keep the last answer.
        } finally {
          this.codexFetching.delete(on);
        }
      }));
    });
  }

  async loadLocal(_cx) {
    const dir = CACHE();
    const [claude, agy, claudeCfgText] = await Promise.all([
      readJson(`${dir}/claude.json`),
      readJson(`${dir}/antigravity.json`),
      readTextFile(`${home()}/.claude.json`).catch(() => null),
    ]);
    let plan = null, account = null;
    if (claudeCfgText) {
      try {
        const cfg = JSON.parse(claudeCfgText);
        plan = cfg?.oauthAccount?.planDisplayName ?? null;
        account = cfg?.oauthAccount?.accountUuid ?? cfg?.accountUuid ?? null;
      } catch {}
    }
    const api = null; // API fee row disabled
    this.mine = { claude, api, plan: api ? null : plan, account, agy };
    this.build();
  }

  newest(file, key, same) {
    return Object.values(this.remote).map((r) => r[key]).filter((x) => x && same(x))
      .reduce((a, b) => ((b.at ?? 0) > (a?.at ?? 0) ? b : a), file);
  }

  build() {
    if (!this.mine) return;
    const now = Date.now() / 1000;
    const out = [];
    const limit = (label, used, resetsAt) => (
      resetsAt && resetsAt <= now
        ? { label, used: 0, left: null }
        : { label, used: Math.max(0, Math.min(100, used ?? 0)), left: resetsAt ? resetsAt - now : null }
    );

    const { api, plan, account } = this.mine;
    const codex = this.codex;
    if (api) {
      out.push(api);
    } else {
      const sub = (x) => !x.api && !x.bedrock && (x.five_hour || x.seven_day);
      const mine = this.mine.claude && sub(this.mine.claude) ? this.mine.claude : null;
      const claude = account ? this.newest(mine, "claude", (x) => sub(x) && x.account === account) : mine;
      if (claude) {
        out.push({
          key: "claude",
          service: "claude",
          name: "Claude",
          icon: ICONS.claude,
          plan: planName(plan),
          limits: [
            claude.five_hour && limit("5h", claude.five_hour.used_percentage, claude.five_hour.resets_at),
            claude.seven_day && limit("7d", claude.seven_day.used_percentage, claude.seven_day.resets_at),
          ].filter(Boolean),
        });
      }
    }

    if (codex) {
      out.push({
        key: "codex",
        service: "codex",
        name: "Codex",
        icon: ICONS.codex,
        plan: planName(codex.plan),
        limits: (codex.limits ?? []).map((w) => limit(windowName(w.window), w.used, w.resets_at)),
      });
    }

    const agy = this.newest(
      this.mine.agy?.quota ? this.mine.agy : null,
      "agy",
      (x) => x.quota && (!this.mine.agy?.plan || x.plan === this.mine.agy.plan),
    );
    if (agy?.quota) {
      const q = agy.quota, at = agy.at ?? now;
      const knownKeys = new Set(AGY_BUCKETS.map(([k]) => k));
      const extra = Object.keys(q).filter((k) => !knownKeys.has(k) && q[k] && typeof q[k].remaining_fraction === "number")
        .map((k) => [k, k]);
      const limits = [...AGY_BUCKETS, ...extra].map(([k, label]) => {
        const b = q[k];
        if (!b || typeof b.remaining_fraction !== "number") return null;
        const parsed = b.reset_time ? Date.parse(b.reset_time) : NaN;
        const resetsAt = Number.isFinite(parsed) ? parsed / 1000 : (b.reset_in_seconds != null ? at + b.reset_in_seconds : null);
        return limit(label, (1 - b.remaining_fraction) * 100, resetsAt);
      }).filter(Boolean);
      out.push({
        key: "antigravity",
        service: "gemini",
        name: "Antigravity",
        icon: ICONS.antigravity,
        plan: planName(agy.plan),
        limits,
      });
    } else {
      out.push({
        key: "antigravity",
        service: "gemini",
        name: "Antigravity",
        icon: ICONS.antigravity,
        pending: true,
      });
    }

    this.local = out;
    this.compose();
  }

  loadMachines(cx) {
    const ready = (machines() ?? []).filter((m) => m.name && m.layout === "ready").map((m) => m.name);
    for (const m of Object.keys(this.machineRows)) if (!ready.includes(m)) delete this.machineRows[m];
    for (const m of Object.keys(this.remote)) if (!ready.includes(m)) delete this.remote[m];
    for (const m of ready) {
      if (this.fetching.has(m)) continue;
      this.fetching.add(m);
      cx.spawn(async (cx) => {
        const r = await exec("sh", ["-c", REMOTE], { on: m }).catch(() => null);
        const [c, g, account] = (r?.stdout ?? "").split("\n");
        const json = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
        const claude = json(c);
        const row = null; // API fee row disabled
        this.fetching.delete(m);
        if ((machines() ?? []).some((x) => x.name === m && x.layout === "ready")) {
          this.machineRows[m] = row;
          this.remote[m] = { claude: claude && { ...claude, account: account?.trim() || null }, agy: json(g) };
        }
        this.build();
        cx.notify();
      });
    }
    this.compose();
  }

  compose() {
    const at = this.local.findIndex((s) => s.key === "claude") + 1;
    const all = [...this.local.slice(0, at), ...Object.values(this.machineRows).filter(Boolean), ...this.local.slice(at)];
    this.services = all;
  }

  headline(s) {
    if (!s.limits?.length) return null;
    const pin = this.picked[s.key] ?? (s.key === "antigravity" ? this.picked.gemini : null);
    return s.limits.find((l) => l.label === pin) ?? s.limits.reduce((a, b) => (b.used > a.used ? b : a));
  }

  period(s) {
    return PERIODS.find((p) => p.label === this.picked[s.key]) ?? PERIODS[0];
  }

  cycle(s, cx) {
    if (s.days) {
      const idx = PERIODS.findIndex((p) => p.label === this.picked[s.key]);
      this.picked[s.key] = PERIODS[(idx + 1) % PERIODS.length].label;
    } else if (s.limits?.length) {
      const labels = [null, ...s.limits.map((l) => l.label)];
      const cur = this.picked[s.key] ?? null;
      const next = labels[(labels.indexOf(cur) + 1) % labels.length];
      if (next) this.picked[s.key] = next; else delete this.picked[s.key];
    } else {
      return;
    }
    setShared(HEADLINE_KEY, { ...this.picked });
    cx.notify();
  }

  color(t, used) {
    return used >= 80 ? t.ansi1 : used >= 50 ? t.ansi3 : t.ansi2;
  }

  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  pill(t, s) {
    if (s.pending) {
      const tip = [
        `${s.name}: no limits yet (they arrive with agy's next status line)`,
        "Set up with: sh ~/.config/herdr-app/mods/usage-status/setup.sh agy on",
      ].join("\n");
      return h_flex().id(`u-${s.key}`).flex_none().gap(5).px(5).py(2).rounded(4).items_center()
        .tooltip(tip)
        .child(image(s.icon).size(13))
        .child(div().text_size(11).text_color(t.dim).child("—"));
    }

    const top = this.headline(s);
    const p = s.days && this.period(s);
    const sum = s.days && spendIn(s.days, p.days);
    const title = [s.name, s.plan, s.where].filter(Boolean).join(" · ");
    const pinned = this.picked[s.key] ?? null;
    const tip = s.days
      ? [title, `Last ${p.label}: ${money(sum.total)}`, SPEND_TIP, ...sum.models.map((x) => `${x.name}: ${money(x.cost)}`), "Click to switch period"].join("\n")
      : [
          title,
          ...(s.limits ?? []).map((l) => `${l.label === pinned ? "★ " : ""}${l.label}: ${Math.round(l.used)}%${l.left != null ? ` · resets in ${longLeft(l.left)}` : ""}`),
          s.limits?.length > 1 ? "Click to cycle pinned limit" : null,
        ].filter(Boolean).join("\n");

    return h_flex().id(`u-${s.key}`).flex_none().gap(5).px(5).py(2).rounded(4).items_center().cursor_pointer()
      .hover((x) => x.bg(t.hover))
      .on_click((_e, cx) => this.cycle(s, cx))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(image(s.icon).size(13))
      .when(Boolean(s.where), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(s.where)))
      .when(Boolean(s.days), (el) => el
        .child(div().text_size(10.5).text_color(t.dim).child(p.tab))
        .child(div().text_color(t.foreground).child(money(sum.total))))
      .when(Boolean(top), (el) => el
        .child(div().text_color(this.color(t, top.used)).child(`${Math.round(top.used)}%`))
        .when(top.left != null, (el) => el.child(div().text_size(10.8).text_color(t.dim).child(shortLeft(top.left)))));
  }

  render() {
    const t = theme();
    const h = JSON.stringify(shared(HEADLINE_KEY) ?? {});
    if (h !== this.seenHeadlines) {
      this.seenHeadlines = h;
      this.picked = { ...(shared(HEADLINE_KEY) ?? {}) };
    }

    const space = spaces().find((s) => s.active);
    const list = agents();
    const needs = list.filter((a) => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().flex_none()
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(13))
      .child(text);

    return h_flex().id("root").size_full().px(14).gap(14).items_center()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), (el) => el.child(
        h_flex().gap(6).items_center().min_w(0).flex_shrink(1)
          .child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none())
          .child(div().min_w(0).truncate().child(space.branch)),
      ))
      .child(h_flex().gap(6).items_center().flex_none()
        .child(div().size(6).rounded(3).bg(t.dim))
        .child(`${list.length} agents`)
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`· ${needs} needs you`))))
      .child(div().flex_1())
      .when(this.services.length > 0, (el) => el
        .child(h_flex().gap(8).items_center().flex_none().children(this.services.map((s) => this.pill(t, s))))
        .child(div().w(1).h(12).flex_none().bg(t.border)))
      .child(div().id("palette").flex_none().cursor_pointer().text_color(t.dim).on_click(() => run("app.palette")).child(this.hint()));
  }
}
