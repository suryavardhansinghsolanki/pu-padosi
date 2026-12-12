/**
 * Bootstrap initial Admin accounts using Supabase Service Role API.
 * Reads all credentials exclusively from `.env.local` (never hardcoded).
 *
 * Usage:
 *   node scripts/seed-admins.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) {
    throw new Error('.env.local not found. Copy .env.example to .env.local and fill your keys first.');
  }
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

async function ensureAdmin(supabase, email, password, label) {
  const normalizedEmail = (email ?? '').trim().toLowerCase();
  if (!normalizedEmail.endsWith('@poornima.edu.in')) {
    throw new Error(`Admin email for ${label} must end in @poornima.edu.in`);
  }
  if (!password || password.includes('SET_IN_ENV_LOCAL_ONLY')) {
    throw new Error(`Set a real initial password for ${label} in .env.local before seeding.`);
  }

  const { data: listData, error: listError } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) throw listError;

  const existing = listData.users.find((u) => u.email?.toLowerCase() === normalizedEmail);
  let userId;

  if (existing) {
    const { data: updated, error: updateError } = await supabase.auth.admin.updateUserById(
      existing.id,
      { password, email_confirm: true },
    );
    if (updateError) throw updateError;
    userId = updated.user.id;
    console.log(`Updated existing admin auth user: ${normalizedEmail}`);
  } else {
    const { data: created, error: createError } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: true,
    });
    if (createError) throw createError;
    userId = created.user.id;
    console.log(`Created admin auth user: ${normalizedEmail}`);
  }

  const { error: profileError } = await supabase
    .from('profiles')
    .update({ role: 'admin', is_suspended: false })
    .eq('id', userId);

  if (profileError) throw profileError;
  console.log(`Verified role='admin' in profiles for: ${normalizedEmail}`);
}

async function main() {
  loadEnvLocal();

  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey || serviceRoleKey.includes('YOUR_SUPABASE_SERVICE_ROLE_KEY')) {
    throw new Error('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local');
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  await ensureAdmin(
    supabase,
    process.env.ADMIN_SURYA_EMAIL,
    process.env.ADMIN_SURYA_INITIAL_PASSWORD,
    'ADMIN_SURYA',
  );
  await ensureAdmin(
    supabase,
    process.env.ADMIN_SAKSHI_EMAIL,
    process.env.ADMIN_SAKSHI_INITIAL_PASSWORD,
    'ADMIN_SAKSHI',
  );

  console.log('Admin bootstrap complete. Remember to change default passwords after first login.');
}

main().catch((err) => {
  console.error('Admin seed failed:', err.message);
  process.exit(1);
});
