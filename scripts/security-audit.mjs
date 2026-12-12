/**
 * Static Security Hardening Audit for PU Padosi.
 * Checks `src/` and `dist/` for secret leakage, XSS sinks, and unsafe patterns.
 */
import fs from 'node:fs';
import path from 'node:path';

function walkFiles(dirPath, exts) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

const forbiddenSourcePatterns = [
  { name: 'SUPABASE_SERVICE_ROLE_KEY in frontend', regex: /SUPABASE_SERVICE_ROLE_KEY/ },
  { name: 'RESEND_API_KEY in frontend', regex: /RESEND_API_KEY/ },
  { name: 'QR_SIGNING_SECRET in frontend', regex: /QR_SIGNING_SECRET/ },
  { name: 'dangerouslySetInnerHTML usage', regex: /dangerouslySetInnerHTML/ },
  { name: 'innerHTML assignment', regex: /\.innerHTML\s*=/ },
  { name: 'eval() usage', regex: /\beval\s*\(/ },
  { name: 'Hardcoded admin password string', regex: /@(Surya|Sakshi)123/ },
];

const srcFiles = walkFiles(path.resolve(process.cwd(), 'src'), ['.ts', '.tsx', '.js', '.jsx']);
const distFiles = walkFiles(path.resolve(process.cwd(), 'dist'), ['.js', '.html']);

const findings = [];

for (const file of srcFiles) {
  const content = fs.readFileSync(file, 'utf8');
  for (const rule of forbiddenSourcePatterns) {
    if (rule.regex.test(content)) {
      findings.push(`${rule.name} found in ${path.relative(process.cwd(), file)}`);
    }
  }
}

for (const file of distFiles) {
  const content = fs.readFileSync(file, 'utf8');
  for (const rule of forbiddenSourcePatterns.slice(0, 3).concat(forbiddenSourcePatterns.slice(6))) {
    if (rule.regex.test(content)) {
      findings.push(`${rule.name} found in built bundle ${path.relative(process.cwd(), file)}`);
    }
  }
}

if (findings.length > 0) {
  console.error('Security audit FAILED:');
  for (const f of findings) console.error(' -', f);
  process.exit(1);
}

console.log(
  `Security audit PASSED (${srcFiles.length} source files, ${distFiles.length} bundle files scanned).`,
);
