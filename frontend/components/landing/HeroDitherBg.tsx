"use client";

import { useEffect, useRef } from "react";
import { BAYER_8, DITHER_PIXEL_SCALE, cloudFbm } from "@/lib/bayerDither";

const BOTTOM_CLOUDS = 1.0;
const DITHER_ALPHA = 0.65;

interface CloudLobe {
  x: number;
  y: number;
  rx: number;
  ry: number;
  weight: number;
}

const UPPER_LOBES: CloudLobe[] = [
  { x: 0.14, y: 0.22, rx: 0.28, ry: 0.16, weight: 0.32 },
  { x: 0.86, y: 0.24, rx: 0.30, ry: 0.18, weight: 0.36 },
];

const LOWER_LOBES: CloudLobe[] = [
  { x: 0.16, y: 0.85, rx: 0.34, ry: 0.22, weight: 0.55 },
  { x: 0.36, y: 0.91, rx: 0.28, ry: 0.17, weight: 0.42 },
  { x: 0.64, y: 0.91, rx: 0.28, ry: 0.17, weight: 0.42 },
  { x: 0.84, y: 0.84, rx: 0.34, ry: 0.24, weight: 0.58 },
  { x: 0.50, y: 0.94, rx: 0.36, ry: 0.16, weight: 0.34 },
];

interface HeavenFields {
  upper: Float32Array;
  lower: Float32Array;
}

function buildHeavenFields(w: number, h: number): HeavenFields {
  const upper = new Float32Array(w * h);
  const lower = new Float32Array(w * h);
  const aspect = w / h;
  const noiseScaleX = aspect >= 1 ? 4.4 : 2.8;
  const noiseScaleY = aspect >= 1 ? 3.2 : 4.6;

  for (let y = 0; y < h; y++) {
    const ny = y / h;
    const topFade = Math.min(1, Math.max(0, (ny - 0.05) / 0.14));
    const bottomFade = Math.min(1, Math.max(0, (0.99 - ny) / 0.12));

    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const n = cloudFbm(nx * noiseScaleX + 1.7, ny * noiseScaleY + 0.9);
      const puff = 0.45 + n * 0.95;

      let upperSum = 0;
      for (let i = 0; i < UPPER_LOBES.length; i++) {
        const l = UPPER_LOBES[i];
        const dx = (nx - l.x) / l.rx;
        const dy = (ny - l.y) / l.ry;
        const d2 = dx * dx + dy * dy;
        if (d2 < 3.2) upperSum += l.weight * Math.exp(-d2 * 1.15);
      }

      let lowerSum = 0;
      for (let i = 0; i < LOWER_LOBES.length; i++) {
        const l = LOWER_LOBES[i];
        const dx = (nx - l.x) / l.rx;
        const dy = (ny - l.y) / l.ry;
        const d2 = dx * dx + dy * dy;
        if (d2 < 3.2) lowerSum += l.weight * Math.exp(-d2 * 1.15);
      }

      const upperCloud = Math.max(0, upperSum * puff - 0.07);
      const lowerCloud = Math.max(0, lowerSum * puff - 0.07);

      const rx = (nx - 0.5) * Math.max(0.75, aspect);
      const ry = ny - 0.48;
      const dist = Math.hypot(rx, ry);
      const angle = Math.atan2(ry, rx);
      const rayPattern = 0.5 + 0.5 * Math.cos(angle * 7.0 + 0.4);
      const rayStrength =
        Math.pow(rayPattern, 2.2) *
        Math.exp(-dist * 2.4) *
        (0.10 + (upperCloud + lowerCloud * 0.5) * 0.12);

      const tx = (nx - 0.5) / 0.34;
      const ty = (ny - 0.43) / 0.14;
      const textMask = 1 - 0.58 * Math.exp(-(tx * tx + ty * ty) * 1.4);

      const idx = y * w + x;
      upper[idx] = Math.min(1, (upperCloud * 0.7 + rayStrength) * topFade * textMask);
      lower[idx] = Math.min(1, lowerCloud * 0.72 * bottomFade * textMask);
    }
  }

  return { upper, lower };
}

export default function HeroDitherBg() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 320;
    let h = 180;
    let fields: HeavenFields | null = null;
    let img = ctx.createImageData(w, h);
    let data = img.data;
    let rafId = 0;

    const target = { x: 0.5, y: 0.55, active: 0 };
    const current = { x: 0.5, y: 0.55, active: 0 };

    function setupSize() {
      if (!canvas || !parent || !ctx) return;
      const rect = parent.getBoundingClientRect();
      const nextW = Math.max(90, Math.min(480, Math.round(rect.width / DITHER_PIXEL_SCALE)));
      const nextH = Math.max(90, Math.min(480, Math.round(rect.height / DITHER_PIXEL_SCALE)));
      if (nextW === w && nextH === h && fields) return;

      w = nextW;
      h = nextH;
      canvas.width = w;
      canvas.height = h;
      fields = buildHeavenFields(w, h);
      img = ctx.createImageData(w, h);
      data = img.data;
      schedule();
    }

    function render() {
      rafId = 0;
      if (!ctx || !fields) return;

      current.x += (target.x - current.x) * 0.12;
      current.y += (target.y - current.y) * 0.12;
      current.active += (target.active - current.active) * 0.12;

      const mx = current.x * w;
      const my = current.y * h;
      const hasMouse = current.active > 0.01;
      const invMouseR2 = 1 / (42 * 42);
      const { upper, lower } = fields;

      for (let y = 0; y < h; y++) {
        const rowOffset = y * w;
        const bayerRow = (y & 7) << 3;
        const dy = y - my;
        const dy2 = dy * dy;

        for (let x = 0; x < w; x++) {
          const pIdx = rowOffset + x;
          let intensity = upper[pIdx] + lower[pIdx] * BOTTOM_CLOUDS;

          let nearMouse = 0;
          if (hasMouse) {
            const dx = x - mx;
            const d2 = dx * dx + dy2;
            if (d2 < 7200) {
              nearMouse = Math.exp(-d2 * invMouseR2) * current.active;
              intensity += nearMouse * (intensity > 0.04 ? 0.28 : 0.12);
            }
          }

          const out = pIdx * 4;
          if (intensity <= 0.025) {
            data[out + 3] = 0;
            continue;
          }

          const threshold = BAYER_8[bayerRow | (x & 7)] / 64;
          if (intensity > threshold * 0.88 + 0.07) {
            const crest = Math.max(0, Math.min(1, (intensity - 0.15) * 1.4 + nearMouse * 0.35));
            data[out] = Math.round(14 + crest * 180);
            data[out + 1] = Math.round(112 + crest * 110);
            data[out + 2] = Math.round(104 + crest * 114);
            data[out + 3] = Math.round((55 + Math.min(1, intensity) * 115) * DITHER_ALPHA);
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

    setupSize();
    render();
    window.addEventListener("resize", setupSize);
    parent.addEventListener("pointermove", onPointerMove, { passive: true });
    parent.addEventListener("pointerleave", onPointerLeave);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", setupSize);
      parent.removeEventListener("pointermove", onPointerMove);
      parent.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={180}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full z-0"
      style={{ imageRendering: "pixelated" }}
    />
  );
}
