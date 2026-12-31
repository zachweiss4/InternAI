import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchIsland } from '@/app/(custom)/search/search-island';

let address = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(address),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/search',
}));

let root: Root;
let container: HTMLElement;
let searches: URLSearchParams[] = [];

/** Open the search page through a link, as alert emails do. */
async function open(link: string) {
  address = link;
  searches = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // The simulated browser has neither of these.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('/api/search?')) searches.push(new URLSearchParams(url.split('?')[1]));
      return Response.json({ paywallReason: 'unauthenticated' }, { status: 402 });
    }),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<SearchIsland />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const menus = () => [...container.querySelectorAll('[role=combobox]')].map((el) => el.textContent);

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('a link to a search', () => {
  it('shows its place and season in the menus and keeps them for the next search', async () => {
    await open('q=data+analytics&location=New+York&season=summer');
    expect(menus()).toEqual(['Any role', 'New York', 'Summer', 'Most relevant']);

    await act(async () => container.querySelector('form')?.requestSubmit());
    expect(searches.map((search) => search.get('location'))).toEqual(['New York', 'New York']);
    expect(searches.map((search) => search.get('season'))).toEqual(['summer', 'summer']);
  });

  it('shows a place that the menu does not list', async () => {
    await open('q=data+analytics&location=Miami%2C+FL');
    expect(menus()[1]).toBe('Miami, FL');

    await act(async () => container.querySelector('form')?.requestSubmit());
    expect(searches.map((search) => search.get('location'))).toEqual(['Miami, FL', 'Miami, FL']);
  });
});
