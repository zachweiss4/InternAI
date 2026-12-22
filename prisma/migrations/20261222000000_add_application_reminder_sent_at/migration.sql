ALTER TABLE "JobApplication"
ADD COLUMN "reminderSentAt" TIMESTAMP(3);

-- These have been emailed about every day since they were a week old.
UPDATE "JobApplication"
SET "reminderSentAt" = CURRENT_TIMESTAMP
WHERE "status" = 'Applied'
  AND "updatedAt" < CURRENT_TIMESTAMP - INTERVAL '8 days';
