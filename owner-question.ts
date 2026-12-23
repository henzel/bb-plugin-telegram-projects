import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

type Interaction = Awaited<
  ReturnType<BbPluginApi["sdk"]["threads"]["interactions"]["get"]>
>;
const nonblank = z.string().refine((s) => s.trim().length > 0);
const questionForm = z.strictObject({
  questions: z
    .array(
      z.strictObject({
        id: nonblank,
        prompt: nonblank,
        shortLabel: nonblank.optional(),
        multiSelect: z.literal(false),
        allowFreeText: z.boolean(),
        options: z
          .array(
            z.strictObject({
              value: nonblank,
              label: z
                .string()
                .max(48)
                .refine((s) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)),
              description: z.string().optional(),
            }),
          )
          .min(2)
          .max(4),
      }),
    )
    .length(1),
});

// Check what a Telegram reader can distinguish, including after collapsing spaces.
const caption = (s: string) =>
  s.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();

export function ownerQuestion(i: Interaction) {
  if (i.payload.kind === "user_question")
    return {
      questions: i.payload.questions,
      formId: undefined,
      prompt: i.payload.questions.map((q) => q.prompt).join("\n\n"),
    };
  if (
    i.payload.kind !== "plugin" ||
    i.origin?.kind !== "plugin" ||
    i.origin.pluginId !== "ask-user-question" ||
    i.origin.rendererId !== "ask-user-question"
  )
    return null;
  const parsed = questionForm.safeParse(i.payload.data);
  if (!parsed.success) return null;
  const q = parsed.data.questions[0];
  const labels = q.options.map((o) => caption(o.label));
  if (
    labels.includes("") ||
    new Set(labels).size !== labels.length ||
    new Set(q.options.map((o) => o.value)).size !== q.options.length
  )
    return null;
  const prompt = [
    q.prompt,
    ...q.options.map((o) =>
      o.description ? o.label + " — " + o.description : o.label,
    ),
  ].join("\n");
  if (prompt.length > 2400) return null;
  // A reused interaction ID with edited wording must not accept an old choice.
  const formId = createHash("sha256").update(JSON.stringify(q)).digest("hex");
  return { questions: parsed.data.questions, prompt, formId };
}
