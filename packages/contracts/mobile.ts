// Standard compact JWE. The invitation key stays in the QR fragment, never in an HTTP URL.
import { CompactEncrypt, compactDecrypt } from "jose";
const encoder = new TextEncoder(),
  decoder = new TextDecoder();
export async function seal(key: Uint8Array, payload: unknown) {
  return new CompactEncrypt(encoder.encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(key);
}
export async function unseal(key: Uint8Array, data: string) {
  const { plaintext } = await compactDecrypt(data, key, {
    keyManagementAlgorithms: ["dir"],
    contentEncryptionAlgorithms: ["A256GCM"],
  });
  return JSON.parse(decoder.decode(plaintext));
}
