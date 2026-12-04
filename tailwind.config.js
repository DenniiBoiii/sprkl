/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        void: "var(--void)",
        surface: "var(--surface)",
        "text-primary": "var(--text-primary)",
        "text-muted": "var(--text-muted)",
        "glint-1": "var(--glint-1)",
        "glint-2": "var(--glint-2)",
      },
    },
  },
  plugins: [],
}
