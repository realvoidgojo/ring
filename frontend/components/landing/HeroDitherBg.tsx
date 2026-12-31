"use client";

import { useEffect, useRef } from "react";

// Compact 8x8 Bayer ordered-dither matrix
const BAYER_8 = [
  0, 48, 12, 60, 3, 51, 15, 63,
  32, 16, 44, 28, 35, 19, 47, 31,
  8, 56, 4, 52, 11, 59, 7, 55,
  40, 24, 36, 20, 43, 27, 39, 23,
  2, 50, 14, 62, 1, 49, 13, 61,
  34, 18, 46, 30, 33, 17, 45, 29,
  10, 58, 6, 54, 9, 57, 5, 53,
  42, 26, 38, 22, 41, 25, 37, 21,
];

interface BranchSpec {
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  weight: number;
  spread: number;
}

// Delicate Loki-inspired temporal tree branches rising between the two hands
const BRANCHES: BranchSpec[] = [
  // Central trunk
  { x0: 0.50, y0: 1.00, cx: 0.495, cy: 0.72, x1: 0.50, y1: 0.22, weight: 0.46, spread: 0.022 },
  { x0: 0.50, y0: 1.00, cx: 0.506, cy: 0.76, x1: 0.492, y1: 0.30, weight: 0.34, spread: 0.018 },
  // Left branches
  { x0: 0.50, y0: 0.80, cx: 0.41, cy: 0.64, x1: 0.22, y1: 0.38, weight: 0.34, spread: 0.018 },
  { x0: 0.42, y0: 0.66, cx: 0.34, cy: 0.51, x1: 0.16, y1: 0.22, weight: 0.28, spread: 0.016 },
  { x0: 0.49, y0: 0.68, cx: 0.43, cy: 0.45, x1: 0.33, y1: 0.15, weight: 0.30, spread: 0.016 },
  { x0: 0.48, y0: 0.53, cx: 0.45, cy: 0.35, x1: 0.41, y1: 0.12, weight: 0.24, spread: 0.014 },
  // Right branches
  { x0: 0.50, y0: 0.80, cx: 0.59, cy: 0.64, x1: 0.78, y1: 0.38, weight: 0.34, spread: 0.018 },
  { x0: 0.58, y0: 0.66, cx: 0.66, cy: 0.51, x1: 0.84, y1: 0.22, weight: 0.28, spread: 0.016 },
  { x0: 0.51, y0: 0.68, cx: 0.57, cy: 0.45, x1: 0.67, y1: 0.15, weight: 0.30, spread: 0.016 },
  { x0: 0.52, y0: 0.53, cx: 0.55, cy: 0.35, x1: 0.59, y1: 0.12, weight: 0.24, spread: 0.014 },
  // Root wisps
  { x0: 0.50, y0: 0.90, cx: 0.44, cy: 0.86, x1: 0.32, y1: 0.92, weight: 0.24, spread: 0.015 },
  { x0: 0.50, y0: 0.90, cx: 0.56, cy: 0.86, x1: 0.68, y1: 0.92, weight: 0.24, spread: 0.015 },
];

const WIDTH = 320;
const HEIGHT = 180;

function buildTreeField(): Float32Array {
  const field = new Float32Array(WIDTH * HEIGHT);

  // Pre-sample quadratic Bezier points once for fast distance lookup
  const samples: Array<{ x: number; y: number; weight: number; invSpread2: number }> = [];
  const steps = 26;
  for (const b of BRANCHES) {
    const invSpread2 = 1 / (b.spread * b.spread);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const inv = 1 - t;
      samples.push({
        x: inv * inv * b.x0 + 2 * inv * t * b.cx + t * t * b.x1,
        y: inv * inv * b.y0 + 2 * inv * t * b.cy + t * t * b.y1,
        weight: b.weight * (1 - t * 0.35),
        invSpread2,
      });
    }
  }

  const aspect = WIDTH / HEIGHT;
  for (let y = 0; y < HEIGHT; y++) {
    const ny = y / HEIGHT;
    // Gently fade near very top navbar area
    const topFade = Math.min(1, Math.max(0, (ny - 0.06) / 0.14));
    for (let x = 0; x < WIDTH; x++) {
      const nx = x / WIDTH;
      let val = 0;
      for (let i = 0; i < samples.length; i++) {
        const pt = samples[i];
        const dx = (nx - pt.x) * aspect;
        const dy = ny - pt.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.008) {
          const contribution = pt.weight * Math.exp(-d2 * pt.invSpread2);
          if (contribution > val) val = contribution;
        }
      }
      field[y * WIDTH + x] = val * topFade;
    }
  }
  return field;
}

export default function HeroDitherBg() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const treeField = buildTreeField();
    const img = ctx.createImageData(WIDTH, HEIGHT);
    const data = img.data;

    let rafId = 0;
    const target = { x: 0.5, y: 0.55, active: 0 };
    const current = { x: 0.5, y: 0.55, active: 0 };

    function render() {
      rafId = 0;
      if (!ctx) return;

      current.x += (target.x - current.x) * 0.12;
      current.y += (target.y - current.y) * 0.12;
      current.active += (target.active - current.active) * 0.12;

      const mx = current.x * WIDTH;
      const my = current.y * HEIGHT;
      const hasMouse = current.active > 0.01;
      const invMouseR2 = 1 / (38 * 38);

      for (let y = 0; y < HEIGHT; y++) {
        const rowOffset = y * WIDTH;
        const bayerRow = (y & 7) << 3;
        const dy = y - my;
        const dy2 = dy * dy;

        for (let x = 0; x < WIDTH; x++) {
          const pIdx = rowOffset + x;
          let intensity = treeField[pIdx];

          let nearMouse = 0;
          if (hasMouse) {
            const dx = x - mx;
            const d2 = dx * dx + dy2;
            if (d2 < 6400) {
              nearMouse = Math.exp(-d2 * invMouseR2) * current.active;
              // Lightly illuminate branches + tiny dithered halo near pointer
              intensity += nearMouse * (intensity > 0.02 ? 0.34 : 0.16);
            }
          }

          const out = pIdx * 4;
          if (intensity <= 0.03) {
            data[out + 3] = 0;
            continue;
          }

          const threshold = BAYER_8[bayerRow | (x & 7)] / 64;
          if (intensity > threshold * 0.85 + 0.08) {
            const bright = Math.min(1, intensity + nearMouse * 0.35);
            data[out] = Math.round(12 + bright * 90);
            data[out + 1] = Math.round(115 + bright * 115);
            data[out + 2] = Math.round(100 + bright * 105);
            data[out + 3] = Math.round(95 + bright * 125);
          } else {
            data[out + 3] = 0;
          }
        }
      }

      ctx.putImageData(img, 0, 0);

      const settled =
        Math.abs(target.x - current.x) < 0.002 &&
        Math.abs(target.y - current.y) < 0.002 &&
        Math.abs(target.active - current.active) < 0.008;

      if (!settled) {
        rafId = window.requestAnimationFrame(render);
      }
    }

    function schedule() {
      if (!rafId) {
        rafId = window.requestAnimationFrame(render);
      }
    }

    function onPointerMove(e: PointerEvent) {
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      target.x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      target.y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      target.active = 1;
      schedule();
    }

    function onPointerLeave() {
      target.active = 0;
      schedule();
    }

    render();
    parent.addEventListener("pointermove", onPointerMove, { passive: true });
    parent.addEventListener("pointerleave", onPointerLeave);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      parent.removeEventListener("pointermove", onPointerMove);
      parent.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={WIDTH}
      height={HEIGHT}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full z-0"
      style={{ imageRendering: "pixelated" }}
    />
  );
}
