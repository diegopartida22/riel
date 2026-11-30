import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { disable, enable } from "@tauri-apps/plugin-autostart";
import { save } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { RETENTIONS, countSweepable, dbPath, exportName, snapshot, type Retention } from "../data";
import type { Atajo as AtajoState } from "../state/atajo";
import type { Editor } from "../state/editors";
import { FECHAS_NUEVAS, type FechaNueva } from "../state/fechaNueva";
import { HORIZONTES, type Horizonte } from "../state/horizonte";
import { notificationPermission, type Permission } from "../state/notifications";
import type { StartKind } from "../state/preferencias";
import { ROW_TEXTS, type RowText } from "../state/rowText";
import { TRAY_GLYPHS, type TrayGlyph } from "../state/trayGlyph";
import type { Updates } from "../state/updates";
import { SYSTEM_VIEWS } from "../state/views";
import { ChevronRight } from "./icons";
import { SYSTEM_ICONS } from "./listas";
import { Atajo, Choices } from "./prefs";
import { Switch } from "./Switch";

export interface SettingsSheetProps {
  /** La agenda del día en Hoy y el permiso del Calendario (spec 15). */
  agenda: boolean;
  onAgenda: (value: boolean) => void;
  calendar: Permission | null;
  /** El vínculo con Recordatorios y su permiso (spec 16). */
  reminders: boolean;
  onReminders: (value: boolean) => void;
  remindersPermission: Permission | null;
  /** Cuántas listas están vinculadas, para no mandar a elegir a quien ya eligió. */
  reminderLists: number;
  onPickLists: () => void;
  updates: Updates;
  onImport: () => void;
  onUninstall: () => void;

  retention: Retention;
  onRetention: (retention: Retention) => void;
  startView: StartKind;
  onStartView: (kind: StartKind) => void;
  rowText: RowText;
  onRowText: (value: RowText) => void;
  horizonte: Horizonte;
  onHorizonte: (value: Horizonte) => void;
  /** Con qué fecha nace una tarea a la que no se le escribió ninguna (spec 6). */
  fechaNueva: FechaNueva;
  onFechaNueva: (value: FechaNueva) => void;
  trayGlyph: TrayGlyph;
  onTrayGlyph: (value: TrayGlyph) => void;
  atajo: AtajoState;
  editors: Editor[];
  editor: Editor | null;
  onEditor: (id: string) => void;
  onClose: () => void;
}

const NOTIFICATIONS_PANE = "x-apple.systempreferences:com.apple.preference.notifications";
const CALENDAR_PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars";
const REMINDERS_PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders";

/** La salida manual cuando el actualizador no puede: bajar el `.dmg` a mano siempre funciona. */
const RELEASES = "https://github.com/diegopartida22/riel/releases/latest";

/** Lo que espera la cuenta de completadas tras la última tecla, antes de consultar la base. */
const COUNT_MS = 120;

/**
 * Lo que contesta Rust sobre el arranque al iniciar sesión. `disponible` es falso corriendo en
 * `tauri dev`, donde no hay `.app` que registrar en `launchd`.
 */
interface Autostart {
  disponible: boolean;
  puesto: boolean;
}

const autostartState = () => invoke<Autostart>("autostart_state");

/** Un grupo de Ajustes: su rótulo y sus renglones sobre una tarjeta, como en Ajustes del Sistema. */
function Grupo({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h2 className="ajustes__section">{title}</h2>
      <div className="ajustes__card">{children}</div>
    </>
  );
}

/** Un renglón que hace algo al pulsarlo. Con `lleva`, un `›`: no decide aquí, abre su hoja. */
function Accion({
  children,
  detail,
  lleva = false,
  danger = false,
  disabled = false,
  onClick,
}: {
  children: ReactNode;
  /** Lo que se lee al otro extremo: el estado de lo que el renglón abre. */
  detail?: ReactNode;
  lleva?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`ajustes__item${danger ? " ajustes__item--danger" : ""}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="ajustes__item-label">{children}</span>
      {detail !== undefined && <span className="ajustes__detail">{detail}</span>}
      {lleva && <ChevronRight size={12} className="ajustes__chevron" aria-hidden />}
    </button>
  );
}

/**
 * Ajustes, entero y en un solo sitio (spec 8): ocupa el área de contenido, con sus grupos en
 * tarjetas.
 *
 * Hasta la 1.1 eran dos superficies —un popover colgado del `⚙︎` con lo que se pulsa de paso y
 * una hoja con lo que se decide mirando— y la frontera entre las dos había que aprendérsela:
 * el arranque al iniciar sesión estaba en una y el atajo en la otra. El popover, además, era un
 * menú: una columna de renglones de texto sin nada que dijera cuál era un interruptor, cuál
 * abría algo y cuál salía de la app. Aquí cada grupo dice de qué es, y cada renglón enseña a su
 * derecha qué clase de cosa es: un interruptor, un segmentado, un `›` o nada.
 *
 * Cada opción guarda al pulsarse, así que el botón es «Listo» y no «Guardar».
 */
export function SettingsSheet({
  agenda,
  onAgenda,
  calendar,
  reminders,
  onReminders,
  remindersPermission,
  reminderLists,
  onPickLists,
  updates,
  onImport,
  onUninstall,
  retention,
  onRetention,
  startView,
  onStartView,
  rowText,
  onRowText,
  horizonte,
  onHorizonte,
  fechaNueva,
  onFechaNueva,
  trayGlyph,
  onTrayGlyph,
  atajo,
  editors,
  editor,
  onEditor,
  onClose,
}: SettingsSheetProps) {
  /** Sacado del objeto para que TypeScript pueda estrechar la unión dentro del JSX. */
  const update = updates.state;
  const [version, setVersion] = useState<string | null>(null);
  const [autostart, setAutostart] = useState<Autostart | null>(null);
  /** `null` mientras se consulta: sin saberlo, la nota de permiso denegado no se dibuja. */
  const [notify, setNotify] = useState<Permission | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getVersion().then(setVersion, (cause) => console.error(cause));
    autostartState().then(setAutostart, (cause) => console.error(cause));
    notificationPermission().then(setNotify, (cause) => console.error(cause));
  }, []);

  const pickAutostart = async (next: boolean) => {
    if (!autostart?.disponible || next === autostart.puesto) return;
    // Optimista, y se corrige con lo que diga el sistema: la opción tiene que responder al
    // clic, pero quien manda sobre si el agente quedó puesto es `launchd`, no nosotros.
    setAutostart({ ...autostart, puesto: next });
    try {
      await (next ? enable() : disable());
    } catch (cause) {
      console.error(cause);
    }
    autostartState().then(setAutostart, (cause) => console.error(cause));
  };

  /**
   * El panel de guardar es una ventana del sistema: se lleva el foco, y sin levantar la
   * bandera el panel se cerraría por debajo mientras se elige la carpeta (spec 4).
   */
  const exportJson = async () => {
    if (busy) return;
    setBusy(true);
    await invoke("set_keep_open", { value: true }).catch((cause) => console.error(cause));
    try {
      const path = await save({
        defaultPath: exportName(),
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (path) await invoke("write_export", { path, contents: await snapshot() });
    } catch (cause) {
      console.error(cause);
    } finally {
      await invoke("set_keep_open", { value: false }).catch((cause) => console.error(cause));
      setBusy(false);
    }
  };

  /**
   * El plazo pulsado que todavía no se ha guardado, y lo que se llevaría por delante. `count`
   * en nulo es «todavía no se sabe»: se dibuja marcado desde el primer instante, porque dejar
   * la marca en el plazo viejo haría parecer que el clic no llegó (spec 8).
   */
  const [pruning, setPruning] = useState<{ retention: Retention; count: number | null } | null>(
    null,
  );
  /** El último plazo pulsado: sin esto, la cuenta más lenta reviviría un plazo ya abandonado. */
  const wanted = useRef<Retention>(retention);
  const counting = useRef<number | null>(null);
  const asking =
    pruning && pruning.count !== null
      ? { retention: pruning.retention, count: pruning.count }
      : null;

  useEffect(
    () => () => {
      if (counting.current !== null) clearTimeout(counting.current);
    },
    [],
  );

  /**
   * Bajar el plazo de conservación borra completadas en el momento y eso no se deshace. Es la
   * única preferencia que destruye datos, así que es la única que pregunta — y solo cuando de
   * verdad hay algo que perder: una confirmación que sale siempre se aprende a pulsar sin leer.
   */
  const pickRetention = (next: Retention) => {
    wanted.current = next;
    if (counting.current !== null) clearTimeout(counting.current);

    if (next === null || (retention !== null && next >= retention)) {
      setPruning(null);
      onRetention(next);
      return;
    }

    setPruning({ retention: next, count: null });
    counting.current = window.setTimeout(() => {
      counting.current = null;
      void countSweepable(next).then(
        (count) => {
          if (wanted.current !== next) return;
          if (count === 0) {
            setPruning(null);
            onRetention(next);
          } else {
            setPruning({ retention: next, count });
          }
        },
        (cause) => {
          console.error(cause);
          if (wanted.current !== next) return;
          setPruning(null);
          onRetention(next);
        },
      );
    }, COUNT_MS);
  };

  return (
    <section className="ajustes" aria-label="Ajustes">
      <header className="ajustes__head">
        <h1 className="ajustes__title">Ajustes</h1>
        <button type="button" className="ajustes__done" onClick={onClose}>
          Listo
        </button>
      </header>

      <Grupo title="General">
        <Switch
          label="Abrir al iniciar sesión"
          value={autostart ? autostart.puesto : null}
          disabled={autostart !== null && !autostart.disponible}
          onPick={(next) => void pickAutostart(next)}
        />
        {/* Solo en desarrollo, donde el binario corre suelto sin `.app`. */}
        {autostart?.disponible === false && (
          <p className="settings__note">
            Esta copia corre desde el proyecto, no desde la app instalada. Solo la instalada puede
            abrirse al iniciar sesión.
          </p>
        )}

        <Atajo accel={atajo.accel} error={atajo.error} onPick={atajo.set} />

        <Choices<StartKind>
          label="Vista al abrir"
          options={SYSTEM_VIEWS.map(({ kind, label }) => {
            const Icon = SYSTEM_ICONS[kind];
            return { value: kind as StartKind, label, content: <Icon size={15} aria-hidden /> };
          })}
          value={startView}
          onPick={onStartView}
          caption
        />

        {/* Máscara y no `img`: el PNG es una imagen *template* —negro y alfa— y en modo oscuro
            un negro sobre el vidrio oscuro no se vería. */}
        <Choices
          label="Icono de la barra"
          options={TRAY_GLYPHS.map((option) => ({
            ...option,
            content: (
              <span
                className="settings__glifo"
                style={{
                  maskImage: `url(/tray/${option.value}.png)`,
                  WebkitMaskImage: `url(/tray/${option.value}.png)`,
                }}
              />
            ),
          }))}
          value={trayGlyph}
          onPick={onTrayGlyph}
          caption
        />
      </Grupo>

      <Grupo title="Conexiones">
        {/* Apagadas de fábrica: encenderlas es lo que levanta la pregunta del sistema (spec 15,
            16). No aceptan clics mientras no se sepa el permiso ni corriendo desde el proyecto. */}
        <Switch
          label="Eventos del Calendario en Hoy"
          value={agenda}
          disabled={calendar === null || calendar === "unavailable"}
          onPick={onAgenda}
        />
        {agenda && calendar === "denied" && (
          <>
            <p className="settings__note">
              Riel no tiene acceso al Calendario, así que la agenda de hoy sale vacía.
            </p>
            <Accion lleva onClick={() => void openUrl(CALENDAR_PANE)}>
              Abrir Ajustes del Sistema
            </Accion>
          </>
        )}

        <Switch
          label="Recordatorios de Apple"
          value={reminders}
          disabled={remindersPermission === null || remindersPermission === "unavailable"}
          onPick={onReminders}
        />
        {/* Encendido y sin ninguna lista no entra nada: por eso el renglón sale en cuanto se
            enciende, y dice cuántas hay puestas. */}
        {reminders && remindersPermission === "granted" && (
          <Accion
            lleva
            detail={
              reminderLists === 0
                ? "Ninguna"
                : `${reminderLists} ${reminderLists === 1 ? "lista" : "listas"}`
            }
            onClick={onPickLists}
          >
            Listas vinculadas
          </Accion>
        )}
        {reminders && remindersPermission === "denied" && (
          <>
            <p className="settings__note">
              Riel no tiene acceso a Recordatorios, así que no puede traer nada ni marcar nada.
            </p>
            <Accion lleva onClick={() => void openUrl(REMINDERS_PANE)}>
              Abrir Ajustes del Sistema
            </Accion>
          </>
        )}

        {/* Solo cuando se sabe que está denegado: una advertencia que parpadea en cada
            apertura es peor que ninguna. */}
        {notify === "denied" && (
          <>
            <p className="settings__note">
              Las notificaciones están desactivadas, así que las tareas con hora no van a avisar.
            </p>
            <Accion lleva onClick={() => void openUrl(NOTIFICATIONS_PANE)}>
              Abrir Ajustes del Sistema
            </Accion>
          </>
        )}
      </Grupo>

      <Grupo title="Listas">
        <Choices
          label="Texto de las tareas"
          options={ROW_TEXTS.map((option) => ({ ...option, content: option.label }))}
          value={rowText}
          onPick={onRowText}
        />
        <Choices
          label="Tareas nuevas"
          options={FECHAS_NUEVAS.map((option) => ({ ...option, content: option.label }))}
          value={fechaNueva}
          onPick={onFechaNueva}
        />
        <Choices
          label="Ver por delante"
          options={HORIZONTES.map((option) => ({ ...option, content: option.short }))}
          value={horizonte}
          onPick={onHorizonte}
        />
        {/* Solo con dos o más instalados: con uno, un segmentado de una opción no es una
            elección, es un rótulo (spec 13). */}
        {editors.length > 1 && (
          <Choices
            label="Abrir carpetas en"
            options={editors.map((each) => ({
              value: each.id,
              label: each.name,
              content: each.name,
            }))}
            value={editor?.id ?? null}
            onPick={onEditor}
          />
        )}
        <Choices
          label="Conservar completadas"
          options={RETENTIONS.map((option) => ({ ...option, content: option.short }))}
          value={pruning ? pruning.retention : retention}
          onPick={pickRetention}
        />
        {asking && (
          <div className="ajustes__confirm">
            <p className="editor__confirm-text">
              Conservar {RETENTIONS.find((option) => option.value === asking.retention)?.label}{" "}
              borra ahora {asking.count}{" "}
              {asking.count === 1 ? "tarea completada" : "tareas completadas"}, y eso no se deshace.
            </p>
            <div className="editor__actions">
              <button
                type="button"
                className="editor__button"
                onClick={() => {
                  setPruning(null);
                  wanted.current = retention;
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="editor__button editor__button--danger"
                onClick={() => {
                  onRetention(asking.retention);
                  setPruning(null);
                }}
              >
                Borrar {asking.count === 1 ? "1 tarea" : `${asking.count} tareas`}
              </button>
            </div>
          </div>
        )}
      </Grupo>

      {/* Importar va pegado a exportar: son la misma operación en los dos sentidos, y un export
          sin forma de volver a entrar no es un respaldo, es un archivo. */}
      <Grupo title="Datos">
        <Accion disabled={busy} onClick={() => void exportJson()}>
          Exportar a JSON…
        </Accion>
        <Accion lleva onClick={onImport}>
          Importar desde JSON…
        </Accion>
        <Accion
          onClick={() =>
            void dbPath()
              .then(revealItemInDir)
              .catch((cause) => console.error(cause))
          }
        >
          Mostrar los datos en Finder
        </Accion>
      </Grupo>

      {/* La versión es el rótulo del grupo: lo que cuelga de ella —actualizar, salir,
          desinstalar— es lo que se le hace a la app misma. */}
      <Grupo title={`Riel ${version ?? "—"}`}>
        {update.stage === "disponible" && (
          <Accion detail="Instalar y reiniciar" onClick={updates.install}>
            Actualizar a {update.version}
          </Accion>
        )}
        {(update.stage === "bajando" || update.stage === "lista") && (
          <Accion disabled>
            {update.stage === "lista" ? (
              "Reiniciando…"
            ) : (
              <>
                Bajando…
                {update.percent !== null && (
                  <span className="settings__pct"> {update.percent}%</span>
                )}
              </>
            )}
          </Accion>
        )}
        {(update.stage === "ninguna" ||
          update.stage === "aldia" ||
          update.stage === "incomunicada") && (
          <Accion
            detail={update.stage === "aldia" ? "Estás al día" : undefined}
            onClick={updates.check}
          >
            Buscar actualizaciones
          </Accion>
        )}
        {update.stage === "buscando" && <Accion disabled>Buscando…</Accion>}

        {/* Los dos fallos dicen lo mismo (spec 11): qué pasó, que lo que había sigue puesto, y
            por dónde salir a mano. */}
        {(update.stage === "incomunicada" || update.stage === "fallo") && (
          <>
            <p className="settings__note">
              {update.stage === "fallo"
                ? "No se pudo instalar la actualización."
                : "No se pudo comprobar si hay una versión nueva."}{" "}
              La que tienes sigue puesta y funcionando.
            </p>
            <Accion lleva onClick={() => void openUrl(RELEASES)}>
              Bajarla a mano
            </Accion>
          </>
        )}

        {/* Sin Dock y sin ⌘Tab (spec 4), Riel no tiene menú de aplicación ni ⌘Q. */}
        <Accion onClick={() => void invoke("quit").catch((cause) => console.error(cause))}>
          Salir de Riel
        </Accion>
        <Accion lleva danger onClick={onUninstall}>
          Desinstalar Riel…
        </Accion>
      </Grupo>
    </section>
  );
}
