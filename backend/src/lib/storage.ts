import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/** Local private document store. Never served statically; only through authenticated, permission-checked routes. */
export const storageRoot = () => path.resolve(env.STORAGE_DIR);

function safeLocal(key: string) {
  const p = path.resolve(storageRoot(), key);
  if (!p.startsWith(storageRoot() + path.sep)) throw new Error('Invalid storage key');
  return p;
}

export const isSupabaseStorage = () =>
  env.STORAGE_DRIVER === 'supabase' && Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);

function supabaseHeaders(extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    apikey: env.SUPABASE_SERVICE_ROLE_KEY!,
    ...extra,
  };
}

/** Save file to local storage or private Supabase storage bucket */
export async function saveFile(key: string, data: Buffer, mimeType?: string) {
  if (isSupabaseStorage()) {
    const cleanKey = key.replace(/^\/+/, '');
    const url = `${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_BUCKET}/${cleanKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: supabaseHeaders({
        'Content-Type': mimeType || 'application/octet-stream',
        'x-upsert': 'true',
      }),
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Supabase Storage upload failed (${res.status}): ${errText}`);
    }
    return;
  }

  const p = safeLocal(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, data, { mode: 0o640 });
}

/** Read file buffer from local storage or private Supabase storage bucket */
export async function readFile(key: string): Promise<Buffer> {
  if (isSupabaseStorage()) {
    const cleanKey = key.replace(/^\/+/, '');
    const url = `${env.SUPABASE_URL}/storage/v1/object/authenticated/${env.SUPABASE_BUCKET}/${cleanKey}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: supabaseHeaders(),
    });
    if (!res.ok) {
      if (res.status === 404) throw new Error('File not found in storage bucket');
      throw new Error(`Supabase Storage download failed (${res.status})`);
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  return fs.readFile(safeLocal(key));
}

/** Remove file from local storage or private Supabase storage bucket */
export async function removeFile(key: string): Promise<void> {
  if (isSupabaseStorage()) {
    const cleanKey = key.replace(/^\/+/, '');
    const url = `${env.SUPABASE_URL}/storage/v1/object/${env.SUPABASE_BUCKET}/${cleanKey}`;
    await fetch(url, {
      method: 'DELETE',
      headers: supabaseHeaders(),
    }).catch((e) => logger.warn({ err: e, key }, 'Failed to delete file from Supabase storage'));
    return;
  }

  await fs.rm(safeLocal(key), { force: true });
}

/** Check if file exists */
export async function fileExists(key: string): Promise<boolean> {
  if (isSupabaseStorage()) {
    try {
      const cleanKey = key.replace(/^\/+/, '');
      const url = `${env.SUPABASE_URL}/storage/v1/object/info/authenticated/${env.SUPABASE_BUCKET}/${cleanKey}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: supabaseHeaders(),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  try {
    await fs.access(safeLocal(key));
    return true;
  } catch {
    return false;
  }
}

/** Helper to ensure the private bucket exists in Supabase Storage */
export async function ensureSupabaseBucket(): Promise<boolean> {
  if (!isSupabaseStorage()) return false;
  try {
    const url = `${env.SUPABASE_URL}/storage/v1/bucket`;
    const res = await fetch(url, {
      method: 'POST',
      headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: env.SUPABASE_BUCKET,
        name: env.SUPABASE_BUCKET,
        public: false,
        file_size_limit: 10 * 1024 * 1024, // 10 MB
        allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      }),
    });
    return res.ok || res.status === 400 || res.status === 409;
  } catch (err) {
    logger.warn({ err }, 'Could not auto-create Supabase storage bucket');
    return false;
  }
}

/** Detect the real type from magic bytes; never trust the client-supplied mime type or extension. */
export function sniff(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.subarray(0, 5).toString() === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}
