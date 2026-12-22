import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsIsland } from '@/app/(custom)/applications/applications-island';

let root: Root;

async function pageText(): Promise<string> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  root = createRoot(container);
  await act(async () => root.render(<ApplicationsIsland />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return container.textContent ?? '';
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

function answer(body: unknown, status: number) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body, { status })),
  );
}

describe('My Applications', () => {
  it('asks a signed-out visitor to sign in', async () => {
    answer({ error: 'Unauthorized' }, 401);
    expect(await pageText()).toContain('Sign in to view your applications');
  });

  it('says so when loading fails for another reason', async () => {
    answer({ error: 'Internal server error' }, 500);
    expect(await pageText()).toContain('Something went wrong');
  });
});
