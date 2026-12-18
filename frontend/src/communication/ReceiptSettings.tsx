import { Badge } from '@/components/ui/badge';

/** The company-wide receipt policy applies to DMs and small private groups. */
export default function ReceiptSettings({ limited }: { limited?: boolean }) {
  return (
    <div className="connect-settings-block connect-receipt-settings">
      <div className="connect-preference-row">
        <div className="connect-preference-copy">
          <h3>Read receipts</h3>
          <small>
            People in direct messages and groups of up to 8 can see when you have read their messages.
            {limited && ' This conversation is too large to show read receipts.'}
          </small>
        </div>
        <Badge variant="secondary">Always on</Badge>
      </div>
    </div>
  );
}
