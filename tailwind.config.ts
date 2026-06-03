import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        ink: "#08111f",
        panel: "#101a2c",
        line: "#263348",
        mint: "#3dd6b4",
        coral: "#ff886b"
      }
    }
  },
  plugins: []
};

export default config;
