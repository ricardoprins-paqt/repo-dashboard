import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanRepos, DEFAULT_FOLLOWED_REPOS, hide, readSettings, setFollowedRepos, unhide } from '../../server/lib/work-tree-settings'

const file = () => join(mkdtempSync(join(tmpdir(), 'work-tree-')), 'nested', 'work-tree.json')
const entry = (id: string) => ({ id, stamp: 'OPEN|false', kind: 'pr' as const, title: `Title of ${id}`, url: 'https://github.com/a/b/pull/1', route: null })

describe('the work tree settings file', () => {
  it('starts with the followed repos temp-maintenance-crew and architecture and nothing hidden', () => {
    expect(readSettings(file())).toEqual({ followedRepos: ['paqtcom/temp-maintenance-crew', 'paqtcom/architecture'], hidden: {}, relations: [], groups: expect.any(Array), inboxGroups: expect.any(Array) })
    expect(DEFAULT_FOLLOWED_REPOS).toHaveLength(2)
  })

  it('keeps the followed repos in the file, so every device sees the same, and creates the folder', () => {
    const path = file()
    expect(setFollowedRepos(['paqtcom/a', 'https://github.com/paqtcom/b/'], path).followedRepos).toEqual(['paqtcom/a', 'paqtcom/b'])
    expect(readSettings(path).followedRepos).toEqual(['paqtcom/a', 'paqtcom/b'])
    expect(JSON.parse(readFileSync(path, 'utf-8')).followedRepos).toEqual(['paqtcom/a', 'paqtcom/b'])
    // An empty list is a choice too: it does not bring the defaults back.
    expect(setFollowedRepos([], path).followedRepos).toEqual([])
    expect(readSettings(path).followedRepos).toEqual([])
  })

  it('refuses a value that is not a repo, a long list, and a list that is not a list', () => {
    expect(() => cleanRepos(['no-slash'])).toThrow('not a repo')
    expect(() => cleanRepos(['a/b c'])).toThrow('not a repo')
    expect(() => cleanRepos('a/b')).toThrow('must be a list')
    expect(() => cleanRepos(Array.from({ length: 51 }, (_, i) => `o/r${i}`))).toThrow('At most')
    expect(cleanRepos(['O/R', 'o/r'])).toEqual(['O/R'])
  })

  it('hides and shows again, and keeps the stamp it was hidden with', () => {
    const path = file()
    hide(entry('pr:a/b#1'), path, new Date('2026-11-30T10:00:00Z'))
    hide(entry('item:5'), path, new Date('2026-11-30T11:00:00Z'))
    const settings = readSettings(path)
    expect(Object.keys(settings.hidden).sort()).toEqual(['item:5', 'pr:a/b#1'])
    expect(settings.hidden['pr:a/b#1']).toMatchObject({ stamp: 'OPEN|false', hiddenAt: '2026-11-30T10:00:00.000Z', title: 'Title of pr:a/b#1' })
    unhide('pr:a/b#1', path)
    expect(Object.keys(readSettings(path).hidden)).toEqual(['item:5'])
    expect(readSettings(path).followedRepos).toEqual(DEFAULT_FOLLOWED_REPOS)
  })

  it('refuses to hide something without an id', () => {
    expect(() => hide(entry(''), file())).toThrow('Not something')
  })

  it('falls back to the defaults for a file that cannot be read, and the next change writes a fresh one', () => {
    const path = file()
    setFollowedRepos(['x/y'], path)
    writeFileSync(path, '{ broken')
    expect(readSettings(path).followedRepos).toEqual(DEFAULT_FOLLOWED_REPOS)
    unhide('nothing', path)
    expect(readSettings(path).followedRepos).toEqual(DEFAULT_FOLLOWED_REPOS)
  })
})
