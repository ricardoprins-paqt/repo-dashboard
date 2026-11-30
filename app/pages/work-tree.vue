<script setup lang="ts">
import { BaseEdge, MarkerType, VueFlow, useVueFlow } from '@vue-flow/core'
import type { Edge, Node } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import type { WorkEdge, WorkNode, WorkScope, WorkTreeResponse } from '#shared/types/work-tree'
import { foldWideParents, layoutWorkTree, roundedPath } from '~/utils/work-tree-layout'
import type { LayoutGroup, Size } from '~/utils/work-tree-layout'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'

useHead({ title: 'Work tree · Repo Dashboard' })

/**
 * Everything Ricardo works on right now as a tree: his focus cards, their tasks, the PRs and the items that wait for him. A child
 * waits for its parent (a stacked PR under the PR below it, a task under the decision it waits for). It refreshes by itself and
 * keeps the zoom and position he chose.
 */
const POLL_MS = 45_000

const scope = ref<WorkScope>('active')
const { data, refresh, status } = await useFetch<WorkTreeResponse>('/api/work-tree', { query: { scope }, lazy: true, server: false })

const graph = computed(() => data.value ?? { available: true, nodes: [], edges: [], scope: scope.value, hiddenWaiting: 0, followedRepos: [], hidden: [], generatedAt: '' } as unknown as WorkTreeResponse)
const waiting = computed(() => graph.value.nodes.filter(n => n.waitsForYou).length)
/** What waits for Ricardo in the view that is shown. */
const waitingShown = computed(() => shown.value.nodes.filter(n => n.waitsForYou).length)

// What depends on the loading state is only drawn once the page is mounted: the server cannot know it.
const mounted = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  mounted.value = true
  timer = setInterval(() => {
    if (!document.hidden) void refresh()
  }, POLL_MS)
})
onBeforeUnmount(() => clearInterval(timer))

// Kinds differ by colour, width and line pattern, so they stay apart without colour. Nothing moves.
const EDGE_STYLE: Record<WorkEdge['kind'], { stroke: string, width: number, dash?: string }> = {
  structure: { stroke: 'var(--pds-color-border-hover)', width: 1.5 },
  waits: { stroke: 'var(--pds-color-brand)', width: 3 },
  stacked: { stroke: 'var(--pds-color-info)', width: 2, dash: '10 5' },
  conflict: { stroke: 'var(--pds-color-danger)', width: 2, dash: '2 5' },
}
const EDGE_TEXT: Record<WorkEdge['kind'], string> = {
  structure: 'belongs to',
  waits: 'waits for',
  stacked: 'is stacked on',
  conflict: 'conflicts with',
}

// One view per card (and "Not on a card"): only that card's tree is drawn, so it fits at a readable size. "All" shows everything.
const VIEW_KEY = 'repo-dashboard:work-tree-view'
const remembered = ref<string | null>(null)
const chosen = ref<string | null>(null)
onMounted(() => {
  try {
    remembered.value = localStorage.getItem(VIEW_KEY)
  }
  catch {
    // Storage can be blocked: the first card then opens.
  }
})

interface ViewOption { id: string, label: string, tasks: number, waiting: number, muted: boolean, reviews: boolean, hiddenCount?: number }
const views = computed<ViewOption[]>(() => [
  ...graph.value.nodes.filter(n => n.kind === 'card' && !graph.value.edges.some(e => e.target === n.id)).map(n => ({ id: n.id, label: n.title, tasks: n.tasks, waiting: n.waiting, muted: n.muted, reviews: n.status === 'reviews' })),
  { id: 'all', label: 'All', tasks: graph.value.nodes.filter(n => n.kind === 'task').length, waiting: waiting.value, muted: false, reviews: false },
  { id: 'hidden', label: 'Hidden', tasks: 0, waiting: 0, muted: false, reviews: false, hiddenCount: graph.value.hidden.length },
])
const view = computed(() => {
  const wanted = chosen.value ?? remembered.value
  return views.value.find(v => v.id === wanted)?.id ?? views.value[0]?.id ?? 'all'
})
function choose(id: string) {
  chosen.value = id
  try {
    localStorage.setItem(VIEW_KEY, id)
  }
  catch {
    // The choice then only lasts for this visit.
  }
}
/** The colleagues' PRs that wait for him live in their own view; the card views say so. */
const reviewView = computed(() => views.value.find(v => v.reviews))
const showReviewsHint = computed(() => Boolean(reviewView.value?.waiting) && view.value !== reviewView.value?.id && view.value !== 'all')
const short = (text: string) => (text.length > 30 ? `${text.slice(0, 29)}…` : text)

/** A card with everything under it. */
function treeOf(g: WorkTreeResponse, cardId: string): WorkTreeResponse {
  const keep = new Set([cardId])
  const queue = [cardId]
  while (queue.length) {
    const id = queue.shift()!
    for (const e of g.edges) {
      if (e.source === id && !keep.has(e.target)) {
        keep.add(e.target)
        queue.push(e.target)
      }
    }
  }
  return { ...g, nodes: g.nodes.filter(n => keep.has(n.id)), edges: g.edges.filter(e => keep.has(e.source) && keep.has(e.target)) }
}
const shown = computed(() => (view.value === 'all' ? graph.value : view.value === 'hidden' ? { ...graph.value, nodes: [], edges: [] } : treeOf(graph.value, view.value)))

const nodes = ref<Node<WorkNode | LayoutGroup>[]>([])
const edges = ref<Edge[]>([])
const { fitView, onNodesInitialized, getNodes } = useVueFlow()

// "Not for me" and the followed repos are kept by the server, the same on every device.
const actionError = ref<string | null>(null)
async function post(url: string, body: Record<string, unknown>) {
  actionError.value = null
  try {
    await $fetch(url, { method: 'POST', body, headers: { 'X-LSS-Action': '1' } })
    await refresh()
  }
  catch (e) {
    actionError.value = (e as { data?: { statusMessage?: string } }).data?.statusMessage ?? (e as Error).message
  }
}
provide('workTreeHide', (n: WorkNode) => void post('/api/work-tree/hide', { id: n.id, stamp: n.hideStamp, kind: n.status === 'repo' ? 'repo' : n.kind, title: n.title, url: n.url, route: n.route }))
const showAgain = (id: string) => post('/api/work-tree/unhide', { id })
const settingsOpen = ref(false)
const newRepo = ref('')
const followed = computed(() => graph.value.followedRepos)
const saveRepos = (repos: string[]) => post('/api/work-tree/settings', { followedRepos: repos })
async function addRepo() {
  const repo = newRepo.value.trim()
  if (!repo) return
  await saveRepos([...followed.value, repo])
  if (!actionError.value) newRepo.value = ''
}

// Grids with many leaves show two rows, and a parent with many branches shows twelve, until they are unfolded.
const expanded = ref(new Set<string>())
provide('workTreeToggle', (id: string) => {
  const next = new Set(expanded.value)
  if (!next.delete(id)) next.add(id)
  expanded.value = next
})

// Lay out again whenever the data or the view changes. The viewport (zoom and position) is only fitted for a new view; a refresh
// of the same view keeps it.
let needFit = true
// The real height of each node once it is drawn (a title of three lines, many links): the layout uses it, so nothing overlaps.
const measured = ref(new Map<string, Size>())
let usedSizes = new Map<string, Size>()
let rounds = 0
watch(view, () => {
  needFit = true
  rounds = 0
})
watch([shown, expanded, measured], ([whole, open, sizes]) => {
  const g = { ...whole, ...foldWideParents(whole.nodes, whole.edges, open) }
  const layout = layoutWorkTree(g.nodes, g.edges, open, sizes)
  usedSizes = layout.sizes
  const { positions, routes } = layout
  const title = new Map(g.nodes.map(n => [n.id, n.title]))
  for (const box of layout.groups) title.set(box.id, `${box.total} ${box.noun}`)
  const fixed = { draggable: false, connectable: false, selectable: false, focusable: false }
  // The boxes come first, so the leaves are drawn on top of them.
  const boxes = layout.groups.map(box => ({
    id: box.id,
    type: 'group-box',
    position: { x: box.x, y: box.y },
    data: box,
    style: { width: `${box.width}px`, height: `${box.height}px` },
    ...fixed,
  }))
  const real = g.nodes.filter(n => !layout.hidden.has(n.id)).map(n => ({
    id: n.id,
    type: 'work',
    position: positions.get(n.id) ?? { x: 0, y: 0 },
    data: n,
    style: { width: `${(usedSizes.get(n.id) ?? { width: 280 }).width}px` },
    ...fixed,
  }))
  nodes.value = [...boxes, ...real]
  edges.value = layout.edges.map(e => ({
    id: e.id,
    source: e.source,
    target: e.target,
    type: 'work',
    // The target waits for / belongs to / is stacked on the source.
    ariaLabel: `${title.get(e.target) ?? ''} ${EDGE_TEXT[e.kind]} ${title.get(e.source) ?? ''}`,
    focusable: false,
    markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_STYLE[e.kind].stroke },
    style: { stroke: EDGE_STYLE[e.kind].stroke, strokeWidth: EDGE_STYLE[e.kind].width, strokeDasharray: EDGE_STYLE[e.kind].dash },
    data: { kind: e.kind, path: roundedPath(routes.get(e.id) ?? []) },
  }))
}, { immediate: true })

/** Reads the real size of the drawn nodes; when one differs from what the layout used, lays out again with it. */
function settle() {
  const changed = new Map(measured.value)
  let differs = false
  for (const n of getNodes.value) {
    if (n.type !== 'work' || !n.dimensions.height) continue
    const used = usedSizes.get(n.id)
    if (used && Math.abs(used.height - n.dimensions.height) > 2) {
      changed.set(n.id, { width: used.width, height: Math.ceil(n.dimensions.height) })
      differs = true
    }
  }
  if (differs && rounds < 4) {
    rounds += 1
    measured.value = changed
    return
  }
  if (needFit && nodes.value.length) {
    needFit = false
    void fitView({ padding: 0.12, minZoom: view.value === 'all' ? 0.05 : 0.1, maxZoom: 1 })
  }
}
onNodesInitialized(settle)
// After a new layout the nodes keep their size; check once more that nothing changed, then fit.
watch(measured, () => nextTick(() => setTimeout(settle, 60)))

const miniMapColor = (node: Node<WorkNode | LayoutGroup>) => {
  const n = node.type === 'work' ? node.data as WorkNode : undefined
  if (n?.critical) return 'var(--pds-color-danger)'
  if (n?.waitsForYou) return 'var(--pds-color-brand)'
  if (n?.kind === 'card') return 'var(--pds-color-foreground)'
  return 'var(--pds-color-border-hover)'
}

const LEGEND = [
  { key: 'structure', label: 'belongs to' },
  { key: 'waits', label: 'waits for (a decision, a question or a review)' },
  { key: 'stacked', label: 'stacked on another PR' },
  { key: 'conflict', label: 'conflict between PRs' },
] as const
</script>

<template>
  <div class="flex min-h-screen flex-col">
    <AppHeader title="Work tree" />
    <main
      id="main-content"
      class="mx-auto flex w-full max-w-[84rem] flex-1 flex-col gap-3 px-4 py-4 sm:px-8"
    >
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 class="sr-only">
          Work tree
        </h1>
        <div
          class="flex gap-1"
          role="group"
          aria-label="Which work to show"
        >
          <PDSButton
            v-for="s in ([{ id: 'active', label: 'Active' }, { id: 'all', label: 'All open work' }] as const)"
            :key="s.id"
            size="sm"
            :appearance="scope === s.id ? 'solid' : 'outlined'"
            :aria-pressed="scope === s.id"
            @click="scope = s.id"
          >
            {{ s.label }}
          </PDSButton>
        </div>
        <ClientOnly>
          <p
            class="text-sm text-foreground-muted"
            data-testid="work-tree-summary"
          >
            <template v-if="status === 'pending' && !graph.nodes.length">
              Loading…
            </template>
            <template v-else>
              {{ shown.nodes.length }} nodes · <strong class="text-foreground">{{ waitingShown }} wait for you</strong><template v-if="waitingShown !== waiting">
                ({{ waiting }} in all)
              </template><template v-if="graph.hiddenWaiting">
                (+{{ graph.hiddenWaiting }} parked tasks that wait for you: "All open work")
              </template> · updated <RelativeTime :at="graph.generatedAt" />
            </template>
          </p>
        </ClientOnly>
        <PDSButton
          size="sm"
          appearance="outlined"
          :disabled="mounted && status === 'pending'"
          @click="refresh()"
        >
          Refresh
        </PDSButton>
        <PDSButton
          size="sm"
          appearance="outlined"
          :aria-expanded="settingsOpen ? 'true' : 'false'"
          aria-controls="work-tree-settings"
          data-testid="work-tree-settings-button"
          @click="settingsOpen = !settingsOpen"
        >
          Followed repos ({{ followed.length }})
        </PDSButton>
      </div>

      <div
        class="flex flex-wrap gap-1"
        role="group"
        aria-label="Which card to show"
        data-testid="work-tree-views"
      >
        <PDSButton
          v-for="v in views"
          :key="v.id"
          size="sm"
          :appearance="view === v.id ? 'solid' : 'outlined'"
          :aria-pressed="view === v.id"
          :title="v.label"
          :data-testid="`work-view-${v.id}`"
          @click="choose(v.id)"
        >
          {{ short(v.label) }}<template v-if="v.hiddenCount !== undefined">
            ({{ v.hiddenCount }})
          </template><template v-else-if="v.reviews && v.waiting">
            · {{ v.waiting }} to review
          </template><template v-else-if="v.waiting">
            · {{ v.waiting }} wait
          </template>
        </PDSButton>
      </div>

      <p
        v-if="showReviewsHint && reviewView"
        class="text-sm"
        data-testid="work-tree-reviews-hint"
      >
        {{ reviewView.waiting }} {{ reviewView.waiting === 1 ? 'PR of a colleague waits' : 'PRs of colleagues wait' }} for your review:
        <button
          type="button"
          class="underline"
          @click="choose(reviewView.id)"
        >
          see "{{ reviewView.label }}"
        </button>
      </p>

      <PDSCallout
        v-if="!graph.available"
        color="danger"
        appearance="subtle"
        heading="The status service does not answer"
        :description="graph.error ?? ''"
      />
      <PDSCallout
        v-else-if="graph.githubError"
        color="warning"
        appearance="subtle"
        heading="GitHub did not answer"
        :description="`PRs show without titles and stacking. ${graph.githubError}`"
      />

      <section
        v-if="settingsOpen"
        id="work-tree-settings"
        class="rounded-lg border border-border bg-surface p-3"
        aria-label="Followed repos"
        data-testid="work-tree-settings"
      >
        <p class="mb-2 text-sm">
          Colleague PRs in these repos always show. In other repos (outside paqtdesign, where all show) a colleague PR only shows when your review is asked on it.
        </p>
        <ul class="mb-2 flex flex-wrap gap-2">
          <li
            v-for="repo in followed"
            :key="repo"
            class="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-sm"
          >
            {{ repo }}
            <button
              type="button"
              class="text-foreground-muted underline"
              :aria-label="`Stop following ${repo}`"
              @click="saveRepos(followed.filter(r => r !== repo))"
            >
              remove
            </button>
          </li>
          <li
            v-if="!followed.length"
            class="text-sm text-foreground-muted"
          >
            No repos followed.
          </li>
        </ul>
        <form
          class="flex flex-wrap items-center gap-2"
          @submit.prevent="addRepo"
        >
          <label
            class="text-sm"
            for="work-tree-new-repo"
          >Add a repo</label>
          <input
            id="work-tree-new-repo"
            v-model="newRepo"
            class="rounded border border-border bg-background px-2 py-1 text-sm"
            placeholder="org/repo"
            autocomplete="off"
          >
          <PDSButton
            size="sm"
            type="submit"
          >
            Add
          </PDSButton>
        </form>
      </section>

      <p
        v-if="actionError"
        role="alert"
        class="text-sm text-danger-text"
      >
        {{ actionError }}
      </p>

      <section
        v-if="view === 'hidden'"
        aria-label="Hidden"
        data-testid="work-tree-hidden"
      >
        <p class="mb-2 text-sm text-foreground-muted">
          Hidden with "Not for me". A hidden PR or item shows again by itself when it changes, for example a new review request.
        </p>
        <p
          v-if="!graph.hidden.length"
          class="text-sm"
        >
          Nothing is hidden.
        </p>
        <ul class="grid gap-2">
          <li
            v-for="h in graph.hidden"
            :key="h.id"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          >
            <span class="text-xs uppercase text-foreground-muted">{{ h.kind }}</span>
            <a
              v-if="h.url"
              :href="h.url"
              target="_blank"
              rel="noopener"
              class="underline"
            >{{ h.title }}</a>
            <NuxtLink
              v-else-if="h.route"
              :to="h.route"
              class="underline"
            >{{ h.title }}</NuxtLink>
            <span v-else>{{ h.title }}</span>
            <span class="text-xs text-foreground-muted">hidden <RelativeTime :at="h.hiddenAt" /></span>
            <PDSButton
              size="sm"
              appearance="outlined"
              class="ms-auto"
              :data-testid="`show-again-${h.id}`"
              @click="showAgain(h.id)"
            >
              Show again
            </PDSButton>
          </li>
        </ul>
      </section>

      <ul
        v-if="view !== 'hidden'"
        class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-muted"
        aria-label="Legend"
      >
        <li
          v-for="l in LEGEND"
          :key="l.key"
          class="flex items-center gap-1.5"
        >
          <svg
            width="28"
            height="8"
            aria-hidden="true"
          ><line
            x1="0"
            y1="4"
            x2="28"
            y2="4"
            :stroke="EDGE_STYLE[l.key].stroke"
            :stroke-width="EDGE_STYLE[l.key].width"
            :stroke-dasharray="EDGE_STYLE[l.key].dash"
          /></svg>
          {{ l.label }}
        </li>
        <li class="flex items-center gap-1.5">
          <span class="inline-block size-3 rounded-sm border-2 border-brand" />
          waits for you
        </li>
        <li class="flex items-center gap-1.5">
          <span class="inline-block size-3 rounded-sm border-2 border-danger" />
          critical
        </li>
      </ul>

      <ClientOnly v-if="view !== 'hidden'">
        <div
          class="work-flow min-h-[28rem] flex-1 overflow-hidden rounded-lg border border-border bg-background"
          data-testid="work-tree"
        >
          <VueFlow
            v-model:nodes="nodes"
            v-model:edges="edges"
            :min-zoom="0.05"
            :max-zoom="1.5"
            :nodes-draggable="false"
            :nodes-connectable="false"
            :elements-selectable="false"
            aria-label="Work tree"
          >
            <template #node-group-box="boxProps">
              <WorkTreeGroup v-bind="boxProps" />
            </template>
            <template #node-work="nodeProps">
              <WorkTreeNode v-bind="nodeProps" />
            </template>
            <!-- The route comes from the layout, around the nodes in between. -->
            <template #edge-work="edgeProps">
              <BaseEdge
                :id="edgeProps.id"
                :path="(edgeProps.data as { path: string }).path"
                :marker-end="edgeProps.markerEnd"
                :style="edgeProps.style"
              />
            </template>
            <Background :gap="24" />
            <MiniMap
              pannable
              zoomable
              :node-color="miniMapColor"
              :node-stroke-color="miniMapColor"
              aria-label="Minimap of the work tree"
            />
            <Controls
              position="top-left"
              :show-interactive="false"
            />
          </VueFlow>
        </div>
      </ClientOnly>
    </main>
  </div>
</template>

<style>
.work-flow {
  position: relative;
  height: max(28rem, calc(100vh - var(--app-header-height, 4rem) - 11rem));
}

/* Vue Flow fills the box whatever its parent's height is made of. */
.work-flow .vue-flow {
  position: absolute;
  inset: 0;
  height: auto;
}

/* Vue Flow follows the dashboard's theme tokens in light and dark. */
.work-flow .vue-flow__background { background: var(--pds-color-background); }
.work-flow .vue-flow__background pattern circle { fill: var(--pds-color-border); }
.work-flow .vue-flow__minimap {
  background: var(--pds-color-surface);
  border: 1px solid var(--pds-color-border);
  border-radius: 0.375rem;
}
.work-flow .vue-flow__minimap-mask { fill: color-mix(in oklab, var(--pds-color-background) 70%, transparent); }
.work-flow .vue-flow__controls { box-shadow: none; border: 1px solid var(--pds-color-border); border-radius: 0.375rem; overflow: hidden; }
.work-flow .vue-flow__controls-button {
  background: var(--pds-color-surface);
  border-bottom: 1px solid var(--pds-color-border);
  fill: var(--pds-color-foreground);
}
.work-flow .vue-flow__controls-button:hover { background: var(--pds-color-neutral-muted); }
.work-flow .vue-flow__node { cursor: default; }

/* Vue Flow switches pointer events off for nodes that cannot be dragged or selected; the links and buttons in them must work. */
.work-flow .vue-flow__node > * { pointer-events: auto; }
</style>
