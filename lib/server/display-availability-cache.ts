const TTL_MS = 15_000;
const MAX_ENTRIES = 128;
type Entry = { expires: number; result: Promise<boolean> };
const databases = new WeakMap<object, Map<string, Entry>>();

/** A brief, bounded cache for catalog cards only. Never use for purchase authorization. */
export async function displayAvailability(database: object, key: string, check: () => Promise<boolean>, now = Date.now): Promise<boolean> {
  let entries = databases.get(database);
  if (!entries) { entries = new Map(); databases.set(database, entries); }
  for (const [id, entry] of entries) if (entry.expires <= now()) entries.delete(id);
  const hit = entries.get(key);
  if (hit) return hit.result;

  const entry: Entry = { expires: Infinity, result: Promise.resolve().then(check) };
  entries.set(key, entry);
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  try {
    const available = await entry.result;
    if (available) entry.expires = now() + TTL_MS;
    else if (entries.get(key) === entry) entries.delete(key);
    return available;
  } catch (error) {
    if (entries.get(key) === entry) entries.delete(key);
    throw error;
  }
}
