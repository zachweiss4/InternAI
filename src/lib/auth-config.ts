// @:user-owned — configure better-auth here (spread into betterAuth() by @/lib/auth).
// Add emailAndPassword options, plugins, session, socialProviders, databaseHooks, etc.
// Framework owns db/secret/baseURL/admin() + the owner-admin grant (no-op if set here).
//
// Welcome email / signup side-effect (runs alongside the owner-admin grant — install `email`):
//   import { sendEmail } from '@/lib/email/send';
//   databaseHooks: { user: { create: { after: async (user) => {
//     await sendEmail({ to: user.email, subject: 'Welcome', html: '<p>Welcome!</p>' }).catch(() => {});
//   } } } },
// Add a plugin: `plugins: [organization()]` (admin() is added for you).
//
// Per-user fields (a `username`, profile, prefs): don't add a column to `User` (auth.prisma
// is locked) or use `user.additionalFields` (needs that locked column). Make a user-owned
// `prisma/schema/profile.prisma` (model UserProfile { userId String @unique /* fields */ },
// scalar userId) and create the row at signup:
//   import { prisma } from '@/lib/db';
//   databaseHooks: { user: { create: { after: async (user) => {
//     await prisma.userProfile.create({ data: { userId: user.id } }).catch(() => {});
//   } } } },

import type { BetterAuthOptions } from 'better-auth';
import { after } from 'next/server';
import { prisma } from '@/lib/db';
import { sendEmail } from '@/lib/email/send';
import { passwordResetEmail } from '@/lib/email/templates';
import { env } from '@/lib/env';

const RESET_LINK_MINUTES = 60;

export const authConfig: BetterAuthOptions = {
  emailAndPassword: {
    enabled: true,
    resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
    revokeSessionsOnPasswordReset: true,
    // The link is built here and not from the request, so nobody can have the
    // token sent to another site.  It goes out after the response: a slower
    // answer would show which email addresses have an account.
    sendResetPassword: async ({ user, token }) => {
      after(() =>
        sendEmail({
          to: user.email,
          ...passwordResetEmail({
            name: user.name || 'there',
            resetUrl: `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`,
            minutes: RESET_LINK_MINUTES,
          }),
        }).catch((error) => {
          console.error(`Password reset email failed for user ${user.id}`, error);
        }),
      );
    },
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await prisma.userProfile.create({ data: { userId: user.id } }).catch(() => {});
        },
      },
    },
  },
};
