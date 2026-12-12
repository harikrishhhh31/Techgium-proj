/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { 50: '#f2f7ff', 100: '#e1ecff', 500: '#2f6fed', 600: '#1f5bd6', 700: '#1847a8', 900: '#102a5c' }
      }
    },
  },
  plugins: [],
}
