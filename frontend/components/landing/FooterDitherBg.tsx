"use client";

import { useEffect, useRef } from "react";
import { BAYER_8, DITHER_PIXEL_SCALE, cloudFbm } from "@/lib/bayerDither";

const FOOTER_ALPHA = 0.55;

export default function FooterDitherBg() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;

    function draw() {
      if (!canvas || !parent || !ctx) return;
      const rect = parent.getBoundingClientRect();
      const nextW = Math.max(80, Math.min(480, Math.round(rect.width / DITHER_PIXEL_SCALE)));
      const nextH = Math.max(48, Math.min(200, Math.round(rect.height / DITHER_PIXEL_SCALE)));
      if (nextW === w && nextH === h) return;

      w = nextW;
      h = nextH;
      canvas.width = w;
      canvas.height = h;

      const img = ctx.createImageData(w, h);
      const data = img.data;
      const aspect = w / h;
      const scaleX = aspect >= 2 ? 4.8 : 2.6;

      for (let y = 0; y < h; y++) {
        const ny = y / h;
        // Rise gently from the bottom horizon toward a clean #000000 top edge
        const horizon = Math.pow(Math.max(0, (ny - 0.12) / 0.88), 1.45);
        const bayerRow = (y & 7) << 3;

        for (let x = 0; x < w; x++) {
          const nx = x / w;
          const n = cloudFbm(nx * scaleX + 2.3, ny * 2.4 + 0.7);

          // Slightly calmer on left where brand/copyright text sits, fuller across the lower horizon
          const sideLift = 0.65 + 0.35 * Math.sin(nx * Math.PI);
          const intensity = Math.min(1, horizon * (0.28 + n * 0.56) * sideLift);

          const out = (y * w + x) * 4;
          if (intensity <= 0.03) {
            data[out + 3] = 0;
            continue;
          }

          const threshold = BAYER_8[bayerRow | (x & 7)] / 64;
          if (intensity > threshold * 0.9 + 0.08) {
            const crest = Math.max(0, Math.min(1, (intensity - 0.15) * 1.35));
            data[out] = Math.round(14 + crest * 165);
            data[out + 1] = Math.round(108 + crest * 104);
            data[out + 2] = Math.round(98 + crest * 108);
            data[out + 3] = Math.round((45 + intensity * 105) * FOOTER_ALPHA);
          } else {
            data[out + 3] = 0;
          }
        }
      }

      ctx.putImageData(img, 0, 0);
    }

    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={96}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full z-0"
      style={{ imageRendering: "pixelated" }}
    />
  );
}
