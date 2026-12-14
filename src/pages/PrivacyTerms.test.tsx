import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PrivacyPage } from './PrivacyPage';
import { TermsPage } from './TermsPage';

describe('PrivacyPage & TermsPage', () => {
  it('renders DPDP-aware privacy notice with purpose, collection, and deletion details', () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/PU Padosi Privacy Notice/i)).toBeInTheDocument();
    expect(screen.getByText(/1\. Purpose of Data Collection/i)).toBeInTheDocument();
    expect(screen.getByText(/3\. Retention & Account Deletion/i)).toBeInTheDocument();
  });

  it('renders community terms including prohibited items and meetup rules', () => {
    render(
      <MemoryRouter>
        <TermsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/PU Padosi Campus Community Terms/i)).toBeInTheDocument();
    expect(screen.getByText(/Prohibited Items/i)).toBeInTheDocument();
    expect(screen.getByText(/Main Gate Hub/i)).toBeInTheDocument();
    expect(screen.getByText(/Not an official Poornima University service/i)).toBeInTheDocument();
    expect(screen.getByText(/does not provide insurance/i)).toBeInTheDocument();
  });
});
