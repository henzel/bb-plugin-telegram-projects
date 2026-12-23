import { z } from "zod";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { STALE_READ_MS, type Event, type Project, type Store } from "./model";

const trackerSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  linkedBbProjectId: z.string().nullable(),
});
const taskSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  projectId: z.string(),
  title: z.string(),
  updatedAt: z.string(),
  dueDate: z.string().nullable(),
  status: z.enum([
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "done",
    "canceled",
  ]),
});
const pageSchema = z.object({
  tasks: z.array(taskSchema),
  nextCursor: z.string().min(1).nullable(),
});
const workerSchema = z.object({
  threadId: z.string(),
  liveStatus: z
    .string()
    .nullable()
    .transform((status) => (status === "error" ? "failed" : status)),
  updatedAt: z.string(),
});
type Worker = z.infer<typeof workerSchema>;
type Snapshot = z.infer<typeof taskSchema> & { workers: Worker[] };
type Tracker = z.infer<typeof trackerSchema>;
type Plugins = BbPluginApi["sdk"]["plugins"];
export type TaskRow = {
  project: Project;
  task: { id: string; title: string; status: string };
  tracker?: string;
  trackerTaskId?: string;
};

export function tasksError(error: unknown) {
  if (error instanceof z.ZodError) return "tasks_bad_answer";
  if (error instanceof Error && error.message === "tasks_pagination_invalid")
    return error.message;
  // Never send exception text or RPC payloads to diagnostics.
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" &&
    /^(EINVAL|ENOENT|EACCES|ETIMEDOUT|ECONNREFUSED)$/.test(code)
    ? "tasks_rpc_unavailable:" + code
    : "tasks_rpc_unavailable";
}

const running = (w: Worker) =>
  w.liveStatus === "starting" || w.liveStatus === "working";
const prefix = (tracker: Tracker) =>
  "bbtask:" + tracker.linkedBbProjectId + ":" + tracker.id + ":";

function saveSnapshot(
  store: Store,
  tracker: Tracker,
  tasks: Snapshot[],
  now: number,
) {
  const base = prefix(tracker);
  const previous = store.get<number>(base + "read");
  const notify = previous !== undefined && now - previous <= STALE_READ_MS;
  const seen = new Set<string>();
  for (const task of tasks) {
    const key = base + "item:" + task.id;
    seen.add(key);
    const old = store.get<Snapshot>(key);
    const queue = (kind: string, version = task.updatedAt) => {
      const event: Event = {
        id: base + task.id + ":" + kind + ":" + version,
        projectId: tracker.linkedBbProjectId!,
        taskId: task.id,
        key: task.key,
        tracker: tracker.name,
        title: task.title,
        kind,
        status: task.status,
        at: new Date(now).toISOString(),
        urgent: task.status === "in_review" || kind === "worker_error",
        source: "tasks",
        dueDate: task.dueDate,
      };
      if (!store.get("sent:" + event.id)) store.put("queue:" + event.id, event);
    };
    if (notify) {
      if (!old) queue("created");
      if (
        old
          ? old.status !== task.status
          : ["in_review", "done", "canceled"].includes(task.status)
      )
        queue("status");
      if (old && old.dueDate !== task.dueDate) queue("due");
      const started = task.workers.find(running);
      if (started && !old?.workers.some(running))
        queue("started", started.threadId + ":" + started.updatedAt);
      else if (!started && task.status === "in_progress" && !old)
        queue("started");
      for (const w of task.workers) {
        if (
          w.liveStatus === "failed" &&
          !old?.workers.some(
            (x) => x.threadId === w.threadId && x.liveStatus === "failed",
          )
        )
          queue("worker_error", w.threadId + ":" + w.updatedAt);
      }
    }
    store.put(key, task);
  }
  for (const { key } of store.list(base + "item:"))
    if (!seen.has(key)) store.del(key);
  store.put(base + "read", now);
}

// BB Tasks exposes these RPCs on the server. No CLI, shell or platform-specific launcher.
export async function readTrackedTasks(
  plugins: Plugins,
  store: Store,
  projects: Project[],
  signal: AbortSignal,
  now = Date.now(),
) {
  const call = (method: string, input: Record<string, string | number>) =>
    plugins.callRpc({
      pluginId: "tasks",
      method,
      input,
      outputSchema: z.unknown(),
      signal,
    });
  const trackers = z
    .object({ projects: z.array(trackerSchema) })
    .parse(await call("listProjects", {})).projects;
  const rows: TaskRow[] = [];
  const completed = new Map<Tracker, Snapshot[]>();
  for (const tracker of trackers) {
    const project = projects.find((p) => p.id === tracker.linkedBbProjectId);
    if (!project) continue;
    const items: Snapshot[] = [];
    const ids = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = pageSchema.parse(
        await call("listTasks", {
          projectId: tracker.id,
          limit: 500,
          ...(cursor ? { cursor } : {}),
        }),
      );
      for (const t of page.tasks) {
        if (t.projectId !== tracker.id || ids.has(t.id))
          throw Error("tasks_pagination_invalid");
        ids.add(t.id);
        items.push({ ...t, workers: [] });
      }
      cursor = page.nextCursor;
      if (
        items.length > 50_000 ||
        (cursor && (cursors.has(cursor) || !page.tasks.length))
      )
        throw Error("tasks_pagination_invalid");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    if (items.length) {
      // Batch reading the board avoids a separate request per idle task on every poll.
      const cardMeta = await call("listTaskCardMeta", {
        projectId: tracker.id,
      }).catch((error: unknown) => {
        signal.throwIfAborted();
        // Older versions lack board metadata. The per-task RPC is the original source.
        if (
          error instanceof Error &&
          /method.*(missing|not.found|unknown|not.registered)|unknown.*method/i.test(
            error.message,
          )
        )
          return undefined;
        throw error;
      });
      const cards =
        cardMeta === undefined
          ? []
          : z
              .object({
                cards: z.array(
                  z.object({
                    taskId: z.string(),
                    activeThreads: z.array(workerSchema),
                  }),
                ),
              })
              .parse(cardMeta).cards;
      const active = new Map(cards.map((c) => [c.taskId, c.activeThreads]));
      for (const task of items) {
        const old = store.get<Snapshot>(prefix(tracker) + "item:" + task.id);
        task.workers = active.get(task.id) ?? [];
        if (
          cardMeta === undefined ||
          old?.workers.some(
            (w) =>
              running(w) &&
              !task.workers.some((x) => x.threadId === w.threadId),
          )
        ) {
          task.workers = z
            .object({ taskThreads: z.array(workerSchema) })
            .parse(
              await call("listTaskThreads", { taskId: task.id }),
            ).taskThreads;
        }
        rows.push({
          project,
          tracker: tracker.name,
          trackerTaskId: task.id,
          task: { id: task.key, title: task.title, status: task.status },
        });
      }
    }
    completed.set(tracker, items);
  }
  // Publish only a complete read. Never treat a failed page as a deleted task.
  signal.throwIfAborted();
  store.atomic(() => {
    const live = new Set([...completed.keys()].map(prefix));
    for (const { key } of store.list("bbtask:")) {
      if (!live.has(key.split(":").slice(0, 3).join(":") + ":")) store.del(key);
    }
    for (const [tracker, items] of completed)
      saveSnapshot(store, tracker, items, now);
  });
  return { rows, linked: completed.size };
}
