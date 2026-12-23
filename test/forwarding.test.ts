import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "../server";
import { ChatBridge, type ChatInput } from "../chat";
import { routeUpdate } from "../ingress";
import { downloadTelegramFile } from "../adapters";
import type { Store } from "../model";

const owner = 42;
const project = { kind: "standard", id: "proj_a", name: "Alpha" };
const thread = {
  id: "thr_a",
  title: "Design",
  projectId: project.id,
  visibility: "visible",
  status: "idle",
};
const forwarded = { forward_origin: { type: "hidden_user" } };
const album = [
  { forum_topic_created: { is_name_implicit: true, name: "Update" } },
  { ...forwarded, text: "/tasks" },
  {
    ...forwarded,
    media_group_id: "11",
    photo: [{ file_id: "small" }, { file_id: "large", file_size: 4 }],
    caption: "Screen A",
  },
  {
    ...forwarded,
    document: {
      file_id: "doc",
      file_name: "../work.pdf",
      mime_type: "application/pdf",
      file_size: 4,
    },
    caption: "Brief",
  },
];
function update(n: number, part: any, topic = 700) {
  const message = {
    chat: { id: owner, type: "private" },
    message_id: n,
    message_thread_id: topic,
  };
  const from = { id: owner };
  return part.callback
    ? {
        update_id: n,
        callback_query: { id: String(n), from, message, data: part.callback },
      }
    : { update_id: n, message: { ...message, from, ...part } };
}
const uploaded = (a: any) => ({
  type: a.mimeType.startsWith("image/") ? "localImage" : "localFile",
  path: "uploads/" + a.filename,
  name: a.filename,
  sizeBytes: a.clientFile.byteLength,
  mimeType: a.mimeType,
});
function fixture() {
  const data = new Map<string, any>();
  const store: Store = {
    get: (k) => structuredClone(data.get(k)),
    put: (k, v) => data.set(k, structuredClone(v)),
    del: (k) => {
      data.delete(k);
    },
    list: (p) =>
      [...data]
        .filter(([k]) => k.startsWith(p))
        .map(([key, value]) => ({ key, value: structuredClone(value) })),
    atomic: (f) => f(),
  };
  const cards: any[] = [],
    writes: any[] = [],
    uploads: any[] = [];
  let serial = 0;
  let confirm = false;
  const hidden = new Set<string>();
  const sdk: any = {
    projects: {
      get: async ({ projectId }: any) => ({ ...project, id: projectId }),
      list: async () => [project, { ...project, id: "proj_b", name: "Beta" }],
      attachments: {
        upload: async (a: any) => {
          uploads.push(a);
          return uploaded(a);
        },
      },
    },
    threads: {
      get: async () => thread,
      list: async () => [thread],
      events: { list: async () => [{ seq: 5 }] },
      interactions: { list: async () => [] },
      spawn: async (a: any) => {
        writes.push(a);
        return thread;
      },
      send: async (a: any) => {
        writes.push(a);
      },
    },
  };
  const make = () =>
    new ChatBridge({
      store,
      sdk,
      signal: new AbortController().signal,
      owner: () => owner,
      rich: () => false,
      botName: () => "demo_bot",
      baseUrl: "https://bb.example",
      confirmNewChat: () => confirm,
      hiddenTargets: async () => hidden,
      download: async () => new Uint8Array(4),
      transcribe: async () => "voice",
      tg: async (method, body) => {
        cards.push({ method, ...body });
        return { message_id: 50 + cards.length } as any;
      },
    });
  let bridge = make();
  const input = (part: any, topic?: number): ChatInput => {
    const route = routeUpdate(update(++serial, part, topic), owner);
    assert.equal(route.kind, "chat");
    return route.input;
  };
  const send = async (part: any, topic?: number) => {
    await bridge.handle(input(part, topic));
    await bridge.flush();
  };
  const button = (match: RegExp) => {
    const btn = cards
      .at(-1)
      ?.reply_markup?.inline_keyboard.flat()
      .find((b: any) => match.test(b.text));
    assert.ok(btn, "missing " + match + " in " + JSON.stringify(cards.at(-1)));
    return btn.callback_data;
  };
  const choose = (match: RegExp) => send({ callback: button(match) });
  const flushDue = async () => {
    for (const [k, v] of data)
      if (k.startsWith("chat:batch:") && v.due) v.due = 1;
    await bridge.tick();
    await delay(0);
    await bridge.flush();
  };
  return {
    cards,
    hidden,
    writes,
    uploads,
    data,
    sdk,
    send,
    button,
    choose,
    flushDue,
    input,
    get bridge() {
      return bridge;
    },
    restart() {
      bridge = make();
      bridge.recover();
    },
    confirm() {
      confirm = true;
    },
  };
}

test("one picker across a restart, updated comment, one ordered request with actual uploads", async () => {
  const f = fixture();
  for (const p of album) await f.send(p);
  assert.equal(f.cards.length + f.writes.length + f.uploads.length, 0);
  f.restart();
  await f.flushDue();
  assert.equal(f.cards.length, 1);
  assert.match(f.cards[0].text, /Сообщений — 3, вложений — 2/);
  const old = f.button(/Новый чат/);
  await f.send({ text: "Compare" });
  await f.flushDue();
  assert.equal(f.cards.at(-1).method, "editMessageText");
  const fresh = f.button(/Новый чат/);
  await f.send({ callback: old });
  assert.equal(f.writes.length, 0);
  await f.send({ callback: fresh });
  assert.match(f.cards.at(-1).text, /Ответ придёт сюда/);
  await f.send({ callback: fresh });
  assert.equal(f.writes.length, 1);
  assert.deepEqual(
    f.uploads.map((x) => x.filename),
    ["telegram-3.jpg", "work.pdf"],
  );
  const { input, projectId } = f.writes[0];
  assert.equal(projectId, project.id);
  assert.deepEqual(
    input.map((i: any) => i.type),
    ["text", "localImage", "localFile"],
  );
  assert.match(input[0].text, /↪ \/tasks.*Screen A.*Brief.*Compare/s);
  assert.equal(input[1].path, "uploads/telegram-3.jpg");
  assert.equal(input[2].name, "work.pdf");
  assert.equal(f.data.has("chat:batch:700"), false);
  await f.send({ text: "Next" });
  assert.equal(f.writes[1].threadId, thread.id);
});

test("a connected chat receives the batch once without moving its observer", async () => {
  const f = fixture();
  const saved = {
    topicId: 101,
    threadId: thread.id,
    projectId: project.id,
    cursor: 9,
    revision: "x",
    ready: false,
  };
  f.data.set("chat:binding:101", saved);
  await f.send(album[2]);
  await f.send({ text: "/menu" });
  await f.choose(/Design/);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].threadId, thread.id);
  assert.deepEqual(f.bridge.bindings(), [saved]);
  assert.equal(
    f.cards.at(-1).reply_markup.inline_keyboard[0][0].url,
    "https://t.me/demo_bot/101",
  );
});

test("pick a previously unconnected chat and continue the same conversation", async () => {
  const f = fixture();
  await f.send(album[2]);
  await f.flushDue();
  await f.choose(/существующий/);
  await f.choose(/Alpha/);
  await f.choose(/Design/);
  assert.equal(f.bridge.bindings()[0].cursor, 5);
  await f.send({ text: "ok" });
  assert.deepEqual(
    f.writes.map((a) => a.threadId),
    [thread.id, thread.id],
  );
});

test("no partial prompt on file failure, retry reuses confirmed project uploads", async () => {
  const f = fixture();
  let failed = false;
  const upload = f.sdk.projects.attachments.upload;
  f.sdk.projects.attachments.upload = async (a: any) => {
    if (!failed && a.filename === "work.pdf") {
      failed = true;
      throw Error("offline");
    }
    return upload(a);
  };
  for (const p of album) await f.send(p);
  await f.flushDue();
  await f.choose(/Новый чат/);
  assert.equal(f.writes.length, 0);
  assert.match(f.cards.at(-1).text, /Подборка сохранена/);
  await f.choose(/Новый чат/);
  assert.equal(f.writes.length, 1);
  assert.equal(f.uploads.length, 2);
});

test("ambiguous BB mutation is never repeated", async () => {
  const f = fixture();
  f.sdk.threads.spawn = async (a: any) => {
    f.writes.push(a);
    throw Error("timeout");
  };
  await f.send(album[1]);
  await f.flushDue();
  const callback = f.button(/Новый чат/);
  await f.send({ callback });
  assert.match(f.cards.at(-1).text, /не подтверждена/);
  f.restart();
  await f.send({ callback });
  assert.equal(f.writes.length, 1);
  assert.equal(f.data.has("chat:batch:700"), false);
});

test("cancel, stale callback in another topic, expired batch, reserved SMS", async () => {
  const f = fixture();
  await f.send(album[2]);
  await f.flushDue();
  const callback = f.button(/Новый чат/);
  const cancel = f.button(/Отменить/);
  await f.send({ callback }, 800);
  await f.send({ callback: cancel });
  await f.send({ callback });
  assert.equal(f.data.has("chat:batch:700"), false);
  f.data.set("topic:sms", { key: "sms", threadId: 800 });
  await f.send(album[2], 800);
  assert.equal(f.data.has("chat:batch:800"), false);
  await f.send(album[3]);
  f.data.get("chat:batch:700").expires = 10;
  await f.flushDue();
  assert.equal(f.data.has("chat:batch:700"), false);
  assert.equal(f.uploads.length + f.writes.length, 0);
});

test("another project, new-chat confirmation, forwarded yes cannot confirm", async () => {
  const f = fixture();
  f.confirm();
  await f.send(album[2]);
  await f.flushDue();
  await f.choose(/Другой проект/);
  await f.choose(/Beta/);
  await f.send({ ...forwarded, text: "да" });
  await f.flushDue();
  assert.equal(f.uploads.length + f.writes.length, 0);
  await f.choose(/Другой проект/);
  await f.choose(/Beta/);
  await f.send({ text: "да" });
  assert.equal(f.writes.length, 1);
  assert.equal(f.uploads[0].projectId, "proj_b");
});

test("oversize file or pending interaction cannot send a partial request", async () => {
  const f = fixture();
  await f.send({ document: { file_id: "big", file_size: 20_000_001 } });
  await f.flushDue();
  assert.match(f.cards.at(-1).text, /20 МБ/);
  await f.choose(/Отменить/);
  f.sdk.threads.interactions.list = async () => [{ status: "pending" }];
  await f.send(album[2]);
  await f.flushDue();
  await f.choose(/Чаты ·/);
  await f.choose(/Design/);
  assert.match(f.cards.at(-1).text, /ответь на вопрос/);
  assert.equal(f.uploads.length + f.writes.length, 0);
});

test("Telegram file download checks the stream and path even without a size header", async (t) => {
  const signal = new AbortController().signal;
  let path = "../private";
  t.mock.method(globalThis, "fetch", async (url: string) =>
    url.endsWith("/getFile")
      ? Response.json({ ok: true, result: { file_path: path } })
      : new Response(new Uint8Array(5)),
  );
  const read = (size: number, limit = 10) =>
    downloadTelegramFile(async () => "fake", signal, "a", limit, size);
  await assert.rejects(read(5), /path_invalid/);
  path = "photos/1.jpg";
  await assert.rejects(read(4), /incomplete/);
  await assert.rejects(read(0, 4), /too_large/);
  assert.equal((await read(5)).length, 5);
});

test(
  "BB services with SQLite: Telegram updates → picker → getFile → native attachments → one spawn",
  { timeout: 12_000 },
  async (t) => {
    const queue: any[] = album.map((p, i) => update(i + 1, p));
    const posts: any[] = [],
      downloads: string[] = [],
      uploads: any[] = [],
      writes: any[] = [];
    t.mock.method(
      globalThis,
      "fetch",
      async (url: string, opts: RequestInit) => {
        const method = url.split("/").pop();
        if (url.includes("/file/bot")) {
          downloads.push(method!);
          return new Response(new Uint8Array([5, 6, 7, 8]));
        }
        const body = JSON.parse(String(opts.body));
        const ok = (result: any) => Response.json({ ok: true, result });
        if (method === "getUpdates") {
          await delay(15);
          return ok(queue.splice(0));
        }
        if (method === "getFile")
          return ok({ file_path: "files/" + body.file_id });
        if (method === "answerCallbackQuery") return ok(true);
        posts.push({ method, ...body });
        return ok({ message_id: body.message_id ?? 120 });
      },
    );
    const { bb, harness } = createFakePluginHost({
      pluginId: "telegram-projects",
      settings: {
        enabled: true,
        chatEnabled: true,
        botToken: "fake",
        appUrl: "https://bb.example",
      },
      sdk: {
        projects: {
          list: async () => [project],
          get: async () => project,
          attachments: {
            upload: async (a: any) => {
              uploads.push(a);
              return uploaded(a);
            },
          },
        },
        threads: {
          spawn: async (args: any) => {
            writes.push(args);
            return thread;
          },
          get: async () => thread,
          events: { list: async () => [] },
          interactions: { list: async () => [] },
        },
      } as any,
    });
    await plugin(bb);
    const db = bb.storage.database();
    db.prepare("INSERT INTO state VALUES (?,?)").run(
      "owner:id",
      JSON.stringify(owner),
    );
    const chat = harness.behavior.runService("telegram-chat");
    const ingress = harness.behavior.runService("telegram-ingress");
    const until = async (probe: () => boolean) => {
      for (let i = 0; i < 250 && !probe(); i++) await delay(20);
      assert.ok(probe(), "expected service event");
    };
    try {
      await until(() => posts.length > 0);
      assert.equal(posts.length, 1);
      assert.equal(posts[0].method, "sendMessage");
      assert.equal(posts[0].message_thread_id, 700);
      assert.match(posts[0].text, /Сообщений — 3, вложений — 2/);
      const callback =
        posts[0].reply_markup.inline_keyboard[0][0].callback_data;
      queue.push(update(5, { callback }), update(5, { callback }));
      await until(() => posts.length >= 2);
      assert.equal(posts[1].method, "editMessageText");
      assert.equal(posts[1].message_id, 120);
      assert.match(posts[1].text, /Отправлено/);
      assert.deepEqual(downloads, ["large", "doc"]);
      assert.equal(uploads.length, 2);
      assert.deepEqual(Array.from(uploads[0].clientFile), [5, 6, 7, 8]);
      assert.equal(writes.length, 1);
      assert.equal(writes[0].input.length, 3);
      const saved = db
        .prepare(
          "SELECT value FROM state WHERE key LIKE 'chat:in:%' OR key LIKE 'chat:batch:%'",
        )
        .all();
      assert.doesNotMatch(JSON.stringify(saved), /fileId|Screen A|Brief/);
    } finally {
      ingress.controller.abort();
      chat.controller.abort();
      await Promise.all([chat.done, ingress.done]);
      await harness.lifecycle.dispose();
    }
  },
);

test("bound topic keeps ordinary messages direct and groups two forwarded files", async () => {
  const f = fixture();
  f.data.set("chat:binding:700", {
    topicId: 700,
    threadId: thread.id,
    projectId: project.id,
    cursor: 9,
    revision: "x",
    ready: false,
  });
  await f.send({ text: "hello" });
  assert.equal(f.writes[0].input[0].text, "hello");
  await f.send(album[2]);
  await f.send(album[3]);
  await f.flushDue();
  assert.equal(f.writes.length, 1);
  await f.choose(/Design/);
  assert.equal(f.writes[1].threadId, thread.id);
  assert.equal(f.writes[1].input.length, 3);
  assert.equal(f.bridge.bindings().length, 1);
});

test("hidden and archived chat cannot receive a batch, forwarded /cancel stays content", async () => {
  const f = fixture();
  await f.send({ ...forwarded, text: "/cancel" });
  await f.send({ ...forwarded, voice: { file_id: "voice", duration: 1 } });
  await f.flushDue();
  await f.choose(/Чаты ·/);
  f.sdk.threads.get = async () => ({ ...thread, archivedAt: Date.now() });
  await f.choose(/Design/);
  assert.equal(f.writes.length, 0);
  assert.match(f.cards.at(-1).text, /Подборка сохранена/);
  f.sdk.threads.get = async () => ({ ...thread, visibility: "hidden" });
  await f.choose(/Чаты ·/);
  await f.choose(/Design/);
  assert.equal(f.writes.length, 0);
  await f.choose(/Новый чат/);
  assert.match(f.writes[0].input[0].text, /↪ \/cancel.*voice/s);
});

test("one forwarded audio file is uploaded as-is, plain voice keeps its transcription", async () => {
  const f = fixture();
  await f.send({
    ...forwarded,
    audio: {
      file_id: "song",
      file_name: "sample.mp3",
      mime_type: "audio/mpeg",
    },
  });
  await f.flushDue();
  await f.choose(/Новый чат/);
  assert.equal(f.writes[0].input[1].name, "sample.mp3");
  await f.send({ voice: { file_id: "voice", duration: 1 } });
  assert.equal(f.writes[1].input[0].text, "voice");
});

test("a stale card, a delayed retry or a second tap cannot revive a canceled batch", async () => {
  const f = fixture();
  await f.send(album[2]);
  await f.flushDue();
  const callback = f.button(/Новый чат/);
  await f.send({ text: "/cancel" });
  await f.send({ callback });
  f.restart();
  await f.flushDue();
  assert.equal(f.data.has("chat:batch:700"), false);
  assert.equal(f.uploads.length + f.writes.length, 0);
});

test("visibility filters shortcuts and both project lists, including changes before selection", async () => {
  const f = fixture();
  f.hidden.add("p:proj_b");
  await f.send(album[2]);
  await f.flushDue();
  for (const screen of [/Другой проект/, /существующий/]) {
    await f.choose(screen);
    assert.doesNotMatch(JSON.stringify(f.cards.at(-1)), /Beta/);
    await f.choose(/В начало/);
  }
  f.hidden.clear();
  f.hidden.add("p:proj_a");
  await f.choose(/Новый чат/);
  assert.match(f.cards.at(-1).text, /Проект недоступен/);
  assert.doesNotMatch(JSON.stringify(f.cards.at(-1)), /Alpha/);
  assert.equal(
    f.writes.length + f.uploads.length + f.bridge.bindings().length,
    0,
  );
  assert.equal(f.data.has("chat:batch:700"), true);
});

test("configured topic keeps its section, host, model and profile across batch and /new", async () => {
  const f = fixture();
  const options = {
    folderId: "design",
    hostId: "machine",
    model: "preferred",
    providerId: "agent",
    profileId: "profile",
    profileTarget: { hostId: "machine", environmentId: "env", cwd: "/design" },
  };
  const binding = {
    topicId: 700,
    projectId: project.id,
    threadId: null,
    ready: true,
    revision: "x",
    cursor: 0,
    ...options,
  };
  f.data.set("chat:binding:700", binding);
  f.sdk.plugins = {
    callRpc: async ({ method }: any) =>
      method === "select"
        ? { token: "selection" }
        : {
            folders: [
              {
                id: "design",
                name: "Design",
                projectId: project.id,
                hostId: "machine",
                path: "/design",
              },
            ],
          },
  };
  f.sdk.environments = {
    list: async () => [
      { id: "env", projectId: project.id, hostId: "machine", path: "/design" },
    ],
  };
  f.sdk.providers = {
    list: async () => [],
    models: async () => ({ models: [] }),
  };
  f.sdk.hosts = { get: async () => ({ name: "machine" }) };
  await f.send(album[2]);
  await f.flushDue();
  await f.choose(/Новый чат/);
  await f.send({ text: "/new" });
  assert.deepEqual(
    JSON.parse(JSON.stringify({ ...f.bridge.bindings()[0], revision: "x" })),
    binding,
  );
  await f.send({ text: "Next" });
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[1].environment.workspace.path, "/design");
  assert.equal(f.writes[1].model, "preferred");
  assert.match(f.writes[1].prompt, /selection.*\nNext/);
});

test("the pending first instruction and screenshot travel together after yes", async () => {
  const f = fixture();
  f.confirm();
  f.data.set("chat:binding:700", {
    topicId: 700,
    threadId: null,
    projectId: project.id,
    cursor: 0,
    revision: "x",
    ready: true,
  });
  await f.send({ text: "Review this screenshot" });
  await f.send(album[2]);
  await f.flushDue();
  assert.match(f.cards.at(-1).text, /Сообщений — 2, вложений — 1/);
  await f.choose(/Новый чат/);
  assert.equal(f.writes.length + f.uploads.length, 0);
  await f.send({ text: "да" });
  assert.equal(f.writes.length, 1);
  assert.match(f.writes[0].input[0].text, /Review this screenshot.*Screen A/s);
  assert.equal(f.writes[0].input[1].type, "localImage");
  assert.ok(!f.data.has("chat:draft:700"));
});
