<script setup lang="ts">
import type { TableColumn, TableRow } from '@paqtdesign/core/components/table'
import type { InboxItem, InboxOverview, InboxTask, ItemKind, TaskStatus } from '#shared/types/inbox'
import type { InboxGroup } from '#shared/types/inbox-groups'

useHead({ title: 'Inbox · Repo Dashboard' })

const { data, error, refresh } = await useFetch<InboxOverview>('/api/inbox')

let timer: ReturnType<typeof setInterval> | undefined
function onVisible() {
  if (!document.hidden) void refresh()
}
onMounted(() => {
  timer = setInterval(refresh, 20000)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisible)
})

// Header menu: close items whose PRs/branches are gone now, instead of at the next 5-minute check.
const checking = ref(false)
const checked = ref<string | null>(null)
async function checkNow() {
  checking.value = true
  try {
    const r = await $fetch<{ ok: boolean, output: string }>('/api/inbox', { method: 'POST', body: { action: 'check' }, headers: { 'X-LSS-Action': '1' } })
    checked.value = r.ok ? `Checked: ${r.output}.` : `The check failed: ${r.output}`
    await refresh()
  }
  catch (e) {
    checked.value = (e as Error).message
  }
  finally {
    checking.value = false
  }
}

const busy = ref(false)
const actionError = ref<string | null>(null)
async function act(body: Record<string, unknown>) {
  busy.value = true
  actionError.value = null
  try {
    await $fetch('/api/inbox', { method: 'POST', body, headers: { 'X-LSS-Action': '1' } })
    await refresh()
  }
  catch (e) {
    actionError.value = (e as Error).message
  }
  finally {
    busy.value = false
  }
}
const tomorrow = () => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(8, 0, 0, 0)
  return d.toISOString().replace(/\.\d+Z$/, 'Z')
}

const tasks = computed(() => data.value?.tasks ?? [])
// Items held in a chat (held_since) are not shown anywhere; the status service already leaves them out of needs_you.
const allNeedsYou = computed(() => tasks.value.flatMap(task => task.items.map(item => ({ item, task }))).filter(({ item }) => item.needs_you && !item.held_since))

// Sessions that asked something in their chat that Ricardo hasn't answered there yet: one quiet line, no cards.
const waitingInChat = computed(() => data.value?.waitingInChat ?? [])
const waitingLine = computed(() => {
  const n = waitingInChat.value.map(w => w.session)
  if (!n.length) return ''
  if (n.length === 1) return `Session ${n[0]} is waiting for you in its chat`
  return `Sessions ${n.slice(0, -1).join(', ')} and ${n.at(-1)} are waiting for you in their chat`
})

// The open items that wait for Ricardo, per group (the grouping is data, kept next to the work tree's). Status notes (fyi) are gone.
const { data: groupData } = useFetch<{ groups: InboxGroup[] }>('/api/inbox-groups', { server: false, lazy: true })
// Nothing is shown before the groups are known, so the items do not flash under "Other" first.
const sections = computed(() => (groupData.value ? groupInbox(allNeedsYou.value, groupData.value.groups) : []))
const needsCount = computed(() => sections.value.reduce((n, s) => n + s.entries.length, 0))
const cards = computed(() => data.value?.cards ?? [])
const cardTitle = (id: number | null | undefined) => (id == null ? null : cards.value.find(c => c.id === id)?.title ?? null)
const snoozed = computed(() => tasks.value.flatMap(t => t.items).filter(i => i.status === 'snoozed' && i.snooze_until && Date.parse(i.snooze_until) > Date.now()).length)

// Folded sections are remembered in this browser; all start open.
const FOLD_KEY = 'repo-dashboard:inbox-folded'
const folded = ref<Set<string>>(new Set())
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as unknown
    if (Array.isArray(saved)) folded.value = new Set(saved.filter((x): x is string => typeof x === 'string'))
  }
  catch {
    // Storage can be blocked; every section starts open then.
  }
})
function setOpen(id: string, open: boolean) {
  const next = new Set(folded.value)
  if (open) next.delete(id)
  else next.add(id)
  folded.value = next
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...next]))
  }
  catch {
    // Not remembered this time.
  }
}

// The table of a section: one row per item, sortable per column; the answer opens the item in a slideover.
const COLUMNS: TableColumn[] = [
  { id: 'id', accessorKey: 'id', header: 'Item', enableSorting: true },
  { id: 'kind', accessorFn: (row: TableRow) => `${row.critical ? 0 : 1}${row.kind}`, header: 'Kind', enableSorting: true },
  { id: 'title', accessorKey: 'title', header: 'Title', enableSorting: true },
  { id: 'task', accessorKey: 'task', header: 'Task', enableSorting: true },
  { id: 'age', accessorKey: 'created', header: 'Age', enableSorting: true },
  { id: 'answer', accessorFn: () => '', header: '', meta: { headerLabel: 'Answer' } },
]
const KIND_LABEL: Record<ItemKind, string> = { decision: 'Decision', question: 'Question', conflict: 'Conflict', review: 'Review', fyi: 'FYI' }
const rowsOf = (entries: InboxEntry[]) => entries.map(({ item, task }) => ({ id: item.id, kind: item.kind, critical: item.severity === 'critical', title: item.title, task: task.id, session: task.session, created: item.created }))
const selected = ref<InboxEntry | null>(null)
const detailOpen = ref(false)
function openItem(id: number) {
  selected.value = allNeedsYou.value.find(e => e.item.id === id) ?? null
  detailOpen.value = selected.value !== null
}
async function answerSelected(item: InboxItem, answer: string, backlog: boolean) {
  await act({ action: 'answer', id: item.id, answer, backlog })
  if (!actionError.value) detailOpen.value = false
}

// Links to a card (/inbox#I-374, from item text, handoffs, other pages): after the data is there, scroll it into view below
// the sticky header (.inbox-anchor), highlight it for a moment, and say why when it has no card on the page.
const route = useRoute()
const anchorNotice = ref<string | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function flashCard(card: HTMLElement) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  card.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  card.classList.add('inbox-anchor-flash')
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => card.classList.remove('inbox-anchor-flash'), 2400)
}
async function goToItem(hash: string) {
  // /inbox#task-231 (from the work tree): the task's card in the task list.
  const taskId = /^#task-(\d+)$/.exec(hash)?.[1]
  if (taskId && data.value) {
    await nextTick()
    const taskCard = document.getElementById(`task-${taskId}`)
    if (taskCard) flashCard(taskCard)
    return
  }
  const id = itemFromHash(hash)
  if (id === null || !data.value || !groupData.value) return
  const section = sections.value.find(sec => sec.entries.some(e => e.item.id === id))
  if (!section) {
    anchorNotice.value = `I-${id} does not wait for you (any more): it was answered, closed or snoozed.`
    return
  }
  anchorNotice.value = null
  setOpen(section.group.id, true)
  await nextTick()
  openItem(id)
}
function onHashChange() {
  void goToItem(window.location.hash)
}
onMounted(() => {
  void goToItem(route.hash)
  window.addEventListener('hashchange', onHashChange)
})
onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange)
  clearTimeout(flashTimer)
})
watch(() => route.hash, hash => void goToItem(hash))
// A link that was followed before the groups were there is followed now.
watch(() => groupData.value !== undefined && groupData.value !== null, (known) => {
  if (known) void goToItem(route.hash)
})

const STATUS: Record<TaskStatus, { label: string, color?: 'success' | 'warning' | 'info' | 'danger' }> = {
  working: { label: 'Working', color: 'info' },
  waiting: { label: 'Waiting for you', color: 'warning' },
  ready: { label: 'Ready to resume', color: 'info' },
  parked: { label: 'Parked, waiting for you', color: 'warning' },
  done: { label: 'Done', color: 'success' },
  dropped: { label: 'Dropped' },
}
const openTasks = computed(() => tasks.value.filter(t => t.status !== 'done' && t.status !== 'dropped'))
const closedTasks = computed(() => tasks.value.filter(t => t.status === 'done' || t.status === 'dropped'))
const openCount = (t: InboxTask) => t.needs_you

// "Add to backlog" only makes sense for a task in a loop session that keeps a backlog (the status service says which).
const canBacklog = (task: InboxTask) => data.value?.sessions.some(s => s.n === task.session && s.backlog) ?? false

// Session strip: what each session is on now.
// Session strip: what each session is on now. Reserved, pinned, loop and free come from the status service.
const sessions = computed(() => (data.value?.sessions ?? []).map(s => ({ ...s, task: tasks.value.find(t => t.id === s.task_id) })))

// Session tiles: plain words for the session's state (the status service's terms are reserved/loop/pinned/free).
type SessionTile = { n: number, status: string, reserved?: boolean | undefined, loop?: boolean | undefined, pinned?: boolean | undefined, free?: boolean | undefined, name?: string | null | undefined, task?: { title?: string | null | undefined } | null | undefined }
function sessionLabel(s: SessionTile) {
  if (s.status === 'busy') return 'Working'
  if (s.reserved || s.loop) return 'Fixed role'
  if (s.pinned) return 'Kept for you'
  if (s.free) return 'Free'
  return s.status === 'not running' ? 'Not running' : 'Idle'
}
function sessionHint(s: SessionTile) {
  if (s.reserved || s.loop) return 'Has a fixed role (like the product owner or the assistant); never handed other work'
  if (s.pinned) return 'Kept for your own work; the inbox does not hand it other work'
  if (s.free) return 'Free: the inbox may hand it a waiting task'
  return ''
}
// The session's own name repeats its number ("6 - I-516 pr261 review"): show only the part after it.
function sessionTitle(s: SessionTile) {
  const own = s.task?.title && s.task.title !== 'Untitled task' ? s.task.title : ''
  const title = own || s.name?.replace(new RegExp(`^${s.n}\\s*-\\s*`), '') || ''
  return title || 'No task yet'
}
</script>

<template>
  <div class="min-h-screen">
    <a
      class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-10 focus:bg-foreground focus:p-3 focus:text-background"
      href="#main-content"
    >Skip to content</a>

    <AppHeader
      title="Inbox"
      :items="[{ id: 'check', label: checking ? 'Checking…' : 'Check for closed PRs now', icon: 'lucide:git-pull-request-closed', disabled: checking }]"
      @select="checkNow"
    >
      <template #subtitle>
        {{ needsCount }} need you · {{ openTasks.length }} open tasks<template v-if="snoozed">
          · {{ snoozed }} snoozed
        </template>
      </template>
    </AppHeader>

    <main
      id="main-content"
      class="mx-auto flex w-full max-w-[84rem] flex-col gap-12 px-4 py-8 sm:px-8"
    >
      <p
        v-if="checked"
        role="status"
        class="text-sm text-foreground-muted"
      >
        {{ checked }}
      </p>
      <p
        v-if="error || (data && !data.available) || actionError"
        role="alert"
        class="text-danger-text"
      >
        {{ actionError ?? data?.error ?? error?.message }}
      </p>

      <section
        aria-labelledby="sessions-heading"
        class="flex flex-col gap-4"
      >
        <h2
          id="sessions-heading"
          class="section-title"
        >
          Sessions
        </h2>
        <p class="-mt-2 text-sm text-foreground-muted">
          New work goes to a free session. Sessions kept for you or with a fixed role are never handed other work.
        </p>
        <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <li
            v-for="s in sessions"
            :key="s.n"
            class="flex flex-col gap-1 rounded-surface border border-border bg-surface p-3 text-sm"
          >
            <div class="flex items-baseline justify-between gap-2">
              <span class="font-semibold">Session {{ s.n }}</span>
              <span
                class="text-xs"
                :class="s.status === 'busy' ? 'text-info-text' : s.free ? 'text-success-text' : 'text-foreground-muted'"
                :title="sessionHint(s)"
              >{{ sessionLabel(s) }}</span>
            </div>
            <span class="line-clamp-2 text-xs text-foreground-muted"><LinkedText :text="sessionTitle(s)" /></span>
            <span
              v-for="a in s.activity"
              :key="a.kind"
              class="text-xs font-semibold text-info-text"
            >{{ a.kind === 'worker' ? `Worker: ${a.label}` : 'Research running' }}<template v-if="a.since">
              · <RelativeTime :at="a.since" />
            </template></span>
            <button
              v-if="!s.reserved"
              type="button"
              class="self-start text-xs underline"
              :disabled="busy"
              :aria-pressed="s.pinned"
              :title="s.pinned ? 'Let the inbox hand this session other work again' : 'Keep this session for your own work: the inbox will not hand it other work'"
              @click="act({ action: 'pin', session: s.n, pinned: !s.pinned })"
            >
              {{ s.pinned ? 'Release for other work' : 'Keep for me' }}
            </button>
          </li>
        </ul>
      </section>

      <section
        aria-labelledby="needs-heading"
        class="flex flex-col gap-6"
      >
        <h2
          id="needs-heading"
          class="section-title"
        >
          Needs you <span class="font-normal text-foreground-muted">({{ needsCount }})</span>
        </h2>
        <PDSCallout
          v-if="waitingLine"
          appearance="subtle"
          color="info"
          icon="lucide:message-circle-question"
          :heading="waitingLine"
          data-testid="waiting-in-chat"
        >
          <template #description>
            <span class="text-sm">
              Answer there. What is still open shows up here 15 minutes after your last message in that chat.
              <template
                v-for="(w, i) in waitingInChat"
                :key="w.session"
              >
                {{ i ? '·' : '' }} Session {{ w.session }} asked <RelativeTime :at="w.since" />,
                <template v-if="w.until">shows here <RelativeTime :at="w.until" /></template>
                <template v-else>shows here once it has finished working</template>
              </template>
            </span>
          </template>
        </PDSCallout>
        <p
          v-if="anchorNotice"
          role="status"
          class="text-sm text-foreground-muted"
          data-testid="anchor-notice"
        >
          {{ anchorNotice }}
        </p>
        <p
          v-if="!sections.length"
          class="text-sm text-foreground-muted"
        >
          Nothing waits for you.
        </p>
        <section
          v-for="sec in sections"
          :id="`group-${sec.group.id}`"
          :key="sec.group.id"
          class="flex flex-col gap-2"
          :aria-labelledby="`group-${sec.group.id}-heading`"
          :data-testid="`inbox-group-${sec.group.id}`"
        >
          <PDSCollapsible
            :open="!folded.has(sec.group.id)"
            @update:open="(open: boolean) => setOpen(sec.group.id, open)"
          >
            <template #trigger>
              <span class="flex flex-col items-start gap-0.5 text-left">
                <span
                  :id="`group-${sec.group.id}-heading`"
                  class="font-semibold"
                >{{ sec.group.title }} <span class="font-normal text-foreground-muted">({{ sec.entries.length }})</span></span>
                <span
                  v-if="sec.group.clear"
                  class="text-sm font-normal text-foreground-muted"
                >To clear: {{ sec.group.clear }}</span>
              </span>
            </template>
            <PDSTable
              size="sm"
              :caption="sec.group.title"
              :columns="COLUMNS"
              :data="rowsOf(sec.entries)"
              :get-row-id="(row: TableRow) => `I-${row.id}`"
            >
              <template #id-cell="{ row }">
                <button
                  type="button"
                  class="font-mono text-sm underline"
                  @click="openItem(Number(row.id))"
                >
                  I-{{ row.id }}
                </button>
              </template>
              <template #kind-cell="{ row }">
                <PDSBadge
                  size="sm"
                  :appearance="row.critical ? 'solid' : 'subtle'"
                  :color="row.critical ? 'danger' : row.kind === 'conflict' ? 'danger' : row.kind === 'review' ? 'info' : 'warning'"
                >
                  {{ row.critical ? 'Critical ' : '' }}{{ KIND_LABEL[row.kind as ItemKind] }}
                </PDSBadge>
              </template>
              <template #task-cell="{ row }">
                <span class="whitespace-nowrap">
                  <NuxtLink
                    :to="`/inbox#task-${row.task}`"
                    class="underline"
                  >T-{{ row.task }}</NuxtLink><template v-if="row.session"> · session {{ row.session }}</template>
                </span>
              </template>
              <template #age-cell="{ row }">
                <RelativeTime :at="String(row.created)" />
              </template>
              <template #answer-cell="{ row }">
                <PDSButton
                  size="sm"
                  appearance="outlined"
                  @click="openItem(Number(row.id))"
                >
                  Answer<span class="sr-only"> I-{{ row.id }}</span>
                </PDSButton>
              </template>
            </PDSTable>
          </PDSCollapsible>
        </section>
      </section>

      <PDSSlideover
        v-model:open="detailOpen"
        data-testid="inbox-detail"
      >
        <InboxItemCard
          v-if="selected"
          :item="selected.item"
          :task="selected.task"
          :busy="busy"
          :can-backlog="canBacklog(selected.task)"
          :card-title="cardTitle(selected.item.card_id)"
          @answer="(answer: string, backlog: boolean) => answerSelected(selected!.item, answer, backlog)"
          @close="act({ action: 'close', id: selected.item.id }).then(() => (detailOpen = false))"
          @snooze="act({ action: 'snooze', id: selected.item.id, until: tomorrow() }).then(() => (detailOpen = false))"
        />
      </PDSSlideover>

      <section
        aria-labelledby="tasks-heading"
        class="flex flex-col gap-4"
      >
        <h2
          id="tasks-heading"
          class="section-title"
        >
          Tasks
        </h2>
        <ul class="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <li
            v-for="t in openTasks"
            :id="`task-${t.id}`"
            :key="t.id"
            class="inbox-anchor"
            :data-testid="`task-${t.id}`"
          >
            <PDSCard
              appearance="outlined"
              class="h-full"
            >
              <div class="flex h-full flex-col gap-2">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <p class="text-xs text-foreground-muted">
                      <span class="font-mono font-semibold text-foreground">T-{{ t.id }}</span>
                      · session {{ t.session ?? '?' }} · updated <RelativeTime :at="t.updated" /><template v-if="openCount(t)">
                        · {{ openCount(t) }} for you
                      </template>
                    </p>
                    <h3 class="font-semibold">
                      <LinkedText :text="t.title" />
                    </h3>
                  </div>
                  <PDSBadge
                    size="sm"
                    appearance="subtle"
                    :color="STATUS[t.status]?.color"
                  >
                    {{ STATUS[t.status]?.label ?? t.status }}
                  </PDSBadge>
                </div>
                <p
                  v-if="t.asked"
                  class="text-sm"
                >
                  <span class="text-foreground-muted">Asked:</span> <LinkedText :text="t.asked" />
                </p>
                <details class="text-sm">
                  <summary class="cursor-pointer text-foreground-muted">
                    Done, where, open
                  </summary>
                  <!-- eslint-disable vue/no-v-html -- renderHandoff escapes everything first -->
                  <div
                    class="mt-2 flex flex-col gap-0.5"
                    v-html="renderHandoff(t.handoff)"
                  />
                  <!-- eslint-enable vue/no-v-html -->
                </details>
                <p
                  v-if="t.attachments?.length"
                  class="flex flex-wrap gap-x-3 gap-y-1 text-sm"
                >
                  <span class="text-foreground-muted">Attached:</span>
                  <NuxtLink
                    v-for="a in t.attachments"
                    :key="a.id"
                    :to="`/attachments/${a.id}`"
                    class="underline"
                  >A-{{ a.id }} {{ a.title }}</NuxtLink>
                </p>
                <p
                  v-if="t.next"
                  class="text-sm"
                >
                  <span class="text-foreground-muted">Next:</span> <LinkedText :text="t.next" />
                </p>
                <div class="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-sm">
                  <a
                    v-if="t.pr_url"
                    :href="t.pr_url"
                    target="_blank"
                    rel="noopener"
                    class="underline"
                  >Main PR</a>
                  <span
                    v-if="t.branch"
                    class="font-mono text-xs text-foreground-muted"
                  >{{ t.repo ? `${t.repo}: ` : '' }}{{ t.branch }}</span>
                  <button
                    type="button"
                    class="ml-auto text-xs underline"
                    :disabled="busy"
                    @click="act({ action: 'task-close', id: t.id, status: 'done' })"
                  >
                    Mark done
                  </button>
                </div>
              </div>
            </PDSCard>
          </li>
        </ul>
        <details
          v-if="closedTasks.length"
          class="text-sm"
        >
          <summary class="cursor-pointer text-foreground-muted">
            {{ closedTasks.length }} recently closed
          </summary>
          <ul class="mt-2 flex flex-col gap-1">
            <li
              v-for="t in closedTasks"
              :key="t.id"
            >
              T-{{ t.id }} · session {{ t.session }} · <LinkedText :text="t.title" /> · {{ STATUS[t.status]?.label }}<template v-if="t.closed_note">
                (<LinkedText :text="t.closed_note" />)
              </template>
            </li>
          </ul>
        </details>
      </section>
    </main>
  </div>
</template>
