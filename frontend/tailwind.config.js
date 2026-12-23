/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#effffd',
          100: '#dbfef9',
          200: '#bffef6',
          300: '#93fdef',
          400: '#60fae5',
          500: '#3bf6dd',
          600: '#25ebd1',
          700: '#1dd8bf',
          800: '#1eaf9c',
          900: '#1e8a7c',
        },
      },
    },
  },
  plugins: [],
}
