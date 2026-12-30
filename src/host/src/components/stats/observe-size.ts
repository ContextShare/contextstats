// Measure once on mount and whenever the browser resizes the same element.
// The returned cleanup can be passed straight back to React's useEffect.
export function observeSize(element: HTMLElement | null, measure: (element: HTMLElement) => void) {
  if (!element) return;
  const update = () => measure(element);
  update();
  const observer = new ResizeObserver(update);
  observer.observe(element);
  return () => observer.disconnect();
}
