import type {
  Account,
  AppData,
  Goal,
  GoalDeposit,
  GoalKind,
  Simulation,
} from './types'

export interface GoalStatus {
  goal: Goal
  remaining: number
  monthsRemaining: number
  requiredMonthly: number
  projectedAmount: number
  projectedGap: number
  progress: number
  onTrack: boolean
  projectedCompletion: string | null
  fundBalance: number
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Legacy funds never had an explicit type. Keep the old emergency-name shortcut
 * for them, but prefer the stored kind whenever it exists.
 */
export function goalKind(goal: Goal): GoalKind {
  if (goal.kind === 'emergency' || goal.kind === 'goal') return goal.kind
  return /emergency/i.test(goal.name) ? 'emergency' : 'goal'
}

export function isEmergencyGoal(goal: Goal): boolean {
  return goalKind(goal) === 'emergency'
}

export function goalDeposits(goal: Goal): GoalDeposit[] {
  return Array.isArray(goal.deposits) ? goal.deposits : []
}

/** Fills in defaults so older saved/imported goals behave like new ones. */
export function withGoalDefaults(goal: Goal): Goal {
  return {
    ...goal,
    kind: goalKind(goal),
    deposits: goalDeposits(goal),
    monthly_contribution: Math.max(0, Number(goal.monthly_contribution) || 0),
    current_amount: Math.max(0, Number(goal.current_amount) || 0),
    target_amount: Math.max(0, Number(goal.target_amount) || 0),
  }
}

/**
 * Every savings fund has one destination account. Reuse a real custom account
 * with the same name when the user already created one; otherwise the fund gets
 * its own virtual account so contributions stay net-neutral.
 */
export function goalFundAccountId(goal: Goal, accounts: Account[] = []): string {
  const named = accounts.find(
    (account) => account.kind === 'other' && normalizeName(account.name) === normalizeName(goal.name),
  )
  return named?.id ?? `fund:${goal.id}`
}

export function fundAccountGoalId(account: string, goals: Goal[], accounts: Account[] = []): string | null {
  if (account.startsWith('fund:')) {
    const id = account.slice('fund:'.length)
    return goals.some((goal) => goal.id === id) ? id : null
  }
  return goals.find((goal) => goalFundAccountId(goal, accounts) === account)?.id ?? null
}

export interface GoalsSummary {
  statuses: GoalStatus[]
  totalContribution: number
  totalRequired: number
  forecastSurplus: number
  overCommitted: boolean
}

function monthsUntil(targetDate: string | null, from: Date, fallback: number): number {
  if (!targetDate) return Math.max(1, fallback)
  const [year, month] = targetDate.split('-').map(Number)
  if (!year || !month) return Math.max(1, fallback)
  const difference = (year - from.getFullYear()) * 12 + (month - 1) - from.getMonth() + 1
  return Math.max(1, difference)
}

function monthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`
}

/** Unrecorded deposits that land before the fund's target month. */
function plannedDepositsThrough(goal: Goal, from: Date, throughMonth: string): number {
  const fromMonth = monthKey(from.getFullYear(), from.getMonth())
  return goalDeposits(goal).reduce((sum, deposit) => {
    if (deposit.recorded) return sum
    const [year, month] = deposit.date.split('-').map(Number)
    if (!year || !month || month < 1 || month > 12) return sum
    const key = monthKey(year, month - 1)
    if (key < fromMonth || key > throughMonth) return sum
    return sum + Math.max(0, deposit.amount)
  }, 0)
}

/** Month the fund is actually expected to reach its target, including dated deposits. */
export function projectGoalCompletion(goal: Goal, from = new Date(), horizonMonths = 240): string | null {
  const target = Math.max(0, goal.target_amount)
  let balance = Math.max(0, goal.current_amount)
  if (balance >= target) return 'complete'

  const fromMonth = monthKey(from.getFullYear(), from.getMonth())
  const depositsByMonth = new Map<string, number>()
  for (const deposit of goalDeposits(goal)) {
    if (deposit.recorded) continue
    const [year, month] = deposit.date.split('-').map(Number)
    if (!year || !month || month < 1 || month > 12) continue
    const key = monthKey(year, month - 1)
    if (key < fromMonth) continue
    depositsByMonth.set(key, (depositsByMonth.get(key) ?? 0) + Math.max(0, deposit.amount))
  }

  const monthly = Math.max(0, goal.monthly_contribution)
  for (let offset = 0; offset < horizonMonths; offset += 1) {
    const date = new Date(from.getFullYear(), from.getMonth() + offset, 1)
    balance += monthly + (depositsByMonth.get(monthKey(date.getFullYear(), date.getMonth())) ?? 0)
    if (balance >= target) return monthKey(date.getFullYear(), date.getMonth())
  }
  return null
}

export function buildGoalsSummary(data: AppData, simulation: Simulation, from = new Date()): GoalsSummary {
  const fallbackMonths = Math.max(1, data.profile.horizon_months || 12)
  const statuses: GoalStatus[] = (data.goals ?? []).map((goal) => {
    const target = Math.max(0, goal.target_amount)
    const current = Math.max(0, goal.current_amount)
    const remaining = Math.max(0, target - current)
    const monthsRemaining = monthsUntil(goal.target_date, from, fallbackMonths)
    const lastPlannedMonth = goal.target_date && /^\d{4}-\d{2}$/.test(goal.target_date)
      ? goal.target_date
      : monthKey(from.getFullYear(), from.getMonth() + monthsRemaining - 1)
    const scheduledDeposits = plannedDepositsThrough(goal, from, lastPlannedMonth)
    const remainingAfterDeposits = Math.max(0, remaining - scheduledDeposits)
    const requiredMonthly = remainingAfterDeposits / monthsRemaining
    const monthly = Math.max(0, goal.monthly_contribution)
    const projectedAmount = current + scheduledDeposits + monthly * monthsRemaining
    const accountId = goalFundAccountId(goal, data.accounts ?? [])
    const lastMonth = simulation.months[simulation.months.length - 1]
    const fundBalance = simulation.accountBalances?.[accountId]
      ?? lastMonth?.fundBalances?.[accountId]
      ?? (data.accounts ?? []).find((account) => account.id === accountId)?.opening_balance
      ?? current
    return {
      goal,
      remaining,
      monthsRemaining,
      requiredMonthly,
      projectedAmount,
      projectedGap: Math.max(0, target - projectedAmount),
      progress: target > 0 ? Math.min(100, (current / target) * 100) : 100,
      onTrack: remaining <= 0 || monthly + 0.005 >= requiredMonthly || projectedAmount + 0.005 >= target,
      projectedCompletion: projectGoalCompletion(goal, from),
      fundBalance,
    }
  })

  const totalContribution = statuses.reduce((sum, status) => sum + status.goal.monthly_contribution, 0)
  const totalRequired = statuses.reduce((sum, status) => sum + status.requiredMonthly, 0)
  const forecastSurplus = simulation.months.length
    ? simulation.months.reduce((sum, month) => sum + Math.max(0, month.net), 0) / simulation.months.length
    : 0

  return {
    statuses,
    totalContribution,
    totalRequired,
    forecastSurplus,
    overCommitted: totalContribution > forecastSurplus + 0.005,
  }
}

export interface AutoPlanEntry {
  goalId: string
  name: string
  kind: GoalKind
  targetDate: string | null
  remaining: number
  requiredMonthly: number
  currentMonthly: number
  recommendedMonthly: number
}

export interface AutoPlan {
  availableSurplus: number
  entries: AutoPlanEntry[]
  totalRecommended: number
  unmetMonthly: number
}

/**
 * Allocates the average forecast surplus across funds. Emergency funds are
 * served first, then the earliest target dates. The result is a fresh monthly
 * contribution plan; applying it replaces the current amounts.
 */
export function buildAutoPlan(data: AppData, simulation: Simulation, from = new Date()): AutoPlan {
  const summary = buildGoalsSummary(data, simulation, from)
  const availableSurplus = Math.max(0, summary.forecastSurplus)
  const ordered = [...summary.statuses].sort((left, right) => {
    const leftEmergency = isEmergencyGoal(left.goal) ? 0 : 1
    const rightEmergency = isEmergencyGoal(right.goal) ? 0 : 1
    if (leftEmergency !== rightEmergency) return leftEmergency - rightEmergency
    const leftTarget = left.goal.target_date ?? '9999-12'
    const rightTarget = right.goal.target_date ?? '9999-12'
    if (leftTarget !== rightTarget) return leftTarget.localeCompare(rightTarget)
    if (Math.abs(left.requiredMonthly - right.requiredMonthly) > 0.005) {
      return right.requiredMonthly - left.requiredMonthly
    }
    return left.goal.name.localeCompare(right.goal.name)
  })

  let pool = availableSurplus
  const entries: AutoPlanEntry[] = ordered.map((status) => {
    const requiredMonthly = status.remaining > 0 ? status.requiredMonthly : 0
    const recommendedMonthly = Math.min(requiredMonthly, pool)
    pool -= recommendedMonthly
    return {
      goalId: status.goal.id,
      name: status.goal.name,
      kind: goalKind(status.goal),
      targetDate: status.goal.target_date,
      remaining: status.remaining,
      requiredMonthly,
      currentMonthly: Math.max(0, status.goal.monthly_contribution),
      recommendedMonthly,
    }
  })

  return {
    availableSurplus,
    entries,
    totalRecommended: entries.reduce((sum, entry) => sum + entry.recommendedMonthly, 0),
    unmetMonthly: entries.reduce(
      (sum, entry) => sum + Math.max(0, entry.requiredMonthly - entry.recommendedMonthly),
      0,
    ),
  }
}
