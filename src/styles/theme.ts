/**
 * PU Padosi Design Tokens — Poornima University Navy & Gold Theme.
 * Mirrors the CampusShare / PU Padosi visual reference.
 */
export const theme = {
  brand: {
    name: 'PU Padosi',
    university: 'Poornima University',
    tagline: 'Share Resources, Build Community',
    footerLine:
      'PU Padosi • Poornima University Student Community (@poornima.edu.in) • Free Campus Resource Sharing • Not an official Poornima University service',
  },
  colors: {
    navy: {
      950: '#061B42',
      900: '#0D2B6B',
      800: '#17427F',
      700: '#24549B',
      100: '#E7EFFB',
      50: '#F4F8FE',
    },
    gold: {
      600: '#7A5200',
      500: '#F5B700',
      400: '#FACC15',
      100: '#FFF4CC',
    },
    surface: {
      app: '#F5F8FD',
      card: '#FFFFFF',
      border: '#CBD5E1',
    },
    text: {
      primary: '#0F172A',
      secondary: '#334155',
      muted: '#475569',
    },
    status: {
      availableBg: '#E8F5EC',
      availableText: '#166534',
      pendingBg: '#FFF4CC',
      pendingText: '#7A5200',
      returnedBg: '#E7EFFB',
      returnedText: '#173F78',
      dangerBg: '#FDE8E7',
      dangerText: '#8F1D18',
    },
  },
  fonts: {
    sans: "'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif",
  },
  radii: {
    card: '1rem',
    pill: '9999px',
    button: '0.75rem',
  },
} as const;

export type AppTheme = typeof theme;

export const TEAM_NEXORA = {
  teamName: 'Nexora',
  members: [
    {
      name: 'Surya Vardhan Singh Solanki',
      linkedinUrl: 'https://www.linkedin.com/in/suryavardhansinghsolanki/',
    },
    {
      name: 'Sakshi Singh',
      linkedinUrl: 'https://www.linkedin.com/in/sakshisingh2130/',
    },
    {
      name: 'Anaya Sharma',
      linkedinUrl: 'https://www.linkedin.com/in/anya-sharma-b66a743a4/',
    },
    {
      name: 'Ishu Goyal',
      linkedinUrl: 'https://www.linkedin.com/in/ishu-goyal-79927038b/',
    },
  ],
} as const;
