'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { resetPassword } from '@/lib/auth-client';

const MIN_PASSWORD_LENGTH = 8;

export function ResetPasswordForm({ token }: { token: string | null }) {
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(token === null);
  const [error, setError] = useState<string | undefined>(undefined);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    setPending(true);
    setError(undefined);
    const { error: resetError } = await resetPassword({ newPassword: password, token });
    setPending(false);
    if (!resetError) {
      setDone(true);
    } else if (resetError.code === 'INVALID_TOKEN') {
      setExpired(true);
    } else {
      setError(resetError.message ?? 'Could not change your password. Please try again.');
    }
  }

  if (done) {
    return (
      <div className="space-y-4 text-center">
        <output className="block text-body text-muted-foreground">
          Your password is changed. You were signed out on every device.
        </output>
        <Button asChild className="w-full">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }

  if (expired) {
    return (
      <div className="space-y-4 text-center">
        <p className="text-body text-muted-foreground" role="alert">
          This link has expired or was already used.
        </p>
        <Button asChild className="w-full">
          <Link href="/forgot-password">Get a new link</Link>
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <Label htmlFor="reset-password">New password</Label>
      <Input
        id="reset-password"
        name="new-password"
        type="password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        aria-describedby="reset-password-hint"
        aria-invalid={error ? true : undefined}
      />
      <p id="reset-password-hint" className="text-small text-muted-foreground">
        At least {MIN_PASSWORD_LENGTH} characters.
      </p>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? 'Saving…' : 'Save new password'}
      </Button>
    </form>
  );
}
