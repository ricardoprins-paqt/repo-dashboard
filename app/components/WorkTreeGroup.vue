<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import type { NodeProps } from '@vue-flow/core'
import type { LayoutGroup } from '~/utils/work-tree-layout'

/** The box behind a grid of leaves: what is in it, how many wait for Ricardo, and "show N more" / "show fewer". */
const props = defineProps<NodeProps<LayoutGroup>>()
const toggle = inject<(id: string) => void>('workTreeToggle', () => {})
const group = computed(() => props.data)
const canToggle = computed(() => group.value.hidden > 0 || group.value.expanded)
</script>

<template>
  <div
    class="work-group"
    :class="{ 'work-group--waits': group.waiting > 0 }"
    :data-testid="`work-node-${group.id}`"
  >
    <Handle
      type="target"
      :position="Position.Top"
      class="work-group__handle"
    />
    <p class="work-group__title">
      {{ group.total }} {{ group.noun }}<template v-if="group.waiting">
        · <strong>{{ group.waiting }} wait for you</strong>
      </template>
    </p>
    <div
      v-if="canToggle"
      class="work-group__footer"
    >
      <button
        type="button"
        class="work-group__toggle"
        :aria-expanded="group.expanded"
        @click="toggle(group.id)"
      >
        {{ group.expanded ? 'Show fewer' : `Show ${group.hidden} more` }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.work-group {
  box-sizing: border-box;
  position: relative;
  width: 100%;
  height: 100%;
  border: 1px dashed var(--pds-color-border-hover);
  border-radius: 0.75rem;
  background: color-mix(in oklab, var(--pds-color-neutral-muted) 60%, transparent);
}

.work-group--waits { border-color: var(--pds-color-brand); }

.work-group__title {
  margin: 0;
  padding: 0.5rem 0.75rem;
  color: var(--pds-color-foreground-muted);
  font-size: 0.75rem;
  font-weight: 600;
}

.work-group__title strong { color: var(--pds-color-foreground); }

.work-group__footer {
  position: absolute;
  inset-inline: 0;
  inset-block-end: 0;
  display: flex;
  justify-content: center;
  padding: 0.5rem;
}

.work-group__toggle {
  padding: 0.25rem 0.75rem;
  border: 1px solid var(--pds-color-border-hover);
  border-radius: 999px;
  background: var(--pds-color-surface);
  color: var(--pds-color-foreground);
  font-size: 0.75rem;
  cursor: pointer;
}

.work-group__toggle:hover { background: var(--pds-color-neutral-muted); }
.work-group__toggle:focus-visible { outline: 2px solid var(--pds-color-brand); outline-offset: 2px; }

.work-group__handle {
  inline-size: 8px;
  block-size: 8px;
  border: 0;
  opacity: 0;
}
</style>
