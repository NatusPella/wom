// Dev flags parsed from a URL search string (e.g. ?dev&noworker&perf). Pure:
// the caller passes the search string, so this is testable without a DOM.
// The known flags live in FLAGS; unknown flags are still readable via getFlag.

export const FLAGS = ['dev', 'noworker', 'perf', 'touch', 'weer'] as const;
export type DevFlag = (typeof FLAGS)[number];

export function hasFlag(name: string, search: string): boolean {
  return new URLSearchParams(search).has(name);
}

export function getFlag(name: string, search: string): string | null {
  return new URLSearchParams(search).get(name);
}
