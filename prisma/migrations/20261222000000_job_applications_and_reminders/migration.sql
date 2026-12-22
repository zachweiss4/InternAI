-- No earlier migration created this table. Databases set up with
-- `prisma db push` already have it, so every step allows for that.
CREATE TABLE IF NOT EXISTS "JobApplication" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "applyUrl" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Applied',
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobApplication_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "JobApplication_userId_idx" ON "JobApplication"("userId");
CREATE INDEX IF NOT EXISTS "JobApplication_status_updatedAt_idx" ON "JobApplication"("status", "updatedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "JobApplication_userId_jobId_key" ON "JobApplication"("userId", "jobId");

ALTER TABLE "JobApplication" ADD COLUMN IF NOT EXISTS "reminderSentAt" TIMESTAMP(3);

-- These have been emailed about every day since they were a week old.
UPDATE "JobApplication"
SET "reminderSentAt" = CURRENT_TIMESTAMP
WHERE "status" = 'Applied'
  AND "updatedAt" < CURRENT_TIMESTAMP - INTERVAL '8 days';
