// The time of something that the browser stores, as text: when a table was imported, and when a design
// was kept.

const two = (n: number): string => String(n).padStart(2, '0');
/** The date of a time: "2026-12-21". */
export const dayText = (ms: number): string => {
  const t = new Date(ms);
  return `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`;
};

/** A time with its date: "2026-12-21 14:20". */
export const stampText = (ms: number): string => {
  const t = new Date(ms);
  return `${dayText(ms)} ${two(t.getHours())}:${two(t.getMinutes())}`;
};
