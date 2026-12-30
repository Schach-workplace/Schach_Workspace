import { useEffect, useEffectEvent, useRef } from 'react';

export function useScrollPagination<T extends HTMLElement>(
  enabled: boolean,
  page: number | string,
  loadMore: () => void,
) {
  const trigger = useRef<T>(null);
  const load = useEffectEvent(loadMore);
  useEffect(() => {
    const target = trigger.current;
    if (!enabled || !target || typeof IntersectionObserver === 'undefined') return;
    let requested = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (requested || !entries.some((entry) => entry.isIntersecting)) return;
        requested = true;
        observer.disconnect();
        load();
      },
      { rootMargin: '0px 0px 400px 0px' },
    );
    observer.observe(target);
    return () => {
      requested = true;
      observer.disconnect();
    };
  }, [enabled, page]);
  return trigger;
}
