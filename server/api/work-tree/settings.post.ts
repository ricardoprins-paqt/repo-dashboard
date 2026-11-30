import { setFollowedRepos } from '../../lib/work-tree-settings'

/** `POST /api/work-tree/settings` `{ followedRepos }`: the repos whose colleague PRs always show on the work tree. */
export default defineEventHandler(async (event): Promise<{ followedRepos: string[] }> => {
  assertLocalAction(event)
  const body = await readBody<{ followedRepos?: unknown }>(event)
  try {
    return { followedRepos: setFollowedRepos(body.followedRepos).followedRepos }
  }
  catch (e) {
    throw createError({ statusCode: 400, statusMessage: (e as Error).message })
  }
})
