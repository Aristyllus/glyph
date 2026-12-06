import fs from 'node:fs';
import path from 'node:path';

export function toPosix(value: string): string {
  return value.replaceAll('\\', '/').split(path.sep).join('/');
}

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.bmp',
  '.tiff',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.zip',
  '.gz',
  '.tar',
  '.bz2',
  '.xz',
  '.7z',
  '.rar',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.wav',
  '.flac',
  '.ogg',
  '.webm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.class',
  '.jar',
  '.wasm',
  '.sqlite',
  '.db',
  '.parquet',
  '.pyc',
]);

export function isKnownBinary(relPath: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(relPath).toLowerCase());
}

export function isSensitiveFileName(relPath: string): boolean {
  const base = path.basename(relPath).toLowerCase();

  if (
    base === '.env.example' ||
    base.endsWith('.env.sample') ||
    base.endsWith('.env.template')
  ) {
    return false;
  }

  if (base === '.env' || base.startsWith('.env.')) return true;
  if (base === '.npmrc' || base === '.pypirc' || base === '.netrc') return true;
  if (base === 'credentials.json' || base === 'id_rsa' || base === 'id_ed25519') {
    return true;
  }

  return /\.(pem|key|p12|pfx|keystore|jks|kdbx)$/i.test(base);
}

export function isBinaryFile(absPath: string): boolean {
  const fd = fs.openSync(absPath, 'r');
  try {
    const buffer = Buffer.alloc(8000);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    for (let index = 0; index < read; index += 1) {
      if (buffer[index] === 0) return true;
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unitIndex] ?? 'KB'}`;
}
