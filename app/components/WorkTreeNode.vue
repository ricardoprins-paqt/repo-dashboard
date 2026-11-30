<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import type { NodeProps } from '@vue-flow/core'
import type { WorkLink, WorkNode, WorkNodeKind } from '#shared/types/work-tree'

/**
 * One node of the work tree: what it is, its title, who and how old, a clear mark when it waits for Ricardo, and a visible link
 * for everything it refers to (the item, the task, the PRs, a card's own links).
 */
const props = defineProps<NodeProps<WorkNode>>()

const KIND: Record<WorkNodeKind, { label: string, color: 'warning' | 'danger' | 'info' | undefined }> = {
  card: { label: 'Card', color: undefined },
  task: { label: 'Task', color: undefined },
  pr: { label: 'PR', color: 'info' },
  decision: { label: 'Decision', color: 'warning' },
  question: { label: 'Question', color: 'warning' },
  review: { label: 'Review', color: 'info' },
  conflict: { label: 'Conflict', color: 'danger' },
}

const NuxtLink = resolveComponent('NuxtLink')
const toggle = inject<(id: string) => void>('workTreeToggle', () => {})
const hide = inject<(node: WorkNode) => void>('workTreeHide', () => {})
const node = computed(() => props.data)
const kind = computed(() => KIND[node.value.kind])
/** The title opens the thing the node is about: the PR on GitHub, the item or task or card in the dashboard. */
const titleLink = computed<WorkLink>(() => ({ label: node.value.title, url: node.value.url, route: node.value.route }))
const hasTitleLink = computed(() => titleLink.value.url !== null || titleLink.value.route !== null)
const cardCounts = computed(() => {
  const n = node.value
  if (n.kind !== 'card') return null
  const things = n.status === 'reviews' || n.status === 'mine' || n.status === 'repo'
    ? `${n.prs} ${n.prs === 1 ? 'PR' : 'PRs'}`
    : `${n.tasks} ${n.tasks === 1 ? 'task' : 'tasks'}`
  return n.waiting ? `${things} · ${n.waiting} wait for you` : `${things} · nothing waits for you`
})
const statusLabel = computed(() => ({ focused: 'Focused', parked: 'Parked', none: '', reviews: '', mine: '', repo: '' } as Record<string, string>)[node.value.status ?? ''] ?? '')
</script>

<template>
  <div
    class="work-node"
    :class="[
      `work-node--${node.kind}`,
      { 'work-node--waits': node.waitsForYou, 'work-node--critical': node.critical, 'work-node--muted': node.muted, 'work-node--external': node.external },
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
          v-if="node.critical"
          size="sm"
          color="danger"
        >
          Critical
        </PDSBadge>
        <PDSBadge
          v-if="node.waitsForYou"
          size="sm"
          color="brand"
        >
          Waits for you
        </PDSBadge>
        <span
          v-if="node.external"
          class="work-node__meta"
        >someone else's</span>
      </span>
      <component
        :is="titleLink.url !== null ? 'a' : NuxtLink"
        v-if="hasTitleLink"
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
        v-if="node.subtitle || node.since"
        class="work-node__meta"
      >{{ node.subtitle }}<template v-if="node.subtitle && node.since"> · </template><template v-if="node.since">{{ relativeTime(node.since) }}</template></span>
      <button
        v-if="node.hideStamp"
        type="button"
        class="work-node__hide"
        :title="`Not for me: hide ${node.title} until it changes`"
        @click="hide(node)"
      >
        Not for me
      </button>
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
          <NuxtLink
            v-else-if="l.route"
            :to="l.route"
            class="work-link"
          >{{ l.label }}</NuxtLink>
        </template>
        <span
          v-if="node.count > node.links.filter(x => x.label.startsWith('I-')).length && node.count > 1"
          class="work-node__meta"
        >+{{ node.count - node.links.filter(x => x.label.startsWith('I-')).length }} more in the inbox</span>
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
  box-sizing: border-box;
  width: 100%;
  min-height: 100%;
  border: 1px solid var(--pds-color-border);
  border-inline-start-width: 4px;
  border-radius: 0.5rem;
  background: var(--pds-color-surface);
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
  background: var(--pds-color-neutral-muted);
  border-inline-start-color: var(--pds-color-foreground);
}

.work-node--task { border-inline-start-color: var(--pds-color-border-hover); }
.work-node--pr { border-inline-start-color: var(--pds-color-info); }
.work-node--decision,
.work-node--question { border-inline-start-color: var(--pds-color-warning); }
.work-node--review { border-inline-start-color: var(--pds-color-info); }
.work-node--conflict { border-inline-start-color: var(--pds-color-danger); }

/* What waits for Ricardo: a thick brand outline on every side, so it stands out from afar. */
.work-node--waits {
  border-color: var(--pds-color-brand);
  box-shadow: 0 0 0 2px var(--pds-color-brand);
}

.work-node--critical {
  border-color: var(--pds-color-danger);
  box-shadow: 0 0 0 2px var(--pds-color-danger);
}

.work-node--muted:not(.work-node--waits):not(.work-node--critical) { opacity: 0.75; }
.work-node--external { border-style: dashed; }

.work-handle {
  inline-size: 8px;
  block-size: 8px;
  background: var(--pds-color-border-hover);
  border: 0;
  opacity: 0;
}
</style>
