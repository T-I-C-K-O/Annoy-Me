import { useState } from "react";
import type { Task, TaskView } from "@kairo/shared";
import { errorMessage } from "../api";
import { dueCategory, dueLabel, type DueCategory } from "../lib/dates";
import { useCompleteTask, useTasks } from "../queries";
import { EmptyState, ErrorState, InlineError, LoadingState, SourceBadge, cx } from "./ui";

const duePillStyle: Record<DueCategory, string> = {
  overdue: "bg-warning-soft text-warning-ink",
  today: "bg-accent-soft text-accent-ink",
  later: "bg-pill text-pill-ink",
};

export function DuePill({ dueAt, timeZone, now }: { dueAt: string; timeZone?: string; now?: Date }) {
  const category = dueCategory(dueAt, now, timeZone);
  return (
    <span
      data-testid="task-due"
      data-due={category}
      className={cx("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", duePillStyle[category])}
    >
      {dueLabel(dueAt, category, timeZone)}
    </span>
  );
}

const emptyCopy: Record<TaskView, { title: string; body: string }> = {
  today: { title: "Nothing needs you today.", body: "I'll let you know when something comes up." },
  week: { title: "Nothing else this week.", body: "New tasks from Jira and Gmail show up here after a sync." },
  waiting: { title: "You're not waiting on anyone.", body: "Tasks you've handed off show up here." },
  done: { title: "Nothing completed yet.", body: "Tasks you finish show up here." },
};

const stateLabel: Partial<Record<Task["state"], string>> = {
  in_progress: "In progress",
  blocked: "Blocked",
  waiting: "Waiting",
};

function TaskRow({
  task,
  timeZone,
  onComplete,
  completing,
}: {
  task: Task;
  timeZone?: string;
  onComplete: (task: Task) => void;
  completing: boolean;
}) {
  const done = task.state === "done";
  const checkboxId = `task-check-${task.id}`;
  const status = stateLabel[task.state] ?? task.sourceStatus;
  return (
    <li
      data-testid="task-row"
      data-task-id={task.id}
      data-source={task.source}
      data-state={task.state}
      className="flex gap-3 border-b border-line py-3 last:border-b-0"
    >
      <label className="-my-1 flex size-11 shrink-0 items-start justify-center pt-2">
        <input
          id={checkboxId}
          type="checkbox"
          data-testid="task-checkbox"
          className="size-5 accent-accent"
          checked={done}
          disabled={done || completing}
          onChange={() => onComplete(task)}
          aria-describedby={`${checkboxId}-title`}
        />
        <span className="sr-only">{done ? `${task.ref} is done` : `Mark ${task.ref} done`}</span>
      </label>
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SourceBadge source={task.source} testId="task-source" />
            {task.url ? (
              <a
                href={task.url}
                target="_blank"
                rel="noreferrer"
                data-testid="task-ref"
                className="text-sm font-medium text-accent underline-offset-2 hover:underline"
              >
                {task.ref}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <span data-testid="task-ref" className="text-sm font-medium text-muted">
                {task.ref}
              </span>
            )}
            {status ? <span className="text-xs text-muted">{status}</span> : null}
          </div>
          <p
            id={`${checkboxId}-title`}
            data-testid="task-title"
            className={cx("mt-1 font-medium", done && "text-muted line-through")}
          >
            {task.title}
          </p>
          {task.note ? (
            <p data-testid="task-note" className="mt-0.5 text-sm text-muted">
              {task.note}
            </p>
          ) : null}
        </div>
        {task.dueAt ? (
          <div className="shrink-0 sm:pt-0.5">
            <DuePill dueAt={task.dueAt} timeZone={timeZone} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function TaskList({ view, timeZone }: { view: TaskView; timeZone?: string }) {
  const tasks = useTasks(view);
  const complete = useCompleteTask();
  const [failed, setFailed] = useState<{ ref: string; message: string } | null>(null);

  const onComplete = (task: Task) => {
    setFailed(null);
    complete.mutate(task, {
      onError: (err) => setFailed({ ref: task.ref, message: errorMessage(err) }),
    });
  };

  return (
    <div data-testid="task-list-container">
      {failed ? (
        <div className="mb-3">
          <InlineError testId="task-complete-error">
            I couldn't mark {failed.ref} done: {failed.message} It's back on your list.
          </InlineError>
        </div>
      ) : null}
      {tasks.isPending ? (
        <LoadingState label="Loading your tasks..." testId="tasks-loading" />
      ) : tasks.isError ? (
        <ErrorState
          title="I couldn't load your tasks."
          error={tasks.error}
          onRetry={() => void tasks.refetch()}
          testId="tasks-error"
        />
      ) : tasks.data.tasks.length === 0 ? (
        <EmptyState title={emptyCopy[view].title} testId="tasks-empty">
          {emptyCopy[view].body}
        </EmptyState>
      ) : (
        <ul data-testid="task-list" aria-label="Tasks">
          {tasks.data.tasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              timeZone={timeZone}
              onComplete={onComplete}
              completing={complete.isPending && complete.variables?.id === task.id}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
