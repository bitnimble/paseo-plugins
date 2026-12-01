import { open, realpath } from "node:fs/promises";
import { extname } from "node:path";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

export function imageType(path: string): string | null {
  return IMAGE_TYPES[extname(path).toLowerCase()] ?? null;
}

export async function readImage(path: string): Promise<{ uri: string }> {
  // The real path: an image-named link to another kind of file is still that file.
  const real = await realpath(path);
  const mime = imageType(real);
  if (mime == null) throw new Error(`${path} isn't an image.`);
  const file = await open(real);
  try {
    if ((await file.stat()).size > MAX_IMAGE_BYTES) throw new Error(`${path} is larger than ${MAX_IMAGE_BYTES} bytes.`);
    return { uri: `data:${mime};base64,${(await file.readFile()).toString("base64")}` };
  } finally {
    await file.close();
  }
}
