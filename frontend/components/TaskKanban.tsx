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
import { CheckCircle2, GripVertical, Trash2 } from "lucide-react";
import { forwardRef, memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { deleteTask, patchTask } from "@/lib/api";
import type { Task } from "@/lib/types";
import { getRealUserId, isDemoUser, MOCK_USER_ID } from "@/lib/user";

const columns: Array<{ key: Task["status"]; label: string }> = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "done", label: "Done" },
];

export function TaskKanban({ initialTasks }: { initialTasks: Task[] }) {
  const [tasks, setTasks] = useState(initialTasks);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<Task["status"]>("todo");

  useEffect(() => {
    setTasks(initialTasks);
  }, [initialTasks]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  const activeTask = useMemo(
    () => tasks.find((t) => t.id === activeId),
    [tasks, activeId]
  );

  const grouped = useMemo(
    () => columns.map((col) => ({ ...col, tasks: tasks.filter((t) => t.status === col.key) })),
    [tasks]
  );

  const updateStatus = async (taskId: string, status: Task["status"]) => {
    const previous = [...tasks];
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)));
    if (await isDemoUser()) return;
    try {
      const userId = (await getRealUserId()) || MOCK_USER_ID;
      await patchTask(userId, taskId, { status });
    } catch {
      setTasks(previous);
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
    await updateStatus(taskId, over);
  };

  const mobileTasks = tasks.filter((t) => t.status === mobileTab);

  return (
    <div className="space-y-4">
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
              onMove={(status) => void updateStatus(task.id, status)}
              onDelete={() => void handleDelete(task.id)}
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
                        onMove={(status) => void updateStatus(task.id, status)}
                        onDelete={() => void handleDelete(task.id)}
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
                <TaskCard task={activeTask} isOverlay />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>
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
      onMove: (status: Task["status"]) => void;
      onDelete: () => void;
    }
  >(({ task, onMove, onDelete }, ref) => {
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
          onMove={onMove}
          onDelete={onDelete}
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
    onMove,
    onDelete,
    dragListeners,
    dragAttributes,
    isOverlay = false,
  }: {
    task: Task;
    onMove?: (status: Task["status"]) => void;
    onDelete?: () => void;
    dragListeners?: any;
    dragAttributes?: any;
    isOverlay?: boolean;
  }) => {
    return (
      <div
        className={`rounded-xl border border-zinc-800 bg-zinc-900 p-4 space-y-3 transition-colors duration-150 ${
          isOverlay ? "ring-1 ring-ringaccent" : "hover:border-zinc-700"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-zinc-100 leading-snug">{task.title}</p>
            {task.description && (
              <p className="mt-1 text-xs text-zinc-400 line-clamp-2">{task.description}</p>
            )}
          </div>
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
