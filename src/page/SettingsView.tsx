// Настройки расширения (как настройки модуля в MP Hub): окно обновления, когда окно расширения обновляет само, паузы между
// запросами к кабинету. Здесь же: копия данных (перенос в другой браузер), что хранит расширение и удаление всех данных.
import { Banner, Button, Card, CardHeader, ConfirmDialog, Field, FormGrid, Input, Row, Stack, Text, useToast } from '@ui'
import { useEffect, useState } from 'react'
import { formatDateTime } from '@format'
import { clearAll, exportData, importData, parseBackup, type Backup } from '../core/db'
import { normalizeSettings, type Settings } from '../core/settings'
import { dataChanged, saveSettings, useSettings } from './data'
import { pickFile, saveBytes } from './files'

export function SettingsView() {
  const toast = useToast()
  const settings = useSettings()
  const [windowDays, setWindowDays] = useState(String(settings.windowDays))
  const [stale, setStale] = useState(String(settings.staleMinutes))
  const [pauseMin, setPauseMin] = useState(String(settings.pauseMin))
  const [pauseMax, setPauseMax] = useState(String(settings.pauseMax))
  const [clearing, setClearing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [restore, setRestore] = useState<Backup | null>(null)
  useEffect(() => {
    setWindowDays(String(settings.windowDays))
    setStale(String(settings.staleMinutes))
    setPauseMin(String(settings.pauseMin))
    setPauseMax(String(settings.pauseMax))
  }, [settings.windowDays, settings.staleMinutes, settings.pauseMin, settings.pauseMax])

  const save = async () => {
    const next = normalizeSettings({ ...settings, windowDays: Number(windowDays), staleMinutes: Number(stale), pauseMin: Number(pauseMin.replace(',', '.')), pauseMax: Number(pauseMax.replace(',', '.')) })
    try {
      await saveSettings(next)
      toast.success('Настройки сохранены')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }
  const confirmClear = () => {
    setBusy(true)
    clearAll()
      .then(() => {
        toast.success('Все данные расширения удалены')
        setClearing(false)
        dataChanged()
      })
      .catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }

  const saveCopy = async () => {
    try {
      const backup = await exportData(settings)
      saveBytes(`Ozon Хаб — копия данных ${backup.exported_at.slice(0, 10)}.json`, new TextEncoder().encode(JSON.stringify(backup)), 'application/json')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }
  const pickCopy = async () => {
    const file = await pickFile('.json,application/json')
    if (!file) return
    try {
      setRestore(parseBackup(await file.text()))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }
  const confirmRestore = () => {
    if (!restore) return
    setBusy(true)
    importData(restore)
      .then(async (counts) => {
        if (restore.settings) await saveSettings(normalizeSettings(restore.settings as Partial<Settings>))
        toast.success(`Данные загружены: магазинов ${counts.shops}, строк заказов ${counts.postings}, себестоимость — ${counts.costs} товаров`)
        setRestore(null)
        dataChanged()
      })
      .catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }

  return (
    <Stack gap="lg">
      <Card>
        <Stack gap="md">
          <CardHeader title="Обновление" subtitle="Заказы и расход на рекламу. Обновляются, когда кабинет Ozon открыт в одной из вкладок браузера" />
          <FormGrid>
            <Field label="Окно обновления, дней" hint="За сколько последних дней заказы перечитываются при обновлении (2 = сегодня и вчера). Первое обновление нового дня всегда перечитывает 7 дней: так подтягиваются отмены задним числом. До 90.">
              <Input type="number" value={windowDays} onChange={setWindowDays} />
            </Field>
            <Field label="Обновлять заказы самому, если данным больше, минут" hint="Когда открыто окно расширения или раздел «Заказы». 0 — только по кнопке «Обновить».">
              <Input type="number" value={stale} onChange={setStale} />
            </Field>
            <Field label="Пауза между запросами, от (с)" hint="Случайная пауза между запросами к кабинету Ozon (по умолчанию 0,3–0,6 с).">
              <Input type="number" value={pauseMin} onChange={setPauseMin} />
            </Field>
            <Field label="Пауза между запросами, до (с)">
              <Input type="number" value={pauseMax} onChange={setPauseMax} />
            </Field>
          </FormGrid>
          <Row>
            <Button variant="primary" onClick={() => void save()}>
              Сохранить
            </Button>
          </Row>
        </Stack>
      </Card>
      <Card>
        <Stack gap="sm">
          <CardHeader title="Копия данных" subtitle="Чтобы перенести всё в другой браузер или на другой компьютер: заказы, расход, начисления, остатки, себестоимость, налог, словарь статей и настройки" />
          <Row gap="sm" wrap>
            <Button icon="download" onClick={() => void saveCopy()}>
              Сохранить копию
            </Button>
            <Button onClick={() => void pickCopy()}>Загрузить копию</Button>
          </Row>
        </Stack>
      </Card>
      <ConfirmDialog open={restore !== null} title="Загрузить копию данных?" confirmLabel="Загрузить" loading={busy} onConfirm={confirmRestore} onCancel={() => setRestore(null)}>
        <Text>Данные в этом браузере заменятся данными из копии от {restore ? formatDateTime(restore.exported_at) : ''}.</Text>
      </ConfirmDialog>
      <Card>
        <Stack gap="sm">
          <CardHeader title="Что хранит и отправляет расширение" />
          <Text variant="small">
            Расширение работает только с кабинетом seller.ozon.ru под вашим входом в этом браузере и только читает: отправления FBO и FBS, расход из «Продвижения», начисления, отчёты «Заказы» и «Управление остатками», список товаров. В кабинете ничего не меняется.
          </Text>
          <Text variant="small">
            Всё собранное и введённое вами (заказы, расход, начисления, остатки, себестоимость, налог, словарь статей) хранится только в этом браузере (IndexedDB). Куки, токены и пароли расширение не читает и не хранит; имена, адреса и телефоны покупателей не сохраняет. Никуда, кроме Ozon, данные не отправляются.
          </Text>
        </Stack>
      </Card>
      <Banner
        tone="negative"
        title="Удалить все данные"
        actions={
          <Button size="sm" variant="danger" onClick={() => setClearing(true)}>
            Удалить всё
          </Button>
        }
      >
        Удаляет из этого браузера всё собранное и введённое: заказы, расход, магазины, начисления, остатки, себестоимость, налог, словарь статей и настройки разделов. Настройки обновления остаются.
      </Banner>
      <ConfirmDialog open={clearing} title="Удалить все данные?" confirmLabel="Удалить" loading={busy} onConfirm={confirmClear} onCancel={() => setClearing(false)}>
        <Text>Все собранные данные расширения в этом браузере будут удалены. Вернуть их можно только новым обновлением (по умолчанию — за последнюю неделю).</Text>
      </ConfirmDialog>
    </Stack>
  )
}
