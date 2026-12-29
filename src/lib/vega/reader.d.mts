export type Translation = 'counter' | 'cap' | 'earlierOffer' | 'cardOrder' | 'hiddenLead' | 'rejoined'
export type Menu = {
  translation?: Translation
  actions: {move: string; weight: number | bigint; win: number | null}[]
  total: number | bigint
  reach?: number
  own?: number
  ownZero: boolean | null
  opponentZero: boolean | null
}
export class Page {
  constructor(buffer: ArrayBuffer, seat: number, cards: number[], score: number[], binding?: {tc:number; strategy:string})
  lookup(history:string[]): Menu|null
  read(index:number): Menu
  count:number
  offers?:{n:number; table:Uint32Array; view?:DataView}
}
export function pageSize(words:Uint32Array,format:number):number
export function readOffer(offers:NonNullable<Page["offers"]>,index:number,rank:number):Menu
export function handCode(cards: number[]): number
export function decision(page: Page, events: string[]): Menu | null
export const comparison: typeof decision
export function attachOffers(page: Page, buffer: ArrayBuffer): Page
export function eleven(doc: unknown, seat: number, cards: number[], events: string[]): Menu
export function sample(menu: Menu): string
export function dealValue(cards: number[][], score: number[], policies: ((events:string[])=>Menu|null)[], prices: number[]): number
