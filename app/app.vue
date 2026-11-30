<script setup lang="ts">
useHead({
  script: [{ key: 'theme-init', innerHTML: MODE_INIT_SCRIPT, tagPosition: 'head' }],
})
</script>

<template>
  <NuxtRouteAnnouncer />
  <NuxtPage />
</template>
