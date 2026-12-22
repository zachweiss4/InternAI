import { AuthCard } from '@/components/custom/auth-card';
import { ForgotPasswordForm } from '@/components/custom/forgot-password-form';

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your email and we'll send you a link to choose a new one"
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
