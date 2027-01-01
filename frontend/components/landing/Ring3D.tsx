"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

export default function Ring3D() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const hero = element?.closest("section");
    if (!element || !hero) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let disposed = false;
    let player: Awaited<ReturnType<typeof import("./ringPlayer").createPlayer>> | undefined;
    let loading = false;

    async function update() {
      const active = visible && !reduced.matches;
      if (player) {
        player.setActive(active);
      } else if (active && !loading && element && hero) {
        loading = true;
        try {
          const { createPlayer } = await import("./ringPlayer");
          if (disposed) return;
          player = await createPlayer(element, hero);
          if (disposed) player.dispose();
          else player.setActive(visible && !reduced.matches);
        } catch {
          // Leave the transparent Blender render in place if WebGL or the asset fails.
          element.style.opacity = "0";
        }
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      void update();
    });
    observer.observe(element);
    reduced.addEventListener("change", update);
    return () => {
      disposed = true;
      observer.disconnect();
      reduced.removeEventListener("change", update);
      player?.dispose();
    };
  }, []);

  return (
    <div className="absolute left-1/2 top-1/2 aspect-square w-[7%] -translate-x-1/2 -translate-y-1/2">
      <Image src="/memory.png" alt="Silver ring inscribed with luminous teal script" fill priority unoptimized />
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full opacity-0" />
    </div>
  );
}
