import { fileToBase64 } from "@/components/ProfilePhoto";

/** An agent's picture as it is sent (ADR 0313). */
export interface PictureImage {
  imageBase64: string;
  contentType: "image/jpeg" | "image/png";
}

/** The square sent: the server draws it again at the avatar sizes, so a little over its largest is enough. */
export const PICTURE_SEND_PX = 512;

/**
 * Any image the browser can read as the middle square of it, `PICTURE_SEND_PX` wide, in PNG (its see-through parts
 * kept). Where there is no canvas (a test's page), a JPEG or PNG goes as it is. Null for anything else.
 */
export async function squarePicture(file: Blob): Promise<PictureImage | null> {
  try {
    const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const ctx = canvas?.getContext?.("2d");
    if (canvas && ctx && typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(file);
      const side = Math.min(bitmap.width, bitmap.height);
      canvas.width = PICTURE_SEND_PX;
      canvas.height = PICTURE_SEND_PX;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        PICTURE_SEND_PX,
        PICTURE_SEND_PX,
      );
      bitmap.close();
      const url = canvas.toDataURL("image/png");
      const data = url.slice(url.indexOf(",") + 1);
      if (url.startsWith("data:image/png") && data) return { imageBase64: data, contentType: "image/png" };
    }
  } catch {
    // Not readable here: sent as it is when the server takes its type, below.
  }
  if (file.type !== "image/png" && file.type !== "image/jpeg") return null;
  return { imageBase64: await fileToBase64(file), contentType: file.type };
}

/** The system's file picker for one image; `onPick` gets it. */
export function pickImageFile(onPick: (file: File | undefined) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => onPick(input.files?.[0]));
  input.click();
}
