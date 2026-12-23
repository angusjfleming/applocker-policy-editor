import { sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';

// The browser's own hashing needs the whole file in memory, which rules out large installers.
const ALGORITHMS = {
  '1.3.14.3.2.26': sha1,
  '2.16.840.1.101.3.4.2.1': sha256,
  '2.16.840.1.101.3.4.2.2': sha384,
  '2.16.840.1.101.3.4.2.3': sha512,
};

/** The digest a signature says its file has. */
export interface SignedDigest {
  /** The algorithm's object identifier. */
  algorithm: string;
  hex: string;
}

/** Works out a file's SHA-256 and, when it is signed, whether the file still matches its signature. */
export class FileDigest {
  private readonly own = sha256.create();
  private readonly signed: { update(bytes: Uint8Array): unknown; digest(): Uint8Array } | null;

  constructor(private readonly expected: SignedDigest | null) {
    const algorithm = ALGORITHMS[expected?.algorithm as keyof typeof ALGORITHMS];
    this.signed = algorithm && algorithm !== sha256 ? algorithm.create() : null;
  }

  update = (bytes: Uint8Array): void => {
    this.own.update(bytes);
    this.signed?.update(bytes);
  };

  finish(): { sha256: string; matchesSignature: boolean } {
    const hash = toHex(this.own.digest());
    const comparable = this.signed ? toHex(this.signed.digest()) : hash;
    return { sha256: hash, matchesSignature: comparable === this.expected?.hex };
  }
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
