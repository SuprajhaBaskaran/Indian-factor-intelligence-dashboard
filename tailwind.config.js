/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#eff5ff', 100: '#dbe8fe', 200: '#bfd6fe', 300: '#93bbfd', 400: '#609afa',
          500: '#3b7bf6', 600: '#2560eb', 700: '#1d4dd8', 800: '#1e40af', 900: '#1e3a8a',
        },
        ink: { 900: '#0b1220', 800: '#111a2e', 700: '#1a2540', 600: '#24314f' },
        gain: { DEFAULT: '#059669', soft: '#ecfdf5' },
        loss: { DEFAULT: '#dc2626', soft: '#fef2f2' },
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.03)',
      },
    },
  },
  plugins: [],
};
