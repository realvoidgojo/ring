import Image from "next/image";

export type Pose = "ring" | "bow" | "listen" | "point" | "cheer";

export function Sauron({ pose, className }: { pose: Pose; className: string }) {
  return (
    <Image
      key={pose}
      src={`/sauron/${pose}.webp`}
      alt=""
      width={pose === "ring" ? 960 : 627}
      height={pose === "ring" ? 960 : 627}
      unoptimized
      className={`pointer-events-none aspect-square select-none object-contain ${className}`}
    />
  );
}
