import { z } from 'zod';
import { getClientEnv, isAllowedCampusEmail } from './env';
import { YEAR_LABELS, type YearLabel } from '../types/database';

export function normalizeCampusEmail(rawEmail: string): string {
  return rawEmail.trim().toLowerCase();
}

export const campusEmailSchema = z
  .string()
  .transform((val) => normalizeCampusEmail(val))
  .refine((val) => val.length > 0, { message: 'Enter your Poornima University email ID.' })
  .refine((val) => z.string().email().safeParse(val).success, {
    message: 'Enter a valid email address.',
  })
  .refine((val) => isAllowedCampusEmail(val, getClientEnv().allowedEmailDomain), {
    message: 'Only @poornima.edu.in university email IDs are permitted.',
  });

export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit verification code sent to your email.');

export const passwordLoginSchema = z.object({
  email: campusEmailSchema,
  password: z.string().min(6, 'Password must be at least 6 characters.'),
});

export const onboardingSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Display name must be at least 2 characters.')
    .max(60, 'Display name must be 60 characters or less.'),
  yearLabel: z.enum(YEAR_LABELS, {
    errorMap: () => ({ message: 'Select your current academic year.' }),
  }),
  admissionYear: z
    .number({ invalid_type_error: 'Enter a valid 4-digit admission year.' })
    .int()
    .min(2015, 'Admission year looks too early.')
    .max(2035, 'Admission year looks too far in the future.')
    .nullable(),
  zoneId: z.string().uuid('Select your hostel or Day Scholar zone.'),
  departmentId: z.string().uuid('Select your faculty & program.'),
  roomNumber: z
    .string()
    .trim()
    .max(20, 'Room number must be 20 characters or less.')
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
  isAdultConfirmed: z.literal(true, {
    errorMap: () => ({ message: 'Confirm you are 18+ to use PU Padosi.' }),
  }),
  termsAccepted: z.literal(true, {
    errorMap: () => ({ message: 'Accept the Terms & Privacy notice to continue.' }),
  }),
});

export type OnboardingFormValues = z.infer<typeof onboardingSchema>;

/**
 * Extracts a 4-digit admission year prefix from campus emails like
 * `2024btechcsbtest10456@poornima.edu.in` and suggests the matching year pill.
 */
export function suggestAdmissionFromEmail(
  rawEmail: string,
  referenceDate: Date = new Date(),
): { admissionYear: number | null; suggestedYearLabel: YearLabel | null } {
  const email = normalizeCampusEmail(rawEmail);
  const match = email.match(/^(\d{4})[a-z]/i);
  if (!match || !match[1]) {
    return { admissionYear: null, suggestedYearLabel: null };
  }

  const parsedYear = Number.parseInt(match[1], 10);
  const currentYear = referenceDate.getFullYear();
  if (parsedYear < 2015 || parsedYear > currentYear + 1) {
    return { admissionYear: null, suggestedYearLabel: null };
  }

  // Indian university academic sessions typically start around July (month index 6)
  const academicOffset = referenceDate.getMonth() >= 6 ? 1 : 0;
  const studyYear = Math.max(1, currentYear - parsedYear + academicOffset);

  let suggestedYearLabel: YearLabel;
  if (studyYear === 1) suggestedYearLabel = '1st Year';
  else if (studyYear === 2) suggestedYearLabel = '2nd Year';
  else if (studyYear === 3) suggestedYearLabel = '3rd Year';
  else if (studyYear === 4) suggestedYearLabel = '4th Year';
  else suggestedYearLabel = 'PG / PhD';

  return { admissionYear: parsedYear, suggestedYearLabel };
}
