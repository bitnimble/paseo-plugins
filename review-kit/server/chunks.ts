const CHUNK_CHARS = 512 * 1024;

export function textChunk(text: string, offset: number): { text: string; total: number } {
  return { text: text.slice(offset, offset + CHUNK_CHARS), total: text.length };
}
