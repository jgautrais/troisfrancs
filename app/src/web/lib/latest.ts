/**
 * Guards against responses arriving out of order: call `next()` when a request starts and keep the returned
 * function; it answers true only while no newer request has started, so a late answer cannot overwrite a recent one.
 */
export function latestOnly(): () => () => boolean {
  let current = 0;
  return () => {
    const mine = ++current;
    return () => mine === current;
  };
}
