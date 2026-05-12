import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ringbg: "#000000",
        ringaccent: "#00b29c",
        "ring-green": "#00b29c",
        "ring-green-dark": "#009c83",
        ringcard: "#0a0a0a",
        ringborder: "#1a1a1a",
      },
      fontFamily: {
        sans: ["var(--font-montserrat)", "Montserrat", "sans-serif"],
        montserrat: ["var(--font-montserrat)", "Montserrat", "sans-serif"],
        mono: ["monospace"],
      },
    }
  },
  plugins: []
};

export default config;

