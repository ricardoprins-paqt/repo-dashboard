<script setup lang="ts">
import type { WorkBoard, WorkEventLine } from '#shared/types/work-tree'

/** "What changed": one timeline across the boards, newest first, who did what and why; filtered per board. */
const props = defineProps<{ boards: WorkBoard[], initialBoard?: string | undefined }>()

const board = ref(props.initialBoard ?? 'all')
const { data, status, error } = await useFetch<{ events: WorkEventLine[] }>('/api/work-events', { query: { board: computed(() => (board.value === 'all' ? undefined : board.value)), limit: 150 }, lazy: true, server: false })
const events = computed(() => data.value?.events ?? [])
const options = computed(() => [{ label: 'All boards', value: 'all' }, ...props.boards.filter(b => b.id !== 'untied' && b.id !== 'decisions').map(b => ({ label: b.title, value: b.id }))])

/** Where a subject leads: a PR on GitHub, an item or task on the inbox. */
function href(subject: string): { url?: string, to?: string } {
  if (/^[\w.-]+\/[\w.-]+#\d+$/.test(subject)) return { url: `https://github.com/${subject.replace('#', '/pull/')}` }
  if (/^I-\d+$/.test(subject)) return { to: `/inbox#${subject}` }
  if (/^T-\d+$/.test(subject)) return { to: `/inbox#task-${subject.slice(2)}` }
  return {}
}
const when = (ts: string) => new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <section
    class="absolute inset-0 z-10 flex flex-col gap-3 overflow-y-auto bg-background p-4"
    aria-label="What changed"
    data-testid="work-changes"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="section-title">
        What changed
      </h2>
      <div class="w-64">
        <PDSSelect
          v-model="board"
          :items="options"
          aria-label="Show the changes of"
        />
      </div>
    </div>
    <p
      v-if="error"
      role="alert"
      class="text-danger-text"
    >
      {{ error.message }}
    </p>
    <p
      v-else-if="status === 'pending' && !events.length"
      class="text-sm text-foreground-muted"
    >
      Loading…
    </p>
    <p
      v-else-if="!events.length"
      class="text-sm text-foreground-muted"
    >
      Nothing changed here yet.
    </p>
    <ol class="flex max-w-4xl flex-col divide-y divide-border">
      <li
        v-for="e in events"
        :key="e.id"
        class="flex flex-col gap-0.5 py-2 text-sm"
      >
        <span class="flex flex-wrap items-baseline gap-x-2">
          <time
            class="text-xs text-foreground-muted"
            :datetime="e.ts"
          >{{ when(e.ts) }}<template v-if="e.backfill"> (from older data)</template></time>
          <PDSBadge
            size="sm"
            appearance="outlined"
          >{{ e.who }}</PDSBadge>
          <a
            v-if="href(e.subject).url"
            :href="href(e.subject).url"
            target="_blank"
            rel="noopener"
            class="font-mono text-xs underline"
          >{{ e.subject }} ↗</a>
          <NuxtLink
            v-else-if="href(e.subject).to"
            :to="href(e.subject).to!"
            class="font-mono text-xs underline"
          >{{ e.subject }}</NuxtLink>
          <span
            v-else
            class="font-mono text-xs text-foreground-muted"
          >{{ e.subject }}</span>
          <span class="text-xs text-foreground-muted">{{ e.kind }}</span>
        </span>
        <span>{{ e.title || e.kind }}</span>
        <span
          v-if="e.detail"
          class="text-foreground-muted"
        >{{ e.detail }}</span>
      </li>
    </ol>
  </section>
</template>
