import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App Phase 1 routing & splash', () => {
  it('renders PU Padosi splash with Poornima assets and footer line', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /PU Padosi/i })).toBeInTheDocument();
    expect(screen.getByAltText(/Poornima University Logo/i)).toBeInTheDocument();
    expect(screen.getByAltText(/Poornima University Campus/i)).toBeInTheDocument();
    expect(screen.getByText(/Poornima University Student Community/i)).toBeInTheDocument();
  });
});
