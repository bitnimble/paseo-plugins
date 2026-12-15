/** A whole text read with `read`, which answers a piece from `offset` and the text's length. */
export async function readChunked(read: (offset: number) => Promise<{ text: string; total: number }>): Promise<string> {
  const first = await read(0);
  const offsets: number[] = [];
  for (let offset = first.text.length; first.text.length > 0 && offset < first.total; offset += first.text.length) {
    offsets.push(offset);
  }
  const rest = await Promise.all(offsets.map(read));
  return [first, ...rest].map((part) => part.text).join("");
}
