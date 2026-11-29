import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useEffect, useState, type FormEvent } from "react";

import type { Project } from "../data";
import { PALETTE, tint } from "../design/palette";
import { shortPath } from "../state/editors";
import { ColorPicker } from "./ColorPicker";
import { Folder, X } from "./icons";
import { initialOf } from "./listas";
import { ProjectMark } from "./ProjectMark";

/** Lo que `sips` sabe reducir. Sin SVG: no lo rasteriza. */
const IMAGENES = ["png", "jpg", "jpeg", "icns", "webp", "tiff"];

export interface ProjectEditorProps {
  /** Nulo para uno nuevo. */
  project: Project | null;
  /** Cuántas tareas se quedarían sin proyecto al borrarlo. */
  pendingCount: number;
  onSave: (
    name: string,
    color: string,
    folder: string | null,
    logo: string | null,
  ) => Promise<boolean>;
  onDelete: () => Promise<void>;
  /** Abre el panel del sistema para elegir carpeta. Nulo si se cerró sin elegir (spec 13). */
  onPickFolder: () => Promise<string | null>;
  onClose: () => void;
}

/**
 * El alta y la edición de un proyecto. Ocupa el área de contenido en vez de flotar sobre ella:
 * un panel de 440px no tiene sitio para una capa encima de otra, y oscurecer el fondo para
 * separarlas apagaría el vidrio, que es lo único que no se puede tocar.
 *
 * Arriba, el disco del proyecto en grande —el mismo que lleva en la pantalla de listas, con su
 * inicial— y el nombre centrado debajo, escrito en su color. Es una vista previa y no un
 * adorno: lo que se está decidiendo es cómo se va a reconocer el proyecto entre los demás, y
 * eso se ve mejor viéndolo que eligiendo un disco de 22px de una fila de nueve.
 *
 * El botón primario se pinta con el color elegido, que es la regla de la sección 3.1 llevada
 * a su caso más literal — aquí el proyecto en contexto es el que se está creando.
 */
export function ProjectEditor({
  project,
  pendingCount,
  onSave,
  onDelete,
  onPickFolder,
  onClose,
}: ProjectEditorProps) {
  const [name, setName] = useState(project?.name ?? "");
  const [color, setColor] = useState(project?.color ?? PALETTE[0].light);
  const [folder, setFolder] = useState(project?.folder ?? null);
  const [logo, setLogo] = useState(project?.logo ?? null);
  /** El icono que ya hay en la carpeta vinculada, si hay alguno: es lo que se ofrece usar. */
  const [found, setFound] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  // Se busca al cambiar de carpeta y no al pulsar: el renglón solo sale si hay algo que usar,
  // y un botón que contesta «no encontré nada» es peor que no ofrecerlo.
  useEffect(() => {
    setFound(null);
    if (!folder) return;
    let vigente = true;
    invoke<string | null>("find_project_logo", { folder }).then(
      (data) => vigente && setFound(data),
      (cause) => console.error(cause),
    );
    return () => {
      vigente = false;
    };
  }, [folder]);

  /**
   * El panel de elegir archivo es una ventana del sistema: se lleva el foco, y sin levantar la
   * bandera el panel de Riel se cerraría por debajo mientras se contesta (spec 4).
   */
  const pickLogo = async () => {
    setLogoError(null);
    await invoke("set_keep_open", { value: true }).catch((cause) => console.error(cause));
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "Imágenes", extensions: IMAGENES }],
      });
      if (typeof picked !== "string") return;
      setLogo(await invoke<string>("project_logo", { path: picked }));
    } catch (cause) {
      console.error(cause);
      setLogoError(typeof cause === "string" ? cause : "No se pudo leer esa imagen.");
    } finally {
      await invoke("set_keep_open", { value: false }).catch((cause) => console.error(cause));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;

    setSaving(true);
    try {
      if (await onSave(name.trim(), color, folder, logo)) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="editor editor--project tinted" style={tint(color)} onSubmit={submit}>
      <h2 className="editor__title">{project ? "Editar proyecto" : "Nuevo proyecto"}</h2>

      {logo ? (
        <img className="editor__badge editor__badge--logo" src={logo} alt="" draggable={false} />
      ) : (
        <span className="editor__badge" aria-hidden>
          {name.trim() ? initialOf(name) : ""}
        </span>
      )}

      <input
        type="text"
        className="editor__name"
        value={name}
        placeholder="Nombre"
        aria-label="Nombre del proyecto"
        spellCheck={false}
        autoComplete="off"
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />

      <ColorPicker value={color} onChange={setColor} />

      {/* La carpeta (spec 13). Un renglón y no un campo de texto: una ruta no se teclea, se
          señala, y el panel del sistema es lo único que garantiza que la que quede guardada
          existe. Sin carpeta puesta el renglón invita a ponerla; con una puesta se lee, se
          abre en el Finder al pulsarla y se quita con la `✕`. */}
      <div className="editor__folder">
        {folder === null ? (
          <button
            type="button"
            className="editor__link"
            onClick={() => void onPickFolder().then((picked) => picked && setFolder(picked))}
          >
            <Folder size={13} aria-hidden />
            Vincular una carpeta
          </button>
        ) : (
          <>
            {/* La ruta entera en el `title`: lo que se ve va recortado por delante, y el
                principio comido es justo lo que hace falta para saber si es la de este
                proyecto o la de otro con el mismo nombre. */}
            <button
              type="button"
              className="editor__link editor__path"
              title={folder}
              onClick={() => void revealItemInDir(folder).catch((cause) => console.error(cause))}
            >
              <Folder size={13} aria-hidden />
              <span>{shortPath(folder)}</span>
            </button>
            <button
              type="button"
              className="editor__unlink"
              aria-label="Quitar la carpeta"
              onClick={() => setFolder(null)}
            >
              <X size={12} aria-hidden />
            </button>
          </>
        )}
      </div>

      {/* El logo, con la gramática de la carpeta: se señala un archivo, no se teclea una ruta.
          Lo que se guarda es la imagen ya reducida, así que mover o borrar el original después
          no rompe nada. */}
      <div className="editor__logo">
        {logo === null ? (
          <>
            <button type="button" className="editor__link" onClick={() => void pickLogo()}>
              Elegir un logo
            </button>
            {found && (
              <button type="button" className="editor__link" onClick={() => setLogo(found)}>
                <ProjectMark project={{ name, color, logo: found }} size={14} />
                Usar el icono de la carpeta
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" className="editor__link" onClick={() => void pickLogo()}>
              <ProjectMark project={{ name, color, logo }} size={14} />
              Cambiar el logo
            </button>
            <button
              type="button"
              className="editor__unlink"
              aria-label="Quitar el logo"
              onClick={() => setLogo(null)}
            >
              <X size={12} aria-hidden />
            </button>
          </>
        )}
      </div>
      {logoError && <p className="editor__note">{logoError}</p>}

      <div className="editor__actions">
        {/* Eliminar en el extremo opuesto a Guardar, como en cualquier hoja del sistema: lo
            destructivo lejos de lo que se pulsa sin pensar. */}
        {project && !confirming && (
          <button
            type="button"
            className="editor__destroy"
            onClick={() => setConfirming(true)}
          >
            Eliminar proyecto
          </button>
        )}
        <button type="button" className="editor__button" onClick={onClose}>
          Cancelar
        </button>
        <button
          type="submit"
          className="editor__button editor__button--primary"
          disabled={!name.trim() || saving}
        >
          {project ? "Guardar" : "Crear"}
        </button>
      </div>

      {/* Borrar deja las tareas sin proyecto, no las borra (spec 2). Decirlo con el número
          delante es lo que hace que la confirmación sirva de algo — y el número que hay es el
          de pendientes, así que la frase lo dice: contar también las completadas daría una
          cifra mayor que la que se ve en la lista. */}
      {project && confirming && (
        <div className="editor__confirm">
          <p className="editor__confirm-text">
            {pendingCount === 0
              ? `Se elimina «${project.name}». Sus tareas se quedan sin proyecto.`
              : `Se elimina «${project.name}». Sus ${pendingCount} tarea${
                  pendingCount === 1 ? "" : "s"
                } pendiente${pendingCount === 1 ? "" : "s"} se quedan sin proyecto.`}
          </p>
          <div className="editor__actions">
            <button
              type="button"
              className="editor__button"
              onClick={() => setConfirming(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="editor__button editor__button--danger"
              onClick={() => void onDelete()}
            >
              Eliminar
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
