"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Sauron, type Pose } from "./Sauron";

type Lesson = {
  target: string;
  menu: boolean;
  pose: Pose;
  title: string;
  tip: string;
};

export const tourSteps: Lesson[] = [
  {
    target: "chat", menu: false, pose: "ring", title: "Your first command",
    tip: "Type a question here, or enter / to see actions. Try “What’s on my calendar tomorrow?” once you connect Google.",
  },
  {
    target: "voice", menu: false, pose: "listen", title: "I’m all ears",
    tip: "Choose the waveform to talk hands-free. Pause for my reply. The microphone beside it lets you dictate a single message.",
  },
  {
    target: "Apps", menu: true, pose: "point", title: "Choose my powers",
    tip: "Open Apps to connect Google. You choose which services I can use, including Calendar, Drive, Gmail and Tasks.",
  },
  {
    target: "Tasks", menu: true, pose: "bow", title: "Give me a task",
    tip: "Say “Add a task to review the proposal.” Open Tasks to move it from To do to In progress or mark it Done.",
  },
  {
    target: "Memory", menu: true, pose: "ring", title: "Check what I remember",
    tip: "Open Memory to review or correct what I’ve learned. In a new chat, ask me about a decision from an earlier conversation.",
  },
  {
    target: "Reminders", menu: true, pose: "point", title: "One last test",
    tip: "Which request sets a timed reminder? This is practice. Nothing will be saved.",
  },
  {
    target: "", menu: false, pose: "cheer", title: "You’ve got it!",
    tip: "A reminder needs a time. You’ll find it in Reminders. If you need me again, choose Tour with Sauron in the sidebar.",
  },
];

function visibleTarget(key: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-guide="${key}"]`))
    .find((node) => node.getClientRects().length);
}

interface Props {
  step: number;
  onStep: (next: number | null) => void;
}

export function WorkspaceTour({ step, onStep }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [hint, setHint] = useState(false);
  const [highlight, setHighlight] = useState<{ rect: DOMRect; key?: string } | null>(null);
  const spot = highlight?.rect;
  const lesson = tourSteps[step];
  const quiz = lesson.target === "Reminders";
  const done = step === tourSteps.length - 1;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  // Re-measure the live control after drawer changes and viewport resizing.
  useLayoutEffect(() => {
    const el = dialog.current!;
    title.current?.focus({ preventScroll: true });
    function measure() {
      const target = visibleTarget(lesson.target) ??
        (lesson.target === "chat" ? visibleTarget("new") : undefined);
      if (lesson.menu && target) target.scrollIntoView({ block: "nearest" });
      setHighlight(target ? { rect: target.getBoundingClientRect(), key: target.dataset.guide } : null);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const target = visibleTarget(lesson.target);
    if (target) observer.observe(target);
    return () => observer.disconnect();
  }, [lesson]);

  function move(next: number | null) {
    setHint(false);
    onStep(next);
  }

  // Keep the card beside the sidebar on desktop and above/below controls on phones.
  const beside = spot && lesson.menu && window.innerWidth >= 768;
  const space = !spot ? {} : beside ? { left: spot.right + 12 }
    : spot.top > window.innerHeight - spot.bottom
      ? { bottom: window.innerHeight - spot.top + 8 }
      : { top: spot.bottom + 8 };
  let tip = lesson.tip;
  if (lesson.target === "voice" && !spot) {
    tip = "In Chat, look for the waveform to talk hands-free. If your browser doesn’t offer voice, you can always type instead.";
  }
  if (lesson.target === "chat" && highlight?.key !== "chat") {
    tip = "Choose New chat to start a conversation. Type a question, or enter / in the message box to see actions.";
  }

  return (
    <dialog ref={dialog} aria-labelledby="tour-title" aria-describedby="tour-tip"
      onCancel={(e) => { e.preventDefault(); move(null); }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-white backdrop:bg-transparent">
      {spot ? (
        <div aria-hidden="true" className="absolute rounded-xl"
          style={{ left: spot.left - 3, top: spot.top - 3, width: spot.width + 6, height: spot.height + 6,
            boxShadow: "0 0 0 2px var(--ring-accent), 0 0 0 100vmax rgba(0,0,0,.72)" }} />
      ) : <div className="absolute inset-0 bg-black/75" />}
      <div className="absolute inset-0 flex items-center justify-center p-3 sm:p-5" style={space}>
        <div className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-700 bg-[#19191c] p-4 sm:p-6">
          <div className="flex items-center gap-4">
            <progress aria-label="Tour progress" value={step + 1} max={tourSteps.length}
              className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-zinc-700 [&::-webkit-progress-value]:bg-ringaccent [&::-moz-progress-bar]:bg-ringaccent" />
            <span className="text-xs tabular-nums text-zinc-400">{step + 1} / {tourSteps.length}</span>
          </div>
          <div className="my-4 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 ref={title} id="tour-title" tabIndex={-1} className="text-lg font-semibold leading-tight outline-none sm:text-xl">
                {lesson.title}
              </h2>
              <p id="tour-tip" className="mt-2 text-sm leading-relaxed text-zinc-300">{tip}</p>
            </div>
            <Sauron pose={hint ? "listen" : lesson.pose} className="w-[30%] shrink-0 motion-safe:animate-[salute_240ms_ease-out]" />
          </div>
          {quiz && (
            <div className="mb-3 space-y-2 text-sm">
              {["Add a task to call Sam.", "Remind me to call Sam at 3 pm."].map((answer, i) => (
                <button key={answer} type="button" onClick={() => i ? move(step + 1) : setHint(true)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-left hover:border-ringaccent">
                  {answer}
                </button>
              ))}
              {hint && <p role="status" className="text-teal-300">That adds a task. Look for a time so I know when to remind you.</p>}
            </div>
          )}
          <div className="flex items-center gap-3 text-sm">
            {!done && <button type="button" className="py-3 text-zinc-400 hover:text-white" onClick={() => move(null)}>Skip tour</button>}
            <div className="ml-auto flex items-center gap-3">
              {step > 0 && <button type="button" className="px-2 py-3 text-zinc-200 hover:text-white" onClick={() => move(step - 1)}>Back</button>}
              {!quiz && <button type="button" className="rounded-xl bg-ringaccent px-5 py-3 font-semibold text-black hover:bg-teal-300"
                onClick={() => move(done ? null : step + 1)}>{done ? "Finish" : "Next"}</button>}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
