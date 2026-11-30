/**
 * Los dos controles de una preferencia que no son un interruptor: el segmentado de una lista
 * cerrada y el campo que graba el atajo. Los monta la hoja de Ajustes (`SettingsSheet`).
 */

import { useRef, useState, type ReactNode } from "react";

import { describe, fromEvent, useConflictos } from "../state/atajo";

interface Choice<T> {
  value: T;
  /** Lo que se lee: el tooltip, y el nombre para quien no ve el glifo. */
  label: string;
  /** Lo que se ve: un texto corto o un icono. */
  content: ReactNode;
}

/**
 * Una preferencia: su nombre a la izquierda, sus opciones a la derecha.
 *
 * Las seis son listas cerradas de dos a cinco opciones, y como renglones con palomita costaban
 * quince líneas. En fila cuestan una línea cada una, y de paso dejan de existir dos gramáticas
 * para lo mismo —la fila de glifos ya era esto, y al lado de los renglones parecía pegada con
 * cinta.
 *
 * El precio es que las etiquetas tienen que ser cortas, y dos de las seis no caben en texto.
 * Ahí van dibujos —los iconos de las listas, los glifos de la barra— y con ellos la leyenda de
 * `caption`: un dibujo de 15px se distingue de sus vecinos pero no se lee, y sin pasar el ratón
 * por cada uno no había forma de saber cuál está puesto.
 *
 * El grupo entero es una sola parada del tabulador y por dentro se recorre con las flechas,
 * que es como se comporta un control segmentado del sistema y lo que pide ARIA para un
 * `radiogroup`. Con cada opción tabulable, cruzar la hoja costaba veinte tabuladores para
 * siete cosas que tocar.
 */
export function Choices<T>({
  label,
  options,
  value,
  onPick,
  caption = false,
}: {
  label: string;
  options: readonly Choice<T>[];
  value: T | null;
  onPick: (value: T) => void;
  /** Escribe debajo el nombre de lo elegido. Solo para las dos filas que dibujan en vez de
      escribir; en las de texto repetiría palabra por palabra el botón que está al lado. */
  caption?: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const current = options.findIndex((option) => option.value === value);
  const stop = current < 0 ? 0 : current;

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    // Se para aquí: la lista de detrás también escucha flechas para recorrer las tareas, y sin
    // esto una flecha en la hoja movería además la fila enfocada debajo de ella.
    event.preventDefault();
    event.stopPropagation();
    const next = (stop + step + options.length) % options.length;
    onPick(options[next].value);
    row.current?.querySelectorAll("button")[next]?.focus();
  };

  return (
    <div className="settings__row">
      <span className="settings__label">{label}</span>
      <div className="settings__group">
        <div
          ref={row}
          className="settings__choices"
          role="radiogroup"
          aria-label={label}
          onKeyDown={onKeyDown}
        >
          {options.map((option, index) => (
            <button
              key={String(option.value)}
              type="button"
              className={`settings__choice${option.value === value ? " is-selected" : ""}`}
              role="radio"
              aria-checked={option.value === value}
              tabIndex={index === stop ? 0 : -1}
              /* Solo cuando dice algo que no esté ya a la vista: en «Una línea» el tooltip
                 repetiría el botón, y un globo que no informa es ruido. En un glifo, o en el
                 «7 d» que abrevia «7 días», sí es lo único que lo nombra. */
              title={option.content === option.label ? undefined : option.label}
              aria-label={option.label}
              onClick={() => onPick(option.value)}
            >
              {option.content}
            </button>
          ))}
        </div>
        {/* Oculto a los lectores de pantalla: la opción marcada ya se anuncia por su
            `aria-label`, y esto le sumaría el mismo nombre dos veces seguidas. */}
        {caption && current >= 0 && (
          <span className="settings__caption" aria-hidden>
            {options[current].label}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * El renglón que graba el atajo global de la captura rápida (spec 18).
 *
 * No es un booleano ni una lista cerrada, así que no es ninguna de las dos formas de arriba:
 * lo que hay que enseñar es una combinación que solo se conoce pulsándola. Por eso el control
 * *es* el valor —el atajo escrito en la fuente de datos, sobre la misma pista que un
 * segmentado— y pulsarlo lo pone a escuchar en vez de abrir una lista de teclas que nadie
 * quiere recorrer.
 *
 * Grabando, la hoja se queda con todas las teclas: sin eso, ⌘F escaparía a la búsqueda de
 * detrás y ⎋ cerraría el panel entero en vez de cancelar la grabación.
 *
 * Y debajo, solo mientras hace falta, lo que dice `useConflictos` (spec 18.7): si lo puesto ya
 * lo usa el sistema —que es lo que hace que el atajo no responda sin que nada lo explique— y
 * tres combinaciones libres para pulsar. Las sugerencias salen al grabar, que es cuando hay que
 * pensar una, y al haber choque, que es cuando hay que cambiarla.
 */
export function Atajo({
  accel,
  error,
  onPick,
}: {
  accel: string | null;
  error: string | null;
  onPick: (accel: string | null) => void;
}) {
  const [grabando, setGrabando] = useState(false);
  const { owner, free } = useConflictos(accel);

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!grabando) return;
    event.preventDefault();
    event.stopPropagation();

    // Arrepentirse sin cambiar nada, y quitarlo del todo. Las dos van antes de `fromEvent`
    // porque las dos son teclas sueltas, que es justo lo que un atajo no puede ser.
    if (event.key === "Escape") {
      setGrabando(false);
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      setGrabando(false);
      onPick(null);
      return;
    }

    // Un modificador suelto no es un atajo todavía: se está a media combinación, así que se
    // sigue escuchando en vez de rechazarlo.
    const next = fromEvent(event);
    if (!next) return;

    setGrabando(false);
    onPick(next);
  };

  // Lo que se está grabando manda sobre todo lo demás: mientras se espera una tecla, un aviso
  // de lo de antes es de algo que ya se está cambiando.
  const choque = owner ? `${describe(accel)} ya lo usa ${owner}: macOS se queda con él.` : null;
  const aviso = grabando ? null : (error ?? choque);

  return (
    <>
      <div className="settings__row">
        <span className="settings__label">Atajo de captura</span>
        <button
          type="button"
          className={`settings__atajo${grabando ? " is-grabando" : ""}`}
          aria-label={`Atajo de captura: ${describe(accel)}`}
          onClick={() => setGrabando((antes) => !antes)}
          onBlur={() => setGrabando(false)}
          onKeyDown={onKeyDown}
        >
          {grabando ? "Pulsa el atajo…" : describe(accel)}
        </button>
      </div>

      {/* Solo mientras hace falta. Un renglón de instrucciones permanente debajo de un control
          que se usa una vez en la vida gasta el alto de la hoja en algo que ya se sabe. */}
      {grabando && <p className="settings__note">⌫ lo quita · ⎋ lo deja como estaba.</p>}
      {aviso && <p className="settings__note">{aviso}</p>}

      {/* Las libres, y solo cuando hay que elegir. El `onMouseDown` es lo que las hace
          pulsables mientras se graba: sin él, el botón pierde el foco antes del clic, la
          grabación se cancela y la sugerencia no llega a ponerse. */}
      {(grabando || aviso) && free.length > 0 && (
        <p className="settings__note settings__libres">
          <span className="settings__libres-label">Libres</span>
          {free.map((uno) => (
            <button
              key={uno}
              type="button"
              className="settings__libre"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setGrabando(false);
                onPick(uno);
              }}
            >
              {describe(uno)}
            </button>
          ))}
        </p>
      )}
    </>
  );
}
