// The ≈ mark (docs/ui.md, "Design language"): a line that states a lesser form of a definition
// starts with it, so a figure computed by a fallback never reads as one computed by the definition.

import {
  noiseLabel,
  type FallbackNote,
  type NoiseSource,
  type ReaderNote,
} from '@gmid/mostab-core';

/** The mark of an approximation, with the space that follows it. */
export const APPROX = '≈ ';

/** True when the noise figures rest on a lesser form: the γ estimate, or a form that a missing
 *  column forced. A header that the file lacks is an assumed value, not a lesser form. */
export const lesserForm = (source: NoiseSource, fallbacks: readonly FallbackNote[]): boolean =>
  source === 'estimated' || fallbacks.some((f) => !f.header);

/** Whether the figures that a note is about are an approximation. The other notes say that they are
 *  wrong. */
export const isApproximate = ({ about }: ReaderNote): boolean => about !== 'gate-capacitance';

/** The noise label (noiseLabel), marked ≈ when it states a lesser form. */
export const markedNoiseLabel = (
  source: NoiseSource,
  fallbacks: readonly FallbackNote[] = [],
): string => `${lesserForm(source, fallbacks) ? APPROX : ''}${noiseLabel(source, fallbacks)}`;
