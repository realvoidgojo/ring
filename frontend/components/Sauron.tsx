import Image from "next/image";

export type Pose = "ring" | "bow" | "listen" | "point" | "cheer";

export function Sauron({ pose, className }: { pose: Pose; className: string }) {
  const src = `/sauron/${pose}.webp`;
  return (
    <span
      key={pose}
      aria-hidden="true"
      className={`pointer-events-none relative isolate block aspect-square select-none [container-type:inline-size] ${className}`}
    >
      <Image src={src} alt="" fill unoptimized />
      <span className="sauron-ink" style={{ maskImage: `url("${src}")` }} />
      <span className="sauron-ink sauron-shade" style={{ maskImage: `url("${src}")` }} />
    </span>
  );
}
