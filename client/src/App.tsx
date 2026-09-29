import { useMemo, useState } from "react";

type Subscription = { id: string; name: string; category: string; amountCents: number; renewalLocalDate: string };

const seedSubscriptions: Subscription[] = [
  { id: "s1", name: "Netflix", category: "Entertainment", amountCents: 2299, renewalLocalDate: "2026-08-12" },
  { id: "s2", name: "Rent", category: "Housing", amountCents: 240000, renewalLocalDate: "2026-08-01" },
  { id: "s3", name: "Cloud IDE", category: "Work", amountCents: 2000, renewalLocalDate: "2026-08-19" }
];

function formatCents(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function App() {
  const [subscriptions] = useState(seedSubscriptions);
  const monthlyCents = useMemo(() => subscriptions.reduce((sum, subscription) => sum + subscription.amountCents, 0), [subscriptions]);

  return (
    <main className="subs-shell">
      <header>
        <h1>Subscriptions</h1>
        <strong>{formatCents(monthlyCents)} / month</strong>
      </header>

      <section className="calendar">
        {subscriptions.map((subscription) => (
          <article className="subscription" key={subscription.id}>
            <div>
              <strong>{subscription.name}</strong>
              <span>{subscription.category}</span>
            </div>
            <div>
              <strong>{formatCents(subscription.amountCents)}</strong>
              <time>{subscription.renewalLocalDate}</time>
            </div>
          </article>
        ))}
      </section>

      <aside className="preferences">
        <h2>Reminders</h2>
        <label><input type="checkbox" defaultChecked /> 7 days before</label>
        <label><input type="checkbox" defaultChecked /> 1 day before</label>
        <label><input type="checkbox" defaultChecked /> Weekly digest</label>
      </aside>
    </main>
  );
}
