import { useId, useState, type FormEvent } from "react";
import { CreateUpdateRequest } from "@kairo/shared";
import { errorMessage } from "../api";
import { useCreateUpdate, useUpdates } from "../queries";
import { UpdateCard } from "./UpdateCard";
import { EmptyState, ErrorState, InlineError, LoadingState, btn, inputClass } from "./ui";

export function QuickUpdate({ timeZone }: { timeZone?: string }) {
  const inputId = useId();
  const hintId = useId();
  const [text, setText] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const create = useCreateUpdate();
  const updates = useUpdates();
  // Prefer the cached copy so the result reflects an Undo made in the list below.
  const result = create.data ? (updates.data?.find((u) => u.id === create.data.id) ?? create.data) : undefined;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = CreateUpdateRequest.safeParse({ text: text.trim(), channel: "app" });
    if (!parsed.success) {
      setValidation(text.trim() ? "That update is too long. Keep it under 4000 characters." : "Write what changed first.");
      return;
    }
    setValidation(null);
    create.mutate(parsed.data.text, { onSuccess: () => setText("") });
  };

  return (
    <form data-testid="quick-update" onSubmit={onSubmit} noValidate aria-busy={create.isPending}>
      <label htmlFor={inputId} className="font-display text-lg font-semibold">
        Quick update
      </label>
      <p id={hintId} className="mt-1 text-sm text-muted">
        Say what changed in plain words. I'll update Jira, draft the emails and tell you what I did.
      </p>
      <textarea
        id={inputId}
        data-testid="quick-update-input"
        aria-describedby={hintId}
        rows={3}
        maxLength={4000}
        className={`${inputClass} mt-3 resize-y`}
        placeholder="Login fix is merged, payment API is blocked, move it to Thursday"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" data-testid="quick-update-submit" className={btn.primary} disabled={create.isPending}>
          {create.isPending ? "Updating..." : "Update everywhere"}
        </button>
        {validation ? <InlineError testId="quick-update-validation">{validation}</InlineError> : null}
        {create.isError ? (
          <InlineError testId="quick-update-error">I couldn't apply that update: {errorMessage(create.error)}</InlineError>
        ) : null}
      </div>
      <div role="status" aria-live="polite">
        {result ? (
          <div data-testid="quick-update-result" className="mt-4 rounded-control border border-line bg-ground px-4">
            <UpdateCard
              update={result}
              timeZone={timeZone}
              showText={false}
              showUndo={false}
              testId="quick-update-result-item"
            />
            {result.undoneAt === null ? (
              <p className="pb-3 text-sm text-muted">Changed your mind? Undo it in "What I just updated".</p>
            ) : (
              <p className="pb-3 text-sm text-muted">Undone. Everything is back as it was.</p>
            )}
          </div>
        ) : null}
      </div>
    </form>
  );
}

export function RecentUpdates({ timeZone, limit = 8 }: { timeZone?: string; limit?: number }) {
  const updates = useUpdates();
  return (
    <section data-testid="recent-updates" aria-labelledby="recent-updates-heading">
      <h2 id="recent-updates-heading" className="font-display text-lg font-semibold">
        What I just updated
      </h2>
      <div className="mt-2">
        {updates.isPending ? (
          <LoadingState label="Loading recent updates..." testId="updates-loading" />
        ) : updates.isError ? (
          <ErrorState
            title="I couldn't load your recent updates."
            error={updates.error}
            onRetry={() => void updates.refetch()}
            testId="updates-error"
          />
        ) : updates.data.length === 0 ? (
          <EmptyState title="No updates yet." testId="updates-empty">
            Complete a task or send a quick update and it shows up here.
          </EmptyState>
        ) : (
          <div data-testid="updates-list" className="divide-y divide-line">
            {updates.data.slice(0, limit).map((u) => (
              <UpdateCard key={u.id} update={u} timeZone={timeZone} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
