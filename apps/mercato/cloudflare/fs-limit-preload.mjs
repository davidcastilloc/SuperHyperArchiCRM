import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'

const MAX_CONCURRENT_FS = 128
let active = 0
const queue = []

function acquire() {
  if (active < MAX_CONCURRENT_FS) {
    active += 1
    return Promise.resolve()
  }
  return new Promise((resolve) => queue.push(resolve))
}

function release() {
  active -= 1
  const next = queue.shift()
  if (next) {
    active += 1
    next()
  }
}

function wrapAsyncFs(fn) {
  return async function throttledFsOp(...args) {
    await acquire()
    try {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await fn.apply(this, args)
        } catch (err) {
          if ((err?.code === 'EMFILE' || err?.code === 'ENFILE') && attempt < 10) {
            await new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
            continue
          }
          throw err
        }
      }
    } finally {
      release()
    }
  }
}

const BIDI_STUB_SOURCE =
  'export async function connectBidiOverCdp() { throw new Error("BiDi disabled on Cloudflare Workers"); }\nexport default { connectBidiOverCdp };\n'
const LIGHTWEIGHT_BPE_SOURCE =
  'export function encode(text) { if (!text) return []; return { length: Math.max(1, Math.ceil(String(text).length / 4)) }; }\nexport default { encode };\n'

function maybeWriteWorkerBundleShimsSync(dest) {
  if (typeof dest !== 'string') return
  const norm = dest.replace(/\\/g, '/')
  if (norm.endsWith('puppeteer-core/lib/puppeteer/bidi/BrowserConnector.js')) {
    const bidiStub = path.join(path.dirname(dest), 'bidi.js')
    if (!fs.existsSync(bidiStub)) {
      fs.writeFileSync(bidiStub, BIDI_STUB_SOURCE, 'utf8')
    }
  } else if (norm.endsWith('gpt-tokenizer/esm/encoding/o200k_base.js') || norm.endsWith('gpt-tokenizer/cjs/encoding/o200k_base.js')) {
    fs.writeFileSync(dest, LIGHTWEIGHT_BPE_SOURCE, 'utf8')
  }
}

const origCopyFileSync = fs.copyFileSync
fs.copyFileSync = function copyFileSyncWithPuppeteerBidiStub(src, dest, ...rest) {
  const res = origCopyFileSync.call(this, src, dest, ...rest)
  maybeWriteWorkerBundleShimsSync(dest)
  return res
}

const origCopyFile = fs.promises.copyFile
fs.promises.copyFile = async function copyFileWithPuppeteerBidiStub(src, dest, ...rest) {
  const result = await origCopyFile.call(this, src, dest, ...rest)
  maybeWriteWorkerBundleShimsSync(dest)
  return result
}

for (const key of ['readFile', 'writeFile', 'copyFile', 'open', 'stat', 'lstat', 'readdir']) {
  if (typeof fs.promises[key] === 'function') {
    const wrapped = wrapAsyncFs(fs.promises[key])
    fs.promises[key] = wrapped
    fsPromises[key] = wrapped
  }
}
syncBuiltinESMExports()
