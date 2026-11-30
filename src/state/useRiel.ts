import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  DEFAULT_RETENTION,
  allTasks,
  completeTask,
  countByView,
  countTasks,
  createProject,
  createTask,
  deleteProject,
  deleteTask,
  getRetention,
  hasOverdue,
  listProjects,
  localDay,
  localIso,
  moveProject,
  moveTask,
  pendingCountByProject,
  pushDone,
  renameProject,
  restoreProject,
  restoreTasks,
  setProjectColor,
  setProjectFolder,
  setProjectLogo,
  setRetention as storeRetention,
  sweepCompleted,
  uncompleteTasks,
  undoSpawn,
  updateTask,
  withSubtasks,
  type Between,
  type NewTask,
  type Project,
  type RemovedProject,
  type Retention,
  type Task,
  type TaskPatch,
  type ViewCounts,
  type TaskTree,
} from "../data";
import { parse as parseCapture } from "./capture";
import { fondoNueva, storedFechaNueva } from "./fechaNueva";
import { LINK_EVENT, SETTINGS_EVENT, parseLink, takeLinks, type Link } from "./links";
import {
  DONE_EVENT,
  ensurePermission,
  schedule as scheduleNotifications,
  start as startNotifications,
  takeCompleted,
} from "./notifications";
import { startView } from "./preferencias";
import { rank } from "./search";
import {
  belongs,
  draftFor,
  exiles,
  loadView,
  sameView,
  viewKey,
  type View,
} from "./views";

/**
 * Mientras esto esté en alto, perder el foco no cierra el panel (spec 4). Lo necesita el
 * diálogo de permiso de notificaciones, que es una ventana del sistema y se lleva el foco.
 */
const keepOpen = (value: boolean) => invoke<void>("set_keep_open", { value });

/** Los tres segundos de gracia y los 200ms de colapso de la sección 3.6. */
const UNDO_MS = 3000;
const COLLAPSE_MS = 200;

/** Lo que se espera tras la última tecla antes de consultar. Una pulsación lee la base entera. */
const TYPING_MS = 120;

/**
 * Cada cuánto se comprueba si ya es otro día.
 *
 * Un minuto porque el coste es leer el reloj: si el día no cambió, `setToday` recibe la misma
 * cadena y React ni siquiera repinta. macOS estrangula los temporizadores de una webview sin
 * ventana visible, así que con el panel cerrado esto despierta mucho menos de lo que dice — y
 * da igual, porque quien de verdad refresca el día ahí es abrir el panel.
 */
const DAY_CHECK_MS = 60 * 1000;

/**
 * Cuántos borrados recuerda ⌘Z. Acotado a propósito: lo que se deshace es «lo último», y una
 * pila sin fondo acabaría reponiendo algo que se tiró hace media hora y ya se había olvidado.
 */
const UNDO_DEPTH = 20;

const NO_COUNTS: ViewCounts = { hoy: 0, vencidas: 0, proximas: 0, todas: 0, completadas: 0 };

/**
 * Un borrado que se puede reponer. Completar no entra: tiene sus propios tres segundos con la
 * casilla, que es un deshacer más directo que un atajo (spec 3.6).
 *
 * Mover fechas sí entra, aunque no borre nada: «Pasar a hoy» le pisa la fecha a una docena de
 * tareas de un clic, y lo que se pierde —qué día tenía cada una— no está escrito en ningún otro
 * sitio. Es destructivo de la misma forma que un borrado, solo que con las filas todavía puestas.
 */
type Undoable =
  | { kind: "tareas"; tasks: Task[] }
  | { kind: "proyecto"; removed: RemovedProject }
  | { kind: "fechas"; before: Pick<Task, "id" | "dueAt" | "hasTime" | "repeat">[] };

export interface RielState {
  view: View;
  select: (view: View) => void;

  projects: Project[];
  projectsById: Map<string, Project>;
  /** Pendientes por proyecto, para la pantalla de listas. */
  counts: Map<string | null, number>;
  /** Lo que cuenta cada lista del sistema, para sus mosaicos. */
  viewCounts: ViewCounts;

  tasks: TaskTree[];
  /** El día local con el que se compararon las fechas de esta lista. */
  today: string;
  loading: boolean;
  /** Base vacía: el campo de captura cambia de texto y se queda con el foco (spec 3.7). */
  firstRun: boolean;
  error: string | null;
  /** Ids en sus 200ms de colapso. Siguen en el DOM: si no, no habría nada que animar. */
  leaving: ReadonlySet<string>;
  /**
   * Ids completados que todavía están en su ventana de deshacer, colapso incluido.
   *
   * Es lo que separa una subtarea que se acaba de marcar —y que sigue en la lista, tachada y
   * a un clic de volver— de una que ya estaba completada al abrir la vista, que no tiene por
   * qué ocupar un renglón de trabajo pendiente.
   */
  undoing: ReadonlySet<string>;

  /** Lo que el parser de captura sacó del texto pisa lo que la vista pondría por omisión. */
  /**
   * Crea una tarea. Con `inherit` (lo normal) hereda de la vista en curso lo que el texto no
   * diga; sin él nace solo con lo escrito — es lo que se quiere desde la pantalla de listas,
   * donde la vista en curso es la última que se miró y no la que se está mirando.
   */
  add: (draft: NewTask, inherit?: boolean) => Promise<boolean>;
  /** Crea una tarea justo debajo de otra y devuelve su id. Es lo que hace ⌘⏎ (spec 5). */
  addAfter: (title: string, afterId: string) => Promise<string | null>;
  /** Cuelga una subtarea de una tarea. Solo desde el detalle: es donde se ven las hermanas. */
  addSubtask: (parentId: string, title: string) => Promise<boolean>;
  toggle: (task: Task, checked: boolean) => Promise<void>;
  /** Edita campos sueltos de una tarea, desde el detalle o desde el menú de la fila. */
  patch: (id: string, patch: TaskPatch) => Promise<void>;
  /**
   * Lleva unas tareas a otro día, o las deja sin fecha con `null`. La hora se conserva si en ese
   * día todavía no pasó. Va a la pila de ⌘Z como una sola acción, sean una o doce.
   */
  reschedule: (ids: string[], day: string | null) => Promise<void>;
  remove: (id: string) => Promise<void>;
  reorder: (id: string, between: Between) => Promise<void>;
  /** ⌘Z: repone el último borrado. Sin nada que reponer no hace nada (spec 5). */
  undo: () => Promise<void>;

  /** La tarea cuyo detalle se está mirando, o nula si se ve la lista. */
  detail: TaskTree | null;
  openDetail: (id: string) => void;
  closeDetail: () => void;

  /**
   * Lo escrito en la barra de búsqueda. Con algo escrito, `tasks` deja de ser la vista en
   * curso y pasa a ser el resultado: la búsqueda no es otra lista, es otra consulta para la
   * misma lista, y así completar, editar y deshacer siguen funcionando sin nada aparte.
   */
  query: string;
  setQuery: (query: string) => void;
  /** Cierto en cuanto la consulta ya se aplicó — no mientras se teclea el primer carácter. */
  searching: boolean;
  /** La consulta que produjo lo que se ve. Es la que va en «Sin resultados para «…»». */
  term: string;

  /** Crea si `project` es nulo, actualiza si no. Falso si la escritura falló. */
  saveProject: (
    project: Project | null,
    name: string,
    color: string,
    folder: string | null,
    /** `undefined` es «no tocar»; `null` lo quita. */
    logo?: string | null,
  ) => Promise<boolean>;
  removeProject: (id: string) => Promise<void>;
  /** Mueve un proyecto en la pantalla de listas, entre los dos que se le indiquen. */
  reorderProject: (id: string, between: Between) => Promise<void>;

  /** Cuánto se conservan las completadas antes del barrido (spec 8). `null` es «siempre». */
  retention: Retention;
  setRetention: (retention: Retention) => void;

  /** Relee proyectos y tareas desde cero. Lo usa la importación, que cambia las dos tablas. */
  reloadAll: () => Promise<void>;
}

/**
 * Saca un id de un conjunto de estado. Devuelve el mismo si no estaba: sin eso, apagar dos
 * veces lo que ya estaba apagado repintaría la lista entera por nada.
 */
const without =
  (id: string) =>
  (current: ReadonlySet<string>): ReadonlySet<string> => {
    if (!current.has(id)) return current;
    const next = new Set(current);
    next.delete(id);
    return next;
  };

/**
 * Recoloca un elemento justo detrás de `after`, o a la cabeza si no hay nadie detrás de quien
 * ponerse. Devuelve nulo si el elemento o su vecino no están en la lista, que es la señal de
 * que este no era el grupo de hermanas que había que tocar.
 */
function sortBetween<T extends { id: string }>(list: T[], id: string, after: string | null): T[] | null {
  const moved = list.find((each) => each.id === id);
  if (!moved) return null;

  const rest = list.filter((each) => each.id !== id);
  let at = 0;
  if (after !== null) {
    // `findIndex` devuelve -1 cuando no está, y sumarle uno da 0 — o sea, la cabeza de la
    // lista, que es el sitio equivocado. Hay que mirarlo antes de sumar.
    const previous = rest.findIndex((each) => each.id === after);
    if (previous < 0) return null;
    at = previous + 1;
  }

  rest.splice(at, 0, moved);
  return rest;
}

/**
 * El estado del panel entero: qué vista se mira, qué proyectos hay y qué tareas se ven.
 *
 * La lista **no** se relee después de completar. Una tarea completada tiene que quedarse tres
 * segundos a la vista para poder deshacerla, y la consulta de la vista no la devolvería;
 * releer la borraría de la pantalla al instante. Así que cada operación aplica su propio
 * cambio sobre el estado local, que es además lo que hace que el deshacer se sienta inmediato.
 */
export function useRiel(): RielState {
  const [today, setToday] = useState(localDay);
  // La preferencia se lee una vez, para el primer estado. Con cuál abrir es de `usePreferencias`;
  // cuál se está viendo ahora es de aquí.
  // Con la pantalla de listas como arranque, la lista que queda debajo es Hoy: es a la que
  // lleva el primer clic casi siempre, y tenerla ya leída es lo que hace que ese clic no espere.
  const [view, setView] = useState<View>(() => {
    return { kind: startView() };
  });
  const [projects, setProjects] = useState<Project[]>([]);
  const [counts, setCounts] = useState<Map<string | null, number>>(new Map());
  const [viewCounts, setViewCounts] = useState<ViewCounts>(NO_COUNTS);
  const [tasks, setTasks] = useState<TaskTree[]>([]);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [undoing, setUndoing] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [firstRun, setFirstRun] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [retention, setRetention] = useState<Retention>(DEFAULT_RETENTION);
  /** Se incrementa para forzar una relectura cuando la base cambió por debajo de la vista. */
  const [epoch, setEpoch] = useState(0);

  /**
   * Por cada tarea completada, los temporizadores que la sacarán de la lista y la lista exacta
   * de ids que se completaron con ella — una padre arrastra a sus hijas pendientes, y deshacer
   * no puede descompletar a las que ya estaban tachadas de antes.
   *
   * Y, si se repetía, lo que hace falta para poder desandar la vuelta: la instancia que nació
   * al completarla y la tarea de la que salió, con su regla todavía puesta.
   */
  const pending = useRef(
    new Map<string, { ids: string[]; timers: number[]; spawned: TaskTree | null; source: Task }>(),
  );

  /**
   * La pila de ⌘Z. En una `ref` y no en el estado porque nadie la dibuja: no hay botón de
   * deshacer, solo el atajo, así que apilar no tiene por qué repintar el panel.
   */
  const undoable = useRef<Undoable[]>([]);

  /**
   * Tareas que ya no pertenecen a la vista y cuya fila espera a que se cierre su detalle.
   *
   * El detalle se deriva de la lista, así que sacar la fila lo cierra. Al cambiar el proyecto
   * eso daba igual —es lo último que se toca— pero la fecha se pone en dos tiempos: se elige el
   * día y después la hora. Desterrar en el primero cierra el detalle justo antes del segundo.
   */
  const strayed = useRef(new Set<string>());

  /**
   * El día en que se barrieron las completadas por última vez. `null` hasta que el barrido de
   * arranque termina, que es lo que impide que el barrido diario corra con la retención por
   * omisión antes de saber cuál es la guardada.
   */
  const sweptOn = useRef<string | null>(null);

  const remember = useCallback((entry: Undoable) => {
    undoable.current.push(entry);
    if (undoable.current.length > UNDO_DEPTH) undoable.current.shift();
  }, []);

  const clearTimers = useCallback(() => {
    for (const entry of pending.current.values()) entry.timers.forEach(clearTimeout);
    pending.current.clear();
  }, []);

  /**
   * El día no se puede fijar al montar.
   *
   * El panel no se cierra, se oculta: este webview vive semanas entre reinicios. Con `today`
   * congelado en el día del arranque, pasada la medianoche «Hoy» seguía enseñando lo de ayer
   * bajo ese encabezado, «Próximas» se comía lo de hoy, y una tarea de hoy se dibujaba en
   * `--ink-secondary` como si fuera del futuro. Es el fallo típico de una app que no se cierra
   * nunca, y el único síntoma es que un día la lista está mal sin que nada la haya tocado.
   *
   * Dos disparadores por lo mismo que el actualizador (spec 11): abrir el panel es lo que de
   * verdad pasa decenas de veces al día, y el reloj cubre al que se queda abierto cruzando la
   * medianoche. Con el día igual, `setToday` recibe la misma cadena y no hay repintado.
   */
  useEffect(() => {
    const refresh = () => setToday(localDay());
    const timer = window.setInterval(refresh, DAY_CHECK_MS);
    const unlisten = listen("riel://panel-abierto", refresh);

    return () => {
      clearInterval(timer);
      void unlisten.then((off) => off()).catch((cause) => console.error(cause));
    };
  }, []);

  const reloadProjects = useCallback(async () => {
    const [list, totals] = await Promise.all([listProjects(), pendingCountByProject()]);
    setProjects(list);
    setCounts(totals);
    return list;
  }, []);

  // Proyectos y conteos: una vez, y después cada vez que alguien los mueva.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // El barrido de completadas va antes de la primera lectura (spec 8). Al revés, lo que
        // se vería un instante en Completadas es justo lo que está a punto de desaparecer.
        const kept = await getRetention();
        if (alive) setRetention(kept);
        if (kept !== null) await sweepCompleted(kept);
        // Con «siempre» se marca igual: no hay nada que barrer, pero el día queda apuntado y
        // el barrido diario de abajo sabe que ya no le toca a este.
        sweptOn.current = today;

        const total = await countTasks();
        await reloadProjects();
        if (alive) setFirstRun(total === 0);
      } catch (cause) {
        console.error(cause);
        if (alive) setError("No se pudieron leer los proyectos. Cierra y vuelve a abrir el panel.");
      }
    })();
    return () => {
      alive = false;
    };
    // `today` se lee para sellar el barrido; releerlo al cambiar de día es cosa del efecto
    // de abajo, no de este, que además cuenta tareas y relee proyectos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadProjects]);

  /**
   * El barrido de completadas es «de arranque» (spec 8), y el arranque de esta app puede quedar
   * semanas atrás: el panel se oculta, no se cierra. Sin esto, quien deja Riel abierta desde
   * marzo tiene un plazo de 30 días que no ha borrado nada desde marzo — y la vista Completadas
   * creciendo sin fondo debajo.
   *
   * Se repite al cambiar el día porque es la única frontera que vuelve barrible algo que ayer
   * no lo era. Y no antes de que el de arranque haya sellado su día: hasta que `getRetention`
   * contesta, `retention` vale el valor por omisión, y barrer con él borraría lo que un
   * «siempre» guardado pedía conservar.
   */
  useEffect(() => {
    if (sweptOn.current === null || sweptOn.current === today) return;
    sweptOn.current = today;
    if (retention === null) return;

    void sweepCompleted(retention)
      .then((gone) => {
        if (gone > 0) setEpoch((current) => current + 1);
      })
      .catch((cause) => console.error(cause));
  }, [retention, today]);

  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  // El repaso de los diez minutos (spec 7) dura lo que dura el panel y se arranca una vez. Antes
  // colgaba del efecto de abajo, así que cada cambio de vista lo desmontaba y lo volvía a montar
  // — y con él se iba el plan entero, para volver a registrarse igual un instante después.
  useEffect(() => startNotifications(), []);

  // El plan se revisa al arrancar y cada vez que cambia algo que pueda mover una hora (spec 7).
  // Depender de `tasks` sigue siendo más ancho de lo necesario —cambia también al navegar y al
  // buscar— y por eso `schedule` compara antes de mandar nada: la pasada de más se queda en una
  // consulta con índice, y la de menos costaría un aviso que no llega.
  useEffect(() => {
    void scheduleNotifications(projectsById);
  }, [projectsById, tasks]);

  // El peso del glifo de la barra (spec 4). Se recalcula contra la base entera y no contra la
  // vista: en Casa puede no haber nada vencido y seguir habiéndolo en Infra.
  //
  // Y con reloj propio, no solo cuando cambian las tareas. Vencer es algo que le pasa a una
  // tarea sin que nadie la toque: la de las 14:30 vence a las 14:30, y con el panel cerrado
  // —que es justo cuando se mira la barra— no hay ningún cambio de estado que dispare la
  // relectura. El glifo se quedaba en contorno hasta la próxima vez que se abriera el panel,
  // o sea hasta después de que hiciera falta.
  useEffect(() => {
    let alive = true;

    const check = () =>
      hasOverdue(localIso())
        .then((overdue) => {
          if (alive) void invoke("set_overdue", { overdue });
        })
        .catch((cause) => console.error(cause));

    void check();
    const timer = window.setInterval(() => void check(), DAY_CHECK_MS);

    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [tasks]);

  // Escribir espera un respiro; borrar no. Limpiar la búsqueda tiene que devolver la vista de
  // golpe — es lo que hace el primer Escape (spec 4), y ahí una demora se siente como un tirón.
  useEffect(() => {
    const clean = query.trim();
    if (!clean) {
      setTerm("");
      return;
    }
    const id = window.setTimeout(() => setTerm(clean), TYPING_MS);
    return () => clearTimeout(id);
  }, [query]);

  // Las tareas se releen al cambiar de vista o de consulta. Los temporizadores pendientes se
  // cancelan: la fila que estaba por irse ya está completada en la base, y lo que se carga
  // ahora no la incluye.
  const key = `${epoch}:${term ? `buscar:${term}` : viewKey(view)}`;
  useEffect(() => {
    let alive = true;
    clearTimers();
    strayed.current.clear();
    setLeaving(new Set());
    setLoading(true);

    (async () => {
      try {
        // Buscando se lee la base entera y se filtra en memoria. `LIKE` no sabe de
        // subsecuencias, y son unos cientos de filas: la consulta que las trae vale menos que
        // el índice que haría falta para no traerlas.
        const roots = term
          ? rank(term, await allTasks(), (task) => [task.title, task.notes])
          : await loadView(view, today);

        // En los resultados cada tarea sale como fila de pleno derecho, subtareas incluidas.
        // Anidarlas duplicaría a la hija que casa por su cuenta bajo una madre que también casa.
        const trees = term ? roots.map((task) => ({ ...task, subtasks: [] })) : await withSubtasks(roots);
        if (!alive) return;
        setTasks(trees);
        setError(null);
      } catch (cause) {
        console.error(cause);
        if (alive) setError("No se pudieron leer las tareas. Cierra y vuelve a abrir el panel.");
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
    // `view` y `term` se derivan de `key`; el día se fija al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, today, clearTimers]);

  // Los temporizadores no pueden sobrevivir al panel: al cerrarse, la ventana se oculta pero
  // el webview sigue vivo, y un disparo tardío tocaría un estado que ya nadie mira.
  useEffect(() => clearTimers, [clearTimers]);

  /** Marca o desmarca en el estado local exactamente los ids que cambiaron en la base. */
  const stamp = useCallback((ids: string[], at: string | null) => {
    const wanted = new Set(ids);
    setTasks((current) =>
      current.map((root) => {
        const hit = wanted.has(root.id);
        const touched = root.subtasks.some((subtask) => wanted.has(subtask.id));
        if (!hit && !touched) return root;
        return {
          ...root,
          completedAt: hit ? at : root.completedAt,
          subtasks: root.subtasks.map((subtask) =>
            wanted.has(subtask.id) ? { ...subtask, completedAt: at } : subtask,
          ),
        };
      }),
    );
  }, []);

  const forget = useCallback((id: string) => {
    const entry = pending.current.get(id);
    if (!entry) return null;
    entry.timers.forEach(clearTimeout);
    pending.current.delete(id);
    return entry;
  }, []);

  const unmarkLeaving = useCallback((id: string) => {
    setLeaving(without(id));
  }, []);

  const unmarkUndoing = useCallback((id: string) => {
    setUndoing(without(id));
  }, []);

  /**
   * Cambia una fila raíz por otra en el mismo renglón, o la saca si no hay recambio.
   *
   * Es lo que hace que la vuelta siguiente de una tarea recurrente aparezca donde estaba la
   * que se acaba de completar y no al final de la lista. En la base es gratis —la instancia
   * nueva hereda la `position` de la vieja— pero aquí el orden lo lleva el arreglo, así que hay
   * que poner una en el hueco de la otra.
   */
  const swap = useCallback((id: string, born: TaskTree | null) => {
    setTasks((current) =>
      current.flatMap((root) => {
        if (root.id !== id) {
          return root.subtasks.some((subtask) => subtask.id === id)
            ? [{ ...root, subtasks: root.subtasks.filter((subtask) => subtask.id !== id) }]
            : [root];
        }
        return born ? [born] : [];
      }),
    );
  }, []);

  /**
   * Saca la fila de la lista: una raíz se lleva a sus hijas, una hija sale sola. Con `born`
   * puesta, en su renglón queda la instancia siguiente de una tarea recurrente.
   */
  const drop = useCallback(
    (id: string, born: TaskTree | null = null) => {
      // Si estaba esperando a que se cerrara su detalle, ya no espera nada: se fue por otra vía
      // —completada, borrada— y dejarla apuntada haría que la próxima ronda buscara un fantasma.
      strayed.current.delete(id);
      unmarkLeaving(id);
      unmarkUndoing(id);
      swap(id, born);
    },
    [swap, unmarkLeaving, unmarkUndoing],
  );

  const refreshCounts = useCallback(async () => {
    try {
      setCounts(await pendingCountByProject());
    } catch (cause) {
      console.error(cause);
    }
  }, []);

  // Los mosaicos de la pantalla de listas. Se recuentan detrás de cualquier cosa que mueva la
  // lista en curso o los conteos por proyecto: es una sola consulta de agregados, y llevar la
  // cuenta a mano en cada operación sería repetir aquí las fronteras de fecha de cada vista.
  useEffect(() => {
    let alive = true;
    countByView(today)
      .then((next) => alive && setViewCounts(next))
      .catch((cause) => console.error(cause));
    return () => {
      alive = false;
    };
  }, [counts, tasks, today]);

  /**
   * El botón «Completar» del banner (spec 7), de vuelta en la base.
   *
   * No pasa por `toggle`: ahí hace falta la fila, y de un aviso solo llega un identificador de
   * una tarea que puede no estar en la vista abierta — o en ninguna, si el panel lleva cerrado
   * toda la mañana. Sin fila tampoco hay nada que animar ni ventana de deshacer que ofrecer,
   * así que se completa de una y la vista se relee. Deshacerlo sigue estando: ⌘Z y la casilla
   * de Completadas, que es lo mismo que hay para cualquier otra tarea vieja.
   *
   * Rust encola la pulsación *y* avisa; aquí solo se vacía la cola. Tener un único consumidor
   * es lo que evita aplicar dos veces la misma pulsación, y la cola es la que cubre el caso en
   * que el aviso sea justo lo que arrancó la app y todavía no hubiera nadie escuchando.
   */
  useEffect(() => {
    const drain = () => {
      void takeCompleted()
        .then(async (ids) => {
          if (!ids.length) return;
          for (const id of ids) await completeTask(id);
          void pushDone(ids, true);
          setEpoch((current) => current + 1);
          await refreshCounts();
        })
        .catch((cause) => console.error(cause));
    };

    drain();
    const off = listen(DONE_EVENT, drain);
    return () => void off.then((stop) => stop()).catch((cause) => console.error(cause));
  }, [refreshCounts]);

  /**
   * Los `riel://` que llegan de fuera (spec 14), por la misma mecánica que las pulsaciones de
   * un banner: Rust encola y avisa, y aquí solo se vacía la cola.
   *
   * Ni los proyectos ni el día se leen del estado, sino de la base y del reloj en el momento de
   * atender. No es rodeo: este oyente se registra una sola vez —depender de `projects` lo daría
   * de baja y de alta con cada cambio, y el enlace que cayera en ese hueco sería justo el que
   * importa— y el enlace que arranca la app llega antes de que los proyectos estén cargados, así
   * que un `#casa` leído del estado no habría encontrado nada.
   *
   * Lo que se escribe se relee entero en vez de meterse a mano en la lista: un enlace llega con
   * el panel casi siempre cerrado, así que no hay ninguna animación en curso que una relectura
   * pueda cortar, y sí puede haber una vista que ya no cuadra con lo que hay en la base.
   */
  useEffect(() => {
    let alive = true;

    const drain = async () => {
      const links = (await takeLinks())
        .map(parseLink)
        .filter((link): link is Link => link !== null);
      if (!alive || !links.length) return;

      // Una sola lectura para todos los `nueva` del lote, y ninguna si no hay ninguno.
      const projects = links.some((link) => link.kind === "nueva" || link.kind === "proyecto")
        ? await listProjects()
        : [];
      const day = localDay();
      let created = false;

      for (const link of links) {
        if (link.kind === "nueva") {
          // El mismo parser del campo de captura, así que `mañana`, `#proyecto` y `!!` valen
          // igual desde un atajo. Lo que no da el texto no lo pone la vista en curso: una
          // tarea que entra por un enlace no puede depender de qué se estuviera mirando. Lo
          // único que se le pone es la fecha de omisión, que no depende de ninguna vista.
          const { title, draft } = parseCapture(link.text, projects, day);
          if (!title) continue;
          await createTask({ ...fondoNueva(day), ...draft, title, notes: link.notes });
          created = true;
        } else if (link.kind === "buscar") {
          setDetailId(null);
          setQuery(link.query);
        } else if (link.kind === "ajustes") {
          // Las capas del panel no son de aquí: se le pide a App, que es quien las lleva.
          window.dispatchEvent(new Event(SETTINGS_EVENT));
        } else if (link.kind === "proyecto") {
          // Por nombre y no por id: un enlace se escribe a mano o en un atajo, y el id de un
          // proyecto no se ve en ninguna parte. Uno que no existe deja la lista de siempre.
          const wanted = link.name.trim().toLocaleLowerCase("es");
          const found = projects.find((each) => each.name.toLocaleLowerCase("es") === wanted);
          if (!found) continue;
          setDetailId(null);
          setQuery("");
          setView({ kind: "proyecto", id: found.id });
        } else if (link.kind === "vista") {
          setDetailId(null);
          setQuery("");
          setView((current) =>
            sameView(current, { kind: link.view }) ? current : { kind: link.view },
          );
        }
      }

      if (!created || !alive) return;
      setFirstRun(false);
      setEpoch((current) => current + 1);
      void refreshCounts();
    };

    // El permiso de notificaciones no se pide desde aquí aunque la tarea traiga hora (spec 7):
    // el diálogo del sistema saldría sin panel delante y sin que nadie lo haya provocado. Se
    // pedirá la próxima vez que se ponga una hora a mano, que es cuando se ve para qué es.
    const run = () =>
      void drain().catch((cause) => {
        console.error(cause);
        if (alive) setError("No se pudo crear la tarea del enlace. Vuelve a intentarlo.");
      });

    run();
    const off = listen(LINK_EVENT, run);
    return () => {
      alive = false;
      void off.then((stop) => stop()).catch((cause) => console.error(cause));
    };
  }, [refreshCounts]);

  const toggle = useCallback(
    async (task: Task, checked: boolean) => {
      setError(null);
      try {
        if (checked) {
          const { ids, at, spawned } = await completeTask(task.id);
          if (!ids.length) return;

          // Hacia fuera y sin esperar: si la tarea está vinculada a un recordatorio (spec 16),
          // la casilla se marca también allá. No se espera porque el gesto ya está guardado
          // aquí y EventKit puede tardar; si el empuje no llega, la próxima pasada lo repite.
          void pushDone(ids, true);

          stamp(ids, at);
          setUndoing((current) => new Set(current).add(task.id));
          pending.current.set(task.id, {
            ids,
            spawned,
            source: task,
            timers: [
              window.setTimeout(
                () => setLeaving((current) => new Set(current).add(task.id)),
                UNDO_MS,
              ),
              window.setTimeout(() => {
                pending.current.delete(task.id);
                // Una subtarea no se va del árbol al terminar su salida: sale de la lista,
                // que es donde estorba, pero sigue siendo un renglón de una tarea viva y el
                // detalle la enseña tachada. Es la misma razón por la que el barrido del
                // arranque no las borra. Una raíz sí se va: para eso está Completadas.
                if (task.parentId !== null) unmarkLeaving(task.id);
                // La vuelta siguiente entra aquí y no al completar, aunque ya lleve tres
                // segundos escrita en la base: mientras la vieja sigue en pantalla tachada,
                // enseñar las dos se lee como una tarea duplicada y no como una que volvió.
                // Y solo si es de esta vista — completar en Hoy algo mensual deja la siguiente
                // para el mes que viene, que en Hoy no pinta nada.
                else drop(task.id, spawned && belongs(view, spawned, today) ? spawned : null);
                unmarkUndoing(task.id);
              }, UNDO_MS + COLLAPSE_MS),
            ],
          });
        } else {
          // Dentro de la ventana de gracia se repone tal cual estaba, y eso incluye deshacer la
          // vuelta que se hubiera generado. Fuera de ella —una fila de Completadas, por
          // ejemplo— basta con ella misma: la regla ya se mudó a una instancia que lleva días
          // viva, y quitársela para devolvérsela a esta dejaría dos tareas donde había una.
          const entry = forget(task.id);
          if (entry?.spawned) await undoSpawn(entry.spawned, entry.source);
          const ids = entry?.ids ?? [task.id];
          await uncompleteTasks(ids);
          // El deshacer de los tres segundos tiene que llegar también al recordatorio: sin
          // esto, arrepentirse en Riel dejaría el recordatorio marcado en el iPhone.
          void pushDone(ids, false);
          stamp(ids, null);
          unmarkLeaving(task.id);
          unmarkUndoing(task.id);
        }
        void refreshCounts();
      } catch (cause) {
        console.error(cause);
        setError("No se pudo guardar el cambio. Vuelve a intentarlo.");
      }
    },
    [drop, forget, refreshCounts, stamp, today, unmarkLeaving, unmarkUndoing, view],
  );

  const add = useCallback(
    async (draft: NewTask, inherit = true) => {
      const clean = draft.title.trim();
      if (!clean) return false;

      setError(null);
      try {
        // La vista pone el fondo —Hoy da la fecha de hoy, un proyecto da el suyo— y lo que se
        // escribió lo pisa. Escribir `#casa` dentro de Infra manda la tarea a Casa.
        const base = inherit ? draftFor(view, today, storedFechaNueva()) : {};
        const created = await createTask({ ...base, ...draft, title: clean });
        // El permiso se pide la primera vez que alguien le pone hora a algo, no en el primer
        // arranque (spec 7): así la pregunta llega cuando ya se ve para qué sirve.
        if (created.hasTime) void ensurePermission(keepOpen);
        // La tarea nace en la vista en curso, no en la consulta. Si había una búsqueda escrita
        // se limpia para poder ver dónde cayó; si no, la forma funcional evita el redibujo.
        setQuery((current) => (current ? "" : current));
        // Y solo se queda en la lista si es de esta vista: «Comprar pan mañana» escrito en Hoy
        // se guarda para mañana, y verla aquí sería una promesa que la próxima carga rompe.
        if (belongs(view, created, today)) {
          setTasks((current) => [...current, { ...created, subtasks: [] }]);
        }
        setFirstRun(false);
        void refreshCounts();
        return true;
      } catch (cause) {
        console.error(cause);
        setError("No se pudo crear la tarea. Vuelve a intentarlo.");
        return false;
      }
    },
    [refreshCounts, today, view],
  );

  /**
   * La tarea nueva de ⌘⏎, que nace pegada a la de arriba y no al final de la lista. La
   * posición se resuelve con la misma maquinaria del arrastre: entre la de referencia y la que
   * la seguía.
   *
   * Hereda lo que da la vista, igual que la del pie: en Hoy sale con la fecha de hoy, dentro
   * de un proyecto sale con ese proyecto.
   */
  const addAfter = useCallback(
    async (title: string, afterId: string): Promise<string | null> => {
      const clean = title.trim();
      if (!clean) return null;

      setError(null);
      try {
        const created = await createTask({
          ...draftFor(view, today, storedFechaNueva()),
          title: clean,
        });

        const at = tasks.findIndex((task) => task.id === afterId);
        // `at + 1` sobre el índice de la de referencia, no sobre la lista ya modificada: la
        // nueva todavía no está dentro, así que la vecina de abajo sigue siendo la de siempre.
        await moveTask(created.id, { after: afterId, before: tasks[at + 1]?.id ?? null });

        setTasks((current) => {
          const index = current.findIndex((task) => task.id === afterId);
          const born = { ...created, subtasks: [] };
          if (index < 0) return [...current, born];
          const next = [...current];
          next.splice(index + 1, 0, born);
          return next;
        });

        setFirstRun(false);
        void refreshCounts();
        return created.id;
      } catch (cause) {
        console.error(cause);
        setError("No se pudo crear la tarea. Vuelve a intentarlo.");
        return null;
      }
    },
    [refreshCounts, tasks, today, view],
  );

  /**
   * Una subtarea nueva, al final de las de su madre.
   *
   * No hereda nada de la vista, al revés que una tarea raíz. Una subtarea no dibuja fecha ni
   * punto de proyecto (spec 3.5), así que darle los suyos sería guardar dos datos que nadie
   * lee y que se quedarían desfasados en cuanto la madre cambiara de proyecto. Su proyecto es
   * el de su madre porque cuelga de ella, y no hay que escribirlo dos veces para saberlo.
   *
   * El nivel único lo defiende un disparador de la base (spec 2). Aquí ni siquiera hay forma
   * de intentarlo: solo las raíces tienen detalle, y este es el único sitio donde se crean.
   */
  const addSubtask = useCallback(async (parentId: string, title: string) => {
    const clean = title.trim();
    if (!clean) return false;

    setError(null);
    try {
      const created = await createTask({ parentId, title: clean });
      setTasks((current) =>
        current.map((root) =>
          root.id === parentId ? { ...root, subtasks: [...root.subtasks, created] } : root,
        ),
      );
      setFirstRun(false);
      return true;
    } catch (cause) {
      console.error(cause);
      setError("No se pudo crear la subtarea. Vuelve a intentarlo.");
      return false;
    }
  }, []);

  /**
   * Edita campos sueltos. El cambio se aplica también en local en vez de releer la vista: una
   * relectura cancelaría los tres segundos de gracia de cualquier fila que se esté yendo.
   *
   * Lo que sí saca la fila de la lista es un cambio que la eche de la vista: el proyecto
   * estando dentro de uno, o la fecha estando en Hoy o en Próximas. Con su detalle abierto el
   * destierro se aplaza a cerrarlo — si no, elegir el día cerraría el detalle antes de poder
   * ponerle la hora.
   */
  const patch = useCallback(
    async (id: string, values: TaskPatch) => {
      setError(null);
      try {
        // Lo que devuelve puede llevar algo que el parche no traía: quitar la fecha se lleva
        // por delante la regla de repetición, que sin fecha no tiene desde dónde contar. La
        // copia en memoria se actualiza con lo escrito y no con lo pedido.
        const written = await updateTask(id, values);
        if (values.hasTime) void ensurePermission(keepOpen);

        // Buscando no hay destierro: lo que se ve no es una vista, es la consulta, y cambiarle
        // la fecha o el proyecto a una tarea no la saca de lo que casó.
        const exiled = !term && exiles(view, values, today);
        const later = exiled && detailId === id;
        if (later) strayed.current.add(id);
        else strayed.current.delete(id);

        setTasks((current) =>
          current.flatMap((root) => {
            if (root.id === id) return exiled && !later ? [] : [{ ...root, ...written }];
            if (!root.subtasks.some((subtask) => subtask.id === id)) return [root];
            return [
              {
                ...root,
                subtasks: root.subtasks.map((subtask) =>
                  subtask.id === id ? { ...subtask, ...written } : subtask,
                ),
              },
            ];
          }),
        );

        if (exiled && !later) setDetailId(null);
        if (values.projectId !== undefined) void refreshCounts();
      } catch (cause) {
        console.error(cause);
        setError("No se pudo guardar el cambio. Vuelve a intentarlo.");
      }
    },
    [detailId, refreshCounts, term, today, view],
  );

  /**
   * Mover fechas de un gesto: el «Para cuándo» del menú de la fila y el «Pasar a hoy» de las
   * vencidas. Pasa por `patch` tarea a tarea, que es quien sabe desterrar de la vista lo que se
   * fue a otro día; lo único que añade es recordar cómo estaban, para que ⌘Z las devuelva todas.
   *
   * La hora se conserva mientras siga por delante. Pasar a hoy algo de ayer a las 9:00 cuando ya
   * son las 14:00 lo dejaría vencido otra vez, en rojo, en la misma lista que se quería limpiar:
   * la hora que ya pasó se cae y la tarea queda para el día.
   */
  const reschedule = useCallback(
    async (ids: string[], day: string | null) => {
      const found = ids
        .map((id) => tasks.find((task) => task.id === id))
        .filter((task): task is TaskTree => task !== undefined);
      if (!found.length) return;

      const now = localIso();
      for (const task of found) {
        if (day === null) {
          await patch(task.id, { dueAt: null, hasTime: false });
          continue;
        }
        const timed = task.hasTime && task.dueAt ? `${day}T${task.dueAt.slice(11)}` : null;
        await patch(
          task.id,
          timed && timed > now
            ? { dueAt: timed, hasTime: true }
            : { dueAt: `${day}T00:00:00`, hasTime: false },
        );
      }
      remember({
        kind: "fechas",
        before: found.map(({ id, dueAt, hasTime, repeat }) => ({ id, dueAt, hasTime, repeat })),
      });
    },
    [patch, remember, tasks],
  );

  const remove = useCallback(
    async (id: string) => {
      setError(null);
      try {
        forget(id);
        // Lo que devuelve es la tarea y las subtareas que se fueron con ella por la clave
        // foránea. Es lo único que hace posible ⌘Z: después del DELETE ya no hay dónde leerlo.
        const removed = await deleteTask(id);
        if (removed.length) remember({ kind: "tareas", tasks: removed });
        setDetailId((current) => (current === id ? null : current));
        drop(id);
        void refreshCounts();
      } catch (cause) {
        console.error(cause);
        setError("No se pudo eliminar la tarea. Vuelve a intentarlo.");
      }
    },
    [drop, forget, refreshCounts, remember],
  );

  /**
   * Mueve una tarea entre sus hermanas. El orden local se reordena antes de esperar a la base:
   * el arrastre ya dejó la fila donde el usuario la soltó y verla volver a su sitio para
   * regresar un instante después es peor que no animar nada.
   *
   * Vale para una raíz y para una subtarea. En la base es la misma escritura —`position` es una
   * sola escala y `moveTask` solo mira a los dos vecinos que se le pasan— y aquí lo único que
   * cambia es en qué lista hay que hacer el hueco.
   */
  const reorder = useCallback(async (id: string, between: Between) => {
    setError(null);
    setTasks((current) => {
      if (current.some((root) => root.id === id)) return sortBetween(current, id, between.after) ?? current;

      return current.map((root) => {
        if (!root.subtasks.some((subtask) => subtask.id === id)) return root;
        const subtasks = sortBetween(root.subtasks, id, between.after);
        return subtasks ? { ...root, subtasks } : root;
      });
    });

    try {
      await moveTask(id, between);
    } catch (cause) {
      console.error(cause);
      setError("No se pudo guardar el orden. Vuelve a intentarlo.");
    }
  }, []);

  // Aquí se cobra el destierro que `patch` dejó pendiente: la tarea a la que se le cambió la
  // fecha o el proyecto sale de la lista al cerrar su detalle, no mientras se edita.
  const closeDetail = useCallback(() => {
    if (detailId !== null && strayed.current.delete(detailId)) drop(detailId);
    setDetailId(null);
  }, [detailId, drop]);

  // Elegir una lista manda sobre la búsqueda: si la consulta siguiera puesta, el clic no
  // cambiaría nada de lo que se ve y la navegación parecería rota.
  const select = useCallback(
    (next: View) => {
      closeDetail();
      setQuery("");
      setView((current) => (sameView(current, next) ? current : next));
    },
    [closeDetail],
  );

  const saveProject = useCallback(
    async (
      project: Project | null,
      name: string,
      color: string,
      folder: string | null,
      logo?: string | null,
    ) => {
      setError(null);
      try {
        if (project) {
          // Una sentencia por campo y no una sola con los tres: son independientes y no hay
          // ningún momento intermedio que se vea mal si solo una llegara.
          if (name !== project.name) await renameProject(project.id, name);
          if (color !== project.color) await setProjectColor(project.id, color);
          if (folder !== project.folder) await setProjectFolder(project.id, folder);
          if (logo !== undefined && logo !== project.logo) await setProjectLogo(project.id, logo);
        } else {
          const created = await createProject(name, color, folder, logo ?? null);
          setView({ kind: "proyecto", id: created.id });
        }
        await reloadProjects();
        return true;
      } catch (cause) {
        console.error(cause);
        setError("No se pudo guardar el proyecto. Vuelve a intentarlo.");
        return false;
      }
    },
    [reloadProjects],
  );

  /**
   * Las tareas del proyecto no se van con él: la clave foránea las deja sin proyecto (spec 2).
   * Si se estaba mirando su vista, no queda dónde estar y se vuelve a Hoy.
   */
  const removeProject = useCallback(
    async (id: string) => {
      setError(null);
      try {
        const removed = await deleteProject(id);
        if (removed) remember({ kind: "proyecto", removed });
        setView((current) =>
          current.kind === "proyecto" && current.id === id ? { kind: "hoy" } : current,
        );
        await reloadProjects();
      } catch (cause) {
        console.error(cause);
        setError("No se pudo eliminar el proyecto. Vuelve a intentarlo.");
      }
    },
    [reloadProjects, remember],
  );

  /**
   * Mueve un proyecto en la pantalla de listas. Es la misma escritura que la de una tarea —`position` es una
   * escala de floats y solo se miran los dos vecinos— sobre la otra tabla.
   *
   * El orden local se cambia antes de esperar a la base, por lo mismo que en las tareas: el
   * disco ya está donde lo soltaron, y verlo volver a su sitio para regresar un instante
   * después se lee como un fallo.
   */
  const reorderProject = useCallback(async (id: string, between: Between) => {
    setError(null);
    setProjects((current) => sortBetween(current, id, between.after) ?? current);

    try {
      await moveProject(id, between);
    } catch (cause) {
      console.error(cause);
      setError("No se pudo guardar el orden de los proyectos. Vuelve a intentarlo.");
    }
  }, []);

  /**
   * ⌘Z. Repone el último borrado con sus ids y sus posiciones originales, así que lo repuesto
   * vuelve al sitio del que salió y no al final de la lista.
   *
   * Después releer es obligatorio y no una comodidad: una tarea repuesta puede pertenecer a
   * esta vista o no, puede traerse subtareas, y un proyecto repuesto recupera las suyas. Nada
   * de eso se puede reconstruir a mano sobre el estado local sin volver a preguntar.
   */
  const undo = useCallback(async () => {
    const last = undoable.current.pop();
    if (!last) return;

    setError(null);
    try {
      if (last.kind === "tareas") await restoreTasks(last.tasks);
      else if (last.kind === "proyecto") await restoreProject(last.removed);
      // La regla va explícita: quitar la fecha se la lleva (`updateTask`), y devolverle la fecha
      // sin devolverle la regla dejaría de repetirse algo que nadie dijo que dejara de hacerlo.
      else
        for (const { id, dueAt, hasTime, repeat } of last.before) {
          await updateTask(id, { dueAt, hasTime, repeat });
        }
      await reloadProjects();
      setEpoch((current) => current + 1);
    } catch (cause) {
      console.error(cause);
      // Se devuelve a la pila: el borrado sigue sin deshacerse, y volver a intentarlo tiene
      // que ser posible.
      undoable.current.push(last);
      setError("No se pudo deshacer. Vuelve a intentarlo.");
    }
  }, [reloadProjects]);

  /**
   * Cambiar el plazo de conservación barre en el momento, sin esperar al próximo arranque.
   * Un ajuste que destruye datos tiene que enseñar lo que hace cuando se toca: bajar a 7 días
   * y no ver ningún cambio deja sin saber si se guardó.
   */
  const changeRetention = useCallback(async (next: Retention) => {
    setRetention(next);
    try {
      await storeRetention(next);
      if (next !== null && (await sweepCompleted(next)) > 0) setEpoch((current) => current + 1);
    } catch (cause) {
      console.error(cause);
      setError("No se pudo guardar el ajuste. Vuelve a intentarlo.");
    }
  }, []);

  /**
   * Relee todo desde cero, para cuando la base cambió por debajo de la vista de una forma que
   * no se puede reconstruir aplicando un cambio suelto: hoy, la importación.
   *
   * Además comprueba que el proyecto que se está mirando siga existiendo. Reemplazando se
   * borran los dos tablas enteras, y quedarse dentro de la vista de un proyecto que ya no está
   * deja una lista vacía sin nada en pantalla que explique por qué.
   */
  const reloadAll = useCallback(async () => {
    try {
      const alive = await reloadProjects();
      setView((current) =>
        current.kind === "proyecto" && !alive.some((each) => each.id === current.id)
          ? { kind: "hoy" }
          : current,
      );
      setDetailId(null);
      // Importar sobre una base vacía la deja de estar: sin esto, el campo de captura seguiría
      // con el texto del primer arranque delante de una lista llena (spec 3.7).
      setFirstRun((await countTasks()) === 0);
      setEpoch((current) => current + 1);
    } catch (cause) {
      console.error(cause);
      setError("No se pudieron releer las tareas. Cierra y vuelve a abrir el panel.");
    }
  }, [reloadProjects]);

  return {
    view,
    select,
    projects,
    projectsById,
    counts,
    viewCounts,
    tasks,
    today,
    loading,
    firstRun,
    error,
    leaving,
    undoing,
    add,
    addAfter,
    addSubtask,
    toggle,
    patch,
    reschedule,
    remove,
    reorder,
    undo,
    // Se deriva de la lista en vez de guardarse aparte: así el detalle siempre muestra lo
    // mismo que la fila, y si la tarea se va —completada, borrada, movida a otro proyecto—
    // el detalle se cierra solo porque deja de haber nada que mostrar.
    detail: tasks.find((task) => task.id === detailId) ?? null,
    openDetail: setDetailId,
    closeDetail,
    query,
    setQuery,
    searching: term !== "",
    term,
    saveProject,
    removeProject,
    reorderProject,
    retention,
    setRetention: changeRetention,
    reloadAll,
  };
}
