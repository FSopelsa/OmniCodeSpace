import type { Device } from '../server/devices.ts'

export const deviceStanding = ({ behind, report: { unpushed } }: Device) => [
  behind === null ? 'Unknown until the next fetch' : behind > 0 && `${behind} behind GitHub`,
  unpushed > 0 && `${unpushed} ${unpushed === 1 ? 'commit' : 'commits'} not pushed`,
].filter(Boolean).join(', ') || 'Up to date with GitHub'

export const otherStanding = ({ name, behind, unpushed }: Device['others'][number]) =>
  behind === null ? `Unknown against ${name} until the next fetch`
    : behind === 0 ? `Has everything ${name} has`
      : `${behind} behind ${name}${unpushed ? ` (${name} has ${unpushed} not pushed)` : ''}`
