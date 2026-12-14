export function TermsOfServicePage() {
  return (
    <div className="max-w-2xl mx-auto pt-1">
      <article className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
        <div className="pb-3 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-900">Terms of Services</h2>
          <p className="text-xs text-slate-500 mt-1">Last Updated: August 2026</p>
        </div>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">1. Partner Eligibility</h3>
          <p>
            To deliver through SmartRun, you must maintain an active, verified partner account with
            valid government identification, an approved KYC status, and a road-legal vehicle where
            applicable.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">2. Account Responsibility</h3>
          <p>
            Your partner account is strictly personal and non-transferable. Sharing your OTP,
            credentials, or assigned deliveries with another individual is prohibited and may result
            in account suspension.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">3. Earnings & Payouts</h3>
          <p>
            Delivery payouts, customer tips, and applicable adjustments are calculated transparently
            and settled to your verified bank account according to the active payout cycle shown in
            the Earnings section.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">4. Service Availability</h3>
          <p>
            SmartRun strives for uninterrupted availability of shift booking and order dispatch
            tools, though scheduled maintenance or network conditions may temporarily affect real-time
            updates.
          </p>
        </section>
      </article>
    </div>
  );
}
