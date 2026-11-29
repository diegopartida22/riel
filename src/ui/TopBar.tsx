import type { ViewCounts } from "../data";
import { SYSTEM_VIEWS, type SystemKind } from "../state/views";
import { Search, Settings, Terminal, X } from "./icons";
import { SYSTEM_ICONS } from "./listas";

export interface TopBarProps {
  query: string;
  onQuery: (query: string) => void;
  /** La lista del sistema que se está mirando, o nula si lo que hay delante es otra cosa. */
  active: SystemKind | null;
  /** Lo pendiente de cada lista, para la cifra de su pestaña. */
  counts: ViewCounts;
  onView: (kind: SystemKind) => void;
  sessionsOpen: boolean;
  onSessions: () => void;
  /** Recibe el rectángulo del `⚙︎` para anclar el popover. */
  onSettings: (anchor: DOMRect) => void;
  settingsOpen: boolean;
  /** Pinta el punto del `⚙︎` cuando hay una versión nueva esperando. */
  updateReady: boolean;
  ref?: React.Ref<HTMLInputElement>;
}

/** En la barra «Completadas» no cabe entera junto a la búsqueda; el encabezado sí la dice. */
const SHORT: Partial<Record<SystemKind, string>> = { completadas: "Hechas" };

/**
 * La barra de arriba (spec 3.4): las cuatro listas del sistema, la búsqueda, las sesiones de
 * Claude y los ajustes. Siempre a la vista.
 *
 * Sustituye a la pantalla de listas de la 1.0. Aquella contestaba «qué hay» con cuatro mosaicos,
 * pero cobraba un clic por cada lectura: se abría el panel, se elegía una lista y solo entonces
 * se veía una tarea. Las mismas cuatro cuentas caben aquí arriba como pestañas, y lo que se
 * abre debajo es ya la lista.
 *
 * La elegida enseña su nombre; las demás, su glifo y su cifra. Es lo que deja sitio para que la
 * búsqueda siga siendo un campo y no un icono — escribir es más rápido que acertarle a una lupa.
 */
export function TopBar({
  query,
  onQuery,
  active,
  counts,
  onView,
  sessionsOpen,
  onSessions,
  onSettings,
  settingsOpen,
  updateReady,
  ref,
}: TopBarProps) {
  return (
    <header className="topbar">
      <nav className="views" aria-label="Listas">
        {SYSTEM_VIEWS.map(({ kind, label }, index) => {
          const Icon = SYSTEM_ICONS[kind];
          const on = active === kind;
          // Completadas no lleva cifra: es un archivo que solo crece, y un número que sube cada
          // vez que se cumple algo se leería como algo pendiente.
          const count = kind === "completadas" ? 0 : counts[kind];
          const overdue = kind === "hoy" && counts.vencidas > 0;
          return (
            <button
              key={kind}
              type="button"
              className={`views__tab${on ? " is-on" : ""}`}
              aria-pressed={on}
              aria-label={count ? `${label}: ${count}` : label}
              title={`${label} (⌘${index + 1})`}
              onClick={() => onView(kind)}
            >
              <Icon size={14} aria-hidden />
              {on && <span className="views__name">{SHORT[kind] ?? label}</span>}
              {count > 0 && (
                <span className={`views__count${overdue ? " is-overdue" : ""}`} aria-hidden>
                  {count > 999 ? "999+" : count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Un campo con su forma, como el buscador de cualquier ventana del sistema: la lupa, el
          texto y la equis dentro de la misma píldora. Es un `label` para que pulsar la lupa
          también enfoque. */}
      <label className="topbar__search">
        <Search className="topbar__glass" size={13} aria-hidden />

        <input
          ref={ref}
          type="search"
          className="topbar__field"
          value={query}
          placeholder="Buscar"
          aria-label="Buscar tareas"
          spellCheck={false}
          autoComplete="off"
          /* ↓ desde aquí baja a la lista en vez de morirse en el campo. Es lo que hacen Spotlight
             y el buscador del Finder, y sin ello escribir y elegir con el teclado no se puede. */
          data-into-list
          onChange={(event) => onQuery(event.target.value)}
        />

        {/* La equis solo existe cuando hay algo que borrar. Escape hace lo mismo sin tener que
            apuntarle. */}
        {query && (
          <button
            type="button"
            className="topbar__clear"
            aria-label="Limpiar la búsqueda"
            onClick={() => onQuery("")}
          >
            <X size={11} aria-hidden />
          </button>
        )}
      </label>

      {/* Aparte de las listas, porque no es una (spec 17.6): ni se completa nada ahí ni entra
          nada desde la captura. */}
      <button
        type="button"
        className={`topbar__gear${sessionsOpen ? " is-open" : ""}`}
        aria-label="Sesiones de Claude"
        aria-pressed={sessionsOpen}
        title="Sesiones de Claude (⌘5)"
        onClick={onSessions}
      >
        <Terminal size={15} aria-hidden />
      </button>

      {/* El punto es todo el aviso que se da de una versión nueva. Va en la tinta de acento
          neutra incluso dentro de un proyecto: la actualización no es del proyecto que se esté
          mirando, y teñirla de su color diría que sí. */}
      <button
        type="button"
        className={`topbar__gear${settingsOpen ? " is-open" : ""}${updateReady ? " has-update" : ""}`}
        aria-label={updateReady ? "Ajustes — hay una versión nueva" : "Ajustes"}
        aria-haspopup="dialog"
        aria-expanded={settingsOpen}
        data-menu-trigger
        onClick={(event) => onSettings(event.currentTarget.getBoundingClientRect())}
      >
        <Settings size={15} aria-hidden />
      </button>
    </header>
  );
}
