// Versioned save storage with forward migrations.
// Pure: no DOM, no clock, no randomness. The caller supplies the storage.

export interface Storage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

// A migration upgrades data from version `v` to version `v + 1`.
export type Migration = (data: unknown) => unknown;

// On-disk shape: { "version": number, "data": unknown }
interface SaveEnvelope {
  version: number;
  data: unknown;
}

export class SaveStore {
  storage: Storage;
  key: string;
  currentVersion: number;
  migrations: Record<number, Migration>;

  constructor(storage: Storage, key: string, currentVersion: number, migrations?: Record<number, Migration>) {
    if (!Number.isInteger(currentVersion) || currentVersion < 0) {
      throw new RangeError('SaveStore: currentVersion must be a non-negative integer');
    }
    this.storage = storage;
    this.key = key;
    this.currentVersion = currentVersion;
    this.migrations = migrations ?? {};
  }

  save(data: unknown): void {
    // Normalise undefined to null so the envelope always carries a data key
    // (JSON.stringify would otherwise omit it and load() would reject the save).
    const envelope: SaveEnvelope = { version: this.currentVersion, data: data === undefined ? null : data };
    this.storage.set(this.key, JSON.stringify(envelope));
  }

  load(): unknown | null {
    const raw = this.storage.get(this.key);
    if (raw === null) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }

    if (!isEnvelope(parsed)) {
      return null;
    }

    // Downgrades are not supported: an older build cannot read a newer save.
    if (parsed.version > this.currentVersion) {
      return null;
    }

    let data = parsed.data;
    for (let version = parsed.version; version < this.currentVersion; version++) {
      const migrate = this.migrations[version];
      // A missing step means the chain is broken; refuse the save instead of
      // silently returning data of an unknown shape.
      if (!migrate) {
        return null;
      }
      data = migrate(data);
    }

    return data;
  }

  clear(): void {
    this.storage.remove(this.key);
  }
}

function isEnvelope(value: unknown): value is SaveEnvelope {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const version = (value as { version?: unknown }).version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    return false;
  }
  return 'data' in value;
}
