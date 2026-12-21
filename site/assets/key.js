// Unique to this single-owner installation. Treat the result like a password.
globalThis.deriveAdminKey = async function (password) {
  const utf8 = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', iterations: 600000,
    salt: utf8.encode('20889eaf701555136d26a12ca2d0fa093e87f2c3b60d9f86')
  }, key, 256)
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('')
}
