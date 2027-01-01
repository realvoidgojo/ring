import Image from "next/image";
import keeper from "@/assets/Infernal Dark Lord and Teal Ring.png";

export default function Keeper() {
  return (
    <section aria-labelledby="keeper-title" className="bg-black pt-16">
      <div className="mx-auto flex max-w-6xl flex-col items-center px-4 text-center sm:flex-row sm:justify-between sm:px-6 sm:text-left">
        <h2 id="keeper-title" className="mb-8 sm:mb-0">
          <span className="block text-[clamp(4rem,10vw,7rem)] font-bold leading-none tracking-[-0.06em]">Sauron</span>
          <span className="mt-4 block font-mono text-base text-ring-green md:text-xl">The Keeper of Memory</span>
        </h2>
        <Image src={keeper} alt="Silver armor, teal eyes and an inscribed ring floating over a clawed gauntlet"
          sizes="(min-width: 1152px) 576px, (min-width: 640px) 50vw, 100vw"
          className="w-full max-w-xl sm:w-1/2" />
      </div>
    </section>
  );
}
