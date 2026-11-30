<script setup lang="ts">
import type { WorkNodeItem } from '#shared/types/work-tree'

/**
 * An open item on the node it is about: kind and title in one line, and when opened what the session wrote, its options as buttons
 * and a text field. The answer goes through the page (the same endpoint the inbox used), so the dispatcher still delivers it.
 */
const props = defineProps<{
  item: WorkNodeItem
  /** The node is the item itself (the decisions board): always open, without the title line. */
  always?: boolean
}>()

const LABEL = { decision: 'Decision', question: 'Question', review: 'Review', conflict: 'Conflict', fyi: 'FYI' } as const
const answer = inject<(id: number, text: string) => Promise<boolean>>('workTreeAnswer', async () => false)
const open = ref(false)
const text = ref('')
const busy = ref(false)
const failed = ref(false)
const answerable = computed(() => !props.item.done && (props.item.kind === 'decision' || props.item.kind === 'question' || props.item.options.length > 0))
const shown = computed(() => props.always || open.value)

async function send(value: string) {
  const trimmed = value.trim()
  if (!trimmed || busy.value) return
  busy.value = true
  failed.value = false
  const ok = await answer(props.item.id, trimmed)
  busy.value = false
  failed.value = !ok
  if (ok) text.value = ''
}
</script>

<template>
  <div
    class="work-item"
    :data-testid="`work-item-${item.id}`"
  >
    <button
      v-if="!always"
      type="button"
      class="work-row"
      :class="{ 'work-row--critical': item.critical && !item.done, 'work-row--done': item.done !== null }"
      :aria-expanded="open"
      :title="item.title"
      @click="open = !open"
    >
      <strong>{{ item.critical ? 'Critical ' : '' }}{{ LABEL[item.kind] }}:</strong> {{ item.title }}
    </button>
    <div
      v-if="shown"
      class="work-item__panel nodrag nowheel nopan"
    >
      <p
        v-if="item.done"
        class="work-item__done"
      >
        Done {{ new Date(item.done.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }}: {{ item.done.text }}
      </p>
      <p
        v-if="item.body"
        class="work-item__body"
      >
        {{ item.body }}
      </p>
      <template v-if="answerable">
        <span
          v-if="item.options.length"
          class="work-item__options"
        >
          <PDSButton
            v-for="option in item.options"
            :key="option"
            size="sm"
            appearance="outlined"
            :disabled="busy"
            @click="send(option)"
          >
            {{ option }}
          </PDSButton>
        </span>
        <form
          class="work-item__form"
          @submit.prevent="send(text)"
        >
          <textarea
            v-model="text"
            class="work-item__text"
            rows="2"
            :aria-label="`Your answer to: ${item.title}`"
            :placeholder="item.options.length ? 'Or write your own answer…' : 'Your answer…'"
            @keydown.enter.exact.prevent="send(text)"
          />
          <PDSButton
            size="sm"
            type="submit"
            :disabled="busy || !text.trim()"
          >
            Send
          </PDSButton>
        </form>
        <p
          v-if="failed"
          role="alert"
          class="work-item__error"
        >
          The answer was not sent. Try again.
        </p>
      </template>
      <NuxtLink
        :to="item.route"
        class="work-link"
      >
        Open I-{{ item.id }}
      </NuxtLink>
    </div>
  </div>
</template>

<style scoped>
.work-item { display: flex; flex-direction: column; gap: 0.25rem; }

.work-row {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.75rem;
  line-height: 1.3;
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.work-row[aria-expanded='true'] { -webkit-line-clamp: unset; }
.work-row--done { color: var(--pds-color-foreground-muted); }
.work-row--critical { color: var(--pds-color-danger-text, var(--pds-color-foreground)); }

.work-item__panel {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  padding: 0.375rem;
  border: 1px solid var(--pds-color-border);
  border-radius: 0.375rem;
  background: var(--pds-color-background);
}

.work-item__body {
  max-block-size: 9rem;
  margin: 0;
  overflow-y: auto;
  font-size: 0.75rem;
  line-height: 1.4;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.work-item__options { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.work-item__form { display: flex; flex-direction: column; align-items: flex-start; gap: 0.25rem; }

.work-item__text {
  box-sizing: border-box;
  inline-size: 100%;
  padding: 0.25rem 0.375rem;
  border: 1px solid var(--pds-color-border);
  border-radius: 0.25rem;
  background: var(--pds-color-surface);
  color: inherit;
  font: inherit;
  font-size: 0.75rem;
  resize: vertical;
}

.work-item__done { margin: 0; color: var(--pds-color-foreground-muted); font-size: 0.75rem; }
.work-item__error { margin: 0; color: var(--pds-color-danger-text); font-size: 0.75rem; }
.work-link { color: var(--pds-color-info-text, var(--pds-color-foreground)); font-size: 0.6875rem; text-decoration: underline; text-underline-offset: 2px; }
</style>
