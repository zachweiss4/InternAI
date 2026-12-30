// @:user-owned - global navigation rendered from src/lib/nav.ts.

'use client';

import { ArrowUpRight, ChevronDown, Menu, Orbit, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as React from 'react';
import { AuthNav } from '@/components/custom/auth-nav';
import { ThemeToggle } from '@/components/custom/theme-toggle';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useSession } from '@/lib/auth-client';
import { siteName } from '@/lib/brand';
import { type NavGroup, type NavItem, navItems } from '@/lib/nav';
import { cn } from '@/lib/utils';

function useIsAuthenticated(): boolean {
  const { data } = useSession();
  return Boolean(data?.session);
}

function visibleItems(group: NavGroup, isAuthenticated: boolean): NavItem[] {
  return navItems
    .filter((item) => item.group === group && (!item.requiresAuth || isAuthenticated))
    .sort(
      (a, b) =>
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        a.label.localeCompare(b.label),
    );
}

// Inline top-bar slots (a slot = one link OR one `menu` dropdown), capped so the
// bar can't grow wide. Kept here (not a sibling module) so a template upgrade
// re-stamps the whole nav as one user-owned file rather than seeding an orphan.
const MAX_PRIMARY_SLOTS = 5;

type NavSlot =
  | { readonly type: 'link'; readonly item: NavItem }
  | { readonly type: 'menu'; readonly label: string; readonly items: readonly NavItem[] };

const itemOrder = (i: NavItem) => i.order ?? Number.MAX_SAFE_INTEGER;
const slotOrder = (s: NavSlot) =>
  s.type === 'link' ? itemOrder(s.item) : Math.min(...s.items.map(itemOrder));
const slotLabel = (s: NavSlot) => (s.type === 'link' ? s.item.label : s.label);

// Items sharing a `menu` collapse into one dropdown (at their earliest position);
// the rest stay links. Sorts by `order` then label.
function buildPrimarySlots(items: readonly NavItem[]): NavSlot[] {
  const links: NavSlot[] = [];
  const menus = new Map<string, NavItem[]>();
  for (const item of items) {
    if (item.menu) {
      const bucket = menus.get(item.menu);
      if (bucket) bucket.push(item);
      else menus.set(item.menu, [item]);
    } else {
      links.push({ type: 'link', item });
    }
  }
  const menuSlots: NavSlot[] = [...menus].map(([label, its]) => ({
    type: 'menu',
    label,
    items: [...its].sort((a, b) => itemOrder(a) - itemOrder(b) || a.label.localeCompare(b.label)),
  }));
  return [...links, ...menuSlots].sort(
    (a, b) => slotOrder(a) - slotOrder(b) || slotLabel(a).localeCompare(slotLabel(b)),
  );
}

// At most MAX_PRIMARY_SLOTS triggers render; the rest collapse into "More".
function splitPrimarySlots(slots: NavSlot[]): { inline: NavSlot[]; overflow: NavSlot[] } {
  if (slots.length <= MAX_PRIMARY_SLOTS) return { inline: slots, overflow: [] };
  return {
    inline: slots.slice(0, MAX_PRIMARY_SLOTS - 1),
    overflow: slots.slice(MAX_PRIMARY_SLOTS - 1),
  };
}

export function SiteNav() {
  const isAuthenticated = useIsAuthenticated();
  // The brand links home, so drop a redundant '/' item from the rendered links.
  const primary = visibleItems('primary', isAuthenticated).filter((item) => item.href !== '/');

  // Top-bar slots (links + `menu` dropdowns); `inline` renders, `overflow` becomes "More".
  const slots = buildPrimarySlots(primary);
  const { inline, overflow } = splitPrimarySlots(slots);
  const collapsedCount = primary.length;

  // Controlled so a drawer link both navigates AND dismisses the overlay; without
  // this the Sheet stays open over the new route after client-side navigation.
  const [open, setOpen] = React.useState(false);

  const pathname = usePathname();
  // Exact match for the root; segment-boundary match for everything else so
  // '/blog' highlights on '/blog/post' but '/' never matches every route.
  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
  const isSlotActive = (slot: NavSlot) =>
    slot.type === 'link' ? isActive(slot.item.href) : slot.items.some((i) => isActive(i.href));

  const navButtonClass =
    'h-9 rounded-[9px] px-3.5 text-[var(--editorial-muted)] shadow-none hover:bg-[var(--editorial-sage)] hover:text-[var(--editorial-ink)]';
  const activeNavButtonClass =
    'bg-[var(--editorial-ink)] text-[var(--editorial-paper)] hover:bg-[var(--editorial-moss-deep)] hover:text-[var(--editorial-paper)]';

  return (
    <header className="internai-site-nav sticky top-0 z-40 w-full border-b border-[var(--editorial-line)] bg-[var(--editorial-paper)]/90 backdrop-blur-xl supports-[backdrop-filter]:bg-[var(--editorial-paper)]/78">
      <nav
        aria-label="Primary"
        className="mx-auto flex h-[4.5rem] max-w-[82rem] items-center gap-2 px-gutter"
      >
        <Link
          href="/"
          aria-label={`${siteName} home`}
          className="mr-5 inline-flex shrink-0 items-center gap-2.5 text-[1.2rem] font-extrabold tracking-[-0.04em] text-[var(--editorial-ink)]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--editorial-ink)] text-[var(--editorial-paper)] shadow-[0_8px_22px_rgb(31_43_34_/_0.14)]">
            <Orbit aria-hidden="true" className="h-[1.1rem] w-[1.1rem]" />
          </span>
          <span>
            Intern<span className="text-[var(--editorial-coral)]">AI</span>
          </span>
        </Link>

        {/* Desktop (md+): inline slots with direct links and `menu` dropdowns */}
        <div className="hidden items-center gap-1 md:flex">
          {inline.map((slot) =>
            slot.type === 'link' ? (
              <Button
                key={slot.item.href}
                asChild
                variant="ghost"
                size="sm"
                className={cn(navButtonClass, isActive(slot.item.href) && activeNavButtonClass)}
              >
                <Link
                  href={slot.item.href}
                  aria-current={isActive(slot.item.href) ? 'page' : undefined}
                >
                  {slot.item.label}
                </Link>
              </Button>
            ) : (
              <DropdownMenu key={`menu:${slot.label}`}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(navButtonClass, isSlotActive(slot) && activeNavButtonClass)}
                  >
                    {slot.label}
                    <ChevronDown className="ml-1 size-4 opacity-60" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {slot.items.map((item) => (
                    <DropdownMenuItem key={item.href} asChild>
                      <Link
                        href={item.href}
                        aria-current={isActive(item.href) ? 'page' : undefined}
                      >
                        {item.label}
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ),
          )}

          {/* Overflow: everything past the cap collapses here so the bar can't grow wide */}
          {overflow.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(
                    navButtonClass,
                    overflow.some(isSlotActive) && activeNavButtonClass,
                  )}
                >
                  More
                  <ChevronDown className="ml-1 size-4 opacity-60" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {overflow.map((slot, index) => {
                  // Separate a menu group from its neighbours, but not plain links.
                  const fenced =
                    index > 0 && (slot.type === 'menu' || overflow[index - 1]?.type === 'menu');
                  return (
                    <React.Fragment
                      key={slot.type === 'link' ? slot.item.href : `menu:${slot.label}`}
                    >
                      {fenced && <DropdownMenuSeparator />}
                      {slot.type === 'link' ? (
                        <DropdownMenuItem asChild>
                          <Link
                            href={slot.item.href}
                            aria-current={isActive(slot.item.href) ? 'page' : undefined}
                          >
                            {slot.item.label}
                          </Link>
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>{slot.label}</DropdownMenuLabel>
                          {slot.items.map((item) => (
                            <DropdownMenuItem key={item.href} asChild>
                              <Link
                                href={item.href}
                                aria-current={isActive(item.href) ? 'page' : undefined}
                              >
                                {item.label}
                              </Link>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuGroup>
                      )}
                    </React.Fragment>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* Right cluster: ml-auto pushes it right at every breakpoint */}
        <div className="ml-auto flex items-center gap-1">
          {/* Desktop auth buttons, reactive via AuthNav */}
          <div className="hidden md:flex">
            <AuthNav />
          </div>

          <Button
            asChild
            size="sm"
            className="ml-1 hidden h-9 rounded-[9px] bg-[var(--editorial-ink)] px-4 text-[var(--editorial-paper)] shadow-none hover:bg-[var(--editorial-moss-deep)] lg:inline-flex"
          >
            <Link href="/search">
              <Search aria-hidden="true" />
              Find internships
            </Link>
          </Button>

          {/* Always visible */}
          <ThemeToggle className="ml-1 rounded-[9px] text-[var(--editorial-ink)] hover:bg-[var(--editorial-sage)] hover:text-[var(--editorial-ink)]" />

          {/* Mobile (below md): burger and drawer when there is something to collapse */}
          {collapsedCount > 0 && (
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-[9px] text-[var(--editorial-ink)] hover:bg-[var(--editorial-sage)] md:hidden"
                >
                  <Menu />
                  <span className="sr-only">Open menu</span>
                </Button>
              </SheetTrigger>
              <SheetContent
                side="right"
                aria-describedby={undefined}
                className="flex flex-col border-[var(--editorial-line)] bg-[var(--editorial-paper)]"
              >
                <SheetHeader>
                  <SheetTitle className="text-left font-body text-[var(--editorial-ink)]">
                    InternAI
                  </SheetTitle>
                </SheetHeader>
                <nav aria-label="Mobile" className="mt-6 flex flex-col gap-1 overflow-y-auto">
                  {/* All slots, no overflow; a `menu` slot becomes a labeled section. */}
                  {slots.map((slot) =>
                    slot.type === 'link' ? (
                      <Button
                        key={slot.item.href}
                        asChild
                        variant="ghost"
                        className={cn(
                          'w-full justify-start rounded-full text-[var(--editorial-ink)] hover:bg-[var(--editorial-sage)]',
                          isActive(slot.item.href) && activeNavButtonClass,
                        )}
                      >
                        <Link
                          href={slot.item.href}
                          aria-current={isActive(slot.item.href) ? 'page' : undefined}
                          onClick={() => setOpen(false)}
                        >
                          {slot.item.label}
                        </Link>
                      </Button>
                    ) : (
                      <div key={`menu:${slot.label}`} className="flex flex-col gap-1">
                        <p className="px-3 pt-2 text-xs font-medium text-muted-foreground">
                          {slot.label}
                        </p>
                        {slot.items.map((item) => (
                          <Button
                            key={item.href}
                            asChild
                            variant="ghost"
                            className={cn(
                              'w-full justify-start rounded-full pl-6 text-[var(--editorial-ink)] hover:bg-[var(--editorial-sage)]',
                              isActive(item.href) && activeNavButtonClass,
                            )}
                          >
                            <Link
                              href={item.href}
                              aria-current={isActive(item.href) ? 'page' : undefined}
                              onClick={() => setOpen(false)}
                            >
                              {item.label}
                            </Link>
                          </Button>
                        ))}
                      </div>
                    ),
                  )}
                  <div className="mt-2 border-t border-[var(--editorial-line)] pt-4">
                    <AuthNav />
                  </div>
                </nav>
              </SheetContent>
            </Sheet>
          )}
        </div>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  const isAuthenticated = useIsAuthenticated();
  const footer = visibleItems('footer', isAuthenticated);
  if (footer.length === 0) return null;

  return (
    <footer className="internai-site-footer border-t border-[var(--editorial-line)] bg-[var(--editorial-ink)] text-[var(--editorial-paper)]">
      <div className="mx-auto grid max-w-[82rem] gap-10 px-gutter py-10 sm:py-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div>
          <Link
            href="/"
            aria-label={`${siteName} home`}
            className="internai-footer-brand inline-flex items-center gap-2.5 text-xl font-extrabold tracking-[-0.04em]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--editorial-coral)] text-[#30231f]">
              <Orbit aria-hidden="true" className="h-[1.1rem] w-[1.1rem]" />
            </span>
            InternAI
          </Link>
          <p className="internai-footer-copy mt-4 max-w-md text-sm leading-7 text-white/85">
            Find better internships, understand the match, and keep every application moving in one
            focused workspace.
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
          {footer.map((item) => (
            <Button
              key={item.href}
              asChild
              variant="ghost"
              size="sm"
              className="internai-footer-link rounded-[8px] border border-white/15 bg-white/5 text-white hover:bg-white/15 hover:text-white"
            >
              <Link href={item.href}>{item.label}</Link>
            </Button>
          ))}
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="internai-footer-search rounded-[8px] border border-white/20 bg-white/10 text-[var(--editorial-coral-soft)] hover:bg-white/20 hover:text-white"
          >
            <Link href="/search">
              Search now
              <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </nav>
      </div>
      <div className="internai-footer-meta-shell border-t border-white/20">
        <div className="internai-footer-meta mx-auto flex max-w-[82rem] flex-col gap-2 px-gutter py-5 text-xs text-white/75 sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} InternAI. Built for ambitious students.</p>
          <p>Real sources. Clear fit. Better follow-through.</p>
        </div>
      </div>
    </footer>
  );
}
