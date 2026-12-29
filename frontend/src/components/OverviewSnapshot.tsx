'use client';

import { useLayoutEffect, useState } from 'react';
import type { OverviewMetric, OverviewSnapshotData } from '../server/overview-snapshot';
import './overview-snapshot.css';

export function OverviewSnapshot({ cards, more, generatedAt }: OverviewSnapshotData) {
  const [dismissed, setDismissed] = useState(false);
  useLayoutEffect(() => {
    const dismiss = () => setDismissed(true);
    const dismissWhenReady = () => {
      if (document.querySelector('.app-shell, .login-shell')) dismiss();
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) dismiss(); };
    const visibility = () => { if (document.hidden) dismiss(); };
    const observer = new MutationObserver(dismissWhenReady);
    observer.observe(document.getElementById('root') ?? document.body, { childList: true, subtree: true });
    dismissWhenReady();
    const timer = window.setTimeout(dismiss, 10000);
    const events = ['hashchange', 'popstate', 'schach-api-hard-denial', 'schach-password-change-required'];
    events.forEach(event => window.addEventListener(event, dismiss));
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      events.forEach(event => window.removeEventListener(event, dismiss));
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  if (dismissed) return null;
  return (
    <section className="overview-snapshot" aria-label="Overview summary" data-overview-snapshot="">
      <h1>Overview</h1>
      <MetricList metrics={cards} />
      <details>
        <summary>More metrics</summary>
        <MetricList metrics={more} />
      </details>
      <time dateTime={generatedAt}>Updated {generatedAt.slice(0, 10)}</time>
    </section>
  );
}


function MetricList({ metrics }: { metrics: OverviewMetric[] }) {
  return (
    <dl>
      {metrics.map(metric => (
        <div key={metric.id} data-metric={metric.id}>
          <dt>{metric.label}</dt>
          <dd><strong>{metric.value}</strong><span>{metric.hint}</span></dd>
        </div>
      ))}
    </dl>
  );
}
