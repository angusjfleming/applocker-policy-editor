import type { FileHash } from '../policy/conditions';
import { isValidVersion } from '../policy/coverage';
import { FileDigest } from './digest';
import { readInstaller } from './msi';
import { readProgram } from './pe';
import { readScriptSignature } from './script';
import type { Signature } from './signature';
import { AppFileError, fileSource, readRange, type Source, upperCase } from './source';
import { readPackage, type StoreApp } from './storeApps';

export type FileType = 'Exe' | 'Dll' | 'Msi' | 'Script' | 'Appx';

/** What a publisher rule can match. Missing parts are null, because the file doesn't have them. */
export interface PublisherDetails {
  publisher: string;
  product: string | null;
  binary: string | null;
  version: string | null;
}

/** Everything the app needs to know about a file or Store app to make a rule for it. */
export interface AppFile {
  name: string;
  type: FileType;
  publisher: PublisherDetails | null;
  /** Why a publisher rule isn't possible. */
  noPublisherReason: string | null;
  /** Null for Store apps, which AppLocker only matches by publisher. */
  hash: FileHash | null;
}

/**
 * The files each rule type covers:
 * https://learn.microsoft.com/en-us/windows/security/application-security/application-control/app-control-for-business/applocker/working-with-applocker-rules#rule-collections
 */
const EXTENSIONS: Record<string, FileType> = {
  exe: 'Exe',
  com: 'Exe',
  dll: 'Dll',
  ocx: 'Dll',
  msi: 'Msi',
  msp: 'Msi',
  mst: 'Msi',
  ps1: 'Script',
  bat: 'Script',
  cmd: 'Script',
  vbs: 'Script',
  js: 'Script',
  appx: 'Appx',
  msix: 'Appx',
  appxbundle: 'Appx',
  msixbundle: 'Appx',
};

/** The rule type for a file or path, going by its extension. Null if AppLocker doesn't check that kind of file. */
export function typeForName(name: string): FileType | null {
  const extension = /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  return Object.hasOwn(EXTENSIONS, extension) ? EXTENSIONS[extension]! : null;
}

export async function readAppFile(file: File): Promise<AppFile> {
  const source = fileSource(file);
  const type = typeForName(file.name);
  switch (type) {
    case 'Exe':
    case 'Dll': {
      const { sha256, signature, matchesSignature, version } = await readProgram(source);
      return describe(source, type, sha256, signature, matchesSignature, {
        product: version.product,
        binary: version.originalName,
        version: version.fileVersion,
      });
    }
    case 'Msi': {
      const { sha256, signature, matchesSignature, product, productCode, version } = await readInstaller(source);
      return describe(source, type, sha256, signature, matchesSignature, { product, binary: productCode, version });
    }
    case 'Script': {
      const digest = new FileDigest(null);
      await readRange(source, 0, source.size, digest.update);
      const nothingMore = { product: null, binary: null, version: null };
      // Checking a script against its signature depends on how PowerShell reads its text, so that is left to Windows.
      return describe(source, type, digest.finish().sha256, await readScriptSignature(source), true, nothingMore);
    }
    case 'Appx': {
      const { app, isSigned } = await readPackage(source);
      return isSigned
        ? { ...fromStoreApp(app), name: file.name }
        : {
            name: file.name,
            type,
            publisher: null,
            noPublisherReason: "This package isn't signed, and AppLocker only matches Store apps by their publisher.",
            hash: null,
          };
    }
    case null:
      throw new AppFileError("AppLocker doesn't check this kind of file.");
  }
}

/** AppLocker keeps a package's publisher exactly as written, unlike the publisher of an ordinary file. */
export function fromStoreApp(app: StoreApp): AppFile {
  return {
    name: app.name,
    type: 'Appx',
    publisher: { publisher: app.publisher, product: app.name, binary: null, version: known(app.version) },
    noPublisherReason: null,
    hash: null,
  };
}

function describe(
  source: Source,
  type: FileType,
  sha256: string,
  signature: Signature | null,
  matchesSignature: boolean,
  details: Omit<PublisherDetails, 'publisher'>,
): AppFile {
  let noPublisherReason: string | null = null;
  if (!signature) {
    noPublisherReason = "This file doesn't contain a signature. Windows keeps the signatures of its own files elsewhere.";
  } else if (!signature.publisher) {
    noPublisherReason = "This file's signature doesn't name a publisher.";
  } else if (!matchesSignature) {
    noPublisherReason = 'This file was changed after it was signed, so Windows will not accept its signature.';
  }
  // A lone * would match everything, so a file that calls itself that can't use the detail.
  const upper = (text: string | null) => (text && text.trim() !== '*' ? upperCase(text) : null);
  return {
    name: source.name,
    type,
    publisher: noPublisherReason
      ? null
      : {
          publisher: signature!.publisher,
          product: upper(details.product),
          binary: upper(details.binary),
          version: known(details.version),
        },
    noPublisherReason,
    hash: {
      type: 'SHA256',
      data: `0x${upperCase(sha256)}`,
      fileName: source.name,
      fileLength: String(source.size),
    },
  };
}

function known(version: string | null): string | null {
  return version && version !== '0.0.0.0' && isValidVersion(version) ? version : null;
}
