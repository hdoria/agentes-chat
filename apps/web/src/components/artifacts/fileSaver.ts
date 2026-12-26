import { objectUrls } from "@/lib/object-urls";

/**
 * Saves a URL as a file (an `<a download>` click). Swappable for tests. `saving` hears each name as it goes: the
 * desktop app's window has no download bar of a browser's, so it says the download itself (main.tsx).
 */
export const fileSaver = {
  saving: null as ((name: string) => void) | null,
  save(url: string, name: string) {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    document.body.append(a);
    a.click();
    a.remove();
    fileSaver.saving?.(name);
  },
};

/** Saves what the page holds as a file, its address let go once the browser has surely read it. */
export function saveBlob(blob: Blob, name: string) {
  const url = objectUrls.create(blob);
  if (!url) return;
  fileSaver.save(url, name);
  setTimeout(() => objectUrls.revoke(url), 60_000);
}
