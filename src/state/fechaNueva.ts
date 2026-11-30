/**
 * Con qué fecha nace una tarea a la que no se le escribió ninguna.
 *
 * Hoy, de omisión. Antes no llevaba ninguna fuera de la lista de Hoy —«lo que el texto no diga,
 * no lo pone nadie»— y la regla era limpia pero perdía tareas: el panel abre en Hoy, una tarea
 * sin fecha solo sale en Todas y en su proyecto, así que lo apuntado con ⌥Espacio o dentro de
 * un proyecto dejaba de verse justo después de escribirlo. Lo que se apunta sin decir cuándo
 * casi siempre es para ahora.
 *
 * «Sin fecha» es la regla de antes, para quien usa la lista como un cajón de ideas y no quiere
 * que amanezcan vencidas. Y con cualquiera de las dos, escribir `sin fecha` en la captura deja
 * esa tarea sin ninguna (spec 6).
 *
 * Es una preferencia de esta máquina, como el texto de la fila: va a `localStorage`, que
 * comparten el panel y la ventana de captura rápida.
 */

import type { NewTask } from "../data";

export type FechaNueva = "hoy" | "ninguna";

export const FECHAS_NUEVAS: { value: FechaNueva; label: string }[] = [
  { value: "hoy", label: "Hoy" },
  { value: "ninguna", label: "Sin fecha" },
];

export const DEFAULT_FECHA_NUEVA: FechaNueva = "hoy";

const KEY = "riel:fecha-de-las-nuevas";

/** Lo guardado, o hoy. Un valor que no reconozcamos cae en el de omisión. */
export function storedFechaNueva(): FechaNueva {
  const saved = localStorage.getItem(KEY);
  return FECHAS_NUEVAS.some((option) => option.value === saved)
    ? (saved as FechaNueva)
    : DEFAULT_FECHA_NUEVA;
}

export function storeFechaNueva(value: FechaNueva): void {
  localStorage.setItem(KEY, value);
}

/**
 * El fondo de una tarea que entra sin vista de la que heredar: la captura rápida y un
 * `riel://nueva`. Lo que el texto diga lo pisa, incluido un `sin fecha`.
 *
 * Lee lo guardado en el momento y no un estado: quien llama crea una tarea y se va, y así la
 * ventana de captura se entera de un cambio hecho en los Ajustes del panel sin que nadie se lo
 * mande.
 */
export function fondoNueva(today: string): Omit<NewTask, "title"> {
  return storedFechaNueva() === "hoy" ? { dueAt: `${today}T00:00:00` } : {};
}
