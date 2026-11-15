export async function collectPages(
  request: (path: string, init?: RequestInit) => Promise<unknown>,
  path: string,
  init: RequestInit = {},
): Promise<unknown[]> {
  const items: unknown[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const page: unknown = await request(
      cursor === null ? path : `${path}${sep}cursor=${encodeURIComponent(cursor)}`,
      init,
    );
    if (!page || typeof page !== "object" || !("items" in page) ||
        !Array.isArray(page.items) || !("next_cursor" in page) ||
        (page.next_cursor !== null && (typeof page.next_cursor !== "string" || !page.next_cursor))) {
      throw new Error("INVALID_RESPONSE");
    }
    items.push(...page.items);
    cursor = page.next_cursor as string | null;
    if (cursor !== null) {
      if (seen.has(cursor)) throw new Error("INVALID_RESPONSE");
      seen.add(cursor);
    }
  } while (cursor !== null);
  return items;
}
