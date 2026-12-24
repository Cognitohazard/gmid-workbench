// The time of something that the browser stores, as text: when a table was imported, and when a design
// was kept.

const two = (n: number): string => String(n).padStart(2, '0');
const dateOf = (t: Date): string =>
  `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`;
const minuteOf = (t: Date): string => `${two(t.getHours())}:${two(t.getMinutes())}`;

/** A time with its date: "2026-12-21 14:20". */
export const stampText = (ms: number): string => {
  const t = new Date(ms);
  return `${dateOf(t)} ${minuteOf(t)}`;
};

/** The names of kept designs by their times: "kept 14:20", with the date where it is not today. Two
 *  designs of one minute also have their seconds. */
export function keptNames(times: readonly number[], now = Date.now()): string[] {
  const today = dateOf(new Date(now));
  const names = times.map((ms) =>
    dateOf(new Date(ms)) === today ? minuteOf(new Date(ms)) : stampText(ms),
  );
  return names.map((name, i) => {
    const isAlone = names.filter((n) => n === name).length === 1;
    return `kept ${name}${isAlone ? '' : `:${two(new Date(times[i]).getSeconds())}`}`;
  });
}
