import { DerNode } from './der';
import { type SignedDigest, toHex } from './digest';
import { AppFileError, upperCase } from './source';

export interface Signature {
  /** The signer, written the way AppLocker writes it, such as O=CONTOSO, L=LONDON, C=GB. */
  publisher: string;
  digest: SignedDigest;
}

/** The parts of a certificate's subject that AppLocker uses, in its order. */
const PARTS: [string, string][] = [
  ['O', '2.5.4.10'],
  ['L', '2.5.4.7'],
  ['S', '2.5.4.8'],
  ['C', '2.5.4.6'],
];
const COMMON_NAME = '2.5.4.3';

/** Reads an Authenticode signature. It does not check whether anyone should trust the signer. */
export function readSignature(pkcs7: Uint8Array): Signature {
  try {
    const signedData = DerNode.parse(pkcs7).child(1).child(0);
    const [, , contentInfo, ...rest] = signedData.children;
    const digestInfo = contentInfo!.child(1).child(0).child(1);
    const certificates = rest.find((node) => node.tag === 0xa0)?.children ?? [];
    const signer = rest.find((node) => node.tag === 0x31)!.child(0).child(1);

    const certificate = certificates
      .map((c) => c.child(0).children.filter((field) => field.tag !== 0xa0))
      .find(([serial, , issuer]) => issuer!.equals(signer.child(0)) && serial!.equals(signer.child(1)));

    return {
      publisher: publisherName(certificate![4]!),
      digest: { algorithm: digestInfo.child(0).child(0).oid, hex: toHex(digestInfo.child(1).content) },
    };
  } catch {
    throw new AppFileError("This file has a signature that this app can't read.");
  }
}

function publisherName(subject: DerNode): string {
  const values = new Map<string, string>();
  for (const part of subject.children.flatMap((set) => set.children)) {
    values.set(part.child(0).oid, part.child(1).text);
  }
  const parts = values.has('2.5.4.10') ? PARTS : ([['CN', COMMON_NAME], ...PARTS] as typeof PARTS);
  return upperCase(
    parts
      .filter(([, oid]) => values.has(oid))
      .map(([label, oid]) => `${label}=${values.get(oid)!}`)
      .join(', '),
  );
}
