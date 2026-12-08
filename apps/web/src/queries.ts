import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ChatMessage, Settings, SourceId, Task, TaskView, TasksResponse } from "@kairo/shared";
import { api, type ReminderKind } from "./api";

export const queryKeys = {
  me: ["me"] as const,
  tasksAll: ["tasks"] as const,
  tasks: (view: TaskView) => ["tasks", view] as const,
  updates: ["updates"] as const,
  activity: ["activity"] as const,
  chat: ["chat"] as const,
  integrations: ["integrations"] as const,
  settings: ["settings"] as const,
};

/** Everything that can change after Kairo writes an update somewhere. */
function invalidateAfterWrite(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.tasksAll }),
    qc.invalidateQueries({ queryKey: queryKeys.updates }),
    qc.invalidateQueries({ queryKey: queryKeys.activity }),
    qc.invalidateQueries({ queryKey: queryKeys.chat }),
  ]);
}

// ---------- Queries ----------

export const useMe = () => useQuery({ queryKey: queryKeys.me, queryFn: api.getMe, staleTime: 60_000 });

export const useTasks = (view: TaskView) =>
  useQuery({ queryKey: queryKeys.tasks(view), queryFn: () => api.getTasks(view) });

export const useUpdates = () => useQuery({ queryKey: queryKeys.updates, queryFn: api.listUpdates });

export const useActivity = () => useQuery({ queryKey: queryKeys.activity, queryFn: api.getActivity });

export const useChatMessages = () => useQuery({ queryKey: queryKeys.chat, queryFn: api.getChatMessages });

export const useIntegrations = () => useQuery({ queryKey: queryKeys.integrations, queryFn: api.getIntegrations });

export const useSettings = () =>
  useQuery({ queryKey: queryKeys.settings, queryFn: api.getSettings, staleTime: 60_000 });

// ---------- Mutations ----------

/** Complete a task. Optimistic: the row leaves every task list at once and comes back if the call fails. */
export function useCompleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (task: Task) => api.completeTask(task.id),
    onMutate: async (task) => {
      await qc.cancelQueries({ queryKey: queryKeys.tasksAll });
      const snapshots = qc.getQueriesData<TasksResponse>({ queryKey: queryKeys.tasksAll });
      qc.setQueriesData<TasksResponse>({ queryKey: queryKeys.tasksAll }, (old) =>
        old && old.tasks.some((t) => t.id === task.id)
          ? { ...old, tasks: old.tasks.filter((t) => t.id !== task.id) }
          : old,
      );
      return { snapshots };
    },
    onError: (_err, _task, context) => {
      context?.snapshots.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    onSettled: () => invalidateAfterWrite(qc),
  });
}

export function useSyncTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.syncTasks,
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: queryKeys.tasksAll }), qc.invalidateQueries({ queryKey: queryKeys.integrations })]),
  });
}

export function useCreateUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api.createUpdate({ text, channel: "app" }),
    onSettled: () => invalidateAfterWrite(qc),
  });
}

export function useUndoUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (updateId: string) => api.undoUpdate(updateId),
    onSettled: () => invalidateAfterWrite(qc),
  });
}

export function useSendChatMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api.sendChatMessage(text),
    onSuccess: (messages) => {
      qc.setQueryData<ChatMessage[]>(queryKeys.chat, (old) => {
        const existing = old ?? [];
        const known = new Set(existing.map((m) => m.id));
        return [...existing, ...messages.filter((m) => !known.has(m.id))];
      });
    },
    onSettled: () => invalidateAfterWrite(qc),
  });
}

export function useRunReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: ReminderKind) => api.runReminder(kind),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.chat }),
  });
}

export function useConnectIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (source: SourceId) => api.connectIntegration(source),
    onSuccess: ({ authUrl }) => {
      if (authUrl) window.location.assign(authUrl);
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: queryKeys.integrations }), qc.invalidateQueries({ queryKey: queryKeys.tasksAll })]),
  });
}

export function useDisconnectIntegration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (source: SourceId) => api.disconnectIntegration(source),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: queryKeys.integrations }), qc.invalidateQueries({ queryKey: queryKeys.tasksAll })]),
  });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: Settings) => api.saveSettings(settings),
    onSuccess: (saved) => qc.setQueryData(queryKeys.settings, saved),
  });
}
