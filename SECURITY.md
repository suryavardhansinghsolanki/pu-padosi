# Security Policy

## Reporting a vulnerability

Please do not report a security issue in a public GitHub issue, pull request, or discussion. Use GitHub's private vulnerability reporting feature for this repository if it is enabled. Otherwise, contact the repository maintainers privately through their GitHub profiles and include reproduction steps, affected versions, and impact.

Do not include real student email addresses, phone numbers, room numbers, passwords, OTPs, API keys, or other personal data in a report. Redact values and use synthetic accounts when possible.

## Secrets and account data

- Never commit `.env`, `.env.local`, SMTP credentials, provider API keys, Supabase service-role keys, QR signing secrets, or admin passwords.
- Keep actual local configuration in ignored `.env.local`; keep provider credentials in the appropriate Supabase dashboard/server secret store.
- Never expose the Supabase service-role key or other server secrets through `VITE_*` variables or browser code.
- Do not use real student information in seeds, fixtures, screenshots, or public documentation.
