// Browser bridge for running Ket Code outside Electron.
// Mirrors electron/preload.cjs and persists workspace state in localStorage.
// When Electron preload has already exposed window.ketcode, this is a no-op.
(() => {
  if (window.ketcode) return;

  const STORAGE_KEY = "ketcode_web_state_v1";
  const DAY_ABBR = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];
  const SRS_INTERVALS = [1, 2, 4, 7, 15, 30, 60];

  const pad = (n) => String(Math.floor(n)).padStart(2, "0");
  const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDaysKey = (key, delta) => {
    const [y, m, d] = key.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, (d || 1) + delta);
    return dayKey(dt);
  };
  const fmtClock = (min) => `${Math.floor(min / 60) % 12 || 12}:${pad(min % 60)} ${min < 720 ? "AM" : "PM"}`;
  const parseClock = (str) => {
    const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(String(str || ""));
    if (!m) return null;
    let h = parseInt(m[1], 10);
    const min = m[2] ? parseInt(m[2], 10) : 0;
    const ap = (m[3] || "").toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const minutesOfDay = (d = new Date()) => d.getHours() * 60 + d.getMinutes();

  const defaultSettings = () => ({
    version: 1,
    permissionMode: "auto",
    fullAccess: true,
    alwaysAllow: [],
    pipeline: {
      rounds: 3,
      maxSteps: 50,
      maxTokens: 8192,
      engine: "v2",
      strategy: "auto",
      swarm: false,
      stallSec: 45,
      turnTimeoutMs: 0,
      roles: { chat: "", planner: "", coder: "", local: "", verifier: "", decider: "", instructor: "", search: "", image: "" },
      subagents: { enabled: true, max: 1 },
    },
    agent: {
      weakModel: false,
      postEditCheck: false,
      localTools: ["read_file", "edit_file", "write_file", "list_dir", "grep", "glob", "run_command", "task_plan", "load_skill", "web_search"],
    },
    models: { pick: "auto", fallbackOrder: [], dailyCap: 0 },
    alerts: {
      leadMinutes: [30, 10, 5, 0],
      extendMin: 15,
      sound: true,
      toast: true,
      nagOverdue: true,
      nagEveryMin: 15,
      nagMax: 3,
      strict: true,
      welcomeBack: true,
    },
    away: {
      enabled: true,
      idleMin: 30,
      when: { classActive: true, classSoon: true, anythingToday: true, always: false },
      soonMin: 15,
      countdownSec: 60,
    },
    autoClean: { enabled: false, weekday: 0, hour: 3, categories: ["userTemp"] },
    power: { countdownSec: 60 },
    voice: {
      stt: "local",
      providerModelId: "",
      modelConsented: false,
      speakReplies: false,
      voiceURI: "",
      rate: 1,
      handsFree: false,
    },
    monitor: { enabled: false, screenshots: false, workApps: [] },
    window: { closeToTray: true },
    skills: { enabled: true, directory: "", autoLoad: true },
    webconsult: { enabled: false, autoOnFailure: false, service: "" },
    webfirst: { classes: { code_gen: "models-only", image: "models-only", long_text: "models-only", second_opinion: "models-only" } },
    routing: { mode: "auto" },
    notifications: { maxPerMin: 6, minGapMs: 1200, dedupeSec: 60 },
    study: { focusMin: 25, breakMin: 5, longBreakMin: 15, cyclesBeforeLongBreak: 4, blockerEnabled: false, blockedSites: [] },
    safestate: { keep: 10, autoBoot: true },
    plugins: { disabled: [], trustProjectMcp: false, skillCap: 30, allow: {} },
    projects: { recent: ["ket-code"], current: "ket-code" },
  });

  const defaultRoutineConfig = () => ({
    version: 5,
    xpForLevelBase: 100,
    xpForLevelPer: 25,
    ranks: [["E", 1], ["D", 10], ["C", 20], ["B", 35], ["A", 50], ["S", 70]],
    rankId: "E",
    demeritsEnabled: true,
    streakRule: "earned >= half planned XP",
    defaultXp: { class: 20, study: 30, workout: 40, review: 50, exam: 60, break: 5, other: 10 },
  });

  const defaultTemplate = () => [
    { id: "tpl-1", day: 6, startMin: 570, durMin: 60, title: "ENG111", sub: "Reading & notes", xp: 20, category: "class" },
    { id: "tpl-2", day: 6, startMin: 670, durMin: 50, title: "MAT125", sub: "Problem set", xp: 30, category: "class" },
    { id: "tpl-3", day: 6, startMin: 990, durMin: 30, title: "Workout", sub: "Strength session", xp: 40, category: "workout" },
    { id: "tpl-4", day: 1, startMin: 670, durMin: 60, title: "CSE173", sub: "Discrete math", xp: 30, category: "class" },
    { id: "tpl-5", day: 1, startMin: 990, durMin: 30, title: "Workout", sub: "Strength session", xp: 40, category: "workout" },
    { id: "tpl-6", day: 2, startMin: 670, durMin: 60, title: "MAT125", sub: "Linear algebra", xp: 30, category: "class" },
    { id: "tpl-7", day: 4, startMin: 990, durMin: 30, title: "Workout", sub: "Strength session", xp: 40, category: "workout" },
    { id: "tpl-8", day: 5, startMin: 1140, durMin: 60, title: "Weekly Review", sub: "Plan next week", xp: 50, category: "review" },
  ];

  const defaultState = () => {
    const today = dayKey();
    return {
      models: [],
      sessions: [],
      deletedSessions: {},
      settings: defaultSettings(),
      memory: { profile: "", facts: [] },
      alerts: [],
      snapshots: [],
      routine: {
        config: defaultRoutineConfig(),
        sample: true,
        proposal: null,
        template: defaultTemplate(),
        tasks: [
          { id: "t-1", title: "ENG111 — reading", date: today, startMin: 570, durMin: 60, xp: 20, category: "class", done: false, failed: false },
          { id: "t-2", title: "MAT125 — practice set", date: today, startMin: 670, durMin: 50, xp: 30, category: "study", done: false, failed: false },
          { id: "t-3", title: "CSE173 — review notes", date: today, startMin: 1050, durMin: 60, xp: 30, category: "review", done: false, failed: false },
        ],
        ledger: [],
      },
      study: {
        config: { focusMin: 25, breakMin: 5, longBreakMin: 15, cyclesBeforeLongBreak: 4, blockerEnabled: false, blockedSites: [] },
        sessions: [],
        materials: [],
        cards: [],
        summaries: [],
        progress: {},
      },
    };
  };

  function deepMerge(base, patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
    const out = { ...(base && typeof base === "object" && !Array.isArray(base) ? base : {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v && typeof v === "object" && !Array.isArray(v)) out[k] = deepMerge(out[k], v);
      else out[k] = v;
    }
    return out;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return deepMerge(defaultState(), parsed);
      }
    } catch {
      // ignore corrupted storage
    }
    return defaultState();
  }

  const state = loadState();
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }

  const listeners = {
    chat: new Map(),
    settings: new Set(),
    alerts: new Set(),
    routine: new Set(),
    navigate: new Set(),
    guardian: new Set(),
    approvals: new Set(),
    orchestrator: new Set(),
    power: new Set(),
    voiceProgress: new Set(),
  };

  function emitChat(sessionId, payload) {
    const set = listeners.chat.get(sessionId);
    if (!set) return;
    for (const cb of set) {
      try { cb(payload); } catch { /* ignore */ }
    }
  }
  function emitSet(set, payload) {
    for (const cb of set) {
      try { cb(payload); } catch { /* ignore */ }
    }
  }

  function computeLevel(cfg, totalXp) {
    const base = Number(cfg.xpForLevelBase) || 100;
    const per = Number(cfg.xpForLevelPer) || 25;
    let level = 1;
    let rem = Math.max(0, totalXp);
    while (rem >= base + per * level && level < 999) {
      rem -= base + per * level;
      level += 1;
    }
    return { level, xpIntoLevel: rem, xpForNext: base + per * level };
  }

  function buildRoutineSnapshot() {
    const now = new Date();
    const today = dayKey(now);
    const nowMin = minutesOfDay(now);
    const cfg = state.routine.config;
    const tasks = state.routine.tasks.filter((t) => t.date === today);
    const open = tasks.filter((t) => !t.done && !t.failed);
    const slot = open.find((t) => t.startMin != null && t.startMin <= nowMin && nowMin < t.startMin + (t.durMin || 60)) || null;
    const top = open[0] || null;
    const future = open.filter((t) => t !== slot && t.startMin != null && t.startMin > nowMin).sort((a, b) => a.startMin - b.startMin);
    const next = future[0] || null;

    const totalXp = state.routine.ledger.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const { level, xpIntoLevel, xpForNext } = computeLevel(cfg, totalXp);
    const xpToday = state.routine.ledger.filter((e) => e.date === today).reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const xpGoalToday = tasks.reduce((s, t) => s + (Number(t.xp) || 20), 0);

    const days = [];
    for (let i = 6; i >= 0; i -= 1) {
      const k = addDaysKey(today, -i);
      const dt = state.routine.tasks.filter((t) => t.date === k);
      days.push({
        date: k.slice(5),
        planned: dt.length || (state.routine.sample ? 3 + (i % 2) : 0),
        completed: dt.length ? dt.filter((t) => t.done).length : (state.routine.sample ? 2 + (i % 2) : 0),
        isToday: i === 0,
      });
    }

    const meta = (t) => `${t.startMin != null ? fmtClock(t.startMin) : "any time"} · ${t.durMin || 30} min · ${t.category || "other"} · +${t.xp || 20} XP`;
    const xpByCategory = { class: 0, study: 0, workout: 0, review: 0, exam: 0, break: 0, other: 0 };
    const taskById = new Map(state.routine.tasks.map((t) => [t.id, t]));
    for (const e of state.routine.ledger) {
      if (e.amount > 0 && e.taskId) {
        const t = taskById.get(e.taskId);
        const cat = t && Object.prototype.hasOwnProperty.call(xpByCategory, t.category) ? t.category : "other";
        xpByCategory[cat] += e.amount;
      }
    }

    return {
      rank: cfg.rankId || "E",
      level,
      xpIntoLevel,
      xpForNext,
      totalXp,
      lifetimeXp: totalXp,
      rankXp: totalXp,
      locked: false,
      rankTest: { passed: false, pct: 0 },
      streak: xpToday > 0 ? 1 : 0,
      streakAtRisk: xpGoalToday > 0 && xpToday < xpGoalToday / 2,
      xpToday,
      xpGoalToday,
      tasksDone: tasks.length - open.length,
      tasksTotal: tasks.length,
      tasksFailed: tasks.filter((t) => !!t.failed).length,
      xpByCategory,
      xpUnattributed: totalXp - Object.values(xpByCategory).reduce((a, b) => a + b, 0),
      agenda: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        time: t.startMin != null ? fmtClock(t.startMin) : "—",
        startMin: t.startMin,
        endMin: t.startMin != null ? t.startMin + (t.durMin || 30) : null,
        durMin: t.durMin || 30,
        xp: t.xp || 20,
        category: t.category || "other",
        priority: t.priority || "normal",
        done: !!t.done,
        failed: !!t.failed,
        important: !t.done && top ? t.id === top.id : false,
      })),
      agendaDone: tasks.length - open.length,
      mostImportantId: top ? top.id : null,
      now: slot
        ? {
            kind: "slot",
            taskId: slot.id,
            title: slot.title,
            meta: meta(slot),
            pct: Math.max(2, Math.min(100, 100 - ((slot.startMin + (slot.durMin || 30) - nowMin) / (slot.durMin || 30)) * 100)),
            leftSec: Math.max(0, (slot.startMin + (slot.durMin || 30) - nowMin) * 60),
          }
        : top
          ? { kind: "important", taskId: top.id, title: top.title, meta: meta(top), pct: 0, leftSec: null }
          : { kind: "none", taskId: null, title: tasks.length ? "All done for today" : "Nothing scheduled", meta: tasks.length ? "Nice work." : "", pct: 0, leftSec: null },
      next: next ? { taskId: next.id, title: next.title, meta: meta(next), startsInMin: next.startMin - nowMin } : null,
      proposal: state.routine.proposal,
      sample: !!state.routine.sample,
      week: WEEK_ORDER.map((d) => {
        const slots = state.routine.template.filter((s) => s.day === d).sort((a, b) => a.startMin - b.startMin);
        return { day: DAY_ABBR[d], isToday: now.getDay() === d, events: slots.map((s) => ({ templateId: s.id, time: fmtClock(s.startMin), title: s.title })) };
      }),
      template: state.routine.template,
      days,
      config: cfg,
    };
  }

  function buildStudySnapshot() {
    const today = dayKey();
    const s = state.study;
    const active = s.sessions.find((x) => x.endMs == null) || null;
    const todayProg = s.progress[today] || { focusMs: 0, sessions: 0, cards: 0 };
    const last14 = [];
    for (let i = 13; i >= 0; i -= 1) {
      const k = addDaysKey(today, -i);
      const p = s.progress[k] || { focusMs: 0, sessions: 0, cards: 0 };
      last14.push({ day: k, focusMs: p.focusMs || 0, sessions: p.sessions || 0, cards: p.cards || 0 });
    }
    const schedule = [];
    for (let i = 0; i < 7; i += 1) {
      const k = addDaysKey(today, i);
      schedule.push({
        day: k,
        due: s.cards.filter((c) => c.dueDay === k).length,
        overdue: i === 0 ? s.cards.filter((c) => c.dueDay < k).length : 0,
      });
    }
    const dueCards = s.cards.filter((c) => c.dueDay <= today);
    const tp = s.progress.topics || {};
    const topics = Object.entries(tp)
      .map(([topic, r]) => ({ topic, ...r }))
      .sort((a, b) => (b.focusMs || 0) - (a.focusMs || 0));
    const weakAreas = topics
      .map((r) => ({ topic: r.topic, reviews: r.reviews || 0, misses: r.misses || 0, rate: (r.reviews || 0) > 0 ? (r.misses || 0) / r.reviews : 0, focusMs: r.focusMs || 0 }))
      .filter((x) => x.reviews >= 2 && x.rate > 0)
      .sort((a, b) => b.rate - a.rate)
      .slice(0, 5);
    return {
      active,
      config: { ...s.config },
      today: { ...todayProg },
      streak: todayProg.sessions > 0 || todayProg.cards > 0 ? 1 : 0,
      last14,
      weakAreas,
      schedule,
      topics,
      dueCount: dueCards.length,
      materials: s.materials.slice(-200).reverse(),
      cardsTotal: s.cards.length,
    };
  }

  function sanitizeModel(m) {
    if (!m) return null;
    const copy = { ...m };
    delete copy.apiKey;
    copy.hasKey = Boolean(m.apiKey);
    return copy;
  }

  const webStopped = new Set();

  window.ketcode = {
    models: {
      list: async () => state.models.map(sanitizeModel),
      save: async (entry) => {
        if (!entry) throw new Error("Missing model entry");
        const id = entry.id || uid("m");
        const idx = state.models.findIndex((m) => m.id === id);
        const existing = idx >= 0 ? state.models[idx] : {};
        const saved = {
          ...existing,
          ...entry,
          id,
          apiKey: entry.apiKey ? entry.apiKey : (existing.apiKey || ""),
        };
        if (idx >= 0) state.models[idx] = saved;
        else state.models.push(saved);
        saveState();
        return { id, ok: true };
      },
      delete: async (id) => {
        state.models = state.models.filter((m) => m.id !== id);
        saveState();
        return { ok: true };
      },
      fetchList: async () => ({ models: [] }),
      setupRoles: async ({ sourceId, defs }) => {
        const src = state.models.find((m) => m.id === sourceId);
        if (!src) return { ok: false, error: "Source model not found." };
        const touched = [];
        for (const d of defs || []) {
          const name = d.name || `free:${d.role}`;
          const existing = state.models.find((m) => m.name === name);
          const entry = {
            id: existing ? existing.id : uid("m"),
            name,
            url: src.url,
            protocol: src.protocol || "openai",
            type: "single",
            apiKey: src.apiKey || "",
            model: d.model || src.model || "",
            costTier: "free",
          };
          if (existing) Object.assign(existing, entry);
          else state.models.push(entry);
          touched.push(name);
        }
        saveState();
        return { ok: true, touched };
      },
      test: async () => ({ ok: false, error: "Direct provider tests require the Ket Code desktop app or a CORS-enabled local server." }),
    },
    sessions: {
      list: async (mode) =>
        state.sessions
          .filter((s) => (mode === undefined || mode === null ? true : (s.mode ?? 0) === mode))
          .map((s) => ({ id: s.id, title: s.title || "New session", mode: s.mode ?? 0, updatedAt: s.updatedAt || Date.now(), msgCount: (s.msgs || []).length }))
          .sort((a, b) => b.updatedAt - a.updatedAt),
      get: async (id) => state.sessions.find((s) => s.id === id) || null,
      save: async (session) => {
        if (!session || !session.id) return { ok: false };
        const idx = state.sessions.findIndex((s) => s.id === session.id);
        const now = Date.now();
        if (idx >= 0) state.sessions[idx] = { ...state.sessions[idx], ...session, updatedAt: now };
        else state.sessions.push({ title: "New session", mode: 0, msgs: [], ...session, updatedAt: now });
        saveState();
        return { ok: true };
      },
      create: async (opts) => {
        const s = { id: uid("s"), mode: 0, title: "New session", msgs: [], updatedAt: Date.now(), ...(opts || {}) };
        state.sessions.push(s);
        saveState();
        return s;
      },
      delete: async (id) => {
        const idx = state.sessions.findIndex((s) => s.id === id);
        if (idx >= 0) {
          const [removed] = state.sessions.splice(idx, 1);
          state.deletedSessions[id] = removed;
          saveState();
        }
        return { ok: true };
      },
      undoDelete: async (id) => {
        const restored = state.deletedSessions[id];
        if (!restored) return null;
        delete state.deletedSessions[id];
        state.sessions.push(restored);
        saveState();
        return restored;
      },
      purge: async (id) => {
        delete state.deletedSessions[id];
        state.sessions = state.sessions.filter((s) => s.id !== id);
        saveState();
        return { ok: true };
      },
      search: async (q) => {
        const needle = String(q || "").toLowerCase().trim();
        if (!needle) return [];
        return state.sessions.filter((s) => (s.title || "").toLowerCase().includes(needle) || (s.msgs || []).some((m) => String(m.text || "").toLowerCase().includes(needle)));
      },
    },
    memory: {
      profileGet: async () => {
        const text = state.memory.profile || "";
        return { ok: true, text, entries: text.split("\n").map((l) => l.trim()).filter(Boolean) };
      },
      profileSave: async (text) => {
        state.memory.profile = String(text ?? "");
        saveState();
        const entries = state.memory.profile.split("\n").map((l) => l.trim()).filter(Boolean);
        return { ok: true, text: state.memory.profile, entries };
      },
      profileDelete: async ({ index } = {}) => {
        if (typeof index === "number") {
          const entries = (state.memory.profile || "").split("\n").map((l) => l.trim()).filter(Boolean);
          entries.splice(index, 1);
          state.memory.profile = entries.join("\n");
        } else {
          state.memory.profile = "";
        }
        saveState();
        const entries = state.memory.profile.split("\n").map((l) => l.trim()).filter(Boolean);
        return { ok: true, text: state.memory.profile, entries };
      },
      facts: async () => [...state.memory.facts],
      forget: async (key) => {
        state.memory.facts = state.memory.facts.filter((f) => f.key !== key);
        saveState();
        return { ok: true };
      },
    },
    tasks: {
      current: async () => ({ ok: true, ledger: null }),
    },
    chat: {
      send: async ({ sessionId, text }) => {
        webStopped.delete(sessionId);
        const entry = state.models[0];
        if (!entry) {
          throw new Error('No model configured — click "+ New" under the box to add one.');
        }
        const reply = `Ket Code is running in browser preview mode without the Electron desktop backend (local filesystem tools, shell execution, and desktop IPC are unavailable here). You entered: "${String(text || "").slice(0, 140)}"`;
        emitChat(sessionId, { stage: "Replying", note: "Browser preview" });
        for (const chunk of reply.split(/(?<=\s)/)) {
          if (webStopped.has(sessionId)) break;
          emitChat(sessionId, { token: chunk });
          await new Promise((r) => setTimeout(r, 12));
        }
        emitChat(sessionId, { done: true });
        return { ok: true, text: reply, toolResults: [] };
      },
      stop: async (sessionId) => {
        webStopped.add(sessionId);
        emitChat(sessionId, { done: true });
        return { ok: true };
      },
      onEvent: (sessionId, cb) => {
        let set = listeners.chat.get(sessionId);
        if (!set) {
          set = new Set();
          listeners.chat.set(sessionId, set);
        }
        set.add(cb);
        return () => {
          set.delete(cb);
          if (set.size === 0) listeners.chat.delete(sessionId);
        };
      },
    },
    approvals: {
      respond: () => {},
      onRequest: (cb) => {
        listeners.approvals.add(cb);
        return () => listeners.approvals.delete(cb);
      },
    },
    routine: {
      snapshot: async () => buildRoutineSnapshot(),
      done: async (id) => {
        const t = state.routine.tasks.find((x) => x.id === id);
        if (t && !t.done) {
          t.done = true;
          t.doneAt = Date.now();
          state.routine.ledger.push({ date: dayKey(), amount: t.xp || 20, why: `done:${t.title}`, ts: Date.now(), taskId: t.id });
          saveState();
          emitSet(listeners.routine, buildRoutineSnapshot());
        }
        return { ok: true };
      },
      undoDone: async (id) => {
        const t = state.routine.tasks.find((x) => x.id === id);
        if (t && t.done) {
          t.done = false;
          t.doneAt = null;
          state.routine.ledger = state.routine.ledger.filter((e) => e.taskId !== id);
          saveState();
          emitSet(listeners.routine, buildRoutineSnapshot());
        }
        return { ok: true };
      },
      addTask: async (input) => {
        const title = String(input?.title || "").trim();
        if (!title) throw new Error("Title is required");
        const startMin = typeof input?.time === "string" ? parseClock(input.time) : (Number.isFinite(input?.startMin) ? input.startMin : null);
        const durMin = Math.max(5, Number(input?.duration_min || input?.durMin) || 30);
        const category = input?.category || "other";
        const xp = Number(state.routine.config.defaultXp?.[category]) || 20;
        if (input?.repeat_weekly) {
          const day = Number.isFinite(input?.day) ? input.day : new Date().getDay();
          state.routine.template.push({ id: uid("tpl"), day, startMin: startMin ?? 600, durMin, title, xp, category });
        } else {
          state.routine.tasks.push({ id: uid("t"), title, date: dayKey(), startMin, durMin, xp, category, done: false, failed: false });
        }
        state.routine.sample = false;
        saveState();
        emitSet(listeners.routine, buildRoutineSnapshot());
        return { ok: true };
      },
      updateTask: async (id, patch) => {
        const t = state.routine.tasks.find((x) => x.id === id);
        if (t && patch) Object.assign(t, patch);
        saveState();
        emitSet(listeners.routine, buildRoutineSnapshot());
        return { ok: true };
      },
      deleteTask: async (id) => {
        state.routine.tasks = state.routine.tasks.filter((x) => x.id !== id);
        saveState();
        emitSet(listeners.routine, buildRoutineSnapshot());
        return { ok: true };
      },
      deleteTemplate: async (id) => {
        state.routine.template = state.routine.template.filter((x) => x.id !== id);
        saveState();
        emitSet(listeners.routine, buildRoutineSnapshot());
        return { ok: true };
      },
      applyProposal: async () => {
        state.routine.proposal = null;
        saveState();
        return { ok: true };
      },
      dismissProposal: async () => {
        state.routine.proposal = null;
        saveState();
        return { ok: true };
      },
      configGet: async () => ({ ...state.routine.config }),
      configSet: async (patch) => {
        state.routine.config = deepMerge(state.routine.config, patch || {});
        saveState();
        return { ...state.routine.config };
      },
      configReset: async () => {
        state.routine.config = defaultRoutineConfig();
        saveState();
        return { ...state.routine.config };
      },
      clearSample: async () => {
        state.routine.sample = false;
        saveState();
        emitSet(listeners.routine, buildRoutineSnapshot());
        return { ok: true };
      },
      claimJudge: async (text) => ({
        ok: true,
        applyable: false,
        category: "other",
        reason: `Browser preview does not evaluate claims with an LLM yet. Add "${String(text || "").slice(0, 60)}" as a quest instead.`,
      }),
      claimApply: async () => ({ ok: false, error: "Claim apply is unavailable in browser preview." }),
    },
    alerts: {
      list: async () => [...state.alerts],
      create: async (input) => {
        const alert = { id: uid("al"), done: false, createdAt: Date.now(), ...(input || {}) };
        state.alerts.push(alert);
        saveState();
        emitSet(listeners.alerts, state.alerts.filter((a) => !a.done).length);
        return { ok: true, id: alert.id };
      },
      cancel: async (id) => {
        state.alerts = state.alerts.filter((a) => a.id !== id);
        saveState();
        emitSet(listeners.alerts, state.alerts.filter((a) => !a.done).length);
        return { ok: true };
      },
      done: async (id) => {
        const a = state.alerts.find((x) => x.id === id);
        if (a) a.done = true;
        saveState();
        emitSet(listeners.alerts, state.alerts.filter((a2) => !a2.done).length);
        return { ok: true };
      },
      snooze: async (id, min) => {
        const a = state.alerts.find((x) => x.id === id);
        if (a) a.dueAt = Date.now() + (Number(min) || 10) * 60000;
        saveState();
        emitSet(listeners.alerts, state.alerts.filter((a2) => !a2.done).length);
        return { ok: true };
      },
      onChange: (cb) => {
        listeners.alerts.add(cb);
        return () => listeners.alerts.delete(cb);
      },
    },
    settings: {
      get: async () => ({ ...state.settings }),
      set: async (patch) => {
        state.settings = deepMerge(state.settings, patch || {});
        saveState();
        emitSet(listeners.settings, { ...state.settings });
        return { ...state.settings };
      },
      resetRoutine: async () => {
        state.routine.config = defaultRoutineConfig();
        saveState();
        return { ...state.routine.config };
      },
      onChange: (cb) => {
        listeners.settings.add(cb);
        return () => listeners.settings.delete(cb);
      },
    },
    orchestrator: {
      run: async () => ({ ok: false, error: "Orchestrated coding loop requires the Ket Code desktop app." }),
      stop: async () => ({ ok: true }),
      onEvent: (cb) => {
        listeners.orchestrator.add(cb);
        return () => listeners.orchestrator.delete(cb);
      },
    },
    study: {
      snapshot: async () => buildStudySnapshot(),
      configGet: async () => ({ ...state.study.config }),
      configSet: async (patch) => {
        state.study.config = deepMerge(state.study.config, patch || {});
        saveState();
        return { ...state.study.config };
      },
      startSession: async ({ topic = "Study", focusMin = null, breakMin = null, mode = "pomodoro" } = {}) => {
        const active = state.study.sessions.find((s) => s.endMs == null);
        if (active) active.endMs = Date.now();
        const s = {
          id: uid("st"),
          topic: String(topic).trim().slice(0, 80) || "Study",
          mode,
          plannedMin: Math.max(1, Number(focusMin ?? state.study.config.focusMin) || 25),
          breakMin: Math.max(1, Number(breakMin ?? state.study.config.breakMin) || 5),
          startMs: Date.now(),
          endMs: null,
          completed: false,
        };
        state.study.sessions.push(s);
        saveState();
        return s;
      },
      endSession: async ({ completed = true, reason = "" } = {}) => {
        const s = state.study.sessions.find((x) => x.endMs == null);
        if (!s) return null;
        s.endMs = Date.now();
        s.completed = Boolean(completed);
        s.reason = String(reason || "");
        const ms = Math.max(0, s.endMs - s.startMs);
        const day = dayKey(new Date(s.startMs));
        const p = state.study.progress[day] || (state.study.progress[day] = { focusMs: 0, sessions: 0, cards: 0 });
        p.focusMs += ms;
        p.sessions += 1;
        if (completed) {
          const tp = state.study.progress.topics || (state.study.progress.topics = {});
          const rec = tp[s.topic] || (tp[s.topic] = { focusMs: 0, sessions: 0, reviews: 0, misses: 0 });
          rec.focusMs += ms;
          rec.sessions += 1;
        }
        saveState();
        return s;
      },
      addMaterial: async (input) => {
        const m = {
          id: uid("mat"),
          kind: input?.kind || "note",
          title: String(input?.title || "Untitled").slice(0, 120),
          text: String(input?.text || "").slice(0, 120000),
          createdAt: Date.now(),
        };
        state.study.materials.push(m);
        saveState();
        return m;
      },
      updateMaterial: async (id, patch) => {
        const m = state.study.materials.find((x) => x.id === id);
        if (m && patch) Object.assign(m, patch);
        saveState();
        return m || null;
      },
      deleteMaterial: async (id) => {
        state.study.materials = state.study.materials.filter((x) => x.id !== id);
        saveState();
        return { ok: true };
      },
      addCards: async (items, materialId = null) => {
        const today = dayKey();
        const created = (items || []).map((it) => {
          const c = {
            id: uid("card"),
            materialId,
            front: String(it.front || ""),
            back: String(it.back || ""),
            topic: String(it.topic || "General"),
            box: 0,
            dueDay: today,
            createdAt: Date.now(),
          };
          state.study.cards.push(c);
          return c;
        });
        saveState();
        return created;
      },
      deleteCard: async (id) => {
        state.study.cards = state.study.cards.filter((c) => c.id !== id);
        saveState();
        return { ok: true };
      },
      gradeCard: async (id, quality) => {
        const c = state.study.cards.find((x) => x.id === id);
        if (!c) return null;
        const q = Number(quality) || 0;
        const today = dayKey();
        c.box = q >= 3 ? Math.min(SRS_INTERVALS.length - 1, (c.box || 0) + 1) : 0;
        c.dueDay = addDaysKey(today, SRS_INTERVALS[c.box]);
        const p = state.study.progress[today] || (state.study.progress[today] = { focusMs: 0, sessions: 0, cards: 0 });
        p.cards += 1;
        saveState();
        return c;
      },
      dueCards: async () => {
        const today = dayKey();
        return state.study.cards.filter((c) => c.dueDay <= today);
      },
      addSummary: async ({ materialId = null, text = "" } = {}) => {
        const s = { id: uid("sum"), materialId, text: String(text || ""), createdAt: Date.now() };
        state.study.summaries.push(s);
        saveState();
        return s;
      },
      extractPdf: async (_base64, title) => ({ ok: false, title: title || "", text: "", error: "PDF extraction requires the Ket Code desktop app." }),
    },
    safestate: {
      list: async () => [...state.snapshots],
      snapshot: async (label) => {
        const snap = { id: uid("snap"), label: label || "manual", createdAt: Date.now() };
        state.snapshots.unshift(snap);
        saveState();
        return { ok: true, snapshot: snap };
      },
      rollback: async () => ({ ok: false, error: "Rollback is only available in the desktop app." }),
      relaunch: async () => ({ ok: true }),
    },
    cleaner: { scan: async () => ({ ok: true, report: [] }), clean: async () => ({ ok: true, report: [] }) },
    power: {
      schedule: async () => ({ ok: false, error: "Power controls require the desktop app." }),
      cancel: async () => ({ ok: true }),
      onExecuted: (cb) => {
        listeners.power.add(cb);
        return () => listeners.power.delete(cb);
      },
    },
    voice: {
      transcribe: async () => ({ text: "" }),
      transcribeLocal: async () => ({ text: "" }),
      status: async () => ({ available: false, webPreview: true }),
      ensureModel: async () => ({ ok: false, error: "Offline Whisper model download requires the desktop app." }),
      onModelProgress: (cb) => {
        listeners.voiceProgress.add(cb);
        return () => listeners.voiceProgress.delete(cb);
      },
    },
    webconsult: {
      ask: async () => ({ ok: false, error: "Web AI consult requires the desktop app." }),
      login: async () => ({ ok: false, error: "Web AI sign-in requires the desktop app." }),
      list: async () => [],
    },
    webdrop: {
      save: async () => ({ ok: false, error: "Saving dropped files requires the desktop app." }),
      open: async () => ({ ok: false }),
    },
    webpool: {
      status: async () => [],
      setEnabled: async () => ({ ok: true }),
      setCap: async () => ({ ok: true }),
      signIn: async () => ({ ok: false, error: "Requires desktop app." }),
    },
    selfreview: {
      status: async () => ({ ok: true }),
      run: async () => ({ ok: false, error: "Self-review requires the desktop app." }),
      apply: async () => ({ ok: false }),
      rollback: async () => ({ ok: false }),
      notes: async () => [],
      deleteNote: async () => ({ ok: true }),
    },
    webgen: {
      diff: async () => ({ ok: true, files: [] }),
      apply: async () => ({ ok: false }),
      discard: async () => ({ ok: true }),
      sent: async () => ({ ok: true }),
    },
    webimage: { get: async () => null },
    skills: { list: async () => [] },
    plugins: {
      list: async () => [],
      install: async () => ({ ok: false, error: "Plugins require the desktop app." }),
      remove: async () => ({ ok: true }),
      mcpStart: async () => ({ ok: false, error: "MCP servers require the desktop app." }),
      mcpStop: async () => ({ ok: true }),
    },
    selfimprove: {
      status: async () => ({ hasSource: false, customRenderer: false, lastGood: false, work: [], health: {} }),
      start: async () => ({ dir: "" }),
      preview: async () => ({ ok: true, diff: { files: [] } }),
      apply: async () => ({ ok: true }),
      discard: async () => ({ ok: true }),
      revert: async () => ({ ok: false, error: "Revert requires the desktop app." }),
    },
    checkpoints: {
      make: async () => ({ ok: false }),
      undo: async () => ({ ok: false, error: "Checkpoints require the desktop app." }),
      has: async () => false,
    },
    app: {
      info: async () => ({
        version: "5.15.0",
        dataDir: "browser-localStorage",
        projectDir: "ket-code (web preview)",
        blockedRequests: 0,
        rendererCustom: false,
        plugins: 0,
        sttAvailable: false,
      }),
      listProjectFiles: async () => ({ files: [] }),
      openDataFolder: async () => ({ ok: false }),
      pickFolder: async () => null,
      setPermissionMode: async (mode) => {
        state.settings.permissionMode = mode;
        saveState();
        emitSet(listeners.settings, { ...state.settings });
        return { ok: true };
      },
      minimize: () => {},
      onNavigate: (cb) => {
        listeners.navigate.add(cb);
        return () => listeners.navigate.delete(cb);
      },
      onRoutineChanged: (cb) => {
        listeners.routine.add(cb);
        return () => listeners.routine.delete(cb);
      },
      onGuardianEvent: (cb) => {
        listeners.guardian.add(cb);
        return () => listeners.guardian.delete(cb);
      },
    },
    smoke: {
      onBegin: () => {},
      report: () => {},
    },
  };
})();
