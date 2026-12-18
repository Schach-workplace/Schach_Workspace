import { Badge } from '@/components/ui/badge';

/** Last seen is enabled for all company members. */
export default function LastSeenSettings() {
  return (
    <div className="connect-settings-block connect-receipt-settings">
      <div className="connect-preference-row">
        <div className="connect-preference-copy">
          <h3>Last seen</h3>
          <small>While you are offline, people in this company can see when you were last online, to the minute.</small>
        </div>
        <Badge variant="secondary">Always on</Badge>
      </div>
    </div>
  );
}
