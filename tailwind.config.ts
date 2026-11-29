import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        frost: "#F4F7FA",
        ink: {
          DEFAULT: "#0F1B2D",
          muted: "#5B6778",
        },
        card: {
          DEFAULT: "#FFFFFF",
          border: "#DDE4EC",
        },
        accent: {
          DEFAULT: "#2358D8",
          hover: "#1D4CB8",
          tint: "#E8EFFD",
          mid: "#9DB6F2",
        },
        control: {
          border: "#7C8A9D",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "sans-serif"],
        heading: ["var(--font-space-grotesk)", "sans-serif"],
      },
      borderRadius: {
        card: "16px",
      },
      height: {
        nav: "72px",
      },
      minHeight: {
        touch: "44px",
      },
      maxWidth: {
        mobile: "430px",
      },
    },
  },
  plugins: [],
};

export default config;
