import type { AppliedAction, UpdateResult } from "@kairo/shared";
import { errorMessage } from "../api";
import { dateTime } from "../lib/dates";
import { useUndoUpdate } from "../queries";
import { InlineError, SourceDot, btn, cx } from "./ui";

export function canUndo(update: UpdateResult): boolean {
  return update.undoneAt === null && update.actions.some((a) => a.undoable && a.result === "applied");
}

const resultLabel: Record<AppliedAction["result"], string> = {
  applied: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

const resultStyle: Record<AppliedAction["result"], string> = {
  applied: "text-success-ink",
  failed: "text-danger",
  skipped: "text-muted",
};

export function ActionList({ actions, undone }: { actions: AppliedAction[]; undone: boolean }) {
  if (actions.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1.5">
      {actions.map((action) => (
        <li
          key={action.id}
          data-testid="update-action"
          data-result={action.result}
          data-action-type={action.type}
          className="flex items-start gap-2 text-sm"
        >
          <span className="mt-1.5">
            <SourceDot source={action.source} />
          </span>
          <span className={cx("min-w-0 flex-1", undone && "text-muted line-through")}>{action.message}</span>
          <span className={cx("shrink-0 text-xs font-semibold", resultStyle[action.result])}>
            {resultLabel[action.result]}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function UndoControl({ update }: { update: UpdateResult }) {
  const undo = useUndoUpdate();
  if (update.undoneAt !== null) {
    return (
      <span data-testid="update-undone" className="text-sm font-medium text-muted">
        Undone
      </span>
    );
  }
  if (!canUndo(update)) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        data-testid="update-undo"
        className={btn.small}
        disabled={undo.isPending}
        onClick={() => undo.mutate(update.id)}
        aria-label={`Undo: ${update.summary}`}
      >
        {undo.isPending ? "Undoing..." : "Undo"}
      </button>
      {undo.isError ? <InlineError>I couldn't undo that: {errorMessage(undo.error)}</InlineError> : null}
    </div>
  );
}

/** One plain-words update and everything it changed, with Undo. */
export function UpdateCard({
  update,
  timeZone,
  showText = true,
  showUndo = true,
  testId = "update-item",
}: {
  update: UpdateResult;
  timeZone?: string;
  showText?: boolean;
  showUndo?: boolean;
  testId?: string;
}) {
  const undone = update.undoneAt !== null;
  return (
    <article
      data-testid={testId}
      data-update-id={update.id}
      data-undone={undone ? "true" : "false"}
      className="py-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{update.summary}</p>
          {showText ? (
            <p className="mt-0.5 truncate text-sm text-muted">
              "{update.text}" <span aria-hidden="true">·</span>{" "}
              <time dateTime={update.createdAt}>{dateTime(update.createdAt, undefined, timeZone)}</time>
            </p>
          ) : null}
        </div>
        {showUndo ? <UndoControl update={update} /> : null}
      </div>
      <ActionList actions={update.actions} undone={undone} />
      {update.unmatched.length > 0 ? (
        <p data-testid="update-unmatched" className="mt-2 text-sm text-muted">
          I couldn't match: {update.unmatched.map((u) => `"${u}"`).join(", ")}
        </p>
      ) : null}
      {update.clarification ? (
        <p data-testid="update-clarification" className="mt-2 rounded-control bg-accent-soft px-3 py-2 text-sm text-accent-ink">
          {update.clarification}
        </p>
      ) : null}
    </article>
  );
}
