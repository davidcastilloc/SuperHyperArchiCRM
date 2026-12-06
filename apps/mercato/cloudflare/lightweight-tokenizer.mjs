export function encode(text) {
  if (!text) return []
  const estimated = Math.max(1, Math.ceil(Buffer.byteLength(String(text), 'utf8') / 4))
  return { length: estimated }
}
export default { encode }
