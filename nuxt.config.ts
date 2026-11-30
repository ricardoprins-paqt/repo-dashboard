import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  modules: [
    // The default theme (core's recipes plus the theme) is what the server renders; the client then applies the
    // stored theme with `usePdsTheme` (see plugins/pds-theme.client.ts).
    ['@paqtdesign/nuxt', { customTheme: '@paqtdesign/themes/default.css' }],
    '@nuxt/eslint',
  ],
  devtools: { enabled: true },
  app: {
    head: {
      title: 'Repo Dashboard',
      htmlAttrs: { lang: 'en' },
      meta: [{ name: 'description', content: 'Git and GitHub status of all local repositories.' }],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
  css: [
    '~/assets/css/tailwind.css',
  ],
  // The page was called /fun before the loop became the lab loop.
  routeRules: { '/fun': { redirect: '/lab' } },
  // Loopback only: the dashboard runs git and gh against local repos, so it must not be exposed on the network.
  devServer: { host: '127.0.0.1', port: 3178 },
  compatibilityDate: '2026-10-12',
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      exclude: ['@paqtdesign/vue'],
    },
  },
  typescript: {
    strict: true,
    tsConfig: {
      compilerOptions: {
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
      },
    },
  },
  eslint: {
    config: {
      stylistic: {
        indent: 2,
        quotes: 'single',
        semi: false,
        commaDangle: 'always-multiline',
      },
    },
  },
})
