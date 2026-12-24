import { MediaQuery } from 'svelte/reactivity';

/** Whether the page is too narrow for a drawing. */
export const isNarrow = new MediaQuery('width < 760px');
