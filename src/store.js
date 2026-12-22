// Saved menus and settings, kept in this browser only (localStorage). No accounts, nothing sent anywhere.
// Pass any object with getItem/setItem (tests use a Map-backed fake).

const KEY = 'goldenmunch.v1';

const blank = () => ({ menus: [], current: null, settings: {} });

export function load(storage) {
  try {
    const data = JSON.parse(storage.getItem(KEY) || 'null');
    if (!data || !Array.isArray(data.menus)) return blank();
    return { ...blank(), ...data };
  } catch {
    return blank();
  }
}

export function save(storage, data) {
  storage.setItem(KEY, JSON.stringify(data));
}

const newId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Adds or replaces a menu (matched by id); returns the new data and the menu's id.
export function putMenu(data, menu, now = Date.now()) {
  const id = menu.id || newId();
  const saved = { ...menu, id, updated: now };
  const menus = data.menus.some((m) => m.id === id) ? data.menus.map((m) => (m.id === id ? saved : m)) : [saved, ...data.menus];
  return { data: { ...data, menus, current: id }, id };
}

export function removeMenu(data, id) {
  const menus = data.menus.filter((m) => m.id !== id);
  return { ...data, menus, current: data.current === id ? (menus[0]?.id ?? null) : data.current };
}
