import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DevelopersPage } from './DevelopersPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    session: null,
    profile: null,
  }),
}));

describe('DevelopersPage', () => {
  it('renders Team Nexora and all 4 developer LinkedIn profiles', () => {
    render(
      <MemoryRouter>
        <DevelopersPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: /Team Nexora/i })).toBeInTheDocument();
    expect(screen.getByText('Surya Vardhan Singh Solanki')).toBeInTheDocument();
    expect(screen.getByText('Sakshi Singh')).toBeInTheDocument();
    expect(screen.getByText('Anaya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Ishu Goyal')).toBeInTheDocument();

    const links = screen.getAllByRole('link', { name: /LinkedIn Profile/i });
    expect(links).toHaveLength(4);
    expect(links[0]).toHaveAttribute(
      'href',
      'https://www.linkedin.com/in/suryavardhansinghsolanki/',
    );
    expect(links[1]).toHaveAttribute('href', 'https://www.linkedin.com/in/sakshisingh2130/');
    expect(links[2]).toHaveAttribute('href', 'https://www.linkedin.com/in/anya-sharma-b66a743a4/');
    expect(links[3]).toHaveAttribute('href', 'https://www.linkedin.com/in/ishu-goyal-79927038b/');
  });
});
