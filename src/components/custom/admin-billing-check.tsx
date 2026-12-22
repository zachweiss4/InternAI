'use client';

import { ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { BillingIssue } from '@/lib/billing/audit';

const REASONS: Record<BillingIssue['reason'], string> = {
  cancelled_here: 'Cancelled in InternAI, still charged by Stripe',
  second_subscription: 'Second subscription for the same person',
  no_access: 'Charged, but has no plan in InternAI',
  no_account: 'No InternAI account with this email',
};

export function AdminBillingCheck() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ checked: number; issues: BillingIssue[] } | null>(null);

  async function check() {
    setChecking(true);
    try {
      const res = await fetch('/api/admin/billing-check');
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Billing check failed');
      setResult(body);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Billing check failed');
    } finally {
      setChecking(false);
    }
  }

  return (
    <Card className="border-border/70">
      <CardHeader>
        <div className="flex items-center gap-2">
          <ReceiptText className="size-5 text-brand-600" aria-hidden />
          <CardTitle>Billing check</CardTitle>
        </div>
        <CardDescription>
          Finds people Stripe will charge again although they cancelled here or have no plan. It
          only reads; cancel or refund them in Stripe.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button type="button" variant="outline" onClick={check} disabled={checking}>
          {checking ? 'Checking…' : 'Check Stripe'}
        </Button>
        {result && (
          <div className="space-y-3 text-sm" aria-live="polite">
            <p className="text-muted-foreground">
              {result.checked} renewing {result.checked === 1 ? 'subscription' : 'subscriptions'}{' '}
              checked, {result.issues.length} to look at.
            </p>
            {result.issues.map((issue) => (
              <div
                key={issue.subscriptionId}
                className="rounded-lg border border-border/70 px-4 py-3"
              >
                <p className="font-medium">{issue.email || 'No email'}</p>
                <p className="text-muted-foreground">
                  {REASONS[issue.reason]}. {issue.plan} plan, next charge{' '}
                  {new Date(issue.nextCharge).toLocaleDateString('en-US')}.{' '}
                  <a
                    href={issue.dashboardUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    Open in Stripe
                  </a>
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
