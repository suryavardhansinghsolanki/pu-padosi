import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./lib/supabase', () => ({
  supabase: null,
  requireSupabase: () => {
    throw new Error('Supabase disabled in splash test');
  },
}));

import { App } from './App';

describe('App Phase 1 routing & splash', () => {
  it('renders PU Padosi splash with Poornima assets and footer line', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: /PU Padosi/i })).toBeInTheDocument();
    expect(screen.getByAltText(/Poornima University Logo/i)).toBeInTheDocument();
    expect(screen.getByAltText(/Poornima University Campus/i)).toBeInTheDocument();
    expect(screen.getByText(/Poornima University Student Community/i)).toBeInTheDocument();
  });
});
