import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { ChatInput } from "./chat";
import type { Store } from "./model";

export const fileLimit = 20_000_000;
export const attachmentSchema = z.object({
  fileId: z.string().min(1).max(512),
  name: z.string().min(1).max(200),
  mime: z.string().max(120),
  size: z.number().int().nonnegative(),
});
export type Attachment = z.infer<typeof attachmentSchema>;
type SDK = BbPluginApi["sdk"];
type Uploaded = Awaited<ReturnType<SDK["projects"]["attachments"]["upload"]>>;
type Part = Pick<
  ChatInput,
  "messageId" | "text" | "attachment" | "voice" | "forwarded"
> & {
  uploaded?: { projectId: string; file: Uploaded };
};
export type Batch = {
  ownerId: number;
  topicId: number;
  id: string;
  revision: string;
  parts: Part[];
  due?: number;
  expires: number;
  card?: number;
  confirm?: string;
  overflow?: boolean;
};

export function fileInfo(
  message: any,
  forwarded: boolean,
): Attachment | undefined {
  // Telegram returns several sizes of the same photo. Only fetch the largest.
  const photo = message.photo?.at(-1);
  const file =
    photo ??
    message.document ??
    message.video ??
    message.animation ??
    (forwarded && (message.audio ?? message.video_note ?? message.sticker));
  if (!file) return;
  const fallback = photo
    ? "jpg"
    : message.document || message.audio || message.sticker
      ? "bin"
      : "mp4";
  const name = String(file.file_name ?? "")
    .split(/[\\/]/)
    .pop()!
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/^\.+/, "")
    .trim()
    .slice(-200);
  const mime = photo ? "image/jpeg" : file.mime_type;
  return {
    fileId: file.file_id,
    name: name || `telegram-${message.message_id}.${fallback}`,
    mime:
      typeof mime === "string" &&
      /^[\w+.-]+\/[\w+.-]+$/.test(mime) &&
      mime.length <= 120
        ? mime
        : "application/octet-stream",
    size: file.file_size ?? 0,
  };
}

export const batchKey = (topic: number) => "chat:batch:" + topic;
export const welcomeKey = (topic: number) => "chat:welcome:" + topic;
export function collect(
  store: Store,
  input: ChatInput,
  old?: Batch,
  draft?: string,
) {
  const {
    topicId,
    ownerId,
    updateId,
    messageId,
    text,
    voice,
    attachment,
    forwarded,
  } = input;
  const parts: Part[] =
    old?.parts ?? (draft ? [{ messageId: -1, text: draft }] : []);
  if (parts.some((p) => p.messageId === messageId)) return;
  const overflow = parts.length >= 100;
  if (!overflow) parts.push({ messageId, text, voice, attachment, forwarded });
  store.put(batchKey(topicId), {
    ownerId,
    topicId,
    parts,
    overflow,
    id: old?.id ?? String(updateId),
    card: old?.card,
    revision: "batch-" + updateId,
    due: Date.now() + 1200,
    expires: Date.now() + 86400_000,
  } satisfies Batch);
}

export async function prepareBatch(
  batch: Batch,
  projectId: string,
  deps: {
    sdk: SDK;
    store: Store;
    download?: (file: Attachment) => Promise<Uint8Array>;
    transcribe?: (voice: NonNullable<ChatInput["voice"]>) => Promise<string>;
    signal: AbortSignal;
  },
) {
  const files: Uploaded[] = [];
  const lines: string[] = [];
  for (const part of batch.parts) {
    deps.signal.throwIfAborted();
    if (part.voice) {
      if (!deps.transcribe) throw Error("transcription_unavailable");
      const transcription = await deps.transcribe(part.voice);
      part.text = [part.text, transcription].filter(Boolean).join("\n");
      delete part.voice;
      deps.store.put(batchKey(batch.topicId), batch);
    }
    const a = part.attachment;
    if (a) {
      if (part.uploaded?.projectId !== projectId) {
        if (!deps.download) throw Error("download_unavailable");
        const clientFile = await deps.download(a);
        deps.signal.throwIfAborted();
        const file = await deps.sdk.projects.attachments.upload({
          projectId,
          clientFile,
          filename: a.name,
          mimeType: a.mime,
        });
        if (file.sizeBytes !== clientFile.byteLength)
          throw Error("incomplete_upload");
        // On a retry reuse only uploads belonging to the selected project.
        part.uploaded = { projectId, file };
        deps.store.put(batchKey(batch.topicId), batch);
      }
      files.push(part.uploaded.file);
    }
    const line = [a && "[" + a.name + "]", part.text].filter(Boolean).join(" ");
    if (line) lines.push(part.forwarded ? "↪ " + line : line);
  }
  const text = lines.join("\n\n");
  if (!text) throw Error("empty_batch");
  return { text, files };
}
