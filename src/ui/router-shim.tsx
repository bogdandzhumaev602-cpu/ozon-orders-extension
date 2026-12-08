// Набор элементов взят из MP Hub, где внутренние ссылки идут через react-router. В расширении одна страница и роутера нет:
// ссылка — обычная <a>. Подключается вместо 'react-router-dom' через alias (vite.config.ts, tsconfig.json).
import { forwardRef, type AnchorHTMLAttributes } from 'react'

export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ to, ...rest }, ref) {
  return <a ref={ref} href={to} {...rest} />
})
