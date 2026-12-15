/** Installs an RFC-4122 v4 crypto.randomUUID fallback for non-HTTPS Tailscale/LAN dev origins. */
export function installCryptoRandomUuidPolyfill(target: Crypto | undefined = globalThis.crypto): void {
  if (!target || typeof target.randomUUID === 'function' || typeof target.getRandomValues !== 'function') return;
  const randomUUID = (): `${string}-${string}-${string}-${string}-${string}` => {
    const bytes = new Uint8Array(16);
    target.getRandomValues(bytes);
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
  Object.defineProperty(target, 'randomUUID', { value: randomUUID, configurable: true });
}
