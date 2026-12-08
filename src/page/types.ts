// Формы данных экрана (те же, что отдавал сервер MP Hub). Деньги — копейки (целые числа). Магазин — id компании Ozon.
export type { Totals, MetricKey as Metric, SkuRow, PostingView as PostingRow } from '../core/summary'
export type { Compare, DayRow, DaysResponse, Overview, ShopCard, Snapshot } from '../core/views'
export type { Paged, ShopInfo, ShopsResponse } from '../core/queries'
import type { Overview } from '../core/views'

export type SpendInfo = Overview['total']['spend']
export type PreviousInfo = Overview['previous']
