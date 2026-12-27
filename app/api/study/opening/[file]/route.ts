import { openingAsset } from '../../../../../src/server/opening-release'

export async function GET(_request: Request, ctx: { params: Promise<{ file: string }> }) {
  return openingAsset((await ctx.params).file)
}
