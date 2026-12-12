export type Theme = 'light' | 'dark'

const KEY = 'tema'
const SYSTEM_DARK = '(prefers-color-scheme: dark)'

/** Preferencia guardada si la hay; si no, la del sistema. */
export function resolveTheme(stored: string | null, systemDark: boolean): Theme {
  if (stored === 'light' || stored === 'dark') return stored
  return systemDark ? 'dark' : 'light'
}

function stored(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null // modo privado o almacenamiento bloqueado
  }
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme
}

/**
 * Aplica el tema y avisa cada vez que cambia: por el botón (que guarda la elección) o por el sistema
 * (solo si el usuario no eligió uno a mano).
 */
export function initTheme(onChange: (theme: Theme) => void): { toggle: () => void } {
  const media = window.matchMedia(SYSTEM_DARK)
  apply(resolveTheme(stored(), media.matches))
  const set = (theme: Theme) => {
    if (theme === currentTheme()) return
    apply(theme)
    onChange(theme)
  }
  media.addEventListener('change', (e) => {
    if (!stored()) set(e.matches ? 'dark' : 'light')
  })
  return {
    toggle() {
      const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem(KEY, next)
      } catch {
        // sin almacenamiento: el cambio vale solo para esta visita
      }
      set(next)
    },
  }
}
