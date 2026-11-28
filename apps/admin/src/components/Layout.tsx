import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { ROLE_LABEL, daysUntilBlackFriday, type Capability } from '@promoeye/shared'
import { useAuth } from '../context/auth'
import { useRun } from '../context/run'
import { useNow } from '../lib/hooks'
import { formatClock, formatDate } from '../lib/format'

/** Cada seção some do menu de quem não tem a permissão (o servidor também recusa). */
const NAV: { to: string; label: string; end?: boolean; cap?: Capability | 'account' }[] = [
  { to: '/', label: 'Painel', end: true },
  { to: '/itens', label: 'Itens' },
  { to: '/ofertas', label: 'Ofertas' },
  { to: '/lojas', label: 'Lojas', cap: 'stores' },
  { to: '/catalogo', label: 'Catálogo', cap: 'catalog' },
  { to: '/alertas', label: 'Alertas', cap: 'alerts' },
  { to: '/whatsapp', label: 'WhatsApp', cap: 'whatsapp' },
  { to: '/telegram', label: 'Telegram', cap: 'telegram' },
  { to: '/usuarios', label: 'Usuários', cap: 'users' },
  { to: '/configuracoes', label: 'Configurações', cap: 'settings' },
  { to: '/conta', label: 'Minha conta', cap: 'account' },
]

function Brand() {
  return (
    <span className="brand">
      <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
        <ellipse cx="16" cy="16" rx="13" ry="8" fill="#EDEADE" />
        <circle cx="16" cy="16" r="5" fill="#FF5F03" />
        <circle cx="16" cy="16" r="2" fill="#072C2C" />
      </svg>
      <span className="brand-name">PromoEye</span>
    </span>
  )
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { can, user } = useAuth()
  const shown = NAV.filter((n) => !n.cap || (n.cap === 'account' ? Boolean(user) : can(n.cap)))
  return (
    <ul className="nav-list">
      {shown.map((n) => (
        <li key={n.to}>
          <NavLink to={n.to} end={n.end} className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`} onClick={onNavigate}>
            {n.label}
          </NavLink>
        </li>
      ))}
    </ul>
  )
}

function BlackFridayCountdown() {
  const { days, date } = daysUntilBlackFriday()
  const when = date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' })
  return (
    <p className="bf-countdown">
      {days === 0 ? (
        <strong>Hoje é Black Friday</strong>
      ) : (
        <>
          Black Friday em <strong>{days === 1 ? '1 dia' : `${days} dias`}</strong>
          <span className="bf-date"> · {when}</span>
        </>
      )}
    </p>
  )
}

export function RunButton() {
  const { can } = useAuth()
  const { phase, start, startedAt } = useRun()
  const running = phase === 'running' || phase === 'starting'
  const now = useNow(running)
  const elapsed = startedAt ? now - startedAt : 0

  // Coleta é uma por vez para o servidor inteiro: só o admin dispara.
  if (!can('collect')) {
    return running ? (
      <p className="run-control muted small" aria-live="polite">
        <span className="spinner" aria-hidden="true" /> Coleta em andamento… {phase === 'running' ? formatClock(elapsed) : ''}
      </p>
    ) : null
  }

  return (
    <div className="run-control">
      <button type="button" className="btn btn-accent" onClick={() => void start()} disabled={running} aria-describedby="run-status">
        {running ? (
          <>
            <span className="spinner spinner-dark" aria-hidden="true" />
            Buscando… {phase === 'running' ? formatClock(elapsed) : ''}
          </>
        ) : (
          'Buscar agora'
        )}
      </button>
      <span id="run-status" className="sr-only" aria-live="polite">
        {phase === 'running' ? 'Coleta em andamento.' : phase === 'finished' ? 'Coleta concluída.' : ''}
      </span>
    </div>
  )
}

/** Faixa no topo: a amostra para quem não entrou; a validade para a conta de teste. */
function AccessBanner() {
  const { user, role, setWantsLogin } = useAuth()
  if (role === 'GUEST') {
    return (
      <div className="notice notice-info access-banner" role="status">
        <p>
          <strong>Você está vendo a amostra da PromoEye.</strong> São os itens que a PromoEye acompanha nas lojas, só para olhar.
          Com uma conta você cadastra os seus itens e acompanha o preço deles.
        </p>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setWantsLogin(true)}>
          Entrar
        </button>
      </div>
    )
  }
  if (user?.role === 'USER') {
    return (
      <div className="notice notice-info access-banner" role="status">
        <p>
          <strong>Conta de teste</strong>
          {user.accessUntil ? ` até ${formatDate(user.accessUntil)}` : ''}: até {user.items.limit} itens e{' '}
          {user.previewsPerHour} testes de busca por hora. Para acompanhar mais itens, fale com a PromoEye sobre a conta VIP.
        </p>
      </div>
    )
  }
  return null
}

function SidebarUser() {
  const { user, role, logout, setWantsLogin } = useAuth()
  if (!user) {
    return (
      <>
        <p className="sidebar-user">{role ? ROLE_LABEL[role] : ''}</p>
        <button type="button" className="sidebar-link" onClick={() => setWantsLogin(true)}>
          Entrar
        </button>
      </>
    )
  }
  return (
    <>
      <p className="sidebar-user" title={user.email}>
        {user.name}
        <span className="sidebar-role">{ROLE_LABEL[user.role]}</span>
      </p>
      <button type="button" className="sidebar-link" onClick={() => void logout()}>
        Sair
      </button>
    </>
  )
}

export function Layout() {
  const { user, logout, setWantsLogin } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()

  useEffect(() => setMenuOpen(false), [location.pathname])

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Pular para o conteúdo
      </a>

      <aside className="sidebar" aria-label="Navegação principal">
        <div className="sidebar-top">
          <Brand />
        </div>
        <nav aria-label="Seções do painel">
          <NavLinks />
        </nav>
        <div className="sidebar-bottom">
          <a className="sidebar-link" href="/" target="_blank" rel="noopener">
            Ver vitrine
          </a>
          <SidebarUser />
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span className="menu-icon" aria-hidden="true" />
            <span className="sr-only">{menuOpen ? 'Fechar menu' : 'Abrir menu'}</span>
          </button>
          <span className="topbar-brand">
            <Brand />
          </span>
          <BlackFridayCountdown />
          <RunButton />
        </header>

        {menuOpen && (
          <nav id="mobile-nav" className="mobile-nav" aria-label="Seções do painel">
            <NavLinks onNavigate={() => setMenuOpen(false)} />
            <div className="mobile-nav-foot">
              <a className="nav-link" href="/" target="_blank" rel="noopener">
                Ver vitrine
              </a>
              {user ? (
                <button type="button" className="nav-link" onClick={() => void logout()}>
                  Sair ({user.name})
                </button>
              ) : (
                <button type="button" className="nav-link" onClick={() => setWantsLogin(true)}>
                  Entrar
                </button>
              )}
            </div>
          </nav>
        )}

        <main id="main" className="content" tabIndex={-1}>
          <AccessBanner />
          <Outlet />
        </main>
      </div>
    </div>
  )
}
