// @:framework-owned — DO NOT EDIT. Code installed by /template-next@0.3.0. No drift check runs in this repository.
//
// shadcn standard cn() helper. Every shadcn primitive imports this.

import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
