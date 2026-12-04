<script setup lang="ts">
import { BaseEdge, MarkerType, VueFlow, useVueFlow } from '@vue-flow/core'
import type { Edge, Node } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import type { InboxOverview } from '#shared/types/inbox'
import type { WorkEdge, WorkNode, WorkNodeItem, WorkScope, WorkTreeResponse } from '#shared/types/work-tree'
import type { InboxEntry } from '~/utils/inbox'
import { waitingOf } from '#shared/utils/work-waiting'
import { foldWideParents, layoutWorkTree, roundedPath } from '~/utils/work-tree-layout'
import type { LayoutGroup, Size } from '~/utils/work-tree-layout'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'

// `/work-lab` (pages/work-lab.vue) renders this page for the lab work items; `/work-tree` shows everything else.
const area = useRoute().path.startsWith('/work-lab') ? 'lab' : 'main'
const pageTitle = area === 'lab' ? 'Lab work' : 'Work tree'
useHead({ title: `${pageTitle} · Repo Dashboard` })

/**
 * Everything Ricardo works on right now as a tree: his focus cards, their tasks, the PRs and the items that wait for him. A child
 * waits for its parent (a PR under the PR it builds on, in a repo). It refreshes by itself and
 * keeps the zoom and position he chose.
 */
const POLL_MS = 45_000

const scope = ref<WorkScope>('active')
const { data, refresh, status } = await useFetch<WorkTreeResponse>('/api/work-tree', { query: { scope, area }, lazy: true, server: false })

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
// A board the AI is still writing comes back soon: look every few seconds then.
const building = computed(() => (graph.value.boards ?? []).some(b => b.status === 'building'))
let fast: ReturnType<typeof setInterval> | undefined
watch(building, (now) => {
  clearInterval(fast)
  if (now) fast = setInterval(() => void refresh(), 5000)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(fast))

// Kinds differ by colour, width and line pattern, so they stay apart without colour. Nothing moves.
const EDGE_STYLE: Record<WorkEdge['kind'], { stroke: string, width: number, dash?: string }> = {
  structure: { stroke: 'var(--pds-color-border-hover)', width: 1.5 },
  waits: { stroke: 'var(--pds-color-brand)', width: 2.5, dash: '8 5' },
  stacked: { stroke: 'var(--pds-color-info)', width: 2 },
  conflict: { stroke: 'var(--pds-color-danger)', width: 2, dash: '2 5' },
}
const EDGE_TEXT: Record<WorkEdge['kind'], string> = {
  structure: 'belongs to',
  waits: 'relies on',
  stacked: 'is branched from',
  conflict: 'conflicts with',
}

// One view per card (and "Not on a card"): only that card's tree is drawn, so it fits at a readable size. "All" shows everything.
const VIEW_KEY = `repo-dashboard:work-tree-view${area === 'lab' ? '-lab' : ''}`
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

interface ViewOption { id: string, label: string, tasks: number, waiting: number, muted: boolean, reviews: boolean, board?: boolean, hiddenCount?: number }
// The boards; without any (the page's own fixtures) the cards are the views.
const views = computed<ViewOption[]>(() => ((graph.value.boards ?? []).length
  ? graph.value.boards.map(b => ({ id: `board:${b.id}`, label: b.title, tasks: b.prs, waiting: b.waiting, muted: false, reviews: b.id === 'others-pds', board: true }))
  : [
      ...graph.value.nodes.filter(n => n.kind === 'card' && !graph.value.edges.some(e => e.target === n.id)).map(n => ({ id: n.id, label: n.title, tasks: n.tasks, waiting: n.waiting, muted: n.muted, reviews: n.status === 'reviews' })),
      { id: 'all', label: 'All', tasks: new Set(graph.value.nodes.flatMap(n => n.sessions.map(t => t.id))).size, waiting: waiting.value, muted: false, reviews: false },
    ]))
// The sidebar tree: each board with its lead nodes (roots) below it. A board shows whole, a root shows only its own subtree.
interface TreeEntry { id: string, label: string, slot: string, count: number, waiting: number, status?: string | undefined, children?: TreeEntry[] }
const boardTree = computed<TreeEntry[]>(() => (graph.value.boards ?? []).map((b, i) => {
  const inBoard = graph.value.nodes.filter(n => n.board === b.id)
  const ids = new Set(inBoard.map(n => n.id))
  const edgesIn = graph.value.edges.filter(e => ids.has(e.source) && ids.has(e.target))
  const below = (from: string) => {
    const seen = new Set<string>()
    const queue = [from]
    while (queue.length) {
      const id = queue.shift()!
      for (const e of edgesIn) {
        if (e.source === id && !seen.has(e.target)) {
          seen.add(e.target)
          queue.push(e.target)
        }
      }
    }
    return inBoard.filter(n => seen.has(n.id))
  }
  const roots = inBoard.filter(n => !edgesIn.some(e => e.target === n.id)).map((n, j) => {
    const under = below(n.id)
    const things = under.filter(x => x.kind === 'pr' || (x.kind === 'item' && b.definition?.shape === 'decisions'))
    return { id: `root:${b.id}|${n.id}`, label: n.title, slot: `s${i}-${j}`, count: things.length, waiting: waitingOf([n, ...under]) }
  }).sort((x, y) => y.waiting - x.waiting || x.label.localeCompare(y.label))
  return { id: `board:${b.id}`, label: b.title, slot: `s${i}`, count: b.prs, waiting: b.waiting, status: b.status, ...(roots.length > 1 ? { children: roots } : {}) }
}))
const CHANGES_ID = 'view:changes'

// The width of the sidebar: dragged by its edge, kept between a minimum and a maximum, and remembered in this browser.
const SIDEBAR_KEY = `repo-dashboard:work-tree-sidebar${area === 'lab' ? '-lab' : ''}`
const SIDEBAR_MIN = 192
const SIDEBAR_MAX = 512
const sidebarWidth = ref(256)
const clampSidebar = (px: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(px)))
function setSidebar(px: number) {
  sidebarWidth.value = clampSidebar(px)
  try {
    localStorage.setItem(SIDEBAR_KEY, String(sidebarWidth.value))
  }
  catch {
    // Only for this visit then.
  }
}
onMounted(() => {
  try {
    const stored = Number(localStorage.getItem(SIDEBAR_KEY))
    if (Number.isFinite(stored) && stored > 0) sidebarWidth.value = clampSidebar(stored)
  }
  catch {
    // The default width then.
  }
})
function startResize(event: PointerEvent) {
  const grip = event.currentTarget as HTMLElement
  const startX = event.clientX
  const startWidth = sidebarWidth.value
  grip.setPointerCapture(event.pointerId)
  const move = (e: PointerEvent) => {
    sidebarWidth.value = clampSidebar(startWidth + e.clientX - startX)
  }
  const stop = () => {
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', stop)
    grip.removeEventListener('pointercancel', stop)
    setSidebar(sidebarWidth.value)
  }
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', stop)
  grip.addEventListener('pointercancel', stop)
}
const treeEntries = computed(() => boardTree.value.flatMap(b => [b, ...(b.children ?? [])]))
const treeItems = computed(() => [...boardTree.value.map(b => ({ id: b.id, label: b.label, slot: b.slot, ...(b.children ? { children: b.children.map(c => ({ id: c.id, label: c.label, slot: c.slot })) } : {}) })), { id: CHANGES_ID, label: 'What changed', slot: 'changes' }])

const view = computed(() => {
  const wanted = chosen.value ?? remembered.value
  // "Hidden" is opened from the menu of the header, not listed with the views.
  if (wanted === 'hidden') return 'hidden'
  if (wanted === CHANGES_ID) return CHANGES_ID
  if (wanted?.startsWith('root:') && treeEntries.value.some(e => e.id === wanted)) return wanted
  return views.value.find(v => v.id === wanted)?.id ?? views.value[0]?.id ?? 'all'
})
const EXPANDED_KEY = `repo-dashboard:work-tree-expanded${area === 'lab' ? '-lab' : ''}`
const expandedKeys = ref<string[] | null>(null)
onMounted(() => {
  try {
    const stored = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? 'null') as unknown
    if (Array.isArray(stored)) expandedKeys.value = stored.filter((k): k is string => typeof k === 'string')
  }
  catch {
    // Storage can be blocked or hold something else: the board of the view is open then.
  }
})
/** What is open: what was remembered, and always the board of the view that is shown. */
const treeExpanded = computed(() => {
  const open = new Set(expandedKeys.value ?? [])
  const wanted = view.value
  if (wanted.startsWith('root:')) open.add(`board:${wanted.slice(5).split('|')[0]}`)
  return [...open]
})
/** Clicking the item that is shown deselects it (to fold it); the canvas keeps what it shows then. */
function onTreeValue(value: string | string[]) {
  const id = Array.isArray(value) ? value[0] : value
  if (id) choose(id)
}
function onExpanded(keys: string[]) {
  expandedKeys.value = keys
  try {
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(keys))
  }
  catch {
    // Only for this visit then.
  }
}
/** The board and the root that are shown, as a trail above the canvas. */
const crumbs = computed(() => {
  if (view.value === CHANGES_ID) return [{ id: CHANGES_ID, label: 'What changed' }]
  const entry = treeEntries.value.find(e => e.id === view.value)
  if (!entry) return []
  if (!view.value.startsWith('root:')) return [{ id: view.value, label: entry.label }]
  const board = boardTree.value.find(b => b.children?.some(c => c.id === view.value))
  return board ? [{ id: board.id, label: board.label }, { id: entry.id, label: entry.label }] : [{ id: entry.id, label: entry.label }]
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
/** A board: its own nodes and the edges between them. */
function boardOf(g: WorkTreeResponse, id: string): WorkTreeResponse {
  const nodes = g.nodes.filter(n => n.board === id)
  const keep = new Set(nodes.map(n => n.id))
  return { ...g, nodes, edges: g.edges.filter(e => keep.has(e.source) && keep.has(e.target)) }
}
const shown = computed(() => (view.value === 'all'
  ? graph.value
  : view.value === 'hidden' || view.value === CHANGES_ID
    ? { ...graph.value, nodes: [], edges: [] }
    : view.value.startsWith('board:')
      ? boardOf(graph.value, view.value.slice(6))
      : view.value.startsWith('root:')
        ? (() => {
            const [board, nodeId] = view.value.slice(5).split('|') as [string, string]
            return treeOf(boardOf(graph.value, board), nodeId)
          })()
        : treeOf(graph.value, view.value)))

const nodes = ref<Node<WorkNode | LayoutGroup>[]>([])
const edges = ref<Edge[]>([])
const { fitView, onNodesInitialized, getNodes, onNodesChange } = useVueFlow()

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
provide('workTreeTopics', computed(() => (graph.value.groups ?? []).map(g => ({ id: g.id, title: g.title }))))
/** Attaches an item ("I-12") or a PR ("org/repo#3") to a topic: it is added to the topic's list in the data file. */
provide('workTreeAttach', async (ref: string, topic: string) => {
  const groups = (graph.value.groups ?? []).map(g => ({ ...g }))
  const group = groups.find(g => g.id === topic)
  if (!group) return
  if (ref.startsWith('I-')) group.items = [...(group.items ?? []), Number(ref.slice(2))]
  else group.prs = [...(group.prs ?? []), ref]
  await post('/api/work-tree/groups', { groups })
})
// The open item of a row: its text and the answer form show in a slideover, as on the inbox.
const openedItem = ref<WorkNodeItem | null>(null)
const itemOpen = ref(false)
provide('workTreeOpenItem', (item: WorkNodeItem) => {
  openedItem.value = item
  itemOpen.value = true
})
// A link to an inbox item (`/inbox#I-12`) opens the same slideover as on the inbox page, filled from the inbox data. An item that
// does not wait for him (answered, closed, snoozed, held in a chat) has no slideover: the inbox page says why.
const inboxEntry = ref<InboxEntry | null>(null)
const inboxCanBacklog = ref(false)
const inboxCardTitle = ref<string | null>(null)
const inboxOpen = ref(false)
provide('workTreeOpenInboxItem', async (id: number) => {
  const overview = await $fetch<InboxOverview>('/api/inbox').catch(() => null)
  const entry = overview ? needsYouEntries(overview.tasks).find(e => e.item.id === id) : undefined
  if (!overview || !entry) {
    await navigateTo(`/inbox#I-${id}`)
    return
  }
  inboxEntry.value = entry
  inboxCanBacklog.value = overview.sessions.some(s => s.n === entry.task.session && s.backlog)
  inboxCardTitle.value = (overview.cards ?? []).find(c => c.id === entry.item.card_id)?.title ?? null
  itemOpen.value = false
  inboxOpen.value = true
})
provide('workTreeAnswer', async (id: number, answer: string) => {
  await post('/api/inbox', { action: 'answer', id, answer })
  return actionError.value === null
})
// "Not for me": a work item is hidden in the status service (it stays hidden for its key); anything else in the dashboard's own list.
provide('workTreeHide', (n: WorkNode) => void (n.workItem
  ? post(`/api/work-items/${n.workItem}/hide`, {})
  : post('/api/work-tree/hide', { id: n.id, stamp: n.hideStamp, kind: n.status === 'repo' ? 'repo' : n.kind, title: n.title, url: n.url, route: n.route })))
// What the AI proposed: one click confirms or rejects it.
provide('workTreeProposal', (n: WorkNode, confirmed: boolean) => void (n.workItem && post(`/api/work-items/${n.workItem}/${confirmed ? 'confirm' : 'reject'}`, {})))
// "Add to my work" on a PR that is on the tree but not one of his work items; offered once the status service has work items.
provide('workTreeAdd', (n: WorkNode) => void (n.kind === 'pr' && post('/api/work-items', { subject: n.id.replace(/^pr:/, '').replace(/@.*$/, '') })))
provide('workTreeItemsLive', computed(() => (graph.value.nodes ?? []).some(n => Boolean(n.workItem))))
const showAgain = (id: string) => post('/api/work-tree/unhide', { id })
const settingsOpen = ref(false)
// The topics, projects and features the boards are built from: edited here as JSON, checked and kept by the server.
const groupsOpen = ref(false)
const groupsText = ref('')
const groupsError = ref<string | null>(null)
watch(groupsOpen, (open) => {
  if (open) groupsText.value = JSON.stringify(graph.value.groups ?? [], null, 2)
  groupsError.value = null
})
async function saveGroups() {
  groupsError.value = null
  let groups: unknown
  try {
    groups = JSON.parse(groupsText.value)
  }
  catch (e) {
    groupsError.value = `Not valid JSON: ${(e as Error).message}`
    return
  }
  try {
    await $fetch('/api/work-tree/groups', { method: 'POST', body: { groups }, headers: { 'X-LSS-Action': '1' } })
    groupsOpen.value = false
    await refresh()
  }
  catch (e) {
    groupsError.value = (e as { data?: { statusMessage?: string } }).data?.statusMessage ?? (e as Error).message
  }
}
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
  // A view that shows nodes which were already drawn (a root of the board you are on) raises no "nodes initialized": look at the
  // sizes once the new layout is drawn, and fit then.
  if (import.meta.client) void nextTick(() => setTimeout(settle, 80))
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
    // A wider margin on the left keeps the zoom buttons (top left) off the first nodes.
    void fitView({ padding: { top: '12%', right: '12%', bottom: '12%', left: '15%' }, minZoom: view.value === 'all' ? 0.05 : 0.1, maxZoom: 1 })
  }
}
onNodesInitialized(settle)
// A node that grows or shrinks later (an item opened on it) pushes its children away instead of overlapping them.
onNodesChange((changes) => {
  if (!changes.some(c => c.type === 'dimensions')) return
  rounds = 0
  void nextTick(() => setTimeout(settle, 60))
})
// After a new layout the nodes keep their size; check once more that nothing changed, then fit.
watch(measured, () => nextTick(() => setTimeout(settle, 60)))

const miniMapColor = (node: Node<WorkNode | LayoutGroup>) => {
  const n = node.type === 'work' ? node.data as WorkNode : undefined
  if (n?.critical) return 'var(--pds-color-danger)'
  if (n?.waitsForYou) return 'var(--pds-color-brand)'
  if (n?.kind === 'card') return 'var(--pds-color-foreground)'
  return 'var(--pds-color-border-hover)'
}

// The board that is shown (for "Edit board"): the one of the view, also when only a root of it is shown.
const currentBoard = computed(() => {
  const id = view.value.startsWith('root:') ? view.value.slice(5).split('|')[0] : view.value.startsWith('board:') ? view.value.slice(6) : null
  const found = (graph.value.boards ?? []).find(b => b.id === id)
  return found && found.definition ? found : null
})
const boardPanel = ref<'new' | 'edit' | null>(null)
// A board that failed: the job that failed, to run it again.
const failedId = computed(() => (currentBoard.value?.status === 'error' ? currentBoard.value.id : null))
const { data: failedJobs, refresh: refreshJobs } = useFetch<{ jobs: Array<{ id: number, status: string, error: string | null }> }>(() => `/api/work-boards/${failedId.value ?? 'none'}`, { immediate: false, server: false, watch: false })
watch(failedId, (id) => {
  if (id) void refreshJobs()
}, { immediate: true })
const failedJob = computed(() => failedJobs.value?.jobs.find(j => j.status === 'failed') ?? null)
const retryBusy = ref(false)
async function retryJob() {
  if (!failedJob.value) return
  retryBusy.value = true
  await post('/api/work-boards', { action: 'retry', job: failedJob.value.id })
  retryBusy.value = false
}
const lastBoard = ref<string | undefined>(undefined)
watch(currentBoard, (b) => {
  if (b) lastBoard.value = b.id
}, { immediate: true })
/** A board was made, changed or deleted: look again now, and show the new board when it is not there yet. */
async function onBoardsChanged(id: string | null) {
  await refresh()
  if (id === null && currentBoard.value === null && view.value !== CHANGES_ID) chosen.value = null
}
const menuItems = computed(() => [
  { id: 'new-board', label: 'New board…', icon: 'lucide:plus' },
  ...(currentBoard.value ? [{ id: 'edit-board', label: `Edit "${currentBoard.value.title}"…`, icon: 'lucide:pencil' }] : []),
  { id: 'changes', label: 'What changed', icon: 'lucide:history' },
  { id: 'followed', label: `Followed repos (${followed.value.length})`, icon: 'lucide:git-pull-request' },
  { id: 'groups', label: 'Topics and projects', icon: 'lucide:layers' },
  { id: 'hidden', label: `Hidden (${graph.value.hidden.length})`, icon: 'lucide:eye-off' },
])
function onMenu(id: string) {
  if (id === 'new-board') boardPanel.value = boardPanel.value === 'new' ? null : 'new'
  else if (id === 'edit-board') boardPanel.value = boardPanel.value === 'edit' ? null : 'edit'
  else if (id === 'changes') choose(CHANGES_ID)
  else if (id === 'followed') settingsOpen.value = !settingsOpen.value
  else if (id === 'groups') groupsOpen.value = !groupsOpen.value
  else if (id === 'hidden') choose('hidden')
}

/** The details of the short status line, in its tooltip. */
const statusDetail = computed(() => {
  const parts = [`${shown.value.nodes.length} nodes in this view`]
  if (waitingShown.value !== waiting.value) parts.push(`${waiting.value} wait for you in all`)
  if (graph.value.hiddenWaiting) parts.push(`${graph.value.hiddenWaiting} parked tasks that wait for you are in "All open"`)
  return `${parts.join(', ')}.`
})

const LEGEND = [
  { key: 'structure', label: 'belongs to' },
  { key: 'waits', label: 'relies on another PR (dashed)' },
  { key: 'stacked', label: 'branched from another PR' },
  { key: 'conflict', label: 'conflict between PRs' },
] as const
</script>

<template>
  <div class="flex h-dvh w-full min-w-0 flex-col overflow-hidden">
    <AppHeader
      :title="pageTitle"
      :items="menuItems"
      @select="onMenu"
    />
    <main
      id="main-content"
      class="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <h1 class="sr-only">
        {{ pageTitle }}
      </h1>

      <!-- One calm line: which work, how much waits for him, refresh. Followed repos and Hidden are in the menu of the header. -->
      <div
        class="relative flex flex-nowrap items-center gap-3 border-b border-border bg-surface px-3 py-1.5"
        data-testid="work-tree-toolbar"
      >
        <div
          v-if="!(graph.boards ?? []).length"
          class="flex shrink-0 gap-1"
          role="group"
          aria-label="Which work to show"
        >
          <PDSButton
            v-for="s in ([{ id: 'active', label: 'Active' }, { id: 'all', label: 'All open' }] as const)"
            :key="s.id"
            size="sm"
            :appearance="scope === s.id ? 'solid' : 'outlined'"
            :aria-pressed="scope === s.id"
            @click="scope = s.id"
          >
            {{ s.label }}
          </PDSButton>
        </div>
        <nav
          v-if="crumbs.length"
          class="flex min-w-0 shrink items-center gap-1 text-sm"
          aria-label="Shown on the canvas"
          data-testid="work-tree-crumbs"
        >
          <template
            v-for="(c, i) in crumbs"
            :key="c.id"
          >
            <span
              v-if="i > 0"
              aria-hidden="true"
              class="text-foreground-muted"
            >›</span>
            <button
              v-if="i < crumbs.length - 1"
              type="button"
              class="truncate underline underline-offset-2"
              @click="choose(c.id)"
            >
              {{ c.label }}
            </button>
            <strong
              v-else
              class="truncate"
              aria-current="location"
            >{{ c.label }}</strong>
          </template>
        </nav>
        <ClientOnly>
          <PDSTooltip
            :text="statusDetail"
            placement="bottom"
          >
            <p
              class="min-w-0 truncate text-sm text-foreground-muted"
              data-testid="work-tree-summary"
              tabindex="0"
            >
              <template v-if="status === 'pending' && !graph.nodes.length">
                Loading…
              </template>
              <template v-else>
                <strong class="text-foreground">{{ waitingShown }} wait for you</strong> · updated <RelativeTime :at="graph.generatedAt" /><span class="sr-only"> {{ shown.nodes.length }} nodes in this view. {{ statusDetail }}</span>
              </template>
            </p>
          </PDSTooltip>
        </ClientOnly>
        <PDSTooltip
          v-if="graph.githubError"
          :text="`GitHub did not answer: PRs show without titles and stacking. ${graph.githubError}`"
          placement="bottom"
        >
          <PDSBadge
            size="sm"
            color="warning"
            tabindex="0"
            data-testid="work-tree-github-error"
          >
            GitHub: no answer
          </PDSBadge>
        </PDSTooltip>
        <p
          v-if="actionError"
          role="alert"
          class="truncate text-sm text-danger-text"
        >
          {{ actionError }}
        </p>
        <PDSButton
          size="sm"
          appearance="outlined"
          square
          class="ms-auto shrink-0"
          :disabled="mounted && status === 'pending'"
          @click="refresh()"
        >
          <PDSIcon
            name="lucide:refresh-cw"
            size="16"
          />
          <span class="sr-only">Refresh</span>
        </PDSButton>
      </div>

      <div class="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
        <!-- The views: one per card, then Reviews, own PRs, not on a card and All. A strip that scrolls sideways on a small screen. -->
        <aside
          class="relative flex min-w-0 max-w-full shrink-0 flex-row gap-1 overflow-x-auto border-b border-border bg-surface p-2 md:w-[var(--work-sidebar)] md:flex-col md:overflow-y-auto md:overflow-x-hidden md:border-b-0 md:border-r"
          :style="{ '--work-sidebar': `${sidebarWidth}px` }"
        >
          <!-- The edge of the sidebar: drag it, or use the arrow keys, to change the width. -->
          <div
            class="work-sidebar-grip"
            role="separator"
            aria-orientation="vertical"
            aria-label="Width of the sidebar"
            :aria-valuenow="sidebarWidth"
            :aria-valuemin="SIDEBAR_MIN"
            :aria-valuemax="SIDEBAR_MAX"
            tabindex="0"
            data-testid="work-sidebar-grip"
            @pointerdown="startResize"
            @keydown.left.prevent="setSidebar(sidebarWidth - 16)"
            @keydown.right.prevent="setSidebar(sidebarWidth + 16)"
          />
          <ClientOnly v-if="(graph.boards ?? []).length">
            <PDSTree
              class="min-w-0 flex-1"
              size="sm"
              label="Boards"
              expanded-icon=""
              collapsed-icon=""
              leaf-icon=""
              data-testid="work-tree-boards"
              :items="treeItems"
              :value="view"
              :expanded="treeExpanded"
              @update:value="onTreeValue"
              @update:expanded="onExpanded"
            >
              <template
                v-for="e in treeEntries"
                :key="e.slot"
                #[`${e.slot}-label`]
              >
                <span class="flex min-w-0 flex-1 items-center justify-between gap-2">
                  <span class="truncate">{{ e.label }}<span
                    v-if="e.status && e.status !== 'ready'"
                    class="text-xs text-foreground-muted"
                  > ({{ e.status === 'building' ? 'being built' : 'failed' }})</span></span>
                  <span class="flex shrink-0 items-center gap-1 text-xs text-foreground-muted">
                    {{ e.count }}
                    <PDSBadge
                      v-if="e.waiting"
                      size="sm"
                      color="brand"
                      :title="`${e.waiting} wait for you`"
                    >
                      {{ e.waiting }}<span class="sr-only"> wait for you</span>
                    </PDSBadge>
                  </span>
                </span>
              </template>
            </PDSTree>
          </ClientOnly>
          <nav
            v-if="!(graph.boards ?? []).length"
            class="flex flex-row gap-1 md:flex-col"
            aria-label="Which card to show"
            data-testid="work-tree-views"
          >
            <button
              v-for="v in views"
              :key="v.id"
              type="button"
              class="work-view"
              :class="{ 'work-view--current': view === v.id, 'work-view--muted': v.muted }"
              :aria-pressed="view === v.id"
              :title="v.label"
              :data-testid="`work-view-${v.id}`"
              @click="choose(v.id)"
            >
              <span class="work-view__label">{{ v.label }}</span>
              <PDSBadge
                v-if="v.hiddenCount !== undefined"
                size="sm"
                appearance="outlined"
              >
                {{ v.hiddenCount }}
              </PDSBadge>
              <PDSBadge
                v-else-if="v.waiting"
                size="sm"
                color="brand"
              >
                {{ v.waiting }}
                <span class="sr-only">{{ v.reviews ? 'to review' : 'wait for you' }}</span>
              </PDSBadge>
            </button>
          </nav>
          <ul
            class="mt-auto hidden space-y-1 pt-3 text-xs text-foreground-muted md:block"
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
                class="shrink-0"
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
              <span class="inline-block size-3 shrink-0 rounded-sm border-2 border-brand" />
              waits for you
            </li>
            <li class="flex items-center gap-1.5">
              <span class="inline-block size-3 shrink-0 rounded-sm border-2 border-dashed border-border-strong" />
              dashed border = draft
            </li>
            <li class="flex items-center gap-1.5">
              <span class="inline-block size-3 shrink-0 rounded-sm border-2 border-danger" />
              critical
            </li>
          </ul>
        </aside>

        <section
          class="relative min-h-0 min-w-0 flex-1"
          aria-label="Work tree"
        >
          <!-- Notices on top of the canvas: nothing takes room from it. -->
          <div class="pointer-events-none absolute inset-x-0 top-2 z-20 flex flex-col items-center gap-2 px-3">
            <PDSCallout
              v-if="!graph.available"
              class="pointer-events-auto max-w-xl"
              color="danger"
              appearance="subtle"
              heading="The status service does not answer"
              :description="graph.error ?? ''"
            />
            <PDSCallout
              v-if="currentBoard?.status === 'building'"
              class="pointer-events-auto max-w-xl"
              color="info"
              appearance="subtle"
              heading="This board is being built"
              description="The AI is writing its rules from your description. It shows here in a minute."
              data-testid="work-board-building"
            />
            <PDSCallout
              v-else-if="currentBoard?.status === 'error'"
              class="pointer-events-auto max-w-xl"
              color="danger"
              appearance="subtle"
              heading="The board could not be built"
              :description="currentBoard.error ?? failedJob?.error ?? 'No reason was given.'"
              data-testid="work-board-error"
            >
              <template
                v-if="failedJob"
                #actions
              >
                <PDSButton
                  size="sm"
                  appearance="outlined"
                  :disabled="retryBusy"
                  @click="retryJob"
                >
                  Try again
                </PDSButton>
              </template>
            </PDSCallout>
          </div>

          <WorkChanges
            v-if="view === CHANGES_ID"
            :boards="graph.boards ?? []"
            :initial-board="lastBoard"
          />
          <WorkBoardForms
            v-if="boardPanel === 'new' || (boardPanel === 'edit' && currentBoard)"
            :mode="boardPanel === 'new' ? 'new' : 'edit'"
            :board="currentBoard ?? undefined"
            @close="boardPanel = null"
            @changed="onBoardsChanged"
          />
          <aside
            v-if="groupsOpen"
            class="absolute right-3 top-3 z-30 flex max-h-[calc(100%-1.5rem)] w-[min(40rem,calc(100%-1.5rem))] flex-col gap-2 rounded-lg border border-border bg-surface p-3 shadow-lg"
            aria-label="Topics and projects"
            data-testid="work-tree-groups"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="text-sm">
                What the boards are built from: per topic or project its boards, repos (with a label), PRs, focus cards, inbox items and documents.
              </p>
              <PDSButton
                size="sm"
                appearance="plain"
                square
                @click="groupsOpen = false"
              >
                <PDSIcon
                  name="lucide:x"
                  size="16"
                />
                <span class="sr-only">Close</span>
              </PDSButton>
            </div>
            <label
              class="sr-only"
              for="work-tree-groups-json"
            >Topics and projects as JSON</label>
            <textarea
              id="work-tree-groups-json"
              v-model="groupsText"
              class="min-h-64 flex-1 rounded border border-border bg-background p-2 font-mono text-xs"
              spellcheck="false"
            />
            <p
              v-if="groupsError"
              role="alert"
              class="text-sm text-danger-text"
            >
              {{ groupsError }}
            </p>
            <div>
              <PDSButton
                size="sm"
                @click="saveGroups"
              >
                Save
              </PDSButton>
            </div>
          </aside>

          <aside
            v-if="settingsOpen"
            id="work-tree-settings"
            class="absolute right-3 top-3 z-30 w-[min(26rem,calc(100%-1.5rem))] rounded-lg border border-border bg-surface p-3 shadow-lg"
            aria-label="Followed repos"
            data-testid="work-tree-settings"
          >
            <div class="mb-2 flex items-start justify-between gap-2">
              <p class="text-sm">
                Colleague PRs in these repos always show. In other repos (outside paqtdesign, where all show) a colleague PR only shows when your review is asked on it.
              </p>
              <PDSButton
                size="sm"
                appearance="plain"
                square
                @click="settingsOpen = false"
              >
                <PDSIcon
                  name="lucide:x"
                  size="16"
                />
                <span class="sr-only">Close</span>
              </PDSButton>
            </div>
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
                class="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-sm"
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
          </aside>

          <div
            v-if="view === 'hidden'"
            class="h-full overflow-y-auto p-4"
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
            <ul class="grid max-w-3xl gap-2">
              <li
                v-for="h in graph.hidden"
                :key="h.id"
                class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              >
                <span class="text-xs text-foreground-muted">{{ h.kind }}</span>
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
          </div>

          <ClientOnly v-else>
            <div
              class="work-flow h-full bg-background"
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
                  :width="140"
                  :height="90"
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
        </section>
      </div>
    </main>
    <ClientOnly>
      <PDSSlideover
        v-model:open="itemOpen"
        data-testid="work-item-detail"
      >
        <template #header>
          <span>{{ openedItem ? `I-${openedItem.id} ${openedItem.title}` : '' }}</span>
        </template>
        <WorkItemDetail
          v-if="openedItem"
          :item="openedItem"
        />
      </PDSSlideover>
      <InboxItemSlideover
        v-model:open="inboxOpen"
        :entry="inboxEntry"
        :can-backlog="inboxCanBacklog"
        :card-title="inboxCardTitle"
        @changed="refresh()"
      />
    </ClientOnly>
  </div>
</template>

<style>
.work-sidebar-grip { display: none; }
@media (min-width: 48rem) {
  .work-sidebar-grip { position: absolute; inset-block: 0; inset-inline-end: 0; z-index: 5; display: block; inline-size: 6px; cursor: col-resize; touch-action: none; }
  .work-sidebar-grip:hover, .work-sidebar-grip:focus-visible { background: var(--pds-color-border-hover); }
}

.work-flow { position: relative; }

/* The list of views: a row of buttons on a small screen, a column on a big one. */
.work-view {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.5rem;
  max-inline-size: 100%;
  padding: 0.375rem 0.625rem;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  background: none;
  color: var(--pds-color-foreground);
  font-size: 0.8125rem;
  text-align: start;
  white-space: nowrap;
  cursor: pointer;
}
.work-view__label { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
.work-view:hover { background: var(--pds-color-neutral-muted); }
.work-view--muted { color: var(--pds-color-foreground-muted); }
.work-view--current { background: var(--pds-color-neutral-muted); border-color: var(--pds-color-border-hover); font-weight: 600; color: var(--pds-color-foreground); }
.work-view:focus-visible { outline: 2px solid var(--pds-color-brand); outline-offset: 1px; }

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
/* On a low window the minimap would sit on top of the cards: leave it out there. */
@media (max-height: 760px) {
  .work-flow .vue-flow__minimap { display: none; }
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
