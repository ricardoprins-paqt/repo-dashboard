<script setup lang="ts">
import type { TableColumn } from '@paqtdesign/core/components/table'
import type { UsageResponse, UsageTotals, UsageWork } from '#shared/types/usage'

/**
 * What the Claude sessions used in one week: in total, per piece of work, per session and per model. The numbers come from the
 * status service, which reads Claude Code's own transcripts. The assistant writes an analysis of every finished week.
 */
useHead({ title: 'Usage · Repo Dashboard' })

const route = useRoute()
const week = computed(() => (typeof route.query.week === 'string' ? route.query.week : undefined))
const { data, refresh } = await useFetch<UsageResponse>('/api/usage', { query: { week } })
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => void refresh(), 120000)
})
onBeforeUnmount(() => clearInterval(timer))

const view = computed(() => data.value?.view ?? null)
const around = computed(() => (view.value ? neighbours(view.value) : { previous: null, next: null }))
const total = computed(() => view.value?.total.cost ?? 0)
const change = computed(() => (view.value ? comparison(view.value.total.cost, view.value.previous.cost) : null))
const plan = computed(() => view.value?.plan.at(-1) ?? null)
const planTop = computed(() => Math.max(...(view.value?.plan ?? []).map(p => p.percent)))

const SHOWN = 15
const showAll = ref(false)
const work = computed(() => (showAll.value ? view.value?.work : view.value?.work.slice(0, SHOWN)) ?? [])

type Row = Pick<UsageTotals, 'calls' | 'cost' | 'output' | 'context' | 'subagentCost' | 'unpriced'> & { id: string, name: string, ref: string, open: boolean, sessions: string, previousCost: number }

const NUMBERS: TableColumn[] = [
  { id: 'cost', accessorKey: 'cost', header: 'Cost', enableSorting: true, meta: { align: 'end' } },
  { id: 'previousCost', accessorKey: 'previousCost', header: 'Week before', enableSorting: true, meta: { align: 'end' } },
  { id: 'subagentShare', accessorFn: row => share(Number(row.subagentCost), Number(row.cost)), header: 'By subagents', enableSorting: true, meta: { align: 'end' } },
  { id: 'calls', accessorKey: 'calls', header: 'Calls', enableSorting: true, meta: { align: 'end' } },
  { id: 'context', accessorKey: 'context', header: 'Context per call', enableSorting: true, meta: { align: 'end' } },
  { id: 'output', accessorKey: 'output', header: 'Output', enableSorting: true, meta: { align: 'end' } },
]
const columns = (name: string): TableColumn[] => [{ id: 'name', accessorKey: 'name', header: name, enableSorting: true }, ...NUMBERS]
const numbers = ({ calls, cost, output, context, subagentCost, unpriced, previousCost }: UsageTotals & { previousCost: number }) =>
  ({ calls, cost, output, context, subagentCost, unpriced, previousCost })
const workRef = (w: UsageWork) => (w.kind === 'task' ? `T-${w.id}` : '')
const tables = computed((): { id: string, title: string, name: string, rows: Row[] }[] => {
  const v = view.value
  if (!v) return []
  return [
    { id: 'work', title: 'Per task', name: 'Task', rows: work.value.map(w => ({ id: `${w.kind}-${w.id}`, name: w.title, ref: workRef(w), open: w.status !== null && w.status !== 'done', sessions: w.sessions.join(', '), ...numbers(w) })) },
    { id: 'sessions', title: 'Per session', name: 'Session', rows: v.sessions.map(s => ({ id: String(s.session), name: sessionLabel(s.session), ref: '', open: false, sessions: '', ...numbers(s) })) },
    { id: 'models', title: 'Per model', name: 'Model', rows: v.models.map(m => ({ id: m.model, name: modelLabel(m.model), ref: '', open: false, sessions: '', ...numbers(m) })) },
    { id: 'roles', title: 'Sessions and subagents', name: 'Who', rows: v.roles.map(r => ({ id: r.role, name: roleLabel(r.role), ref: '', open: false, sessions: '', ...numbers(r) })) },
  ]
})
</script>

<template>
  <div class="min-h-screen">
    <a
      class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-10 focus:bg-foreground focus:p-3 focus:text-background"
      href="#main-content"
    >Skip to content</a>
    <AppHeader title="Usage">
      <template #subtitle>
        <template v-if="view">
          Week {{ view.week.slice(6) }}, {{ formatDay(view.from) }} to {{ formatDay(view.to) }}<template v-if="view.syncedAt">
            · updated <RelativeTime :at="view.syncedAt" />
          </template>
        </template>
        <template v-else>
          What the Claude sessions use
        </template>
      </template>
    </AppHeader>
    <main
      id="main-content"
      class="mx-auto flex w-full max-w-[84rem] flex-col gap-12 px-4 py-8 sm:px-8"
    >
      <p
        v-if="data && !data.available"
        role="alert"
        class="text-danger-text"
      >
        {{ data.error }}
      </p>

      <template v-if="view">
        <section
          class="flex flex-col gap-6"
          aria-label="This week in short"
        >
          <nav
            class="flex flex-wrap gap-4 text-sm"
            aria-label="Weeks"
          >
            <NuxtLink
              v-if="around.previous"
              class="underline"
              :to="`/usage?week=${around.previous}`"
            >Week before</NuxtLink>
            <NuxtLink
              v-if="around.next"
              class="underline"
              :to="`/usage?week=${around.next}`"
            >Week after</NuxtLink>
            <NuxtLink
              v-if="!view.current"
              class="underline"
              to="/usage"
            >This week</NuxtLink>
          </nav>
          <dl class="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt class="text-sm text-foreground-muted">
                Cost at list price
              </dt>
              <dd class="text-3xl font-semibold tabular-nums">
                {{ formatCost(view.total.cost) }}
              </dd>
              <dd class="text-sm text-foreground-muted">
                <template v-if="change">
                  {{ change }} the week before{{ view.current ? ' at this point' : '' }} ({{ formatCost(view.previous.cost) }})
                </template>
                <template v-else>
                  Nothing to compare with
                </template>
              </dd>
            </div>
            <div>
              <dt class="text-sm text-foreground-muted">
                Weekly limit of the plan
              </dt>
              <dd class="text-3xl font-semibold tabular-nums">
                {{ plan ? `${view.current ? plan.percent : planTop}%` : '–' }}
              </dd>
              <dd class="text-sm text-foreground-muted">
                {{ !plan ? 'Not measured this week' : view.current ? 'used now' : 'at its highest' }}
              </dd>
            </div>
            <div>
              <dt class="text-sm text-foreground-muted">
                Spent by subagents
              </dt>
              <dd class="text-3xl font-semibold tabular-nums">
                {{ share(view.total.subagentCost, view.total.cost) }}%
              </dd>
              <dd class="text-sm text-foreground-muted">
                {{ share(view.previousWeek.subagentCost, view.previousWeek.cost) }}% the week before
              </dd>
            </div>
            <div>
              <dt class="text-sm text-foreground-muted">
                Context per call
              </dt>
              <dd class="text-3xl font-semibold tabular-nums">
                {{ formatTokens(view.total.context) }}
              </dd>
              <dd class="text-sm text-foreground-muted">
                tokens re-read every time, {{ formatTokens(view.previousWeek.context) }} the week before
              </dd>
            </div>
          </dl>
          <p
            v-if="view.total.unpriced"
            class="text-sm text-warning-text"
          >
            {{ view.total.unpriced }} calls used a model without a known price, so they are missing from the cost.
          </p>
        </section>

        <div class="grid gap-10 lg:grid-cols-3">
          <section class="flex flex-col gap-3">
            <h2 class="font-semibold">
              Cost per day
            </h2>
            <UsageBars
              :bars="dayBars(view)"
              label="Cost per day"
            />
          </section>
          <section class="flex flex-col gap-3">
            <h2 class="font-semibold">
              Weekly limit used, per day
            </h2>
            <UsageBars
              :bars="planBars(view)"
              :max="100"
              label="Weekly limit used, per day"
            />
          </section>
          <section class="flex flex-col gap-3">
            <h2 class="font-semibold">
              Cost per week
            </h2>
            <UsageBars
              :bars="weekBars(view)"
              label="Cost per week"
            />
          </section>
        </div>

        <section
          v-for="t in tables"
          :key="t.id"
          class="flex flex-col gap-3"
          :aria-labelledby="`usage-${t.id}`"
        >
          <h2
            :id="`usage-${t.id}`"
            class="font-semibold"
          >
            {{ t.title }}
          </h2>
          <div class="overflow-x-auto">
            <PDSTable
              size="sm"
              :caption="t.title"
              :columns="columns(t.name)"
              :data="t.rows"
              :get-row-id="(row: Row) => row.id"
            >
              <template #name-cell="{ row }">
                <span class="block min-w-48">
                  <NuxtLink
                    v-if="row.ref && row.open"
                    :to="`/inbox#task-${String(row.ref).slice(2)}`"
                    class="underline"
                  >{{ row.ref }}</NuxtLink><template v-else>{{ row.ref }}</template>
                  {{ row.name }}
                  <span
                    v-if="row.sessions"
                    class="text-foreground-muted"
                  >· session {{ row.sessions }}</span>
                </span>
              </template>
              <template #cost-cell="{ row }">
                <span class="whitespace-nowrap tabular-nums">{{ row.unpriced === row.calls ? 'no price' : formatCost(row.cost) }} <span class="text-foreground-muted">{{ share(row.cost, total) }}%</span></span>
              </template>
              <template #previousCost-cell="{ row }">
                <span class="tabular-nums">{{ row.previousCost ? formatCost(row.previousCost) : '–' }}</span>
              </template>
              <template #subagentShare-cell="{ row }">
                <span class="tabular-nums">{{ row.subagentCost ? `${share(row.subagentCost, row.cost)}%` : '–' }}</span>
              </template>
              <template #calls-cell="{ row }">
                <span class="tabular-nums">{{ row.calls.toLocaleString('en-US') }}</span>
              </template>
              <template #context-cell="{ row }">
                <span class="tabular-nums">{{ formatTokens(row.context) }}</span>
              </template>
              <template #output-cell="{ row }">
                <span class="tabular-nums">{{ formatTokens(row.output) }}</span>
              </template>
            </PDSTable>
          </div>
          <p
            v-if="t.id === 'work' && view.work.length > SHOWN"
          >
            <PDSButton
              size="sm"
              appearance="outlined"
              @click="showAll = !showAll"
            >
              {{ showAll ? `Show the top ${SHOWN}` : `Show all ${view.work.length}` }}
            </PDSButton>
          </p>
        </section>

        <section class="flex max-w-[60rem] flex-col gap-3">
          <h2 class="font-semibold">
            Weekly analyses
          </h2>
          <ul v-if="view.reports.length">
            <li
              v-for="path in view.reports"
              :key="path"
            >
              <NuxtLink
                class="underline"
                :to="fileHref(path)"
              >{{ path.split('/').pop()?.replace('.md', '') }}</NuxtLink>
            </li>
          </ul>
          <p
            v-else
            class="text-sm text-foreground-muted"
          >
            None yet. Session 3 writes one every Monday about the week before.
          </p>
        </section>

        <section class="flex max-w-[60rem] flex-col gap-3 text-sm text-foreground-muted">
          <h2 class="font-semibold text-foreground">
            How this is counted
          </h2>
          <p>
            You pay a fixed subscription, so the dollars are not a bill: they are what the same tokens cost at Anthropic's list price.
            That makes models and kinds of tokens comparable. What counts for you is the weekly limit.
          </p>
          <p>
            "Context per call" is how much a session re-reads on every step; a long conversation makes every step more expensive.
            A call belongs to the task its conversation was on at that moment. Conversations from before the task cards show under their own name.
          </p>
        </section>
      </template>
    </main>
  </div>
</template>
