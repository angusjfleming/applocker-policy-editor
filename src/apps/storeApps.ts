import { AppFileError, type Source } from './source';
import { ZipFile } from './zip';

export interface StoreApp {
  name: string;
  publisher: string;
  version: string;
}

/** Reads the identity of an app package, or of a bundle that holds one package per kind of PC. */
export async function readPackage(source: Source): Promise<{ app: StoreApp; isSigned: boolean }> {
  const zip = await ZipFile.open(source);
  const manifest = ['AppxManifest.xml', 'AppxMetadata/AppxBundleManifest.xml'].find((name) => zip.has(name));
  if (!manifest) {
    throw new AppFileError('This is not an app package, but its name says that it is.');
  }
  const xml = new DOMParser().parseFromString(await zip.readText(manifest), 'application/xml');
  const identity = Array.from(xml.documentElement.children).find((child) => child.localName === 'Identity');
  const [name, publisher, version] = ['Name', 'Publisher', 'Version'].map((key) => identity?.getAttribute(key));
  if (!name || !publisher || !version) {
    throw new AppFileError('This package does not name its app.');
  }
  return { app: { name, publisher, version }, isSigned: zip.has('AppxSignature.p7x') };
}

/** Copies the list of installed Store apps, ready to paste into the page. */
export const LIST_APPS_COMMAND =
  'Get-AppxPackage | Select-Object Name, Publisher, Version | ConvertTo-Json | Set-Clipboard';

/** Reads what LIST_APPS_COMMAND copied. */
export function parseStoreApps(text: string): StoreApp[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new AppFileError('This is not what the command copies. Run the command again, then paste immediately.');
  }
  // PowerShell leaves out the list when there is only one app.
  const apps = new Map<string, StoreApp>();
  for (const item of (Array.isArray(parsed) ? parsed : [parsed]) as (Record<string, unknown> | null)[]) {
    const { Name: name, Publisher: publisher, Version: version } = item ?? {};
    if (typeof name === 'string' && typeof publisher === 'string' && typeof version === 'string') {
      apps.set(JSON.stringify([name, publisher, version]), { name, publisher, version });
    }
  }
  if (apps.size === 0) {
    throw new AppFileError('There are no apps in this text. Run the command again, then paste immediately.');
  }
  return [...apps.values()].sort((a, b) => a.name.localeCompare(b.name));
}
