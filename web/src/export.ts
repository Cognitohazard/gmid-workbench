// One home for getting things OUT of the app: clipboard copies with the transient
// "copied ✓" flag (the sizing report, sheet results, and chart csv all share the
// contract) and anchor-click file downloads (sheet JSON, chart PNG).

/** Copy text to the clipboard and flip a flag for a moment (the ✓ feedback). */
export function copyText(text: string, flag: (on: boolean) => void): void {
  void navigator.clipboard?.writeText(text).then(() => {
    flag(true);
    setTimeout(() => flag(false), 1200);
  });
}

/** Trigger a browser download of `href` as `filename`; revoke an object URL after. */
export function download(filename: string, href: string, revoke = false): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  if (revoke) URL.revokeObjectURL(href);
}

/** The name of a file from the title of what it holds, such as `5t-ota`. It keeps the letters and the digits of
 *  every script, so two titles stay apart. */
export const fileNameOf = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '') || 'sheet';

/** Saves a text as a JSON file with the name of what it holds, such as `5t-ota.json`. */
export function saveJson(title: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  download(`${fileNameOf(title)}.json`, URL.createObjectURL(blob), true);
}
