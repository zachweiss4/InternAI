/**
 * Apply database migrations during a deploy.
 *
 * Until December 22, 2026 the deploy step looked for migrations in the wrong
 * folder, found none and passed.  The live database was set up another way, so
 * it can have every table without a record of the migrations that describe
 * them, and `prisma migrate deploy` refuses such a database.  This script
 * first records those older migrations as applied, but only after checking
 * that their tables really exist.  It never drops or rewrites anything, and a
 * failure stops the build, so the version that is live stays live.
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

/** Migrations up to this one describe the database as it was before this script existed. */
const LAST_BASELINE_MIGRATION = '20260708000000_add_alert_last_checked_at';

/** What those migrations create: every table, and the newest column of each table changed later. */
const BASELINE_COLUMNS = [
  ['user', 'role'],
  ['session', 'impersonatedBy'],
  ['account', 'password'],
  ['verification', 'value'],
  ['UserSubscription', 'currentPeriodEnd'],
  ['SearchQuota', 'count'],
  ['SubscriptionPromoCode', 'redeemedCount'],
  ['SubscriptionPromoRedemption', 'codeId'],
  ['UserProfile', 'resumeText'],
  ['SavedInternship', 'jobData'],
  ['JobAlert', 'lastCheckedAt'],
  ['JobAlertSentJob', 'sentAt'],
];

/** Migrations take a lock that a pooled connection can lose; Neon's direct host has no "-pooler". */
function directUrl(raw) {
  const url = new URL(raw);
  if (url.hostname.endsWith('.neon.tech')) url.hostname = url.hostname.replace('-pooler.', '.');
  return url.toString();
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const databaseUrl = directUrl(process.env.DATABASE_URL);

function prisma(...args) {
  const result = spawnSync('prisma', args, {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  if (result.status !== 0) {
    console.error(`prisma ${args.join(' ')} failed.`);
    process.exit(result.status ?? 1);
  }
}

async function readDatabase() {
  const client = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const columns = await client.$queryRaw`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema()`;
    const existing = new Set(columns.map((row) => `${row.table_name}.${row.column_name}`));
    const applied = existing.has('_prisma_migrations.migration_name')
      ? await client.$queryRaw`
          SELECT migration_name FROM "_prisma_migrations"
          WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`
      : [];
    return { existing, applied: new Set(applied.map((row) => row.migration_name)) };
  } finally {
    await client.$disconnect();
  }
}

const { existing, applied } = await readDatabase();
const present = BASELINE_COLUMNS.filter(([table, column]) => existing.has(`${table}.${column}`));

if (present.length > 0) {
  const unrecorded = readdirSync('prisma/migrations', { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name <= LAST_BASELINE_MIGRATION)
    .map((entry) => entry.name)
    .filter((name) => !applied.has(name))
    .sort();
  if (unrecorded.length > 0) {
    if (present.length < BASELINE_COLUMNS.length) {
      const missing = BASELINE_COLUMNS.filter((entry) => !present.includes(entry));
      console.error(
        `The database has some tables but not all, so nothing was changed. Missing: ${missing
          .map((entry) => entry.join('.'))
          .join(', ')}`,
      );
      process.exit(1);
    }
    console.log(`Recording ${unrecorded.length} migrations that the database already has.`);
    for (const name of unrecorded) prisma('migrate', 'resolve', '--applied', name);
  }
}

prisma('migrate', 'deploy');
