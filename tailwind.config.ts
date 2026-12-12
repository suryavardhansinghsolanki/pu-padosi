import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        pu: {
          navy: '#0D2B6B',
          'navy-dark': '#07183D',
          'navy-light': '#1D4AA6',
          'navy-soft': '#E8EFFD',
          gold: '#F5B700',
          'gold-bright': '#FACC15',
          'gold-soft': '#FEF3C7',
          surface: '#F6F8FC',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 2px 10px rgba(13, 43, 107, 0.06)',
        nav: '0 -2px 12px rgba(13, 43, 107, 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
