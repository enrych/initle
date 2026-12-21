/** In-app links. The route patterns themselves are declared in App.tsx. */
export function roomPath(code: string, inviteId?: string | null): string {
  return inviteId ? `/r/${code}?invite=${inviteId}` : `/r/${code}`;
}

export function stagePath(code: string): string {
  return `/stage/${code}`;
}
