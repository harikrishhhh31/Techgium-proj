/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef5ff',
          100: '#d9e8ff',
          200: '#bcd7ff',
          300: '#8ebeff',
          400: '#5997ff',
          500: '#2f6fed',
          600: '#1a54d6',
          700: '#1847a8',
          800: '#183f8a',
          900: '#102a5c',
          950: '#0b1a3a',
        },
        steel: {
          50: '#f6f7f9',
          100: '#eceef2',
          200: '#d5dae2',
          300: '#b1bac8',
          400: '#8794a8',
          500: '#68778e',
          600: '#536075',
          700: '#444e60',
          800: '#3a4250',
          900: '#1f252f',
          950: '#141922',
        },
        amberwarn: {
          50: '#fffbeb',
          100: '#fef3c7',
          500: '#d97706',
          600: '#b45309',
          700: '#92400e',
        }
      },
      boxShadow: {
        panel: '0 1px 2px rgba(15,23,42,0.04), 0 8px 24px rgba(15,23,42,0.04)',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'sans-serif'],
      }
    },
  },
  plugins: [],
}