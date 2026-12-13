#!/usr/bin/env node
/**
 * Git Secret & Privacy Guard for PU Padosi.
 * Blocks commits and pushes if any API key, service-role JWT, private key,
 * `.env` file, or `.env.local` secret value is about to enter Git/GitHub.
 *
 * Usage:
 *   node scripts/git-secret-guard.mjs --all
 *   node scripts/git-secret-guard.mjs --staged
 *   node scripts/git-secret-guard.mjs --push   (reads ref tuples from stdin)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN_FILE_PATTERNS = [
  /^\.env($|\.(?!example$).*)/i,
  /\/\.env($|\.(?!example$).*)/i,
  /\.(pem|key|p12|pfx)$/i,
  /(service[-_]?account|credentials)\.json$/i,
  /^debug\.log$/i,
  /^(test-results|playwright-report)\//i,
];

const SECRET_REGEX_RULES = [
  { name: 'Resend API key', regex: /\bre_[A-Za-z0-9_]{20,}\b/ },
  { name: 'Supabase secret key', regex: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/ },
  { name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Google API key', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  { name: 'GitHub PAT', regex: /\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: 'Stripe secret key', regex: /\bsk_(live|test)_[A-Za-z0-9]{20,}\b/ },
  { name: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'Hardcoded admin password', regex: /@(?:Surya|Sakshi)123/ },
];

const PRIVATE_ENV_KEYS = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'RESEND_API_KEY',
  'QR_SIGNING_SECRET',
  'ADMIN_SURYA_INITIAL_PASSWORD',
  'ADMIN_SAKSHI_INITIAL_PASSWORD',
  'DEMO_SEED_PASSWORD',
];

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).trim();
}

function loadLocalSecretValues() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return [];
  const values = [];
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!PRIVATE_ENV_KEYS.includes(key)) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val.length >= 8 && !val.includes('YOUR_')) {
      values.push({ key, val });
    }
  }
  return values;
}

function hasServiceRoleJwt(text) {
  for (const m of text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}\b/g)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (payload && payload.role === 'service_role') {
        return true;
      }
    } catch {
      // Ignore non-JSON base64 tokens (e.g. unit test mocks)
    }
  }
  return false;
}

function checkContent(label, text, localSecrets, findings) {
  if (!text || text.includes('\u0000')) return;

  for (const rule of SECRET_REGEX_RULES) {
    if (rule.regex.test(text)) {
      findings.push(`${rule.name} detected in ${label}`);
    }
  }

  if (hasServiceRoleJwt(text)) {
    findings.push(`Supabase service_role JWT detected in ${label}`);
  }

  if (path.basename(label) !== '.env.example') {
    for (const secretKey of PRIVATE_ENV_KEYS) {
      const assignRegex = new RegExp(`^\\s*${secretKey}\\s*=\\s*([^\\r\\n#]+)`, 'm');
      const m = text.match(assignRegex);
      if (m && m[1]) {
        const rhs = m[1].trim().replace(/^['"]|['"]$/g, '');
        if (rhs && !rhs.includes('YOUR_') && !rhs.startsWith('<') && !rhs.includes('example')) {
          findings.push(`Hardcoded ${secretKey} value in ${label}`);
        }
      }
    }
  }

  for (const { key, val } of localSecrets) {
    if (text.includes(val)) {
      findings.push(`Actual .env.local secret (${key}) leaked in ${label}`);
    }
  }
}

function checkFilePath(filePath, findings) {
  const normalized = filePath.replace(/\\/g, '/');
  for (const pattern of FORBIDDEN_FILE_PATTERNS) {
    if (pattern.test(normalized)) {
      findings.push(`Forbidden private/secret file path tracked or staged: ${normalized}`);
    }
  }
}

function scanAllTracked(localSecrets, findings) {
  const files = git(['ls-files']).split(/\r?\n/).filter(Boolean);
  for (const file of files) {
    checkFilePath(file, findings);
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
    const content = fs.readFileSync(full, 'utf8');
    checkContent(file, content, localSecrets, findings);
  }
  return files.length;
}

function scanStaged(localSecrets, findings) {
  const files = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    .split(/\r?\n/)
    .filter(Boolean);
  for (const file of files) {
    checkFilePath(file, findings);
    let content = '';
    try {
      content = execFileSync('git', ['show', `:${file}`], {
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
      });
    } catch {
      continue;
    }
    checkContent(`staged:${file}`, content, localSecrets, findings);
  }
  return files.length;
}

function scanPush(localSecrets, findings) {
  const stdin = fs.readFileSync(0, 'utf8').trim();
  if (!stdin) return 0;
  const zeroSha = '0000000000000000000000000000000000000000';
  let commitsScanned = 0;

  for (const line of stdin.split(/\r?\n/)) {
    const [, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || localSha === zeroSha) continue;

    const rangeArgs =
      remoteSha && remoteSha !== zeroSha
        ? ['rev-list', `${remoteSha}..${localSha}`]
        : ['rev-list', localSha, '--not', '--remotes'];

    const commits = git(rangeArgs).split(/\r?\n/).filter(Boolean);
    for (const sha of commits) {
      commitsScanned += 1;
      const changed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', sha])
        .split(/\r?\n/)
        .filter(Boolean);
      for (const file of changed) {
        checkFilePath(file, findings);
        try {
          const blob = execFileSync('git', ['show', `${sha}:${file}`], {
            encoding: 'utf8',
            maxBuffer: 20 * 1024 * 1024,
          });
          checkContent(`${sha.slice(0, 7)}:${file}`, blob, localSecrets, findings);
        } catch {
          // Deleted or binary object
        }
      }
    }
  }
  return commitsScanned;
}

function main() {
  const mode = process.argv[2] || '--all';
  const localSecrets = loadLocalSecretValues();
  const findings = [];

  let count = 0;
  if (mode === '--staged') {
    count = scanStaged(localSecrets, findings);
  } else if (mode === '--push') {
    count = scanPush(localSecrets, findings);
  } else {
    count = scanAllTracked(localSecrets, findings);
  }

  if (findings.length > 0) {
    console.error('\n[PRIVACY GUARD BLOCKED] Potential API key or private data detected:');
    for (const item of findings) {
      console.error(` - ${item}`);
    }
    console.error('\nRemove the secret/file and keep real keys strictly in `.env.local`.\n');
    process.exit(1);
  }

  console.log(`Git privacy guard PASSED (${mode}, ${count} item(s) checked).`);
}

main();
