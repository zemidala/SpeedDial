// A minimal IndexedDB wrapper. Works both on pages and in the service worker (same origin).

const DB_NAME = 'speeddial';
const DB_VERSION = 2;

export type StoreName =
  | 'icons' // Icons from sites: origin → {blob, size, fetchedAt}
  | 'thumbnails' // Bookmark thumbnails: bookmark id → {blob, source, updatedAt}
  | 'files'; // Other files, e.g. the background image

const STORES: StoreName[] = ['icons', 'thumbnails', 'files'];

let dbPromise: Promise<IDBDatabase> | null = null;
let onOutdated: (() => void) | null = null;

/**
 * What to do when an updated extension changes the database structure. An open connection to the old
 * version blocks the upgrade — a new tab would wait forever. The connection is always closed;
 * the page is also reloaded because its code expects the old structure
 */
export function onDatabaseOutdated(callback: () => void): void {
  onOutdated = callback;
}

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
        onOutdated?.();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => console.warn('IndexedDB upgrade is waiting for other tabs to close the database');
  });
  return dbPromise;
}

async function run<T>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = action(transaction.objectStore(storeName));
    // A write is complete only when the transaction commits: a successful request can still be lost
    // if the page is closed or reloaded before the commit
    transaction.oncomplete = () => resolve((request.error ? undefined : request.result) as T);
    transaction.onerror = () => reject(transaction.error ?? request.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function idbGet<T>(storeName: StoreName, key: string): Promise<T | undefined> {
  return run(storeName, 'readonly', (store) => store.get(key));
}

interface PendingGet {
  key: string;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

const pendingGets = new Map<StoreName, PendingGet[]>();

async function readTogether(storeName: StoreName): Promise<void> {
  const gets = pendingGets.get(storeName) ?? [];
  pendingGets.delete(storeName);
  try {
    const store = (await openDb()).transaction(storeName, 'readonly').objectStore(storeName);
    for (const {key, resolve, reject} of gets) {
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = (event) => {
        event.preventDefault();
        reject(request.error);
      };
    }
  } catch (error) {
    for (const {reject} of gets) reject(error);
  }
}

export function idbGetTogether<T>(storeName: StoreName, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const get: PendingGet = {key, resolve: resolve as (value: unknown) => void, reject};
    const waiting = pendingGets.get(storeName);
    if (waiting) {
      waiting.push(get);
      return;
    }
    pendingGets.set(storeName, [get]);
    queueMicrotask(() => void readTogether(storeName));
  });
}

export function idbSet(storeName: StoreName, key: string, value: unknown): Promise<void> {
  return run(storeName, 'readwrite', (store) => store.put(value, key));
}

export function idbDelete(storeName: StoreName, key: string): Promise<void> {
  return run(storeName, 'readwrite', (store) => store.delete(key));
}

export async function idbUpdate<T>(
  storeName: StoreName,
  key: string,
  change: (value: T | undefined) => T | null | undefined,
  replaceUnreadable = false,
): Promise<boolean> {
  let written = false;
  await run(storeName, 'readwrite', (store) => {
    const request = store.get(key);
    const apply = (value: T | undefined) => {
      const next = change(value);
      if (next === undefined) return;
      written = true;
      if (next === null) store.delete(key);
      else store.put(next, key);
    };
    request.onsuccess = () => apply(request.result as T | undefined);
    request.onerror = (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (replaceUnreadable) apply(undefined);
    };
    return request;
  });
  return written;
}

export function idbUpdateAll<T>(storeName: StoreName, change: (value: T) => T): Promise<unknown> {
  return run(storeName, 'readwrite', (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      cursor.update(change(cursor.value as T));
      cursor.continue();
    };
    return request;
  });
}

export function idbClear(storeName: StoreName): Promise<void> {
  return run(storeName, 'readwrite', (store) => store.clear());
}

export function idbKeys(storeName: StoreName): Promise<string[]> {
  return run(storeName, 'readonly', (store) => store.getAllKeys());
}
