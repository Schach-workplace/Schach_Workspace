import { Badge } from '@/components/ui/badge';
import { automatedLabel } from '../../../shared/communication/attribution';

/** T050: marks what a workflow posted; renders nothing for a person's message. */
export default function AutomatedBadge({ automation }: { automation: unknown }) {
  const label = automatedLabel(automation);
  return label ? (
    <Badge variant="outline" className="connect-automated">
      {label}
    </Badge>
  ) : null;
}
