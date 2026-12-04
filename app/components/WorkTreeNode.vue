<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import type { NodeProps } from '@vue-flow/core'
import type { WorkLink, WorkNode, WorkNodeItem, WorkNodeKind } from '#shared/types/work-tree'

/**
 * One node of the work tree: what it is, its title, who and how old, a clear mark when it waits for Ricardo, and a visible link
 * for everything it refers to (the item, the task, the PRs, a card's own links).
 */
const props = defineProps<NodeProps<WorkNode>>()

const KIND: Record<WorkNodeKind, { label: string, color: 'warning' | 'danger' | 'info' | undefined }> = {
  card: { label: 'Card', color: undefined },
  repo: { label: 'Repo', color: undefined },
  pr: { label: 'PR', color: 'info' },
  group: { label: 'Topic', color: undefined },
  item: { label: 'Decision', color: 'warning' },
  release: { label: 'Release', color: 'warning' },
}
const ROWS_SHOWN = 3

const NuxtLink = resolveComponent('NuxtLink')
const toggle = inject<(id: string) => void>('workTreeToggle', () => {})
const openItem = inject<(item: WorkNodeItem) => void>('workTreeOpenItem', () => {})
// A link to an inbox item (`/inbox#I-12`) opens the item in a slideover here, instead of leaving the tree.
const openInboxItem = inject<(id: number) => void>('workTreeOpenInboxItem', () => {})
function inboxLink(route: string | null) {
  return itemFromHash(route?.replace(/^\/inbox/, '') ?? null)
}
function followRoute(route: string | null) {
  const id = inboxLink(route)
  if (id !== null) openInboxItem(id)
}
/** Confirms (true) or rejects (false) an item the AI proposed. */
const decide = inject<(node: WorkNode, confirmed: boolean) => void>('workTreeProposal', () => {})
const add = inject<(node: WorkNode) => void>('workTreeAdd', () => {})
const itemsLive = inject<Ref<boolean>>('workTreeItemsLive', ref(false))
const hide = inject<(node: WorkNode) => void>('workTreeHide', () => {})
const topics = inject<Ref<Array<{ id: string, title: string }>>>('workTreeTopics', ref([]))
const attach = inject<(ref: string, topic: string) => void>('workTreeAttach', () => {})
function onAttach(event: Event) {
  const select = event.target as HTMLSelectElement
  if (node.value.attach && select.value) attach(node.value.attach, select.value)
  select.value = ''
}
const node = computed(() => props.data)
/** A decision or question node: its title opens the answer slideover. */
const item = computed(() => (node.value.kind === 'item' ? (node.value.items[0] ?? null) : null))
const ITEM_KIND = { decision: 'Decision', question: 'Question', review: 'Review', conflict: 'Conflict', fyi: 'FYI' } as const
const WORK_TYPE_LABEL: Record<string, string> = { decision: 'Decision', question: 'Question', review: 'Review', conflict: 'Conflict', task: 'Running' }
/** An item node is labelled by its work item's type (a follow-up review is not a decision), else by the inbox item's kind. */
const kind = computed(() => {
  if (node.value.kind !== 'item') return KIND[node.value.kind]
  const type = node.value.workType ? WORK_TYPE_LABEL[node.value.workType] : undefined
  if (node.value.workType === 'task') return { label: 'Running', color: undefined }
  if (type) return { ...KIND.item, label: type }
  return item.value ? { ...KIND.item, label: ITEM_KIND[item.value.kind] } : KIND.item
})
/** The title opens the thing the node is about: the PR on GitHub, the item or task or card in the dashboard. */
const titleLink = computed<WorkLink>(() => ({ label: node.value.title, url: node.value.url, route: node.value.route }))
const hasTitleLink = computed(() => titleLink.value.url !== null || titleLink.value.route !== null)
const cardCounts = computed(() => {
  const n = node.value
  if (n.kind === 'pr' || n.kind === 'item') return null
  const things = n.kind === 'repo' || n.kind === 'group' || n.status === 'reviews' || n.status === 'mine'
    ? `${n.prs} ${n.prs === 1 ? 'PR' : 'PRs'}`
    : `${n.tasks} ${n.tasks === 1 ? 'task' : 'tasks'} · ${n.prs} ${n.prs === 1 ? 'PR' : 'PRs'}`
  return n.waiting ? `${things} · ${n.waiting} wait for you` : `${things} · nothing waits for you`
})
/** A merged PR: purple (the dashboard's own colour, app/assets/css/tailwind.css); a closed one stays grey. */
const merged = computed(() => node.value.kind === 'pr' && node.value.done?.what === 'Merged')
/** The footer of a PR names its author only: repo and number are in the link below it, and nothing is said twice. */
const subtitle = computed(() => (node.value.kind === 'pr' ? node.value.subtitle?.replace(/^\S+ #\d+( · )?/, '') : node.value.subtitle) ?? '')
const doneDate = (at: string) => (at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'an unknown day')
const reviewLabel = computed(() => ({ APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', REVIEW_REQUIRED: 'Review needed' } as Record<string, string>)[node.value.review ?? ''] ?? '')
const statusLabel = computed(() => ({ focused: 'Focused', parked: 'Parked', none: '', reviews: '', mine: '', repo: '' } as Record<string, string>)[node.value.status ?? ''] ?? '')
</script>

<template>
  <div
    class="work-node"
    :class="[
      `work-node--${node.kind}`,
      { 'work-node--done': node.done !== null, 'work-node--merged': merged, 'work-node--waits': node.waitsForYou, 'work-node--critical': node.critical, 'work-node--muted': node.muted, 'work-node--draft': node.draft === true, 'work-node--external': node.external },
    ]"
    :data-testid="`work-node-${node.id}`"
  >
    <Handle
      type="target"
      :position="Position.Top"
      class="work-handle"
    />
    <div class="work-node__body">
      <span class="work-node__top">
        <PDSBadge
          size="sm"
          appearance="subtle"
          :color="kind.color"
        >
          {{ kind.label }}
        </PDSBadge>
        <PDSBadge
          v-if="statusLabel"
          size="sm"
          appearance="outlined"
        >
          {{ statusLabel }}
        </PDSBadge>
        <PDSBadge
          v-if="node.done && !(node.done.what === 'Answered' && node.done.note)"
          size="sm"
          :appearance="merged ? 'subtle' : 'outlined'"
          :class="{ 'work-badge--merged': merged }"
        >
          {{ node.done.what }}
        </PDSBadge>
        <PDSBadge
          v-if="reviewLabel"
          size="sm"
          appearance="outlined"
          :color="node.review === 'CHANGES_REQUESTED' ? 'danger' : node.review === 'APPROVED' ? 'success' : undefined"
        >
          {{ reviewLabel }}
        </PDSBadge>
        <PDSBadge
          v-if="node.critical"
          size="sm"
          color="danger"
        >
          Critical
        </PDSBadge>
        <!-- Shown by the border (dashed = draft, brand colour = your move); said here for screen readers. -->
        <span
          v-if="node.draft && !node.done"
          class="sr-only"
        >Draft</span>
        <span
          v-if="node.waitsForYou"
          class="sr-only"
        >Waits for you</span>
        <span
          v-if="node.external"
          class="work-node__meta"
        >someone else's</span>
      </span>
      <button
        v-if="item"
        type="button"
        class="work-node__title work-node__title--link nodrag nowheel nopan"
        @click="openItem(item)"
      >
        {{ node.title }}
      </button>
      <a
        v-else-if="titleLink.url === null && inboxLink(titleLink.route) !== null"
        :href="titleLink.route ?? undefined"
        class="work-node__title work-node__title--link nodrag nowheel nopan"
        @click.prevent="followRoute(titleLink.route)"
      >
        {{ node.title }}
      </a>
      <component
        :is="titleLink.url !== null ? 'a' : NuxtLink"
        v-else-if="hasTitleLink"
        :href="titleLink.url ?? undefined"
        :to="titleLink.url === null ? titleLink.route : undefined"
        :target="titleLink.url !== null ? '_blank' : undefined"
        :rel="titleLink.url !== null ? 'noopener' : undefined"
        class="work-node__title work-node__title--link"
      >
        {{ node.title }}
      </component>
      <span
        v-else
        class="work-node__title"
        :title="node.title"
      >{{ node.title }}</span>
      <span
        v-if="cardCounts"
        class="work-node__counts"
        :class="{ 'work-node__counts--waits': node.waiting > 0 }"
      >{{ cardCounts }}</span>
      <button
        v-if="node.folded > 0 || node.unfolded"
        type="button"
        class="work-node__fold"
        :aria-expanded="node.unfolded"
        @click="toggle(node.id)"
      >
        {{ node.unfolded ? 'Show fewer branches' : `Show ${node.folded} more branches` }}
      </button>
      <span
        v-if="node.merge && !node.done"
        class="work-node__merge"
        data-testid="work-node-merge"
        :title="`${node.merge.approvals} approvals`"
      >
        <span :class="{ 'work-node__ok': node.merge.approvals > 0 }">✓ {{ node.merge.approvals }}<span class="sr-only"> approvals</span></span>
      </span>
      <span
        v-if="node.done"
        class="work-node__meta work-node__reason"
        :title="node.done.note ?? undefined"
      ><template v-if="node.done.what === 'Answered' && node.done.note">Answered: {{ node.done.note }} · {{ doneDate(node.done.at) }}</template><template v-else>{{ node.done.what }} on {{ doneDate(node.done.at) }}<template v-if="node.done.note"> · {{ node.done.note }}</template></template></span>
      <span
        v-if="node.reason || node.turn"
        class="work-node__meta work-node__reason"
        data-testid="work-node-reason"
      >{{ node.reason }}<template v-if="node.reason && node.turn"> · </template><template v-if="node.turn">{{ node.turn === 'you' ? 'your turn' : node.waitingOn ? `waiting on ${node.waitingOn}` : "someone else's turn" }}</template></span>
      <span
        v-if="node.proposed"
        class="work-node__proposal nodrag nowheel nopan"
        role="group"
        :aria-label="`Proposed by the AI: ${node.title}`"
      >
        <span class="work-node__meta">Proposed by the AI</span>
        <PDSButton
          size="sm"
          @click="decide(node, true)"
        >Confirm</PDSButton>
        <PDSButton
          size="sm"
          appearance="outlined"
          @click="decide(node, false)"
        >Reject</PDSButton>
      </span>
      <span
        v-if="subtitle || node.since"
        class="work-node__meta"
      >{{ subtitle }}<template v-if="subtitle && node.since"> · </template><template v-if="node.since">{{ relativeTime(node.since) }}</template></span>
      <span
        v-if="node.hideStamp || (itemsLive && node.kind === 'pr' && !node.workItem && !node.done)"
        class="work-node__actions"
      >
        <button
          v-if="node.hideStamp"
          type="button"
          class="work-node__hide"
          :title="`Not for me: hide ${node.title} until it changes`"
          @click="hide(node)"
        >
          Not for me
        </button>
        <button
          v-if="itemsLive && node.kind === 'pr' && !node.workItem && !node.done"
          type="button"
          class="work-node__hide nodrag nowheel nopan"
          :title="`Add ${node.title} to my work`"
          @click="add(node)"
        >
          Add to my work
        </button>
      </span>
      <label
        v-if="node.attach && topics.length"
        class="work-attach nodrag nowheel"
      >
        <span class="work-node__meta">Not tied to any work. Attach to</span>
        <select
          class="work-attach__select"
          @change="onAttach"
        >
          <option value="">
            Choose a topic…
          </option>
          <option
            v-for="t in topics"
            :key="t.id"
            :value="t.id"
          >{{ t.title }}</option>
        </select>
      </label>
      <ul
        v-if="node.items.length && node.kind !== 'item'"
        class="work-node__rows"
        aria-label="Waiting for you"
      >
        <li
          v-for="row in node.items.slice(0, ROWS_SHOWN)"
          :key="row.id"
        >
          <WorkItemRow :item="row" />
        </li>
        <li
          v-if="node.items.length > ROWS_SHOWN"
          class="work-node__meta"
        >
          +{{ node.items.length - ROWS_SHOWN }} more
        </li>
      </ul>
      <ul
        v-if="node.sessions.length"
        class="work-node__rows work-node__rows--sessions"
        aria-label="Tasks"
      >
        <li
          v-for="t in node.sessions.slice(0, ROWS_SHOWN)"
          :key="t.id"
        >
          <NuxtLink
            :to="t.route"
            class="work-link"
            :title="t.title"
          >
            {{ t.session ? `Session ${t.session}` : `T-${t.id}` }} · {{ t.status }}
          </NuxtLink>
        </li>
        <li
          v-if="node.sessions.length > ROWS_SHOWN"
          class="work-node__meta"
        >
          +{{ node.sessions.length - ROWS_SHOWN }} more tasks
        </li>
      </ul>
      <span
        v-if="node.links.length"
        class="work-node__links"
        role="group"
        aria-label="Links"
      >
        <template
          v-for="l in node.links"
          :key="`${l.label}|${l.url ?? l.route}`"
        >
          <a
            v-if="l.url"
            :href="l.url"
            target="_blank"
            rel="noopener"
            class="work-link"
            :title="`${l.label} (opens in a new tab)`"
          >{{ l.label }}<span aria-hidden="true"> ↗</span></a>
          <a
            v-else-if="l.route && inboxLink(l.route) !== null"
            :href="l.route"
            class="work-link nodrag nowheel nopan"
            @click.prevent="followRoute(l.route)"
          >{{ l.label }}</a>
          <NuxtLink
            v-else-if="l.route"
            :to="l.route"
            class="work-link"
          >{{ l.label }}</NuxtLink>
        </template>
      </span>
    </div>
    <Handle
      type="source"
      :position="Position.Bottom"
      class="work-handle"
    />
  </div>
</template>

<style scoped>
.work-node {
  /* The one background of every node: variants change the border and the opacity of the content, never this. */
  --wt-node-bg: var(--pds-color-surface, Canvas);
  box-sizing: border-box;
  width: 100%;
  min-height: 100%;
  border: 1px solid var(--pds-color-border);
  border-inline-start-width: 4px;
  border-radius: 0.5rem;
  background-color: var(--wt-node-bg);
  color: var(--pds-color-foreground);
}

.work-node__body {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.5rem 0.625rem;
}

.work-node__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  min-block-size: 1.25rem;
}

.work-node__title {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.25;
  color: inherit;
  text-decoration: none;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

.work-node__title--link:hover { text-decoration: underline; }
/* The title of an item is a button: buttons centre their text, every other card aligns it to the start. */
button.work-node__title { padding: 0; border: 0; background: none; text-align: start; cursor: pointer; }

.work-node__merge {
  color: var(--pds-color-foreground-muted);
  font-size: 0.6875rem;
  font-variant-numeric: tabular-nums;
}

.work-node__ok { color: var(--pds-color-success-text, var(--pds-color-foreground)); font-weight: 600; }

.work-node__counts {
  font-size: 0.75rem;
  color: var(--pds-color-foreground-muted);
}

.work-node__counts--waits {
  color: var(--pds-color-foreground);
  font-weight: 600;
}

.work-node__meta {
  overflow: hidden;
  color: var(--pds-color-foreground-muted);
  font-size: 0.6875rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.work-node__reason { white-space: normal; }
.work-node__proposal { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; }

.work-node__links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.125rem 0.5rem;
  margin-block-start: auto;
}

.work-link {
  color: var(--pds-color-info-text, var(--pds-color-foreground));
  font-size: 0.6875rem;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.work-link:hover { text-decoration-thickness: 2px; }

.work-attach { display: flex; flex-direction: column; gap: 0.125rem; }
.work-attach__select { box-sizing: border-box; inline-size: 100%; padding: 0.125rem 0.25rem; border: 1px solid var(--pds-color-border); border-radius: 0.25rem; background: var(--pds-color-surface); color: inherit; font-size: 0.75rem; }

.work-node__fold {
  align-self: flex-start;
  padding: 0.125rem 0.625rem;
  border: 1px solid var(--pds-color-border-hover);
  border-radius: 999px;
  background: var(--pds-color-surface);
  color: var(--pds-color-foreground);
  font-size: 0.6875rem;
  cursor: pointer;
}

.work-node__actions { display: flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; }

/* Secondary actions stay out of the way until the card is pointed at or focused; on touch they stay visible. */
@media (hover: hover) {
  .work-node__actions { opacity: 0; transition: opacity 120ms ease-out; }
  .work-node:hover .work-node__actions,
  .work-node:focus-within .work-node__actions { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .work-node__actions { transition: none; }
}

.work-node__hide {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--pds-color-foreground-muted);
  font-size: 0.6875rem;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.work-node__hide:hover { color: var(--pds-color-foreground); }
.work-node__hide:focus-visible { outline: 2px solid var(--pds-color-brand); outline-offset: 2px; }

.work-node__fold:focus-visible { outline: 2px solid var(--pds-color-brand); outline-offset: 2px; }

.work-node a:focus-visible {
  outline: 2px solid var(--pds-color-brand);
  outline-offset: 1px;
}

.work-node--card {
  --wt-node-bg: var(--pds-color-neutral-muted, Canvas);
  border-inline-start-color: var(--pds-color-foreground);
}

.work-node--repo { border-inline-start-color: var(--pds-color-border-hover); }
.work-node--pr { border-inline-start-color: var(--pds-color-info); }

.work-node__rows {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* What waits for Ricardo: a thick brand outline on every side, so it stands out from afar. */
.work-node--waits {
  border-color: var(--pds-color-brand);
  box-shadow: 0 0 0 2px var(--pds-color-brand);
}

.work-node--critical {
  border-color: var(--pds-color-danger);
  box-shadow: 0 0 0 2px var(--pds-color-danger);
}

/* Finished: a solid grey border and quieter content. The node itself stays opaque, so the canvas never shows through. */
.work-node--done { border-style: solid; }
.work-node--done .work-node__body { opacity: 0.7; filter: grayscale(1); }

/* Merged: the dashboard's purple on the border and the badge, the content only a little quieter. */
.work-node--merged,
.work-node--merged.work-node--pr {
  border-color: var(--wt-merged);
}
.work-node--merged .work-node__body { opacity: 0.85; filter: none; }
.work-badge--merged {
  --pds-badge-background: var(--wt-merged-bg);
  --pds-badge-text: var(--wt-merged-text);
  --pds-badge-border-color: var(--wt-merged);
}

.work-node--muted:not(.work-node--waits):not(.work-node--critical) .work-node__body { opacity: 0.75; }
/* A draft is told apart by its dashed border and badge only. */
.work-node--draft { border-style: dashed; }

.work-handle {
  inline-size: 8px;
  block-size: 8px;
  background: var(--pds-color-border-hover);
  border: 0;
  opacity: 0;
}
</style>
