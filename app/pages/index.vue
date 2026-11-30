<script setup lang="ts">
import type { RepoStatus } from '#shared/types/repo'

const { overview, loading, githubLoading, fetching, error, autoRefresh, load, fetchRemotes } = useRepoOverview()

const filter = ref<RepoFilter>('all')
const search = ref('')
const sort = ref<RepoSort>('attention')
const selectedName = ref<string | null>(null)
const sortValue = computed<string>({
  get: () => sort.value,
  set: (value) => {
    sort.value = SORTS.find(option => option.value === value)?.value ?? 'attention'
  },
})

const summary = computed(() => summarize(overview.value))
const repos = computed(() => sortRepos(filterRepos(overview.value?.repos ?? [], filter.value, search.value), sort.value))
const selected = computed<RepoStatus | null>(() => overview.value?.repos.find(repo => repo.name === selectedName.value) ?? null)
const detailOpen = computed({
  get: () => selected.value !== null,
  set: (open: boolean) => {
    if (!open) selectedName.value = null
  },
})

// What needs a decision, across all repos, most severe first.
const actionItems = computed(() => {
  const rank = { critical: 0, warning: 1, info: 2 } as const
  return (overview.value?.repos ?? [])
    .flatMap(repo => repo.attention.filter(item => item.severity !== 'info').map(item => ({ repo, item })))
    .sort((a, b) => rank[a.item.severity] - rank[b.item.severity] || a.repo.name.localeCompare(b.repo.name))
})
const ACTION_PREVIEW = 8
const showAllActions = ref(false)
const visibleActions = computed(() => (showAllActions.value ? actionItems.value : actionItems.value.slice(0, ACTION_PREVIEW)))

const busy = computed(() => loading.value || fetching.value)
const initialLoad = computed(() => overview.value === null && !error.value)
// Without data and with an error there is nothing to show but the error itself.
const hasContent = computed(() => overview.value !== null || !error.value)
const updatedLabel = computed(() => {
  if (overview.value) return `Updated ${relativeTime(overview.value.generatedAt)}`
  return error.value ? 'Not loaded' : 'Loading…'
})

// The header menu: actions and the auto-refresh setting (dark mode is added by AppHeader).
const menuItems = computed(() => [
  { id: 'refresh', label: 'Refresh', icon: 'lucide:refresh-cw', disabled: busy.value },
  { id: 'fetch', label: 'Fetch from remotes', icon: 'lucide:cloud-download', disabled: busy.value },
  { id: 'auto-refresh', label: 'Auto-refresh every minute', type: 'checkbox' as const, checked: autoRefresh.value },
])
function onMenu(id: string, checked: boolean) {
  if (id === 'refresh') void load({ refresh: true })
  else if (id === 'fetch') void fetchRemotes()
  else if (id === 'auto-refresh') autoRefresh.value = checked
}

function setFilter(next: RepoFilter) {
  filter.value = filter.value === next ? 'all' : next
}
</script>

<template>
  <div class="min-h-screen">
    <a
      class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-10 focus:bg-foreground focus:p-3 focus:text-background"
      href="#main-content"
    >Skip to content</a>

    <AppHeader
      title="Repo dashboard"
      :items="menuItems"
      @select="onMenu"
    >
      <template #subtitle>
        <template v-if="fetching">
          Fetching from remotes…
        </template>
        <template v-else-if="loading">
          Refreshing…
        </template>
        <template v-else>
          {{ updatedLabel }}<template v-if="overview">
            · {{ overview.repos.length }} repositories<template v-if="overview.viewer">
              · {{ overview.viewer }}
            </template>
          </template><template v-if="autoRefresh">
            · refreshes every minute
          </template>
        </template>
      </template>
    </AppHeader>

    <main
      id="main-content"
      class="mx-auto flex w-full max-w-[84rem] flex-col gap-12 px-4 py-8 sm:px-8"
    >
      <!-- Persistent state (the data may be stale), so a callout rather than a toast. -->
      <PDSCallout
        v-if="error"
        color="danger"
        appearance="subtle"
        icon="lucide:circle-x"
        callout-role="alert"
        heading="Could not load the overview"
        :description="error"
        close
        @close="error = null"
      >
        <template #actions>
          <PDSButton

            size="sm"
            appearance="outlined"
            :disabled="busy"
            @click="load({ refresh: true })"
          >
            Try again
          </PDSButton>
        </template>
      </PDSCallout>

      <section
        v-if="hasContent"
        aria-labelledby="summary-heading"
      >
        <h2
          id="summary-heading"
          class="sr-only"
        >
          Summary
        </h2>
        <div class="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <StatTile
            label="Repositories"
            :value="summary.repos"
            :active="filter === 'all'"
            :loading="initialLoad"
            @select="filter = 'all'"
          />
          <StatTile
            label="Needs attention"
            :value="summary.critical + summary.warning"
            :tone="summary.critical > 0 ? 'danger' : summary.warning > 0 ? 'warning' : 'success'"
            :hint="`${summary.critical} critical`"
            :active="filter === 'attention'"
            :loading="initialLoad"
            @select="setFilter('attention')"
          />
          <StatTile
            label="Uncommitted"
            :value="summary.uncommitted"
            :tone="summary.uncommitted > 0 ? 'warning' : 'neutral'"
            hint="repos with local changes"
            :active="filter === 'uncommitted'"
            :loading="initialLoad"
            @select="setFilter('uncommitted')"
          />
          <StatTile
            label="Unpushed"
            :value="summary.unpushed"
            :tone="summary.unpushed > 0 ? 'warning' : 'neutral'"
            hint="work not on a remote"
            :active="filter === 'unpushed'"
            :loading="initialLoad"
            @select="setFilter('unpushed')"
          />
          <StatTile
            label="Behind remote"
            :value="summary.behind"
            hint="pull needed"
            :active="filter === 'behind'"
            :loading="initialLoad"
            @select="setFilter('behind')"
          />
          <StatTile
            label="CI failing"
            :value="summary.ciFailing"
            :tone="summary.ciFailing > 0 ? 'danger' : 'success'"
            hint="default branch or PRs"
            :active="filter === 'ci-failing'"
            :loading="initialLoad || (githubLoading && !summary.githubLoaded)"
            @select="setFilter('ci-failing')"
          />
          <StatTile
            label="Open PRs"
            :value="summary.openPrs"
            :hint="`${summary.myPrs} yours · ${summary.readyToMerge} ready to merge`"
            :active="filter === 'prs'"
            :loading="initialLoad || (githubLoading && !summary.githubLoaded)"
            @select="setFilter('prs')"
          />
          <StatTile
            label="Review requests"
            :value="summary.reviewRequests"
            :tone="summary.reviewRequests > 0 ? 'warning' : 'neutral'"
            hint="waiting on you"
            :active="false"
            :loading="initialLoad || (githubLoading && !summary.githubLoaded)"
            @select="setFilter('prs')"
          />
        </div>
      </section>

      <section
        v-if="actionItems.length > 0"
        aria-labelledby="actions-heading"
        class="rounded-surface border border-border bg-surface"
      >
        <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2
            id="actions-heading"
            class="text-sm font-semibold"
          >
            Needs a decision <span class="font-normal text-foreground-muted">({{ actionItems.length }})</span>
          </h2>
          <PDSButton
            v-if="actionItems.length > ACTION_PREVIEW"
            size="sm"
            appearance="outlined"
            @click="showAllActions = !showAllActions"
          >
            {{ showAllActions ? 'Show fewer' : `Show all ${actionItems.length}` }}
          </PDSButton>
        </div>
        <ul class="divide-y divide-border">
          <li
            v-for="{ repo, item } in visibleActions"
            :key="`${repo.name}:${item.worktree ?? ''}:${item.code}`"
          >
            <button
              type="button"
              class="flex w-full items-start gap-3 px-4 py-2.5 text-left text-sm hover:bg-neutral-muted"
              @click="selectedName = repo.name"
            >
              <SeverityIcon
                :severity="item.severity"
                class="mt-0.5 shrink-0"
              />
              <span class="w-28 shrink-0 truncate font-semibold sm:w-52">{{ repo.name }}</span>
              <span class="min-w-0 flex-1 [overflow-wrap:anywhere]"><span
                v-if="item.worktree"
                class="font-semibold"
                :title="item.worktree"
              >{{ shortWorktree(item.worktree) }}: </span>{{ item.message }}</span>
            </button>
          </li>
        </ul>
      </section>

      <section
        v-if="hasContent"
        aria-labelledby="repos-heading"
        class="flex flex-col gap-4"
      >
        <div class="flex flex-wrap items-end justify-between gap-4">
          <h2
            id="repos-heading"
            class="section-title"
          >
            Repositories <span class="text-sm font-normal text-foreground-muted">({{ repos.length }}<template v-if="overview && repos.length !== overview.repos.length"> of {{ overview.repos.length }}</template>)</span>
          </h2>
          <div class="flex flex-wrap items-center gap-3">
            <div class="w-64">
              <PDSInput
                v-model="search"
                type="search"
                placeholder="Search repo, branch or PR title"
                aria-label="Search repositories"
              />
            </div>
            <div class="w-52">
              <PDSSelect
                v-model="sortValue"
                :items="SORTS"
                aria-label="Sort repositories"
              />
            </div>
          </div>
        </div>

        <div
          class="flex flex-wrap gap-2"
          role="group"
          aria-label="Filter repositories"
        >
          <PDSButton
            v-for="option in FILTERS"
            :key="option.id"
            size="sm"
            :appearance="filter === option.id ? undefined : 'outlined'"
            :color="filter === option.id ? 'brand' : undefined"
            @click="filter = option.id"
          >
            {{ option.label }}<span
              v-if="filter === option.id"
              class="sr-only"
            > (selected)</span>
          </PDSButton>
        </div>

        <div
          v-if="initialLoad"
          class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
          aria-busy="true"
          aria-label="Loading repositories"
        >
          <div
            v-for="n in 6"
            :key="n"
            class="h-44 animate-pulse rounded-surface border border-border bg-surface"
          />
        </div>
        <p
          v-else-if="repos.length === 0"
          class="rounded-surface border border-dashed border-border p-8 text-center text-sm text-foreground-muted"
        >
          No repositories match the current filter.
        </p>
        <ul
          v-else
          class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
        >
          <li
            v-for="repo in repos"
            :key="repo.path"
          >
            <RepoCard
              :repo="repo"
              :github-loading="githubLoading"
              @select="selectedName = repo.name"
            />
          </li>
        </ul>
      </section>
    </main>

    <footer class="mx-auto flex w-full max-w-[84rem] flex-wrap justify-between gap-2 px-4 py-8 text-xs text-foreground-muted sm:px-8">
      <span>Repositories in {{ overview?.roots.join(' and ') ?? '…' }}</span>
      <span>This page only reads; “Fetch from remotes” is the one thing it changes.</span>
    </footer>

    <PDSSlideover v-model:open="detailOpen">
      <template #header>
        <span>{{ selected?.name }}</span>
      </template>
      <RepoDetail
        v-if="selected"
        :repo="selected"
      />
    </PDSSlideover>
  </div>
</template>
