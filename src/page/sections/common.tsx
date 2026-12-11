// Общее для разделов: строка «данные на … · Обновить», сообщение о сбое загрузки и открытие кабинета.
import { formatRelative } from '@format'
import { Banner, Button, Row, Spinner, Text } from '@ui'
import type { ReactNode } from 'react'
import { CABINET_URL } from '../../core/cabinet'
import type { JobState } from '../../core/status'

export const openCabinet = () => void chrome.tabs.create({ url: CABINET_URL })

/** Когда читались данные раздела и кнопка «Обновить»; пока идёт чтение — просто «Считаем…». */
export function SyncControl({ job, loadedAt, onSync, label = 'Обновить', children }: { job: JobState; loadedAt: string | null | undefined; onSync: () => void; label?: string; children?: ReactNode }) {
  return (
    <Row gap="sm" wrap>
      {job.running ? (
        <Row gap="xs">
          <Spinner size="sm" />
          <Text tone="muted" variant="small">
            Считаем…
          </Text>
        </Row>
      ) : (
        <Text tone="muted" variant="small">
          {loadedAt ? `данные из кабинета: ${formatRelative(loadedAt)}` : 'ещё не загружалось'}
        </Text>
      )}
      {children}
      <Button icon="refresh" size="sm" disabled={job.running} onClick={onSync}>
        {label}
      </Button>
    </Row>
  )
}

/** Почему загрузка не прошла: кабинет закрыт, нужен вход или ошибка. Пока всё хорошо — ничего. */
export function JobError({ job, onRetry }: { job: JobState; onRetry: () => void }) {
  if (job.running || !job.outcome || job.outcome === 'ok') return null
  const closed = job.outcome === 'no-cabinet'
  return (
    <Banner
      tone={job.outcome === 'error' ? 'negative' : 'warning'}
      title={closed ? 'Кабинет Ozon не открыт' : job.outcome === 'login' ? 'Нужен вход в кабинет Ozon' : 'Не получилось прочитать кабинет'}
      actions={
        <Row gap="sm">
          {closed || job.outcome === 'login' ? (
            <Button size="sm" onClick={openCabinet}>
              Открыть кабинет
            </Button>
          ) : null}
          <Button size="sm" icon="refresh" onClick={onRetry}>
            Повторить
          </Button>
        </Row>
      }
    >
      {closed ? 'Откройте seller.ozon.ru в соседней вкладке этого браузера (под своим входом) и нажмите «Повторить». Расширение читает кабинет только из открытой вами вкладки.' : job.error}
    </Banner>
  )
}

/** Копейки -> рубли без копеек, с минусом и пробелами: для таблиц. */
export const share = (part: number, whole: number): number | null => (whole !== 0 ? part / whole : null)
