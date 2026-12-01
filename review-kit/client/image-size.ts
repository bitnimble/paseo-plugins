import { useEffect, useState } from "react";
import { Image } from "react-native";

export type ImageSize = { width: number; height: number } | "failed";

export function useImageSize(uri: string | null): ImageSize | null {
  const [measured, setMeasured] = useState<{ uri: string; size: ImageSize } | null>(null);
  useEffect(() => {
    if (uri == null) return;
    let live = true;
    Image.getSize(
      uri,
      (width, height) => live && setMeasured({ uri, size: { width, height } }),
      () => live && setMeasured({ uri, size: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [uri]);
  return measured != null && measured.uri === uri ? measured.size : null;
}
