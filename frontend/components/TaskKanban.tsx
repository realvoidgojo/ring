"use client";

import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  defaultDropAnimationSideEffects,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Cloud,
  GripVertical,
  ListFilter,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  createGoogleTaskList,
  createTask,
  deleteTask,
  migrateLocalTasks,
  patchTask,
  resolveTaskConflict,
  selectGoogleTaskLists,
  syncGoogleTasks,
} from "@/lib/api";
import type { GoogleTaskList, Task } from "@/lib/types";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";

const columns: Array<{ key: Task["status"]; label: string }> = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "done", label: "Done" },
];

type DueFilter = "all" | "today" | "upcoming" | "completed";

function formatRelativeSync(iso: string | null | undefined): string {
  if (!iso) return "Not synced yet";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Synced";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return "Last synced just now";
  if (diffSec < 3600) return `Last synced ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `Last synced ${Math.floor(diffSec / 3600)}h ago`;
  return `Last synced ${new Date(ms).toLocaleDateString()}`;
}

function localTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function TaskKanban({
  initialTasks,
  tasksEnabled = false,
  initialLists = [],
  initialLastSyncedAt = null,
  initialSyncError = null,
  onRefreshTasks,
}: {
  initialTasks: Task[];
  tasksEnabled?: boolean;
  initialLists?: GoogleTaskList[];
  initialLastSyncedAt?: string | null;
  initialSyncError?: string | null;
  onRefreshTasks?: () => Promise<void>;
}) {
  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const [lists, setLists] = useState<GoogleTaskList[]>(initialLists);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<Task["status"]>("todo");
  const [listFilter, setListFilter] = useState<string>("all");
  const [dueFilter, setDueFilter] = useState<DueFilter>("all");
  const [syncing, setSyncing] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(initialLastSyncedAt);
  const [syncError, setSyncError] = useState<string | null>(initialSyncError);

  const [listsOpen, setListsOpen] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [creatingList, setCreatingList] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formDueDate, setFormDueDate] = useState("");
  const [formPriority, setFormPriority] = useState<Task["priority"]>("medium");
  const [formStatus, setFormStatus] = useState<Task["status"]>("todo");
  const [formListId, setFormListId] = useState("");
  const [savingTask, setSavingTask] = useState(false);
  const [formError, setFormError] = useState("");

  const lastAutoSyncRef = useRef<number>(0);

  useEffect(() => {
    setTasks(initialTasks);
  }, [initialTasks]);

  useEffect(() => {
    setLists(initialLists);
  }, [initialLists]);

  useEffect(() => {
    setLastSyncedAt(initialLastSyncedAt);
  }, [initialLastSyncedAt]);

  useEffect(() => {
    setSyncError(initialSyncError);
  }, [initialSyncError]);

  const handleSync = useCallback(
    async (silent = false) => {
      if (!tasksEnabled || (await isDemoUser())) return;
      if (!silent) setSyncError(null);
      setSyncing(true);
      try {
        const report = await syncGoogleTasks();
        setTasks(report.tasks || []);
        if (Array.isArray(report.lists)) setLists(report.lists);
        setLastSyncedAt(report.synced_at || new Date().toISOString());
        if (report.errors && report.errors.length > 0) {
          setSyncError(report.errors[0]);
        } else if (report.conflicts > 0) {
          setSyncError(`${report.conflicts} task conflict(s) need review.`);
        } else {
          setSyncError(null);
        }
        lastAutoSyncRef.current = Date.now();
      } catch (err: any) {
        if (!silent) {
          setSyncError(err?.detail || err?.message || "Could not synchronize with Google Tasks.");
        }
      } finally {
        setSyncing(false);
      }
    },
    [tasksEnabled]
  );

  // Sync on return to tab/app & on action completion (no polling)
  useEffect(() => {
    if (!tasksEnabled) return;
    const onFocusOrVisible = () => {
      if (document.hidden) return;
      if (Date.now() - lastAutoSyncRef.current < 15000) return;
      void handleSync(true);
    };
    const onActionCompleted = (ev: Event) => {
      const action = (ev as CustomEvent)?.detail?.action;
      if (typeof action === "string" && action.startsWith("task_")) {
        if (onRefreshTasks) void onRefreshTasks();
        else void handleSync(true);
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("ring:action-completed", onActionCompleted);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("ring:action-completed", onActionCompleted);
    };
  }, [handleSync, onRefreshTasks, tasksEnabled]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  const todayIso = localTodayIso();

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (listFilter === "local" && t.google_tasklist_id) return false;
      if (listFilter !== "all" && listFilter !== "local" && t.google_tasklist_id !== listFilter) return false;

      if (dueFilter === "today") {
        return t.status !== "done" && t.due_date === todayIso;
      }
      if (dueFilter === "upcoming") {
        return t.status !== "done" && Boolean(t.due_date && t.due_date >= todayIso);
      }
      if (dueFilter === "completed") {
        return t.status === "done";
      }
      return true;
    });
  }, [dueFilter, listFilter, tasks, todayIso]);

  const localOnlyCount = useMemo(
    () => tasks.filter((t) => (t.sync_status || "local") === "local" && !t.google_task_id).length,
    [tasks]
  );

  const activeTask = useMemo(
    () => tasks.find((t) => t.id === activeId),
    [tasks, activeId]
  );

  const grouped = useMemo(
    () => columns.map((col) => ({ ...col, tasks: filteredTasks.filter((t) => t.status === col.key) })),
    [filteredTasks]
  );

  const openAddModal = () => {
    setEditingTask(null);
    setFormTitle("");
    setFormDescription("");
    setFormDueDate("");
    setFormPriority("medium");
    setFormStatus("todo");
    const defaultList = lists.find((l) => l.is_default) || lists.find((l) => l.selected) || lists[0];
    setFormListId(listFilter !== "all" && listFilter !== "local" ? listFilter : defaultList?.id || "");
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setFormTitle(task.title);
    setFormDescription(task.description || "");
    setFormDueDate(task.due_date || "");
    setFormPriority(task.priority || "medium");
    setFormStatus(task.status || "todo");
    setFormListId(task.google_tasklist_id || "");
    setFormError("");
    setModalOpen(true);
  };

  const saveTaskModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = formTitle.trim();
    if (!title) {
      setFormError("Task title is required.");
      return;
    }
    setSavingTask(true);
    setFormError("");
    try {
      const demo = await isDemoUser();
      if (editingTask) {
        if (demo) {
          setTasks((prev) =>
            prev.map((t) =>
              t.id === editingTask.id
                ? {
                    ...t,
                    title,
                    description: formDescription.trim() || null,
                    due_date: formDueDate || null,
                    priority: formPriority,
                    status: formStatus,
                  }
                : t
            )
          );
          setModalOpen(false);
          return;
        }
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const payload: Partial<Task> & { clear_due_date?: boolean } = {
          title,
          description: formDescription.trim(),
          priority: formPriority,
          status: formStatus,
        };
        if (formDueDate) {
          payload.due_date = formDueDate;
        } else if (editingTask.due_date) {
          payload.clear_due_date = true;
        }
        if (tasksEnabled && formListId && formListId !== editingTask.google_tasklist_id) {
          payload.google_tasklist_id = formListId;
        }
        const updated = await patchTask(userId, editingTask.id, payload);
        setTasks((prev) => prev.map((t) => (t.id === editingTask.id ? updated : t)));
        if (updated?.sync_error) setSyncError(updated.sync_error);
      } else {
        if (demo) {
          const demoTask: Task = {
            id: `demo-${Date.now()}`,
            title,
            description: formDescription.trim() || null,
            due_date: formDueDate || null,
            priority: formPriority,
            status: formStatus,
            sync_status: "local",
          };
          setTasks((prev) => [demoTask, ...prev]);
          setModalOpen(false);
          return;
        }
        const userId = (await getRealUserId()) || MOCK_USER_ID;
        const created = await createTask(userId, {
          title,
          description: formDescription.trim() || undefined,
          due_date: formDueDate || undefined,
          priority: formPriority,
          status: formStatus,
          google_tasklist_id: tasksEnabled && formListId ? formListId : undefined,
        });
        setTasks((prev) => [created, ...prev]);
        if (created?.sync_error) setSyncError(created.sync_error);
      }
      setModalOpen(false);
    } catch (err: any) {
      setFormError(err?.detail || err?.message || "Could not save task.");
    } finally {
      setSavingTask(false);
    }
  };

  const updateStatus = async (taskId: string, status: Task["status"]) => {
    const previous = [...tasks];
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)));
    if (await isDemoUser()) return;
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      const updated = await patchTask(userId, taskId, { status });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      if (updated?.sync_error) setSyncError(updated.sync_error);
    } catch {
      setTasks(previous);
      setSyncError("Could not update task status.");
    }
  };

  const handleDelete = async (taskId: string) => {
    const previous = [...tasks];
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    if (await isDemoUser()) return;
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      await deleteTask(userId, taskId);
    } catch {
      setTasks(previous);
      setSyncError("Could not delete task.");
    }
  };

  const handleMigrateLocal = async () => {
    if (!tasksEnabled || migrating) return;
    setMigrating(true);
    setSyncError(null);
    try {
      const report = await migrateLocalTasks();
      setTasks(report.tasks || []);
      if (Array.isArray(report.lists)) setLists(report.lists);
      setLastSyncedAt(report.synced_at || new Date().toISOString());
    } catch (err: any) {
      setSyncError(err?.detail || err?.message || "Could not migrate local tasks.");
    } finally {
      setMigrating(false);
    }
  };

  const handleResolveConflict = async (taskId: string, resolution: "keep_ring" | "use_google") => {
    setSyncError(null);
    try {
      const res = await resolveTaskConflict(taskId, resolution);
      if ("deleted" in res && res.deleted) {
        setTasks((prev) => prev.filter((t) => t.id !== taskId));
      } else {
        setTasks((prev) => prev.map((t) => (t.id === taskId ? (res as Task) : t)));
      }
    } catch (err: any) {
      setSyncError(err?.detail || err?.message || "Could not resolve task conflict.");
    }
  };

  const handleToggleSelectedList = async (listId: string) => {
    const currentSelected = lists.filter((l) => l.selected).map((l) => l.id);
    const nextSelected = currentSelected.includes(listId)
      ? currentSelected.filter((id) => id !== listId)
      : [...currentSelected, listId];
    try {
      const updated = await selectGoogleTaskLists(nextSelected);
      setLists(updated.lists);
      await handleSync(false);
    } catch (err: any) {
      setSyncError(err?.detail || err?.message || "Could not update task lists.");
    }
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newListName.trim();
    if (!title || creatingList) return;
    setCreatingList(true);
    try {
      const created = await createGoogleTaskList(title);
      setLists((prev) => [...prev, created]);
      setNewListName("");
    } catch (err: any) {
      setSyncError(err?.detail || err?.message || "Could not create Google Task list.");
    } finally {
      setCreatingList(false);
    }
  };

  const onDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as string);
  };

  const onDragEnd = async (event: DragEndEvent) => {
    const taskId = event.active.id as string;
    const over = event.over?.id as Task["status"] | undefined;
    setActiveId(null);
    if (!over) return;
    const current = tasks.find((t) => t.id === taskId);
    if (!current || current.status === over) return;
    await updateStatus(taskId, over);
  };

  const mobileTasks = filteredTasks.filter((t) => t.status === mobileTab);

  return (
    <div className="space-y-5">
      {/* Action & Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3.5 md:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {tasksEnabled && (
              <div className="relative">
                <select
                  aria-label="Filter by task list"
                  value={listFilter}
                  onChange={(e) => setListFilter(e.target.value)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 focus:border-ringaccent focus:outline-none"
                >
                  <option value="all">All lists</option>
                  {lists
                    .filter((l) => l.selected)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                      </option>
                    ))}
                  {localOnlyCount > 0 && <option value="local">Local only ({localOnlyCount})</option>}
                </select>
              </div>
            )}

            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-0.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "today", label: "Today" },
                  { id: "upcoming", label: "Upcoming" },
                  { id: "completed", label: "Completed" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDueFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                    dueFilter === tab.id ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tasksEnabled && (
              <>
                <button
                  type="button"
                  onClick={() => setListsOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors"
                >
                  <ListFilter className="h-3.5 w-3.5" />
                  Lists
                </button>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void handleSync(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  {syncing ? "Syncing…" : "Sync"}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-ringaccent px-3.5 py-1.5 text-xs font-semibold text-black hover:opacity-90 transition-opacity"
            >
              <Plus className="h-3.5 w-3.5" />
              Add task
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          {tasksEnabled ? (
            <span className="inline-flex items-center gap-1.5">
              <Cloud className="h-3.5 w-3.5 text-ringaccent" />
              {formatRelativeSync(lastSyncedAt)}
            </span>
          ) : (
            <span>
              Local tasks only.{" "}
              <Link href="/dashboard/apps" className="text-ringaccent underline underline-offset-2 hover:opacity-80">
                Enable Google Tasks in Apps
              </Link>{" "}
              for two-way sync.
            </span>
          )}
        </div>

        {listsOpen && tasksEnabled && (
          <div className="border-t border-zinc-800 pt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-300">Synced Google Task lists</span>
              <button
                type="button"
                onClick={() => setListsOpen(false)}
                className="text-xs text-zinc-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {lists.map((l) => (
                <label
                  key={l.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 cursor-pointer hover:border-zinc-700"
                >
                  <input
                    type="checkbox"
                    checked={l.selected}
                    onChange={() => void handleToggleSelectedList(l.id)}
                    className="accent-ringaccent"
                  />
                  <span>{l.title}</span>
                  {l.is_default && <span className="text-[10px] text-ringaccent">(Default)</span>}
                </label>
              ))}
            </div>
            <form onSubmit={handleCreateList} className="flex items-center gap-2 max-w-sm">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="New Google Task list…"
                className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
              />
              <button
                type="submit"
                disabled={creatingList || !newListName.trim()}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
              >
                {creatingList ? "Adding…" : "Create list"}
              </button>
            </form>
          </div>
        )}
      </div>

      {tasksEnabled && localOnlyCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/70 px-4 py-3 text-xs text-zinc-300">
          <span>
            You have {localOnlyCount} existing local {localOnlyCount === 1 ? "task" : "tasks"} stored only in Ring.
          </span>
          <button
            type="button"
            disabled={migrating}
            onClick={() => void handleMigrateLocal()}
            className="rounded-lg border border-ringaccent/40 bg-ringaccent/10 px-3 py-1.5 font-medium text-ringaccent hover:bg-ringaccent/20 transition-colors disabled:opacity-50"
          >
            {migrating ? "Migrating…" : "Sync local tasks to Google"}
          </button>
        </div>
      )}

      {syncError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {syncError}
          </span>
          {tasksEnabled && (
            <button
              type="button"
              onClick={() => void handleSync(false)}
              className="font-medium underline underline-offset-2 hover:text-white"
            >
              Retry sync
            </button>
          )}
        </div>
      )}

      {/* Mobile status tabs */}
      <div className="flex rounded-xl border border-zinc-800 bg-zinc-900/70 p-1 md:hidden">
        {grouped.map((col) => (
          <button
            key={col.key}
            type="button"
            onClick={() => setMobileTab(col.key)}
            className={`flex-1 rounded-lg py-2 text-xs font-medium transition-colors duration-150 ${
              mobileTab === col.key ? "bg-zinc-800 text-white" : "text-zinc-400"
            }`}
          >
            {col.label} ({col.tasks.length})
          </button>
        ))}
      </div>

      <div className="space-y-3 md:hidden">
        {mobileTasks.length === 0 ? (
          <p className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-sm text-zinc-500">
            No tasks here.
          </p>
        ) : (
          mobileTasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              todayIso={todayIso}
              onMove={(status) => void updateStatus(task.id, status)}
              onEdit={() => openEditModal(task)}
              onDelete={() => void handleDelete(task.id)}
              onResolveConflict={(res) => void handleResolveConflict(task.id, res)}
            />
          ))
        )}
      </div>

      {/* Desktop columns */}
      <div className="hidden md:block">
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
          <div className="grid grid-cols-3 gap-4">
            {grouped.map((col) => (
              <DropColumn key={col.key} id={col.key} title={`${col.label} (${col.tasks.length})`}>
                <div className="space-y-3 min-h-[240px]">
                  {col.tasks.length === 0 ? (
                    <p className="py-8 text-center text-xs text-zinc-500">No tasks</p>
                  ) : (
                    col.tasks.map((task) => (
                      <DraggableTask
                        key={task.id}
                        task={task}
                        todayIso={todayIso}
                        onMove={(status) => void updateStatus(task.id, status)}
                        onEdit={() => openEditModal(task)}
                        onDelete={() => void handleDelete(task.id)}
                        onResolveConflict={(res) => void handleResolveConflict(task.id, res)}
                      />
                    ))
                  )}
                </div>
              </DropColumn>
            ))}
          </div>

          <DragOverlay
            dropAnimation={{
              sideEffects: defaultDropAnimationSideEffects({
                styles: { active: { opacity: "0.5" } },
              }),
            }}
          >
            {activeId && activeTask ? (
              <div className="w-[300px] cursor-grabbing">
                <TaskCard task={activeTask} todayIso={todayIso} isOverlay />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      {/* Add / Edit Task Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-modal-title"
          onKeyDown={(e) => {
            if (e.key === "Escape") setModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="task-modal-title" className="text-base font-semibold text-white">
                {editingTask ? "Edit task" : "Add task"}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {formError}
              </div>
            )}

            <form onSubmit={saveTaskModal} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="task-title" className="block text-xs font-medium text-zinc-400">
                  Title
                </label>
                <input
                  id="task-title"
                  type="text"
                  autoFocus
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Check bike tire pressure"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="task-desc" className="block text-xs font-medium text-zinc-400">
                  Notes
                </label>
                <textarea
                  id="task-desc"
                  rows={3}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Optional details…"
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-ringaccent focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="task-due" className="block text-xs font-medium text-zinc-400">
                    Due date
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id="task-due"
                      type="date"
                      value={formDueDate}
                      onChange={(e) => setFormDueDate(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                    />
                    {formDueDate && (
                      <button
                        type="button"
                        aria-label="Clear due date"
                        onClick={() => setFormDueDate("")}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="task-priority" className="block text-xs font-medium text-zinc-400">
                    Priority
                  </label>
                  <select
                    id="task-priority"
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value as Task["priority"])}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="task-status" className="block text-xs font-medium text-zinc-400">
                    Status
                  </label>
                  <select
                    id="task-status"
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as Task["status"])}
                    className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                  >
                    {columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {tasksEnabled && lists.length > 0 && (
                  <div className="space-y-1">
                    <label htmlFor="task-list" className="block text-xs font-medium text-zinc-400">
                      Google list
                    </label>
                    <select
                      id="task-list"
                      value={formListId}
                      onChange={(e) => setFormListId(e.target.value)}
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-ringaccent focus:outline-none"
                    >
                      {lists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTask}
                  className="rounded-xl bg-ringaccent px-4 py-2 text-xs font-semibold text-black hover:opacity-90 disabled:opacity-50"
                >
                  {savingTask ? "Saving…" : editingTask ? "Save changes" : "Add task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const DropColumn = forwardRef<HTMLDivElement, { id: Task["status"]; title: string; children: ReactNode }>(
  ({ id, title, children }, ref) => {
    const { setNodeRef, isOver } = useDroppable({ id });

    const combinedRef = (node: HTMLDivElement) => {
      setNodeRef(node);
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as any).current = node;
    };

    return (
      <div
        ref={combinedRef}
        id={id}
        className={`rounded-2xl border p-4 transition-colors duration-150 ${
          isOver ? "border-ringaccent/60 bg-zinc-800/60" : "border-zinc-800 bg-zinc-900/40"
        }`}
      >
        <h2 className="mb-4 text-sm font-medium text-zinc-300">{title}</h2>
        {children}
      </div>
    );
  }
);
DropColumn.displayName = "DropColumn";

const DraggableTask = memo(
  forwardRef<
    HTMLDivElement,
    {
      task: Task;
      todayIso: string;
      onMove: (status: Task["status"]) => void;
      onEdit: () => void;
      onDelete: () => void;
      onResolveConflict: (resolution: "keep_ring" | "use_google") => void;
    }
  >(({ task, todayIso, onMove, onEdit, onDelete, onResolveConflict }, ref) => {
    const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id });

    const combinedRef = (node: HTMLDivElement) => {
      setNodeRef(node);
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as any).current = node;
    };

    if (isDragging) {
      return (
        <div
          ref={combinedRef}
          className="h-24 w-full rounded-xl border border-dashed border-zinc-700 bg-zinc-800/30"
        />
      );
    }

    return (
      <div ref={combinedRef}>
        <TaskCard
          task={task}
          todayIso={todayIso}
          onMove={onMove}
          onEdit={onEdit}
          onDelete={onDelete}
          onResolveConflict={onResolveConflict}
          dragListeners={listeners}
          dragAttributes={attributes}
        />
      </div>
    );
  })
);
DraggableTask.displayName = "DraggableTask";

const TaskCard = memo(
  ({
    task,
    todayIso,
    onMove,
    onEdit,
    onDelete,
    onResolveConflict,
    dragListeners,
    dragAttributes,
    isOverlay = false,
  }: {
    task: Task;
    todayIso: string;
    onMove?: (status: Task["status"]) => void;
    onEdit?: () => void;
    onDelete?: () => void;
    onResolveConflict?: (resolution: "keep_ring" | "use_google") => void;
    dragListeners?: any;
    dragAttributes?: any;
    isOverlay?: boolean;
  }) => {
    const isOverdue = Boolean(task.due_date && task.status !== "done" && task.due_date < todayIso);
    const isToday = Boolean(task.due_date && task.status !== "done" && task.due_date === todayIso);
    const hasConflict = task.sync_status === "failed" && (task.sync_error || "").toLowerCase().includes("conflict");

    return (
      <div
        className={`rounded-xl border border-zinc-800 bg-zinc-900 p-4 space-y-3 transition-colors duration-150 ${
          isOverlay ? "ring-1 ring-ringaccent" : "hover:border-zinc-700"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-zinc-100 leading-snug">{task.title}</p>
            {task.description && (
              <p className="mt-1 text-xs text-zinc-400 line-clamp-2">{task.description}</p>
            )}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {!isOverlay && onEdit && (
              <button
                type="button"
                onClick={onEdit}
                aria-label={`Edit ${task.title}`}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
            {dragListeners && (
              <button
                type="button"
                {...dragListeners}
                {...dragAttributes}
                aria-label="Drag task"
                className="hidden md:flex cursor-grab active:cursor-grabbing p-1 text-zinc-500 hover:text-zinc-300"
              >
                <GripVertical className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {(task.due_date || task.google_tasklist_title || task.priority !== "medium" || task.sync_status === "failed" || task.sync_status === "pending") && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {task.due_date && (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 border ${
                  isOverdue
                    ? "border-red-500/30 bg-red-500/10 text-red-300"
                    : isToday
                      ? "border-ringaccent/30 bg-ringaccent/10 text-ringaccent"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400"
                }`}
              >
                <Calendar className="h-3 w-3" />
                {isToday ? "Today" : task.due_date}
              </span>
            )}
            {task.priority && task.priority !== "medium" && (
              <span
                className={`rounded-md px-2 py-0.5 border capitalize ${
                  task.priority === "high"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400"
                }`}
              >
                {task.priority}
              </span>
            )}
            {task.google_tasklist_title && (
              <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-400">
                {task.google_tasklist_title}
              </span>
            )}
            {task.sync_status === "pending" && (
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                Pending sync
              </span>
            )}
            {task.sync_status === "failed" && (
              <span
                title={task.sync_error || "Sync failed"}
                className="rounded-md border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-red-300"
              >
                {hasConflict ? "Conflict" : "Sync failed"}
              </span>
            )}
          </div>
        )}

        {hasConflict && !isOverlay && onResolveConflict && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 space-y-1.5 text-[11px] text-amber-200">
            <p>{task.sync_error}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onResolveConflict("keep_ring")}
                className="rounded-md bg-zinc-800 px-2 py-1 text-white hover:bg-zinc-700"
              >
                Keep Ring
              </button>
              <button
                type="button"
                onClick={() => onResolveConflict("use_google")}
                className="rounded-md border border-zinc-700 px-2 py-1 text-zinc-200 hover:bg-zinc-800"
              >
                Use Google
              </button>
            </div>
          </div>
        )}

        {!isOverlay && onMove && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <select
              aria-label={`Status for ${task.title}`}
              value={task.status}
              onChange={(e) => onMove(e.target.value as Task["status"])}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-300 focus:border-ringaccent focus:outline-none"
            >
              {columns.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              {task.status !== "done" && (
                <button
                  type="button"
                  onClick={() => onMove("done")}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-ringaccent hover:text-ringaccent transition-colors duration-150"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Done
                </button>
              )}
              <button
                type="button"
                onClick={onDelete}
                aria-label={`Delete ${task.title}`}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400 transition-colors duration-150"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
);
TaskCard.displayName = "TaskCard";
