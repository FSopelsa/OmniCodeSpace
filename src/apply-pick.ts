import type { Fields, Version } from '../server/agents.ts'
import type { WeightsEntry } from '../server/suggest.ts'

type Applied = NonNullable<WeightsEntry['applied']>

export async function applyPick(
  save: (fields: Fields) => Promise<unknown>,
  record: (applied: Applied) => Promise<unknown>,
  version: Version,
  { model, effort, dataAsOf }: Pick<Applied, 'model' | 'effort' | 'dataAsOf'>,
  now: string,
): Promise<void> {
  const { tool, description, tools, instructions } = version
  await save({ description, tools, instructions, model, effort })
  await record({ tool, model, effort, at: now, dataAsOf })
}
