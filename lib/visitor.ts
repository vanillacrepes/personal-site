const NAME_KEY = "ephemera:name";
const MAX_NAME_LENGTH = 24;

/** Returns the visitor's name if they've already introduced themselves this session. */
export function readName(): string {
  try {
    const raw = sessionStorage.getItem(NAME_KEY)?.trim().replace(/\s+/g, " ");
    if (!raw) return "";
    return raw.slice(0, MAX_NAME_LENGTH);
  } catch {
    // storage can be unavailable (private mode)
    return "";
  }
}

export function saveName(name: string) {
  try {
    sessionStorage.setItem(NAME_KEY, name);
  } catch {
    // storage can be unavailable (private mode); the sequence still works
  }
}

/** Forgets the visitor so the intro runs again on the next refresh. */
export function clearName() {
  try {
    sessionStorage.removeItem(NAME_KEY);
  } catch {
    // storage can be unavailable (private mode)
  }
}

export { MAX_NAME_LENGTH };
