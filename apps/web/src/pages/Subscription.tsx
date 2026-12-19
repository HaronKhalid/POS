import { Card, PageHead } from '../components/ui';

export function SubscriptionPage() {
  return (
    <>
      <PageHead title="Subscription" />
      <Card title="Plans coming soon">
        <div className="stack narrow">
          <p>
            Digital Takhleeq POS is free to use while we are in early access. Paid plans, invoices and online payment
            (through a Pakistani payment gateway) will appear here.
          </p>
          <p className="muted small">Nothing is charged today, and you will be told before anything changes.</p>
        </div>
      </Card>
    </>
  );
}
