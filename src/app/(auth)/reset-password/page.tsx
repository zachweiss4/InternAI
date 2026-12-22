import type { Metadata } from 'next';
import { AuthCard } from '@/components/custom/auth-card';
import { ResetPasswordForm } from '@/components/custom/reset-password-form';

// The address holds a one-time token: keep it out of other sites' logs.
export const metadata: Metadata = { referrer: 'no-referrer' };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return (
    <AuthCard title="Choose a new password" description="You'll use it the next time you sign in">
      <ResetPasswordForm token={typeof token === 'string' && token ? token : null} />
    </AuthCard>
  );
}
