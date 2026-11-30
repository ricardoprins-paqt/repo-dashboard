import { themes } from '@paqtdesign/themes'

export type ColorMode = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'repo-dashboard:pds-theme'
export const MODE_STORAGE_KEY = 'repo-dashboard:theme'

/** Every theme of `@paqtdesign/themes`: `default` first, then by id. */
export const THEMES = themes.map(({ id, title }) => ({ id, title }))

/**
 * Runs in <head> before the first paint, so a stored or system dark preference never flashes the light mode.
 * Puts `.dark` or `.light` on <html>, which is what core's tokens (and `usePdsTheme`) switch on.
 */
export const MODE_INIT_SCRIPT = `(function(){try{var m=localStorage.getItem('${MODE_STORAGE_KEY}');if(m!=='light'&&m!=='dark'){m=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}var c=document.documentElement.classList;c.add(m);c.remove(m==='dark'?'light':'dark')}catch(e){}})()`

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  }
  catch {
    // Storage can be blocked (private mode); the choice then only lasts for this visit.
  }
}

function themeIdFromStorage(): string {
  try {
    const id = localStorage.getItem(THEME_STORAGE_KEY)
    if (id && THEMES.some(theme => theme.id === id)) return id
  }
  catch {
    // Blocked storage: use the default theme.
  }
  return THEMES[0]?.id ?? 'default'
}

/**
 * The theme (`@paqtdesign/themes`) and the light/dark mode of the whole app. The server cannot know either choice: it
 * renders the default theme, and the client adopts the stored choice before the app mounts (`plugins/pds-theme.client.ts`).
 * The theme code is loaded on the client only (it needs the browser).
 */
export function useThemeSelector() {
  const themeId = useState<string>('pds-theme-id', () => THEMES[0]?.id ?? 'default')
  const mode = useState<ColorMode>('pds-color-mode', () => 'light')

  /** Reads the stored choice and applies it. Called once by the client plugin. */
  async function init() {
    mode.value = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
    themeId.value = themeIdFromStorage()
    const { usePdsTheme } = await import('@paqtdesign/themes/use')
    await usePdsTheme(themeId.value, { dark: mode.value === 'dark' })
  }

  async function setTheme(id: string) {
    if (!THEMES.some(theme => theme.id === id)) return
    themeId.value = id
    remember(THEME_STORAGE_KEY, id)
    const { usePdsTheme } = await import('@paqtdesign/themes/use')
    await usePdsTheme(id, { dark: mode.value === 'dark' })
  }

  async function setMode(next: ColorMode) {
    mode.value = next
    remember(MODE_STORAGE_KEY, next)
    const { usePdsTheme } = await import('@paqtdesign/themes/use')
    await usePdsTheme(themeId.value, { dark: next === 'dark' })
  }

  return { themes: THEMES, themeId, mode, init, setTheme, setMode }
}
