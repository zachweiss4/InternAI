'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { requestPasswordReset } from '@/lib/auth-client';

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(undefined);
    const { error: requestError } = await requestPasswordReset({ email: email.trim() });
    setPending(false);
    if (requestError) {
      setError(
        requestError.status === 429
          ? 'Too many tries. Wait a minute and try again.'
          : 'Could not send the link. Check the email address and try again.',
      );
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <output className="block text-center text-body text-muted-foreground">
        If {email.trim()} has an account, a link to choose a new password is on its way. It expires
        in 60 minutes. Check your spam folder if you don&apos;t see it.
      </output>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <Label htmlFor="forgot-email">Email address</Label>
      <Input
        id="forgot-email"
        name="email"
        type="email"
        autoComplete="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        aria-invalid={error ? true : undefined}
      />
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? 'Sending…' : 'Email me a link'}
      </Button>
      <p className="text-center text-small text-muted-foreground">
        <Link href="/login" className="text-brand-600 underline-offset-2 hover:underline">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
