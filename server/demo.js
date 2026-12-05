import { emptyWorkspace } from './model.js'
import { today, addDays } from '../public/lib/dates.js'
export function demoWorkspace(date = today()) {
  const w = emptyWorkspace(),
    shift = (n) => addDays(date, n),
    m = date.slice(0, 7),
    day = Number(date.slice(8))
  w.profile = {
    name: 'Fictional demo',
    areas: ['Northline', 'Fieldstone', 'Relay', 'Family', 'Property', 'Vehicles', 'Unsorted']
  }
  const task = (id, title, area, context, minutes, due = '', projectId = '', doneAt = '') => ({
    id,
    title,
    area,
    context,
    minutes,
    due,
    projectId,
    doneAt,
    remindAt: ''
  })
  w.tasks = [
    task('estimate', 'Approve the delivery estimate', 'Northline', 'desk', 15, shift(-1)),
    task('books', 'Pick up the library books', 'Family', 'town', 20, date),
    task('release', 'Review the release checklist', 'Fieldstone', 'desk', 25, '', 'releaseproj'),
    task('parcel', 'Send the parcel reference to the surveyor', 'Property', 'desk', 10, '', 'garden'),
    task('brief', 'Send the partner introduction brief', 'Relay', 'desk', 15, shift(2)),
    task('inspection', 'Take the car for inspection', 'Vehicles', 'town', 45, shift(5)),
    task('samples', 'Pick up gutter samples', 'Property', 'town', 15, '', 'roof'),
    task('partner', 'Call the distribution partner', 'Relay', 'calls', 15),
    task('engineer', 'Call the structural engineer', 'Property', 'calls', 10),
    task('quotes', 'Gather survey quotes', 'Property', 'desk', 20, '', '', shift(-2))
  ]
  w.projects = [
    {
      id: 'garden',
      title: 'Garden workshop',
      area: 'Property',
      stage: 'Feasibility',
      nextTaskId: 'parcel',
      waitingOn: 'Surveyor · Site visit date',
      followUp: shift(4),
      replyAt: ''
    },
    {
      id: 'roof',
      title: 'House repairs',
      area: 'Property',
      stage: 'Gathering quotes',
      nextTaskId: 'samples',
      waitingOn: 'Roofing contractor · Replacement quote',
      followUp: shift(3),
      replyAt: ''
    },
    {
      id: 'releaseproj',
      title: 'Release readiness',
      area: 'Fieldstone',
      stage: 'Pre-release review',
      nextTaskId: 'release',
      waitingOn: '',
      followUp: '',
      replyAt: ''
    }
  ]
  for (const [id, title, area, cents, n] of [
    ['rent', 'Studio rent', 'Property', 65000, 0],
    ['internet', 'Home internet', 'Family', 3800, 3],
    ['gas', 'Gas', 'Property', 7400, 7],
    ['electric', 'Electricity', 'Property', 5500, 12]
  ]) {
    const due = shift(n)
    w.bills.push({
      id,
      title,
      area,
      cents,
      day: n === 0 ? day : Number(due.slice(8)),
      startMonth: n === 0 ? m : due.slice(0, 7),
      endMonth: ''
    })
  }
  const asAt = shift(-5)
  w.snapshots = [
    {
      id: 'opening',
      date: asAt,
      holdings: [
        ['home', 'Home', 615000],
        ['funds', 'Index funds', 160000],
        ['van', 'Camper van', 34000],
        ['companies', 'Private company interests', 120000],
        ['cash', 'Cash', 41000],
        ['loans', 'Loans', -225000]
      ].map(([id, title, amt]) => ({
        id,
        title,
        cents: Math.abs(amt) * 100,
        kind: amt < 0 ? 'liability' : 'asset',
        valuedAt: id === 'companies' ? shift(-165) : asAt
      }))
    }
  ]
  return w
}
