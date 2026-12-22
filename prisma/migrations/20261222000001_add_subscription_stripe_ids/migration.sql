ALTER TABLE "UserSubscription"
ADD COLUMN "stripeCustomerId" TEXT,
ADD COLUMN "stripeSubscriptionId" TEXT,
ADD COLUMN "pendingCheckoutSessionId" TEXT;
