<script setup lang="ts">
import type { WorkNodeItem } from '#shared/types/work-tree'

/**
 * An open item on the node it is about, compact: kind badge and short title on one line. The text the session wrote and the answer
 * form open in the slideover of the page on a click (as on the inbox); on the decisions board the node is the item itself, so it
 * shows the detail inline.
 */
const props = defineProps<{
  item: WorkNodeItem
  /** The node is the item itself (the decisions board): the detail shows in the node, without the row. */
  always?: boolean
}>()

const LABEL = { decision: 'Decision', question: 'Question', review: 'Review', conflict: 'Conflict', fyi: 'FYI' } as const
const openItem = inject<(item: WorkNodeItem) => void>('workTreeOpenItem', () => {})
</script>

<template>
  <div
    class="work-item"
    :data-testid="`work-item-${item.id}`"
  >
    <WorkItemDetail
      v-if="always"
      :item="item"
    />
    <button
      v-else
      type="button"
      class="work-row nodrag nowheel nopan"
      :class="{ 'work-row--critical': item.critical && !item.done, 'work-row--done': item.done !== null }"
      :title="item.title"
      @click="openItem(props.item)"
    >
      <PDSBadge
        size="sm"
        appearance="outlined"
        :color="item.critical && !item.done ? 'danger' : undefined"
      >
        {{ LABEL[item.kind] }}
      </PDSBadge>
      <span class="work-row__title">{{ item.title }}</span>
    </button>
  </div>
</template>

<style scoped>
.work-item { display: flex; flex-direction: column; gap: 0.25rem; }

.work-row {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  min-inline-size: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.75rem;
  line-height: 1.3;
  text-align: start;
  cursor: pointer;
}

.work-row__title {
  min-inline-size: 0;
  overflow: hidden;
  text-decoration: underline;
  text-overflow: ellipsis;
  text-underline-offset: 2px;
  white-space: nowrap;
}

.work-row--done { color: var(--pds-color-foreground-muted); }
.work-row--critical { color: var(--pds-color-danger-text, var(--pds-color-foreground)); }
</style>
