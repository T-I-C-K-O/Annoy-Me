import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SendChatRequest, type ChatMessage, type UpdateResult } from "@kairo/shared";
import { errorMessage, type ReminderKind } from "../api";
import { ActionList, UndoControl } from "../components/UpdateCard";
import { EmptyState, ErrorState, InlineError, LoadingState, PageHeader, btn, cx, inputClass } from "../components/ui";
import { dateTime } from "../lib/dates";
import { useChatMessages, useRunReminder, useSendChatMessage, useSettings, useUpdates } from "../queries";

const quickReplies = [
  { id: "on-track", text: "All on track" },
  { id: "snooze", text: "Snooze to 11:00" },
  { id: "blocked", text: "I'm blocked" },
] as const;

const kindLabel: Record<ChatMessage["kind"], string | null> = {
  morning_brief: "Morning brief",
  nudge: "Reminder",
  update_reply: "Updated",
  message: null,
};

function ChatBubble({
  message,
  update,
  timeZone,
}: {
  message: ChatMessage;
  update: UpdateResult | undefined;
  timeZone?: string;
}) {
  const fromKairo = message.role === "kairo";
  const label = fromKairo ? kindLabel[message.kind] : null;
  return (
    <li
      data-testid="chat-message"
      data-role={message.role}
      data-kind={message.kind}
      data-message-id={message.id}
      className={cx("flex", fromKairo ? "justify-start" : "justify-end")}
    >
      <div
        className={cx(
          "max-w-[85%] rounded-card px-4 py-3 sm:max-w-[75%]",
          fromKairo ? "border border-line bg-surface" : "bg-accent text-white",
        )}
      >
        <p className={cx("mb-1 text-xs font-semibold", fromKairo ? "text-muted" : "text-white")}>
          {fromKairo ? "Kairo" : "You"}
          {label ? ` · ${label}` : ""}
          {message.channel === "google_chat" ? " · via Google Chat" : ""}
          <span className="sr-only"> at </span>
          <time dateTime={message.createdAt} className="ml-2 font-normal">
            {dateTime(message.createdAt, undefined, timeZone)}
          </time>
        </p>
        <p data-testid="chat-message-text" className="whitespace-pre-line break-words">
          {message.text}
        </p>
        {update ? (
          <div data-testid="chat-update" data-update-id={update.id} className="mt-3 border-t border-line pt-2">
            <ActionList actions={update.actions} undone={update.undoneAt !== null} />
            <div className="mt-2 flex justify-end">
              <UndoControl update={update} />
            </div>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function DemoTriggers() {
  const run = useRunReminder();
  const [notice, setNotice] = useState<string | null>(null);

  const trigger = (kind: ReminderKind) => {
    setNotice(null);
    run.mutate(kind, {
      onSuccess: (msg) => {
        if (msg === null)
          setNotice("Nothing to send right now: quiet hours, the daily limit, or no open tasks.");
      },
    });
  };

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="trigger-morning-brief"
          className={btn.small}
          disabled={run.isPending}
          onClick={() => trigger("morning_brief")}
        >
          Send morning brief
        </button>
        <button
          type="button"
          data-testid="trigger-nudge"
          className={btn.small}
          disabled={run.isPending}
          onClick={() => trigger("nudge")}
        >
          Send nudge
        </button>
      </div>
      <div aria-live="polite">
        {notice ? (
          <p data-testid="reminder-notice" className="text-sm text-muted">
            {notice}
          </p>
        ) : null}
      </div>
      {run.isError ? <InlineError testId="reminder-error">I couldn't send that: {errorMessage(run.error)}</InlineError> : null}
    </div>
  );
}

export function ChatPage() {
  const inputId = useId();
  const messages = useChatMessages();
  const updates = useUpdates();
  const settings = useSettings();
  const send = useSendChatMessage();
  const [text, setText] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const timeZone = settings.data?.timezone;

  const count = messages.data?.length ?? 0;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  const submit = (value: string) => {
    const parsed = SendChatRequest.safeParse({ text: value.trim() });
    if (!parsed.success) {
      setValidation(value.trim() ? "That message is too long." : "Write a message first.");
      return;
    }
    setValidation(null);
    send.mutate(parsed.data.text, { onSuccess: () => setText("") });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(text);
  };

  const updatesById = new Map((updates.data ?? []).map((u) => [u.id, u]));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Chat"
        subtitle="Your Google Chat DM with Kairo, mirrored here. Reply in plain words and I'll update everything."
        actions={<DemoTriggers />}
      />

      <section
        aria-label="Conversation with Kairo"
        className="flex min-h-[24rem] flex-col rounded-card border border-line bg-surface"
      >
        <div ref={logRef} className="max-h-[60vh] flex-1 overflow-y-auto p-4 sm:p-6">
          {messages.isPending ? (
            <LoadingState label="Loading messages..." testId="chat-loading" />
          ) : messages.isError ? (
            <ErrorState
              title="I couldn't load the conversation."
              error={messages.error}
              onRetry={() => void messages.refetch()}
              testId="chat-error"
            />
          ) : messages.data.length === 0 ? (
            <EmptyState title="No messages yet." testId="chat-empty">
              Your morning brief arrives here. Use "Send morning brief" to see one now.
            </EmptyState>
          ) : (
            <ol data-testid="chat-log" role="log" aria-live="polite" className="flex flex-col gap-3">
              {messages.data.map((m) => (
                <ChatBubble
                  key={m.id}
                  message={m}
                  update={m.updateId ? updatesById.get(m.updateId) : undefined}
                  timeZone={timeZone}
                />
              ))}
            </ol>
          )}
          {send.isPending && send.variables ? (
            <p data-testid="chat-pending" className="mt-3 text-right text-sm text-muted" role="status">
              Sending "{send.variables}"...
            </p>
          ) : null}
        </div>

        <div className="border-t border-line p-4 sm:p-6">
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Quick replies">
            {quickReplies.map((r) => (
              <button
                key={r.id}
                type="button"
                data-testid={`quick-reply-${r.id}`}
                className="min-h-9 rounded-full border border-line bg-surface px-3 text-sm font-medium hover:bg-accent-soft hover:text-accent-ink disabled:opacity-60"
                disabled={send.isPending}
                onClick={() => submit(r.text)}
              >
                {r.text}
              </button>
            ))}
          </div>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor={inputId} className="sr-only">
              Message Kairo
            </label>
            <input
              id={inputId}
              data-testid="chat-input"
              type="text"
              autoComplete="off"
              maxLength={4000}
              className={inputClass}
              placeholder="e.g. Login fix is merged, move the test plan to Friday"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" data-testid="chat-send" className={btn.primary} disabled={send.isPending}>
              {send.isPending ? "Sending..." : "Send"}
            </button>
          </form>
          {validation ? (
            <div className="mt-2">
              <InlineError testId="chat-validation">{validation}</InlineError>
            </div>
          ) : null}
          {send.isError ? (
            <div className="mt-2">
              <InlineError testId="chat-send-error">I couldn't send that: {errorMessage(send.error)}</InlineError>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
