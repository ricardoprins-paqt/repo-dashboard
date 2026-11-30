/** A group of open inbox items on the inbox page: what they have in common and what clears them. */
export interface InboxGroup {
  id: string
  title: string
  /** One line: what clears the group. */
  clear: string
  /** Items of these tasks (their numbers) belong to it, also the new ones. */
  byTask: number[]
  /** These items (their numbers) belong to it, whatever their task: wins over `byTask`. */
  byItem: number[]
}
