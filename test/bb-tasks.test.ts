import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { readTrackedTasks, tasksError } from "../bb-tasks";
import { type Store, STALE_READ_MS } from "../model";
import {
  fakeTelegram,
  pluginHost,
  OWNER,
  runUntilDrained,
  update,
} from "./sma-support";

const project = { id: "proj_one", name: "One", kind: "standard" };
const tracker = { id: "tracker", name: "Bugs", linkedBbProjectId: project.id };
const task = {
  id: "t1",
  key: "BUG-1",
  projectId: tracker.id,
  title: "Example",
  status: "todo",
  dueDate: null,
  updatedAt: "2026-01-01",
};
function memory(): Store {
  const rows = new Map<string, any>();
  return {
    get: (k) => structuredClone(rows.get(k)),
    put: (k, v) => {
      rows.set(k, structuredClone(v));
    },
    del: (k) => {
      rows.delete(k);
    },
    list: (p) =>
      [...rows]
        .filter(([k]) => k.startsWith(p))
        .map(([key, value]) => ({ key, value: structuredClone(value) })),
    atomic: (f) => f(),
  };
}
function fixture() {
  const state = {
    tasks: [task] as any[],
    active: false,
    broken: false,
    cursorLoop: false,
    projectId: project.id as string | null,
  };
  const calls: any[] = [];
  const plugins: any = {
    list: async () => ({ plugins: [{ id: "tasks", status: "running" }] }),
    callRpc: async ({ pluginId, method, input }: any) => {
      if (pluginId !== "tasks") throw Error("not_installed");
      calls.push({ method, input });
      if (method === "listProjects")
        return {
          projects: [
            { ...tracker, linkedBbProjectId: state.projectId },
            { ...tracker, id: "private", linkedBbProjectId: null },
          ],
        };
      if (method === "listTasks") {
        assert.equal(input.projectId, tracker.id);
        if (state.broken && input.cursor)
          throw Object.assign(Error("sensitive"), { code: "ENOENT" });
        return input.cursor
          ? {
              tasks: state.tasks.slice(1),
              nextCursor: state.cursorLoop ? "next" : null,
            }
          : {
              tasks: state.tasks.slice(0, 1),
              nextCursor: state.tasks.length > 1 ? "next" : null,
            };
      }
      const worker = {
        threadId: "thr_agent",
        updatedAt: "2026-01-02",
        liveStatus: state.active ? "working" : "failed",
      };
      if (method === "listTaskCardMeta")
        return {
          cards: state.active
            ? [{ taskId: "t1", activeThreads: [worker] }]
            : [],
        };
      if (method === "listTaskThreads") return { taskThreads: [worker] };
      throw Error("unknown_method");
    },
  };
  const store = memory();
  const read = (now: number) =>
    readTrackedTasks(
      plugins,
      store,
      [project],
      new AbortController().signal,
      now,
    );
  return {
    state,
    plugins,
    calls,
    read,
    store,
    events: () => store.list<any>("queue:").map((r) => r.value.kind),
  };
}

test("Tasks RPC scopes linked projects, pages atomically and resumes without replaying old changes", async () => {
  const f = fixture();
  await f.read(1);
  assert.deepEqual(f.events(), []);
  f.state.tasks.push({ ...task, id: "t2", key: "BUG-2", title: "New" });
  f.state.broken = true;
  await assert.rejects(
    f.read(2),
    (e) => tasksError(e) === "tasks_rpc_unavailable:ENOENT",
  );
  assert.deepEqual(f.events(), []);
  f.state.broken = false;
  f.state.cursorLoop = true;
  await assert.rejects(f.read(3), /pagination_invalid/);
  f.state.cursorLoop = false;
  const { rows } = await f.read(4);
  assert.deepEqual(
    rows.map((r) => r.task.id),
    ["BUG-1", "BUG-2"],
  );
  assert.deepEqual(f.events(), ["created"]);
  await f.read(5);
  assert.deepEqual(f.events(), ["created"]);
  f.state.tasks[0] = { ...task, status: "done", updatedAt: "2026-01-03" };
  await f.read(5 + STALE_READ_MS + 1);
  assert.deepEqual(f.events(), ["created"]);
  f.state.projectId = null;
  assert.equal((await f.read(6 + STALE_READ_MS)).rows.length, 0);
  assert.equal(f.store.list("bbtask:").length, 0);
  assert.equal(tasksError(Error("secret")), "tasks_rpc_unavailable");
});
test("worker starts, failures, deadlines and review events use the Tasks identity", async () => {
  const f = fixture();
  await f.read(1);
  f.state.active = true;
  await f.read(2);
  f.state.active = false;
  await f.read(3);
  f.state.tasks[0] = {
    ...task,
    status: "in_review",
    dueDate: "2026-03-01",
    updatedAt: "2026-02-01",
  };
  await f.read(4);
  await f.read(5);
  assert.deepEqual(f.events(), ["started", "worker_error", "status", "due"]);
  assert.ok(
    f.store
      .list<any>("queue:")
      .every(
        ({ value: e }) =>
          e.key === "BUG-1" &&
          e.projectId === project.id &&
          e.source === "tasks",
      ),
  );
});

test("Windows CLI path is never executed for Tasks, including sending a real status change through the sync service", async () => {
  const tg = fakeTelegram();
  tg.answers.getMyCommands = () => [];
  const f = fixture();
  const host = await pluginHost(
    {
      chatEnabled: true,
      cliPath: "C:\\Program Files\\BB\\bb.cmd",
      appUrl: "https://bb.example",
    },
    {
      plugins: f.plugins,
      projects: { list: async () => [project] },
      threads: {
        get: async () => ({
          id: "thr_one",
          projectId: project.id,
          visibility: "visible",
        }),
        events: { list: async () => [] },
        interactions: { list: async () => [] },
      },
    },
  );
  host.store.put("owner:id", OWNER);
  host.store.put("chat:binding:100", {
    projectId: project.id,
    topicId: 100,
    threadId: "thr_one",
    revision: "r",
    ready: false,
    cursor: 0,
  });
  host.store.put("chat:binding:200", {
    projectId: "proj_other",
    topicId: 200,
    threadId: null,
    revision: "q",
    ready: true,
    cursor: 0,
  });
  const service = host.harness.behavior.runService("telegram-chat");
  const real = Date.now;
  try {
    await delay(50);
    const a = await host.rpc("sync");
    assert.deepEqual(a.taskSources, ["tasks"]);
    assert.equal(a.linkedTrackers, 1);
    assert.equal(a.tasks, 1);
    assert.ok(!tg.calls.some((c) => c.method === "createForumTopic"));
    assert.ok(!tg.sent().some((c) => c.text.includes("BUG-1")));
    tg.script.push([
      update(1, OWNER, "/tasks", { message_thread_id: 100 }),
      update(2, OWNER, "/tasks", { message_thread_id: 200 }),
    ]);
    await runUntilDrained(host, tg);
    assert.match(
      tg
        .sent()
        .find((x) => x.message_thread_id === 100 && x.text.startsWith("📋"))
        .text,
      /BUG-1/,
    );
    assert.doesNotMatch(
      tg
        .sent()
        .find((x) => x.message_thread_id === 200 && x.text.startsWith("📋"))
        .text,
      /BUG-1/,
    );
    f.state.tasks[0] = { ...task, status: "done", updatedAt: "2026-03-04" };
    Date.now = () => real() + 16000;
    await host.rpc("sync");
    await host.rpc("sync");
    const notices = tg
      .sent()
      .filter((m) => m.text.includes("Задача завершена"));
    assert.equal(notices.length, 1);
    assert.equal(notices[0].message_thread_id, 100);
    assert.equal(
      notices[0].reply_markup.inline_keyboard[0][0].url,
      "https://bb.example/plugins/tasks/tasks/task/BUG-1",
    );
  } finally {
    Date.now = real;
    service.controller.abort();
    await service.done;
    await host.harness.lifecycle.dispose();
    tg.restore();
  }
});

test("malformed Tasks responses are reported without suppressing Lane Pilot", async () => {
  const tg = fakeTelegram();
  tg.answers.getMyCommands = () => [];
  const host = await pluginHost(
    {},
    {
      projects: { list: async () => [project] },
      plugins: {
        list: async () => ({
          plugins: [
            { id: "tasks", status: "running" },
            { id: "lane-pilot", status: "running" },
          ],
        }),
        callRpc: async ({ pluginId, method }: any) => {
          if (pluginId === "tasks") return { unrecognized: "data" };
          if (method === "list_runs") return { runs: [] };
          throw Error("not_supported");
        },
      },
    },
  );
  try {
    host.store.put("owner:id", OWNER);
    const report = await host.rpc("sync");
    assert.deepEqual(report.taskSources, ["lane-pilot"]);
    assert.deepEqual(report.taskErrors, ["tasks_bad_answer"]);
  } finally {
    await host.harness.lifecycle.dispose();
    tg.restore();
  }
});

test("older Tasks servers without board metadata use listTaskThreads", async () => {
  const f = fixture();
  const call = f.plugins.callRpc;
  f.plugins.callRpc = async (a: any) => {
    if (a.method === "listTaskCardMeta") throw Error("RPC method not found");
    return call(a);
  };
  f.state.active = true;
  assert.equal((await f.read(1)).rows.length, 1);
  f.state.active = false;
  await f.read(2);
  assert.deepEqual(f.events(), ["worker_error"]);
});

test("older task thread statuses allow null and report error as failure", async () => {
  const f = fixture();
  const call = f.plugins.callRpc;
  let status: string | null = null;
  f.plugins.callRpc = async (a: any) => {
    if (a.method === "listTaskCardMeta") throw Error("unknown method");
    if (a.method === "listTaskThreads")
      return {
        taskThreads: [
          {
            threadId: "thr_agent",
            updatedAt: "2026-03-01",
            liveStatus: status,
          },
        ],
      };
    return call(a);
  };
  await f.read(1);
  status = "error";
  await f.read(2);
  await f.read(3);
  assert.deepEqual(f.events(), ["worker_error"]);
});

test("linked Tasks status goes to its main topic even when Lane Pilot fails", async () => {
  const tg = fakeTelegram();
  tg.answers.getMyCommands = () => [];
  const f = fixture();
  f.plugins.list = async () => ({
    plugins: [
      { id: "tasks", status: "running" },
      { id: "lane-pilot", status: "running" },
    ],
  });
  const host = await pluginHost(
    { cliPath: "C:\\BB\\dist\\bb", appUrl: "https://bb.example" },
    {
      projects: { list: async () => [project] },
      plugins: f.plugins,
    },
  );
  const real = Date.now;
  try {
    host.store.put("owner:id", OWNER);
    host.store.put("topicsBootstrapped", true);
    for (const topic of [
      { key: "navigation", threadId: 1, name: "🧭 Навигация" },
      { key: project.id, threadId: 2, name: project.name },
    ])
      host.store.put("topic:" + topic.key, { ...topic, creating: false });
    const first = await host.rpc("sync");
    assert.deepEqual(first.taskSources, ["tasks"]);
    assert.deepEqual(first.taskErrors, ["lane_pilot_unavailable"]);
    f.state.tasks[0] = { ...task, status: "done", updatedAt: "2026-03-04" };
    Date.now = () => real() + 16000;
    await host.rpc("sync");
    const notices = tg.sent().filter((m) => m.text.includes("BUG-1"));
    assert.equal(notices.length, 1);
    assert.equal(notices[0].message_thread_id, 2);
  } finally {
    Date.now = real;
    await host.harness.lifecycle.dispose();
    tg.restore();
  }
});
