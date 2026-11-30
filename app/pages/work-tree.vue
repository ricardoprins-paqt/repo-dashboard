<script setup lang="ts">
import { PDSExpCallout } from '@paqtdesign/experimental/vue'
import { MarkerType, VueFlow, useVueFlow } from '@vue-flow/core'
import type { Edge, Node } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import type { WorkEdge, WorkNode, WorkScope, WorkTreeResponse } from '#shared/types/work-tree'
import { layoutWorkTree, NODE_SIZE } from '~/utils/work-tree-layout'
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

const graph = computed(() => data.value ?? { available: true, nodes: [], edges: [], scope: scope.value, hiddenWaiting: 0, generatedAt: '' } as WorkTreeResponse)
const waiting = computed(() => graph.value.nodes.filter(n => n.waitsForYou).length)

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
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

const nodes = ref<Node<WorkNode>[]>([])
const edges = ref<Edge[]>([])
const { fitView, onNodesInitialized } = useVueFlow()

// Lay out again whenever the data changes; the viewport (zoom and position) is only fitted once, for the first data.
let fitted = false
watch(graph, (g) => {
  const positions = layoutWorkTree(g.nodes, g.edges)
  const title = new Map(g.nodes.map(n => [n.id, n.title]))
  nodes.value = g.nodes.map(n => ({
    id: n.id,
    type: 'work',
    position: positions.get(n.id) ?? { x: 0, y: 0 },
    data: n,
    style: { width: `${NODE_SIZE[n.kind].width}px`, height: `${NODE_SIZE[n.kind].height}px` },
    draggable: false,
    connectable: false,
    selectable: false,
    focusable: false,
  }))
  edges.value = g.edges.map(e => ({
    id: e.id,
    source: e.source,
    target: e.target,
    type: 'smoothstep',
    // The target waits for / belongs to / is stacked on the source.
    ariaLabel: `${title.get(e.target) ?? ''} ${EDGE_TEXT[e.kind]} ${title.get(e.source) ?? ''}`,
    focusable: false,
    markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_STYLE[e.kind].stroke },
    style: { stroke: EDGE_STYLE[e.kind].stroke, strokeWidth: EDGE_STYLE[e.kind].width, strokeDasharray: EDGE_STYLE[e.kind].dash },
    data: { kind: e.kind },
  }))
}, { immediate: true })

/** The first card with everything under it: what Ricardo most likely wants to see first. */
function firstCardTree(g: WorkTreeResponse): string[] {
  const root = g.nodes.find(n => n.kind === 'card' && !n.muted) ?? g.nodes.find(n => n.kind === 'card')
  if (!root) return []
  const seen = new Set([root.id])
  const queue = [root.id]
  while (queue.length) {
    const id = queue.shift()!
    for (const e of g.edges) {
      if (e.source === id && !seen.has(e.target)) {
        seen.add(e.target)
        queue.push(e.target)
      }
    }
  }
  return [...seen]
}

// The first view is the first card's tree at a readable size; the "fit" control shows everything.
onNodesInitialized(() => {
  if (fitted || !nodes.value.length) return
  fitted = true
  const first = firstCardTree(graph.value)
  void fitView({ padding: 0.15, minZoom: 0.4, maxZoom: 1, ...(first.length > 1 ? { nodes: first } : {}) })
})

const miniMapColor = (node: Node<WorkNode>) => {
  const n = node.data as WorkNode | undefined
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
        <p
          class="text-sm text-foreground-muted"
          data-testid="work-tree-summary"
        >
          <template v-if="status === 'pending' && !graph.nodes.length">
            Loading…
          </template>
          <template v-else>
            {{ graph.nodes.length }} nodes · <strong class="text-foreground">{{ waiting }} wait for you</strong><template v-if="graph.hiddenWaiting">
              (+{{ graph.hiddenWaiting }} parked tasks that wait for you: "All open work")
            </template> · updated <RelativeTime :at="graph.generatedAt" />
          </template>
        </p>
        <PDSButton
          size="sm"
          appearance="outlined"
          :disabled="status === 'pending'"
          @click="refresh()"
        >
          Refresh
        </PDSButton>
      </div>

      <PDSExpCallout
        v-if="!graph.available"
        color="danger"
        appearance="subtle"
        heading="The status service does not answer"
        :description="graph.error ?? ''"
      />
      <PDSExpCallout
        v-else-if="graph.githubError"
        color="warning"
        appearance="subtle"
        heading="GitHub did not answer"
        :description="`PRs show without titles and stacking. ${graph.githubError}`"
      />

      <ul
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

      <ClientOnly>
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
            <template #node-work="nodeProps">
              <WorkTreeNode v-bind="nodeProps" />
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
</style>
