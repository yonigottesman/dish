// Stale-while-revalidate cache for recipes, stored in localStorage.
// Keys are namespaced per user (username of the stored auth user) and versioned,
// so one account never sees another's data and format changes are safe.
import type { Recipe, RecipeMetadata } from '../services/api';

// Same key as utils/authStorage.ts (duplicated to avoid a circular import).
const AUTH_USER_KEY = 'dish_auth_user';
const VERSION = 'v1';
const ROOT = `dish_cache_${VERSION}`;

function currentUsername(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    const user = raw ? JSON.parse(raw) : null;
    return user && typeof user.username === 'string' && user.username ? user.username : null;
  } catch {
    return null;
  }
}

function prefix(username: string): string {
  return `${ROOT}:${encodeURIComponent(username)}:`;
}

function read<T>(suffix: string): T | null {
  const user = currentUsername();
  if (!user) return null;
  try {
    const raw = localStorage.getItem(prefix(user) + suffix);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(suffix: string, value: unknown): void {
  const user = currentUsername();
  if (!user) return;
  try {
    localStorage.setItem(prefix(user) + suffix, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage unavailable: caching is best-effort.
  }
}

function remove(suffix: string): void {
  const user = currentUsername();
  if (!user) return;
  try {
    localStorage.removeItem(prefix(user) + suffix);
  } catch {
    // ignore
  }
}

export function getCachedList(): RecipeMetadata[] | null {
  const v = read<RecipeMetadata[]>('list');
  return Array.isArray(v) ? v : null;
}

export function setCachedList(list: RecipeMetadata[]): void {
  write('list', list);
}

export function getCachedRecipe(id: string): Recipe | null {
  const v = read<Recipe>(`r:${id}`);
  return v && typeof v === 'object' && v.dish_id === id ? v : null;
}

export function hasCachedRecipe(id: string): boolean {
  return getCachedRecipe(id) !== null;
}

export function setCachedRecipe(recipe: Recipe): void {
  write(`r:${recipe.dish_id}`, recipe);
}

export function removeCachedRecipe(id: string): void {
  remove(`r:${id}`);
}

/** Drop the cached list so a stale list can't reappear (recipes stay cached). */
export function invalidateList(): void {
  remove('list');
}

/** Remove a recipe from the cached list and the recipe cache. */
export function removeRecipeEverywhere(id: string): void {
  removeCachedRecipe(id);
  const list = getCachedList();
  if (list) setCachedList(list.filter((r) => r.dish_id !== id));
}

/** Update a list entry from a full recipe, keeping date_added. */
export function patchListFromRecipe(recipe: Recipe): void {
  const list = getCachedList();
  if (!list) return;
  const existing = list.find((r) => r.dish_id === recipe.dish_id);
  const entry: RecipeMetadata = {
    dish_id: recipe.dish_id,
    title: recipe.title,
    description: recipe.description,
    emoji: recipe.emoji,
    date_added: existing?.date_added,
    status: recipe.status,
  };
  setCachedList(existing ? list.map((r) => (r.dish_id === entry.dish_id ? entry : r)) : [entry, ...list]);
}

/** Remove cached recipes that are no longer in the (fresh) list. */
export function pruneRecipes(validIds: Set<string>): void {
  const user = currentUsername();
  if (!user) return;
  try {
    const p = `${prefix(user)}r:`;
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(p) && !validIds.has(k.slice(p.length))) stale.push(k);
    }
    stale.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

/** Clear all cached data for the current user (call before the auth user is removed). */
export function clearUserCache(): void {
  const user = currentUsername();
  if (!user) return;
  try {
    const p = prefix(user);
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(p)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
