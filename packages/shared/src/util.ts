/** Small helpers used by both the server and the browser. */

/** The message of a thrown value, whatever was thrown. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** File-name-safe slug of a map name ("Web App (prod)" → "web-app-prod"); "map" when nothing is left. */
export function fileSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'map'
  );
}

/**
 * Returns a function that maps each old id to a new one, the same new id for
 * the same old id. Used when copying elements (import, duplicate, paste) so
 * that references (parentId, source, target) follow their elements.
 */
export function createIdRemapper(newId: () => string): (oldId: string) => string {
  const ids = new Map<string, string>();
  return (oldId) => {
    let id = ids.get(oldId);
    if (!id) {
      id = newId();
      ids.set(oldId, id);
    }
    return id;
  };
}

/** Groups before all other nodes (React Flow needs parents before their children). Keeps the order otherwise. */
export function groupsFirst<T extends { kind: string }>(nodes: readonly T[]): T[] {
  return [...nodes.filter((n) => n.kind === 'group'), ...nodes.filter((n) => n.kind !== 'group')];
}
