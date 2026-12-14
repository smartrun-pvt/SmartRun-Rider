export function PrivacyPolicyPage() {
  return (
    <div className="max-w-2xl mx-auto pt-1">
      <article className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
        <div className="pb-3 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-900">Privacy Policy</h2>
          <p className="text-xs text-slate-500 mt-1">Effective Date: August 2026</p>
        </div>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">1. Information We Collect</h3>
          <p>
            We collect only the details necessary to verify your partner profile and process
            deliveries, including your full name, registered mobile number, email address, date of
            birth, residential address, KYC documents, and bank payout information.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">2. Live Location Usage</h3>
          <p>
            GPS coordinates are collected strictly while your status is set to Online or while an
            assigned delivery is in progress. Location updates stop immediately when you switch
            Offline or sign out of the app.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">3. Security & Data Access</h3>
          <p>
            All phone authentication sessions and partner records are transmitted over encrypted
            connections. Mobile numbers are masked in operational logs and are never sold to third
            parties.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">4. Retention & Deletion</h3>
          <p>
            You may request permanent account deletion directly from the Profile menu. Financial
            settlement records required by tax and regulatory compliance are retained only for the
            legally mandated period.
          </p>
        </section>
      </article>
    </div>
  );
}
