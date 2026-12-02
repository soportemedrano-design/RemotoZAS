/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fef2f2',
          100: '#fde3e2',
          400: '#f4706a',
          500: '#ef443b',
          600: '#d92f26',
          700: '#b6241c'
        },
        panel: {
          900: '#16181d',
          800: '#1e2128',
          700: '#272b33',
          600: '#343944'
        }
      },
      fontFamily: {
        sans: ['"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Mono"', 'Consolas', 'ui-monospace', 'monospace']
      }
    }
  },
  plugins: []
}
