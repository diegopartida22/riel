/**
 * El parser del campo de captura (spec 6). Escrito a mano y no con `chrono-node`: el dominio
 * son seis formas de escribir una fecha en español, y una librería que adivina acierta más
 * casos raros a cambio de que nadie pueda predecir cuándo va a morder un título. Aquí la
 * regla es al revés — si no está en esta lista, es título.
 *
 * Lo que reconoce, y nada más:
 *
 * ```
 * hoy · mañana            → día
 * sin fecha               → ninguna, aunque la vista o la preferencia fueran a poner una
 * lun … dom, lunes … domingo → el próximo, nunca hoy
 * 12 ago, 12 agosto       → día y mes, rodando al año que viene si ya pasó
 * 14:30                   → hora (y entonces `has_time`)
 * #proyecto               → proyecto, solo si el nombre está completo
 * ! / !!                  → prioridad media / alta
 * cada día · cada 2 semanas · cada mes · cada martes → repetición
 * ```
 *
 * Nada de esto se aplica a la fuerza: cada token sale como un chip y quitarlo devuelve su
 * texto literal al título.
 */

import {
  MAX_EVERY,
  describeRepeat,
  localDay,
  nextDay,
  shortRepeat,
  weekdayOf,
  type NewTask,
  type Priority,
  type Project,
  type Repeat,
} from "../data";
import { formatDue } from "../ui/dueDate";

export type TokenKind = "dia" | "hora" | "proyecto" | "prioridad" | "repeticion";

export interface CaptureToken {
  kind: TokenKind;
  /** El trozo literal del texto que lo produjo. Es lo que vuelve al título al quitar el chip. */
  source: string;
  /** Dónde empieza en el texto crudo. */
  at: number;
  /** Lo que se lee en el chip: la interpretación, no lo tecleado. Un `mañana` que se entendió
   *  mal se ve antes si el chip dice `vie 14` que si repite `mañana`. */
  label: string;
  /** Solo en el chip de proyecto. */
  color?: string;
}

export interface Capture {
  /** El texto sin los tokens aceptados, con los espacios que dejaron ya cerrados. */
  title: string;
  tokens: CaptureToken[];
  /** Solo las claves que el texto determinó de verdad; el resto lo pone la vista en curso. */
  draft: Omit<NewTask, "title">;
}

/**
 * Cómo se recuerda un chip quitado. Por tipo y texto, no por posición: el índice se mueve con
 * cada tecla y el descarte tiene que sobrevivir a que sigas escribiendo delante.
 */
export const dismissKey = (token: CaptureToken) => `${token.kind}:${token.source.toLowerCase()}`;

const DIACRITICOS = /[\u0300-\u036f]/g;

/**
 * Minúsculas y sin acentos, **carácter a carácter**, para que el resultado tenga exactamente
 * la misma longitud que la entrada. Es la condición para poder buscar sobre el texto plegado
 * y luego cortar el original por los mismos índices.
 *
 * Aquí la ñ sí se pliega a n — al revés que en la búsqueda. Buscando, confundirlas haría que
 * `ano` encontrara «año»; escribiendo, `manana` es solo alguien que no puso la tilde.
 */
export function fold(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const lower = text[i].toLowerCase();
    const one = lower.length === 1 ? lower : text[i];
    const stripped = one.normalize("NFD").replace(DIACRITICOS, "");
    out += stripped.length === 1 ? stripped : one;
  }
  return out;
}

const SEMANA: Record<string, number> = {
  domingo: 0,
  dom: 0,
  lunes: 1,
  lun: 1,
  martes: 2,
  mar: 2,
  miercoles: 3,
  mie: 3,
  jueves: 4,
  jue: 4,
  viernes: 5,
  vie: 5,
  sabado: 6,
  sab: 6,
};

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const RE_HORA = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g;
const RE_DIA_MES = /\b(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\b/g;
const RE_RELATIVO = /\b(hoy|manana)\b/g;
/**
 * La salida de la fecha de omisión. Desde que una tarea nueva nace para hoy, hace falta una
 * forma de decir que esta no: sin ella, lo que se apunta como idea amanecería vencido. Son dos
 * palabras y no una porque `sin` suelto es medio título.
 */
const RE_SIN_FECHA = /\bsin\s+fecha\b/g;
const RE_SEMANA = /\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo|lun|mar|mie|jue|vie|sab|dom)\b/g;
/** El `!` tiene que ir suelto: si no, «¡Urgente!» saldría con prioridad media. */
const RE_PRIORIDAD = /(^|\s)(!{1,2})(?=\s|$)/g;

/**
 * `cada mes`, `cada 2 semanas`, `cada martes`.
 *
 * Siempre detrás de un `cada`, y eso es lo que la hace segura: `semanal` suelto o un `martes`
 * suelto son palabras que caben en el título de una tarea, y morderlas convertiría «Preparar
 * el informe mensual» en una tarea que vuelve todos los meses. Con `cada` delante no hay
 * ninguna frase en la que el token no signifique lo que dice.
 */
const RE_REPETICION =
  /\bcada\s+(?:(\d{1,2})\s+)?(dias?|semanas?|meses|mes|anos?|lunes|martes|miercoles|jueves|viernes|sabado|domingo|lun|mar|mie|jue|vie|sab|dom)\b/g;

interface Candidate extends CaptureToken {
  end: number;
  /** Lo que este token aporta al borrador si acaba aceptado. */
  apply: (draft: Draft) => void;
}

interface Draft {
  day: string | null;
  /** Se escribió `sin fecha`. Solo pesa si nada más —una hora, una regla— pide una. */
  sinFecha: boolean;
  time: string | null;
  projectId: string | null;
  priority: Priority | null;
  /**
   * La regla, y si le falta el día.
   *
   * `cada mes` no dice cuál, y `cada semana` tampoco: los saca de la fecha de la tarea, que
   * puede venir de otro token que aparezca *después* en el texto. Así que la regla se guarda a
   * medias y se termina en `toDraft`, cuando ya se sabe con qué día se queda.
   */
  repeat: { rule: Repeat; fromDay: boolean } | null;
}

const pad = (value: number) => String(value).padStart(2, "0");

const parseDay = (day: string): Date => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
};

/**
 * El próximo día de la semana, **nunca hoy**. Si hoy es lunes y escribes `lun`, quieres el
 * lunes que viene; para hoy ya está `hoy`, que es más corto de escribir.
 */
function nextWeekday(today: string, weekday: number): string {
  const base = parseDay(today);
  const delta = (weekday - base.getDay() + 7) % 7 || 7;
  return localDay(new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta));
}

/**
 * `12 ago`. Si la fecha de este año ya pasó, se va al que viene: una tarea nueva con fecha
 * vencida nace tachada en rojo, y nadie escribe una fecha pasada a propósito.
 *
 * Devuelve nulo si el día no existe en ese mes — `31 feb` no es una fecha, es un título.
 */
function fromDayMonth(today: string, day: number, month: number): string | null {
  const [year] = today.split("-").map(Number);
  const build = (y: number) => {
    const date = new Date(y, month, day);
    return date.getMonth() === month && date.getDate() === day ? localDay(date) : null;
  };

  const thisYear = build(year);
  if (thisYear === null) return null;
  return thisYear < today ? build(year + 1) : thisYear;
}

/** «hoy», «mañana» o la fecha corta. El chip confirma en el vocabulario de la app. */
function dayLabel(day: string, today: string): string {
  if (day === today) return "hoy";
  if (day === nextDay(today)) return "mañana";
  return formatDue(`${day}T00:00:00`, false, today).text;
}

/**
 * Las dos marcas que nombran un proyecto.
 *
 * El `#` es el del spec 6 y el que se sabe de memoria; el `@` es el que se lee como «esto va
 * a alguien o a algún sitio» en todo lo que uno escribe fuera de aquí, y es lo que la gente
 * intenta primero. Valen los dos y ninguno sustituye al otro: cambiar el `#` por el `@`
 * rompería en silencio los atajos ya escritos, que es lo que el spec 14 promete que no pasa
 * — un `riel://nueva?texto=…#infra` guardado hace meses tiene que seguir significando lo
 * mismo. El menú de comandos escribe `@`, que es el que hay que enseñar.
 */
export const SIGILOS = ["#", "@"] as const;

/**
 * El proyecto de un `#` o un `@`. Pide el nombre **completo** — `#inf` no es «Infra». Es lo
 * que hace que el autocompletado tenga sentido: mientras el nombre esté a medias no hay chip,
 * y en cuanto se completa aparece. Adivinar por prefijo asignaría proyectos a media palabra.
 */
function projectAt(folded: string, hash: number, projects: Project[]): Project | null {
  let best: Project | null = null;
  let bestLength = 0;

  for (const project of projects) {
    const name = fold(project.name);
    if (!name || !folded.startsWith(name, hash + 1)) continue;

    // «#casa» no puede valer por «Casa nueva»: el nombre tiene que terminar donde termina la
    // palabra escrita.
    const after = folded[hash + 1 + name.length];
    if (after !== undefined && /[a-z0-9]/.test(after)) continue;

    if (name.length > bestLength) {
      best = project;
      bestLength = name.length;
    }
  }

  return best;
}

/**
 * La regla que sale de lo escrito tras el `cada`. Un día de la semana la fija en ese día; una
 * periodicidad a secas la deja a medias, con el día por poner desde la fecha.
 *
 * El `1` del lunes es un relleno: `fromDay` marca que se sustituye en `toDraft`, y la etiqueta
 * del chip —«Cada 2 semanas»— no mira los días.
 */
function ruleFor(word: string, every: number, weekday: number | undefined): Repeat | null {
  if (weekday !== undefined) {
    // `SEMANA` cuenta desde el domingo en 0, como `Date`; la regla cuenta 1 lunes … 7 domingo.
    return { unit: "semanal", every, weekdays: [((weekday + 6) % 7) + 1] };
  }
  if (word.startsWith("dia")) return { unit: "diario", every };
  if (word.startsWith("semana")) return { unit: "semanal", every, weekdays: [1] };
  if (word === "mes" || word === "meses") return { unit: "mensual", every, day: 1 };
  if (word.startsWith("ano")) return { unit: "anual", every };
  return null;
}

export function parse(
  text: string,
  projects: Project[],
  today: string,
  dismissed: ReadonlySet<string> = new Set(),
): Capture {
  const folded = fold(text);
  const candidates: Candidate[] = [];

  const push = (
    kind: TokenKind,
    at: number,
    end: number,
    label: string,
    apply: (draft: Draft) => void,
    color?: string,
  ) => {
    candidates.push({ kind, at, end, source: text.slice(at, end), label, color, apply });
  };

  for (const match of folded.matchAll(RE_HORA)) {
    const at = match.index;
    const time = `${pad(Number(match[1]))}:${match[2]}`;
    push("hora", at, at + match[0].length, time, (draft) => {
      draft.time ??= time;
    });
  }

  for (const match of folded.matchAll(RE_DIA_MES)) {
    const day = fromDayMonth(today, Number(match[1]), MESES.indexOf(match[2]));
    if (day === null) continue;
    const at = match.index;
    push("dia", at, at + match[0].length, dayLabel(day, today), (draft) => {
      draft.day ??= day;
    });
  }

  for (const match of folded.matchAll(RE_RELATIVO)) {
    const day = match[1] === "hoy" ? today : nextDay(today);
    const at = match.index;
    push("dia", at, at + match[0].length, dayLabel(day, today), (draft) => {
      draft.day ??= day;
    });
  }

  // Es un chip de día como los otros, y por eso compite con ellos: en «sin fecha mañana» gana
  // el que se escribió primero, igual que entre dos fechas.
  for (const match of folded.matchAll(RE_SIN_FECHA)) {
    const at = match.index;
    push("dia", at, at + match[0].length, "sin fecha", (draft) => {
      draft.sinFecha = true;
    });
  }

  for (const match of folded.matchAll(RE_SEMANA)) {
    const day = nextWeekday(today, SEMANA[match[1]]);
    const at = match.index;
    push("dia", at, at + match[0].length, dayLabel(day, today), (draft) => {
      draft.day ??= day;
    });
  }

  for (const match of folded.matchAll(RE_PRIORIDAD)) {
    const at = match.index + match[1].length;
    const priority: Priority = match[2].length === 2 ? 2 : 1;
    push("prioridad", at, at + match[2].length, priority === 2 ? "Prioridad alta" : "Prioridad media", (draft) => {
      draft.priority ??= priority;
    });
  }

  for (const match of folded.matchAll(RE_REPETICION)) {
    const every = Math.min(MAX_EVERY, Math.max(1, Number(match[1] ?? 1) || 1));
    const weekday = SEMANA[match[2]];
    const rule = ruleFor(match[2], every, weekday);
    if (rule === null) continue;

    // El chip dice la interpretación y no lo tecleado: escrito el día, el chip lo nombra
    // —«Cada semana los martes»— porque es justo lo que hay que poder desmentir de un vistazo.
    // Sin día escrito, la frase larga repetiría un día que el texto no dijo.
    const at = match.index;
    const label = weekday === undefined ? shortRepeat(rule) : describeRepeat(rule, "fecha");
    push("repeticion", at, at + match[0].length, label, (draft) => {
      draft.repeat ??= { rule, fromDay: weekday === undefined };
      // `cada martes` dice también cuándo es la primera: sin esto la tarea nacería hoy y la
      // regla la mandaría al martes solo a partir de la segunda vuelta.
      if (weekday !== undefined) draft.day ??= nextWeekday(today, weekday);
    });
  }

  for (let hash = 0; hash < folded.length; hash++) {
    if (!SIGILOS.includes(folded[hash] as (typeof SIGILOS)[number])) continue;
    // Una marca pegada a una palabra es parte de ella y no una etiqueta. Es también lo que
    // deja en paz a un correo: la arroba de `diego@gmail.com` va detrás de una letra.
    if (hash > 0 && /[a-z0-9]/.test(folded[hash - 1])) continue;
    const project = projectAt(folded, hash, projects);
    if (!project) continue;
    push(
      "proyecto",
      hash,
      hash + 1 + fold(project.name).length,
      project.name,
      (draft) => {
        draft.projectId ??= project.id;
      },
      project.color,
    );
  }

  // El más temprano gana, y a igualdad de arranque el más largo: así `12 ago` se lleva el
  // `mar` de «12 mar» antes de que el día de la semana pueda reclamarlo.
  candidates.sort((a, b) => a.at - b.at || b.end - b.at - (a.end - a.at));

  const draft: Draft = {
    day: null,
    sinFecha: false,
    time: null,
    projectId: null,
    priority: null,
    repeat: null,
  };
  const accepted: Candidate[] = [];
  let reach = 0;

  for (const candidate of candidates) {
    if (candidate.at < reach) continue;
    if (accepted.some((other) => other.kind === candidate.kind)) continue;
    if (dismissed.has(dismissKey(candidate))) continue;
    candidate.apply(draft);
    accepted.push(candidate);
    reach = candidate.end;
  }

  let title = "";
  let cut = 0;
  for (const token of accepted) {
    const before = title + text.slice(cut, token.at);
    // Solo lo que presenta una fecha. Antes de un `#proyecto` el «de» es del título —«Revisar
    // el PR de #auth»— y antes de un `!` no hay nada que presentar.
    title = token.kind === "proyecto" || token.kind === "prioridad" ? before : trimLead(before);
    cut = token.end;
  }
  title += text.slice(cut);

  return {
    title: title.replace(/\s+/g, " ").trim(),
    tokens: accepted.map(({ kind, source, at, label, color }) => ({ kind, source, at, label, color })),
    draft: toDraft(draft, today),
  };
}

/**
 * Las palabras que solo estaban ahí para presentar la fecha. Quitado el «martes» de «Llamar a
 * Ana el martes», el artículo se queda colgando al final del título, y con «a las 14:30» son
 * dos. El chip se lleva su preámbulo o el título queda dicho a medias.
 */
const PREAMBULO = new Set(["el", "la", "los", "las", "del", "al", "a", "de", "en", "para"]);

/**
 * Come palabras de atrás hacia adelante y se para en la primera que no sea preámbulo, así que
 * «Junta de equipo» conserva su «de» y «Mover la junta a mañana» pierde el «a» pero no el «la».
 */
function trimLead(text: string): string {
  let out = text.replace(/\s+$/, "");
  for (;;) {
    const match = /(?:^|\s)(\S+)$/.exec(out);
    if (!match || !PREAMBULO.has(fold(match[1]))) return out;
    out = out.slice(0, match.index).replace(/\s+$/, "");
  }
}

/**
 * Solo van las claves que el texto fijó. Un `dueAt: null` explícito pisaría la fecha que la
 * vista le pone por omisión a una tarea nueva — en Hoy, precisamente, hoy — y por eso solo sale
 * cuando eso es lo que se pidió: con `sin fecha`.
 */
function toDraft(draft: Draft, today: string): Omit<NewTask, "title"> {
  const out: Omit<NewTask, "title"> = {};

  // Una hora suelta es hoy a esa hora: es lo que significa escribir «Llamar 14:30». El «hoy»
  // es el de la app y no el del reloj: si el panel lleva abierto desde ayer, el chip y lo que
  // se guarda tienen que decir el mismo día.
  //
  // Y una regla también pone fecha aunque no se haya escrito ninguna: una repetición sin fecha
  // no tiene desde dónde contar, así que «Regar las plantas cada 3 días» empieza hoy. Es la
  // misma regla que mantiene `updateTask` al quitar la fecha desde el detalle.
  if (draft.day !== null || draft.time !== null || draft.repeat !== null) {
    const day = draft.day ?? today;
    out.dueAt = `${day}T${draft.time ?? "00:00"}:00`;
    out.hasTime = draft.time !== null;

    if (draft.repeat !== null) out.repeat = complete(draft.repeat, day);
  } else if (draft.sinFecha) {
    // El único nulo explícito que sale de aquí, y a propósito: tiene que pisar la fecha que
    // iba a poner la vista o la preferencia. Con una hora o una regla al lado no llega hasta
    // aquí —las dos necesitan un día— y entonces el `sin fecha` no manda.
    out.dueAt = null;
  }
  if (draft.projectId !== null) out.projectId = draft.projectId;
  if (draft.priority !== null) out.priority = draft.priority;

  return out;
}

/** Termina la regla a medias con el día que se quedó puesto. */
function complete({ rule, fromDay }: NonNullable<Draft["repeat"]>, day: string): Repeat {
  if (!fromDay) return rule;
  if (rule.unit === "semanal") return { ...rule, weekdays: [weekdayOf(day)] };
  if (rule.unit === "mensual") return { ...rule, day: Number(day.slice(8, 10)) };
  return rule;
}

/**
 * La marca a medio escribir bajo el cursor, si la hay. Es lo que dispara el autocompletado.
 * Devuelve nulo en cuanto el fragmento tiene un espacio: ahí la marca ya quedó atrás.
 *
 * Devuelve también cuál de las dos era, para que al completar se reescriba la que se estaba
 * escribiendo. Empezar con `@` y que el menú devuelva un `#` sería enseñar a mano una
 * gramática que no es la que se acaba de usar.
 */
export function sigilAt(
  text: string,
  caret: number,
): { at: number; fragment: string; sigilo: string } | null {
  const before = text.slice(0, caret);

  let at = -1;
  for (const sigilo of SIGILOS) {
    at = Math.max(at, before.lastIndexOf(sigilo));
  }
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(text[at - 1])) return null;

  const fragment = before.slice(at + 1);
  if (/\s/.test(fragment)) return null;

  return { at, fragment, sigilo: before[at] };
}

/**
 * La barra a medio escribir bajo el cursor, si la hay. Es lo que abre el menú de comandos
 * (spec 18). Mismas dos reglas que las marcas de proyecto, y por eso una fecha escrita como
 * `3/5` no lo dispara: su barra va detrás de un número.
 */
export function slashAt(text: string, caret: number): { at: number; fragment: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("/");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(text[at - 1])) return null;

  const fragment = before.slice(at + 1);
  if (/\s/.test(fragment)) return null;

  return { at, fragment };
}

/** Los proyectos que empiezan por lo escrito tras la marca. Sin nada escrito, todos. */
export function completions(fragment: string, projects: Project[]): Project[] {
  const needle = fold(fragment);
  return projects.filter((project) => fold(project.name).startsWith(needle));
}

/** Cierto cuando lo escrito ya nombra un proyecto entero. Ahí el menú sobra: el chip ya está. */
export function isComplete(fragment: string, projects: Project[]): boolean {
  const needle = fold(fragment);
  return needle.length > 0 && projects.some((project) => fold(project.name) === needle);
}
