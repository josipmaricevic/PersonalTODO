import { dueDate } from './loans.js'

export const eligible = (bill, month) =>
  bill.startMonth <= month && (!bill.endMonth || bill.endMonth >= month)
export const order = (a, b) =>
  a.due.localeCompare(b.due) || a.title.localeCompare(b.title) || a.billId.localeCompare(b.billId)

export function occurrence(bill, month) {
  return {
    billId: bill.id,
    title: bill.title,
    area: bill.area,
    cents: bill.cents,
    ...(bill.flexible ? { flexible: true } : {}),
    month,
    due: dueDate(month, bill.day)
  }
}

// The register and forecast use the same occurrence. Its paid amount stays
// frozen even if the schedule changes or the payment falls in another month.
export function monthlyRows(data, month) {
  const paid = new Map(data.payments.filter((p) => p.month === month).map((p) => [p.billId, p]))
  return (data.bills || [])
    .filter((b) => eligible(b, month) || paid.has(b.id))
    .map((b) => {
      const row = occurrence(b, month),
        payment = paid.get(b.id)
      return payment ? { ...row, cents: payment.cents, paidAt: payment.paidAt } : row
    })
    .sort(order)
}
