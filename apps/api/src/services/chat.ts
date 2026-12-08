import type { ChatMessage, UpdateResult } from "@kairo/shared";
import type { Kairo } from "../context.js";
import { parseText, runUpdate, undoUpdate } from "./executor.js";
import { focusTaskIds, storeMessage, toChatMessage } from "./messages.js";
import { buildBrief } from "./reminders.js";
import { getSettings } from "./settings.js";

const QUESTION_RE =
  /^(what(?:'s| is)?|whats|show|list|anything|brief|status|summary|today)\b.*(today|due|brief|list|left|open|on my plate|status|summary|\?)/i;
const UNDO_RE = /^\s*undo\b/i;

/** Kairo's confirmation text for an applied update. */
export function formatUpdateReply(result: UpdateResult): string {
  const lines = [result.summary];
  for (const a of result.actions) {
    const prefix = a.result === "applied" ? "- " : a.result === "skipped" ? "- Skipped: " : "- Failed: ";
    lines.push(`${prefix}${a.message}`);
  }
  if (result.unmatched.length > 0) lines.push(`I did not match: ${result.unmatched.map((u) => `"${u}"`).join(", ")}`);
  if (result.clarification) lines.push(result.clarification);
  if (result.actions.some((a) => a.undoable)) lines.push('Reply "undo" if this is wrong.');
  return lines.join("\n");
}

/**
 * Handles a message the user wrote (in-app chat or Google Chat DM): "undo" reverts the last update,
 * questions get a brief, everything else goes through the update pipeline.
 * Returns the stored user message and Kairo's reply.
 */
export async function handleUserMessage(
  ctx: Kairo,
  text: string,
  channel: ChatMessage["channel"],
): Promise<[ChatMessage, ChatMessage]> {
  const focus = await focusTaskIds(ctx);
  const userRow = await storeMessage(ctx, { role: "user", kind: "message", text, channel });

  if (UNDO_RE.test(text)) {
    const last = await ctx.prisma.update.findFirst({ where: { undoneAt: null }, orderBy: { createdAt: "desc" } });
    let replyText = "There is nothing to undo.";
    let updateId: string | null = null;
    if (last) {
      const undone = await undoUpdate(ctx, last.id);
      replyText = `Undone: ${undone.summary}`;
      updateId = undone.id;
    }
    const reply = await storeMessage(ctx, { role: "kairo", kind: "message", text: replyText, channel, updateId });
    return [toChatMessage(userRow), toChatMessage(reply)];
  }

  if (QUESTION_RE.test(text.trim())) {
    const settings = await getSettings(ctx);
    const brief = buildBrief(await ctx.prisma.task.findMany(), settings, ctx.now());
    const reply = await storeMessage(ctx, { role: "kairo", kind: "message", text: brief.text, channel, taskIds: brief.taskIds });
    return [toChatMessage(userRow), toChatMessage(reply)];
  }

  const parsed = await parseText(ctx, text, focus);
  if (parsed.plan.actions.length === 0) {
    const reply = await storeMessage(ctx, {
      role: "kairo",
      kind: "message",
      text: parsed.plan.clarification ?? parsed.plan.summary,
      channel,
      taskIds: focus,
    });
    return [toChatMessage(userRow), toChatMessage(reply)];
  }

  const { result } = await runUpdate(ctx, text, channel, { parsed });
  const reply = await storeMessage(ctx, {
    role: "kairo",
    kind: "update_reply",
    text: formatUpdateReply(result),
    channel,
    updateId: result.id,
    taskIds: [...new Set(result.actions.map((a) => a.taskId))],
  });
  return [toChatMessage(userRow), toChatMessage(reply)];
}
