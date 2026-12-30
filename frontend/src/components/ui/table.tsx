import * as React from 'react';
import { cn } from '@/lib/utils';
import { useScrollPagination } from '../../data/scrollPagination';

type TableProps = React.ComponentProps<'table'> & {
  paginationKey?: string;
  pageSize?: number | false;
};

function Table({ className, children, paginationKey, pageSize = 40, ...props }: TableProps) {
  const [paging, setPaging] = React.useState({ key: paginationKey, pages: 1 });
  if (paging.key !== paginationKey) setPaging({ key: paginationKey, pages: 1 });
  const limit = pageSize && (paging.key === paginationKey ? paging.pages : 1) * pageSize;
  // Date groups share the same page budget. Group headings stay with their first row.
  let remaining = limit || 0;
  let hasMore = false;
  const contents =
    limit && typeof IntersectionObserver !== 'undefined'
      ? React.Children.map(children, (part) => {
          if (!React.isValidElement<TableBodyProps>(part) || part.type !== TableBody) return part;
          const rows = React.Children.toArray(part.props.children);
          if (rows.length <= remaining) {
            remaining -= rows.length;
            return part;
          }
          hasMore = true;
          if (!remaining) return null;
          const visible = rows.slice(0, remaining);
          remaining = 0;
          return React.cloneElement(part, { children: visible });
        })
      : children;
  const trigger = useScrollPagination<HTMLTableCellElement>(
    hasMore,
    `${paginationKey ?? ''}:${paging.pages}`,
    () => setPaging((value) => ({ ...value, pages: value.pages + 1 })),
  );
  return (
    <table data-slot="table" className={className} {...props}>
      {contents}
      {hasMore && (
        <tbody className="table-page-trigger" aria-hidden="true">
          <tr>
            <td ref={trigger} />
          </tr>
        </tbody>
      )}
    </table>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...props} />;
}

type TableBodyProps = React.ComponentProps<'tbody'> & { heading?: React.ReactNode };

function TableBody({ className, heading, children, ...props }: TableBodyProps) {
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    >
      {heading}
      {children}
    </tbody>
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn('border-t bg-muted/50 font-medium [&>tr]:last:border-b-0', className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        'border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted',
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0',
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot="table-cell"
      className={cn('p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0', className)}
      {...props}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<'caption'>) {
  return (
    <caption
      data-slot="table-caption"
      className={cn('mt-4 text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
