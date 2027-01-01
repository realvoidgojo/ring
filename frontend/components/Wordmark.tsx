import Image from "next/image";

export default function Wordmark() {
  return (
    <span className="inline-flex items-center gap-[0.3em] align-middle font-sans font-bold tracking-tight">
      <Image
        src="/ring-logo.png"
        width={192}
        height={146}
        alt=""
        unoptimized
        className="h-auto w-[1.05em] shrink-0"
      />
      Ring
    </span>
  );
}
