/** Applies the stored theme and mode (`@paqtdesign/themes`) before the app mounts. */
export default defineNuxtPlugin(async () => {
  await useThemeSelector().init()
})
