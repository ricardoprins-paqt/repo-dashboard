<script setup lang="ts">
/** A small bar chart of one measure. Every bar shows its value, so the list reads the same without seeing the bars. */
const props = defineProps<{ bars: UsageBar[], label: string, max?: number }>()

const top = computed(() => props.max ?? Math.max(...props.bars.map(b => b.value), 0))
const part = (bar: UsageBar) => (top.value && bar.value ? Math.max(bar.value / top.value, 0.01) : 0)
</script>

<template>
  <ol
    class="flex gap-1"
    :aria-label="label"
  >
    <li
      v-for="bar in bars"
      :key="bar.key"
      class="min-w-0 flex-1"
    >
      <component
        :is="bar.to ? resolveComponent('NuxtLink') : 'div'"
        :to="bar.to"
        :aria-current="bar.current ? 'true' : undefined"
        class="flex flex-col items-center gap-1 rounded text-xs"
        :class="bar.to ? 'group' : ''"
      >
        <span
          class="order-3"
          :class="bar.current ? 'font-semibold' : 'text-foreground-muted group-hover:underline'"
        >{{ bar.label }}</span>
        <span class="order-1 flex h-36 w-full flex-col items-center justify-end gap-1 border-b border-border">
          <span class="tabular-nums">{{ bar.text }}</span>
          <span
            class="w-full max-w-6 shrink rounded-t bg-info group-hover:opacity-80"
            :class="bars.some(b => b.current) && !bar.current ? 'opacity-50' : ''"
            :style="{ height: `calc((100% - 1.25rem) * ${part(bar)})` }"
            aria-hidden="true"
          />
        </span>
      </component>
    </li>
  </ol>
</template>
