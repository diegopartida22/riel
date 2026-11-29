import { useLayoutEffect, useRef } from "react";

import type { CalendarEvent } from "../state/agenda";


const pad = (value: number) => String(value).padStart(2, "0");

/** `14:30`, en 24 h como el resto de la app. */
function hour(seconds: number): string {
  const date = new Date(seconds * 1000);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * El día que ya está comprometido, encima de las tareas de Hoy (spec 15).
 *
 * Una tira de tarjetas y no un renglón por evento: tres juntas costaban tres renglones antes de
 * la primera tarea, y lo que este bloque contesta —por dónde va el día y qué le queda— se lee
 * de izquierda a derecha, que es como se lee un día. No es una lista de tareas y no lo finge:
 * sin casilla, sin `⋯` y sin nada que pulsar.
 *
 * Se queda lo que ya pasó, apagado. Una agenda que va borrando lo cumplido obliga a recordar si
 * la junta de las diez estaba ahí o no.
 */
export function Agenda({ events }: { events: CalendarEvent[] }) {
  const strip = useRef<HTMLUListElement>(null);

  // Con más eventos de los que caben, la tira arranca enseñando el que está pasando —o el
  // siguiente— y no el de las ocho de la mañana. Sin animación: es dónde abre, no un viaje.
  const first = events[0]?.id;
  useLayoutEffect(() => {
    const row = strip.current;
    const at = row?.querySelector<HTMLElement>(".is-now, .agenda__card:not(.is-past)");
    if (row && at) row.scrollLeft = at.offsetLeft - row.offsetLeft;
  }, [first, events.length]);

  if (!events.length) return null;

  /**
   * El reloj se lee una vez por pintada y no con un temporizador: el panel se oculta al perder
   * el foco (spec 4), así que casi nunca vive lo suficiente para que la hora se le quede vieja,
   * y cada apertura vuelve a pasar por aquí.
   */
  const now = Date.now() / 1000;

  return (
    <ul ref={strip} className="agenda" aria-label="Agenda de hoy">
      {events.map((event) => {
        const past = !event.allDay && event.end <= now;
        const current = !event.allDay && event.start <= now && now < event.end;

        return (
          <li
            key={event.id}
            className={`agenda__card${past ? " is-past" : ""}${current ? " is-now" : ""}`}
            /* Solo se enseña la hora de entrada, que es la que ubica; el rango entero cabe
               aquí, que es donde se pregunta por él y donde no le cuesta ancho a nadie. */
            title={
              event.allDay
                ? `${event.title} — todo el día`
                : `${event.title} — ${hour(event.start)} – ${hour(event.end)}`
            }
          >
            <span className="agenda__time">
              {event.allDay ? "Todo el día" : hour(event.start)}
              {current && <span className="agenda__now"> · ahora</span>}
            </span>
            <span className="agenda__title">{event.title}</span>
          </li>
        );
      })}
    </ul>
  );
}
