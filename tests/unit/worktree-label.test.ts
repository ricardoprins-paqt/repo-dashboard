import { describe, expect, it } from 'vitest'
import { shortWorktree } from '../../app/utils/worktree-label'

describe('shortWorktree', () => {
  it('keeps session labels', () => {
    expect(shortWorktree('Session 12')).toBe('Session 12')
  })
  it('cuts a long folder to its last three parts', () => {
    expect(shortWorktree('~/workspace/lss-001-claude-workspace-13/.work/sizing/a/paqt-ds')).toBe('…/sizing/a/paqt-ds')
  })
  it('keeps a short folder', () => {
    expect(shortWorktree('~/workspace/paqt-ds')).toBe('~/workspace/paqt-ds')
  })
})
