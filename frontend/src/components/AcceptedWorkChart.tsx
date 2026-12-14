import { lazy, Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { dateLabel } from './UI';

const AcceptedWorkPlot = lazy(() => import('./AcceptedWorkPlot'));

export default function AcceptedWorkChart({
  data,
  label,
  className,
}: {
  data: { date: string; count: number }[];
  label: string;
  className: string;
}) {
  return (
    <figure className={className} aria-label={label}>
      <Suspense fallback={<Skeleton className="accepted-work-plot" aria-hidden="true" />}>
        <AcceptedWorkPlot data={data} />
      </Suspense>
      <ul className="sr-only" aria-label="Accepted tasks by date">
        {data.map(({ date, count }) => (
          <li key={date}>
            {dateLabel(date)} <span>{count}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
