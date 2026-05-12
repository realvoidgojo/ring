"use client";

import { 
  DndContext, 
  DragEndEvent, 
  DragOverlay, 
  DragStartEvent, 
  PointerSensor, 
  useSensor, 
  useSensors,
  defaultDropAnimationSideEffects
} from "@dnd-kit/core";
import { useMemo, useState, forwardRef, memo, useEffect } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { Trash2, CheckCircle2, GripVertical } from "lucide-react";
import type { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";

import { patchTask, deleteTask } from "@/lib/api";
import type { Task } from "@/lib/types";
import { getRealUserId, MOCK_USER_ID, isDemoUser } from "@/lib/user";
import { supabase } from "@/lib/supabase";

const columns: Array<{ key: Task["status"]; label: string }> = [
  { key: "todo", label: "To Do" },
  { key: "in_progress", label: "In Progress" },
  { key: "done", label: "Completed" }
];

export function TaskKanban({ initialTasks }: { initialTasks: Task[] }) {
  const [tasks, setTasks] = useState(initialTasks);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    async function getUserId() {
      const id = await getRealUserId();
      setUserId(id);
    }
    getUserId();
  }, []);

  // Sync state when initialTasks changes (e.g. on navigation)
  useEffect(() => {
    setTasks(initialTasks);
  }, [initialTasks]);

  // Realtime Subscription
  useEffect(() => {
    if (!userId || isDemoUserSync()) return;

    const channelName = `kanban-tasks-${userId}`;
    
    // Clean up any existing channel with this name first
    const existingChannel = supabase.getChannels().find(c => c.topic === `realtime:${channelName}`);
    if (existingChannel) {
      supabase.removeChannel(existingChannel);
    }

    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tasks",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const newTask = payload.new as Task;
            setTasks((prev) => {
              if (prev.some(t => t.id === newTask.id)) return prev;
              return [newTask, ...prev];
            });
          } else if (payload.eventType === "UPDATE") {
            const updatedTask = payload.new as Task;
            setTasks((prev) => prev.map(t => t.id === updatedTask.id ? updatedTask : t));
          } else if (payload.eventType === "DELETE") {
            setTasks((prev) => prev.filter(t => t.id !== payload.old.id));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

  // Helper for sync check
  function isDemoUserSync() {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("ring_demo_mode") === "true";
  }
  
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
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

  const handleFinish = async (taskId: string) => {
    const originalTasks = [...tasks];
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status: "done" } : t));
    
    if (await isDemoUser()) return;
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      await patchTask(userId, taskId, { status: "done" });
    } catch (err) {
      console.error("Failed to finish task:", err);
      setTasks(originalTasks);
    }
  };

  const handleDelete = async (taskId: string) => {
    if (!window.confirm("Are you sure you want to delete this task?")) return;
    const originalTasks = [...tasks];
    setTasks(prev => prev.filter(t => t.id !== taskId));
    
    if (await isDemoUser()) return;
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      await deleteTask(userId, taskId);
    } catch (err) {
      console.error("Failed to delete task:", err);
      setTasks(originalTasks);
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
    
    const originalTasks = [...tasks];
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: over } : t)));
    
    if (await isDemoUser()) return;
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      await patchTask(userId, taskId, { status: over });
    } catch (err) {
      console.error("Failed to update task status:", err);
      setTasks(originalTasks);
    }
  };

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {grouped.map((col) => (
          <DropColumn key={col.key} id={col.key} title={col.label}>
            <motion.div layout className="space-y-4 min-h-[300px]">
              <AnimatePresence mode="popLayout">
                {col.tasks.map((task) => (
                  <DraggableTask 
                    key={task.id} 
                    task={task} 
                    isDragging={activeId === task.id}
                    onFinish={() => handleFinish(task.id)} 
                    onDelete={() => handleDelete(task.id)}
                  />
                ))}
              </AnimatePresence>
            </motion.div>
          </DropColumn>
        ))}
      </div>
      
      <DragOverlay dropAnimation={{
        sideEffects: defaultDropAnimationSideEffects({
          styles: {
            active: {
              opacity: '0.5',
            },
          },
        }),
      }}>
        {activeId && activeTask ? (
          <div className="w-[calc(100vw-2rem)] md:w-[320px] rotate-3 scale-105 opacity-90 cursor-grabbing">
            <TaskCard task={activeTask} isOverlay />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

const DropColumn = forwardRef<HTMLDivElement, { id: Task["status"]; title: string; children: ReactNode }>(
  ({ id, title, children }, ref) => {
    const { setNodeRef, isOver } = useDroppable({ id });
    
    // Merge refs
    const combinedRef = (node: HTMLDivElement) => {
      setNodeRef(node);
      if (typeof ref === 'function') ref(node);
      else if (ref) (ref as any).current = node;
    };

    return (
      <div 
        ref={combinedRef} 
        id={id} 
        className={`rounded-3xl p-6 border-2 border-dashed transition-colors ${isOver ? "bg-zinc-800/50 border-ringaccent/50" : "bg-ringcard border-white/5"}`}
      >
        <h3 className="mb-6 text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-500">{title}</h3>
        {children}
      </div>
    );
  }
);
DropColumn.displayName = "DropColumn";

const DraggableTask = memo(forwardRef<HTMLDivElement, { task: Task; isDragging?: boolean; onFinish: () => void; onDelete: () => void }>(
  ({ task, isDragging, onFinish, onDelete }, ref) => {
    const { attributes, listeners, setNodeRef, transform, isDragging: dndIsDragging } = useDraggable({ id: task.id });
    
    // Merge refs
    const combinedRef = (node: HTMLDivElement) => {
      setNodeRef(node);
      if (typeof ref === 'function') ref(node);
      else if (ref) (ref as any).current = node;
    };

    if (dndIsDragging) {
      return (
        <motion.div 
          layout
          ref={combinedRef} 
          className="opacity-20 rounded-2xl border-2 border-dashed border-ringaccent/30 bg-ringaccent/5 h-[100px] w-full" 
        />
      );
    }

    return (
      <motion.div
        layout
        layoutId={task.id}
        ref={combinedRef}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9 }}
        transition={{ 
          type: "spring", 
          stiffness: 600, 
          damping: 35, 
          mass: 0.5,
          layout: { type: "spring", stiffness: 600, damping: 35 }
        }}
        className="relative z-10"
      >
        <TaskCard 
          task={task} 
          onFinish={onFinish} 
          onDelete={onDelete} 
          dragListeners={listeners} 
          dragAttributes={attributes}
        />
      </motion.div>
    );
  }
));
DraggableTask.displayName = "DraggableTask";

const TaskCard = memo(({ 
  task, 
  onFinish, 
  onDelete, 
  dragListeners, 
  dragAttributes,
  isOverlay = false
}: { 
  task: Task; 
  onFinish?: () => void; 
  onDelete?: () => void;
  dragListeners?: any;
  dragAttributes?: any;
  isOverlay?: boolean;
}) => {
  return (
    <div className={`relative rounded-2xl bg-zinc-900/50 backdrop-blur-md border border-white/5 p-4 shadow-xl hover:border-ringaccent/30 transition-colors duration-200 ${isOverlay ? 'shadow-2xl ring-2 ring-ringaccent/50' : ''}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <p className="text-sm font-medium text-zinc-200 leading-snug">{task.title}</p>
          {task.description && <p className="mt-1 text-[11px] text-zinc-500 line-clamp-2 leading-relaxed">{task.description}</p>}
        </div>
        
        {/* Dedicated Drag Handle */}
        <div 
          {...dragListeners} 
          {...dragAttributes} 
          className="cursor-grab active:cursor-grabbing p-1 text-zinc-600 hover:text-zinc-300 transition-colors"
        >
          <GripVertical className="w-4 h-4" />
        </div>
      </div>
      
      {!isOverlay && (
        <div className="flex items-center justify-end gap-2 mt-4">
          <button 
            onClick={(e) => { e.stopPropagation(); onDelete?.(); }}
            className="p-1.5 text-zinc-600 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-all"
            title="Delete Task"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button 
            onClick={(e) => { e.stopPropagation(); onFinish?.(); }}
            className="flex items-center gap-1 px-3 py-1 bg-ringaccent/10 text-ringaccent hover:bg-ringaccent hover:text-black rounded-lg transition-all text-[10px] font-bold uppercase tracking-wider"
            title="Mark as Done"
          >
            <CheckCircle2 className="w-3 h-3" />
            Finish
          </button>
        </div>
      )}
    </div>
  );
});
TaskCard.displayName = "TaskCard";

