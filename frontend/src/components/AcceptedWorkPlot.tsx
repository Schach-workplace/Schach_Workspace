import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { dateLabel } from './UI';

const config = {
  count: { label: 'Accepted tasks', color: 'var(--orange-dark)' },
} satisfies ChartConfig;

export default function AcceptedWorkPlot({ data }: { data: { date: string; count: number }[] }) {
  return (
    <ChartContainer config={config} className="accepted-work-plot">
      <AreaChart data={data} accessibilityLayer margin={{ top: 8, right: 12, left: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={(date: string) => dateLabel(date)}
          interval="preserveStartEnd"
          minTickGap={22}
          tickLine={false}
          axisLine={false}
        />
        <YAxis allowDecimals={false} width={24} tickLine={false} axisLine={false} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(date) => (typeof date === 'string' ? dateLabel(date) : date)}
            />
          }
        />
        <Area
          dataKey="count"
          type="linear"
          stroke="var(--color-count)"
          fill="var(--color-count)"
          fillOpacity={0.16}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}
