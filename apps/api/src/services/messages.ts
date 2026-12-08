import { randomUUID } from "node:crypto";
import { ChatMessage } from "@kairo/shared";
import type { ChatMessage as ChatRow } from "@prisma/client";
import type { Kairo } from "../context.js";

export function toChatMessage(row: ChatRow): ChatMessage {
  return ChatMessage.parse({
    id: row.id,
    role: row.role,
    kind: row.kind,
    text: row.text,
    channel: row.channel,
    updateId: row.updateId,
    createdAt: row.createdAt.toISOString(),
  });
}

export async function storeMessage(
  ctx: Kairo,
  msg: {
    role: ChatMessage["role"];
    kind: ChatMessage["kind"];
    text: string;
    channel: ChatMessage["channel"];
    updateId?: string | null;
    taskIds?: string[] | null;
    externalName?: string | null;
    at?: Date;
  },
): Promise<ChatRow> {
  return ctx.prisma.chatMessage.create({
    data: {
      id: randomUUID(),
      role: msg.role,
      kind: msg.kind,
      text: msg.text,
      channel: msg.channel,
      updateId: msg.updateId ?? null,
      taskIds: msg.taskIds && msg.taskIds.length > 0 ? JSON.stringify(msg.taskIds) : null,
      externalName: msg.externalName ?? null,
      createdAt: msg.at ?? ctx.now(),
    },
  });
}

export async function listMessages(ctx: Kairo): Promise<ChatMessage[]> {
  const rows = await ctx.prisma.chatMessage.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  return rows.reverse().map(toChatMessage);
}

/** Tasks the conversation is about: those of Kairo's latest reminder or confirmation (last 24 hours). */
export async function focusTaskIds(ctx: Kairo): Promise<string[]> {
  const since = new Date(ctx.now().getTime() - 24 * 3_600_000);
  const row = await ctx.prisma.chatMessage.findFirst({
    where: { role: "kairo", taskIds: { not: null }, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
  });
  if (!row?.taskIds) return [];
  try {
    return JSON.parse(row.taskIds) as string[];
  } catch {
    return [];
  }
}
