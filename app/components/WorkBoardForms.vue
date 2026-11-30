<script setup lang="ts">
import type { WorkBoard } from '#shared/types/work-tree'

/**
 * The two panels for boards: "New board" (a title, a description and links; the AI writes the definition and the board shows "being
 * built") and "Edit board" (a sentence to refine it, or the definition itself as JSON, checked by the status service).
 */
const props = defineProps<{
  mode: 'new' | 'edit'
  board?: WorkBoard | undefined
}>()
const emit = defineEmits<{ close: [], changed: [id: string | null] }>()

const title = ref('')
const description = ref('')
const links = ref('')
const refine = ref('')
const json = ref('')
const pinned = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const note = ref<string | null>(null)
const confirmDelete = ref(false)

watch(() => [props.mode, props.board?.id], () => {
  error.value = null
  note.value = null
  confirmDelete.value = false
  if (props.mode === 'edit' && props.board) {
    title.value = props.board.title
    description.value = props.board.description ?? ''
    pinned.value = Boolean(props.board.pinned)
    json.value = JSON.stringify(props.board.definition ?? {}, null, 2)
  }
}, { immediate: true })

async function call(body: Record<string, unknown>): Promise<boolean> {
  busy.value = true
  error.value = null
  try {
    await $fetch('/api/work-boards', { method: 'POST', body, headers: { 'X-LSS-Action': '1' } })
    return true
  }
  catch (e) {
    error.value = (e as { data?: { statusMessage?: string } }).data?.statusMessage ?? (e as Error).message
    return false
  }
  finally {
    busy.value = false
  }
}

async function create() {
  const urls = links.value.split(/\s+/).filter(Boolean)
  if (urls.some(u => !/^https:\/\//.test(u))) {
    error.value = 'Links start with https://'
    return
  }
  if (await call({ action: 'create', title: title.value, description: description.value, links: urls })) {
    emit('changed', null)
    emit('close')
  }
}
async function sendRefine() {
  if (!props.board || !refine.value.trim()) return
  if (await call({ action: 'refine', id: props.board.id, text: refine.value })) {
    refine.value = ''
    note.value = 'The board is being changed; it shows again when the AI is done.'
    emit('changed', props.board.id)
  }
}
async function saveJson() {
  if (!props.board) return
  let definition: unknown
  try {
    definition = JSON.parse(json.value)
  }
  catch (e) {
    error.value = `Not valid JSON: ${(e as Error).message}`
    return
  }
  if (await call({ action: 'patch', id: props.board.id, title: title.value, description: description.value, pinned: pinned.value, definition })) {
    note.value = 'Saved.'
    emit('changed', props.board.id)
  }
}
async function remove() {
  if (!props.board) return
  if (await call({ action: 'delete', id: props.board.id })) {
    emit('changed', null)
    emit('close')
  }
}
</script>

<template>
  <aside
    class="absolute right-3 top-3 z-30 flex max-h-[calc(100%-1.5rem)] w-[min(40rem,calc(100%-1.5rem))] flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface p-3 shadow-lg"
    :aria-label="mode === 'new' ? 'New board' : 'Edit board'"
    :data-testid="mode === 'new' ? 'work-board-new' : 'work-board-edit'"
  >
    <div class="flex items-start justify-between gap-2">
      <h2 class="font-semibold">
        {{ mode === 'new' ? 'New board' : `Edit "${board?.title ?? ''}"` }}
      </h2>
      <PDSButton
        size="sm"
        appearance="plain"
        square
        @click="emit('close')"
      >
        <PDSIcon
          name="lucide:x"
          size="16"
        />
        <span class="sr-only">Close</span>
      </PDSButton>
    </div>

    <form
      v-if="mode === 'new'"
      class="flex flex-col gap-2"
      @submit.prevent="create"
    >
      <p class="text-sm text-foreground-muted">
        Say what the board should show. The AI turns it into rules (which repos, topics and PRs); the board shows "being built" until it is done, and you can change the rules afterwards.
      </p>
      <label class="flex flex-col gap-1 text-sm">Title
        <input
          v-model="title"
          class="rounded border border-border bg-background px-2 py-1"
          autocomplete="off"
          required
        >
      </label>
      <label class="flex flex-col gap-1 text-sm">What should it show?
        <textarea
          v-model="description"
          class="min-h-24 rounded border border-border bg-background px-2 py-1"
        />
      </label>
      <label class="flex flex-col gap-1 text-sm">Links that belong to it (one per line, optional)
        <textarea
          v-model="links"
          class="min-h-14 rounded border border-border bg-background px-2 py-1 font-mono text-xs"
          spellcheck="false"
        />
      </label>
      <div>
        <PDSButton
          type="submit"
          size="sm"
          :disabled="busy || !title.trim()"
        >
          Build the board
        </PDSButton>
      </div>
    </form>

    <template v-else-if="board">
      <form
        class="flex flex-col gap-2"
        @submit.prevent="sendRefine"
      >
        <label class="flex flex-col gap-1 text-sm">Change it with a sentence
          <input
            v-model="refine"
            class="rounded border border-border bg-background px-2 py-1"
            placeholder="Also include the token-forge PRs; leave out drafts"
            autocomplete="off"
          >
        </label>
        <div>
          <PDSButton
            type="submit"
            size="sm"
            :disabled="busy || !refine.trim()"
          >
            Refine
          </PDSButton>
        </div>
      </form>
      <hr class="border-border">
      <div class="flex flex-col gap-2">
        <label class="flex flex-col gap-1 text-sm">Title
          <input
            v-model="title"
            class="rounded border border-border bg-background px-2 py-1"
            autocomplete="off"
          >
        </label>
        <label class="flex flex-col gap-1 text-sm">Description
          <textarea
            v-model="description"
            class="min-h-14 rounded border border-border bg-background px-2 py-1"
          />
        </label>
        <label class="flex items-center gap-2 text-sm">
          <input
            v-model="pinned"
            type="checkbox"
          >
          Pinned (shows first, it is what you focus on)
        </label>
        <label class="flex flex-col gap-1 text-sm">The rules (JSON)
          <textarea
            v-model="json"
            class="min-h-48 rounded border border-border bg-background p-2 font-mono text-xs"
            spellcheck="false"
          />
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <PDSButton
            size="sm"
            :disabled="busy"
            @click="saveJson"
          >
            Save
          </PDSButton>
          <template v-if="!confirmDelete">
            <PDSButton
              size="sm"
              appearance="outlined"
              color="danger"
              @click="confirmDelete = true"
            >
              Delete the board
            </PDSButton>
          </template>
          <template v-else>
            <span class="text-sm">Delete "{{ board.title }}"? Topics and PRs stay.</span>
            <PDSButton
              size="sm"
              color="danger"
              :disabled="busy"
              @click="remove"
            >
              Yes, delete
            </PDSButton>
            <PDSButton
              size="sm"
              appearance="outlined"
              @click="confirmDelete = false"
            >
              Keep it
            </PDSButton>
          </template>
        </div>
      </div>
    </template>

    <p
      v-if="error"
      role="alert"
      class="text-sm text-danger-text"
    >
      {{ error }}
    </p>
    <p
      v-if="note"
      role="status"
      class="text-sm text-foreground-muted"
    >
      {{ note }}
    </p>
  </aside>
</template>
