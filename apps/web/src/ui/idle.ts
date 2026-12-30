/** Once the page has nothing else to do. Safari cannot tell, so there it is a little later. */
export const whenIdle = (act: () => void) => void ('requestIdleCallback' in globalThis ? requestIdleCallback(act) : setTimeout(act, 100));
