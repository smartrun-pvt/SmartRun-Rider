import { Headphones } from 'lucide-react';

interface RiderDeliveryPolicyPageProps {
  onOpenSupport: () => void;
}

export function RiderDeliveryPolicyPage({ onOpenSupport }: RiderDeliveryPolicyPageProps) {
  return (
    <div className="max-w-2xl mx-auto space-y-5 pt-1">
      <article className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
        <div className="pb-3 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-900">Rider Policy / Delivery Policy</h2>
          <p className="text-xs text-slate-500 mt-1">
            SmartRun 60-Min Electrical Equipment Delivery Guidelines
          </p>
        </div>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">1. Hub Pickup & Equipment Check</h3>
          <p>
            Confirm the order number and verify that electrical equipment cartons and OEM seals are
            intact, dry, and damage-free before marking an order as picked up. Keep waterproof and
            protective delivery bags upright and balanced to meet the 60-minute hub delivery SLA.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">2. OTP Handover Verification</h3>
          <p>
            For OTP-protected deliveries, request the delivery PIN directly from the customer at the
            doorstep. Never mark an order delivered before physically handing over all items.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">3. Road Safety & Conduct</h3>
          <p>
            Riders must follow all local traffic laws, wear an approved helmet, and maintain
            courteous communication with merchants and customers at all times.
          </p>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-slate-900">4. Shift Cancellations & Support</h3>
          <p>
            If you cannot attend a booked shift or face an issue during delivery, cancel the slot in
            My Shifts ahead of time or contact Partner Customer Care immediately for reassignment.
          </p>
        </section>
      </article>

      <button
        type="button"
        onClick={onOpenSupport}
        className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-900 text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
      >
        <Headphones className="w-4 h-4 text-slate-600" />
        <span>Contact Partner Support</span>
      </button>
    </div>
  );
}
