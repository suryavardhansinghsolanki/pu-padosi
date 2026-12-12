/**
 * Seeds clearly-labelled [DEMO] campus users, listings, and ask-first requests.
 * Per Hackathon Rule 57: sample data is clearly labelled [DEMO].
 *
 * Usage:
 *   npm run seed:demo
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) {
    throw new Error('.env.local not found. Copy .env.example to .env.local first.');
  }
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

async function ensureDemoUser(adminClient, anonClient, { email, password, displayName, year, admissionYear, zoneId, deptId }) {
  const { data: list } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
  let userId = list?.users.find((u) => u.email?.toLowerCase() === email)?.id;

  if (!userId) {
    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
  }

  await anonClient.auth.signInWithPassword({ email, password });
  await anonClient.rpc('complete_onboarding', {
    p_display_name: displayName,
    p_year_label: year,
    p_admission_year: admissionYear,
    p_zone_id: zoneId,
    p_department_id: deptId,
    p_room_number: null,
    p_is_adult_confirmed: true,
    p_terms_accepted: true,
  });
  await anonClient.auth.signOut();
  return userId;
}

async function main() {
  loadEnvLocal();
  const url = process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceKey) {
    throw new Error('Missing Supabase keys in .env.local');
  }

  const adminClient = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const anonClient = createClient(url, anonKey);

  const { data: zones } = await adminClient.from('zones').select('id, name').order('sort_order');
  const { data: depts } = await adminClient.from('departments').select('id, label').order('sort_order');
  const { data: meetups } = await adminClient.from('meetup_points').select('id, name').order('sort_order');

  const zoneId = zones?.[0]?.id;
  const deptId = depts?.[0]?.id;
  const meetupId = meetups?.[0]?.id;
  if (!zoneId || !deptId) throw new Error('Run 0001_campus_config.sql seed first.');

  const demoPass = process.env.DEMO_SEED_PASSWORD;
  if (!demoPass || demoPass.includes('SET_IN_ENV_LOCAL_ONLY')) {
    throw new Error('Set DEMO_SEED_PASSWORD in .env.local before running seed:demo.');
  }

  const lenderId = await ensureDemoUser(adminClient, anonClient, {
    email: 'demo.lender@poornima.edu.in',
    password: demoPass,
    displayName: '[DEMO] Aarav Sharma',
    year: '3rd Year',
    admissionYear: 2024,
    zoneId,
    deptId,
  });

  const borrowerId = await ensureDemoUser(adminClient, anonClient, {
    email: 'demo.borrower@poornima.edu.in',
    password: demoPass,
    displayName: '[DEMO] Priya Verma',
    year: '2nd Year',
    admissionYear: 2025,
    zoneId: zones?.[1]?.id ?? zoneId,
    deptId,
  });

  const demoListings = [
    {
      owner_id: lenderId,
      title: '[DEMO] Casio fx-991ES Scientific Calculator',
      category: 'Electronics',
      condition: 'Like New',
      max_duration_hours: 48,
      description: '[DEMO] Clean scientific calculator for semester exams. Pickup at Central Library.',
      is_available: true,
    },
    {
      owner_id: lenderId,
      title: '[DEMO] B.Tech CSE DBMS Handwritten Notes',
      category: 'Books & Notes',
      condition: 'Good',
      max_duration_hours: 72,
      description: '[DEMO] Complete Unit 1-5 spiral-bound DBMS notes with ER diagrams.',
      is_available: true,
    },
    {
      owner_id: borrowerId,
      title: '[DEMO] Chemistry Lab Coat (Size M)',
      category: 'Lab Equipment',
      condition: 'Good',
      max_duration_hours: 24,
      description: '[DEMO] Clean white cotton apron for B.Tech 1st/2nd year lab sessions.',
      is_available: true,
    },
  ];

  for (const item of demoListings) {
    const { data: existing } = await adminClient
      .from('listings')
      .select('id')
      .eq('owner_id', item.owner_id)
      .eq('title', item.title)
      .maybeSingle();
    if (!existing) {
      await adminClient.from('listings').insert(item);
    }
  }

  const tomorrowStart = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const tomorrowEnd = new Date(Date.now() + 28 * 60 * 60 * 1000).toISOString();

  const { data: existingReq } = await adminClient
    .from('borrow_requests')
    .select('id')
    .eq('borrower_id', borrowerId)
    .eq('title', '[DEMO] Need Engineering Graphics Drafter')
    .maybeSingle();

  if (!existingReq) {
    await adminClient.from('borrow_requests').insert({
      borrower_id: borrowerId,
      title: '[DEMO] Need Engineering Graphics Drafter',
      category: 'Stationery',
      notes: '[DEMO] Required for tomorrow morning EG practical session.',
      needed_from: tomorrowStart,
      needed_until: tomorrowEnd,
      zone_id: zoneId,
      meetup_point_id: meetupId ?? null,
      status: 'open',
    });
  }

  console.log('Labelled [DEMO] campus data seeded cleanly.');
}

main().catch((err) => {
  console.error('Demo seed failed:', err.message);
  process.exit(1);
});
