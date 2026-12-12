import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { OnboardingPage } from './OnboardingPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u-1', email: 'student.test@poornima.edu.in' },
    completeOnboarding: vi.fn().mockResolvedValue({ ok: true }),
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/campusConfig', () => ({
  fetchCampusConfig: vi.fn().mockResolvedValue({
    zones: [
      { id: 'z-h1', name: 'Boys Hostel H-1', slug: 'boys-hostel-h1', sort_order: 1, is_active: true },
      { id: 'z-ds', name: 'Day Scholar', slug: 'day-scholar', sort_order: 7, is_active: true },
    ],
    departments: [
      {
        id: 'd-1',
        faculty: 'Faculty of Computer Science & Engineering',
        program: 'B.Tech',
        label: 'CSE B.Tech',
        sort_order: 1,
        is_active: true,
      },
    ],
    meetupPoints: [],
  }),
  groupDepartmentsByFaculty: (depts: Array<{ faculty: string }>) => [
    { faculty: 'Faculty of Computer Science & Engineering', items: depts },
  ],
}));

describe('OnboardingPage', () => {
  it('hides Room Number field dynamically when Day Scholar is selected', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>,
    );

    const zoneSelect = await screen.findByLabelText(/Living Zone/i);
    await user.selectOptions(zoneSelect, 'z-h1');
    expect(screen.getByLabelText(/Room Number \(Optional/i)).toBeInTheDocument();

    await user.selectOptions(zoneSelect, 'z-ds');
    expect(screen.queryByLabelText(/Room Number \(Optional/i)).not.toBeInTheDocument();
  });
});
