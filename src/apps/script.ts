import { readSignature, type Signature } from './signature';
import type { Source } from './source';

/** How each kind of script marks the lines of its signature. */
const MARKERS = [
  { start: '# SIG # Begin signature block', end: '# SIG # End signature block', prefix: '# ' },
  { start: "'' SIG '' Begin signature block", end: "'' SIG '' End signature block", prefix: "'' SIG '' " },
  { start: '// SIG // Begin signature block', end: '// SIG // End signature block', prefix: '// SIG // ' },
];

const LARGEST = 32 * 1024 * 1024;

/** Finds the signature at the end of a script. Batch files can't have one. */
export async function readScriptSignature(source: Source): Promise<Signature | null> {
  if (/\.(bat|cmd)$/i.test(source.name) || source.size > LARGEST) {
    return null;
  }
  const bytes = await source.read(0, source.size);
  const isWide = bytes[0] === 0xff && bytes[1] === 0xfe;
  const text = new TextDecoder(isWide ? 'utf-16le' : 'windows-1252').decode(bytes);

  for (const { start, end, prefix } of MARKERS) {
    const from = text.lastIndexOf(start);
    const to = text.indexOf(end, from);
    if (from >= 0 && to >= 0) {
      const base64 = text
        .slice(from + start.length, to)
        .split(/\r?\n/)
        .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : ''))
        .join('');
      return readSignature(fromBase64(base64));
    }
  }
  return null;
}

function fromBase64(text: string): Uint8Array {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    // readSignature explains anything that isn't a signature.
    return new Uint8Array();
  }
}
