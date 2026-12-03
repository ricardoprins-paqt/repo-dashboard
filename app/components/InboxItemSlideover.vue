<script setup lang="ts">
import type { InboxEntry } from '~/utils/inbox'

/**
 * An inbox item in a slideover: what the session wrote, its options and the answer form (InboxItemCard), with answer, close
 * and snooze. Used by the inbox page and by the work tree, so the item can be read and answered where it was found. The
 * actions are the inbox's (`useInboxActions`); `changed` says the data behind the page is stale.
 */
const props = defineProps<{
  entry: InboxEntry | null
  /** The task's session runs a loop with a backlog (the lab PO): offer "add to backlog". */
  canBacklog?: boolean
  cardTitle?: string | null
}>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ changed: [] }>()

const { busy, actionError, act } = useInboxActions(() => emit('changed'))

async function run(body: Record<string, unknown>) {
  await act(body)
  if (!actionError.value) open.value = false
}
const id = computed(() => props.entry?.item.id)
</script>

<template>
  <PDSSlideover
    v-model:open="open"
    data-testid="inbox-detail"
  >
    <p
      v-if="actionError"
      role="alert"
      class="mb-3 text-danger-text"
    >
      {{ actionError }}
    </p>
    <InboxItemCard
      v-if="entry"
      :item="entry.item"
      :task="entry.task"
      :busy="busy"
      :can-backlog="canBacklog ?? false"
      :card-title="cardTitle ?? null"
      @answer="(answer: string, backlog: boolean) => run({ action: 'answer', id, answer, backlog })"
      @close="run({ action: 'close', id })"
      @snooze="run({ action: 'snooze', id, until: tomorrowMorning() })"
    />
  </PDSSlideover>
</template>
